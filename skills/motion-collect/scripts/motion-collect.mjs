#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import {
  DEFAULT_PREVIEW_URL,
  cleanupVerifiedSourcePackage,
  discoverProjectPackages,
  runDeliveryPipeline,
  verifyLivePreview,
} from './lib/delivery.mjs';
import {
  buildReadmeIndexRow,
  generateCaseDraftMarkdown,
  loadLibraryCases,
  locateLibrary,
  matchLibraryCases,
} from './lib/library.mjs';
import {
  computePackageContentSnapshot,
  ingestPackageToLocalStore,
  resolveLocalStoreDir,
} from './lib/local-store.mjs';
import {
  checkMediaTools,
  computeFileSha256,
  detectSceneChanges,
  extractRepresentativeClip,
  extractVerificationFrames,
  probeVideo,
  validateTimeRange,
  verifyFullDecode,
} from './lib/media.mjs';
import {
  CORE_MOTION_KEYS,
  SCHEMA_VERSION,
  extractSafeExtraFields,
  extractVariableNames,
  readMotionJsonFile,
  sanitizeDataOnly,
  scanForPrivacyLeaks,
  slugifyId,
  validateMotionRecord,
  validateSafeRelativePath,
} from './lib/motion-schema.mjs';
import { loadMockOrca, runOrcaHandoff } from './lib/orca.mjs';

function parseArgs(argv) {
  const positionals = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith('--')) {
      positionals.push(token);
      continue;
    }
    const eqIdx = token.indexOf('=');
    if (eqIdx > 2) {
      const key = token.slice(2, eqIdx);
      flags[key] = token.slice(eqIdx + 1);
      continue;
    }
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) {
      flags[key] = true;
    } else {
      flags[key] = next;
      i++;
    }
  }
  return { command: positionals[0] ?? 'help', positionals: positionals.slice(1), flags };
}

function printOutput(data, asJson) {
  if (asJson) {
    process.stdout.write(JSON.stringify(data, null, 2) + '\n');
    return;
  }
  if (data.ok === false && data.error) {
    process.stderr.write(`错误：${data.error}\n`);
    if (Array.isArray(data.errors) && data.errors.length > 0) {
      for (const e of data.errors) {
        process.stderr.write(`  - [${e.code ?? 'error'}] ${e.message ?? String(e)}\n`);
      }
    }
    return;
  }
  process.stdout.write(JSON.stringify(data, null, 2) + '\n');
}

function parseJsonFlag(value, label) {
  if (value === undefined || value === null || value === true) return undefined;
  try {
    return sanitizeDataOnly(JSON.parse(String(value)));
  } catch (err) {
    throw new Error(`--${label} 不是合法 JSON：${err instanceof Error ? err.message : String(err)}`);
  }
}

function parseBeatsInput(raw) {
  if (!raw) return null;
  if (Array.isArray(raw)) {
    return raw.map((item) => ({
      at: Number(item.at),
      action: String(item.action ?? '').trim(),
    }));
  }
  const str = String(raw).trim();
  if (str.startsWith('[')) {
    const parsed = parseJsonFlag(str, 'beats');
    if (!Array.isArray(parsed)) throw new Error('--beats JSON 必须是数组');
    return parsed.map((item) => ({
      at: Number(item.at),
      action: String(item.action ?? '').trim(),
    }));
  }
  // 支持简写逗号时间点：如 "0,1.2,3.5"
  return str
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n >= 0)
    .map((at, idx) => ({ at, action: `关键切点 ${idx + 1}` }));
}

function readCollectIndex(outRoot) {
  const indexPath = join(resolve(outRoot), '.collect-index.json');
  if (!existsSync(indexPath)) {
    return { indexPath, data: { version: 1, entries: [] } };
  }
  try {
    const parsed = JSON.parse(readFileSync(indexPath, 'utf8'));
    if (Array.isArray(parsed?.entries)) {
      return { indexPath, data: parsed };
    }
  } catch {
    // 重建损坏索引
  }
  return { indexPath, data: { version: 1, entries: [] } };
}

function saveCollectIndex(indexPath, data) {
  mkdirSync(dirname(indexPath), { recursive: true });
  writeFileSync(indexPath, JSON.stringify(data, null, 2) + '\n', 'utf8');
}

function makeFingerprint({ sourceSha256, sourceStart, sourceEnd, caseId, parentId, stripAudio }) {
  const raw = [
    sourceSha256,
    Number(sourceStart).toFixed(3),
    Number(sourceEnd).toFixed(3),
    caseId ?? '',
    parentId ?? '',
    stripAudio ? 'noaudio' : 'audio',
  ].join('|');
  return createHash('sha256').update(raw).digest('hex');
}

function rebaseUpstreamBeats(upstreamBeats, upstreamStart, newStart, newEnd) {
  if (!Array.isArray(upstreamBeats) || upstreamBeats.length === 0) return null;
  const offset = newStart - (Number(upstreamStart) || 0);
  const clipLen = newEnd - newStart;
  const shifted = [];
  for (const b of upstreamBeats) {
    const at = Number((Number(b.at) - offset).toFixed(3));
    if (Number.isFinite(at) && at >= -0.05 && at <= clipLen + 0.05 && typeof b.action === 'string' && b.action.trim()) {
      shifted.push({
        at: Number(Math.max(0, Math.min(clipLen, at)).toFixed(2)),
        action: b.action.trim(),
      });
    }
  }
  return shifted.length > 0 ? shifted.sort((a, b) => a.at - b.at) : null;
}

async function cmdLocateLibrary(flags) {
  const mockOrca = flags['mock-orca'] ? loadMockOrca(flags['mock-orca']) : null;
  const loc = await locateLibrary({
    explicitPath: typeof flags.library === 'string' ? flags.library : null,
    cwd: process.cwd(),
    mockOrca,
    noOrca: Boolean(flags['no-orca']),
  });

  if (!loc.found) {
    return {
      ok: false,
      found: false,
      source: loc.source,
      error: loc.error || '未能在本机定位到 vibe-motion 灵感库，可通过 --library 或 VIBE_MOTION_LIB 指定路径。',
      searched: loc.searched,
    };
  }

  const loaded = await loadLibraryCases(loc.libraryPath, {
    localStoreDir: typeof flags['local-store'] === 'string' ? flags['local-store'] : null,
  });
  const match = matchLibraryCases(loaded.cases, {
    caseId: typeof flags['case-id'] === 'string' ? flags['case-id'] : null,
    query: typeof flags.query === 'string' ? flags.query : '',
  });

  const summarize = (c) => ({
    id: c.id,
    shortTitle: c.shortTitle,
    problem: c.problem,
    expectedEffect: c.expectedEffect,
    technique: c.technique,
    status: c.status,
    variables: (c.variables ?? []).map((v) => v.name),
  });

  return {
    ok: true,
    found: true,
    libraryPath: loc.libraryPath,
    source: loc.source,
    parserSource: loaded.parserSource,
    totalCases: loaded.cases.length,
    exactMatch: match.exact ? summarize(match.exact) : null,
    candidates: match.candidates.map(summarize),
  };
}

async function cmdInspect(flags) {
  const tools = await checkMediaTools();
  if (!tools.ffmpeg || !tools.ffprobe) {
    return { ok: false, error: `缺少必需媒体工具：${tools.errors.join('；')}` };
  }
  const videoPath = typeof flags.video === 'string' ? flags.video : null;
  if (!videoPath) {
    return { ok: false, error: 'inspect 需要指定 --video <视频路径>' };
  }

  const probe = await probeVideo(videoPath);
  const decode = await verifyFullDecode(videoPath);
  if (!decode.ok) {
    return { ok: false, error: `视频解码校验失败：${decode.error}`, probe };
  }

  const range = validateTimeRange(flags.start, flags.end, probe.duration);
  if (!range.ok) {
    return { ok: false, error: range.error, probe };
  }

  const beats = parseBeatsInput(flags.beats) ?? [];
  const outDir = resolve(typeof flags.out === 'string' ? flags.out : join(process.cwd(), '.motion-collect-inspect'));
  const framesResult = await extractVerificationFrames({
    videoPath,
    packageDir: outDir,
    start: range.start,
    end: range.end,
    beats,
  });

  const sceneCuts = flags['detect-scenes']
    ? await detectSceneChanges(videoPath, range.start, range.end)
    : [];

  return {
    ok: true,
    probe,
    decode,
    range,
    outDir,
    posterPath: framesResult.posterRelativePath ? join(outDir, framesResult.posterRelativePath) : null,
    contactSheetPath: framesResult.contactSheetRelativePath
      ? join(outDir, framesResult.contactSheetRelativePath)
      : null,
    frames: framesResult.frames,
    sceneCutCandidates: sceneCuts,
  };
}

async function cmdCollect(flags) {
  // 现有包优先：传入 --package 或 --existing-package 时直接跳过重剪、重建提示词与抽帧，进入正式流转
  if (typeof flags.package === 'string' || typeof flags['existing-package'] === 'string') {
    const pkgPath = typeof flags.package === 'string' ? flags.package : flags['existing-package'];
    return await cmdDeliver({ ...flags, package: pkgPath });
  }

  const tools = await checkMediaTools();
  if (!tools.ffmpeg || !tools.ffprobe) {
    return { ok: false, error: `缺少必需媒体工具：${tools.errors.join('；')}` };
  }

  // 1. 读取可选上游 motion.json（如 impl-motion 产物）与 --meta-file
  let upstream = null;
  let upstreamDir = null;
  if (typeof flags['from-motion'] === 'string') {
    const upPath = resolve(flags['from-motion']);
    upstream = readMotionJsonFile(upPath);
    upstreamDir = dirname(upPath);
  }

  let meta = {};
  if (typeof flags['meta-file'] === 'string') {
    meta = readMotionJsonFile(flags['meta-file']);
  }

  // 2. 解析视频路径（上游 motion.json 中的 video 必须严格相对且不越权）
  let sourceVideoPath = null;
  let videoCameFromUpstream = false;
  if (typeof flags.video === 'string') {
    sourceVideoPath = resolve(flags.video);
  } else if (typeof meta.video === 'string' && meta.video.trim()) {
    sourceVideoPath = resolve(dirname(resolve(flags['meta-file'])), meta.video);
  } else if (upstream && typeof upstream.video === 'string') {
    const relCheck = validateSafeRelativePath(upstream.video, upstreamDir);
    if (!relCheck.ok) {
      return { ok: false, error: `上游 motion.json 中的 video 路径不安全：${relCheck.reason}` };
    }
    sourceVideoPath = relCheck.resolvedPath;
    videoCameFromUpstream = true;
  }

  if (!sourceVideoPath || !existsSync(sourceVideoPath)) {
    return {
      ok: false,
      error: `找不到待收录视频文件：${sourceVideoPath ?? '(未提供 --video 或 --from-motion)'}`,
    };
  }

  // 3. 探测原视频并校验时间选区
  const sourceProbe = await probeVideo(sourceVideoPath);
  const sourceDecode = await verifyFullDecode(sourceVideoPath);
  if (!sourceDecode.ok) {
    return { ok: false, error: `原视频解码失败：${sourceDecode.error}`, probe: sourceProbe };
  }

  const rawStart =
    flags.start !== undefined
      ? flags.start
      : meta.start !== undefined
        ? meta.start
        : videoCameFromUpstream && upstream?.start !== undefined
          ? upstream.start
          : 0;
  const rawEnd =
    flags.end !== undefined
      ? flags.end
      : meta.end !== undefined
        ? meta.end
        : videoCameFromUpstream && upstream?.end !== undefined
          ? upstream.end
          : sourceProbe.duration;

  const range = validateTimeRange(rawStart, rawEnd, sourceProbe.duration);
  if (!range.ok) {
    return { ok: false, error: range.error, probe: sourceProbe };
  }

  // 4. 合并字段（CLI > meta-file > upstream > 默认值），严格保护提示词真实性
  const parseCaseId = (val) => {
    if (val === undefined) return undefined;
    if (val === null || val === 'null' || val === '') return null;
    return String(val).trim();
  };

  let caseId = parseCaseId(flags['case-id']);
  if (caseId === undefined) caseId = parseCaseId(meta.caseId);
  if (caseId === undefined && upstream) caseId = parseCaseId(upstream.caseId);
  if (caseId === undefined) caseId = null;

  // 若本地可定位灵感库且指定了 caseId，核对是否存在（不依赖必须在线或必须存在库）
  const mockOrca = flags['mock-orca'] ? loadMockOrca(flags['mock-orca']) : null;
  const libLoc = await locateLibrary({
    explicitPath: typeof flags.library === 'string' ? flags.library : null,
    cwd: process.cwd(),
    mockOrca,
    noOrca: Boolean(flags['no-orca']),
  });
  let matchedCase = null;
  let libraryWarning = null;
  if (libLoc.found && caseId) {
    const loaded = await loadLibraryCases(libLoc.libraryPath);
    const matched = matchLibraryCases(loaded.cases, { caseId });
    if (matched.exact) {
      matchedCase = matched.exact;
    } else {
      libraryWarning = `指定 caseId "${caseId}" 在当前本地灵感库中未找到，将保留该标识供审阅核对。`;
    }
  }

  const title =
    (typeof flags.title === 'string' ? flags.title.trim() : '') ||
    (typeof meta.title === 'string' ? meta.title.trim() : '') ||
    (typeof upstream?.title === 'string' ? upstream.title.trim() : '') ||
    matchedCase?.shortTitle ||
    '未命名剪辑片段';

  const intent =
    (typeof flags.intent === 'string' ? flags.intent.trim() : '') ||
    (typeof meta.intent === 'string' ? meta.intent.trim() : '') ||
    (typeof upstream?.intent === 'string' ? upstream.intent.trim() : '') ||
    matchedCase?.expectedEffect ||
    '复用该片段的剪辑节奏与画面表达';

  // 提示词与来源（绝不把推导或模板展开文本当成原工程历史提示词）
  const hasExplicitFlagOriginal = typeof flags['prompt-original'] === 'string' && flags['prompt-original'].trim().length > 0;
  const hasExplicitMetaOriginal = typeof meta.prompt?.original === 'string' && meta.prompt.original.trim().length > 0;

  const promptOriginal =
    typeof flags['prompt-original'] === 'string'
      ? flags['prompt-original'].trim() || null
      : meta.prompt?.original !== undefined
        ? meta.prompt.original
        : upstream?.prompt?.original !== undefined
          ? upstream.prompt.original
          : null;

  let promptOrigin =
    (typeof flags['prompt-origin'] === 'string' ? flags['prompt-origin'].trim() : '') ||
    (typeof meta.prompt?.origin === 'string' ? meta.prompt.origin.trim() : '') ||
    (!hasExplicitFlagOriginal && !hasExplicitMetaOriginal && typeof upstream?.prompt?.origin === 'string'
      ? upstream.prompt.origin.trim()
      : '');

  if (!promptOrigin) {
    if (promptOriginal === null) {
      promptOrigin = 'derived';
    } else if (hasExplicitFlagOriginal) {
      promptOrigin = 'original';
    } else {
      promptOrigin = 'recorded';
    }
  }
  if (promptOriginal === null && (promptOrigin === 'recorded' || promptOrigin === 'original')) {
    return {
      ok: false,
      error: `prompt.original 缺失（为 null）时，prompt.origin 不能设为 "${promptOrigin}"，请改为 "derived" 或提供真实原提示词。`,
    };
  }

  const promptRendered =
    (typeof flags['prompt-rendered'] === 'string' ? flags['prompt-rendered'].trim() : '') ||
    (typeof meta.prompt?.rendered === 'string' ? meta.prompt.rendered.trim() : '') ||
    (typeof upstream?.prompt?.rendered === 'string' ? upstream.prompt.rendered.trim() : '') ||
    undefined;

  const promptCurrentRunSource =
    hasExplicitFlagOriginal
      ? 'explicit-user-prompt'
      : (typeof meta.prompt?.currentRunSource === 'string' ? meta.prompt.currentRunSource.trim() : '') ||
        (typeof upstream?.prompt?.currentRunSource === 'string' ? upstream.prompt.currentRunSource.trim() : '') ||
        undefined;

  const promptUpstream =
    hasExplicitFlagOriginal && upstream
      ? {
          parentId: typeof upstream.id === 'string' ? upstream.id : null,
          origin: typeof upstream.prompt?.origin === 'string' ? upstream.prompt.origin : 'derived',
          hasOriginal: upstream.prompt?.original !== null && upstream.prompt?.original !== undefined,
        }
      : meta.prompt?.upstream && typeof meta.prompt.upstream === 'object' && !Array.isArray(meta.prompt.upstream)
        ? meta.prompt.upstream
        : upstream?.prompt?.upstream && typeof upstream.prompt.upstream === 'object' && !Array.isArray(upstream.prompt.upstream)
          ? upstream.prompt.upstream
          : undefined;

  let promptTemplate =
    (typeof flags['prompt-template'] === 'string' ? flags['prompt-template'].trim() : '') ||
    (typeof meta.prompt?.template === 'string' ? meta.prompt.template.trim() : '') ||
    (typeof upstream?.prompt?.template === 'string' ? upstream.prompt.template.trim() : '') ||
    matchedCase?.promptTemplate ||
    '';

  if (!promptTemplate) {
    if (promptOriginal) {
      promptTemplate = promptOriginal;
    } else {
      promptTemplate = `请使用 {{主体素材}}，按 ${range.duration.toFixed(1)} 秒节奏完成“${title}”，达到“${intent}”的效果。`;
    }
  }

  const cliVars = parseJsonFlag(flags.variables, 'variables');
  const variables = {
    ...(upstream?.variables && typeof upstream.variables === 'object' ? upstream.variables : {}),
    ...(meta.variables && typeof meta.variables === 'object' ? meta.variables : {}),
    ...(cliVars && typeof cliVars === 'object' ? cliVars : {}),
  };

  // 若模板包含 {{变量}} 且未提供值，自动从匹配案例示例补全占位或报错（对显式自定义模板要求完整）
  const templateVars = extractVariableNames(promptTemplate);
  if (templateVars.length > 0) {
    for (const varName of templateVars) {
      if (!variables[varName] || !String(variables[varName]).trim()) {
        const matchedVar = matchedCase?.variables?.find((v) => v.name === varName);
        if (matchedVar?.example) {
          variables[varName] = matchedVar.example;
        } else if (varName === '主体素材' && !flags['prompt-template'] && !meta.prompt?.template && !upstream?.prompt?.template) {
          variables[varName] = title;
        }
      }
    }
  }

  // beats：优先 CLI / meta-file，其次重定位后的上游 beats，最后根据实测区间生成起点节拍
  let beats =
    parseBeatsInput(flags.beats) ??
    parseBeatsInput(meta.beats) ??
    (upstream ? rebaseUpstreamBeats(upstream.beats, upstream.start, range.start, range.end) : null);

  if (!beats || beats.length === 0) {
    beats = [{ at: 0, action: `${title} 片段起播` }];
  }
  beats = beats
    .map((b) => ({ at: Number(Number(b.at).toFixed(2)), action: String(b.action).trim() }))
    .sort((a, b) => a.at - b.at);

  const rights =
    (typeof flags.rights === 'string' ? flags.rights.trim() : '') ||
    (typeof meta.rights === 'string' ? meta.rights.trim() : '') ||
    (typeof upstream?.rights === 'string' ? upstream.rights.trim() : '') ||
    'local-only';

  const stripAudio = Boolean(flags['no-audio']);
  const deriveRequested = Boolean(flags.derive) || Boolean(meta.derive);

  // 5. 计算源指纹、判断衍生 parentId 与幂等去重
  const outRoot = resolve(typeof flags.out === 'string' ? flags.out : join(process.cwd(), '.motion-collect'));
  const sourceSha256 = await computeFileSha256(sourceVideoPath);
  const { indexPath, data: indexData } = readCollectIndex(outRoot);

  // 判断上游 motion.json 是否就是当前 outRoot 里已收录的同一条记录
  const upstreamIsSameCollected =
    Boolean(upstream?.id) &&
    indexData.entries.some(
      (e) =>
        e.id === upstream.id &&
        (e.clipSha256 === sourceSha256 || (e.sourceSha256 === sourceSha256 && Math.abs(e.sourceStart - range.start) < 0.05 && Math.abs(e.sourceEnd - range.end) < 0.05)),
    );

  let parentId =
    flags['parent-id'] === 'null'
      ? null
      : typeof flags['parent-id'] === 'string'
        ? flags['parent-id'].trim()
        : meta.parentId !== undefined
          ? meta.parentId
          : null;

  if (parentId === null && upstream?.id) {
    if (deriveRequested || !upstreamIsSameCollected) {
      parentId = upstream.id;
    } else if (upstream.parentId) {
      parentId = upstream.parentId;
    }
  }

  const fingerprint = makeFingerprint({
    sourceSha256,
    sourceStart: range.start,
    sourceEnd: range.end,
    caseId,
    parentId,
    stripAudio,
  });

  const explicitId =
    (typeof flags.id === 'string' ? flags.id.trim() : '') ||
    (typeof meta.id === 'string' ? meta.id.trim() : '') ||
    '';

  let existingEntry = null;
  if (!deriveRequested) {
    if (upstreamIsSameCollected && !explicitId) {
      existingEntry = indexData.entries.find((e) => e.id === upstream.id) ?? null;
    }
    if (!existingEntry) {
      existingEntry = indexData.entries.find((e) => e.fingerprint === fingerprint) ?? null;
    }
  }
  if (!existingEntry && explicitId) {
    const byId = indexData.entries.find((e) => e.id === explicitId);
    if (byId) {
      if (byId.fingerprint === fingerprint || (byId.sourceSha256 === sourceSha256 && Math.abs(byId.sourceStart - range.start) < 0.05 && Math.abs(byId.sourceEnd - range.end) < 0.05)) {
        existingEntry = byId;
      } else {
        return {
          ok: false,
          error: `记录 id "${explicitId}" 已存在于 ${outRoot} 且对应不同的源视频/选区；为防覆盖，请使用 --derive 生成新衍生 id 或更换 --id。`,
        };
      }
    }
  }

  const deduplicated = Boolean(existingEntry);
  let recordId;
  if (existingEntry) {
    recordId = existingEntry.id;
  } else if (explicitId) {
    recordId = explicitId;
  } else {
    const baseSlug = slugifyId(caseId || title || upstream?.id || 'clip', 'clip');
    recordId = `${baseSlug}-${fingerprint.slice(0, 6)}`;
    if (parentId && recordId === parentId) {
      recordId = `${baseSlug}-d-${fingerprint.slice(0, 6)}`;
    }
    let suffix = 2;
    while (existsSync(join(outRoot, recordId, 'motion.json'))) {
      recordId = `${baseSlug}-${fingerprint.slice(0, 6)}-v${suffix++}`;
    }
  }

  if (parentId && recordId === parentId) {
    return {
      ok: false,
      error: `衍生记录 id ("${recordId}") 不能与 parentId ("${parentId}") 相同，请更换 --id 或省略 --id 自动生成。`,
    };
  }

  const packageDir = join(outRoot, recordId);
  mkdirSync(packageDir, { recursive: true });

  // 6. 生成或复用代表片段 clip.mp4 + 关键帧与封面
  const clipFileName = 'clip.mp4';
  const clipAbsPath = join(packageDir, clipFileName);
  let clipResult;
  if (deduplicated && existsSync(clipAbsPath) && !flags['force-recut']) {
    const existingProbe = await probeVideo(clipAbsPath);
    const existingDecode = await verifyFullDecode(clipAbsPath);
    clipResult = { probe: existingProbe, decode: existingDecode, mode: 'reused' };
  } else {
    clipResult = await extractRepresentativeClip({
      inputPath: sourceVideoPath,
      outputPath: clipAbsPath,
      start: range.start,
      end: range.end,
      probe: sourceProbe,
      stripAudio,
    });
  }

  const clipDuration = Number(clipResult.probe.duration.toFixed(3));
  const adjustedBeats = beats
    .filter((b) => b.at <= clipDuration + 0.15)
    .map((b) => ({
      at: Number(Math.min(clipDuration, Math.max(0, b.at)).toFixed(3)),
      action: b.action,
    }));

  const framesResult = await extractVerificationFrames({
    videoPath: clipAbsPath,
    packageDir,
    start: 0,
    end: clipResult.probe.duration,
    beats: adjustedBeats,
  });

  // 7. 保留上游安全额外字段（自动剥离本机路径并转存到 .local/local-provenance.json）
  const { preserved: upstreamExtras, stripped: strippedUpstreamExtras } = extractSafeExtraFields(upstream);
  const { preserved: metaExtras, stripped: strippedMetaExtras } = extractSafeExtraFields(meta);

  const technique =
    (typeof flags.technique === 'string' ? flags.technique.trim() : '') ||
    (typeof meta.technique === 'string' ? meta.technique.trim() : '') ||
    (typeof upstreamExtras.technique === 'string' ? upstreamExtras.technique : '') ||
    matchedCase?.technique ||
    undefined;

  const beforeText =
    (typeof flags.before === 'string' ? flags.before.trim() : '') ||
    (typeof meta.before === 'string' ? meta.before.trim() : '') ||
    (typeof upstreamExtras.before === 'string' ? upstreamExtras.before : '') ||
    undefined;

  const afterText =
    (typeof flags.after === 'string' ? flags.after.trim() : '') ||
    (typeof meta.after === 'string' ? meta.after.trim() : '') ||
    (typeof upstreamExtras.after === 'string' ? upstreamExtras.after : '') ||
    undefined;

  const reviewText =
    (typeof flags.review === 'string' ? flags.review.trim() : '') ||
    (typeof meta.review === 'string' ? meta.review.trim() : '') ||
    (typeof upstreamExtras.review === 'string' ? upstreamExtras.review : '') ||
    matchedCase?.review ||
    undefined;

  const upstreamPromptUnchanged =
    Boolean(upstream) &&
    upstream?.prompt?.origin === promptOrigin &&
    (upstream?.prompt?.original ?? null) === promptOriginal;

  const inheritedPromptEvidence =
    upstreamPromptUnchanged && typeof upstreamExtras.promptEvidence === 'string' && upstreamExtras.promptEvidence.trim()
      ? upstreamExtras.promptEvidence.trim()
      : '';

  let defaultPromptEvidence;
  if (promptOrigin === 'derived') {
    defaultPromptEvidence = promptRendered
      ? `原工程无历史提示词记录（prompt.original 为 null），沿用推导模板按变量展开（详见 prompt.rendered），并实看代表片段关键帧（${framesResult.frames.length} 帧）核对切点`
      : `原工程无历史提示词记录（prompt.original 为 null），实看代表片段关键帧（${framesResult.frames.length} 帧）与切点节拍后推导参数化模板`;
  } else if (promptOrigin === 'original') {
    defaultPromptEvidence = promptUpstream
      ? `本次显式提供独立提示词（origin=original）；上游记录（${promptUpstream.parentId ?? '上游'}）为 origin=${promptUpstream.origin ?? 'derived'}（hasOriginal=${String(Boolean(promptUpstream.hasOriginal))}）；已实看代表片段关键帧（${framesResult.frames.length} 帧）核对切点`
      : `创作者本次显式提供的独立提示词（origin=original），已实看代表片段关键帧（${framesResult.frames.length} 帧）核对切点`;
  } else {
    defaultPromptEvidence = `保留自原工程真实历史提示词（origin=recorded），已实看代表片段关键帧（${framesResult.frames.length} 帧）核对对应切点`;
  }

  const promptEvidence =
    (typeof flags['prompt-evidence'] === 'string' ? flags['prompt-evidence'].trim() : '') ||
    (typeof meta.promptEvidence === 'string' ? meta.promptEvidence.trim() : '') ||
    (inheritedPromptEvidence
      ? inheritedPromptEvidence.includes('关键帧')
        ? inheritedPromptEvidence
        : `${inheritedPromptEvidence}；已抽帧核验代表片段（${framesResult.frames.length} 帧）`
      : defaultPromptEvidence);

  const sourceRef =
    (typeof flags['source-ref'] === 'string' ? flags['source-ref'].trim() : '') ||
    (typeof meta.sourceRef === 'string' ? meta.sourceRef.trim() : '') ||
    (typeof upstreamExtras.sourceRef === 'string' ? upstreamExtras.sourceRef : '') ||
    undefined;

  // 组装 assets（全部为相对 packageDir 的安全路径）
  const assets = [];
  if (framesResult.posterRelativePath) {
    assets.push({ role: 'poster', path: framesResult.posterRelativePath });
  }
  if (framesResult.contactSheetRelativePath) {
    assets.push({ role: 'contact-sheet', path: framesResult.contactSheetRelativePath });
  }
  assets.push({ role: 'case-draft', path: 'case-draft.md' });

  // 合并安全额外字段（不覆盖核心字段）
  const mergedExtras = { ...upstreamExtras, ...metaExtras };
  for (const key of CORE_MOTION_KEYS) delete mergedExtras[key];
  delete mergedExtras.derive;

  const promptObj = {
    original: promptOriginal,
    template: promptTemplate,
    origin: promptOrigin,
    ...(promptRendered ? { rendered: promptRendered } : {}),
    ...(promptCurrentRunSource ? { currentRunSource: promptCurrentRunSource } : {}),
    ...(promptUpstream ? { upstream: promptUpstream } : {}),
  };

  const motionRecord = {
    schemaVersion: SCHEMA_VERSION,
    id: recordId,
    caseId,
    title,
    intent,
    video: clipFileName,
    start: 0,
    end: clipDuration,
    prompt: promptObj,
    variables,
    beats: adjustedBeats.length > 0 ? adjustedBeats : [{ at: 0, action: `${title} 片段起播` }],
    assets,
    rights,
    parentId,
    ...mergedExtras,
    ...(technique ? { technique } : {}),
    ...(beforeText ? { before: beforeText } : {}),
    ...(afterText ? { after: afterText } : {}),
    ...(reviewText ? { review: reviewText } : {}),
    ...(sourceRef ? { sourceRef } : {}),
    promptEvidence,
    verification: {
      clipVerified: true,
      decodePassed: clipResult.decode.ok,
      framesChecked: framesResult.frames.map((f) => f.at),
      width: clipResult.probe.width,
      height: clipResult.probe.height,
      fps: clipResult.probe.fps,
      frameCount: clipResult.probe.frameCount,
      audioStreams: clipResult.probe.audioStreams,
      promptReproduced: false,
      note: '仅代表片段截取与抽帧核验通过，不代表已用新素材独立复现提示词',
    },
  };

  // 8. 写出案例草稿与 README 建议行（先校验无隐私泄露）
  const caseDraftMd = generateCaseDraftMarkdown(motionRecord, {
    technique,
    before: beforeText,
    after: afterText,
    review: reviewText,
    sourceRef,
    promptEvidence,
  });
  const readmeRow = buildReadmeIndexRow(motionRecord, { technique });

  const draftLeaks = scanForPrivacyLeaks(caseDraftMd, 'case-draft.md');
  if (draftLeaks.length > 0) {
    return {
      ok: false,
      error: '生成的 case-draft.md 检测到本机路径或敏感数据，已拦截写出以保护隐私。',
      privacyLeaks: draftLeaks,
    };
  }

  writeFileSync(join(packageDir, 'case-draft.md'), caseDraftMd, 'utf8');
  writeFileSync(join(packageDir, 'readme-row.txt'), readmeRow + '\n', 'utf8');

  // 9. 校验 motion.json 完整契约与隐私边界后再落盘
  const validation = validateMotionRecord(motionRecord, {
    baseDir: packageDir,
    videoDuration: clipResult.probe.duration,
    requireAssetsExist: true,
  });
  if (!validation.ok) {
    return {
      ok: false,
      error: '生成的 motion.json 未通过格式或隐私校验',
      errors: validation.errors,
      warnings: validation.warnings,
    };
  }

  const motionJsonPath = join(packageDir, 'motion.json');
  writeFileSync(motionJsonPath, JSON.stringify(motionRecord, null, 2) + '\n', 'utf8');

  // 10. 私有源位置仅保存在 .local/local-provenance.json（不在 motion.json 或 assets 中引用）
  const localDir = join(packageDir, '.local');
  mkdirSync(localDir, { recursive: true });
  const clipSha256 = await computeFileSha256(clipAbsPath);
  const provenancePath = join(localDir, 'local-provenance.json');
  writeFileSync(
    provenancePath,
    JSON.stringify(
      {
        localOnly: true,
        notice: '本文件仅限本机保存，包含私有源路径与指纹，切勿提交 Git 或分享给外部。',
        collectedAt: new Date().toISOString(),
        recordId,
        fingerprint,
        sourceVideoPath,
        sourceStart: range.start,
        sourceEnd: range.end,
        sourceSha256,
        clipSha256,
        upstreamMotionPath: typeof flags['from-motion'] === 'string' ? resolve(flags['from-motion']) : null,
        strippedPrivateFields: [...strippedUpstreamExtras, ...strippedMetaExtras],
      },
      null,
      2,
    ) + '\n',
    'utf8',
  );

  // 11. 更新本地去重索引
  const nowIso = new Date().toISOString();
  const nextEntry = {
    id: recordId,
    caseId,
    parentId,
    fingerprint,
    sourceSha256,
    clipSha256,
    sourceStart: range.start,
    sourceEnd: range.end,
    updatedAt: nowIso,
  };
  const existingIdx = indexData.entries.findIndex((e) => e.id === recordId);
  if (existingIdx >= 0) {
    indexData.entries[existingIdx] = nextEntry;
  } else {
    indexData.entries.push(nextEntry);
  }
  saveCollectIndex(indexPath, indexData);

  const warnings = [...validation.warnings];
  if (libraryWarning) warnings.push({ code: 'library.case_not_found', message: libraryWarning });
  if (strippedUpstreamExtras.length > 0 || strippedMetaExtras.length > 0) {
    warnings.push({
      code: 'privacy.stripped_extra_fields',
      message: '已自动过滤上游额外字段中的本机路径/敏感信息，原值仅留存在 .local/local-provenance.json',
    });
  }

  const localOnlyMode = Boolean(flags['local-only']) || Boolean(flags['no-deliver']);
  const baseResult = {
    ok: true,
    deduplicated,
    action: deduplicated ? 'reused-and-updated' : 'created',
    id: recordId,
    caseId,
    parentId,
    rights,
    collectionStatus: 'local-package-ready',
    packageDir,
    motionPath: motionJsonPath,
    videoPath: clipAbsPath,
    caseDraftPath: join(packageDir, 'case-draft.md'),
    readmeRowPath: join(packageDir, 'readme-row.txt'),
    localProvenancePath: provenancePath,
    clipMode: clipResult.mode,
    probe: clipResult.probe,
    frames: framesResult.frames.map((f) => ({ at: f.at, path: f.relativePath })),
    libraryLocated: libLoc.found,
    librarySource: libLoc.source,
    warnings,
  };

  if (localOnlyMode) {
    return baseResult;
  }

  // 默认正式流转：自动入库 -> Orca 移交通知 -> 4181 实时验收 -> 严格守卫的可恢复清理
  const delivery = await runDeliveryPipeline({
    packageDir,
    localStoreDir: typeof flags['local-store'] === 'string' ? flags['local-store'] : null,
    previewUrl: typeof flags['preview-url'] === 'string' ? flags['preview-url'] : DEFAULT_PREVIEW_URL,
    libraryPath: libLoc.libraryPath,
    targetBot: typeof flags.to === 'string' ? flags.to.replace(/^bot:/i, '') : 'Motion',
    dryRun: Boolean(flags['dry-run']),
    keepSource: Boolean(flags['keep-source']) || Boolean(flags['no-cleanup']),
    skipHandoff: Boolean(flags['no-handoff']),
    noOrca: Boolean(flags['no-orca']),
    mockOrca,
    forceUpdate: Boolean(flags['force-update']),
    taskContext: typeof flags['task-context'] === 'string' ? flags['task-context'] : null,
  });

  return {
    ...baseResult,
    ok: delivery.ok || Boolean(delivery.ingestedOk) || delivery.deliveryStatus === 'dry-run-ready',
    collectionStatus: delivery.deliveryStatus,
    deliveryStatus: delivery.deliveryStatus,
    deepLink: delivery.deepLink ?? null,
    delivery,
  };
}

async function cmdDeliver(flags) {
  const tools = await checkMediaTools();
  if (!tools.ffmpeg || !tools.ffprobe) {
    return { ok: false, error: `缺少必需媒体工具：${tools.errors.join('；')}` };
  }

  let pkgPath =
    typeof flags.package === 'string'
      ? flags.package
      : typeof flags['existing-package'] === 'string'
        ? flags['existing-package']
        : typeof flags.path === 'string'
          ? flags.path
          : null;

  if (!pkgPath && typeof flags['from-dir'] === 'string') {
    const discovered = discoverProjectPackages(flags['from-dir']);
    if (!discovered.ok) {
      return { ok: false, deliveryStatus: 'failed', error: discovered.reason };
    }
    if (discovered.packages.length === 0) {
      return {
        ok: false,
        deliveryStatus: 'failed',
        error: `在 ${resolve(flags['from-dir'])} 下未找到 .motion-collect/<id> 收录包`,
      };
    }
    if (discovered.packages.length > 1) {
      return {
        ok: false,
        deliveryStatus: 'ambiguous',
        error: `发现多个候选收录包（${discovered.packages.map((p) => p.id).join(', ')}），为防误操作已保留原状，请用 --package 显式指定目标包。`,
        candidates: discovered.packages,
      };
    }
    pkgPath = discovered.packages[0].packageDir;
  }

  if (!pkgPath) {
    return { ok: false, deliveryStatus: 'failed', error: 'deliver 需要指定 --package <收录包目录> 或 --from-dir <单一工程目录>' };
  }

  const mockOrca = flags['mock-orca'] ? loadMockOrca(flags['mock-orca']) : null;
  const noOrca = Boolean(flags['no-orca']);
  const libLoc = await locateLibrary({
    explicitPath: typeof flags.library === 'string' ? flags.library : null,
    cwd: process.cwd(),
    mockOrca,
    noOrca,
  });

  return await runDeliveryPipeline({
    packageDir: pkgPath,
    localStoreDir: typeof flags['local-store'] === 'string' ? flags['local-store'] : null,
    previewUrl: typeof flags['preview-url'] === 'string' ? flags['preview-url'] : DEFAULT_PREVIEW_URL,
    libraryPath: libLoc.libraryPath,
    targetBot: typeof flags.to === 'string' ? flags.to.replace(/^bot:/i, '') : 'Motion',
    dryRun: Boolean(flags['dry-run']),
    keepSource: Boolean(flags['keep-source']) || Boolean(flags['no-cleanup']),
    skipHandoff: Boolean(flags['no-handoff']),
    noOrca,
    mockOrca,
    forceUpdate: Boolean(flags['force-update']),
    taskContext: typeof flags['task-context'] === 'string' ? flags['task-context'] : null,
  });
}

async function cmdIngest(flags) {
  const pkg = typeof flags.package === 'string' ? flags.package : typeof flags.path === 'string' ? flags.path : null;
  if (!pkg) {
    return { ok: false, error: 'ingest 需要指定 --package <收录包目录>' };
  }
  const storeDir = resolveLocalStoreDir({
    explicitDir: typeof flags['local-store'] === 'string' ? flags['local-store'] : null,
  });
  const res = await ingestPackageToLocalStore({
    packageDir: pkg,
    localStoreDir: storeDir,
    forceUpdate: Boolean(flags['force-update']),
  });
  return {
    ...res,
    localStoreDir: storeDir,
    snapshot: undefined,
  };
}

async function cmdVerifyLive(flags) {
  const idFlag = typeof flags.id === 'string' ? flags.id.trim() : null;
  const pkgFlag = typeof flags.package === 'string' ? flags.package : null;
  let id = idFlag;
  let expectedContentSha256 = typeof flags['content-sha'] === 'string' ? flags['content-sha'].trim() : null;
  let expectedClipSha256 = typeof flags['clip-sha'] === 'string' ? flags['clip-sha'].trim() : null;
  let expectedTemplate = null;
  let expectedVariableNames = [];

  if (pkgFlag) {
    const snap = computePackageContentSnapshot(pkgFlag);
    id = id || snap.id;
    expectedContentSha256 = expectedContentSha256 || snap.contentSha256;
    expectedClipSha256 = expectedClipSha256 || snap.clipSha256;
    expectedTemplate = snap.record.prompt?.template ?? null;
    expectedVariableNames = extractVariableNames(expectedTemplate ?? '');
  }
  if (!id) {
    return { ok: false, error: 'verify-live 需要指定 --id <recordId> 或 --package <收录包目录>' };
  }
  return await verifyLivePreview({
    id,
    previewUrl: typeof flags['preview-url'] === 'string' ? flags['preview-url'] : DEFAULT_PREVIEW_URL,
    expectedContentSha256,
    expectedClipSha256,
    expectedTemplate,
    expectedVariableNames,
  });
}

async function cmdCleanupSource(flags) {
  const pkg = typeof flags.package === 'string' ? flags.package : null;
  if (!pkg) {
    return { ok: false, error: 'cleanup-source 需要指定 --package <源 .motion-collect/<id> 目录>' };
  }
  const storeDir = resolveLocalStoreDir({
    explicitDir: typeof flags['local-store'] === 'string' ? flags['local-store'] : null,
  });
  const snap = computePackageContentSnapshot(pkg);
  const id = typeof flags.id === 'string' ? flags.id.trim() : snap.id;
  const expectedTemplate = snap.record.prompt?.template ?? '';
  const previewVerification = await verifyLivePreview({
    id,
    previewUrl: typeof flags['preview-url'] === 'string' ? flags['preview-url'] : DEFAULT_PREVIEW_URL,
    expectedContentSha256: snap.contentSha256,
    expectedClipSha256: snap.clipSha256,
    expectedTemplate,
    expectedVariableNames: extractVariableNames(expectedTemplate),
  });
  const cleanup = cleanupVerifiedSourcePackage({
    sourcePackageDir: pkg,
    expectedId: id,
    expectedSnapshot: snap,
    localStoreDir: storeDir,
    previewVerification,
  });
  return {
    ok: cleanup.ok,
    id,
    previewVerification,
    cleanup,
  };
}

async function cmdValidate(flags) {
  const target = typeof flags.path === 'string' ? flags.path : null;
  if (!target) {
    return { ok: false, error: 'validate 需要指定 --path <motion.json 或收录包目录>' };
  }
  const abs = resolve(target);
  if (!existsSync(abs)) {
    return { ok: false, error: `找不到目标路径：${abs}` };
  }
  const motionPath = statSync(abs).isDirectory() ? join(abs, 'motion.json') : abs;
  const packageDir = dirname(motionPath);

  let record;
  try {
    record = readMotionJsonFile(motionPath);
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }

  let probe = null;
  let decode = null;
  const extraErrors = [];
  const videoCheck = validateSafeRelativePath(record.video, packageDir);
  if (videoCheck.ok && existsSync(videoCheck.resolvedPath)) {
    const tools = await checkMediaTools();
    if (tools.ffmpeg && tools.ffprobe) {
      try {
        probe = await probeVideo(videoCheck.resolvedPath);
        decode = await verifyFullDecode(videoCheck.resolvedPath);
        if (!decode.ok) {
          extraErrors.push({ code: 'media.decode_failed', message: `视频解码失败：${decode.error}` });
        }
      } catch (err) {
        extraErrors.push({
          code: 'media.probe_failed',
          message: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  const schemaCheck = validateMotionRecord(record, {
    baseDir: packageDir,
    videoDuration: probe?.duration ?? null,
    requireAssetsExist: true,
    strict: Boolean(flags.strict),
  });

  // 额外检查 case-draft.md（若存在）的隐私边界与状态诚实性
  const draftPath = join(packageDir, 'case-draft.md');
  if (existsSync(draftPath)) {
    const draftText = readFileSync(draftPath, 'utf8');
    const draftLeaks = scanForPrivacyLeaks(draftText, 'case-draft.md');
    for (const leak of draftLeaks) {
      extraErrors.push({
        code: `draft.privacy.${leak.kind}`,
        message: `case-draft.md 包含本机路径或敏感数据（${leak.kind}: ${leak.sample}）`,
      });
    }
    if (/^-\s+\*\*状态\*\*\s*已复现/m.test(draftText) && record.verification?.promptReproduced !== true) {
      extraErrors.push({
        code: 'draft.status.false_reproduced',
        message: 'case-draft.md 在 promptReproduced 未为 true 时误标为“已复现”',
      });
    }
  }

  const allErrors = [...schemaCheck.errors, ...extraErrors];
  return {
    ok: allErrors.length === 0,
    motionPath,
    packageDir,
    id: record.id ?? null,
    caseId: record.caseId ?? null,
    parentId: record.parentId ?? null,
    rights: record.rights ?? null,
    probe,
    decode,
    errors: allErrors,
    warnings: schemaCheck.warnings,
    privacyLeaks: schemaCheck.privacyLeaks,
  };
}

async function cmdHandoff(flags) {
  const pkg = typeof flags.package === 'string' ? flags.package : typeof flags.path === 'string' ? flags.path : null;
  if (!pkg) {
    return { ok: false, error: 'handoff 需要指定 --package <收录包目录>' };
  }
  const absPkg = resolve(pkg);
  const validation = await cmdValidate({ path: absPkg, strict: Boolean(flags.strict) });
  if (!validation.ok) {
    return {
      ok: false,
      error: '收录包未通过校验，已拒绝 handoff',
      validation,
    };
  }

  const motionRecord = readMotionJsonFile(join(absPkg, 'motion.json'));
  const mockOrca = flags['mock-orca'] ? loadMockOrca(flags['mock-orca']) : null;
  const noOrca = Boolean(flags['no-orca']);
  const libLoc = await locateLibrary({
    explicitPath: typeof flags.library === 'string' ? flags.library : null,
    cwd: process.cwd(),
    mockOrca,
    noOrca,
  });

  let mode = 'dry-run';
  if (flags['mock-orca']) {
    mode = 'mock';
  } else if (flags.send && !flags['dry-run']) {
    mode = 'send';
  }

  const targetBot = typeof flags.to === 'string' ? flags.to.replace(/^bot:/i, '') : 'Motion';
  const result = await runOrcaHandoff({
    packageDir: absPkg,
    motionRecord,
    targetBot,
    mode,
    libraryPath: libLoc.libraryPath,
    mockOrca,
    noOrca,
  });

  return {
    ...result,
    packageDir: absPkg,
    recordId: motionRecord.id,
    caseId: motionRecord.caseId,
    rights: motionRecord.rights,
    libraryLocated: libLoc.found,
    libraryPath: libLoc.libraryPath,
  };
}

function usageText() {
  return [
    'motion-collect — 从当前剪辑工程收录可复用剪法，默认自动入库本机灵感库、移交同步、实测 4181 并安全清理源包',
    '',
    '用法：',
    '  node motion-collect.mjs locate-library [--library <dir>] [--local-store <dir>] [--query <关键词>] [--case-id <id>] [--no-orca] [--json]',
    '  node motion-collect.mjs inspect --video <path> [--start <sec>] [--end <sec>] [--beats <json|csv>] [--out <dir>] [--detect-scenes] [--json]',
    '  node motion-collect.mjs collect (--video <path> | --from-motion <motion.json> | --package <已有包>) [--out <dir>] [--local-only | --dry-run | --keep-source | --no-handoff] [--local-store <dir>] [--preview-url <http://127.0.0.1:4181>] [--json]',
    '  node motion-collect.mjs deliver (--package <已有收录包目录> | --from-dir <单一工程目录>) [--dry-run | --keep-source | --no-handoff | --mock-orca <json>] [--local-store <dir>] [--preview-url <http://127.0.0.1:4181>] [--json]',
    '  node motion-collect.mjs ingest --package <收录包目录> [--local-store <dir>] [--force-update] [--json]',
    '  node motion-collect.mjs verify-live (--id <id> | --package <收录包目录>) [--preview-url <http://127.0.0.1:4181>] [--json]',
    '  node motion-collect.mjs cleanup-source --package <源 .motion-collect/id> [--local-store <dir>] [--preview-url <http://127.0.0.1:4181>] [--json]',
    '  node motion-collect.mjs validate --path <packageDir|motion.json> [--strict] [--json]',
    '  node motion-collect.mjs handoff --package <packageDir> [--to Motion] [--dry-run | --send | --mock-orca <json>] [--no-orca] [--json]',
    '',
    '安全约定：',
    '  - 已有 .motion-collect/<id> 包优先通过 deliver 或 collect --package 直接流转，跳过重新剪片与抽帧；',
    '  - 严格先持久入库、实测 4181 可查可播可读提示词且源包未改动，才可恢复移出源包（仅空时移除外层 .motion-collect）；',
    '  - local-only 与私有媒体仅存本机持久库，绝不进入 Git 或公开构建；',
    '  - 缺失原提示词时 prompt.original 必为 null 且 prompt.origin 为 derived；截取/渲染成功不标为“已复现”。',
  ].join('\n');
}

async function main() {
  const { command, flags } = parseArgs(process.argv.slice(2));
  const asJson = Boolean(flags.json);

  if (command === 'help' || command === '--help' || flags.help) {
    process.stdout.write(usageText() + '\n');
    return;
  }

  let result;
  try {
    switch (command) {
      case 'locate-library':
        result = await cmdLocateLibrary(flags);
        break;
      case 'inspect':
        result = await cmdInspect(flags);
        break;
      case 'collect':
        result = await cmdCollect(flags);
        break;
      case 'deliver':
        result = await cmdDeliver(flags);
        break;
      case 'ingest':
        result = await cmdIngest(flags);
        break;
      case 'verify-live':
        result = await cmdVerifyLive(flags);
        break;
      case 'cleanup-source':
        result = await cmdCleanupSource(flags);
        break;
      case 'validate':
        result = await cmdValidate(flags);
        break;
      case 'handoff':
        result = await cmdHandoff(flags);
        break;
      default:
        result = {
          ok: false,
          error: `未知子命令：${command}（支持 locate-library / inspect / collect / deliver / ingest / verify-live / cleanup-source / validate / handoff）`,
        };
    }
  } catch (err) {
    result = { ok: false, error: err instanceof Error ? err.message : String(err) };
  }

  printOutput(result, asJson);
  if (result && result.ok === false) {
    process.exitCode = 1;
  }
}

main();
