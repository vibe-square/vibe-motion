import { execFile, execFileSync } from 'node:child_process';
import { closeSync, existsSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.tif', '.tiff']);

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

/**
 * 检查 MP4 顶层 atom 顺序，确认 moov 在 mdat 之前（+faststart）。
 */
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

/**
 * 使用 ffprobe 探测本地视频或图片素材的分辨率、编码、帧率、时长与音轨。
 */
export async function probeMedia(filePath) {
  const fullPath = resolve(filePath);
  if (!existsSync(fullPath)) {
    throw new Error(`素材文件不存在: ${filePath}`);
  }
  const ext = extname(fullPath).toLowerCase();
  const isImageByExt = IMAGE_EXTS.has(ext);
  const args = [
    '-v',
    'error',
    '-print_format',
    'json',
    '-show_format',
    '-show_streams',
  ];
  if (!isImageByExt) {
    args.push('-count_frames');
  }
  args.push(fullPath);

  const { stdout } = await execFileAsync('ffprobe', args);
  const parsed = JSON.parse(stdout);
  const streams = parsed.streams ?? [];
  const video = streams.find((s) => s.codec_type === 'video');
  const audioStreams = streams.filter((s) => s.codec_type === 'audio').length;
  if (!video) {
    throw new Error(`ffprobe 未检测到有效画面流: ${filePath}`);
  }
  const fps = parseFraction(video.avg_frame_rate) || parseFraction(video.r_frame_rate);
  const frameCount = Number(video.nb_read_frames ?? video.nb_frames ?? (isImageByExt ? 1 : 0));
  const rawDuration = Number(parsed.format?.duration ?? video.duration ?? 0);
  const isImage =
    isImageByExt ||
    (frameCount === 1 && (!Number.isFinite(rawDuration) || rawDuration <= 0.1)) ||
    ['png', 'mjpeg', 'webp', 'bmp', 'tiff'].includes(String(video.codec_name || '').toLowerCase());
  const duration = isImage ? 0 : Number.isFinite(rawDuration) ? rawDuration : 0;
  const sizeBytes = statSync(fullPath).size;

  return {
    path: fullPath,
    isImage,
    isVideo: !isImage,
    width: Number(video.width ?? 0),
    height: Number(video.height ?? 0),
    codec: String(video.codec_name ?? ''),
    pixFmt: String(video.pix_fmt ?? ''),
    fps: Math.round(fps * 1000) / 1000,
    frameCount,
    duration: Math.round(duration * 1000) / 1000,
    audioStreams,
    hasAudio: audioStreams > 0,
    sizeBytes,
    faststart: ext === '.mp4' || ext === '.mov' ? hasFaststartMoov(fullPath) : false,
  };
}

/**
 * 全片解码校验：使用 ffmpeg -f null 解码全部帧，确认无损坏帧或码流报错。
 */
export async function verifyFullDecode(mp4Path) {
  try {
    const { stderr } = await execFileAsync('ffmpeg', ['-v', 'error', '-i', mp4Path, '-f', 'null', '-']);
    const trimmed = stderr.trim();
    return trimmed ? { ok: false, error: trimmed } : { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * 抽取指定时间点的单帧 PNG（或 JPEG）供人工/视觉核验与封面输出。
 */
export async function extractFrame(videoPath, timeSec, outputPath) {
  const safeTime = Math.max(0, Number(timeSec) || 0);
  const ext = extname(outputPath).toLowerCase();
  const args = [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-ss',
    safeTime.toFixed(3),
    '-i',
    videoPath,
    '-frames:v',
    '1',
  ];
  if (ext === '.jpg' || ext === '.jpeg') {
    args.push('-q:v', '3');
  }
  args.push(outputPath);
  await execFileAsync('ffmpeg', args);
}

/**
 * 解码视频指定时刻的一帧为小尺寸 RGBA 原始像素并计算亮度统计与指纹。
 */
export async function sampleFrameMetrics(videoPath, timeSec, sampleWidth = 180, sampleHeight = 320) {
  const safeTime = Math.max(0, Number(timeSec) || 0);
  const { stdout } = await execFileAsync(
    'ffmpeg',
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-ss',
      safeTime.toFixed(3),
      '-i',
      videoPath,
      '-frames:v',
      '1',
      '-vf',
      `scale=${sampleWidth}:${sampleHeight}`,
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgba',
      'pipe:1',
    ],
    { encoding: 'buffer', maxBuffer: sampleWidth * sampleHeight * 4 + 65536 },
  );

  const rgba = Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout);
  const expected = sampleWidth * sampleHeight * 4;
  if (rgba.length < expected) {
    throw new Error(`抽帧像素不足（t=${safeTime.toFixed(2)}s）: 期望 ${expected} 字节，实际 ${rgba.length}`);
  }

  let sum = 0;
  let sumSq = 0;
  const totalPixels = sampleWidth * sampleHeight;
  for (let i = 0; i < expected; i += 4) {
    const luma = 0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2];
    sum += luma;
    sumSq += luma * luma;
  }
  const meanLuma = sum / totalPixels;
  const stdLuma = Math.sqrt(Math.max(0, sumSq / totalPixels - meanLuma * meanLuma));

  return {
    timeSec: Math.round(safeTime * 1000) / 1000,
    width: sampleWidth,
    height: sampleHeight,
    meanLuma: Math.round(meanLuma * 100) / 100,
    stdLuma: Math.round(stdLuma * 100) / 100,
    isBlack: meanLuma < 8 && stdLuma < 5,
    isSolid: stdLuma < 3,
    rgba,
  };
}

/**
 * 计算两张同尺寸 RGBA 缓冲区的平均绝对像素差（0–255）及明显变化像素占比（0–1）。
 */
export function diffRgbaBuffers(a, b, region = null, width = 180, height = 320) {
  const x0 = region ? Math.max(0, Math.floor(region.x)) : 0;
  const y0 = region ? Math.max(0, Math.floor(region.y)) : 0;
  const x1 = region ? Math.min(width, Math.ceil(region.x + region.w)) : width;
  const y1 = region ? Math.min(height, Math.ceil(region.y + region.h)) : height;
  let totalDiff = 0;
  let changed = 0;
  let count = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const idx = (y * width + x) * 4;
      const d =
        (Math.abs(a[idx] - b[idx]) +
          Math.abs(a[idx + 1] - b[idx + 1]) +
          Math.abs(a[idx + 2] - b[idx + 2])) /
        3;
      totalDiff += d;
      if (d > 10) changed++;
      count++;
    }
  }
  return {
    mae: count > 0 ? Math.round((totalDiff / count) * 100) / 100 : 0,
    changedRatio: count > 0 ? Math.round((changed / count) * 10000) / 10000 : 0,
  };
}

/**
 * 对比两段视频在多个时刻的视觉差异，用于证明替换真实输入确实改变了输出画面。
 */
export async function compareVideosVisually(videoPathA, videoPathB, sampleTimes = [1.5, 3.0, 5.2]) {
  const perTime = [];
  let maxMae = 0;
  let maxChangedRatio = 0;
  for (const t of sampleTimes) {
    const fa = await sampleFrameMetrics(videoPathA, t, 180, 320);
    const fb = await sampleFrameMetrics(videoPathB, t, 180, 320);
    const diff = diffRgbaBuffers(fa.rgba, fb.rgba, null, 180, 320);
    if (diff.mae > maxMae) maxMae = diff.mae;
    if (diff.changedRatio > maxChangedRatio) maxChangedRatio = diff.changedRatio;
    perTime.push({ timeSec: t, mae: diff.mae, changedRatio: diff.changedRatio });
  }
  return {
    different: maxMae >= 3.0 && maxChangedRatio >= 0.04,
    maxMae,
    maxChangedRatio,
    samples: perTime,
  };
}

/**
 * 探测宿主工程的工具栈（只读检查，绝不修改宿主工程）。
 */
export function detectHostProject(projectDir = process.cwd()) {
  const dir = resolve(projectDir);
  const tools = [];
  let framework = 'plain-folder';
  const pkgPath = join(dir, 'package.json');
  if (existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
      const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
      if (deps.remotion || deps['@remotion/cli']) {
        framework = 'remotion';
        tools.push('remotion');
      } else if (deps.vite || deps.three || deps.react) {
        framework = 'web-video';
        tools.push('node-web');
      } else {
        framework = 'node-project';
        tools.push('node');
      }
    } catch {
      framework = 'node-project';
    }
  } else if (existsSync(join(dir, 'pyproject.toml')) || existsSync(join(dir, 'requirements.txt'))) {
    framework = 'python-project';
    tools.push('python');
  }

  let hasFfmpeg = false;
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore', timeout: 3000 });
    hasFfmpeg = true;
    tools.push('ffmpeg');
  } catch {
    hasFfmpeg = false;
  }

  return {
    framework,
    tools,
    hasFfmpeg,
    preservedExistingStructure: true,
  };
}
