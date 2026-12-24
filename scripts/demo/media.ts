import { execFile, spawn } from 'node:child_process';
import { existsSync, openSync, readSync, closeSync, statSync } from 'node:fs';
import { promisify } from 'node:util';
import type { VideoProbeMetrics } from './schema.ts';

const execFileAsync = promisify(execFile);

export interface RawVideoEncoder {
  writeFrame(rgba: Buffer): Promise<void>;
  finish(): Promise<void>;
  abort(): void;
}

/**
 * 启动 ffmpeg 从 stdin 接收原始 RGBA 帧并编码为网页可直接播放的高兼容 H.264 MP4（无音轨，faststart）。
 */
export function startMp4Encoder(opts: {
  outputPath: string;
  width: number;
  height: number;
  fps: number;
  crf?: number;
  preset?: string;
}): RawVideoEncoder {
  const crf = opts.crf ?? 23;
  const preset = opts.preset ?? 'medium';
  const args = [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-f',
    'rawvideo',
    '-pixel_format',
    'rgba',
    '-video_size',
    `${opts.width}x${opts.height}`,
    '-framerate',
    String(opts.fps),
    '-i',
    'pipe:0',
    '-an',
    '-c:v',
    'libx264',
    '-preset',
    preset,
    '-crf',
    String(crf),
    '-pix_fmt',
    'yuv420p',
    '-profile:v',
    'high',
    '-level:v',
    '4.0',
    '-movflags',
    '+faststart',
    '-r',
    String(opts.fps),
    opts.outputPath,
  ];

  const child = spawn('ffmpeg', args, { stdio: ['pipe', 'ignore', 'pipe'] });
  const stderrChunks: Buffer[] = [];
  child.stderr.on('data', (chunk: Buffer) => stderrChunks.push(chunk));

  const exitPromise = new Promise<void>((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve();
      else {
        const msg = Buffer.concat(stderrChunks).toString('utf8').trim();
        reject(new Error(`ffmpeg 编码失败 (exit ${String(code)}): ${msg || '未知错误'}`));
      }
    });
  });

  return {
    async writeFrame(rgba: Buffer): Promise<void> {
      if (!child.stdin.write(rgba)) {
        await new Promise<void>((resolve) => child.stdin.once('drain', resolve));
      }
    },
    async finish(): Promise<void> {
      child.stdin.end();
      await exitPromise;
    },
    abort(): void {
      try {
        child.stdin.destroy();
        child.kill('SIGKILL');
      } catch {
        // ignore
      }
    },
  };
}

/**
 * 如果首次编码体积超出预算，用更高 CRF 重编码一次，保持分辨率、帧率和 H.264 兼容性不变。
 */
export async function reencodeSmallerMp4(
  inputPath: string,
  outputPath: string,
  crf: number,
): Promise<void> {
  await execFileAsync('ffmpeg', [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-i',
    inputPath,
    '-an',
    '-c:v',
    'libx264',
    '-preset',
    'slow',
    '-crf',
    String(crf),
    '-pix_fmt',
    'yuv420p',
    '-profile:v',
    'high',
    '-level:v',
    '4.0',
    '-movflags',
    '+faststart',
    outputPath,
  ]);
}

/**
 * 将单帧原始 RGBA 编码为压缩比均衡的封面 JPEG（720×1280，通常 35–80KB）。
 */
export async function encodeRgbaToJpeg(
  rgba: Buffer,
  width: number,
  height: number,
  outputPath: string,
  quality = 4,
): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(
      'ffmpeg',
      [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-f',
        'rawvideo',
        '-pixel_format',
        'rgba',
        '-video_size',
        `${width}x${height}`,
        '-i',
        'pipe:0',
        '-frames:v',
        '1',
        '-q:v',
        String(quality),
        outputPath,
      ],
      { stdio: ['pipe', 'ignore', 'pipe'] },
    );
    const stderrChunks: Buffer[] = [];
    child.stderr.on('data', (c: Buffer) => stderrChunks.push(c));
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`封面编码失败: ${Buffer.concat(stderrChunks).toString('utf8').trim()}`));
    });
    child.stdin.end(rgba);
  });
}

/** 检查 MP4 顶层 atom 顺序，验证 moov 在 mdat 之前（+faststart）。 */
export function hasFaststartMoov(mp4Path: string): boolean {
  if (!existsSync(mp4Path)) return false;
  const fd = openSync(mp4Path, 'r');
  try {
    const fileSize = statSync(mp4Path).size;
    let offset = 0;
    const header = Buffer.alloc(16);
    while (offset + 8 <= fileSize) {
      const bytes = readSync(fd, header, 0, 16, offset);
      if (bytes < 8) break;
      let atomSize = header.readUInt32BE(0);
      const atomType = header.toString('ascii', 4, 8);
      if (atomType === 'moov') return true;
      if (atomType === 'mdat') return false;
      if (atomSize === 1 && bytes >= 16) {
        atomSize = Number(header.readBigUInt64BE(8));
      } else if (atomSize === 0) {
        break;
      }
      if (atomSize < 8) break;
      offset += atomSize;
    }
    return false;
  } finally {
    closeSync(fd);
  }
}

function parseFraction(rate: string | undefined): number {
  if (!rate) return 0;
  const parts = rate.split('/');
  if (parts.length === 2) {
    const num = Number(parts[0]);
    const den = Number(parts[1]);
    return den > 0 ? num / den : 0;
  }
  const n = Number(rate);
  return Number.isFinite(n) ? n : 0;
}

/** 用 ffprobe 检测分辨率、编码、帧数、帧率、时长、无音轨、体积与 faststart。 */
export async function probeVideo(mp4Path: string): Promise<VideoProbeMetrics> {
  const { stdout } = await execFileAsync('ffprobe', [
    '-v',
    'error',
    '-print_format',
    'json',
    '-show_format',
    '-show_streams',
    '-count_frames',
    mp4Path,
  ]);
  const parsed = JSON.parse(stdout) as {
    streams?: Array<{
      codec_type?: string;
      codec_name?: string;
      pix_fmt?: string;
      width?: number;
      height?: number;
      avg_frame_rate?: string;
      r_frame_rate?: string;
      nb_frames?: string;
      nb_read_frames?: string;
      duration?: string;
    }>;
    format?: {
      duration?: string;
      size?: string;
    };
  };
  const streams = parsed.streams ?? [];
  const video = streams.find((s) => s.codec_type === 'video');
  const audioStreams = streams.filter((s) => s.codec_type === 'audio').length;
  if (!video) {
    throw new Error(`ffprobe 未在 ${mp4Path} 中检测到视频轨`);
  }
  const fps = parseFraction(video.avg_frame_rate) || parseFraction(video.r_frame_rate);
  const frameCount = Number(video.nb_read_frames ?? video.nb_frames ?? 0);
  const duration = Number(parsed.format?.duration ?? video.duration ?? 0);
  const sizeBytes = statSync(mp4Path).size;
  return {
    width: video.width ?? 0,
    height: video.height ?? 0,
    codec: video.codec_name ?? '',
    pixFmt: video.pix_fmt ?? '',
    fps,
    frameCount,
    duration,
    audioStreams,
    sizeBytes,
    faststart: hasFaststartMoov(mp4Path),
  };
}

/** 完整解码测试：ffmpeg 解码全片，确认无损坏帧或解码报错。 */
export async function verifyFullDecode(mp4Path: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const { stderr } = await execFileAsync('ffmpeg', [
      '-v',
      'error',
      '-i',
      mp4Path,
      '-f',
      'null',
      '-',
    ]);
    const trimmed = stderr.trim();
    return trimmed ? { ok: false, error: trimmed } : { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

/** 计算单帧亮度均值、方差与 16×16 灰度指纹（用于黑屏/纯色/冻结/重复检测）。 */
export function analyzeRgbaFrame(
  rgba: Buffer,
  width: number,
  height: number,
): { meanLuma: number; stdLuma: number; fingerprint: number[] } {
  const stepX = Math.max(1, Math.floor(width / 90));
  const stepY = Math.max(1, Math.floor(height / 160));
  let sum = 0;
  let sumSq = 0;
  let count = 0;
  for (let y = 0; y < height; y += stepY) {
    const rowOff = y * width * 4;
    for (let x = 0; x < width; x += stepX) {
      const idx = rowOff + x * 4;
      const luma = 0.2126 * rgba[idx] + 0.7152 * rgba[idx + 1] + 0.0722 * rgba[idx + 2];
      sum += luma;
      sumSq += luma * luma;
      count++;
    }
  }
  const meanLuma = count > 0 ? sum / count : 0;
  const variance = count > 0 ? Math.max(0, sumSq / count - meanLuma * meanLuma) : 0;

  // 16x16 降采样灰度指纹
  const grid = 16;
  const fingerprint: number[] = new Array(grid * grid);
  for (let gy = 0; gy < grid; gy++) {
    const y = Math.min(height - 1, Math.floor(((gy + 0.5) / grid) * height));
    const rowOff = y * width * 4;
    for (let gx = 0; gx < grid; gx++) {
      const x = Math.min(width - 1, Math.floor(((gx + 0.5) / grid) * width));
      const idx = rowOff + x * 4;
      fingerprint[gy * grid + gx] = Math.round(
        0.2126 * rgba[idx] + 0.7152 * rgba[idx + 1] + 0.0722 * rgba[idx + 2],
      );
    }
  }
  return { meanLuma, stdLuma: Math.sqrt(variance), fingerprint };
}

/** 计算两帧 RGBA 的平均绝对像素差（0–255）及变化像素占比（0–1）。 */
export function diffRgbaFrames(
  a: Buffer,
  b: Buffer,
  width: number,
  height: number,
): { mae: number; changedRatio: number } {
  const stepX = Math.max(1, Math.floor(width / 120));
  const stepY = Math.max(1, Math.floor(height / 213));
  let totalDiff = 0;
  let changed = 0;
  let samples = 0;
  for (let y = 0; y < height; y += stepY) {
    const rowOff = y * width * 4;
    for (let x = 0; x < width; x += stepX) {
      const idx = rowOff + x * 4;
      const d =
        (Math.abs(a[idx] - b[idx]) +
          Math.abs(a[idx + 1] - b[idx + 1]) +
          Math.abs(a[idx + 2] - b[idx + 2])) /
        3;
      totalDiff += d;
      if (d > 10) changed++;
      samples++;
    }
  }
  return {
    mae: samples > 0 ? totalDiff / samples : 0,
    changedRatio: samples > 0 ? changed / samples : 0,
  };
}

/** 计算两个 16×16 灰度指纹的平均差异（用于批次内跨作品重复检测）。 */
export function fingerprintDistance(a: readonly number[], b: readonly number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 255;
  let sum = 0;
  for (let i = 0; i < len; i++) sum += Math.abs(a[i] - b[i]);
  return sum / len;
}
