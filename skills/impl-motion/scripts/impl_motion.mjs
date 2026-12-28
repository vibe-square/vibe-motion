#!/usr/bin/env node
/**
 * impl-motion CLI：在任意剪辑工程中定位 vibe-motion 灵感库或读取 motion.json，
 * 用真实授权素材安全生成可播放 MP4、可编辑时间线、可重渲染参数与匹配的 motion.json。
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  MissingAssetsError,
  SUPPORTED_ENGINES,
  buildExecutionPlan,
  executeRender,
  getEngineAssetRequirements,
  prepareIsolatedOutputDir,
  resolveAndValidateInputs,
  selectEngine,
} from './lib/engine.mjs';
import {
  extractCaseBeats,
  extractCaseDefaults,
  extractCaseIdFromRef,
  fallbackResolvePrompt,
  loadLibrary,
  locateLibrary,
  searchCases,
} from './lib/library.mjs';
import {
  compareVideosVisually,
  detectHostProject,
  probeMedia,
  verifyFullDecode,
} from './lib/media.mjs';
import {
  findLeakedLocalPaths,
  loadMotionRecord,
  validateMotionRecord,
} from './lib/motion_schema.mjs';

const __filename = fileURLToPath(import.meta.url);

function printUsage() {
  console.log(`impl-motion — 在任意工程中复用灵感库案例或 motion.json 生成真实可播放视频

用法:
  node impl_motion.mjs locate [--library <dir>]
  node impl_motion.mjs search "<自然语言问题或手法>" [--scope all|problem|technique|effect] [--limit 5] [--library <dir>]
  node impl_motion.mjs inspect <caseId|详情链接|examples/*.md|motion.json> [--library <dir>]
  node impl_motion.mjs plan [选项]
  node impl_motion.mjs render [选项]
  node impl_motion.mjs verify <输出目录或 motion.json> [--compare <另一段视频.mp4>]

render / plan 常用选项:
  --case <caseId|详情链接|自然语言>   从灵感库按 ID、详情链接或自然语言选案例
  --motion <path/to/motion.json>     沿用本地 motion.json（支持无 caseId 新风格）
  --spec <job.json>                  从 JSON 作业文件读取完整参数
  --engine <name>                    显式指定引擎 (${SUPPORTED_ENGINES.join(', ')})
  --clip-a <path> / --clip-b <path>  双窗/分屏输入素材 A/B
  --speaker <path> / --screen <path> 画中画讲解与录屏素材
  --main <path>                      单主轨素材
  --input <role=path 或 path>        通用素材输入（可重复）
  --start <role=sec>                 指定素材对齐起点秒数（如 --start clipA=0.8）
  --start-a <sec> / --start-b <sec>  快捷指定 clipA / clipB 动作起点秒数
  --var <键=值>                       替换提示词变量（可重复）
  --vars-json '<json>'               批量替换变量字典
  --beat <秒=动作>                    自定义节拍（可重复）
  --beats-json '<json>'              批量自定义节拍数组
  --title <标题> / --intent <目的>    自定义作品标题与意图
  --prompt <文本>                    本次渲染显式提供的独立提示词/指令（不得自动伪造）
  --prompt-origin <original|recorded|derived>  显式指定提示词来源（需与 --prompt 语义一致）
  --prompt-template <模板>           覆盖可复用参数化提示词模板
  --prompt-evidence <说明>           提示词来源与核验说明
  --prompt-meta-json '<json>'        内部/重渲染透传提示词完整来源元信息
  --aspect <9:16|16:9|1:1|WxH>       输出画幅（默认 9:16）
  --fps <30> / --duration <sec>      帧率与目标时长
  --freeze-at <sec>                  双窗对比定格时间点
  --focus-mode <window|box>          双窗定格强调方式（默认缺位置时 window 整窗强调，不盲圈中心）
  --focus-box <x,y,w,h>              两窗共用定格关注区归一化坐标（0–1，需实看确认）
  --focus-box-a <x,y,w,h>            窗口 A 定格关注区归一化坐标（0–1）
  --focus-box-b <x,y,w,h>            窗口 B 定格关注区归一化坐标（0–1）
  --audio <auto|mute|clipA|clipB|main|mix>  音频策略（默认 auto，绝不擅自加配乐）
  --out <独立输出目录>               默认输出到 ./vibe-motion-output/<id>/（绝不覆盖已有文件）
  --overwrite                        仅显式传入时允许写入已有目录
  --id <自定义作品ID>                自定义输出 motion.json 的 id
  --rights <local-only>              版权/展示范围标记（默认 local-only）
  --library <path>                   显式指定灵感库路径（默认按配置/Orca 自动定位）
`);
}

function parseKv(raw) {
  const idx = String(raw).indexOf('=');
  if (idx <= 0) return null;
  return [raw.slice(0, idx).trim(), raw.slice(idx + 1).trim()];
}

function parseCliArgs(argv) {
  const opts = {
    positionals: [],
    inputs: [],
    starts: {},
    variables: {},
    beats: [],
    overwrite: false,
    json: true,
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`参数 ${a} 缺少取值`);
      return argv[++i];
    };
    switch (a) {
      case '-h':
      case '--help':
        opts.help = true;
        break;
      case '--library':
      case '--repo':
        opts.library = next();
        break;
      case '--local-store':
        opts.localStoreDir = next();
        break;
      case '--scope':
        opts.scope = next();
        break;
      case '--limit':
        opts.limit = Number(next());
        break;
      case '--case':
      case '--query':
        opts.caseRef = next();
        break;
      case '--motion':
        opts.motionPath = next();
        break;
      case '--spec':
        opts.specPath = next();
        break;
      case '--engine':
        opts.engine = next();
        break;
      case '--clip-a':
        opts.inputs.push({ role: 'clipA', path: next() });
        break;
      case '--clip-b':
        opts.inputs.push({ role: 'clipB', path: next() });
        break;
      case '--speaker':
        opts.inputs.push({ role: 'speaker', path: next() });
        break;
      case '--screen':
        opts.inputs.push({ role: 'screen', path: next() });
        break;
      case '--main':
        opts.inputs.push({ role: 'main', path: next() });
        break;
      case '--input': {
        const val = next();
        const kv = parseKv(val);
        if (kv && /^[a-zA-Z][a-zA-Z0-9_-]{0,20}$/.test(kv[0]) && !existsSync(val)) {
          opts.inputs.push({ role: kv[0], path: kv[1] });
        } else {
          opts.inputs.push({ role: null, path: val });
        }
        break;
      }
      case '--start': {
        const kv = parseKv(next());
        if (!kv) throw new Error('--start 格式应为 role=秒数');
        opts.starts[kv[0]] = Number(kv[1]);
        break;
      }
      case '--start-a':
        opts.starts.clipA = Number(next());
        break;
      case '--start-b':
        opts.starts.clipB = Number(next());
        break;
      case '--var': {
        const kv = parseKv(next());
        if (!kv) throw new Error('--var 格式应为 键=值');
        opts.variables[kv[0]] = kv[1];
        break;
      }
      case '--vars-json': {
        const parsed = JSON.parse(next());
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error('--vars-json 必须是 JSON 对象');
        }
        for (const [k, v] of Object.entries(parsed)) {
          opts.variables[k] = String(v);
        }
        break;
      }
      case '--beat': {
        const kv = parseKv(next());
        if (!kv || !Number.isFinite(Number(kv[0]))) throw new Error('--beat 格式应为 秒数=动作描述');
        opts.beats.push({ at: Number(kv[0]), action: kv[1] });
        break;
      }
      case '--beats-json': {
        const parsed = JSON.parse(next());
        if (!Array.isArray(parsed)) throw new Error('--beats-json 必须是数组');
        opts.beats.push(...parsed);
        break;
      }
      case '--title':
        opts.title = next();
        break;
      case '--intent':
        opts.intent = next();
        break;
      case '--prompt':
      case '--prompt-original':
        opts.promptOriginal = next();
        break;
      case '--prompt-origin':
        opts.promptOrigin = next();
        break;
      case '--prompt-template':
        opts.promptTemplate = next();
        break;
      case '--prompt-evidence':
        opts.promptEvidence = next();
        break;
      case '--prompt-meta-json': {
        const parsed = JSON.parse(next());
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error('--prompt-meta-json 必须是 JSON 对象');
        }
        opts.promptMeta = parsed;
        break;
      }
      case '--aspect':
        opts.aspect = next();
        break;
      case '--fps':
        opts.fps = Number(next());
        break;
      case '--duration':
        opts.duration = Number(next());
        break;
      case '--freeze-at':
        opts.freezeAt = Number(next());
        break;
      case '--enter-end':
        opts.enterEnd = Number(next());
        break;
      case '--focus-mode':
        opts.focusMode = next();
        break;
      case '--focus-box':
        opts.focusBox = next();
        break;
      case '--focus-box-a':
        opts.focusBoxA = next();
        break;
      case '--focus-box-b':
        opts.focusBoxB = next();
        break;
      case '--audio':
        opts.audioMode = next();
        break;
      case '--out':
        opts.outDir = next();
        break;
      case '--overwrite':
        opts.overwrite = true;
        break;
      case '--id':
        opts.runId = next();
        break;
      case '--parent-id':
        opts.parentId = next();
        break;
      case '--rights':
        opts.rights = next();
        break;
      case '--compare':
        opts.comparePath = next();
        break;
      default:
        if (a.startsWith('--')) {
          throw new Error(`未知参数: ${a}`);
        }
        opts.positionals.push(a);
    }
  }
  return opts;
}

function mergeSpecFile(opts) {
  if (!opts.specPath) return opts;
  const specPath = resolve(opts.specPath);
  const specDir = dirname(specPath);
  const spec = JSON.parse(readFileSync(specPath, 'utf8'));

  const merged = { ...opts };
  merged.caseRef = opts.caseRef ?? spec.case ?? spec.caseId ?? spec.query;
  merged.motionPath = opts.motionPath ?? (spec.motion ? resolve(specDir, spec.motion) : undefined);
  merged.engine = opts.engine ?? spec.engine;
  merged.title = opts.title ?? spec.title;
  merged.intent = opts.intent ?? spec.intent;
  merged.promptOriginal = opts.promptOriginal ?? spec.promptOriginal ?? spec.userPrompt;
  merged.promptOrigin = opts.promptOrigin ?? spec.promptOrigin;
  merged.promptTemplate = opts.promptTemplate ?? spec.promptTemplate;
  merged.promptEvidence = opts.promptEvidence ?? spec.promptEvidence;
  merged.promptMeta = opts.promptMeta ?? spec.promptMeta;
  merged.aspect = opts.aspect ?? spec.aspect ?? spec.aspectRatio;
  merged.fps = opts.fps ?? spec.fps;
  merged.duration = opts.duration ?? spec.duration;
  merged.freezeAt = opts.freezeAt ?? spec.freezeAt;
  merged.enterEnd = opts.enterEnd ?? spec.enterEnd;
  merged.focusMode = opts.focusMode ?? spec.focusMode ?? spec.focus?.mode;
  merged.focusBox = opts.focusBox ?? spec.focusBox;
  merged.focusBoxA = opts.focusBoxA ?? spec.focusBoxA ?? spec.focus?.boxes?.clipA;
  merged.focusBoxB = opts.focusBoxB ?? spec.focusBoxB ?? spec.focus?.boxes?.clipB;
  merged.audioMode = opts.audioMode ?? spec.audio ?? spec.audioMode;
  merged.outDir = opts.outDir ?? (spec.out ? resolve(specDir, spec.out) : undefined);
  merged.runId = opts.runId ?? spec.id;
  merged.rights = opts.rights ?? spec.rights;
  merged.segments = spec.segments ?? null;
  merged.phrases = spec.phrases ?? null;
  merged.variables = { ...(spec.variables || {}), ...(opts.variables || {}) };
  if (opts.beats.length === 0 && Array.isArray(spec.beats)) {
    merged.beats = spec.beats;
  }
  if (Array.isArray(spec.inputs) && opts.inputs.length === 0) {
    merged.inputs = spec.inputs.map((inp) => ({
      ...inp,
      path: inp.path ? resolve(specDir, inp.path) : inp.path,
    }));
  }
  return merged;
}

async function resolveContext(opts) {
  let upstream = null;
  if (opts.motionPath) {
    upstream = loadMotionRecord(opts.motionPath);
  }

  let library = null;
  let caseRecord = null;
  let matchedCandidates = [];

  const needLibrary = Boolean(opts.caseRef || upstream?.record?.caseId);
  if (needLibrary) {
    try {
      library = await loadLibrary(opts.library, { localStoreDir: opts.localStoreDir });
    } catch (err) {
      // 如果仅读取无 caseId 的 motion.json，不要求灵感库必须在线或存在；若用户指定了 --case 则报错
      if (opts.caseRef) throw err;
    }
  }

  if (opts.caseRef && library) {
    const exactId = extractCaseIdFromRef(opts.caseRef);
    if (exactId) {
      caseRecord = library.cases.find((c) => c.id.toLowerCase() === exactId.toLowerCase()) || null;
    }
    if (!caseRecord) {
      const hits = searchCases(library.cases, opts.caseRef, { limit: 5 });
      matchedCandidates = hits.map((h) => ({
        id: h.record.id,
        shortTitle: h.record.shortTitle,
        score: h.score,
        matchedBy: h.matchedBy,
      }));
      if (hits.length > 0) {
        caseRecord = hits[0].record;
      } else {
        throw new Error(`在灵感库中未找到与 "${opts.caseRef}" 匹配的案例`);
      }
    }
  } else if (upstream?.record?.caseId && library) {
    caseRecord = library.cases.find((c) => c.id === upstream.record.caseId) || null;
  }

  // 若命中的是本机持久收录的本地包，则自动以该包的 motion.json 为上游复用（绝不把原包视频冒充用户新素材）
  if (caseRecord?.localMotionPath && !upstream) {
    upstream = loadMotionRecord(caseRecord.localMotionPath);
    if (upstream.record.caseId === null) {
      caseRecord = null;
    } else if (library) {
      caseRecord = library.cases.find((c) => c.id === upstream.record.caseId && !c.localOnly) || null;
    }
  }

  // 把 --start 注入 inputs
  const inputsWithStart = opts.inputs.map((inp, idx) => {
    const roleKey = inp.role || (idx === 0 ? 'clipA' : idx === 1 ? 'clipB' : `clip${idx + 1}`);
    const startVal =
      opts.starts[roleKey] ??
      (inp.role ? opts.starts[inp.role] : undefined) ??
      (idx === 0 ? opts.starts.main : undefined) ??
      inp.start ??
      0;
    return { ...inp, start: Number.isFinite(Number(startVal)) ? Number(startVal) : 0 };
  });

  return { upstream, library, caseRecord, matchedCandidates, inputsWithStart };
}

async function cmdLocate(opts) {
  const located = locateLibrary(opts.library);
  const host = detectHostProject(process.cwd());
  if (!located) {
    console.log(JSON.stringify({ ok: false, located: null, hostProject: host, hint: '请设置 VIBE_MOTION_HOME 或通过 --library 指定路径' }, null, 2));
    process.exitCode = 1;
    return;
  }
  const lib = await loadLibrary(located.path, { localStoreDir: opts.localStoreDir });
  console.log(
    JSON.stringify(
      {
        ok: true,
        libraryRoot: lib.root,
        locatedBy: located.source,
        parserSource: lib.parserSource,
        caseCount: lib.cases.length,
        repoCaseCount: lib.repoCaseCount,
        localCaseCount: lib.localCaseCount,
        hostProject: host,
      },
      null,
      2,
    ),
  );
}

async function cmdSearch(opts) {
  const query = opts.positionals.join(' ').trim() || opts.caseRef || '';
  const lib = await loadLibrary(opts.library, { localStoreDir: opts.localStoreDir });
  const hits = searchCases(lib.cases, query, { scope: opts.scope || 'all', limit: opts.limit || 5 });
  const results = hits.map(({ record, score, matchedBy, matchedTerms }) => {
    const engine = selectEngine({ caseId: record.id });
    return {
      id: record.id,
      shortTitle: record.shortTitle,
      title: record.title,
      status: record.status,
      problem: record.problem,
      expectedEffect: record.expectedEffect,
      technique: record.technique,
      materials: record.materials,
      recommendedEngine: engine,
      requiredAssets: getEngineAssetRequirements(engine),
      variables: record.variables.map((v) => ({ name: v.name, example: v.example || extractCaseDefaults(record)[v.name] || '' })),
      beats: extractCaseBeats(record),
      score,
      matchedBy,
      matchedTerms: matchedTerms || [],
    };
  });
  console.log(JSON.stringify({ ok: true, query, totalCases: lib.cases.length, results }, null, 2));
}

async function cmdInspect(opts) {
  const target = opts.positionals[0] || opts.motionPath || opts.caseRef;
  if (!target) throw new Error('inspect 需要指定 caseId、详情链接、examples/*.md 或 motion.json 路径');

  // 优先检查是否是本地 motion.json 文件或目录
  if (existsSync(resolve(target))) {
    const resolved = resolve(target);
    if (resolved.endsWith('.json') || existsSync(resolve(resolved, 'motion.json'))) {
      const loaded = loadMotionRecord(resolved);
      const engine = selectEngine({ caseId: loaded.record.caseId, upstreamRecord: loaded.record });
      console.log(
        JSON.stringify(
          {
            ok: true,
            kind: 'motion-record',
            record: loaded.record,
            videoExists: loaded.videoExists,
            recommendedEngine: engine,
            requiredAssets: getEngineAssetRequirements(engine),
          },
          null,
          2,
        ),
      );
      return;
    }
  }

  const lib = await loadLibrary(opts.library, { localStoreDir: opts.localStoreDir });
  const caseId = extractCaseIdFromRef(target);
  const record = caseId ? lib.cases.find((c) => c.id.toLowerCase() === caseId.toLowerCase()) : null;
  if (!record) {
    throw new Error(`未找到案例或 motion.json: ${target}`);
  }
  const engine = selectEngine({ caseId: record.id });
  console.log(
    JSON.stringify(
      {
        ok: true,
        kind: 'library-case',
        id: record.id,
        title: record.title,
        shortTitle: record.shortTitle,
        status: record.status,
        problem: record.problem,
        expectedEffect: record.expectedEffect,
        technique: record.technique,
        materials: record.materials,
        before: record.before,
        after: record.after,
        review: record.review,
        promptTemplate: record.promptTemplate,
        variables: record.variables,
        defaults: extractCaseDefaults(record),
        beats: extractCaseBeats(record),
        recommendedEngine: engine,
        requiredAssets: getEngineAssetRequirements(engine),
      },
      null,
      2,
    ),
  );
}

async function cmdPlanOrRender(mode, rawOpts) {
  const opts = mergeSpecFile(rawOpts);
  if (!opts.caseRef && !opts.motionPath && !opts.engine && opts.positionals[0]) {
    const first = opts.positionals[0];
    if (existsSync(resolve(first)) && (first.endsWith('.json') || existsSync(resolve(first, 'motion.json')))) {
      opts.motionPath = first;
    } else {
      opts.caseRef = first;
    }
  }

  const { upstream, library, caseRecord, matchedCandidates, inputsWithStart } = await resolveContext(opts);
  const hostProject = detectHostProject(process.cwd());
  const engine = selectEngine({
    caseId: caseRecord?.id ?? upstream?.record?.caseId ?? null,
    upstreamRecord: upstream?.record ?? null,
    requestedEngine: opts.engine,
  });

  if (mode === 'plan') {
    let validatedInputs = [];
    let missingError = null;
    try {
      validatedInputs = await resolveAndValidateInputs(engine, inputsWithStart);
    } catch (err) {
      if (err instanceof MissingAssetsError) missingError = err;
      else throw err;
    }

    const plan = buildExecutionPlan({
      caseRecord,
      upstream,
      inputs: validatedInputs,
      variables: opts.variables,
      beats: opts.beats,
      title: opts.title,
      intent: opts.intent,
      aspect: opts.aspect || '9:16',
      fps: opts.fps || 30,
      duration: opts.duration,
      audioMode: opts.audioMode || 'auto',
      requestedEngine: opts.engine,
      rights: opts.rights || 'local-only',
      runId: opts.runId,
      parentId: opts.parentId || null,
      resolvePromptFn: library?.resolvePrompt ?? fallbackResolvePrompt,
      segments: opts.segments,
      freezeAt: opts.freezeAt,
      enterEnd: opts.enterEnd,
      phrases: opts.phrases,
      promptOriginal: opts.promptOriginal,
      promptOrigin: opts.promptOrigin,
      promptTemplate: opts.promptTemplate,
      promptEvidence: opts.promptEvidence,
      promptMeta: opts.promptMeta,
      focusMode: opts.focusMode,
      focusBox: opts.focusBox,
      focusBoxA: opts.focusBoxA,
      focusBoxB: opts.focusBoxB,
    });

    console.log(
      JSON.stringify(
        {
          ok: !missingError,
          readyToRender: !missingError,
          hostProject,
          matchedCandidates,
          requiredAssets: getEngineAssetRequirements(engine),
          missingAssets: missingError ? missingError.details.missing : [],
          plan,
        },
        null,
        2,
      ),
    );
    if (missingError) process.exitCode = 2;
    return;
  }

  // render 模式：严格校验必需素材，绝不回退库内 demo
  const validatedInputs = await resolveAndValidateInputs(engine, inputsWithStart);
  const plan = buildExecutionPlan({
    caseRecord,
    upstream,
    inputs: validatedInputs,
    variables: opts.variables,
    beats: opts.beats,
    title: opts.title,
    intent: opts.intent,
    aspect: opts.aspect || '9:16',
    fps: opts.fps || 30,
    duration: opts.duration,
    audioMode: opts.audioMode || 'auto',
    requestedEngine: opts.engine,
    rights: opts.rights || 'local-only',
    runId: opts.runId,
    parentId: opts.parentId || null,
    resolvePromptFn: library?.resolvePrompt ?? fallbackResolvePrompt,
    segments: opts.segments,
    freezeAt: opts.freezeAt,
    enterEnd: opts.enterEnd,
    phrases: opts.phrases,
    promptOriginal: opts.promptOriginal,
    promptOrigin: opts.promptOrigin,
    promptTemplate: opts.promptTemplate,
    promptEvidence: opts.promptEvidence,
    promptMeta: opts.promptMeta,
    focusMode: opts.focusMode,
    focusBox: opts.focusBox,
    focusBoxA: opts.focusBoxA,
    focusBoxB: opts.focusBoxB,
  });

  const outDir = prepareIsolatedOutputDir({
    cwd: process.cwd(),
    outDir: opts.outDir,
    runId: plan.id,
    overwrite: opts.overwrite,
  });

  const result = await executeRender({
    plan,
    inputs: validatedInputs,
    outDir,
    skillCliPath: __filename,
    hostProject,
  });

  console.log(
    JSON.stringify(
      {
        ok: result.report.ok,
        outDir: result.outDir,
        videoPath: result.outputMp4,
        motionPath: result.motionPath,
        motion: result.motionRecord,
        report: result.report,
        matchedCandidates,
      },
      null,
      2,
    ),
  );
}

async function cmdVerify(opts) {
  const target = opts.positionals[0];
  if (!target) throw new Error('verify 需要指定输出目录或 motion.json 路径');
  const loaded = loadMotionRecord(target);
  const schemaCheck = validateMotionRecord(loaded.record);
  const leaked = findLeakedLocalPaths(loaded.record);
  if (!loaded.videoExists) {
    throw new Error(`motion.json 指向的成片不存在: ${loaded.record.video}`);
  }
  const probe = await probeMedia(loaded.videoPath);
  const decode = await verifyFullDecode(loaded.videoPath);
  const missingAssets = loaded.resolvedAssets.filter((a) => !a.exists).map((a) => a.path);

  let visualDiff = null;
  if (opts.comparePath) {
    const compareResolved = resolve(opts.comparePath);
    const compareTarget = existsSync(resolve(compareResolved, 'output.mp4'))
      ? resolve(compareResolved, 'output.mp4')
      : compareResolved;
    const sampleT = [
      Math.min(1.5, probe.duration * 0.25),
      Math.min(3.0, probe.duration * 0.5),
      Math.min(5.2, probe.duration * 0.78),
    ];
    visualDiff = await compareVideosVisually(loaded.videoPath, compareTarget, sampleT);
  }

  const ok =
    schemaCheck.valid &&
    leaked.length === 0 &&
    missingAssets.length === 0 &&
    decode.ok &&
    probe.codec === 'h264' &&
    probe.pixFmt === 'yuv420p' &&
    probe.faststart &&
    (visualDiff ? visualDiff.different : true);

  console.log(
    JSON.stringify(
      {
        ok,
        id: loaded.record.id,
        caseId: loaded.record.caseId,
        parentId: loaded.record.parentId,
        schemaValid: schemaCheck.valid,
        leakedLocalPaths: leaked,
        missingAssets,
        probe,
        fullDecode: decode,
        visualDiff,
      },
      null,
      2,
    ),
  );
  if (!ok) process.exitCode = 1;
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.length === 0 || argv[0] === '-h' || argv[0] === '--help') {
    printUsage();
    return;
  }
  const command = argv[0];
  const opts = parseCliArgs(argv.slice(1));
  if (opts.help) {
    printUsage();
    return;
  }

  switch (command) {
    case 'locate':
      await cmdLocate(opts);
      break;
    case 'search':
      await cmdSearch(opts);
      break;
    case 'inspect':
      await cmdInspect(opts);
      break;
    case 'plan':
      await cmdPlanOrRender('plan', opts);
      break;
    case 'render':
      await cmdPlanOrRender('render', opts);
      break;
    case 'verify':
      await cmdVerify(opts);
      break;
    default:
      throw new Error(`未知子命令: ${command}（支持 locate, search, inspect, plan, render, verify）`);
  }
}

main().catch((err) => {
  const payload = {
    ok: false,
    code: err?.code || 'ERROR',
    error: err instanceof Error ? err.message : String(err),
    ...(err?.details ? { details: err.details } : {}),
  };
  console.error(JSON.stringify(payload, null, 2));
  process.exit(err?.code === 'MISSING_REQUIRED_ASSETS' ? 2 : 1);
});
