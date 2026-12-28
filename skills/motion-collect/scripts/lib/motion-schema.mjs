import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, normalize, relative, resolve } from 'node:path';

export const SCHEMA_VERSION = 1;
export const VALID_PROMPT_ORIGINS = ['recorded', 'derived', 'original'];
export const RECOMMENDED_RIGHTS = [
  'local-only',
  'internal-preview',
  'shareable-demo',
  'public-original',
];

export const CORE_MOTION_KEYS = new Set([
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

const VARIABLE_RE = /\{\{\s*([^{}]+?)\s*\}\}/g;
const CASE_ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const RECORD_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/;
const MAX_JSON_BYTES = 2 * 1024 * 1024;
const FORBIDDEN_PROTO_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** 与仓库 src/lib/prompt.ts 保持一致的变量提取逻辑。 */
export function extractVariableNames(template) {
  if (typeof template !== 'string') return [];
  const names = [];
  for (const match of template.matchAll(VARIABLE_RE)) {
    const name = match[1].trim();
    if (name && !names.includes(name)) names.push(name);
  }
  return names;
}

/** 与仓库 src/lib/prompt.ts 保持一致的函数式替换，避免 $&/$1 误解析。 */
export function resolvePrompt(template, values = {}) {
  const remaining = new Set();
  const text = String(template ?? '').replace(VARIABLE_RE, (match, rawName) => {
    const name = rawName.trim();
    const val = typeof values[name] === 'string' ? values[name].trim() : '';
    if (!val) {
      remaining.add(name);
      return match;
    }
    return val;
  });
  return { text, remaining: [...remaining] };
}

export function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 递归剔除原型污染键，确保外部 JSON 仅作为纯数据处理。 */
export function sanitizeDataOnly(value, depth = 0) {
  if (depth > 20) return null;
  if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeDataOnly(item, depth + 1));
  }
  if (isPlainObject(value)) {
    const out = Object.create(null);
    for (const [k, v] of Object.entries(value)) {
      if (FORBIDDEN_PROTO_KEYS.has(k)) continue;
      out[k] = sanitizeDataOnly(v, depth + 1);
    }
    return Object.assign({}, out);
  }
  return null;
}

export function readMotionJsonFile(filePath) {
  const abs = resolve(filePath);
  if (!existsSync(abs)) {
    throw new Error(`找不到 motion.json 文件：${abs}`);
  }
  const st = statSync(abs);
  if (!st.isFile()) {
    throw new Error(`路径不是普通文件：${abs}`);
  }
  if (st.size > MAX_JSON_BYTES) {
    throw new Error(`motion.json 体积超过上限（${MAX_JSON_BYTES} bytes）`);
  }
  const raw = readFileSync(abs, 'utf8');
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(`motion.json 不是合法 UTF-8 JSON：${err instanceof Error ? err.message : String(err)}`);
  }
  if (!isPlainObject(parsed)) {
    throw new Error('motion.json 顶层必须是 JSON 对象');
  }
  return sanitizeDataOnly(parsed);
}

/**
 * 校验相对媒体/资产路径：禁止绝对路径、URL、目录穿越与软链逃逸。
 */
export function validateSafeRelativePath(relPath, baseDir = null) {
  if (typeof relPath !== 'string' || relPath.trim().length === 0) {
    return { ok: false, reason: '路径必须是非空字符串' };
  }
  const trimmed = relPath.trim();
  if (trimmed.includes('\0')) {
    return { ok: false, reason: '路径包含非法空字节' };
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed) || /^data:/i.test(trimmed)) {
    return { ok: false, reason: `禁止使用远程或 URI 路径：${trimmed}` };
  }
  if (trimmed.startsWith('~') || isAbsolute(trimmed) || /^[a-zA-Z]:[\\/]/.test(trimmed) || trimmed.startsWith('\\\\')) {
    return { ok: false, reason: `禁止使用绝对路径或家目录路径：${trimmed}` };
  }
  const normalized = normalize(trimmed).replace(/\\/g, '/');
  if (normalized === '.' || normalized === '..' || normalized.startsWith('../') || normalized.includes('/../')) {
    return { ok: false, reason: `禁止目录穿越路径：${trimmed}` };
  }
  if (baseDir) {
    const absBase = resolve(baseDir);
    const absTarget = resolve(absBase, normalized);
    const rel = relative(absBase, absTarget);
    if (rel.startsWith('..') || isAbsolute(rel)) {
      return { ok: false, reason: `解析后的路径越出包目录：${trimmed}` };
    }
    if (existsSync(absBase) && existsSync(absTarget)) {
      const realBase = realpathSync(absBase);
      const realTarget = realpathSync(absTarget);
      const realRel = relative(realBase, realTarget);
      if (realRel.startsWith('..') || isAbsolute(realRel)) {
        return { ok: false, reason: `软链接越出包目录范围：${trimmed}` };
      }
    }
    return { ok: true, normalized, resolvedPath: absTarget };
  }
  return { ok: true, normalized, resolvedPath: null };
}

const PRIVACY_RULES = [
  { kind: 'macos-home-path', re: /\/Users\/[^\s"'`<>|]+/g },
  { kind: 'linux-home-path', re: /\/home\/[^\s"'`<>|]+/g },
  { kind: 'macos-private-var', re: /\/(?:private\/)?var\/folders\/[^\s"'`<>|]+/g },
  { kind: 'windows-home-path', re: /[A-Za-z]:[\\/]Users[\\/][^\s"'`<>|]+/g },
  { kind: 'file-uri', re: /file:\/\/[^\s"'`<>|]+/gi },
  { kind: 'github-token', re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g },
  { kind: 'github-pat', re: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g },
  { kind: 'api-secret-key', re: /\bsk-[A-Za-z0-9_-]{20,}\b/g },
  { kind: 'google-api-key', re: /\bAIza[0-9A-Za-z_-]{25,}\b/g },
  { kind: 'bearer-token', re: /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/g },
  { kind: 'url-secret-query', re: /[?&](?:token|access_token|api_key|apikey|secret|sig|signature)=[^&\s"'`]+/gi },
];

function redactSample(matchText) {
  if (matchText.length <= 16) return `${matchText.slice(0, 6)}…`;
  return `${matchText.slice(0, 10)}…(${matchText.length} chars)`;
}

/** 扫描字符串或 JSON 结构中是否混入本机绝对路径、file:// 或敏感凭据。 */
export function scanForPrivacyLeaks(value, pathPrefix = '$', findings = []) {
  if (typeof value === 'string') {
    for (const rule of PRIVACY_RULES) {
      rule.re.lastIndex = 0;
      const m = rule.re.exec(value);
      if (m) {
        findings.push({
          field: pathPrefix,
          kind: rule.kind,
          sample: redactSample(m[0]),
        });
      }
    }
    return findings;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      scanForPrivacyLeaks(value[i], `${pathPrefix}[${i}]`, findings);
    }
    return findings;
  }
  if (isPlainObject(value)) {
    for (const [k, v] of Object.entries(value)) {
      scanForPrivacyLeaks(v, `${pathPrefix}.${k}`, findings);
    }
  }
  return findings;
}

/** 从上游 motion.json 提取可安全保留的额外字段（不含本机路径与敏感串）。 */
export function extractSafeExtraFields(upstreamRecord) {
  const preserved = {};
  const stripped = [];
  if (!isPlainObject(upstreamRecord)) return { preserved, stripped };
  for (const [k, v] of Object.entries(upstreamRecord)) {
    if (CORE_MOTION_KEYS.has(k) || FORBIDDEN_PROTO_KEYS.has(k)) continue;
    const clean = sanitizeDataOnly(v);
    const leaks = scanForPrivacyLeaks(clean, `$.${k}`);
    if (leaks.length > 0) {
      stripped.push({ key: k, reasons: leaks.map((l) => l.kind) });
    } else {
      preserved[k] = clean;
    }
  }
  return { preserved, stripped };
}

/** 校验 motion.json 数据结构、提示词真实性、路径与隐私边界。 */
export function validateMotionRecord(raw, options = {}) {
  const {
    baseDir = null,
    videoDuration = null,
    requireAssetsExist = Boolean(baseDir),
    strict = false,
  } = options;

  const errors = [];
  const warnings = [];

  if (!isPlainObject(raw)) {
    return {
      ok: false,
      errors: [{ code: 'schema.root', message: 'motion.json 顶层必须是对象' }],
      warnings,
      privacyLeaks: [],
    };
  }

  if (raw.schemaVersion !== SCHEMA_VERSION) {
    errors.push({
      code: 'schema.version',
      message: `schemaVersion 必须为 ${SCHEMA_VERSION}，当前为 ${JSON.stringify(raw.schemaVersion)}`,
    });
  }

  if (typeof raw.id !== 'string' || !RECORD_ID_RE.test(raw.id.trim())) {
    errors.push({
      code: 'schema.id',
      message: `id 必须为非空记录标识（仅含字母、数字、._-，长度 1–80），当前为 ${JSON.stringify(raw.id)}`,
    });
  }

  if (raw.caseId !== null) {
    if (typeof raw.caseId !== 'string' || !CASE_ID_RE.test(raw.caseId.trim())) {
      errors.push({
        code: 'schema.caseId',
        message: `caseId 必须为 null 或小写英文连字符案例 ID，当前为 ${JSON.stringify(raw.caseId)}`,
      });
    }
  }

  if (typeof raw.title !== 'string' || raw.title.trim().length === 0) {
    errors.push({ code: 'schema.title', message: 'title 必须是非空字符串' });
  }
  if (typeof raw.intent !== 'string' || raw.intent.trim().length === 0) {
    errors.push({ code: 'schema.intent', message: 'intent 必须是非空字符串' });
  }

  // video 路径校验
  const videoPathCheck = validateSafeRelativePath(raw.video, baseDir);
  if (!videoPathCheck.ok) {
    errors.push({ code: 'schema.video', message: `video 路径非法：${videoPathCheck.reason}` });
  } else if (baseDir && requireAssetsExist && !existsSync(videoPathCheck.resolvedPath)) {
    errors.push({ code: 'media.video.missing', message: `找不到相对视频文件：${raw.video}` });
  }

  // start / end 时间边界校验
  const startOk = typeof raw.start === 'number' && Number.isFinite(raw.start) && raw.start >= 0;
  const endOk = typeof raw.end === 'number' && Number.isFinite(raw.end) && raw.end > 0;
  if (!startOk) {
    errors.push({ code: 'schema.start', message: `start 必须是 >= 0 的有限秒数，当前为 ${String(raw.start)}` });
  }
  if (!endOk) {
    errors.push({ code: 'schema.end', message: `end 必须是 > 0 的有限秒数，当前为 ${String(raw.end)}` });
  }
  if (startOk && endOk && raw.end <= raw.start) {
    errors.push({
      code: 'schema.time_range',
      message: `end (${raw.end}) 必须大于 start (${raw.start})`,
    });
  }
  const durationTolerance = 0.15;
  if (typeof videoDuration === 'number' && Number.isFinite(videoDuration) && videoDuration > 0) {
    if (startOk && raw.start >= videoDuration) {
      errors.push({
        code: 'media.start_out_of_bounds',
        message: `start (${raw.start}s) 超出视频实际时长 (${videoDuration.toFixed(3)}s)`,
      });
    }
    if (endOk && raw.end > videoDuration + durationTolerance) {
      errors.push({
        code: 'media.end_out_of_bounds',
        message: `end (${raw.end}s) 超出视频实际时长 (${videoDuration.toFixed(3)}s)`,
      });
    }
  }

  // prompt 真实性与来历校验
  if (!isPlainObject(raw.prompt)) {
    errors.push({ code: 'schema.prompt', message: 'prompt 必须是包含 original、template、origin 的对象' });
  } else {
    const { original, template, origin } = raw.prompt;
    if (original !== null && (typeof original !== 'string' || original.trim().length === 0)) {
      errors.push({
        code: 'schema.prompt.original',
        message: 'prompt.original 必须是非空字符串或 null（缺失原提示词时请填 null）',
      });
    }
    if (typeof template !== 'string' || template.trim().length === 0) {
      errors.push({ code: 'schema.prompt.template', message: 'prompt.template 必须是非空字符串' });
    }
    if (typeof origin !== 'string' || !VALID_PROMPT_ORIGINS.includes(origin)) {
      errors.push({
        code: 'schema.prompt.origin',
        message: `prompt.origin 必须是 ${VALID_PROMPT_ORIGINS.join(' | ')} 之一，当前为 ${JSON.stringify(origin)}`,
      });
    }
    if (original === null && (origin === 'recorded' || origin === 'original')) {
      errors.push({
        code: 'prompt.provenance_conflict',
        message: `prompt.original 为 null 时，prompt.origin 不能标为 "${origin}"（禁止把推导内容冒充原文）`,
      });
    }
    if (raw.prompt.rendered !== undefined && typeof raw.prompt.rendered !== 'string') {
      errors.push({
        code: 'schema.prompt.rendered',
        message: 'prompt.rendered 若存在必须为字符串',
      });
    }
    if (raw.prompt.currentRunSource !== undefined && typeof raw.prompt.currentRunSource !== 'string') {
      errors.push({
        code: 'schema.prompt.currentRunSource',
        message: 'prompt.currentRunSource 若存在必须为字符串',
      });
    }
    if (raw.prompt.upstream !== undefined && raw.prompt.upstream !== null && !isPlainObject(raw.prompt.upstream)) {
      errors.push({
        code: 'schema.prompt.upstream',
        message: 'prompt.upstream 若存在必须为对象或 null',
      });
    }
  }

  // variables 校验
  if (!isPlainObject(raw.variables)) {
    errors.push({ code: 'schema.variables', message: 'variables 必须是键值对字典对象' });
  } else {
    for (const [k, v] of Object.entries(raw.variables)) {
      if (!k.trim()) {
        errors.push({ code: 'schema.variables.empty_key', message: 'variables 包含空变量名' });
      }
      if (typeof v !== 'string' || v.trim().length === 0) {
        errors.push({
          code: 'schema.variables.value',
          message: `variables["${k}"] 必须是非空字符串`,
        });
      }
    }
    if (isPlainObject(raw.prompt) && typeof raw.prompt.template === 'string') {
      const templateVars = extractVariableNames(raw.prompt.template);
      for (const v of templateVars) {
        if (!(v in raw.variables) || typeof raw.variables[v] !== 'string' || !raw.variables[v].trim()) {
          errors.push({
            code: 'prompt.variables.missing',
            message: `prompt.template 中的变量 {{${v}}} 在 variables 中缺失或为空`,
          });
        }
      }
      const varSet = new Set(templateVars);
      for (const k of Object.keys(raw.variables)) {
        if (!varSet.has(k)) {
          const item = {
            code: 'prompt.variables.unused',
            message: `variables 中的键 "${k}" 未在 prompt.template 中被 {{${k}}} 引用`,
          };
          if (strict) errors.push(item);
          else warnings.push(item);
        }
      }
    }
  }

  // beats 校验（at 相对片段起点）
  const clipDuration = startOk && endOk ? raw.end - raw.start : null;
  if (!Array.isArray(raw.beats) || raw.beats.length === 0) {
    errors.push({ code: 'schema.beats', message: 'beats 必须是非空数组，每项为 { at, action }' });
  } else {
    let prevAt = -Infinity;
    for (let i = 0; i < raw.beats.length; i++) {
      const beat = raw.beats[i];
      if (!isPlainObject(beat)) {
        errors.push({ code: 'schema.beats.item', message: `beats[${i}] 必须是对象` });
        continue;
      }
      const atOk = typeof beat.at === 'number' && Number.isFinite(beat.at) && beat.at >= 0;
      if (!atOk) {
        errors.push({
          code: 'schema.beats.at',
          message: `beats[${i}].at 必须是 >= 0 的相对秒数，当前为 ${String(beat.at)}`,
        });
      } else {
        if (clipDuration !== null && beat.at > clipDuration + durationTolerance) {
          errors.push({
            code: 'schema.beats.out_of_bounds',
            message: `beats[${i}].at (${beat.at}s) 超出片段长度 (${clipDuration.toFixed(3)}s)`,
          });
        }
        if (beat.at < prevAt) {
          warnings.push({
            code: 'schema.beats.order',
            message: `beats[${i}].at (${beat.at}s) 小于前一个切点 (${prevAt}s)，建议按升序排列`,
          });
        }
        prevAt = beat.at;
      }
      if (typeof beat.action !== 'string' || beat.action.trim().length === 0) {
        errors.push({ code: 'schema.beats.action', message: `beats[${i}].action 必须是非空字符串` });
      }
    }
  }

  // assets 校验
  if (!Array.isArray(raw.assets)) {
    errors.push({ code: 'schema.assets', message: 'assets 必须是数组，元素格式为 { role, path }' });
  } else {
    for (let i = 0; i < raw.assets.length; i++) {
      const asset = raw.assets[i];
      if (!isPlainObject(asset)) {
        errors.push({ code: 'schema.assets.item', message: `assets[${i}] 必须是对象` });
        continue;
      }
      if (typeof asset.role !== 'string' || asset.role.trim().length === 0) {
        errors.push({ code: 'schema.assets.role', message: `assets[${i}].role 必须是非空字符串` });
      }
      const pathCheck = validateSafeRelativePath(asset.path, baseDir);
      if (!pathCheck.ok) {
        errors.push({
          code: 'schema.assets.path',
          message: `assets[${i}].path 非法：${pathCheck.reason}`,
        });
      } else if (baseDir && requireAssetsExist && !existsSync(pathCheck.resolvedPath)) {
        errors.push({
          code: 'schema.assets.missing',
          message: `assets[${i}].path 指向的文件不存在：${asset.path}`,
        });
      }
    }
  }

  // rights 校验
  if (typeof raw.rights !== 'string' || raw.rights.trim().length === 0) {
    errors.push({ code: 'schema.rights', message: 'rights 必须是非空授权范围字符串（默认 local-only）' });
  }

  // parentId 校验
  if (raw.parentId !== null) {
    if (typeof raw.parentId !== 'string' || !RECORD_ID_RE.test(raw.parentId.trim())) {
      errors.push({
        code: 'schema.parentId',
        message: `parentId 必须为 null 或合法记录 id，当前为 ${JSON.stringify(raw.parentId)}`,
      });
    } else if (typeof raw.id === 'string' && raw.parentId.trim() === raw.id.trim()) {
      errors.push({ code: 'schema.parentId.self', message: 'parentId 不能指向记录自身的 id' });
    }
  }

  // 隐私泄露扫描
  const privacyLeaks = scanForPrivacyLeaks(raw, '$');
  for (const leak of privacyLeaks) {
    errors.push({
      code: `privacy.${leak.kind}`,
      message: `分享记录 ${leak.field} 包含本机路径或敏感数据（${leak.kind}: ${leak.sample}）`,
    });
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    privacyLeaks,
  };
}

/** 构造规范的 slug ID。 */
export function slugifyId(input, fallback = 'clip') {
  const ascii = String(input ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
    .slice(0, 48);
  return ascii || fallback;
}
