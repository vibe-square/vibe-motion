import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { extractCaseBeats, extractCaseDefaults, fallbackResolvePrompt } from './library.mjs';
import {
  detectHostProject,
  extractFrame,
  probeMedia,
  sampleFrameMetrics,
  verifyFullDecode,
} from './media.mjs';
import {
  buildMotionRecord,
  findLeakedLocalPaths,
  roundSec,
  slugifyId,
  validateMotionRecord,
} from './motion_schema.mjs';
import { generateOverlays } from './overlays.mjs';

const execFileAsync = promisify(execFile);

export class MissingAssetsError extends Error {
  constructor(message, details) {
    super(message);
    this.name = 'MissingAssetsError';
    this.code = 'MISSING_REQUIRED_ASSETS';
    this.details = details;
  }
}

export const SUPPORTED_ENGINES = [
  'diagonal-dual-compare',
  'prompt-bar-live-verify',
  'split-seam-motion',
  'corner-pip-walkthrough',
  'beat-sequence',
];

const CASE_TO_ENGINE = {
  'diagonal-dual-compare': 'diagonal-dual-compare',
  'prompt-bar-live-verify': 'prompt-bar-live-verify',
  'split-seam-motion': 'split-seam-motion',
  'corner-pip-walkthrough': 'corner-pip-walkthrough',
};

/**
 * 解析画幅规格（如 9:16、16:9、1:1、4:5 或 WxH），确保宽高均为偶数以兼容 yuv420p。
 */
export function parseAspectRatio(raw = '9:16') {
  const val = String(raw || '9:16').trim().toLowerCase();
  if (val === '9:16' || val === 'vertical' || val === 'portrait') {
    return { label: '9:16', width: 720, height: 1280 };
  }
  if (val === '16:9' || val === 'horizontal' || val === 'landscape') {
    return { label: '16:9', width: 1280, height: 720 };
  }
  if (val === '1:1' || val === 'square') {
    return { label: '1:1', width: 720, height: 720 };
  }
  if (val === '4:5') {
    return { label: '4:5', width: 720, height: 900 };
  }
  const wh = /^(\d{3,4})x(\d{3,4})$/.exec(val);
  if (wh) {
    const width = Math.max(320, Math.floor(Number(wh[1]) / 2) * 2);
    const height = Math.max(320, Math.floor(Number(wh[2]) / 2) * 2);
    return { label: `${width}x${height}`, width, height };
  }
  throw new Error(`不支持的画幅参数: ${raw}（可选 9:16、16:9、1:1、4:5 或 WxH）`);
}

/**
 * 根据案例 ID、上游 motion.json、显式引擎或节拍特征决定执行引擎。
 * 无 caseId 的记录绝不静默回退到无关灵感库示例，而是直接使用 beat-sequence 或其显式声明的布局。
 */
export function selectEngine({ caseId, upstreamRecord, requestedEngine }) {
  if (requestedEngine) {
    if (!SUPPORTED_ENGINES.includes(requestedEngine)) {
      throw new Error(`未知剪辑引擎: ${requestedEngine}（可选 ${SUPPORTED_ENGINES.join(', ')}）`);
    }
    return requestedEngine;
  }
  if (caseId && CASE_TO_ENGINE[caseId]) {
    return CASE_TO_ENGINE[caseId];
  }
  // 仅当上游 motion.json 的数据字段明确记录了本技能支持的引擎名时才沿用
  const hintEngine = upstreamRecord?.renderHint?.engine || upstreamRecord?.engine;
  if (typeof hintEngine === 'string' && SUPPORTED_ENGINES.includes(hintEngine)) {
    return hintEngine;
  }
  return 'beat-sequence';
}

/**
 * 返回每个引擎所需的真实素材契约（缺关键素材时明确报错，绝不拿库内 demo 冒充新作）。
 */
export function getEngineAssetRequirements(engine) {
  switch (engine) {
    case 'diagonal-dual-compare':
      return [
        { role: 'clipA', label: '对照版横屏素材 A（左上窗口）', type: 'video', required: true },
        { role: 'clipB', label: '对比版横屏素材 B（右下窗口）', type: 'video', required: true },
      ];
    case 'split-seam-motion':
      return [
        { role: 'clipA', label: '左侧分屏动作素材 A', type: 'video', required: true },
        { role: 'clipB', label: '右侧分屏动作素材 B', type: 'video', required: true },
      ];
    case 'corner-pip-walkthrough':
      return [
        { role: 'speaker', label: '讲解者口播素材（开场全屏并缩入左下角画中画）', type: 'video', required: true },
        { role: 'screen', label: '主画面操作录屏/演示素材', type: 'video', required: true },
      ];
    case 'prompt-bar-live-verify':
      return [
        { role: 'main', label: '待核验的真实成片素材', type: 'video', required: true },
      ];
    default:
      return [
        { role: 'main', label: '至少一段真实视频素材（支持多段按节拍衔接）', type: 'video', required: true },
      ];
  }
}

function toOptionalNumber(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * 解析并校验归一化关注区坐标（0–1 范围，格式为 { x, y, w, h } 或 "x,y,w,h" 字符串）。
 */
export function normalizeFocusBox(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  let obj = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (trimmed.startsWith('{')) {
      obj = JSON.parse(trimmed);
    } else {
      const parts = trimmed.split(',').map((s) => Number(s.trim()));
      if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) {
        throw new Error(`关注区坐标格式无效（应为 x,y,w,h 归一化数值 0–1）: ${raw}`);
      }
      obj = { x: parts[0], y: parts[1], w: parts[2], h: parts[3] };
    }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    throw new Error('关注区坐标必须是 { x, y, w, h } 对象或 "x,y,w,h" 字符串');
  }
  const x = Number(obj.x);
  const y = Number(obj.y);
  const w = Number(obj.w);
  const h = Number(obj.h);
  if (![x, y, w, h].every((n) => Number.isFinite(n))) {
    throw new Error('关注区坐标 x, y, w, h 必须为有限数字');
  }
  if (x < 0 || x >= 1 || y < 0 || y >= 1 || w <= 0 || h <= 0) {
    throw new Error(`关注区坐标超出归一化范围 [0, 1]: ${JSON.stringify({ x, y, w, h })}`);
  }
  const clampedX = Math.max(0, Math.min(0.95, x));
  const clampedY = Math.max(0, Math.min(0.95, y));
  const clampedW = Math.max(0.05, Math.min(1 - clampedX, w));
  const clampedH = Math.max(0.05, Math.min(1 - clampedY, h));
  return {
    x: roundSec(clampedX),
    y: roundSec(clampedY),
    w: roundSec(clampedW),
    h: roundSec(clampedH),
  };
}

/**
 * 决定斜对角双窗定格阶段的强调方式：
 * - 明确提供关注区坐标时使用 box（跟随已确认区域）；
 * - 缺位置时绝不盲圈中心，默认采用 window 整窗强调。
 */
export function resolveDiagonalFocus({ focusMode = null, focusBox = null, focusBoxA = null, focusBoxB = null } = {}) {
  const normalizedMode = focusMode ? String(focusMode).trim().toLowerCase() : null;
  if (normalizedMode && normalizedMode !== 'window' && normalizedMode !== 'box') {
    throw new Error(`不支持的 --focus-mode: ${focusMode}（可选 window 或 box）`);
  }
  const shared = normalizeFocusBox(focusBox);
  const boxA = normalizeFocusBox(focusBoxA) || shared;
  const boxB = normalizeFocusBox(focusBoxB) || shared;

  if (normalizedMode === 'window') {
    return { mode: 'window', boxes: null };
  }
  if (boxA || boxB) {
    return { mode: 'box', boxes: { clipA: boxA || null, clipB: boxB || null } };
  }
  if (normalizedMode === 'box') {
    throw new Error(
      '--focus-mode box 需要提供实看确认的归一化关注区坐标（--focus-box 或 --focus-box-a / --focus-box-b），缺位置时请使用默认整窗强调 --focus-mode window。',
    );
  }
  return { mode: 'window', boxes: null };
}

function loopImageInputArgs(pngPath, fps, durationSec) {
  return ['-framerate', String(fps), '-loop', '1', '-t', String(roundSec(durationSec + 1.0)), '-i', pngPath];
}

/**
 * 归一化用户输入素材列表，按引擎角色映射并核验文件存在与真实可读性。
 */
export async function resolveAndValidateInputs(engine, rawInputs = []) {
  const reqs = getEngineAssetRequirements(engine);
  const byRole = new Map();
  const positional = [];

  for (const item of rawInputs) {
    if (!item || !item.path) continue;
    const startNum = toOptionalNumber(item.start);
    const endNum = toOptionalNumber(item.end);
    const speedNum = toOptionalNumber(item.speed);
    const normalized = {
      role: item.role ? String(item.role).trim() : null,
      path: resolve(item.path),
      start: startNum !== null ? Math.max(0, startNum) : 0,
      end: endNum,
      speed: speedNum !== null && speedNum > 0 ? speedNum : 1,
    };
    if (normalized.role) {
      byRole.set(normalized.role, normalized);
    } else {
      positional.push(normalized);
    }
  }

  // 把无角色参数按顺序填入尚未绑定的必需角色
  let posIdx = 0;
  const bound = [];
  const missing = [];

  for (const req of reqs) {
    let picked = byRole.get(req.role);
    // 兼容常见别名：a/clipA/left, b/clipB/right, main/clip/video
    if (!picked && req.role === 'clipA') picked = byRole.get('a') || byRole.get('left') || byRole.get('main');
    if (!picked && req.role === 'clipB') picked = byRole.get('b') || byRole.get('right');
    if (!picked && req.role === 'speaker') picked = byRole.get('clipA') || byRole.get('a') || byRole.get('main');
    if (!picked && req.role === 'screen') picked = byRole.get('clipB') || byRole.get('b');
    if (!picked && req.role === 'main') picked = byRole.get('clipA') || byRole.get('video') || byRole.get('clip');

    if (!picked && posIdx < positional.length) {
      picked = { ...positional[posIdx++], role: req.role };
    }

    if (!picked) {
      missing.push({ role: req.role, label: req.label, reason: '未提供素材文件' });
      continue;
    }

    if (!existsSync(picked.path)) {
      missing.push({ role: req.role, label: req.label, reason: `文件不存在: ${basename(picked.path)}` });
      continue;
    }

    let probe;
    try {
      probe = await probeMedia(picked.path);
    } catch (err) {
      missing.push({
        role: req.role,
        label: req.label,
        reason: `无法用 ffprobe 读取有效媒体: ${err instanceof Error ? err.message : String(err)}`,
      });
      continue;
    }

    if (req.type === 'video' && !probe.isVideo) {
      missing.push({
        role: req.role,
        label: req.label,
        reason: `需要可播放视频文件，但收到静态图片: ${basename(picked.path)}`,
      });
      continue;
    }

    bound.push({ ...picked, role: req.role, probe });
  }

  // 保留 beat-sequence 的额外位置素材（支持多段素材串剪）
  if (engine === 'beat-sequence') {
    while (posIdx < positional.length) {
      const extra = positional[posIdx++];
      if (!existsSync(extra.path)) {
        missing.push({ role: `clip${bound.length + 1}`, label: '额外素材', reason: `文件不存在: ${basename(extra.path)}` });
        continue;
      }
      const probe = await probeMedia(extra.path);
      bound.push({ ...extra, role: `clip${bound.length + 1}`, probe });
    }
  }

  if (missing.length > 0) {
    const lines = missing.map((m) => `- [${m.role}] ${m.label}：${m.reason}`).join('\n');
    throw new MissingAssetsError(
      `缺少关键素材，无法使用引擎 "${engine}" 生成新成片（不会拿灵感库原 demo 冒充新作）。请补充以下素材：\n${lines}`,
      { engine, missing, providedCount: rawInputs.length },
    );
  }

  return bound;
}

/**
 * 为输出目录分配隔离且不覆盖已有文件的路径。
 */
export function prepareIsolatedOutputDir({ cwd, outDir, runId, overwrite = false }) {
  if (outDir) {
    const target = resolve(outDir);
    if (existsSync(target)) {
      const entries = readdirSync(target);
      if (entries.length > 0 && !overwrite) {
        throw new Error(
          `输出目录已存在且非空（为避免覆盖已有文件已中止）: ${target}。请更换 --out 目录，或显式传入 --overwrite。`,
        );
      }
    }
    mkdirSync(target, { recursive: true });
    return target;
  }

  const baseRoot = resolve(cwd || process.cwd(), 'vibe-motion-output');
  mkdirSync(baseRoot, { recursive: true });
  let candidate = join(baseRoot, runId);
  let suffix = 2;
  while (existsSync(candidate) && readdirSync(candidate).length > 0) {
    candidate = join(baseRoot, `${runId}-${suffix++}`);
  }
  mkdirSync(candidate, { recursive: true });
  return candidate;
}

/**
 * 合并来自案例库、上游 motion.json 和用户当前调用的变量、节拍与提示词。
 */
export function buildExecutionPlan({
  caseRecord = null,
  upstream = null,
  inputs = [],
  variables = {},
  beats = null,
  title = null,
  intent = null,
  aspect = '9:16',
  fps = 30,
  duration = null,
  audioMode = 'auto',
  requestedEngine = null,
  rights = 'local-only',
  runId = null,
  parentId = null,
  resolvePromptFn = fallbackResolvePrompt,
  segments = null,
  freezeAt = null,
  enterEnd = null,
  phrases = null,
  promptOriginal = null,
  promptOrigin = null,
  promptTemplate: explicitPromptTemplate = null,
  promptEvidence: explicitPromptEvidence = null,
  promptMeta = null,
  focusMode = null,
  focusBox = null,
  focusBoxA = null,
  focusBoxB = null,
}) {
  const upstreamRecord = upstream?.record ?? null;
  const caseId = caseRecord?.id ?? upstreamRecord?.caseId ?? null;
  const engine = selectEngine({ caseId, upstreamRecord, requestedEngine });
  const aspectInfo = parseAspectRatio(aspect);

  // 合并变量：案例默认 < 上游 motion.json < 本次用户传入
  const mergedVars = {
    ...(caseRecord ? extractCaseDefaults(caseRecord) : {}),
    ...(upstreamRecord?.variables ?? {}),
    ...(variables ?? {}),
  };

  const beatsExplicit = Array.isArray(beats) && beats.length > 0;
  // 合并节拍：本次用户传入 > 上游 motion.json > 案例节拍
  let resolvedBeats;
  if (beatsExplicit) {
    resolvedBeats = beats.map((b) => ({
      at: roundSec(b.at),
      action: String(b.action).trim(),
      ...(b.speed ? { speed: Number(b.speed) } : {}),
      ...(b.spotlight ? { spotlight: b.spotlight } : {}),
      ...(b.tag ? { tag: String(b.tag) } : {}),
      ...(b.caption ? { caption: String(b.caption) } : {}),
    }));
  } else if (upstreamRecord?.beats?.length > 0) {
    const oldVars = upstreamRecord.variables ?? {};
    const replacements = Object.entries(oldVars)
      .filter(([k, oldVal]) => typeof oldVal === 'string' && oldVal.trim().length >= 2 && typeof mergedVars[k] === 'string' && mergedVars[k].trim() && mergedVars[k].trim() !== oldVal.trim())
      .map(([k, oldVal]) => [oldVal.trim(), mergedVars[k].trim()])
      .sort((a, b) => b[0].length - a[0].length);
    resolvedBeats = upstreamRecord.beats.map((b) => {
      let action = String(b.action || '').trim();
      for (const [oldVal, newVal] of replacements) {
        if (action.includes(oldVal)) action = action.split(oldVal).join(newVal);
      }
      return { ...b, action };
    });
  } else if (caseRecord) {
    resolvedBeats = extractCaseBeats(caseRecord);
  } else {
    resolvedBeats = [
      { at: 0, action: '建立画面与核心主题' },
      { at: 2.0, action: '推进关键动作变化' },
      { at: 4.5, action: '收束结论停稳回看' },
    ];
  }
  resolvedBeats.sort((a, b) => a.at - b.at);
  if (resolvedBeats[0].at > 0) {
    resolvedBeats.unshift({ at: 0, action: '开场就位' });
  }

  // 提示词来源、模板与本次渲染展开文本严格分离（绝不把模板展开文本冒充原工程历史提示词）
  const promptTemplate =
    (typeof explicitPromptTemplate === 'string' && explicitPromptTemplate.trim()) ||
    (typeof promptMeta?.template === 'string' && promptMeta.template.trim()) ||
    upstreamRecord?.prompt?.template ||
    caseRecord?.promptTemplate ||
    `基于真实素材按节拍实现「${title || upstreamRecord?.title || '自定义剪辑'}」，突出 {{核心看点}}。`;

  if (!mergedVars['核心看点'] && !caseRecord && !upstreamRecord && !explicitPromptTemplate && !promptMeta?.template) {
    mergedVars['核心看点'] = intent || '节奏清晰与画面重点';
  }
  const resolvedPrompt = resolvePromptFn(promptTemplate, mergedVars);

  const trimmedExplicitOriginal =
    typeof promptOriginal === 'string' && promptOriginal.trim().length > 0 ? promptOriginal.trim() : null;
  const trimmedExplicitOrigin =
    typeof promptOrigin === 'string' && promptOrigin.trim().length > 0 ? promptOrigin.trim() : null;
  const trimmedExplicitEvidence =
    typeof explicitPromptEvidence === 'string' && explicitPromptEvidence.trim().length > 0
      ? explicitPromptEvidence.trim()
      : null;

  const upstreamPromptSummary = upstreamRecord
    ? {
        parentId: upstreamRecord.id,
        origin: upstreamRecord.prompt?.origin ?? 'derived',
        hasOriginal: upstreamRecord.prompt?.original !== null && upstreamRecord.prompt?.original !== undefined,
      }
    : promptMeta?.upstream && typeof promptMeta.upstream === 'object' && !Array.isArray(promptMeta.upstream)
      ? promptMeta.upstream
      : null;

  let finalPromptOriginal = null;
  let finalPromptOrigin = 'derived';
  let promptCurrentRunSource = 'auto-template-expansion';
  let finalPromptEvidence = trimmedExplicitEvidence;

  if (trimmedExplicitOriginal) {
    // 分支 C：本次显式提供了独立提示词/指令
    finalPromptOriginal = trimmedExplicitOriginal;
    finalPromptOrigin = trimmedExplicitOrigin || 'original';
    if (!['original', 'recorded', 'derived'].includes(finalPromptOrigin)) {
      throw new Error(`--prompt-origin 必须为 original / recorded / derived，收到: ${finalPromptOrigin}`);
    }
    promptCurrentRunSource = 'explicit-user-prompt';
    if (!finalPromptEvidence) {
      finalPromptEvidence = upstreamPromptSummary
        ? `本次渲染显式提供独立指令（origin=${finalPromptOrigin}）；上游记录（${upstreamPromptSummary.parentId}）来源为 origin=${upstreamPromptSummary.origin}（hasOriginal=${String(upstreamPromptSummary.hasOriginal)}）；模板展开文本另存于 prompt.rendered`
        : `本次渲染显式提供独立指令（origin=${finalPromptOrigin}）；模板展开文本另存于 prompt.rendered`;
    }
  } else if (promptMeta && typeof promptMeta === 'object' && !upstreamRecord) {
    // 重渲染透传分支：严格保留原次渲染的来源语义
    finalPromptOriginal =
      typeof promptMeta.original === 'string' && promptMeta.original.trim().length > 0
        ? promptMeta.original.trim()
        : null;
    finalPromptOrigin =
      trimmedExplicitOrigin ||
      (typeof promptMeta.origin === 'string' && promptMeta.origin.trim()) ||
      (finalPromptOriginal ? 'recorded' : 'derived');
    if (finalPromptOriginal === null && finalPromptOrigin !== 'derived') {
      throw new Error(`prompt.original 为 null 时，prompt.origin 不能设为 "${finalPromptOrigin}"`);
    }
    promptCurrentRunSource =
      (typeof promptMeta.currentRunSource === 'string' && promptMeta.currentRunSource.trim()) ||
      (finalPromptOriginal ? 'inherited-upstream-original' : 'template-expansion');
    if (!finalPromptEvidence) {
      finalPromptEvidence =
        (typeof promptMeta.evidence === 'string' && promptMeta.evidence.trim()) ||
        (finalPromptOriginal
          ? `沿用已记录提示词（origin=${finalPromptOrigin}），本次重渲染按当前变量展开模板（详见 prompt.rendered）`
          : '沿用推导模板按本次变量重渲染（详见 prompt.rendered），原工程无历史提示词实录（prompt.original 为 null）');
    }
  } else if (upstreamRecord) {
    const upOrig =
      typeof upstreamRecord.prompt?.original === 'string' && upstreamRecord.prompt.original.trim().length > 0
        ? upstreamRecord.prompt.original.trim()
        : null;
    const upOrigin = upstreamRecord.prompt?.origin || (upOrig ? 'recorded' : 'derived');

    if (upOrig && upOrigin !== 'derived') {
      // 分支 A：上游存在真实历史提示词 -> 忠实保留原文本，展开文本单列于 prompt.rendered
      finalPromptOriginal = upOrig;
      finalPromptOrigin = trimmedExplicitOrigin || upOrigin;
      promptCurrentRunSource = 'inherited-upstream-original';
      if (!finalPromptEvidence) {
        finalPromptEvidence = `沿用上游记录（${upstreamRecord.id}）真实历史提示词原文（origin=${finalPromptOrigin}），本次渲染按当前变量展开模板（详见 prompt.rendered）`;
      }
    } else {
      // 分支 B：上游为无历史提示词推导记录 -> 严禁把模板展开文本冒充原工程实录
      if (trimmedExplicitOrigin && trimmedExplicitOrigin !== 'derived') {
        throw new Error(
          `上游无历史提示词且本次未通过 --prompt 提供独立指令，prompt.origin 不能设为 "${trimmedExplicitOrigin}"`,
        );
      }
      finalPromptOriginal = null;
      finalPromptOrigin = 'derived';
      promptCurrentRunSource = 'upstream-derived-template-expansion';
      if (!finalPromptEvidence) {
        finalPromptEvidence = `沿用上游记录（${upstreamRecord.id}）推导模板并按本次变量展开渲染（详见 prompt.rendered）；上游与本次均无原工程历史提示词实录（prompt.original 为 null）`;
      }
    }
  } else if (caseRecord) {
    // 灵感库案例模板展开（无独立原工程历史提示词）
    if (trimmedExplicitOrigin && trimmedExplicitOrigin !== 'derived') {
      throw new Error(
        `基于案例模板展开且未通过 --prompt 提供独立指令时，prompt.origin 不能设为 "${trimmedExplicitOrigin}"`,
      );
    }
    finalPromptOriginal = null;
    finalPromptOrigin = 'derived';
    promptCurrentRunSource = 'case-template-expansion';
    if (!finalPromptEvidence) {
      finalPromptEvidence = `基于灵感库案例（${caseRecord.id}）参数化模板按本次变量展开渲染（详见 prompt.rendered），无独立原工程历史提示词实录（prompt.original 为 null）`;
    }
  } else {
    if (trimmedExplicitOrigin && trimmedExplicitOrigin !== 'derived') {
      throw new Error(`未通过 --prompt 提供独立指令时，prompt.origin 不能设为 "${trimmedExplicitOrigin}"`);
    }
    finalPromptOriginal = null;
    finalPromptOrigin = 'derived';
    promptCurrentRunSource = 'auto-template-expansion';
    if (!finalPromptEvidence) {
      finalPromptEvidence = '基于默认节拍模板按本次变量展开渲染（详见 prompt.rendered），无独立历史提示词实录（prompt.original 为 null）';
    }
  }

  // 目标时长：显式指定 > 上游区间时长 > 案例时长 > 真实素材时长（限制在合理范围内）
  const upstreamDur =
    upstreamRecord && upstreamRecord.end > upstreamRecord.start
      ? roundSec(upstreamRecord.end - upstreamRecord.start)
      : null;
  const caseDur = caseRecord?.demo?.duration ?? null;
  const minInputDur =
    inputs.length > 0
      ? Math.min(...inputs.map((inp) => Math.max(0.5, (inp.probe?.duration || 6) - (inp.start || 0))))
      : 6.0;

  let targetDuration = Number(duration);
  if (!Number.isFinite(targetDuration) || targetDuration <= 0.5) {
    if (upstreamDur && upstreamDur >= 1.5) {
      targetDuration = upstreamDur;
    } else if (caseDur && caseDur >= 1.5) {
      targetDuration = caseDur;
    } else {
      targetDuration = Math.min(Math.max(minInputDur, 3.0), 12.0);
    }
  }
  const safeFps = Math.max(15, Math.min(60, Math.round(Number(fps) || 30)));
  const targetFrames = Math.max(1, Math.round(targetDuration * safeFps));
  targetDuration = roundSec(targetFrames / safeFps);

  const finalTitle =
    title ||
    (upstreamRecord ? `${upstreamRecord.title}（适配版）` : null) ||
    (caseRecord ? `${caseRecord.shortTitle} · 实测剪辑` : '自定义节奏实测剪辑');

  const finalIntent =
    intent ||
    upstreamRecord?.intent ||
    caseRecord?.expectedEffect ||
    '依据指定节拍与真实素材完成结构化剪辑输出';

  // 生成唯一新 ID（衍生作品绝不复用 parentId）
  const baseSlug = slugifyId(
    runId || (upstreamRecord ? `${upstreamRecord.id}-next` : caseId || finalTitle),
    'motion-clip',
  );
  const stamp = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(2, 14);
  let newId = runId ? slugifyId(runId, baseSlug) : `${baseSlug}-${stamp}`;
  if (upstreamRecord && newId === upstreamRecord.id) {
    newId = `${newId}-derived-${stamp.slice(-4)}`;
  }

  const resolvedParentId = upstreamRecord ? upstreamRecord.id : (parentId ? String(parentId).trim() : null);

  // 斜对角双窗定格关注区：绝不盲目继承上游坐标或硬编码中心，缺位置默认 window 整窗强调
  const diagonalFocus =
    engine === 'diagonal-dual-compare'
      ? resolveDiagonalFocus({ focusMode, focusBox, focusBoxA, focusBoxB })
      : null;

  return {
    id: newId,
    caseId,
    parentId: resolvedParentId,
    engine,
    title: finalTitle,
    intent: finalIntent,
    aspect: aspectInfo,
    fps: safeFps,
    duration: targetDuration,
    targetFrames,
    audioMode,
    rights,
    variables: mergedVars,
    beats: resolvedBeats,
    beatsExplicit,
    promptTemplate,
    promptOriginal: finalPromptOriginal,
    promptRendered: resolvedPrompt.text,
    promptUsed: resolvedPrompt.text,
    promptUnresolvedVars: resolvedPrompt.remaining,
    promptOrigin: finalPromptOrigin,
    promptCurrentRunSource,
    promptUpstream: upstreamPromptSummary,
    promptEvidence: finalPromptEvidence,
    focus: diagonalFocus,
    segments: Array.isArray(segments) ? segments : null,
    freezeAt: toOptionalNumber(freezeAt),
    enterEnd: toOptionalNumber(enterEnd),
    phrases: Array.isArray(phrases) ? phrases : null,
    upstreamExtras: extractSafeUpstreamExtras(upstreamRecord),
  };
}

function extractSafeUpstreamExtras(record) {
  if (!record || typeof record !== 'object') return {};
  const core = new Set([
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
  const clipSpecificStale = new Set([
    'verification',
    'promptEvidence',
    'sourceRef',
    'renderHint',
    'resolution',
    'aspectRatio',
  ]);
  const extras = {};
  for (const [k, v] of Object.entries(record)) {
    if (core.has(k) || clipSpecificStale.has(k)) continue;
    if (findLeakedLocalPaths(v).length === 0) {
      extras[k] = v;
    }
  }
  return extras;
}

/**
 * 计算斜对角双窗对比在不同画幅下的安全几何坐标（严格保持 16:9 完整无裁切）。
 */
function computeDiagonalLayout(width, height) {
  if (height >= width) {
    // 9:16 竖屏（默认 720x1280，按比例缩放支持 1080x1920）
    const sx = width / 720;
    const sy = height / 1280;
    const winW = Math.floor((480 * sx) / 2) * 2;
    const winH = Math.floor(((winW * 9) / 16) / 2) * 2; // 精确 16:9 且偶数
    const padX = Math.round(24 * sx);
    const winAX = padX;
    const winAY = Math.round(206 * sy);
    const winBX = width - winW - padX;
    const winBY = Math.round(680 * sy);
    const barY = Math.round(522 * sy);
    const barH = Math.round(98 * sy);
    const barX = Math.round(36 * sx);
    const barW = width - barX * 2;
    const trackX = barX + Math.round(24 * sx);
    const trackW = barW - Math.round(48 * sx);
    const trackY = barY + Math.round(62 * sy);
    const trackH = Math.max(8, Math.round(12 * sy));

    return {
      padX,
      headerY: Math.round(72 * sy),
      titleY: Math.round(136 * sy),
      winW,
      winH,
      radius: Math.round(18 * sx),
      winAX,
      winAY,
      winBX,
      winBY,
      tagA: {
        x: winAX + winW + Math.round(16 * sx),
        y: winAY + Math.round(52 * sy),
        maxW: width - (winAX + winW + Math.round(32 * sx)),
      },
      tagB: {
        x: padX,
        y: winBY + Math.round(52 * sy),
        maxW: winBX - padX - Math.round(16 * sx),
      },
      syncBar: {
        x: barX,
        y: barY,
        w: barW,
        h: barH,
        trackX,
        trackY,
        trackW,
        trackH,
      },
      footer: {
        x: Math.round(28 * sx),
        y: Math.round(1086 * sy),
        w: width - Math.round(56 * sx),
        h: Math.round(134 * sy),
      },
    };
  }

  // 16:9 横屏布局（默认 1280x720）
  const sx = width / 1280;
  const sy = height / 720;
  const winW = Math.floor((544 * sx) / 2) * 2;
  const winH = Math.floor(((winW * 9) / 16) / 2) * 2;
  const padX = Math.round(36 * sx);
  const winAX = padX;
  const winAY = Math.round(112 * sy);
  const winBX = width - winW - padX;
  const winBY = Math.round(268 * sy);
  return {
    padX,
    headerY: Math.round(26 * sy),
    titleY: Math.round(68 * sy),
    winW,
    winH,
    radius: Math.round(16 * sx),
    winAX,
    winAY,
    winBX,
    winBY,
    tagA: {
      x: winAX + winW + Math.round(32 * sx),
      y: Math.round(118 * sy),
      maxW: width - (winAX + winW + Math.round(64 * sx)),
    },
    tagB: {
      x: padX,
      y: Math.round(448 * sy),
      maxW: winBX - padX - Math.round(32 * sx),
    },
    syncBar: null,
    footer: {
      x: padX,
      y: Math.round(594 * sy),
      w: width - padX * 2,
      h: Math.round(102 * sy),
    },
  };
}

/**
 * 决定音轨映射策略（仅保留用户授权真实素材的原声，绝不擅自生成或添加背景音乐）。
 */
function buildAudioFilterArgs(audioMode, inputs, duration, startOffset = 0) {
  if (audioMode === 'mute') {
    return { enabled: false, filter: null, mapArgs: ['-an'], sourceRole: null };
  }

  if (audioMode === 'mix') {
    const audioIndices = inputs
      .map((inp, idx) => ({ idx, inp }))
      .filter(({ inp }) => inp.probe?.hasAudio);
    if (audioIndices.length === 0) {
      return { enabled: false, filter: null, mapArgs: ['-an'], sourceRole: null };
    }
    if (audioIndices.length === 1) {
      const { idx, inp } = audioIndices[0];
      const st = inp.start || 0;
      const delayMs = Math.round(startOffset * 1000);
      const filter = `[${idx}:a]atrim=start=${st}:duration=${Math.max(0.2, duration - startOffset)},asetpts=PTS-STARTPTS${delayMs > 0 ? `,adelay=${delayMs}|${delayMs}` : ''}[aout]`;
      return { enabled: true, filter, mapArgs: ['-map', '[aout]', '-c:a', 'aac', '-b:a', '160k'], sourceRole: inp.role };
    }
    const chains = [];
    const labels = [];
    for (const { idx, inp } of audioIndices) {
      const st = inp.start || 0;
      chains.push(`[${idx}:a]atrim=start=${st}:duration=${Math.max(0.2, duration - startOffset)},asetpts=PTS-STARTPTS[a${idx}]`);
      labels.push(`[a${idx}]`);
    }
    chains.push(`${labels.join('')}amix=inputs=${labels.length}:duration=shortest:normalize=1[aout]`);
    return {
      enabled: true,
      filter: chains.join(';'),
      mapArgs: ['-map', '[aout]', '-c:a', 'aac', '-b:a', '160k'],
      sourceRole: 'mix',
    };
  }

  // auto 或指定单个角色（clipA / clipB / main / speaker / screen）
  let pickedIdx = -1;
  if (audioMode === 'auto') {
    pickedIdx = inputs.findIndex((inp) => inp.probe?.hasAudio);
  } else {
    pickedIdx = inputs.findIndex((inp) => inp.role === audioMode && inp.probe?.hasAudio);
  }

  if (pickedIdx < 0) {
    return { enabled: false, filter: null, mapArgs: ['-an'], sourceRole: null };
  }
  const inp = inputs[pickedIdx];
  const st = inp.start || 0;
  const playDur = Math.max(0.2, duration - startOffset);
  const delayMs = Math.round(startOffset * 1000);
  const filter = `[${pickedIdx}:a]atrim=start=${st}:duration=${playDur},asetpts=PTS-STARTPTS${delayMs > 0 ? `,adelay=${delayMs}|${delayMs}` : ''}[aout]`;
  return {
    enabled: true,
    filter,
    mapArgs: ['-map', '[aout]', '-c:a', 'aac', '-b:a', '160k'],
    sourceRole: inp.role,
  };
}

/**
 * 构建并执行具体引擎的 FFmpeg 渲染任务，返回 timeline 与 renderSpec 供持久化与重渲染。
 */
async function renderWithEngine(plan, inputs, outDir) {
  const overlaysDir = join(outDir, 'overlays');
  mkdirSync(overlaysDir, { recursive: true });
  const outputMp4 = join(outDir, 'output.mp4');
  const { width: W, height: H } = plan.aspect;
  const fps = plan.fps;
  let totalFrames = Math.max(1, Number(plan.targetFrames) || Math.round(plan.duration * fps));
  let duration = roundSec(totalFrames / fps);
  plan.duration = duration;
  plan.targetFrames = totalFrames;

  let ffmpegInputs = [];
  let filterParts = [];
  let audioSpec = { enabled: false, filter: null, mapArgs: ['-an'], sourceRole: null };
  let timeline = null;
  let overlaySpec = null;

  if (plan.engine === 'diagonal-dual-compare') {
    const clipA = inputs[0];
    const clipB = inputs[1];
    const layout = computeDiagonalLayout(W, H);
    const focus = plan.focus || { mode: 'window', boxes: null };

    const enterEnd = roundSec(plan.enterEnd ?? Math.min(1.0, duration * 0.16));
    const defaultFreezeAt = plan.beats[2]?.at && plan.beats[2].at > enterEnd + 0.8 && plan.beats[2].at < duration - 0.5
      ? plan.beats[2].at
      : roundSec(duration * 0.68);
    const freezeAt = roundSec(plan.freezeAt ?? defaultFreezeAt);
    const syncDuration = roundSec(Math.max(0.5, freezeAt - enterEnd));

    const playDurA = roundSec(Math.min(syncDuration, Math.max(0.2, clipA.probe.duration - clipA.start)));
    const playDurB = roundSec(Math.min(syncDuration, Math.max(0.2, clipB.probe.duration - clipB.start)));
    const stopPadA = roundSec(Math.max(0.5, duration - enterEnd - playDurA + 1.0));
    const stopPadB = roundSec(Math.max(0.5, duration - enterEnd - playDurB + 1.0));

    overlaySpec = {
      engine: 'diagonal-dual-compare',
      width: W,
      height: H,
      outDir: overlaysDir,
      layout,
      focus,
      syncDuration,
      variables: plan.variables,
      accentA: '#fb7185',
      accentB: '#34d399',
    };
    await generateOverlays(overlaySpec);

    const maskPath = join(overlaysDir, 'mask_win.png');
    const hudEnter = join(overlaysDir, 'hud_enter.png');
    const hudSync = join(overlaysDir, 'hud_sync.png');
    const hudFreeze = join(overlaysDir, 'hud_freeze.png');

    ffmpegInputs = [
      '-i', clipA.path,
      '-i', clipB.path,
      ...loopImageInputArgs(maskPath, fps, duration),
      ...loopImageInputArgs(hudEnter, fps, duration),
      ...loopImageInputArgs(hudSync, fps, duration),
      ...loopImageInputArgs(hudFreeze, fps, duration),
    ];

    // 暗色模糊真实背景 + 两扇完整 16:9 圆角窗口（滑入 -> 同起点同步播放 -> 峰值同时定格）
    const slideDist = Math.round(layout.winW * 0.18);
    const axExpr = `if(lt(t,${enterEnd}),${layout.winAX - slideDist}+${slideDist}*(1-pow(1-t/${enterEnd},3)),${layout.winAX})`;
    const bxExpr = `if(lt(t,${enterEnd}),${layout.winBX + slideDist}-${slideDist}*(1-pow(1-t/${enterEnd},3)),${layout.winBX})`;

    filterParts = [
      // 背景取自真实素材模糊压暗，避免无关静态假底；按精确整数帧数截断避免跨代丢帧
      `[0:v]trim=start=${clipA.start}:duration=0.12,setpts=PTS-STARTPTS,scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},boxblur=24:4,drawbox=x=0:y=0:w=${W}:h=${H}:color=#080c16@0.78:t=fill,loop=-1:size=1:start=0,fps=${fps},trim=end_frame=${totalFrames},setpts=PTS-STARTPTS,format=rgba[bg]`,
      // 圆角蒙版两份
      `[2:v]fps=${fps},format=gray,split=2[ma][mb]`,
      // 窗口 A：完整 16:9 无裁切 -> 入场停首帧 -> 同起点播 syncDuration -> 峰值定格
      `[0:v]trim=start=${clipA.start}:duration=${playDurA},setpts=PTS-STARTPTS,fps=${fps},scale=${layout.winW}:${layout.winH}:force_original_aspect_ratio=decrease,pad=${layout.winW}:${layout.winH}:(ow-iw)/2:(oh-ih)/2:color=#0b1019,tpad=start_mode=clone:start_duration=${enterEnd}:stop_mode=clone:stop_duration=${stopPadA},trim=end_frame=${totalFrames},setpts=PTS-STARTPTS,format=rgba[va0]`,
      `[va0][ma]alphamerge[va]`,
      // 窗口 B：完整 16:9 无裁切 -> 入场停首帧 -> 同起点播 syncDuration -> 峰值同时定格
      `[1:v]trim=start=${clipB.start}:duration=${playDurB},setpts=PTS-STARTPTS,fps=${fps},scale=${layout.winW}:${layout.winH}:force_original_aspect_ratio=decrease,pad=${layout.winW}:${layout.winH}:(ow-iw)/2:(oh-ih)/2:color=#0b1019,tpad=start_mode=clone:start_duration=${enterEnd}:stop_mode=clone:stop_duration=${stopPadB},trim=end_frame=${totalFrames},setpts=PTS-STARTPTS,format=rgba[vb0]`,
      `[vb0][mb]alphamerge[vb]`,
      // 合成双窗
      `[bg][va]overlay=x='${axExpr}':y=${layout.winAY}:shortest=1[s1]`,
      `[s1][vb]overlay=x='${bxExpr}':y=${layout.winBY}:shortest=1[s2]`,
      // 三阶段中文排版 HUD 叠加
      `[s2][3:v]overlay=0:0:enable='lt(t,${enterEnd})':shortest=1[s3]`,
      `[s3][4:v]overlay=0:0:enable='gte(t,${enterEnd})*lt(t,${freezeAt})':shortest=1[s4]`,
      `[s4][5:v]overlay=0:0:enable='gte(t,${freezeAt})':shortest=1[s5]`,
    ];

    if (layout.syncBar) {
      const sb = layout.syncBar;
      const barDur = roundSec(duration + 0.5);
      filterParts.push(
        `color=c=black@0.0:s=${sb.trackW}x${sb.trackH}:r=${fps}:d=${barDur},format=rgba[tr_bg]`,
        `color=c=#34d399:s=${sb.trackW}x${sb.trackH}:r=${fps}:d=${barDur},format=rgba[tr_fill]`,
        `[tr_bg][tr_fill]overlay=x='-w+w*min(1,max(0,(t-${enterEnd})/${syncDuration}))':y=0:shortest=1[tr_bar]`,
        `[s5][tr_bar]overlay=x=${sb.trackX}:y=${sb.trackY}:enable='gte(t,${enterEnd})*lt(t,${freezeAt})':shortest=1,format=yuv420p[vout]`,
      );
    } else {
      filterParts.push(`[s5]format=yuv420p[vout]`);
    }

    audioSpec = buildAudioFilterArgs(plan.audioMode, inputs, freezeAt, enterEnd);
    if (audioSpec.enabled && audioSpec.filter) {
      filterParts.push(audioSpec.filter);
    }

    // 同步更新节拍时间与文案，确保与实际定格强调方式（整窗强调 vs 已确认关注区框选）完全一致
    const rawBeat2Action = plan.beats[2]?.action || '';
    let beat2Action;
    if (plan.beatsExplicit && rawBeat2Action) {
      beat2Action = rawBeat2Action;
    } else if (focus.mode === 'box') {
      beat2Action =
        rawBeat2Action && !/同位方框/.test(rawBeat2Action)
          ? rawBeat2Action
          : '动作峰值帧双窗同时定格，按已确认关注区框选对照差异并亮出结论';
    } else {
      beat2Action =
        rawBeat2Action && !/(方框|圈出|框选)/.test(rawBeat2Action)
          ? rawBeat2Action
          : '动作峰值帧双窗同时定格，整窗高亮描边对照差异并亮出结论';
    }

    plan.beats = [
      { at: 0, action: plan.beats[0]?.action || '两扇完整 16:9 圆角窗口滑入左上与右下对角，另两角亮出版本标签' },
      { at: enterEnd, action: plan.beats[1]?.action || '两段真实横屏素材从同一动作起点同步播放，中央进度轨实时推进' },
      { at: freezeAt, action: beat2Action },
    ];

    timeline = {
      engine: plan.engine,
      aspectRatio: plan.aspect.label,
      width: W,
      height: H,
      fps,
      totalFrames,
      duration,
      timing: { enterEnd, freezeAt, syncDuration },
      layout,
      focus,
      tracks: [
        {
          role: 'clipA',
          sourceStart: clipA.start,
          playDuration: playDurA,
          window: { x: layout.winAX, y: layout.winAY, width: layout.winW, height: layout.winH, aspectPreserved: true },
          freezeAt,
        },
        {
          role: 'clipB',
          sourceStart: clipB.start,
          playDuration: playDurB,
          window: { x: layout.winBX, y: layout.winBY, width: layout.winW, height: layout.winH, aspectPreserved: true },
          freezeAt,
        },
      ],
      beats: plan.beats,
      overlays: ['overlays/mask_win.png', 'overlays/hud_enter.png', 'overlays/hud_sync.png', 'overlays/hud_freeze.png'],
      audio: { mode: plan.audioMode, enabled: audioSpec.enabled, sourceRole: audioSpec.sourceRole },
    };
  } else if (plan.engine === 'prompt-bar-live-verify') {
    const mainClip = inputs[0];
    const rawPhraseText =
      plan.variables['片中镜头指令'] ||
      plan.variables['指令'] ||
      plan.beats.slice(1, 4).map((b) => b.action).join('｜') ||
      '动作起手｜运镜变化｜光效收束';
    const phrases = (
      plan.phrases && plan.phrases.length > 0
        ? plan.phrases
        : String(rawPhraseText)
            .split(/[｜|、,\n]+/)
            .map((s) => s.trim())
            .filter(Boolean)
    ).slice(0, 4);
    if (phrases.length === 0) phrases.push('镜头要求一', '镜头要求二', '镜头要求三');

    // 构建 5 阶段：0=平铺中性，1..N=逐句点亮，N+1=全勾选+结论收束
    const totalPhases = phrases.length + 2;
    const phaseTimes = [];
    for (let i = 0; i < totalPhases; i++) {
      const fromBeat = plan.beats[i]?.at;
      const fallbackT = roundSec((duration * i) / totalPhases);
      const t = i === 0 ? 0 : (Number.isFinite(fromBeat) && fromBeat < duration - 0.3 ? fromBeat : fallbackT);
      phaseTimes.push(Math.max(i === 0 ? 0 : phaseTimes[i - 1] + 0.35, Math.min(t, duration - 0.25)));
    }
    const phases = phaseTimes.map((startAt, idx) => {
      const endAt = idx + 1 < phaseTimes.length ? phaseTimes[idx + 1] : duration;
      if (idx === 0) return { startAt: roundSec(startAt), endAt: roundSec(endAt), activeIndex: -1, checkedCount: 0, showVerdict: false };
      if (idx <= phrases.length) {
        return {
          startAt: roundSec(startAt),
          endAt: roundSec(endAt),
          activeIndex: idx - 1,
          checkedCount: idx - 1,
          showVerdict: false,
        };
      }
      return {
        startAt: roundSec(startAt),
        endAt: roundSec(endAt),
        activeIndex: -1,
        checkedCount: phrases.length,
        showVerdict: true,
      };
    });

    overlaySpec = {
      engine: 'prompt-bar-live-verify',
      width: W,
      height: H,
      outDir: overlaysDir,
      phrases,
      tag: plan.variables['核验标签'] || '片中镜头指令 · 逐句核验',
      verdict: plan.variables['核验结论'] || '镜头指令按画面时序逐句核验',
      phases,
    };
    await generateOverlays(overlaySpec);

    const playDur = roundSec(Math.min(duration, Math.max(0.3, mainClip.probe.duration - mainClip.start)));
    const padStop = roundSec(Math.max(0.5, duration - playDur + 1.0));

    ffmpegInputs = ['-i', mainClip.path];
    for (let i = 0; i < phases.length; i++) {
      ffmpegInputs.push(...loopImageInputArgs(join(overlaysDir, `phase_${String(i).padStart(2, '0')}.png`), fps, duration));
    }

    // 若横屏素材放进竖屏画布：模糊暗底 + 中下方无裁切完整视频，顶部给核验栏留出不遮挡空间
    const needBlurFrame = H > W && mainClip.probe.width > mainClip.probe.height;
    if (needBlurFrame) {
      const vidW = W - 40;
      const vidH = Math.floor(((vidW * mainClip.probe.height) / Math.max(1, mainClip.probe.width)) / 2) * 2;
      const vidY = Math.round(H * 0.42);
      filterParts = [
        `[0:v]trim=start=${mainClip.start}:duration=${playDur},setpts=PTS-STARTPTS,fps=${fps},tpad=stop_mode=clone:stop_duration=${padStop},trim=end_frame=${totalFrames},setpts=PTS-STARTPTS,split=2[raw_bg][raw_fg]`,
        `[raw_bg]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},boxblur=20:4,drawbox=x=0:y=0:w=${W}:h=${H}:color=#080c16@0.72:t=fill,format=rgba[bg]`,
        `[raw_fg]scale=${vidW}:${vidH}:force_original_aspect_ratio=decrease,pad=${vidW}:${vidH}:(ow-iw)/2:(oh-ih)/2:color=#0b1019,format=rgba[fg]`,
        `[bg][fg]overlay=x=20:y=${vidY}:shortest=1[cur0]`,
      ];
    } else {
      filterParts = [
        `[0:v]trim=start=${mainClip.start}:duration=${playDur},setpts=PTS-STARTPTS,fps=${fps},scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=#080c16,tpad=stop_mode=clone:stop_duration=${padStop},trim=end_frame=${totalFrames},setpts=PTS-STARTPTS,format=rgba[cur0]`,
      ];
    }

    for (let i = 0; i < phases.length; i++) {
      const ph = phases[i];
      const cond = i + 1 < phases.length ? `gte(t,${ph.startAt})*lt(t,${ph.endAt})` : `gte(t,${ph.startAt})`;
      const nextLabel = i + 1 < phases.length ? `cur${i + 1}` : 'vout_rgba';
      filterParts.push(`[cur${i}][${i + 1}:v]overlay=0:0:enable='${cond}':shortest=1[${nextLabel}]`);
    }
    filterParts.push(`[vout_rgba]format=yuv420p[vout]`);

    audioSpec = buildAudioFilterArgs(plan.audioMode, inputs, totalFrames / fps, 0);
    if (audioSpec.enabled && audioSpec.filter) filterParts.push(audioSpec.filter);

    plan.beats = phases.map((ph, i) => ({
      at: ph.startAt,
      action:
        i === 0
          ? '顶部落下核验指令条，下方展开实测画面'
          : i <= phrases.length
            ? `点亮并核验第 ${i} 条指令：${phrases[i - 1]}`
            : `全部指令核验完成，亮出结论：${overlaySpec.verdict}`,
    }));

    timeline = {
      engine: plan.engine,
      aspectRatio: plan.aspect.label,
      width: W,
      height: H,
      fps,
      totalFrames,
      duration,
      phrases,
      phases,
      tracks: [{ role: 'main', sourceStart: mainClip.start, playDuration: playDur }],
      beats: plan.beats,
      overlays: phases.map((_, i) => `overlays/phase_${String(i).padStart(2, '0')}.png`),
      audio: { mode: plan.audioMode, enabled: audioSpec.enabled, sourceRole: audioSpec.sourceRole },
    };
  } else if (plan.engine === 'split-seam-motion') {
    const clipA = inputs[0];
    const clipB = inputs[1];
    const halfW = Math.floor(W / 2 / 2) * 2;
    const playDurA = roundSec(Math.min(duration, Math.max(0.3, clipA.probe.duration - clipA.start)));
    const playDurB = roundSec(Math.min(duration, Math.max(0.3, clipB.probe.duration - clipB.start)));

    const beats = plan.beats.length >= 2 ? plan.beats : [
      { at: 0, action: '左右两段画面沿中缝对齐动作轴线' },
      { at: roundSec(duration * 0.42), action: '跨中缝触发另一侧联动响应' },
      { at: roundSec(duration * 0.78), action: '保持连贯收束' },
    ];

    overlaySpec = {
      engine: 'split-seam-motion',
      width: W,
      height: H,
      outDir: overlaysDir,
      beats,
      title: plan.title,
      labelA: plan.variables['左侧场景'] || plan.variables['版本A'] || '画面 A',
      labelB: plan.variables['右侧场景'] || plan.variables['版本B'] || '画面 B',
    };
    await generateOverlays(overlaySpec);

    ffmpegInputs = ['-i', clipA.path, '-i', clipB.path];
    for (let i = 0; i < beats.length; i++) {
      ffmpegInputs.push(...loopImageInputArgs(join(overlaysDir, `beat_${String(i).padStart(2, '0')}.png`), fps, duration));
    }

    filterParts = [
      `[0:v]trim=start=${clipA.start}:duration=${playDurA},setpts=PTS-STARTPTS,fps=${fps},scale=${halfW}:${H}:force_original_aspect_ratio=increase,crop=${halfW}:${H},tpad=stop_mode=clone:stop_duration=${roundSec(duration - playDurA + 1.0)},trim=end_frame=${totalFrames},setpts=PTS-STARTPTS[left]`,
      `[1:v]trim=start=${clipB.start}:duration=${playDurB},setpts=PTS-STARTPTS,fps=${fps},scale=${W - halfW}:${H}:force_original_aspect_ratio=increase,crop=${W - halfW}:${H},tpad=stop_mode=clone:stop_duration=${roundSec(duration - playDurB + 1.0)},trim=end_frame=${totalFrames},setpts=PTS-STARTPTS[right]`,
      `[left][right]hstack=inputs=2,format=rgba[cur0]`,
    ];

    for (let i = 0; i < beats.length; i++) {
      const t0 = beats[i].at;
      const t1 = i + 1 < beats.length ? beats[i + 1].at : duration;
      const cond = i + 1 < beats.length ? `gte(t,${t0})*lt(t,${t1})` : `gte(t,${t0})`;
      const next = i + 1 < beats.length ? `cur${i + 1}` : 'vout_rgba';
      filterParts.push(`[cur${i}][${i + 2}:v]overlay=0:0:enable='${cond}':shortest=1[${next}]`);
    }
    filterParts.push(`[vout_rgba]format=yuv420p[vout]`);

    audioSpec = buildAudioFilterArgs(plan.audioMode, inputs, totalFrames / fps, 0);
    if (audioSpec.enabled && audioSpec.filter) filterParts.push(audioSpec.filter);
    plan.beats = beats;

    timeline = {
      engine: plan.engine,
      aspectRatio: plan.aspect.label,
      width: W,
      height: H,
      fps,
      totalFrames,
      duration,
      tracks: [
        { role: 'clipA', sourceStart: clipA.start, playDuration: playDurA, rect: { x: 0, y: 0, width: halfW, height: H } },
        { role: 'clipB', sourceStart: clipB.start, playDuration: playDurB, rect: { x: halfW, y: 0, width: W - halfW, height: H } },
      ],
      beats,
      overlays: beats.map((_, i) => `overlays/beat_${String(i).padStart(2, '0')}.png`),
      audio: { mode: plan.audioMode, enabled: audioSpec.enabled, sourceRole: audioSpec.sourceRole },
    };
  } else if (plan.engine === 'corner-pip-walkthrough') {
    const speaker = inputs[0];
    const screen = inputs[1];
    const switchAt = roundSec(plan.beats[1]?.at > 0.4 && plan.beats[1].at < duration - 1 ? plan.beats[1].at : Math.min(1.4, duration * 0.25));
    const pipW = Math.floor((W * 0.34) / 2) * 2;
    const pipH = Math.floor((pipW * (H >= W ? 1.2 : 0.72)) / 2) * 2;
    const pip = { x: 24, y: H - pipH - 28, w: pipW, h: pipH, radius: 18 };

    const beats = plan.beats.length >= 2 ? plan.beats : [
      { at: 0, action: '全屏讲解开场，明确操作目标' },
      { at: switchAt, action: '讲解者缩入左下角小窗，主画面展开操作流程' },
      { at: roundSec(duration * 0.75), action: '展示最终运行结果并同步反馈' },
    ];

    overlaySpec = {
      engine: 'corner-pip-walkthrough',
      width: W,
      height: H,
      outDir: overlaysDir,
      pip,
      beats,
      title: plan.title,
    };
    await generateOverlays(overlaySpec);

    const spDur = roundSec(Math.min(duration, Math.max(0.3, speaker.probe.duration - speaker.start)));
    const scDur = roundSec(Math.min(duration, Math.max(0.3, screen.probe.duration - screen.start)));

    ffmpegInputs = [
      '-i', speaker.path,
      '-i', screen.path,
      ...loopImageInputArgs(join(overlaysDir, 'mask_pip.png'), fps, duration),
    ];
    for (let i = 0; i < beats.length; i++) {
      ffmpegInputs.push(...loopImageInputArgs(join(overlaysDir, `beat_${String(i).padStart(2, '0')}.png`), fps, duration));
    }

    filterParts = [
      `[0:v]trim=start=${speaker.start}:duration=${spDur},setpts=PTS-STARTPTS,fps=${fps},tpad=stop_mode=clone:stop_duration=${roundSec(duration - spDur + 1.0)},trim=end_frame=${totalFrames},setpts=PTS-STARTPTS,split=2[sp_full_src][sp_pip_src]`,
      `[sp_full_src]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},format=rgba[sp_full]`,
      `[1:v]trim=start=${screen.start}:duration=${scDur},setpts=PTS-STARTPTS,fps=${fps},scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=#0b1019,tpad=stop_mode=clone:stop_duration=${roundSec(duration - scDur + 1.0)},trim=end_frame=${totalFrames},setpts=PTS-STARTPTS,format=rgba[sc_full]`,
      `[sp_pip_src]scale=${pip.w}:${pip.h}:force_original_aspect_ratio=increase,crop=${pip.w}:${pip.h},format=rgba[sp_pip_raw]`,
      `[2:v]fps=${fps},format=gray[pip_mask]`,
      `[sp_pip_raw][pip_mask]alphamerge[sp_pip]`,
      `[sp_full][sc_full]overlay=0:0:enable='gte(t,${switchAt})':shortest=1[base1]`,
      `[base1][sp_pip]overlay=x=${pip.x}:y=${pip.y}:enable='gte(t,${switchAt})':shortest=1[cur0]`,
    ];
    for (let i = 0; i < beats.length; i++) {
      const t0 = beats[i].at;
      const t1 = i + 1 < beats.length ? beats[i + 1].at : duration;
      const cond = i + 1 < beats.length ? `gte(t,${t0})*lt(t,${t1})` : `gte(t,${t0})`;
      const next = i + 1 < beats.length ? `cur${i + 1}` : 'vout_rgba';
      filterParts.push(`[cur${i}][${i + 3}:v]overlay=0:0:enable='${cond}':shortest=1[${next}]`);
    }
    filterParts.push(`[vout_rgba]format=yuv420p[vout]`);

    audioSpec = buildAudioFilterArgs(plan.audioMode, inputs, totalFrames / fps, 0);
    if (audioSpec.enabled && audioSpec.filter) filterParts.push(audioSpec.filter);
    plan.beats = beats;

    timeline = {
      engine: plan.engine,
      aspectRatio: plan.aspect.label,
      width: W,
      height: H,
      fps,
      totalFrames,
      duration,
      switchAt,
      pip,
      tracks: [
        { role: 'speaker', sourceStart: speaker.start, playDuration: spDur, mode: 'fullscreen-then-pip' },
        { role: 'screen', sourceStart: screen.start, playDuration: scDur, activeFrom: switchAt },
      ],
      beats,
      overlays: ['overlays/mask_pip.png', ...beats.map((_, i) => `overlays/beat_${String(i).padStart(2, '0')}.png`)],
      audio: { mode: plan.audioMode, enabled: audioSpec.enabled, sourceRole: audioSpec.sourceRole },
    };
  } else {
    // 通用节拍驱动引擎 beat-sequence：直接按 motion.json（含无 caseId 新风格）或时间轴类案例的节拍、变速与片段顺序执行
    const beats = plan.beats.length > 0 ? plan.beats : [{ at: 0, action: plan.intent }];

    // 按精确整数帧边界切分每一拍，确保总帧数与时长在反复复用/再收录中零漂移
    const builtSegments = [];
    let cursorFrame = 0;
    for (let i = 0; i < beats.length; i++) {
      const beat = beats[i];
      const nextBeatAt = i + 1 < beats.length ? roundSec(beats[i + 1].at) : duration;
      const targetEndFrame =
        i + 1 < beats.length
          ? Math.max(cursorFrame + 1, Math.min(totalFrames - (beats.length - 1 - i), Math.round(nextBeatAt * fps)))
          : Math.max(cursorFrame + 1, totalFrames);
      const segFrames = Math.max(1, targetEndFrame - cursorFrame);
      const segStart = roundSec(cursorFrame / fps);
      const segEnd = roundSec(targetEndFrame / fps);
      const segDur = roundSec(segFrames / fps);
      cursorFrame = targetEndFrame;

      const explicitSeg = plan.segments?.[i] ?? null;
      const clipIdx =
        explicitSeg && Number.isInteger(explicitSeg.clipIndex) && explicitSeg.clipIndex < inputs.length
          ? explicitSeg.clipIndex
          : inputs.length > 1
            ? i % inputs.length
            : 0;
      const clip = inputs[clipIdx];
      const defaultSpeed =
        plan.caseId === 'progressive-cuts-slowmo' && i === beats.length - 1 ? 0.5 : 1;
      const speed = Number(explicitSeg?.speed ?? beat.speed ?? clip.speed ?? defaultSpeed) || 1;
      const rawOffset =
        explicitSeg && toOptionalNumber(explicitSeg.sourceStart) !== null
          ? Number(explicitSeg.sourceStart)
          : clip.start + (inputs.length === 1 ? segStart : 0);
      const safeStart = Math.max(0, Math.min(rawOffset, Math.max(0, clip.probe.duration - 0.35)));
      const needSrcDur = roundSec(Math.max(0.2, segDur * speed));
      const availSrcDur = roundSec(Math.min(needSrcDur, Math.max(0.2, clip.probe.duration - safeStart)));

      // 若是 local-focus-spotlight 且未手写 spotlight，则按节拍自动分配 3 个聚焦区域
      let spotlight = explicitSeg?.spotlight ?? beat.spotlight ?? null;
      if (!spotlight && plan.caseId === 'local-focus-spotlight' && i > 0 && i < beats.length - 1) {
        const presets = [
          { x: 0.08, y: 0.24, w: 0.44, h: 0.24 },
          { x: 0.48, y: 0.36, w: 0.44, h: 0.24 },
          { x: 0.16, y: 0.52, w: 0.68, h: 0.24 },
        ];
        spotlight = presets[(i - 1) % presets.length];
      }

      builtSegments.push({
        index: i,
        clipIndex: clipIdx,
        clipRole: clip.role,
        timelineStart: segStart,
        timelineEnd: segEnd,
        frames: segFrames,
        duration: segDur,
        sourceStart: roundSec(safeStart),
        sourceDuration: availSrcDur,
        speed: roundSec(speed),
        spotlight,
        action: beat.action,
        tag: beat.tag || null,
        caption: beat.caption || beat.action,
      });
    }

    totalFrames = builtSegments.reduce((acc, s) => acc + s.frames, 0);
    const totalActualDur = roundSec(totalFrames / fps);
    plan.duration = totalActualDur;
    plan.targetFrames = totalFrames;

    overlaySpec = {
      engine: 'beat-sequence',
      width: W,
      height: H,
      outDir: overlaysDir,
      title: plan.title,
      intent: plan.intent,
      accent: plan.caseId ? '#38bdf8' : '#a78bfa',
      beats: builtSegments.map((s) => ({
        at: s.timelineStart,
        action: s.action,
        caption: s.caption,
        tag: s.tag,
        speed: s.speed,
        spotlight: s.spotlight,
      })),
    };
    await generateOverlays(overlaySpec);

    ffmpegInputs = [];
    for (const inp of inputs) {
      ffmpegInputs.push('-i', inp.path);
    }
    const overlayInputBase = inputs.length;
    for (let i = 0; i < builtSegments.length; i++) {
      ffmpegInputs.push(
        ...loopImageInputArgs(join(overlaysDir, `beat_${String(i).padStart(2, '0')}.png`), fps, totalActualDur),
      );
    }

    const segLabels = [];
    for (let i = 0; i < builtSegments.length; i++) {
      const s = builtSegments[i];
      const clip = inputs[s.clipIndex];
      const lbl = `seg${i}`;
      const ptsFactor = roundSec(1 / Math.max(0.25, Math.min(4, s.speed)));
      const padStop = roundSec(Math.max(0.5, s.duration - s.sourceDuration * ptsFactor + 1.0));
      const needBlurBg = H > W && clip.probe.width > clip.probe.height;

      if (needBlurBg) {
        const fgW = W;
        const fgH = Math.floor(((fgW * clip.probe.height) / Math.max(1, clip.probe.width)) / 2) * 2;
        const fgY = Math.round((H - fgH) / 2);
        filterParts.push(
          `[${s.clipIndex}:v]trim=start=${s.sourceStart}:duration=${s.sourceDuration},setpts=(PTS-STARTPTS)*${ptsFactor},fps=${fps},tpad=stop_mode=clone:stop_duration=${padStop},trim=end_frame=${s.frames},setpts=PTS-STARTPTS,split=2[${lbl}b][${lbl}f]`,
          `[${lbl}b]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},boxblur=20:4,drawbox=x=0:y=0:w=${W}:h=${H}:color=#080c16@0.72:t=fill,format=rgba[${lbl}bg]`,
          `[${lbl}f]scale=${fgW}:${fgH}:force_original_aspect_ratio=decrease,pad=${fgW}:${fgH}:(ow-iw)/2:(oh-ih)/2:color=#0b1019,format=rgba[${lbl}fg]`,
          `[${lbl}bg][${lbl}fg]overlay=0:${fgY}:shortest=1,format=rgba[${lbl}]`,
        );
      } else {
        filterParts.push(
          `[${s.clipIndex}:v]trim=start=${s.sourceStart}:duration=${s.sourceDuration},setpts=(PTS-STARTPTS)*${ptsFactor},fps=${fps},scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=#080c16,tpad=stop_mode=clone:stop_duration=${padStop},trim=end_frame=${s.frames},setpts=PTS-STARTPTS,format=rgba[${lbl}]`,
        );
      }
      segLabels.push(`[${lbl}]`);
    }

    if (segLabels.length === 1) {
      filterParts.push(`${segLabels[0]}copy[cur0]`);
    } else {
      filterParts.push(`${segLabels.join('')}concat=n=${segLabels.length}:v=1:a=0[cur0]`);
    }

    let runningFrame = 0;
    for (let i = 0; i < builtSegments.length; i++) {
      const f0 = runningFrame;
      runningFrame += builtSegments[i].frames;
      const f1 = runningFrame;
      const cond = i + 1 < builtSegments.length ? `gte(n,${f0})*lt(n,${f1})` : `gte(n,${f0})`;
      const next = i + 1 < builtSegments.length ? `cur${i + 1}` : 'vout_rgba';
      filterParts.push(`[cur${i}][${overlayInputBase + i}:v]overlay=0:0:enable='${cond}':shortest=1[${next}]`);
    }
    filterParts.push(`[vout_rgba]format=yuv420p[vout]`);

    audioSpec = buildAudioFilterArgs(plan.audioMode, inputs, totalFrames / fps, 0);
    if (audioSpec.enabled && audioSpec.filter) filterParts.push(audioSpec.filter);

    timeline = {
      engine: plan.engine,
      aspectRatio: plan.aspect.label,
      width: W,
      height: H,
      fps,
      totalFrames,
      duration: totalActualDur,
      segments: builtSegments.map(({ index, clipIndex, clipRole, timelineStart, timelineEnd, frames, duration: d, sourceStart, sourceDuration, speed, spotlight, action }) => ({
        index,
        clipIndex,
        clipRole,
        timelineStart,
        timelineEnd,
        frames,
        duration: d,
        sourceStart,
        sourceDuration,
        speed,
        spotlight,
        action,
      })),
      beats: plan.beats,
      overlays: builtSegments.map((_, i) => `overlays/beat_${String(i).padStart(2, '0')}.png`),
      audio: { mode: plan.audioMode, enabled: audioSpec.enabled, sourceRole: audioSpec.sourceRole },
    };
  }

  const filterComplex = filterParts.join(';');
  const ffmpegArgs = [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    ...ffmpegInputs,
    '-filter_complex',
    filterComplex,
    '-map',
    '[vout]',
    ...audioSpec.mapArgs,
    '-c:v',
    'libx264',
    '-preset',
    'medium',
    '-crf',
    '21',
    '-pix_fmt',
    'yuv420p',
    '-profile:v',
    'high',
    '-level:v',
    '4.0',
    '-movflags',
    '+faststart',
    '-r',
    String(fps),
    '-frames:v',
    String(totalFrames),
    outputMp4,
  ];

  await execFileAsync('ffmpeg', ffmpegArgs, { timeout: 120000 });
  return { outputMp4, timeline, overlaySpec, filterComplex, audioSpec };
}

/**
 * 生成独立的、可在当前工程直接编辑并重渲染的 rerender.mjs 脚本（不含硬编码本机路径）。
 */
function buildRerenderScript() {
  return `#!/usr/bin/env node
/**
 * 可编辑的重渲染脚本（零硬编码本机路径）：
 * - 修改本目录中的 render-params.json 或 timeline.json 后运行：node rerender.mjs
 * - 替换真实输入素材运行：node rerender.mjs --clip-a ./new-a.mp4 --clip-b ./new-b.mp4
 * - 替换素材时若未传新 --focus-box / --focus-box-a / --focus-box-b，会自动退回整窗强调（window）避免旧框错位；
 *   若需显式指定关注区，可追加 --focus-box-a 0.72,0.28,0.22,0.34 --focus-box-b 0.72,0.28,0.22,0.34。
 * - 私有输入路径仅读取本机 local-sources.json（分享包中可省略，直接用命令行传入新素材即可）。
 */
import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const __dirname = dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
  const inputOverrides = {};
  const startOverrides = {};
  const varOverrides = {};
  const opts = {
    inputOverrides,
    startOverrides,
    varOverrides,
    keepFocusBox: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === '--clip-a' && argv[i + 1]) inputOverrides.clipA = resolve(next());
    else if (a === '--clip-b' && argv[i + 1]) inputOverrides.clipB = resolve(next());
    else if (a === '--main' && argv[i + 1]) inputOverrides.main = resolve(next());
    else if (a === '--speaker' && argv[i + 1]) inputOverrides.speaker = resolve(next());
    else if (a === '--screen' && argv[i + 1]) inputOverrides.screen = resolve(next());
    else if (a === '--input' && argv[i + 1]) {
      const val = next();
      const eq = val.indexOf('=');
      if (eq > 0) inputOverrides[val.slice(0, eq)] = resolve(val.slice(eq + 1));
      else inputOverrides.main = resolve(val);
    } else if (a === '--start-a' && argv[i + 1]) startOverrides.clipA = Number(next());
    else if (a === '--start-b' && argv[i + 1]) startOverrides.clipB = Number(next());
    else if (a === '--start' && argv[i + 1]) {
      const val = next();
      const eq = val.indexOf('=');
      if (eq > 0) startOverrides[val.slice(0, eq)] = Number(val.slice(eq + 1));
    } else if (a === '--var' && argv[i + 1]) {
      const val = next();
      const eq = val.indexOf('=');
      if (eq > 0) varOverrides[val.slice(0, eq).trim()] = val.slice(eq + 1).trim();
    } else if (a === '--title' && argv[i + 1]) opts.title = next();
    else if (a === '--intent' && argv[i + 1]) opts.intent = next();
    else if (a === '--out' && argv[i + 1]) opts.outDir = resolve(next());
    else if (a === '--id' && argv[i + 1]) opts.runId = next();
    else if (a === '--focus-mode' && argv[i + 1]) opts.focusMode = next();
    else if (a === '--focus-box' && argv[i + 1]) opts.focusBox = next();
    else if (a === '--focus-box-a' && argv[i + 1]) opts.focusBoxA = next();
    else if (a === '--focus-box-b' && argv[i + 1]) opts.focusBoxB = next();
    else if (a === '--keep-focus-box') opts.keepFocusBox = true;
    else if (a === '--beats-json' && argv[i + 1]) opts.beatsJson = next();
    else if ((a === '--prompt' || a === '--prompt-original') && argv[i + 1]) opts.promptOriginal = next();
    else if (a === '--prompt-origin' && argv[i + 1]) opts.promptOrigin = next();
    else if (a === '--prompt-evidence' && argv[i + 1]) opts.promptEvidence = next();
  }
  return opts;
}

function locateSkillCli(localCli) {
  const candidates = [
    process.env.IMPL_MOTION_CLI,
    localCli,
    join(homedir(), '.codex', 'skills', 'impl-motion', 'scripts', 'impl_motion.mjs'),
    join(homedir(), '.gemini', 'config', 'skills', 'impl-motion', 'scripts', 'impl_motion.mjs'),
  ].filter(Boolean);
  return candidates.find((p) => existsSync(p)) || null;
}

async function main() {
  const params = JSON.parse(readFileSync(join(__dirname, 'render-params.json'), 'utf8'));
  const localPath = join(__dirname, 'local-sources.json');
  const localSources = existsSync(localPath) ? JSON.parse(readFileSync(localPath, 'utf8')) : { inputs: [] };
  const opts = parseArgs(process.argv.slice(2));

  // 分享包中无 local-sources.json 时，自动以 render-params.json 的 inputRoles 为骨架接收命令行传入素材
  const baseInputs =
    Array.isArray(localSources.inputs) && localSources.inputs.length > 0
      ? localSources.inputs
      : (params.inputRoles || []).map((r) => ({ role: r.role, start: r.start || 0, speed: r.speed || 1, path: null }));

  const resolvedInputs = baseInputs.map((item) => ({
    ...item,
    path: opts.inputOverrides[item.role] || item.path,
    start: opts.startOverrides[item.role] ?? item.start ?? 0,
  }));

  // 补充仅在命令行新增的输入角色
  for (const [role, path] of Object.entries(opts.inputOverrides)) {
    if (!resolvedInputs.some((item) => item.role === role)) {
      resolvedInputs.push({ role, path, start: opts.startOverrides[role] ?? 0, speed: 1 });
    }
  }

  if (resolvedInputs.length === 0 || resolvedInputs.some((inp) => !inp.path)) {
    const roles = (params.inputRoles || []).map((r) => r.role).join(' / ') || 'clipA / clipB / main';
    console.error(\`缺少真实输入素材（需要角色：\${roles}）。请通过 --clip-a / --clip-b / --main / --input role=path 传入本机素材。\`);
    process.exit(1);
  }
  for (const inp of resolvedInputs) {
    if (!existsSync(inp.path)) {
      console.error(\`输入素材不存在 [\${inp.role}]: \${inp.path}\`);
      process.exit(1);
    }
  }

  const skillCli = locateSkillCli(localSources.skillCli);
  if (skillCli) {
    const mergedVars = { ...(params.variables || {}), ...opts.varOverrides };
    const outTarget = opts.outDir || __dirname;
    let beatsToSend = opts.beatsJson ? JSON.parse(opts.beatsJson) : (params.beats || []).map((b) => ({ ...b }));

    // 计算双窗定格关注区策略：换素材时若未显式给新坐标，默认退回 window 整窗强调并同步定格节拍描述
    let focusArgs = [];
    if (params.engine === 'diagonal-dual-compare') {
      const swappedA = Boolean(opts.inputOverrides.clipA);
      const swappedB = Boolean(opts.inputOverrides.clipB);
      const anySwapped = swappedA || swappedB;
      const hasExplicitFocus = Boolean(opts.focusMode || opts.focusBox || opts.focusBoxA || opts.focusBoxB);

      if (hasExplicitFocus) {
        if (opts.focusMode) focusArgs.push('--focus-mode', opts.focusMode);
        if (opts.focusBox) focusArgs.push('--focus-box', opts.focusBox);
        if (opts.focusBoxA) focusArgs.push('--focus-box-a', opts.focusBoxA);
        if (opts.focusBoxB) focusArgs.push('--focus-box-b', opts.focusBoxB);
      } else if (params.focus?.mode === 'box' && (!anySwapped || opts.keepFocusBox)) {
        if (params.focus.boxes?.clipA) focusArgs.push('--focus-box-a', JSON.stringify(params.focus.boxes.clipA));
        if (params.focus.boxes?.clipB) focusArgs.push('--focus-box-b', JSON.stringify(params.focus.boxes.clipB));
      } else {
        focusArgs.push('--focus-mode', 'window');
        if (!opts.beatsJson && beatsToSend[2]?.action && /(方框|圈出|框选)/.test(beatsToSend[2].action)) {
          beatsToSend[2] = {
            ...beatsToSend[2],
            action: '动作峰值帧双窗同时定格，整窗高亮描边对照差异并亮出结论',
          };
        }
      }
    }

    const cliArgs = [
      skillCli,
      'render',
      '--out', outTarget,
      '--overwrite',
      '--engine', params.engine,
      '--aspect', params.aspectRatio,
      '--fps', String(params.fps),
      '--duration', String(params.duration),
      '--audio', params.audioMode || 'auto',
      '--title', opts.title || params.title,
      '--intent', opts.intent || params.intent,
      '--vars-json', JSON.stringify(mergedVars),
      '--beats-json', JSON.stringify(beatsToSend),
      ...focusArgs,
    ];
    if (opts.runId) cliArgs.push('--id', opts.runId);
    if (params.caseId) cliArgs.push('--case', params.caseId);
    if (params.parentId) cliArgs.push('--parent-id', params.parentId);
    if (params.timing?.enterEnd !== undefined) cliArgs.push('--enter-end', String(params.timing.enterEnd));
    if (params.timing?.freezeAt !== undefined) cliArgs.push('--freeze-at', String(params.timing.freezeAt));

    // 透传或覆盖提示词来源元信息，确保常规生成与重渲染语义一致
    if (opts.promptOriginal) {
      cliArgs.push('--prompt', opts.promptOriginal);
      if (opts.promptOrigin) cliArgs.push('--prompt-origin', opts.promptOrigin);
      if (opts.promptEvidence) cliArgs.push('--prompt-evidence', opts.promptEvidence);
      if (params.promptTemplate) cliArgs.push('--prompt-template', params.promptTemplate);
    } else if (params.prompt) {
      cliArgs.push('--prompt-meta-json', JSON.stringify(params.prompt));
    } else if (params.promptTemplate) {
      cliArgs.push('--prompt-template', params.promptTemplate);
    }

    for (const inp of resolvedInputs) {
      cliArgs.push('--input', \`\${inp.role}=\${inp.path}\`);
      if (inp.start) cliArgs.push('--start', \`\${inp.role}=\${inp.start}\`);
    }
    const { stdout, stderr } = await execFileAsync(process.execPath, cliArgs);
    if (stdout) process.stdout.write(stdout);
    if (stderr) process.stderr.write(stderr);
    return;
  }

  console.error('请设置环境变量 IMPL_MOTION_CLI 指向 impl_motion.mjs，或安装 impl-motion 技能后直接重渲染本目录。');
  process.exit(1);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
`;
}

/**
 * 执行完整渲染、抽帧、解码校验、隐私校验并输出全套产物（含 motion.json）。
 */
export async function executeRender({
  plan,
  inputs,
  outDir,
  skillCliPath = null,
  hostProject = null,
}) {
  const { outputMp4, timeline, audioSpec } = await renderWithEngine(plan, inputs, outDir);

  // 1. 码流探测与全片解码校验
  const probe = await probeMedia(outputMp4);
  const decode = await verifyFullDecode(outputMp4);
  if (!decode.ok) {
    throw new Error(`成片解码校验失败: ${decode.error}`);
  }
  if (probe.codec !== 'h264' || probe.pixFmt !== 'yuv420p' || !probe.faststart) {
    throw new Error(
      `成片编码或容器不达标: codec=${probe.codec}, pix_fmt=${probe.pixFmt}, faststart=${String(probe.faststart)}`,
    );
  }

  // 2. 抽取各节拍关键帧与封面 poster.jpg
  const keyframesDir = join(outDir, 'keyframes');
  mkdirSync(keyframesDir, { recursive: true });
  const keyframeAssets = [];
  const frameStats = [];

  for (let i = 0; i < plan.beats.length; i++) {
    const beat = plan.beats[i];
    const nextAt = i + 1 < plan.beats.length ? plan.beats[i + 1].at : probe.duration;
    // 在每一拍的中后段抽帧，避开刚切换边界
    const sampleT = roundSec(Math.min(Math.max(0.15, beat.at + (nextAt - beat.at) * 0.45), Math.max(0.1, probe.duration - 0.15)));
    const relPath = `keyframes/beat-${String(i + 1).padStart(2, '0')}.png`;
    await extractFrame(outputMp4, sampleT, join(outDir, relPath));
    const metrics = await sampleFrameMetrics(outputMp4, sampleT, 180, Math.round((180 * probe.height) / Math.max(1, probe.width)));
    frameStats.push({
      beatIndex: i,
      at: beat.at,
      sampledAt: sampleT,
      path: relPath,
      meanLuma: metrics.meanLuma,
      stdLuma: metrics.stdLuma,
      isBlack: metrics.isBlack,
      isSolid: metrics.isSolid,
    });
    keyframeAssets.push({ role: 'keyframe', path: relPath });
  }

  // 选一张非黑且对比最清晰的代表帧作为 poster.jpg
  const bestFrame =
    frameStats
      .slice()
      .sort((a, b) => Number(a.isBlack) - Number(b.isBlack) || b.stdLuma - a.stdLuma)[0] ?? {
      sampledAt: Math.min(1.5, probe.duration / 2),
    };
  await extractFrame(outputMp4, bestFrame.sampledAt, join(outDir, 'poster.jpg'));

  // 3. 写入可编辑时间线 timeline.json、可重渲染参数 render-params.json 与 rerender.mjs（零本机路径）
  const promptRecordObj = {
    original: plan.promptOriginal,
    template: plan.promptTemplate,
    origin: plan.promptOrigin,
    rendered: plan.promptRendered,
    currentRunSource: plan.promptCurrentRunSource,
    ...(plan.promptUpstream ? { upstream: plan.promptUpstream } : {}),
  };

  const renderParams = {
    schemaVersion: 1,
    engine: plan.engine,
    caseId: plan.caseId,
    parentId: plan.parentId,
    title: plan.title,
    intent: plan.intent,
    aspectRatio: plan.aspect.label,
    width: plan.aspect.width,
    height: plan.aspect.height,
    fps: plan.fps,
    totalFrames: probe.frameCount,
    duration: roundSec(probe.duration),
    audioMode: plan.audioMode,
    rights: plan.rights,
    promptTemplate: plan.promptTemplate,
    prompt: {
      ...promptRecordObj,
      evidence: plan.promptEvidence,
    },
    ...(plan.focus ? { focus: plan.focus } : {}),
    ...(timeline?.timing ? { timing: timeline.timing } : {}),
    variables: plan.variables,
    beats: plan.beats,
    inputRoles: inputs.map((inp) => ({
      role: inp.role,
      start: inp.start,
      speed: inp.speed,
      sourceResolution: `${inp.probe.width}x${inp.probe.height}`,
      sourceDuration: inp.probe.duration,
      hasAudio: inp.probe.hasAudio,
    })),
  };

  const leakedTimeline = findLeakedLocalPaths(timeline);
  const leakedParams = findLeakedLocalPaths(renderParams);
  if (leakedTimeline.length > 0 || leakedParams.length > 0) {
    throw new Error(`检测到可分享产物中存在本机路径泄露: ${(leakedTimeline[0] || leakedParams[0])}`);
  }

  writeFileSync(join(outDir, 'timeline.json'), JSON.stringify(timeline, null, 2) + '\n', 'utf8');
  writeFileSync(join(outDir, 'render-params.json'), JSON.stringify(renderParams, null, 2) + '\n', 'utf8');
  writeFileSync(join(outDir, 'rerender.mjs'), buildRerenderScript(), 'utf8');

  // 4. 私有源位置仅保存在本机 local-sources.json，绝不写入 motion.json
  const localSources = {
    localOnly: true,
    warning: '本文件仅用于本机重渲染，包含本机源文件路径，分享或提交 Git 时请勿包含本文件。',
    skillCli: skillCliPath || null,
    inputs: inputs.map((inp) => ({
      role: inp.role,
      path: inp.path,
      start: inp.start,
      speed: inp.speed,
    })),
  };
  writeFileSync(join(outDir, 'local-sources.json'), JSON.stringify(localSources, null, 2) + '\n', 'utf8');

  // 5. 生成严格合规的共享交换文件 motion.json（可直接交给 motion-collect）
  const motionAssets = [
    { role: 'poster', path: 'poster.jpg' },
    { role: 'timeline', path: 'timeline.json' },
    { role: 'render-params', path: 'render-params.json' },
    { role: 'render-script', path: 'rerender.mjs' },
    ...keyframeAssets,
  ];

  const cleanUpstreamExtras = { ...plan.upstreamExtras };
  if (
    plan.engine === 'diagonal-dual-compare' &&
    plan.focus?.mode === 'window' &&
    typeof cleanUpstreamExtras.technique === 'string'
  ) {
    cleanUpstreamExtras.technique = cleanUpstreamExtras.technique.replace(
      /并用同位方框圈出差异/g,
      '并整窗高亮定格对照差异',
    );
  }

  const motionRecord = buildMotionRecord({
    id: plan.id,
    caseId: plan.caseId,
    title: plan.title,
    intent: plan.intent,
    video: 'output.mp4',
    start: 0,
    end: roundSec(probe.duration),
    prompt: promptRecordObj,
    variables: plan.variables,
    beats: plan.beats,
    assets: motionAssets,
    rights: plan.rights,
    parentId: plan.parentId,
    extras: {
      ...cleanUpstreamExtras,
      promptEvidence: plan.promptEvidence,
      aspectRatio: plan.aspect.label,
      resolution: { width: probe.width, height: probe.height, fps: probe.fps },
      renderHint: {
        engine: plan.engine,
        audioPreserved: audioSpec.enabled,
        ...(plan.focus ? { focusMode: plan.focus.mode, focusBoxes: plan.focus.boxes } : {}),
      },
    },
  });

  const motionCheck = validateMotionRecord(motionRecord);
  if (!motionCheck.valid) {
    throw new Error(`motion.json 最终校验失败: ${motionCheck.errors.join('; ')}`);
  }
  writeFileSync(join(outDir, 'motion.json'), JSON.stringify(motionRecord, null, 2) + '\n', 'utf8');

  // 6. 写入结构化验收报告 report.json
  const allNonBlack = frameStats.every((f) => !f.isBlack);
  const report = {
    ok: decode.ok && allNonBlack && motionCheck.valid,
    id: plan.id,
    caseId: plan.caseId,
    parentId: plan.parentId,
    engine: plan.engine,
    hostProject: hostProject || detectHostProject(process.cwd()),
    video: {
      file: 'output.mp4',
      width: probe.width,
      height: probe.height,
      codec: probe.codec,
      pixFmt: probe.pixFmt,
      fps: probe.fps,
      frameCount: probe.frameCount,
      duration: probe.duration,
      audioStreams: probe.audioStreams,
      sizeBytes: probe.sizeBytes,
      faststart: probe.faststart,
      fullDecodePassed: decode.ok,
    },
    keyframes: frameStats,
    allNonBlack,
    privacyCheckPassed: findLeakedLocalPaths(motionRecord).length === 0 && leakedParams.length === 0,
    motionSchemaValid: motionCheck.valid,
    unresolvedPromptVariables: plan.promptUnresolvedVars,
    generatedAt: new Date().toISOString(),
  };
  writeFileSync(join(outDir, 'report.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');

  return {
    outDir,
    outputMp4,
    motionPath: join(outDir, 'motion.json'),
    motionRecord,
    timeline,
    renderParams,
    report,
  };
}
