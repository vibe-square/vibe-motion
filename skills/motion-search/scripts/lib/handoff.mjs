import { existsSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUILTIN_CASE_META } from './catalog.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const ENGINE_REQUIRED_ROLES = {
  'diagonal-dual-compare': ['clipA', 'clipB'],
  'split-seam-motion': ['clipA', 'clipB'],
  'corner-pip-walkthrough': ['speaker', 'screen'],
  'prompt-bar-live-verify': ['main'],
  'beat-sequence': ['main'],
};

function shellQuote(arg) {
  const s = String(arg);
  if (/^[a-zA-Z0-9._/:=@+-]+$/.test(s)) return s;
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

/**
 * 定位同系列 impl-motion CLI 路径（只读探测，不修改任何配置）。
 */
export function resolveImplMotionCli(libraryRoot = null) {
  const candidates = [];
  if (libraryRoot) {
    candidates.push(join(resolve(libraryRoot), 'skills', 'impl-motion', 'scripts', 'impl_motion.mjs'));
  }
  let realSelfDir = __dirname;
  try {
    realSelfDir = realpathSync(__dirname);
  } catch {
    realSelfDir = __dirname;
  }
  candidates.push(resolve(realSelfDir, '..', '..', '..', 'impl-motion', 'scripts', 'impl_motion.mjs'));

  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  return '<vibe-motion>/skills/impl-motion/scripts/impl_motion.mjs';
}

function normalizeAssetsInput(rawAssets) {
  if (!rawAssets) return [];
  if (Array.isArray(rawAssets)) {
    return rawAssets
      .filter((a) => a && a.path)
      .map((a) => ({
        role: a.role ? String(a.role).trim() : null,
        path: String(a.path).trim(),
        start: Number.isFinite(Number(a.start)) ? Number(a.start) : null,
      }));
  }
  if (typeof rawAssets === 'object') {
    return Object.entries(rawAssets)
      .filter(([, val]) => Boolean(val))
      .map(([role, val]) => {
        if (typeof val === 'string') return { role, path: val.trim(), start: null };
        return {
          role,
          path: String(val.path || '').trim(),
          start: Number.isFinite(Number(val.start)) ? Number(val.start) : null,
        };
      })
      .filter((a) => a.path);
  }
  return [];
}

function normalizeBeats(rawBeats) {
  if (!Array.isArray(rawBeats)) return [];
  return rawBeats
    .map((b, idx) => {
      if (!b) return null;
      const at = Number.isFinite(Number(b.at)) ? Number(b.at) : idx * 2;
      const action = String(b.action || b.label || '').trim();
      if (!action) return null;
      return { at: Number(at.toFixed(2)), action };
    })
    .filter(Boolean);
}

/**
 * 在用户明确选择某一方案（如 A / B / C）后，生成只读的 impl-motion 交接计划与可复制执行指令。
 * - 绝不写源工程文件；
 * - 完整保留该段范围（start/end/duration 或句段锚点）、素材角色、案例 ID、切点与变量；
 * - 缺素材或需宿主工具的方案严格标 directRenderable: false，绝不伪装为可直接渲染。
 */
export function buildSelectionHandoff({
  choice = null,
  round = 1,
  optionTitle = '',
  caseId = null,
  motionPath = null,
  engine = null,
  segment = {},
  aspect = '9:16',
  assets = [],
  beats = [],
  variables = {},
  title = null,
  intent = null,
  catalog = null,
  libraryRoot = null,
  cwd = process.cwd(),
} = {}) {
  const normalizedCaseId = typeof caseId === 'string' && caseId.trim() ? caseId.trim() : null;
  const catalogRecord =
    normalizedCaseId && catalog?.records
      ? catalog.records.find((r) => r.id.toLowerCase() === normalizedCaseId.toLowerCase()) || null
      : null;

  const builtinMeta = normalizedCaseId ? BUILTIN_CASE_META[normalizedCaseId] || null : null;
  const executionCapability =
    catalogRecord?.executionCapability ||
    builtinMeta?.executionCapability ||
    (normalizedCaseId || motionPath ? 'direct-beat-sequence' : 'direct-beat-sequence');

  const resolvedEngine =
    engine ||
    catalogRecord?.implMotionEngine ||
    builtinMeta?.implMotionEngine ||
    (executionCapability === 'host-tool-or-manual' ? null : 'beat-sequence');

  const segStart = Number.isFinite(Number(segment.start)) ? Math.max(0, Number(segment.start)) : null;
  const segEnd = Number.isFinite(Number(segment.end)) ? Math.max(0, Number(segment.end)) : null;
  const segDuration =
    Number.isFinite(Number(segment.duration)) && Number(segment.duration) > 0
      ? Number(Number(segment.duration).toFixed(2))
      : segStart !== null && segEnd !== null && segEnd > segStart
        ? Number((segEnd - segStart).toFixed(2))
        : null;

  const normalizedAssets = normalizeAssetsInput(assets).map((a) => ({
    ...a,
    start: a.start !== null ? a.start : segStart ?? 0,
  }));

  const requiredRoles = resolvedEngine ? ENGINE_REQUIRED_ROLES[resolvedEngine] || ['main'] : [];
  const providedByRole = new Map();
  const positionalAssets = [];
  for (const a of normalizedAssets) {
    if (a.role) providedByRole.set(a.role, a);
    else positionalAssets.push(a);
  }

  const missingAssets = [];
  const boundInputs = [];
  let posIdx = 0;

  if (executionCapability === 'host-tool-or-manual') {
    missingAssets.push({
      role: 'host-tool',
      reason: catalogRecord?.executionNote || '该剪法依赖宿主图形/动效工具或额外机位，不可直接由 impl-motion 单步渲染。',
    });
  } else {
    for (const role of requiredRoles) {
      let hit = providedByRole.get(role);
      if (!hit && role === 'main') hit = providedByRole.get('clipA') || providedByRole.get('video');
      if (!hit && posIdx < positionalAssets.length) {
        hit = { ...positionalAssets[posIdx++], role };
      }
      if (!hit) {
        missingAssets.push({ role, reason: `缺少必需素材角色 ${role}` });
        continue;
      }
      const absPath = resolve(cwd, hit.path);
      if (!existsSync(absPath)) {
        missingAssets.push({ role, reason: `指定的素材文件不存在：${hit.path}` });
        continue;
      }
      boundInputs.push({ role, path: hit.path, start: hit.start ?? 0 });
    }
  }

  const normalizedBeats = normalizeBeats(beats.length > 0 ? beats : catalogRecord?.beats || []);
  const cleanVars = {};
  for (const [k, v] of Object.entries(variables || {})) {
    if (k && v !== undefined && v !== null && String(v).trim() !== '') {
      cleanVars[String(k).trim()] = String(v).trim();
    }
  }

  const directRenderable = executionCapability !== 'host-tool-or-manual' && missingAssets.length === 0;
  const implCliPath = resolveImplMotionCli(libraryRoot);

  // 构建与 impl_motion.mjs 完全兼容的命令行参数与 --spec JSON
  const sharedArgs = [];
  if (motionPath) {
    sharedArgs.push('--motion', motionPath);
  } else if (normalizedCaseId) {
    sharedArgs.push('--case', normalizedCaseId);
  } else if (resolvedEngine) {
    sharedArgs.push('--engine', resolvedEngine);
  }

  if (resolvedEngine && !motionPath && (!normalizedCaseId || resolvedEngine !== catalogRecord?.implMotionEngine)) {
    sharedArgs.push('--engine', resolvedEngine);
  }

  const inputsForArgs = boundInputs.length > 0 ? boundInputs : normalizedAssets;
  for (const inp of inputsForArgs) {
    if (inp.role === 'clipA') sharedArgs.push('--clip-a', inp.path);
    else if (inp.role === 'clipB') sharedArgs.push('--clip-b', inp.path);
    else if (inp.role === 'speaker') sharedArgs.push('--speaker', inp.path);
    else if (inp.role === 'screen') sharedArgs.push('--screen', inp.path);
    else if (inp.role === 'main') sharedArgs.push('--main', inp.path);
    else sharedArgs.push('--input', inp.role ? `${inp.role}=${inp.path}` : inp.path);

    if (inp.start && inp.start > 0) {
      if (inp.role === 'clipA') sharedArgs.push('--start-a', String(inp.start));
      else if (inp.role === 'clipB') sharedArgs.push('--start-b', String(inp.start));
      else if (inp.role) sharedArgs.push('--start', `${inp.role}=${inp.start}`);
    }
  }

  if (aspect) sharedArgs.push('--aspect', String(aspect));
  if (segDuration) sharedArgs.push('--duration', String(segDuration));
  if (title || optionTitle) sharedArgs.push('--title', title || optionTitle);
  if (intent) sharedArgs.push('--intent', intent);

  for (const [k, v] of Object.entries(cleanVars)) {
    sharedArgs.push('--var', `${k}=${v}`);
  }
  for (const b of normalizedBeats) {
    sharedArgs.push('--beat', `${b.at}=${b.action}`);
  }

  const implMotionSpec = {
    ...(motionPath ? { motion: motionPath } : {}),
    ...(normalizedCaseId && !motionPath ? { case: normalizedCaseId } : {}),
    ...(resolvedEngine ? { engine: resolvedEngine } : {}),
    ...(title || optionTitle ? { title: title || optionTitle } : {}),
    ...(intent ? { intent } : {}),
    aspect: String(aspect || '9:16'),
    ...(segDuration ? { duration: segDuration } : {}),
    inputs: inputsForArgs.map((inp) => ({
      role: inp.role || 'main',
      path: inp.path,
      start: inp.start ?? 0,
    })),
    variables: cleanVars,
    beats: normalizedBeats,
  };

  const planArgs = ['plan', ...sharedArgs];
  const renderArgs = ['render', ...sharedArgs];

  const formatCmd = (args) => `node ${shellQuote(implCliPath)} ${args.map(shellQuote).join(' ')}`;

  return {
    ok: true,
    readOnly: true,
    selection: {
      round,
      choice: choice ? String(choice).toUpperCase() : null,
      optionTitle: optionTitle || catalogRecord?.shortTitle || normalizedCaseId || '原创建议方案',
      sourceKind: catalogRecord
        ? catalogRecord.origin
        : normalizedCaseId
          ? 'case-id'
          : motionPath
            ? 'local-motion'
            : 'original-suggestion',
      caseId: normalizedCaseId,
      motionPath: motionPath || null,
      segment: {
        start: segStart,
        end: segEnd,
        duration: segDuration,
        anchor: segment.anchor || null,
        beforeContext: segment.beforeContext || null,
        afterContext: segment.afterContext || null,
      },
      aspect: String(aspect || '9:16'),
      beats: normalizedBeats,
      variables: cleanVars,
      assets: inputsForArgs,
    },
    execution: {
      directRenderable,
      executionCapability,
      implMotionEngine: resolvedEngine,
      requiredRoles,
      missingAssets,
      note: directRenderable
        ? '素材与引擎条件已满足，可将下方 plan / render 指令直接交给 impl-motion 仅处理该选定段。'
        : executionCapability === 'host-tool-or-manual'
          ? '该方案需要宿主图形/剪辑工具或额外机位，不能直接用 impl-motion 单步渲染；请按切点与变量在宿主工程中实现。'
          : '当前缺少必需视频素材，补齐缺失素材前不可直接运行 impl-motion render。',
    },
    handoff: {
      targetSkill: 'impl-motion',
      implMotionCli: implCliPath,
      planArgs,
      renderArgs,
      planCommand: directRenderable ? formatCmd(planArgs) : null,
      renderCommand: directRenderable ? formatCmd(renderArgs) : null,
      templatePlanCommand: formatCmd(planArgs),
      implMotionSpec,
    },
  };
}
