import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  closeSync,
  copyFileSync,
  createReadStream,
  existsSync,
  mkdirSync,
  openSync,
  readSync,
  statSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

function parseFraction(rate) {
  if (!rate) return 0;
  const parts = String(rate).split('/');
  if (parts.length === 2) {
    const num = Number(parts[0]);
    const den = Number(parts[1]);
    return den > 0 ? num / den : 0;
  }
  const n = Number(rate);
  return Number.isFinite(n) ? n : 0;
}

/** 检查 MP4 顶层 atom 顺序，验证 moov 在 mdat 之前（+faststart）。 */
export function hasFaststartMoov(mp4Path) {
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

export async function checkMediaTools() {
  const result = { ffmpeg: false, ffprobe: false, errors: [] };
  for (const bin of ['ffmpeg', 'ffprobe']) {
    try {
      await execFileAsync(bin, ['-version'], { timeout: 5000 });
      result[bin] = true;
    } catch (err) {
      result.errors.push(`${bin} 不可用：${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return result;
}

/** 用 ffprobe 检测分辨率、编码、帧数、帧率、时长、音轨数、体积与 faststart。 */
export async function probeVideo(videoPath) {
  const abs = resolve(videoPath);
  if (!existsSync(abs)) {
    throw new Error(`找不到视频文件：${abs}`);
  }
  let stdout;
  try {
    const res = await execFileAsync(
      'ffprobe',
      [
        '-v',
        'error',
        '-print_format',
        'json',
        '-show_format',
        '-show_streams',
        '-count_frames',
        abs,
      ],
      { timeout: 30000 },
    );
    stdout = res.stdout;
  } catch (err) {
    throw new Error(`ffprobe 探测失败（${abs}）：${err instanceof Error ? err.message : String(err)}`);
  }

  const parsed = JSON.parse(stdout);
  const streams = parsed.streams ?? [];
  const video = streams.find((s) => s.codec_type === 'video');
  const audioStreams = streams.filter((s) => s.codec_type === 'audio').length;
  if (!video) {
    throw new Error(`未在 ${abs} 中检测到有效视频轨`);
  }
  const fps = parseFraction(video.avg_frame_rate) || parseFraction(video.r_frame_rate);
  const frameCount = Number(video.nb_read_frames ?? video.nb_frames ?? 0);
  const duration = Number(parsed.format?.duration ?? video.duration ?? 0);
  const sizeBytes = statSync(abs).size;
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new Error(`视频时长无效（${duration}s）：${abs}`);
  }
  return {
    width: video.width ?? 0,
    height: video.height ?? 0,
    codec: video.codec_name ?? '',
    pixFmt: video.pix_fmt ?? '',
    fps: Number(fps.toFixed(3)),
    frameCount,
    duration: Number(duration.toFixed(3)),
    audioStreams,
    sizeBytes,
    faststart: hasFaststartMoov(abs),
  };
}

/** 全片解码校验，确认无损坏帧。 */
export async function verifyFullDecode(videoPath) {
  try {
    const { stderr } = await execFileAsync(
      'ffmpeg',
      ['-v', 'error', '-i', resolve(videoPath), '-f', 'null', '-'],
      { timeout: 60000 },
    );
    const trimmed = stderr.trim();
    return trimmed ? { ok: false, error: trimmed } : { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/** 严格校验选区 [start, end] 与原视频实际时长的边界。 */
export function validateTimeRange(startRaw, endRaw, actualDuration) {
  const tolerance = 0.15;
  const start = startRaw === undefined || startRaw === null ? 0 : Number(startRaw);
  const end = endRaw === undefined || endRaw === null ? actualDuration : Number(endRaw);

  if (!Number.isFinite(start) || start < 0) {
    return { ok: false, error: `起点 start (${String(startRaw)}) 必须是非负有限秒数` };
  }
  if (!Number.isFinite(end) || end <= 0) {
    return { ok: false, error: `终点 end (${String(endRaw)}) 必须是大于 0 的有限秒数` };
  }
  if (end <= start) {
    return { ok: false, error: `终点 end (${end}s) 必须大于起点 start (${start}s)` };
  }
  if (start >= actualDuration) {
    return {
      ok: false,
      error: `起点 start (${start}s) 超出或等于视频实际时长 (${actualDuration.toFixed(3)}s)`,
    };
  }
  if (end > actualDuration + tolerance) {
    return {
      ok: false,
      error: `终点 end (${end}s) 超出视频实际时长 (${actualDuration.toFixed(3)}s)`,
    };
  }
  const effectiveEnd = Math.min(end, actualDuration);
  const clipDuration = Number((effectiveEnd - start).toFixed(3));
  if (clipDuration < 0.1) {
    return { ok: false, error: `选区过短（${clipDuration}s），至少需要 0.1 秒` };
  }
  return {
    ok: true,
    start: Number(start.toFixed(3)),
    end: Number(effectiveEnd.toFixed(3)),
    duration: clipDuration,
  };
}

/** 计算文件 SHA-256 指纹用于幂等去重（仅保存在本机 provenance，不泄露路径）。 */
export async function computeFileSha256(filePath) {
  return await new Promise((resolvePromise, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(resolve(filePath));
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolvePromise(hash.digest('hex')));
  });
}

/** 检测选区内的潜在画面切点候选（基于 ffmpeg scene 差分）。 */
export async function detectSceneChanges(videoPath, start, end, threshold = 0.25) {
  const duration = Math.max(0.1, end - start);
  try {
    const { stderr } = await execFileAsync(
      'ffmpeg',
      [
        '-hide_banner',
        '-ss',
        String(start),
        '-t',
        String(duration),
        '-i',
        resolve(videoPath),
        '-vf',
        `select='gt(scene,${threshold})',showinfo`,
        '-f',
        'null',
        '-',
      ],
      { timeout: 60000, maxBuffer: 8 * 1024 * 1024 },
    );
    const cuts = [];
    const re = /pts_time:\s*([0-9.]+)/g;
    let m;
    while ((m = re.exec(stderr))) {
      const t = Number(Number(m[1]).toFixed(2));
      if (Number.isFinite(t) && t >= 0 && t <= duration + 0.05) {
        if (cuts.length === 0 || Math.abs(t - cuts[cuts.length - 1]) >= 0.15) {
          cuts.push(t);
        }
      }
    }
    return cuts.slice(0, 24);
  } catch {
    return [];
  }
}

/**
 * 截取代表片段 clip.mp4（H.264 yuv420p +faststart）。
 * 若选区覆盖全片且源片已符合兼容格式且未要求去音轨，则直接复制保持零损；否则按帧精确重编码。
 */
export async function extractRepresentativeClip({
  inputPath,
  outputPath,
  start,
  end,
  probe,
  stripAudio = false,
  crf = 22,
}) {
  const absIn = resolve(inputPath);
  const absOut = resolve(outputPath);
  mkdirSync(dirname(absOut), { recursive: true });

  const fullClip = start <= 0.02 && Math.abs(end - probe.duration) <= 0.05;
  const alreadyCompatible =
    probe.codec === 'h264' &&
    probe.pixFmt === 'yuv420p' &&
    probe.faststart &&
    (!stripAudio || probe.audioStreams === 0);

  if (fullClip && alreadyCompatible) {
    copyFileSync(absIn, absOut);
  } else {
    const clipLen = Number((end - start).toFixed(3));
    const targetFps = probe.fps > 0 ? probe.fps : 30;
    const targetFrames = Math.max(1, Math.round(clipLen * targetFps));
    const args = [
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-ss',
      String(start),
      '-i',
      absIn,
      '-map',
      '0:v:0',
      '-frames:v',
      String(targetFrames),
      '-c:v',
      'libx264',
      '-preset',
      'medium',
      '-crf',
      String(crf),
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
    ];
    if (stripAudio || probe.audioStreams === 0) {
      args.push('-an');
    } else {
      args.push('-map', '0:a:0?', '-t', (targetFrames / targetFps).toFixed(6), '-c:a', 'aac', '-b:a', '128k');
    }
    args.push(absOut);
    await execFileAsync('ffmpeg', args, { timeout: 120000 });
  }

  const outProbe = await probeVideo(absOut);
  const decode = await verifyFullDecode(absOut);
  if (!decode.ok) {
    throw new Error(`代表片段解码校验失败：${decode.error}`);
  }
  return { probe: outProbe, decode, mode: fullClip && alreadyCompatible ? 'copy' : 'reencode' };
}

function buildSampleTimestamps(duration, beats = [], maxFrames = 6) {
  const points = new Set();
  const safeMax = Math.max(0, duration - 0.05);
  points.add(Number(Math.min(0.05, safeMax).toFixed(2)));
  for (const b of beats) {
    if (typeof b?.at === 'number' && Number.isFinite(b.at) && b.at >= 0 && b.at <= duration + 0.05) {
      points.add(Number(Math.min(b.at, safeMax).toFixed(2)));
    }
  }
  if (points.size < Math.min(maxFrames, 4)) {
    const targetCount = Math.min(maxFrames, 4);
    for (let i = 1; i <= targetCount; i++) {
      const t = (duration * i) / (targetCount + 1);
      points.add(Number(Math.min(t, safeMax).toFixed(2)));
    }
  }
  points.add(Number(safeMax.toFixed(2)));
  return [...points].sort((a, b) => a - b).slice(0, maxFrames);
}

/** 抽取关键帧 JPEG、代表封面 poster.jpg 与联系表 frames/contact-sheet.jpg，便于人工与 Agent 实看切点。 */
export async function extractVerificationFrames({
  videoPath,
  packageDir,
  start = 0,
  end = null,
  beats = [],
  maxFrames = 6,
}) {
  const absVideo = resolve(videoPath);
  const probe = await probeVideo(absVideo);
  const range = validateTimeRange(start, end ?? probe.duration, probe.duration);
  if (!range.ok) {
    throw new Error(range.error);
  }

  const framesDir = join(resolve(packageDir), 'frames');
  mkdirSync(framesDir, { recursive: true });

  const relTimestamps = buildSampleTimestamps(range.duration, beats, maxFrames);
  const extracted = [];

  for (let i = 0; i < relTimestamps.length; i++) {
    const relT = relTimestamps[i];
    const absT = Number((range.start + relT).toFixed(3));
    const fileName = `frame-${String(i + 1).padStart(2, '0')}-${relT.toFixed(2)}s.jpg`;
    const framePath = join(framesDir, fileName);
    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-ss',
        String(absT),
        '-i',
        absVideo,
        '-frames:v',
        '1',
        '-q:v',
        '4',
        framePath,
      ],
      { timeout: 30000 },
    );
    if (existsSync(framePath)) {
      extracted.push({
        index: i + 1,
        at: relT,
        sourceAt: absT,
        relativePath: `frames/${fileName}`,
        absPath: framePath,
        sizeBytes: statSync(framePath).size,
      });
    }
  }

  // 选择代表封面（避开首尾，优先中前段且文件体积最大的帧，避免挑到纯黑场）
  const posterPath = join(resolve(packageDir), 'poster.jpg');
  const candidates = extracted.length > 2 ? extracted.slice(1, -1) : extracted;
  const bestPoster = candidates.reduce(
    (best, cur) => (cur.sizeBytes > best.sizeBytes ? cur : best),
    candidates[0] ?? extracted[0],
  );
  if (bestPoster && existsSync(bestPoster.absPath)) {
    copyFileSync(bestPoster.absPath, posterPath);
  }

  // 生成联系表 contact-sheet.jpg
  const contactSheetPath = join(framesDir, 'contact-sheet.jpg');
  let contactSheetRel = null;
  if (extracted.length > 0) {
    const cols = Math.min(3, extracted.length);
    const rows = Math.ceil(extracted.length / cols);
    const fps = Math.max(0.2, extracted.length / Math.max(0.5, range.duration));
    try {
      await execFileAsync(
        'ffmpeg',
        [
          '-y',
          '-hide_banner',
          '-loglevel',
          'error',
          '-ss',
          String(range.start),
          '-t',
          String(range.duration),
          '-i',
          absVideo,
          '-vf',
          `fps=${fps.toFixed(3)},scale=360:-2,tile=${cols}x${rows}`,
          '-frames:v',
          '1',
          '-q:v',
          '4',
          contactSheetPath,
        ],
        { timeout: 45000 },
      );
      if (existsSync(contactSheetPath)) {
        contactSheetRel = 'frames/contact-sheet.jpg';
      }
    } catch {
      contactSheetRel = null;
    }
  }

  return {
    range,
    probe,
    frames: extracted,
    posterRelativePath: existsSync(posterPath) ? 'poster.jpg' : null,
    contactSheetRelativePath: contactSheetRel,
  };
}
