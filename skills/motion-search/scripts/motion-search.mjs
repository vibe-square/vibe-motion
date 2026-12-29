#!/usr/bin/env node
/**
 * motion-search CLI（严格只读）：
 * 面向“当前工程里拿不准怎么剪的一段”，复用 vibe-motion 内置案例与本机授权收录（同一来源去重），
 * 辅助当前助手筛选并适配 A/B/C 三种真正不同的剪法，以及在用户选定后生成 impl-motion 交接参数。
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadCatalog, locateLibrary, resolveLocalStoreDir } from './lib/catalog.mjs';
import { buildSelectionHandoff } from './lib/handoff.mjs';
import { searchEditingOptions } from './lib/search.mjs';
import { inspectTargetSegment } from './lib/segment.mjs';

function printUsage() {
  console.log(`motion-search — 为拿不准怎么剪的片段检索灵感库与生成选后交接（严格只读）

用法:
  node motion-search.mjs locate [--library <dir>] [--local-store <dir>] [--offline] [--no-orca]
  node motion-search.mjs search "<片段表达困难与目标效果>" [选项]
  node motion-search.mjs inspect-segment [选项]
  node motion-search.mjs handoff [选项]

search 选项:
  --query <文本>           片段表达困难、内容摘要或想达到的效果
  --problem <文本>         当前遇到的问题（可与 --query 组合）
  --goal <文本>            预期效果（可与 --query 组合）
  --assets <逗号分隔>      可用素材类型（如 talking-head, screen-recording, two-clips, two-screen-clips, script-only, multi-clips, two-angles）
  --aspect <9:16|16:9>     目标画幅
  --duration <秒>          目标片段时长（可选）
  --exclude <id1,id2>      排除已展示过的案例 ID（用于“换一组”）
  --limit <数量>           返回候选上限（默认 9，供助手跨家族筛选 A/B/C）
  --library <dir>          显式指定灵感库路径
  --local-store <dir>      显式指定本机收录库目录
  --no-local-store         跳过本机收录库
  --offline                离线模式（不读库与 Orca，用于降级验证）
  --no-orca                不调用 orca repo list
  --skip-skill-ancestor    不从脚本祖先目录自动定位库（测试用）

inspect-segment 选项（仅读取用户明确指向的文件，绝不扫全盘）:
  --script <path>          脚本/文稿文件
  --lines <start-end>      文稿行号区间（如 12-24）
  --srt <path>             SRT / VTT 字幕文件
  --timeline <path>        时间线 JSON 文件
  --video <path>           视频文件（仅读 ffprobe 元数据，可重复）
  --start <时间码或秒>     起始时间（如 00:18 或 18）
  --end <时间码或秒>       结束时间（如 00:26 或 26）
  --text <片段文本>        直接传入片段口播句

handoff 选项（仅在用户选定 A/B/C 后使用，严格只读）:
  --selection-json <file|json>  完整选定方案 JSON（路径或内联 JSON）
  --choice <A|B|C>              用户选择的选项代号
  --round <1>                   方案组次（防止跨轮选错）
  --title <方案名>              所选方案标题
  --intent <效果>               一句话预期效果
  --case <caseId>               真实库内案例 ID（原创建议则省略）
  --motion <path>               本地 motion.json 路径（可选）
  --engine <engine>             指定 impl-motion 引擎（可选）
  --start <秒> / --end <秒> / --duration <秒>  选定片段时间范围
  --anchor <描述>               无时间码时的句段/节拍锚点
  --aspect <9:16|16:9>          目标画幅
  --asset <role=path>           素材映射（可重复，如 clipA=./raw/v1.mp4）
  --var <键=值>                 替换变量（可重复）
  --beat <秒=动作>              切点节拍（可重复）
`);
}

function parseKv(raw) {
  const idx = String(raw).indexOf('=');
  if (idx <= 0) return null;
  return [raw.slice(0, idx).trim(), raw.slice(idx + 1).trim()];
}

function parseArgs(argv) {
  const opts = {
    positionals: [],
    videos: [],
    assetsList: [],
    variables: {},
    beats: [],
    excludeIds: [],
    includeLocalStore: true,
    offline: false,
    noLibrary: false,
    noOrca: false,
    skipSkillAncestor: false,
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
      case '--no-local-store':
        opts.includeLocalStore = false;
        break;
      case '--offline':
        opts.offline = true;
        break;
      case '--no-library':
        opts.noLibrary = true;
        break;
      case '--no-orca':
        opts.noOrca = true;
        break;
      case '--skip-skill-ancestor':
        opts.skipSkillAncestor = true;
        break;
      case '--query':
        opts.query = next();
        break;
      case '--problem':
        opts.problem = next();
        break;
      case '--goal':
        opts.goal = next();
        break;
      case '--assets':
        opts.assets = next();
        break;
      case '--aspect':
        opts.aspect = next();
        break;
      case '--duration':
        opts.duration = Number(next());
        break;
      case '--exclude':
        opts.excludeIds.push(...next().split(/[,，\s]+/).filter(Boolean));
        break;
      case '--limit':
        opts.limit = Number(next());
        break;
      case '--script':
        opts.scriptPath = next();
        break;
      case '--lines':
        opts.lineRange = next();
        break;
      case '--srt':
        opts.srtPath = next();
        break;
      case '--timeline':
        opts.timelinePath = next();
        break;
      case '--video':
        opts.videos.push(next());
        break;
      case '--start':
        opts.start = next();
        break;
      case '--end':
        opts.end = next();
        break;
      case '--text':
        opts.text = next();
        break;
      case '--selection-json':
        opts.selectionJson = next();
        break;
      case '--choice':
        opts.choice = next();
        break;
      case '--round':
        opts.round = Number(next());
        break;
      case '--title':
        opts.title = next();
        break;
      case '--intent':
        opts.intent = next();
        break;
      case '--case':
        opts.caseId = next();
        break;
      case '--motion':
        opts.motionPath = next();
        break;
      case '--engine':
        opts.engine = next();
        break;
      case '--anchor':
        opts.anchor = next();
        break;
      case '--asset': {
        const val = next();
        const kv = parseKv(val);
        if (kv) opts.assetsList.push({ role: kv[0], path: kv[1] });
        else opts.assetsList.push({ role: null, path: val });
        break;
      }
      case '--var': {
        const kv = parseKv(next());
        if (!kv) throw new Error('--var 格式应为 键=值');
        opts.variables[kv[0]] = kv[1];
        break;
      }
      case '--beat': {
        const kv = parseKv(next());
        if (!kv || !Number.isFinite(Number(kv[0]))) throw new Error('--beat 格式应为 秒数=动作');
        opts.beats.push({ at: Number(kv[0]), action: kv[1] });
        break;
      }
      default:
        if (a.startsWith('--')) throw new Error(`未知参数: ${a}`);
        opts.positionals.push(a);
    }
  }
  return opts;
}

async function cmdLocate(opts) {
  const located = locateLibrary({
    explicitPath: opts.library,
    offline: opts.offline,
    noLibrary: opts.noLibrary,
    noOrca: opts.noOrca,
    skipSkillAncestor: opts.skipSkillAncestor,
  });
  const catalog = await loadCatalog({
    libraryPath: opts.library,
    localStoreDir: opts.localStoreDir,
    includeLocalStore: opts.includeLocalStore,
    offline: opts.offline,
    noLibrary: opts.noLibrary,
    noOrca: opts.noOrca,
    skipSkillAncestor: opts.skipSkillAncestor,
  });
  console.log(
    JSON.stringify(
      {
        ok: true,
        readOnly: true,
        libraryStatus: catalog.libraryStatus,
        libraryFound: located.found,
        locatedBy: located.source,
        parserSource: catalog.parserSource,
        builtinCount: catalog.builtinCount,
        localCount: catalog.localCount,
        totalCount: catalog.totalCount,
        dedupedCount: catalog.dedupedCount,
        localStoreConfigured: Boolean(resolveLocalStoreDir({ explicitDir: opts.localStoreDir })),
        requiresPreviewOnline: false,
      },
      null,
      2,
    ),
  );
}

async function cmdSearch(opts) {
  const catalog = await loadCatalog({
    libraryPath: opts.library,
    localStoreDir: opts.localStoreDir,
    includeLocalStore: opts.includeLocalStore,
    offline: opts.offline,
    noLibrary: opts.noLibrary,
    noOrca: opts.noOrca,
    skipSkillAncestor: opts.skipSkillAncestor,
  });
  const query = [opts.query, ...opts.positionals].filter(Boolean).join(' ').trim();
  const result = searchEditingOptions(catalog, {
    query,
    problem: opts.problem,
    goal: opts.goal,
    assets: opts.assets,
    aspect: opts.aspect,
    duration: opts.duration,
    excludeIds: opts.excludeIds,
    limit: opts.limit,
  });
  console.log(JSON.stringify({ ok: true, readOnly: true, ...result }, null, 2));
}

async function cmdInspectSegment(opts) {
  const result = await inspectTargetSegment({
    scriptPath: opts.scriptPath,
    srtPath: opts.srtPath,
    timelinePath: opts.timelinePath,
    videoPaths: opts.videos,
    start: opts.start,
    end: opts.end,
    lineRange: opts.lineRange,
    text: opts.text || opts.positionals.join(' ').trim() || null,
  });
  console.log(JSON.stringify({ ok: true, ...result }, null, 2));
}

async function cmdHandoff(opts) {
  let payload = {};
  if (opts.selectionJson) {
    const raw = opts.selectionJson.trim();
    if (raw.startsWith('{')) {
      payload = JSON.parse(raw);
    } else {
      payload = JSON.parse(readFileSync(resolve(raw), 'utf8'));
    }
  }

  const located = locateLibrary({
    explicitPath: opts.library,
    offline: opts.offline,
    noLibrary: opts.noLibrary,
    noOrca: opts.noOrca,
    skipSkillAncestor: opts.skipSkillAncestor,
  });
  const catalog = await loadCatalog({
    libraryPath: opts.library,
    localStoreDir: opts.localStoreDir,
    includeLocalStore: opts.includeLocalStore,
    offline: opts.offline,
    noLibrary: opts.noLibrary,
    noOrca: opts.noOrca,
    skipSkillAncestor: opts.skipSkillAncestor,
  });

  const mergedSegment = {
    ...(payload.segment || {}),
    ...(opts.start !== undefined ? { start: Number(opts.start) } : {}),
    ...(opts.end !== undefined ? { end: Number(opts.end) } : {}),
    ...(opts.duration !== undefined ? { duration: Number(opts.duration) } : {}),
    ...(opts.anchor ? { anchor: opts.anchor } : {}),
  };

  const result = buildSelectionHandoff({
    choice: opts.choice ?? payload.choice,
    round: opts.round ?? payload.round ?? 1,
    optionTitle: opts.title ?? payload.optionTitle ?? payload.title ?? '',
    caseId: opts.caseId ?? payload.caseId ?? null,
    motionPath: opts.motionPath ?? payload.motionPath ?? null,
    engine: opts.engine ?? payload.engine ?? null,
    segment: mergedSegment,
    aspect: opts.aspect ?? payload.aspect ?? '9:16',
    assets: opts.assetsList.length > 0 ? opts.assetsList : payload.assets ?? [],
    beats: opts.beats.length > 0 ? opts.beats : payload.beats ?? [],
    variables: { ...(payload.variables || {}), ...(opts.variables || {}) },
    title: opts.title ?? payload.title ?? null,
    intent: opts.intent ?? payload.intent ?? null,
    catalog,
    libraryRoot: located.path,
  });

  console.log(JSON.stringify(result, null, 2));
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.length === 0 || argv[0] === '-h' || argv[0] === '--help') {
    printUsage();
    return;
  }
  const cmd = argv[0];
  const opts = parseArgs(argv.slice(1));
  if (opts.help) {
    printUsage();
    return;
  }

  switch (cmd) {
    case 'locate':
      await cmdLocate(opts);
      break;
    case 'search':
      await cmdSearch(opts);
      break;
    case 'inspect-segment':
      await cmdInspectSegment(opts);
      break;
    case 'handoff':
      await cmdHandoff(opts);
      break;
    default:
      throw new Error(`未知子命令: ${cmd}（支持 locate, search, inspect-segment, handoff）`);
  }
}

main().catch((err) => {
  console.error(
    JSON.stringify(
      {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      },
      null,
      2,
    ),
  );
  process.exit(1);
});
