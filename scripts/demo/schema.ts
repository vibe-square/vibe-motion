import { existsSync, readFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { extractVariableNames } from '../../src/lib/prompt.ts';
import type { DemoBeat, DemoVerification } from '../../src/data/types.ts';

export interface EffectMeta {
  id: string;
  caseId: string;
  title: string;
  problem: string;
  technique: string;
  outcome: string;
  duration: number;
  prompt: string;
  defaults: Record<string, string>;
  variant: Record<string, string>;
  beats: DemoBeat[];
  source: string;
  promptOrigin: string;
}

export type DiagnosticSeverity = 'error' | 'warn';

export interface ValidationDiagnostic {
  severity: DiagnosticSeverity;
  code: string;
  message: string;
  hint?: string;
}

export interface VideoProbeMetrics {
  width: number;
  height: number;
  codec: string;
  pixFmt: string;
  fps: number;
  frameCount: number;
  duration: number;
  audioStreams: number;
  sizeBytes: number;
  faststart: boolean;
}

export interface FrameQualityMetrics {
  totalFrames: number;
  blackFrameRatio: number;
  uniformFrameRatio: number;
  avgMotionDiff: number;
  maxMotionDiff: number;
  timelineSpanDiff: number;
  longestFrozenRun: number;
  posterFrameIndex: number;
  posterTimestamp: number;
  fingerprint: number[];
  overflowCount: number;
  overflowSamples: string[];
  nanArgCount: number;
}

export interface VariantMetrics {
  sampleCount: number;
  avgDiff: number;
  changedPixelRatio: number;
  maxDiff: number;
  overflowCount: number;
  overflowSamples: string[];
  nanArgCount: number;
  errors: string[];
}

export interface BrowserPlayabilityMetrics {
  checked: boolean;
  playable: boolean;
  readyState: number;
  videoWidth: number;
  videoHeight: number;
  duration: number;
  advancedTime: number;
  nonBlackFrame: boolean;
  error?: string;
}

export interface EffectRenderResult {
  slug: string;
  effectDir: string;
  meta: EffectMeta | null;
  outputs: {
    videoPath?: string;
    posterPath?: string;
    contactSheetPath?: string;
    variantSheetPath?: string;
  };
  probe?: VideoProbeMetrics;
  frames?: FrameQualityMetrics;
  variant?: VariantMetrics;
  playability?: BrowserPlayabilityMetrics;
  verification: DemoVerification;
  passed: boolean;
  diagnostics: ValidationDiagnostic[];
}

export interface BatchRenderReport {
  version: 1;
  generatedAt: string;
  sourceDir: string;
  outDir: string;
  config: {
    width: number;
    height: number;
    fps: number;
    maxSizeKb: number;
  };
  summary: {
    total: number;
    passed: number;
    failed: number;
    renderPassed: number;
    variantPassed: number;
    promptReproduced: number;
  };
  items: EffectRenderResult[];
}

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asNonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function parseStringMap(
  value: unknown,
  fieldName: string,
  diagnostics: ValidationDiagnostic[],
): Record<string, string> | null {
  if (!isPlainRecord(value)) {
    diagnostics.push({
      severity: 'error',
      code: `meta.${fieldName}.type`,
      message: `${fieldName} 必须是以提示词变量名为键、字符串为值的对象。`,
      hint: `请将 meta.json 中的 ${fieldName} 写成 {"变量名": "示例文本"}。`,
    });
    return null;
  }
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(value)) {
    const key = k.trim();
    if (!key) {
      diagnostics.push({
        severity: 'error',
        code: `meta.${fieldName}.empty_key`,
        message: `${fieldName} 包含空变量名。`,
      });
      continue;
    }
    if (typeof v !== 'string' || v.trim().length === 0) {
      diagnostics.push({
        severity: 'error',
        code: `meta.${fieldName}.value`,
        message: `${fieldName}.${key} 必须是非空字符串。`,
        hint: `请为 ${fieldName} 中的 "${key}" 提供可读的实际文案或参数字符串。`,
      });
      continue;
    }
    out[key] = v.trim();
  }
  return out;
}

export function validateMeta(raw: unknown, slug: string): {
  meta: EffectMeta | null;
  diagnostics: ValidationDiagnostic[];
} {
  const diagnostics: ValidationDiagnostic[] = [];
  if (!SLUG_RE.test(slug)) {
    diagnostics.push({
      severity: 'error',
      code: 'meta.slug.format',
      message: `目录名 "${slug}" 不符合小写英文与连字符规范。`,
      hint: '请使用简短小写英文和连字符命名（如 split-seam-motion）。',
    });
  }
  if (!isPlainRecord(raw)) {
    diagnostics.push({
      severity: 'error',
      code: 'meta.root.type',
      message: 'meta.json 顶层必须是 JSON 对象。',
    });
    return { meta: null, diagnostics };
  }

  const id = asNonEmptyString(raw.id);
  const caseId = asNonEmptyString(raw.caseId);
  const title = asNonEmptyString(raw.title);
  const problem = asNonEmptyString(raw.problem);
  const technique = asNonEmptyString(raw.technique);
  const outcome = asNonEmptyString(raw.outcome);
  const prompt = asNonEmptyString(raw.prompt);
  const source = asNonEmptyString(raw.source);
  const promptOrigin = asNonEmptyString(raw.promptOrigin);

  const requiredStrings: Array<[string, string | null]> = [
    ['id', id],
    ['caseId', caseId],
    ['title', title],
    ['problem', problem],
    ['technique', technique],
    ['outcome', outcome],
    ['prompt', prompt],
    ['source', source],
    ['promptOrigin', promptOrigin],
  ];
  for (const [name, val] of requiredStrings) {
    if (!val) {
      diagnostics.push({
        severity: 'error',
        code: `meta.${name}.missing`,
        message: `缺少必填字符串字段 "${name}" 或内容为空。`,
        hint: `请在 meta.json 中补全 "${name}" 字段。`,
      });
    }
  }

  if (id && id !== slug) {
    diagnostics.push({
      severity: 'error',
      code: 'meta.id.mismatch',
      message: `meta.id ("${id}") 与目录名 ("${slug}") 不一致。`,
      hint: '请保持 meta.json 的 id 与所在目录名完全一致。',
    });
  }
  if (caseId && !SLUG_RE.test(caseId)) {
    diagnostics.push({
      severity: 'error',
      code: 'meta.caseId.format',
      message: `meta.caseId ("${caseId}") 必须是小写英文与连字符 ID。`,
    });
  }

  const duration = typeof raw.duration === 'number' && Number.isFinite(raw.duration) ? raw.duration : NaN;
  if (!Number.isFinite(duration) || duration <= 0 || duration > 30) {
    diagnostics.push({
      severity: 'error',
      code: 'meta.duration.invalid',
      message: `duration (${String(raw.duration)}) 必须是 (0, 30] 范围内的有限数字（秒）。`,
      hint: '首批 Demo 建议时长为 5–8 秒。',
    });
  } else if (duration < 4 || duration > 10) {
    diagnostics.push({
      severity: 'warn',
      code: 'meta.duration.range',
      message: `duration=${duration}s 超出建议范围（5–8 秒）。`,
      hint: '确认节奏是否确实需要该时长，并留意成片体积。',
    });
  }

  const defaults = parseStringMap(raw.defaults, 'defaults', diagnostics);
  const variant = parseStringMap(raw.variant, 'variant', diagnostics);

  if (prompt && defaults && variant) {
    const promptVars = extractVariableNames(prompt);
    if (promptVars.length === 0) {
      diagnostics.push({
        severity: 'error',
        code: 'meta.prompt.no_variables',
        message: 'prompt 中未检测到任何 {{变量}} 占位符。',
        hint: '请使用中文双花括号变量（如 {{标题}}）并在 defaults / variant 中提供对应值。',
      });
    }
    const defaultKeys = new Set(Object.keys(defaults));
    const variantKeys = new Set(Object.keys(variant));
    for (const v of promptVars) {
      if (!defaultKeys.has(v)) {
        diagnostics.push({
          severity: 'error',
          code: 'meta.defaults.missing_var',
          message: `prompt 中的变量 {{${v}}} 在 defaults 中缺失。`,
          hint: `请在 defaults 中添加 "${v}"。`,
        });
      }
      if (!variantKeys.has(v)) {
        diagnostics.push({
          severity: 'error',
          code: 'meta.variant.missing_var',
          message: `prompt 中的变量 {{${v}}} 在 variant 中缺失。`,
          hint: `请在 variant 中添加 "${v}" 的替换值。`,
        });
      }
    }
    const promptVarSet = new Set(promptVars);
    for (const k of defaultKeys) {
      if (!promptVarSet.has(k)) {
        diagnostics.push({
          severity: 'error',
          code: 'meta.defaults.extra_var',
          message: `defaults 中的键 "${k}" 未在 prompt 中出现。`,
          hint: `请移除未使用的键 "${k}"，或在 prompt 中引用 {{${k}}}。`,
        });
      }
    }
    for (const k of variantKeys) {
      if (!promptVarSet.has(k)) {
        diagnostics.push({
          severity: 'error',
          code: 'meta.variant.extra_var',
          message: `variant 中的键 "${k}" 未在 prompt 中出现。`,
          hint: `请移除未使用的键 "${k}"，或在 prompt 中引用 {{${k}}}。`,
        });
      }
    }
    const changedKeys = promptVars.filter((k) => defaults[k] !== variant[k]);
    if (promptVars.length > 0 && changedKeys.length === 0) {
      diagnostics.push({
        severity: 'error',
        code: 'meta.variant.identical',
        message: 'variant 与 defaults 所有变量值完全相同，无法验证换参后的视觉变化。',
        hint: '请为 variant 提供另一组不同的实际文案或素材参数。',
      });
    }
  }

  const beats: DemoBeat[] = [];
  if (!Array.isArray(raw.beats) || raw.beats.length === 0) {
    diagnostics.push({
      severity: 'error',
      code: 'meta.beats.missing',
      message: 'beats 必须是非空数组，元素格式为 { at: 秒数, action: 描述 }。',
    });
  } else {
    let prevAt = -Infinity;
    for (let i = 0; i < raw.beats.length; i++) {
      const item = raw.beats[i];
      if (!isPlainRecord(item)) {
        diagnostics.push({
          severity: 'error',
          code: 'meta.beats.item',
          message: `beats[${i}] 必须是对象。`,
        });
        continue;
      }
      const at = typeof item.at === 'number' && Number.isFinite(item.at) ? item.at : NaN;
      const action = asNonEmptyString(item.action);
      if (!Number.isFinite(at) || at < 0 || (Number.isFinite(duration) && at > duration + 0.05)) {
        diagnostics.push({
          severity: 'error',
          code: 'meta.beats.at',
          message: `beats[${i}].at (${String(item.at)}) 超出 [0, ${duration}] 范围。`,
        });
      } else if (at < prevAt) {
        diagnostics.push({
          severity: 'warn',
          code: 'meta.beats.order',
          message: `beats[${i}].at (${at}s) 小于上一节点 (${prevAt}s)，建议按时间升序排列。`,
        });
      }
      prevAt = at;
      if (!action) {
        diagnostics.push({
          severity: 'error',
          code: 'meta.beats.action',
          message: `beats[${i}].action 必须是非空字符串。`,
        });
      }
      if (Number.isFinite(at) && action) {
        beats.push({ at, action });
      }
    }
  }

  const hasError = diagnostics.some((d) => d.severity === 'error');
  if (hasError || !id || !caseId || !title || !problem || !technique || !outcome || !prompt || !source || !promptOrigin || !defaults || !variant) {
    return { meta: null, diagnostics };
  }

  return {
    meta: {
      id,
      caseId,
      title,
      problem,
      technique,
      outcome,
      duration,
      prompt,
      defaults,
      variant,
      beats: beats.sort((a, b) => a.at - b.at),
      source,
      promptOrigin,
    },
    diagnostics,
  };
}

const STATIC_IMPORT_RE = /(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g;
const DYNAMIC_IMPORT_RE = /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
const FORBIDDEN_PATTERNS: Array<{ code: string; re: RegExp; message: string; hint?: string }> = [
  {
    code: 'effect.security.remote_url',
    re: /https?:\/\//i,
    message: 'effect 模块中不允许包含外部 http/https 链接。',
    hint: '只使用本地相对模块与浏览器原生 Canvas 2D 绘制，不拉取外部资源。',
  },
  {
    code: 'effect.security.network',
    re: /\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|navigator\.sendBeacon)\b/,
    message: 'effect 模块中不允许发起网络请求。',
    hint: '移除网络调用，保持纯离线确定性绘制。',
  },
  {
    code: 'effect.security.dynamic_eval',
    re: /\b(?:eval\s*\(|new\s+Function\b)/,
    message: 'effect 模块中不允许使用 eval 或 new Function。',
  },
  {
    code: 'effect.security.audio',
    re: /\b(?:AudioContext|webkitAudioContext|new\s+Audio\b|<audio\b)/,
    message: '首批 Demo 为无音轨视觉演示，不允许使用音频 API。',
  },
];

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

/**
 * 静态审计 effect.mjs 及其本地相对依赖：
 * - 仅允许本地相对导入，且必须落在 allowedRoot 之内；
 * - 禁止外部 URL、网络请求、eval / new Function、音频 API；
 * - 入口文件必须声明导出 draw。
 */
export function auditEffectSource(
  entryPath: string,
  allowedRoot: string,
): ValidationDiagnostic[] {
  const diagnostics: ValidationDiagnostic[] = [];
  const rootAbs = resolve(allowedRoot);
  const visited = new Set<string>();

  const inspectFile = (filePath: string, isEntry: boolean) => {
    const abs = resolve(filePath);
    if (visited.has(abs)) return;
    visited.add(abs);

    const relToRoot = relative(rootAbs, abs);
    if (relToRoot.startsWith('..') || relToRoot === '..') {
      diagnostics.push({
        severity: 'error',
        code: 'effect.import.escape',
        message: `模块 "${abs}" 超出允许的根目录 "${rootAbs}"。`,
        hint: '共享辅助工具请放在 effects/shared/ 下，不要引用目录外的文件。',
      });
      return;
    }

    if (!existsSync(abs)) {
      diagnostics.push({
        severity: 'error',
        code: 'effect.file.missing',
        message: `找不到模块文件：${relToRoot}`,
      });
      return;
    }

    const raw = readFileSync(abs, 'utf8');
    const code = stripComments(raw);

    if (isEntry) {
      const exportsDraw =
        /\bexport\s+(?:function|const|let|var)\s+draw\b/.test(code) ||
        /\bexport\s*\{[^}]*\bdraw\b[^}]*\}/.test(code);
      if (!exportsDraw) {
        diagnostics.push({
          severity: 'error',
          code: 'effect.export.draw_missing',
          message: `${relToRoot} 未发现命名导出 draw(ctx, t, width, height, params)。`,
          hint: '请使用 `export function draw(ctx, t, width, height, params) { ... }`。',
        });
      }
      if (/\bexport\s+async\s+function\s+draw\b/.test(code)) {
        diagnostics.push({
          severity: 'error',
          code: 'effect.export.draw_async',
          message: `${relToRoot} 的 draw 必须是同步函数，不能声明为 async。`,
          hint: '请改为同步函数 draw(ctx, t, width, height, params)。',
        });
      }
    }

    for (const rule of FORBIDDEN_PATTERNS) {
      if (rule.re.test(code)) {
        diagnostics.push({
          severity: 'error',
          code: rule.code,
          message: `${relToRoot}: ${rule.message}`,
          hint: rule.hint,
        });
      }
    }

    const specifiers: string[] = [];
    for (const re of [STATIC_IMPORT_RE, DYNAMIC_IMPORT_RE]) {
      re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(code))) {
        specifiers.push(m[1]);
      }
    }
    for (const spec of specifiers) {
      if (!spec.startsWith('./') && !spec.startsWith('../')) {
        diagnostics.push({
          severity: 'error',
          code: 'effect.import.non_relative',
          message: `${relToRoot} 导入了非本地相对模块 "${spec}"。`,
          hint: 'effect.mjs 仅允许依赖本地相对模块和浏览器原生 Canvas 2D。',
        });
        continue;
      }
      const target = resolve(dirname(abs), spec);
      inspectFile(target, false);
    }
  };

  inspectFile(entryPath, true);
  return diagnostics;
}
