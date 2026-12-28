import { existsSync, readFileSync, statSync } from 'node:fs';
import { isAbsolute, normalize, relative, resolve, dirname } from 'node:path';

export const MOTION_SCHEMA_VERSION = 1;
export const ALLOWED_PROMPT_ORIGINS = ['recorded', 'derived', 'original'];

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const CORE_KEYS = new Set([
  'schemaVersion',
  'id',
  'caseId',
  'title',
  'intent',
  'video',
  'start',
  'end',
  'prompt',
  'variables',
  'beats',
  'assets',
  'rights',
  'parentId',
]);

const REMOTE_URL_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//;
const WINDOWS_ABS_RE = /^[A-Za-z]:[\\/]/;
const ABSOLUTE_PATH_PATTERNS = [
  /\/Users\/[^\s"'`]+/,
  /\/home\/[^\s"'`]+/,
  /\/private\/var\/[^\s"'`]+/,
  /\/var\/folders\/[^\s"'`]+/,
  /[A-Za-z]:\\Users\\[^\s"'`]+/,
  /file:\/\/[^\s"'`]+/i,
];

/**
 * 递归净化普通 JSON 数据，剔除原型污染键，确保记录严格仅作数据使用。
 */
export function sanitizePlainData(value) {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizePlainData(item));
  }
  if (typeof value === 'object') {
    const out = Object.create(null);
    for (const [key, val] of Object.entries(value)) {
      if (FORBIDDEN_KEYS.has(key)) continue;
      out[key] = sanitizePlainData(val);
    }
    return { ...out };
  }
  return undefined;
}

/**
 * 校验相对媒体路径：禁止 URL、绝对路径、盘符路径以及向记录目录外越权遍历。
 */
export function isSafeRelativeMediaPath(rawPath) {
  if (typeof rawPath !== 'string') return false;
  const trimmed = rawPath.trim();
  if (!trimmed) return false;
  if (trimmed.includes('\0')) return false;
  if (REMOTE_URL_RE.test(trimmed)) return false;
  if (trimmed.startsWith('data:') || trimmed.startsWith('javascript:')) return false;
  if (isAbsolute(trimmed) || WINDOWS_ABS_RE.test(trimmed) || trimmed.startsWith('~')) return false;
  const normalized = normalize(trimmed).replace(/\\/g, '/');
  if (normalized === '..' || normalized.startsWith('../') || normalized.includes('/../')) {
    return false;
  }
  return true;
}

/**
 * 在记录目录内安全解析相对路径，防止符号链接或 `..` 越权读取记录目录之外的文件。
 */
export function resolveSafeRecordPath(recordDir, relPath) {
  if (!isSafeRelativeMediaPath(relPath)) {
    throw new Error(`不安全的相对路径（禁止绝对路径、URL 或跨目录遍历）: ${String(relPath)}`);
  }
  const base = resolve(recordDir);
  const full = resolve(base, relPath);
  const rel = relative(base, full);
  if (rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error(`路径越界，超出记录目录范围: ${relPath}`);
  }
  return full;
}

/**
 * 递归扫描 JSON 值中是否包含本机绝对路径或 file:// 泄露。
 */
export function findLeakedLocalPaths(value, prefix = '$') {
  const hits = [];
  if (typeof value === 'string') {
    for (const re of ABSOLUTE_PATH_PATTERNS) {
      if (re.test(value)) {
        hits.push(`${prefix}: ${value}`);
        break;
      }
    }
    return hits;
  }
  if (Array.isArray(value)) {
    value.forEach((item, idx) => {
      hits.push(...findLeakedLocalPaths(item, `${prefix}[${idx}]`));
    });
    return hits;
  }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      hits.push(...findLeakedLocalPaths(v, `${prefix}.${k}`));
    }
  }
  return hits;
}

/**
 * 严格校验 motion.json 数据对象，返回标准化对象（保留合法额外字段）及错误列表。
 */
export function validateMotionRecord(raw) {
  const errors = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, errors: ['motion.json 顶层必须是 JSON 对象'], record: null };
  }
  const data = sanitizePlainData(raw);

  if (data.schemaVersion !== MOTION_SCHEMA_VERSION) {
    errors.push(`schemaVersion 必须为 ${MOTION_SCHEMA_VERSION}，收到: ${String(data.schemaVersion)}`);
  }
  if (typeof data.id !== 'string' || !data.id.trim()) {
    errors.push('id 必须为非空字符串');
  }
  if (data.caseId !== null && data.caseId !== undefined && (typeof data.caseId !== 'string' || !data.caseId.trim())) {
    errors.push('caseId 必须为非空字符串或 null');
  }
  if (typeof data.title !== 'string' || !data.title.trim()) {
    errors.push('title 必须为非空字符串');
  }
  if (typeof data.intent !== 'string' || !data.intent.trim()) {
    errors.push('intent 必须为非空字符串');
  }
  if (typeof data.video !== 'string' || !isSafeRelativeMediaPath(data.video)) {
    errors.push(`video 必须为相对记录目录的安全路径，收到: ${String(data.video)}`);
  }
  if (typeof data.start !== 'number' || !Number.isFinite(data.start) || data.start < 0) {
    errors.push(`start 必须为 >= 0 的有限数字，收到: ${String(data.start)}`);
  }
  if (typeof data.end !== 'number' || !Number.isFinite(data.end) || data.end <= (typeof data.start === 'number' ? data.start : 0)) {
    errors.push(`end 必须为大于 start 的有限数字，收到: ${String(data.end)}`);
  }

  // prompt
  if (!data.prompt || typeof data.prompt !== 'object' || Array.isArray(data.prompt)) {
    errors.push('prompt 必须为对象，包含 original、template、origin');
  } else {
    if (data.prompt.original !== null && typeof data.prompt.original !== 'string') {
      errors.push('prompt.original 必须为字符串或 null');
    }
    if (typeof data.prompt.original === 'string' && !data.prompt.original.trim()) {
      errors.push('prompt.original 若为字符串则不能为空白（无历史原文请填 null）');
    }
    if (typeof data.prompt.template !== 'string') {
      errors.push('prompt.template 必须为字符串');
    }
    if (!ALLOWED_PROMPT_ORIGINS.includes(data.prompt.origin)) {
      errors.push(`prompt.origin 必须为 ${ALLOWED_PROMPT_ORIGINS.join(' / ')} 之一，收到: ${String(data.prompt.origin)}`);
    }
    if (data.prompt.original === null && (data.prompt.origin === 'recorded' || data.prompt.origin === 'original')) {
      errors.push(`prompt.original 为 null 时，prompt.origin 不能设为 "${data.prompt.origin}"（不得把推导模板冒充原工程实录）`);
    }
    if (data.prompt.rendered !== undefined && typeof data.prompt.rendered !== 'string') {
      errors.push('prompt.rendered 若存在必须为字符串');
    }
    if (data.prompt.currentRunSource !== undefined && typeof data.prompt.currentRunSource !== 'string') {
      errors.push('prompt.currentRunSource 若存在必须为字符串');
    }
    if (
      data.prompt.upstream !== undefined &&
      data.prompt.upstream !== null &&
      (typeof data.prompt.upstream !== 'object' || Array.isArray(data.prompt.upstream))
    ) {
      errors.push('prompt.upstream 若存在必须为对象或 null');
    }
  }

  // variables
  const cleanVars = {};
  if (!data.variables || typeof data.variables !== 'object' || Array.isArray(data.variables)) {
    errors.push('variables 必须为键值对字典对象');
  } else {
    for (const [k, v] of Object.entries(data.variables)) {
      if (typeof v !== 'string') {
        errors.push(`variables["${k}"] 必须为字符串`);
      } else {
        cleanVars[k] = v;
      }
    }
  }

  // beats
  const cleanBeats = [];
  if (!Array.isArray(data.beats)) {
    errors.push('beats 必须为数组');
  } else {
    data.beats.forEach((b, idx) => {
      if (!b || typeof b !== 'object' || Array.isArray(b)) {
        errors.push(`beats[${idx}] 必须为对象`);
        return;
      }
      if (typeof b.at !== 'number' || !Number.isFinite(b.at) || b.at < 0) {
        errors.push(`beats[${idx}].at 必须为 >= 0 的有限数字`);
      }
      if (typeof b.action !== 'string' || !b.action.trim()) {
        errors.push(`beats[${idx}].action 必须为非空字符串`);
      }
      if (typeof b.at === 'number' && Number.isFinite(b.at) && typeof b.action === 'string' && b.action.trim()) {
        const beatExtra = {};
        for (const [bk, bv] of Object.entries(b)) {
          if (bk !== 'at' && bk !== 'action') beatExtra[bk] = bv;
        }
        cleanBeats.push({ at: roundSec(b.at), action: b.action.trim(), ...beatExtra });
      }
    });
  }

  // assets
  const cleanAssets = [];
  if (!Array.isArray(data.assets)) {
    errors.push('assets 必须为数组');
  } else {
    data.assets.forEach((a, idx) => {
      if (!a || typeof a !== 'object' || Array.isArray(a)) {
        errors.push(`assets[${idx}] 必须为对象 { role, path }`);
        return;
      }
      if (typeof a.role !== 'string' || !a.role.trim()) {
        errors.push(`assets[${idx}].role 必须为非空字符串`);
      }
      if (typeof a.path !== 'string' || !isSafeRelativeMediaPath(a.path)) {
        errors.push(`assets[${idx}].path 必须为安全相对路径，收到: ${String(a.path)}`);
      }
      if (typeof a.role === 'string' && a.role.trim() && typeof a.path === 'string' && isSafeRelativeMediaPath(a.path)) {
        cleanAssets.push({ role: a.role.trim(), path: a.path.trim().replace(/\\/g, '/') });
      }
    });
  }

  if (typeof data.rights !== 'string' || !data.rights.trim()) {
    errors.push('rights 必须为非空字符串（如 "local-only"）');
  }
  if (data.parentId !== null && data.parentId !== undefined && (typeof data.parentId !== 'string' || !data.parentId.trim())) {
    errors.push('parentId 必须为非空字符串或 null');
  }

  const leaked = findLeakedLocalPaths(data);
  if (leaked.length > 0) {
    errors.push(`检测到本机路径泄露（motion.json 仅允许相对路径）: ${leaked[0]}`);
  }

  if (errors.length > 0) {
    return { valid: false, errors, record: null };
  }

  const extras = {};
  for (const [k, v] of Object.entries(data)) {
    if (!CORE_KEYS.has(k)) extras[k] = v;
  }

  cleanBeats.sort((a, b) => a.at - b.at);

  const promptExtras = {};
  for (const [pk, pv] of Object.entries(data.prompt)) {
    if (pk !== 'original' && pk !== 'template' && pk !== 'origin' && pv !== undefined) {
      promptExtras[pk] = pv;
    }
  }

  const record = {
    schemaVersion: MOTION_SCHEMA_VERSION,
    id: data.id.trim(),
    caseId: data.caseId ? data.caseId.trim() : null,
    title: data.title.trim(),
    intent: data.intent.trim(),
    video: data.video.trim().replace(/\\/g, '/'),
    start: roundSec(data.start),
    end: roundSec(data.end),
    prompt: {
      original: data.prompt.original === null ? null : data.prompt.original,
      template: data.prompt.template,
      origin: data.prompt.origin,
      ...promptExtras,
    },
    variables: cleanVars,
    beats: cleanBeats,
    assets: cleanAssets,
    rights: data.rights.trim(),
    parentId: data.parentId ? data.parentId.trim() : null,
    ...extras,
  };

  return { valid: true, errors: [], record };
}

/**
 * 读取并严格校验本地 motion.json 文件（或包含 motion.json 的目录）。
 * 只做数据读取与路径边界校验，绝不执行文件内任何代码或命令，也不发起网络下载。
 */
export function loadMotionRecord(fileOrDirPath) {
  const resolved = resolve(fileOrDirPath);
  if (!existsSync(resolved)) {
    throw new Error(`找不到 motion.json 路径: ${fileOrDirPath}`);
  }
  const st = statSync(resolved);
  const filePath = st.isDirectory() ? resolve(resolved, 'motion.json') : resolved;
  if (!existsSync(filePath)) {
    throw new Error(`目录中未找到 motion.json: ${fileOrDirPath}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(filePath, 'utf8'));
  } catch (err) {
    throw new Error(`motion.json 不是合法 UTF-8 JSON: ${err instanceof Error ? err.message : String(err)}`);
  }
  const result = validateMotionRecord(parsed);
  if (!result.valid || !result.record) {
    throw new Error(`motion.json 校验失败:\n- ${result.errors.join('\n- ')}`);
  }
  const recordDir = dirname(filePath);
  // 校验相对媒体路径在目录内（不强制要求上游视频一定存在，由调用方决定是否使用）
  const resolvedVideo = resolveSafeRecordPath(recordDir, result.record.video);
  const resolvedAssets = result.record.assets.map((asset) => ({
    ...asset,
    resolvedPath: resolveSafeRecordPath(recordDir, asset.path),
    exists: existsSync(resolveSafeRecordPath(recordDir, asset.path)),
  }));
  return {
    filePath,
    recordDir,
    record: result.record,
    videoPath: resolvedVideo,
    videoExists: existsSync(resolvedVideo),
    resolvedAssets,
  };
}

/**
 * 构造符合共享格式且经过隐私与 schema 校验的 motion.json 对象。
 */
export function buildMotionRecord(input) {
  const rawOriginal = input.prompt?.original ?? null;
  const defaultOrigin = rawOriginal === null ? 'derived' : 'recorded';
  const promptObj = {
    original: rawOriginal,
    template: input.prompt?.template ?? '',
    origin: input.prompt?.origin ?? defaultOrigin,
  };
  if (input.prompt && typeof input.prompt === 'object') {
    for (const [pk, pv] of Object.entries(input.prompt)) {
      if (pk !== 'original' && pk !== 'template' && pk !== 'origin' && pv !== undefined) {
        promptObj[pk] = sanitizePlainData(pv);
      }
    }
  }

  const candidate = {
    schemaVersion: MOTION_SCHEMA_VERSION,
    id: input.id,
    caseId: input.caseId ?? null,
    title: input.title,
    intent: input.intent,
    video: input.video,
    start: roundSec(input.start ?? 0),
    end: roundSec(input.end),
    prompt: promptObj,
    variables: input.variables ?? {},
    beats: (input.beats ?? []).map((b) => ({
      at: roundSec(b.at),
      action: b.action,
    })),
    assets: input.assets ?? [],
    rights: input.rights ?? 'local-only',
    parentId: input.parentId ?? null,
    ...(input.extras ? sanitizePlainData(input.extras) : {}),
  };
  const check = validateMotionRecord(candidate);
  if (!check.valid || !check.record) {
    throw new Error(`生成的 motion.json 未通过校验:\n- ${check.errors.join('\n- ')}`);
  }
  return check.record;
}

export function roundSec(n) {
  return Math.round(Number(n) * 1000) / 1000;
}

export function slugifyId(raw, fallback = 'clip') {
  const ascii = String(raw || '')
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 42);
  return ascii || fallback;
}
