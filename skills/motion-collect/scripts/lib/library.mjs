import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadLocalStoreCaseRecords, resolveLocalStoreDir } from './local-store.mjs';
import { extractVariableNames } from './motion-schema.mjs';
import { listOrcaRepos } from './orca.mjs';

const THIS_DIR = dirname(fileURLToPath(import.meta.url));

export function isValidLibraryRoot(dir) {
  if (!dir || typeof dir !== 'string') return false;
  const abs = resolve(dir);
  return existsSync(join(abs, 'README.md')) && existsSync(join(abs, 'examples', 'TEMPLATE.md'));
}

function readLocalConfigPaths(homeDir = homedir()) {
  const candidates = [
    join(homeDir, '.config', 'vibe-motion', 'config.json'),
    join(homeDir, '.vibe-motion.json'),
  ];
  const found = [];
  for (const cfgPath of candidates) {
    if (!existsSync(cfgPath)) continue;
    try {
      const data = JSON.parse(readFileSync(cfgPath, 'utf8'));
      const lib = data?.libraryPath || data?.repoPath || data?.vibeMotionPath;
      if (typeof lib === 'string' && lib.trim()) {
        found.push({ path: lib.trim(), configFile: cfgPath });
      }
    } catch {
      // 忽略格式不合法的本机配置
    }
  }
  return found;
}

function findUpwardLibrary(startDir, maxLevels = 6) {
  let cur = resolve(startDir);
  for (let i = 0; i <= maxLevels; i++) {
    if (isValidLibraryRoot(cur)) return cur;
    const parent = dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return null;
}

/**
 * 按优先级定位本机 vibe-motion 灵感库，不依赖固定 cwd、开发分支绝对路径或前端在线：
 * 1. 显式 --library 参数
 * 2. 环境变量 VIBE_MOTION_LIB / VIBE_MOTION_DIR
 * 3. 本机配置文件（~/.config/vibe-motion/config.json 或 ~/.vibe-motion.json）
 * 4. Orca 项目登记（orca repo list --json 匹配 github.com/vibe-square/vibe-motion 或 vibe-motion）
 * 5. 当前工作目录向上探测
 * 6. Skill 所在目录向上探测（仅在仓库内直接调用时生效）
 */
export async function locateLibrary({
  explicitPath = null,
  cwd = process.cwd(),
  env = process.env,
  homeDir = homedir(),
  mockOrca = null,
  noOrca = false,
  skipSkillAncestor = false,
} = {}) {
  const searched = [];

  const tryCandidate = (dir, source) => {
    if (!dir) return null;
    const abs = resolve(dir);
    searched.push({ source, valid: isValidLibraryRoot(abs) });
    if (isValidLibraryRoot(abs)) {
      return { found: true, libraryPath: abs, source, searched };
    }
    return null;
  };

  if (explicitPath) {
    const hit = tryCandidate(explicitPath, 'cli');
    if (hit) return hit;
    return {
      found: false,
      libraryPath: null,
      source: 'cli-invalid',
      error: `显式指定的 --library 目录不是有效的 vibe-motion 仓库（缺少 README.md 或 examples/TEMPLATE.md）`,
      searched,
    };
  }

  for (const key of ['VIBE_MOTION_LIB', 'VIBE_MOTION_DIR']) {
    if (env[key]) {
      const hit = tryCandidate(env[key], `env:${key}`);
      if (hit) return hit;
    }
  }

  for (const cfg of readLocalConfigPaths(homeDir)) {
    const hit = tryCandidate(cfg.path, 'local-config');
    if (hit) return hit;
  }

  const orcaRepos = await listOrcaRepos({ env, mockOrca, noOrca });
  if (orcaRepos.ok && Array.isArray(orcaRepos.repos)) {
    const matchedRepos = orcaRepos.repos.filter((repo) => {
      const canonical = String(repo?.gitRemoteIdentity?.canonicalKey ?? '').toLowerCase();
      const display = String(repo?.displayName ?? '').toLowerCase();
      return canonical === 'github.com/vibe-square/vibe-motion' || display === 'vibe-motion';
    });
    for (const repo of matchedRepos) {
      const hit = tryCandidate(repo.path, 'orca-repo-registry');
      if (hit) return hit;
    }
  }

  const cwdHit = findUpwardLibrary(cwd);
  if (cwdHit) {
    searched.push({ source: 'cwd-ancestor', valid: true });
    return { found: true, libraryPath: cwdHit, source: 'cwd-ancestor', searched };
  }

  if (!skipSkillAncestor) {
    const skillHit = findUpwardLibrary(THIS_DIR, 5);
    if (skillHit) {
      searched.push({ source: 'skill-ancestor', valid: true });
      return { found: true, libraryPath: skillHit, source: 'skill-ancestor', searched };
    }
  }

  return {
    found: false,
    libraryPath: null,
    source: 'none',
    searched,
  };
}

/** 轻量内置案例解析器（仅当无法动态加载仓库 scripts/cases.ts 时作为回退）。 */
function parseCaseFileFallback(fileName, markdown, order) {
  const id = fileName.replace(/\.md$/i, '');
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const titleLine = lines.find((l) => /^#\s+/.test(l)) ?? '';
  const title = titleLine.replace(/^#\s+/, '').trim() || id;
  const colon = title.indexOf('：');
  const shortTitle = colon >= 0 ? title.slice(0, colon).trim() : title.replace(/[？?]\s*$/, '').trim();
  const problem = colon >= 0 ? title.slice(colon + 1).trim() : '';

  const readField = (label) => {
    const m = lines.find((l) => l.trim().startsWith(`- **${label}**`));
    return m ? m.trim().replace(new RegExp(`^-\\s+\\*\\*${label}\\*\\*\\s*`), '').trim() : '';
  };

  let inFence = false;
  const promptLines = [];
  for (const l of lines) {
    if (/^\s*```/.test(l)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) promptLines.push(l);
  }
  const promptTemplate = promptLines.join('\n').trim();
  const variables = extractVariableNames(promptTemplate).map((name) => ({
    name,
    description: '',
  }));

  return {
    id,
    order,
    title,
    shortTitle,
    problem,
    expectedEffect: readField('预期效果'),
    technique: readField('怎么剪'),
    status: readField('状态') || '示意',
    displayScope: readField('展示范围'),
    materials: readField('需要的素材'),
    promptTemplate,
    variables,
  };
}

/** 读取本地灵感库全部案例（含本机持久收录库），优先复用仓库 scripts/cases.ts。 */
export async function loadLibraryCases(libraryPath, { localStoreDir = null, includeLocalStore = true } = {}) {
  const absLib = resolve(libraryPath);
  const readmePath = join(absLib, 'README.md');
  const examplesDir = join(absLib, 'examples');
  const readme = readFileSync(readmePath, 'utf8');
  const fileNames = readdirSync(examplesDir)
    .filter((f) => f.endsWith('.md') && f !== 'TEMPLATE.md')
    .sort();
  const files = fileNames.map((name) => ({
    name,
    content: readFileSync(join(examplesDir, name), 'utf8'),
  }));

  const manifestPath = join(absLib, 'public', 'demos', 'manifest.json');
  let manifest = null;
  if (existsSync(manifestPath)) {
    try {
      manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    } catch {
      manifest = null;
    }
  }

  let repoCases = null;
  let parserSource = 'builtin-fallback';
  let parseCaseFn = parseCaseFileFallback;

  const casesModulePath = join(absLib, 'scripts', 'cases.ts');
  if (existsSync(casesModulePath)) {
    try {
      const mod = await import(pathToFileURL(casesModulePath).href);
      if (typeof mod.parseLibrary === 'function') {
        let records = mod.parseLibrary(readme, files);
        if (typeof mod.attachDemoManifest === 'function' && manifest) {
          records = mod.attachDemoManifest(records, manifest);
        }
        repoCases = records;
        parserSource = 'repo-cases-ts';
        if (typeof mod.parseCaseFile === 'function') {
          parseCaseFn = mod.parseCaseFile;
        }
      }
    } catch {
      // 回退到内置解析器
    }
  }

  if (!repoCases) {
    const ordered = [];
    const linkRe = /\]\(examples\/([A-Za-z0-9_-]+)\.md\)/g;
    let m;
    while ((m = linkRe.exec(readme))) {
      if (!ordered.includes(m[1])) ordered.push(m[1]);
    }
    const byId = new Map(files.map((f) => [f.name.replace(/\.md$/i, ''), f.content]));
    const records = [];
    let order = 1;
    for (const id of ordered) {
      if (!byId.has(id)) continue;
      records.push(parseCaseFileFallback(`${id}.md`, byId.get(id), order++));
      byId.delete(id);
    }
    for (const id of [...byId.keys()].sort()) {
      records.push(parseCaseFileFallback(`${id}.md`, byId.get(id), order++));
    }
    repoCases = records;
  }

  let localCount = 0;
  const mergedCases = [...repoCases];
  if (includeLocalStore) {
    const storeRoot = resolveLocalStoreDir({ explicitDir: localStoreDir });
    const localCases = loadLocalStoreCaseRecords({
      localStoreDir: storeRoot,
      parseCaseFileFn: parseCaseFn,
      baseOrderStart: mergedCases.length + 1,
    });
    const seen = new Set(mergedCases.map((c) => c.id));
    for (const lc of localCases) {
      if (!seen.has(lc.id)) {
        seen.add(lc.id);
        mergedCases.push(lc);
        localCount++;
      }
    }
  }

  return { cases: mergedCases, repoCount: repoCases.length, localCount, parserSource };
}

/** 按关键词或精确 caseId 匹配既有案例。 */
export function matchLibraryCases(cases, { caseId = null, query = '' } = {}) {
  if (caseId) {
    const exact = cases.find((c) => c.id === caseId);
    return {
      exact: exact ?? null,
      candidates: exact ? [exact] : [],
    };
  }
  const q = String(query ?? '').trim().toLowerCase();
  if (!q) {
    return { exact: null, candidates: cases.slice(0, 10) };
  }
  const tokens = q.split(/[\s,，。；;、/|]+/).filter((t) => t.length >= 2);
  const scored = cases
    .map((c) => {
      const haystack = `${c.id} ${c.title} ${c.shortTitle} ${c.problem} ${c.expectedEffect} ${c.technique}`.toLowerCase();
      let score = 0;
      if (haystack.includes(q)) score += 10;
      for (const tok of tokens) {
        if (haystack.includes(tok)) score += 3;
      }
      return { record: c, score };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)
    .map((item) => item.record);
  return { exact: null, candidates: scored };
}

function formatSeconds(sec) {
  const clamped = Math.max(0, Number(sec) || 0);
  const mins = Math.floor(clamped / 60);
  const rem = clamped - mins * 60;
  const whole = Math.floor(rem);
  const tenths = Math.round((rem - whole) * 10);
  const mm = String(mins).padStart(2, '0');
  const ss = String(whole).padStart(2, '0');
  return tenths > 0 && tenths < 10 ? `${mm}:${ss}.${tenths}` : `${mm}:${ss}`;
}

function escapeTableCell(text) {
  return String(text ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
}

function promptOriginLabel(prompt) {
  const origin = prompt?.origin;
  const hasOriginal = prompt?.original !== null && prompt?.original !== undefined;
  const upstream = prompt?.upstream && typeof prompt.upstream === 'object' ? prompt.upstream : null;
  const hasRendered = typeof prompt?.rendered === 'string' && prompt.rendered.trim().length > 0;

  if (origin === 'original') {
    const upstreamNote = upstream
      ? upstream.hasOriginal
        ? `；上游记录（${upstream.parentId ?? '上游'}）另有历史提示词（origin=${upstream.origin ?? 'unknown'}）`
        : `；上游记录（${upstream.parentId ?? '上游'}）无历史提示词（origin=${upstream.origin ?? 'derived'}）`
      : '';
    return `本次独立提供的提示词（已保留原文本${upstreamNote}）`;
  }
  if (origin === 'recorded') {
    const renderedNote =
      hasRendered && prompt.rendered !== prompt.original
        ? '；本次渲染展开文本已单独记录于 prompt.rendered'
        : '';
    return `来自原工程真实历史提示词记录并参数化（已保留原提示词${renderedNote}）`;
  }
  if (hasOriginal) {
    return '结合原工程记录与实看画面推导';
  }
  const renderedNote = hasRendered
    ? '；本次渲染展开文本仅由模板替换变量得到，非原工程历史提示词实录'
    : '';
  return `根据成片画面、切点或模板推导（原工程无历史提示词记录，prompt.original 为 null${renderedNote}）`;
}

function displayScopeFromRights(rights) {
  switch (rights) {
    case 'local-only':
      return '仅本机留存与本地核验（local-only），未获授权前不向仓库提交原视频、不对外展示或转载。';
    case 'internal-preview':
      return '仅限内部审阅预览（internal-preview），公开展示前需另行确认素材授权。';
    case 'shareable-demo':
      return '可作为站内或团队演示片段分享（shareable-demo），仅限当前核准范围，不改变原素材版权归属。';
    case 'public-original':
      return '创作者原创可公开演示（public-original），允许随案例公开展示。';
    default:
      return `授权范围：${rights}。请按创作者声明的范围使用，未另行授权不对外公开原片。`;
  }
}

/**
 * 生成与 examples/TEMPLATE.md 及 scripts/cases.ts 完全兼容的中文案例草稿。
 * 严格约束：
 * - 不含本机绝对路径或私人数据；
 * - 状态绝不因“截取/渲染成功”而自动标为“已复现”；
 * - 如实标注提示词来历，不把推导当成原文。
 */
export function generateCaseDraftMarkdown(record, extras = {}) {
  const clipDuration = Number((record.end - record.start).toFixed(3));
  const heading = record.title.includes('：')
    ? record.title.trim()
    : `${record.title.trim()}：${record.intent.trim()}`;

  const technique =
    extras.technique ||
    record.beats.map((b) => `${formatSeconds(b.at)} ${b.action}`).join('；');
  const beforeText =
    extras.before || `未应用“${record.title}”前，画面节奏或信息层次不够清晰，难以在短时间内达成目标效果。`;
  const afterText =
    extras.after || `${technique}，在 ${clipDuration} 秒内实现“${record.intent}”。`;
  const sourceRef =
    extras.sourceRef ||
    (record.caseId
      ? `自有剪辑作品（关联案例 ${record.caseId}，记录 ID：${record.id}，片段时长 ${clipDuration}s）`
      : `自有剪辑作品（记录 ID：${record.id}，片段时长 ${clipDuration}s）`);
  const status = /^https?:\/\//i.test(sourceRef) ? '参考' : '示意';
  const materials =
    extras.materials ||
    `按下方 ${Object.keys(record.variables).length || 1} 个变量准备对应自有画面、文案或动作素材；如涉及真实录屏或人像，先遮挡私人信息。`;
  const reviewText =
    extras.review ||
    `对照剪前与剪后在关键切点（如 ${record.beats
      .slice(0, 2)
      .map((b) => formatSeconds(b.at))
      .join('、')}）暂停回看：观众能否立刻感受到“${record.intent}”？`;

  const promptEvidence = extras.promptEvidence
    ? `；来源依据：${extras.promptEvidence}`
    : '';
  const originDesc = `${promptOriginLabel(record.prompt)}${promptEvidence}`;

  const sortedBeats = [...record.beats].sort((a, b) => a.at - b.at);
  const rows = sortedBeats.map((beat, idx) => {
    const segStart = beat.at;
    const segEnd = idx + 1 < sortedBeats.length ? sortedBeats[idx + 1].at : clipDuration;
    return `| ${escapeTableCell(`${formatSeconds(segStart)}–${formatSeconds(Math.max(segStart, segEnd))}`)} | ${escapeTableCell(`代表片段 ${record.video}`)} | ${escapeTableCell(beat.action)} |`;
  });

  const varLines = Object.entries(record.variables).map(
    ([k, v]) => `- \`{{${k}}}\` = 对应可替换内容（如“${v}”）`,
  );
  if (varLines.length === 0) {
    varLines.push('- `{{主体素材}}` = 对应画面或文字素材');
  }

  const testRecord =
    extras.testRecord ||
    `已完成代表片段截取、全片解码与关键帧抽帧核验（clipVerified=true，时长 ${clipDuration}s）；尚未用另一套真实素材套用提示词独立试剪（promptReproduced=false），按规范不标为“已复现”。`;

  return [
    `# ${heading}`,
    '',
    `- **预期效果** ${record.intent}`,
    `- **怎么剪** ${technique}`,
    `- **状态** ${status}`,
    `- **参考来源** ${sourceRef}`,
    `- **展示范围** ${displayScopeFromRights(record.rights)}`,
    `- **需要的素材** ${materials}`,
    '',
    '## 剪前与剪后',
    '',
    `- **剪前** ${beforeText}`,
    `- **剪后** ${afterText}`,
    '',
    '## 节奏与切点',
    '',
    `以下时间点以代表片段（\`${record.video}\`，时长 ${clipDuration}s）起点为 00:00 计。`,
    '',
    '| 成片时间 | 取自原素材 | 画面与声音 |',
    '| --- | --- | --- |',
    ...rows,
    '',
    '## 可复制提示词',
    '',
    `提示词来历：${originDesc}。请按自己的素材替换以下变量后试用。`,
    '',
    ...varLines,
    '',
    '```text',
    record.prompt.template.trim(),
    '```',
    '',
    '## 回看与实测',
    '',
    `- **怎么回看** ${reviewText}`,
    `- **实测记录** ${testRecord}`,
    '',
  ].join('\n');
}

/** 生成建议加入 README.md 索引表的一行。 */
export function buildReadmeIndexRow(record, extras = {}) {
  const targetSlug = record.caseId || record.id;
  const heading = record.title.includes('：')
    ? record.title.trim()
    : `${record.title.trim()}：${record.intent.trim()}`;
  const technique =
    extras.technique ||
    record.beats.map((b) => `${formatSeconds(b.at)} ${b.action}`).join('；');
  const statusLabel = record.caseId
    ? '既有案例补充候选（提示词未独立复现）'
    : '新剪法候选（示意，提示词未独立复现）';
  return `| [${escapeTableCell(heading)}](examples/${targetSlug}.md) | ${escapeTableCell(record.intent)} | ${escapeTableCell(technique)} | ${statusLabel} |`;
}
