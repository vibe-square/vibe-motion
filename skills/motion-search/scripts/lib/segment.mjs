import { execFile } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, extname, resolve } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/**
 * 解析秒数或 MM:SS(.d) / HH:MM:SS(.d) 时间码。
 */
export function parseTimecode(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.max(0, raw);
  const str = String(raw).trim().replace(',', '.');
  if (/^\d+(?:\.\d+)?$/.test(str)) return Number(str);
  const parts = str.split(':').map(Number);
  if (parts.some((n) => !Number.isFinite(n))) return null;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return null;
}

function parseSrtOrVtt(content) {
  const normalized = content.replace(/\r\n?/g, '\n').replace(/^WEBVTT[^\n]*\n+/, '');
  const blocks = normalized.split(/\n{2,}/);
  const cues = [];
  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    const timeIdx = lines.findIndex((l) => l.includes('-->'));
    if (timeIdx < 0) continue;
    const [rawStart, rawEnd] = lines[timeIdx].split('-->').map((s) => s.trim().split(/\s+/)[0]);
    const start = parseTimecode(rawStart);
    const end = parseTimecode(rawEnd);
    const text = lines.slice(timeIdx + 1).join(' ').trim();
    if (start !== null && end !== null && text) {
      cues.push({ start: Number(start.toFixed(2)), end: Number(end.toFixed(2)), text });
    }
  }
  return cues;
}

function estimateSpeakingSeconds(text) {
  const clean = String(text || '').replace(/\s+/g, '');
  if (!clean) return null;
  const cjk = (clean.match(/[\u4e00-\u9fff]/g) || []).length;
  const latinWords = (String(text || '').match(/[A-Za-z0-9]+/g) || []).length;
  const sec = cjk / 4.2 + latinWords / 2.5;
  return Math.max(1.5, Number(sec.toFixed(1)));
}

function splitSentences(text) {
  return String(text || '')
    .split(/(?<=[。！？!?；;\n])/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function inferAspectLabel(width, height) {
  if (!width || !height) return null;
  const ratio = width / height;
  if (Math.abs(ratio - 9 / 16) < 0.08) return '9:16';
  if (Math.abs(ratio - 16 / 9) < 0.08) return '16:9';
  if (Math.abs(ratio - 1) < 0.08) return '1:1';
  if (Math.abs(ratio - 4 / 5) < 0.08) return '4:5';
  return `${width}x${height}`;
}

async function probeVideoReadOnly(videoPath) {
  const abs = resolve(videoPath);
  if (!existsSync(abs)) {
    return { exists: false, fileName: basename(abs), error: '文件不存在' };
  }
  const st = statSync(abs);
  if (!st.isFile()) {
    return { exists: false, fileName: basename(abs), error: '目标不是普通文件' };
  }
  try {
    const { stdout } = await execFileAsync(
      'ffprobe',
      ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', abs],
      { timeout: 10000 },
    );
    const data = JSON.parse(stdout);
    const vStream = (data.streams || []).find((s) => s.codec_type === 'video');
    const aStream = (data.streams || []).find((s) => s.codec_type === 'audio');
    const duration = Number(data.format?.duration ?? vStream?.duration ?? 0);
    const width = Number(vStream?.width ?? 0) || null;
    const height = Number(vStream?.height ?? 0) || null;
    return {
      exists: true,
      fileName: basename(abs),
      isVideo: Boolean(vStream),
      width,
      height,
      aspect: inferAspectLabel(width, height),
      duration: Number.isFinite(duration) && duration > 0 ? Number(duration.toFixed(2)) : null,
      hasAudio: Boolean(aStream),
      visualInspected: false,
      audioListened: false,
      honestyNote: '仅读取了视频封装元数据（分辨率/时长/音轨），未看画面内容也未听音频内容。',
    };
  } catch (err) {
    return {
      exists: true,
      fileName: basename(abs),
      isVideo: null,
      visualInspected: false,
      audioListened: false,
      error: `ffprobe 读取失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/**
 * 严格只读地检查用户明确指向的片段来源（文稿/字幕/时间线 JSON/显式视频元数据）。
 * 绝不扫描整个工程目录，绝不修改任何文件，绝不假装看过或听过视频。
 */
export async function inspectTargetSegment({
  scriptPath = null,
  srtPath = null,
  timelinePath = null,
  videoPaths = [],
  start = null,
  end = null,
  lineRange = null,
  text = null,
} = {}) {
  const startSec = parseTimecode(start);
  const endSec = parseTimecode(end);
  const result = {
    readOnly: true,
    hasTimecodes: startSec !== null || endSec !== null,
    range: {
      start: startSec,
      end: endSec,
      duration: startSec !== null && endSec !== null && endSec > startSec ? Number((endSec - startSec).toFixed(2)) : null,
    },
    segmentText: '',
    sentenceAnchors: [],
    beforeContext: '',
    afterContext: '',
    estimatedDuration: null,
    videos: [],
    visualInspected: false,
    audioListened: false,
  };

  if (text && String(text).trim()) {
    result.segmentText = String(text).trim();
    result.sentenceAnchors = splitSentences(result.segmentText).map((s, idx) => ({
      anchor: `第 ${idx + 1} 句`,
      text: s,
    }));
    result.estimatedDuration = estimateSpeakingSeconds(result.segmentText);
  }

  if (srtPath) {
    const abs = resolve(srtPath);
    if (!existsSync(abs)) throw new Error(`字幕文件不存在: ${basename(abs)}`);
    const cues = parseSrtOrVtt(readFileSync(abs, 'utf8'));
    let picked = cues;
    let firstIdx = 0;
    let lastIdx = cues.length - 1;
    if (startSec !== null || endSec !== null) {
      const s = startSec ?? 0;
      const e = endSec ?? Infinity;
      const indices = [];
      cues.forEach((c, idx) => {
        if (c.end > s && c.start < e) indices.push(idx);
      });
      if (indices.length > 0) {
        firstIdx = indices[0];
        lastIdx = indices[indices.length - 1];
        picked = indices.map((i) => cues[i]);
      } else {
        picked = [];
      }
    }
    result.hasTimecodes = cues.length > 0;
    result.segmentText = picked.map((c) => c.text).join(' ');
    result.sentenceAnchors = picked.map((c, idx) => ({
      anchor: `${c.start}s–${c.end}s`,
      index: idx + 1,
      start: c.start,
      end: c.end,
      text: c.text,
    }));
    if (picked.length > 0) {
      if (result.range.start === null) result.range.start = picked[0].start;
      if (result.range.end === null) result.range.end = picked[picked.length - 1].end;
      result.range.duration = Number((result.range.end - result.range.start).toFixed(2));
      result.beforeContext = firstIdx > 0 ? cues[firstIdx - 1].text : '';
      result.afterContext = lastIdx + 1 < cues.length ? cues[lastIdx + 1].text : '';
    }
  }

  if (scriptPath) {
    const abs = resolve(scriptPath);
    if (!existsSync(abs)) throw new Error(`文稿文件不存在: ${basename(abs)}`);
    const allLines = readFileSync(abs, 'utf8').replace(/\r\n?/g, '\n').split('\n');
    let from = 1;
    let to = allLines.length;
    if (lineRange) {
      const m = /^(\d+)(?:\s*[-–~:]\s*(\d+))?$/.exec(String(lineRange).trim());
      if (m) {
        from = Math.max(1, Number(m[1]));
        to = m[2] ? Math.min(allLines.length, Number(m[2])) : from;
      }
    }
    const pickedLines = allLines.slice(from - 1, to).filter((l) => l.trim().length > 0);
    const beforeLines = allLines.slice(Math.max(0, from - 3), from - 1).filter((l) => l.trim().length > 0);
    const afterLines = allLines.slice(to, Math.min(allLines.length, to + 2)).filter((l) => l.trim().length > 0);

    result.segmentText = pickedLines.join('\n');
    result.beforeContext = beforeLines.join('\n');
    result.afterContext = afterLines.join('\n');
    result.sentenceAnchors = splitSentences(result.segmentText).map((s, idx) => ({
      anchor: `第 ${idx + 1} 句`,
      text: s,
    }));
    result.estimatedDuration = estimateSpeakingSeconds(result.segmentText);
  }

  if (timelinePath) {
    const abs = resolve(timelinePath);
    if (!existsSync(abs)) throw new Error(`时间线文件不存在: ${basename(abs)}`);
    const ext = extname(abs).toLowerCase();
    if (ext === '.json') {
      const parsed = JSON.parse(readFileSync(abs, 'utf8'));
      const beats = Array.isArray(parsed?.beats)
        ? parsed.beats
        : Array.isArray(parsed?.segments)
          ? parsed.segments
          : [];
      result.timelineSummary = {
        fileName: basename(abs),
        duration: parsed?.duration ?? null,
        aspect: parsed?.aspect ?? parsed?.aspectRatio ?? null,
        itemCount: beats.length,
        items: beats.slice(0, 12),
      };
      if (parsed?.duration && result.range.duration === null) {
        result.range.duration = Number(parsed.duration);
      }
    }
  }

  for (const vp of videoPaths) {
    if (!vp) continue;
    result.videos.push(await probeVideoReadOnly(vp));
  }

  return result;
}
