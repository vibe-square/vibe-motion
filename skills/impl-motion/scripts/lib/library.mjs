import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const VARIABLE_RE = /\{\{\s*([^{}]+?)\s*\}\}/g;

/**
 * 判断一个目录是否是有效的 vibe-motion 灵感库根目录。
 */
export function isValidLibraryRoot(dirPath) {
  if (!dirPath || typeof dirPath !== 'string') return false;
  const full = resolve(dirPath);
  return (
    existsSync(join(full, 'README.md')) &&
    existsSync(join(full, 'examples')) &&
    existsSync(join(full, 'examples', 'TEMPLATE.md'))
  );
}

/**
 * 读取本机可选用户配置文件（~/.config/vibe-motion/config.json 或 ~/.vibe-motion.json）。
 */
function readLocalUserConfig() {
  const candidates = [
    join(homedir(), '.config', 'vibe-motion', 'config.json'),
    join(homedir(), '.vibe-motion.json'),
  ];
  for (const cfgPath of candidates) {
    if (!existsSync(cfgPath)) continue;
    try {
      const parsed = JSON.parse(readFileSync(cfgPath, 'utf8'));
      const libPath = parsed?.libraryPath || parsed?.repoPath || parsed?.vibeMotionPath;
      if (typeof libPath === 'string' && libPath.trim()) {
        return { path: libPath.trim(), source: `config:${cfgPath}` };
      }
    } catch {
      // 忽略损坏的外部配置文件，继续回退探测
    }
  }
  return null;
}

/**
 * 通过本机 Orca 登记的仓库列表定位 vibe-square/vibe-motion（不依赖硬编码分支路径）。
 */
function locateViaOrcaRegistry() {
  try {
    const out = execFileSync('orca', ['repo', 'list', '--json'], {
      encoding: 'utf8',
      timeout: 4000,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const parsed = JSON.parse(out);
    const repos = parsed?.result?.repos ?? parsed?.repos ?? [];
    if (!Array.isArray(repos)) return null;

    // 优先匹配 canonicalKey === github.com/vibe-square/vibe-motion
    const byCanonical = repos.find(
      (r) =>
        typeof r?.path === 'string' &&
        (r?.gitRemoteIdentity?.canonicalKey === 'github.com/vibe-square/vibe-motion' ||
          /vibe-square[/:]vibe-motion(?:\.git)?$/i.test(String(r?.gitRemoteIdentity?.remoteUrl ?? ''))),
    );
    if (byCanonical && isValidLibraryRoot(byCanonical.path)) {
      return { path: resolve(byCanonical.path), source: 'orca-registry' };
    }

    // 其次匹配 displayName === vibe-motion
    const byName = repos.find(
      (r) => typeof r?.path === 'string' && String(r?.displayName ?? '').toLowerCase() === 'vibe-motion',
    );
    if (byName && isValidLibraryRoot(byName.path)) {
      return { path: resolve(byName.path), source: 'orca-registry' };
    }
  } catch {
    // 非 Orca 环境或 orca 未运行时静默跳过
  }
  return null;
}

/**
 * 向上查找祖先目录是否为 vibe-motion 灵感库。
 */
function findLibraryAncestor(startDir) {
  let cur = resolve(startDir);
  for (let i = 0; i < 6; i++) {
    if (isValidLibraryRoot(cur)) return cur;
    const parent = dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return null;
}

/**
 * 定位本机 vibe-motion 灵感库根目录。
 * 优先级：
 * 1. 显式参数 explicitPath (--library)
 * 2. 环境变量 VIBE_MOTION_HOME / VIBE_MOTION_LIBRARY
 * 3. 本机配置文件 (~/.config/vibe-motion/config.json 或 ~/.vibe-motion.json)
 * 4. Orca 项目登记 (orca repo list --json)
 * 5. 当前工作目录或脚本所在目录的灵感库祖先目录
 */
export function locateLibrary(explicitPath) {
  if (explicitPath) {
    const resolved = resolve(explicitPath);
    if (!isValidLibraryRoot(resolved)) {
      throw new Error(`指定的灵感库目录无效（缺少 README.md 或 examples/TEMPLATE.md）: ${resolved}`);
    }
    return { path: resolved, source: 'explicit' };
  }

  const envPath = process.env.VIBE_MOTION_HOME || process.env.VIBE_MOTION_LIBRARY || process.env.VIBE_MOTION_LIB;
  if (envPath && isValidLibraryRoot(envPath)) {
    return { path: resolve(envPath), source: 'env' };
  }

  const cfg = readLocalUserConfig();
  if (cfg && isValidLibraryRoot(cfg.path)) {
    return { path: resolve(cfg.path), source: cfg.source };
  }

  const orca = locateViaOrcaRegistry();
  if (orca) return orca;

  const cwdAncestor = findLibraryAncestor(process.cwd());
  if (cwdAncestor) {
    return { path: cwdAncestor, source: 'cwd-ancestor' };
  }

  const scriptAncestor = findLibraryAncestor(__dirname);
  if (scriptAncestor) {
    return { path: scriptAncestor, source: 'skill-ancestor' };
  }

  return null;
}

/**
 * 优先复用仓库内置 scripts/cases.ts 与 src/lib/prompt.ts；若运行环境不支持直接 import .ts，则回退内置纯 JS 解析器。
 */
async function tryLoadRepoTools(libraryRoot) {
  try {
    const casesModUrl = pathToFileURL(join(libraryRoot, 'scripts', 'cases.ts')).href;
    const promptModUrl = pathToFileURL(join(libraryRoot, 'src', 'lib', 'prompt.ts')).href;
    const [casesMod, promptMod] = await Promise.all([import(casesModUrl), import(promptModUrl)]);
    if (typeof casesMod.parseLibrary === 'function' && typeof casesMod.attachDemoManifest === 'function') {
      return {
        parseLibrary: casesMod.parseLibrary,
        parseCaseFile: casesMod.parseCaseFile ?? fallbackParseCaseFile,
        attachDemoManifest: casesMod.attachDemoManifest,
        resolvePrompt: promptMod.resolvePrompt ?? fallbackResolvePrompt,
        extractVariableNames: promptMod.extractVariableNames ?? fallbackExtractVariableNames,
        source: 'repo-scripts',
      };
    }
  } catch {
    // 兼容旧版 Node 或最小化库目录，走内置解析器
  }
  return {
    parseLibrary: fallbackParseLibrary,
    attachDemoManifest: fallbackAttachDemoManifest,
    resolvePrompt: fallbackResolvePrompt,
    extractVariableNames: fallbackExtractVariableNames,
    source: 'builtin-fallback',
  };
}

export function fallbackResolvePrompt(template, values = {}) {
  const remaining = new Set();
  const text = String(template || '').replace(VARIABLE_RE, (match, rawName) => {
    const name = rawName.trim();
    const value = typeof values[name] === 'string' ? values[name].trim() : '';
    if (!value) {
      remaining.add(name);
      return match;
    }
    return value;
  });
  return { text, remaining: [...remaining] };
}

export function fallbackExtractVariableNames(template) {
  const names = [];
  for (const match of String(template || '').matchAll(VARIABLE_RE)) {
    const name = match[1].trim();
    if (!names.includes(name)) names.push(name);
  }
  return names;
}

function fallbackParseCaseFile(fileName, markdown, order) {
  const id = fileName.replace(/\.md$/i, '');
  const lines = markdown.replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '').split('\n');
  const head = [];
  const sections = new Map();
  let cur = null;
  for (const line of lines) {
    const m = /^##\s+(.+?)\s*$/.exec(line);
    if (m) {
      cur = [];
      sections.set(m[1].trim(), cur);
    } else if (cur) {
      cur.push(line);
    } else {
      head.push(line);
    }
  }
  const readBullets = (arr) => {
    const out = [];
    for (const l of arr) {
      const m = /^-\s+\*\*(.+?)\*\*\s*(.*)$/.exec(l.trim());
      if (m) out.push([m[1].trim(), m[2].trim()]);
    }
    return out;
  };
  const field = (bullets, label) => bullets.find(([k]) => k === label)?.[1] ?? '';
  const titleLine = head.find((l) => /^#\s+/.test(l));
  const title = titleLine ? titleLine.replace(/^#\s+/, '').trim() : id;
  const colon = title.indexOf('：');
  const shortTitle = colon >= 0 ? title.slice(0, colon).trim() : title.replace(/[？?]\s*$/, '').trim();
  const problem = colon >= 0 ? title.slice(colon + 1).trim() : '';
  const headBullets = readBullets(head);
  const beforeAfter = readBullets(sections.get('剪前与剪后') ?? []);
  const beforePair = beforeAfter.find(([l]) => l.startsWith('剪前'));
  const afterPair = beforeAfter.find(([l]) => l.startsWith('剪后'));

  const timelineLines = sections.get('节奏与切点') ?? [];
  const rows = [];
  let seenSep = false;
  for (const l of timelineLines) {
    const t = l.trim();
    if (!t.startsWith('|')) continue;
    if (/^\|?[\s:|-]+\|?$/.test(t) && t.includes('-')) {
      seenSep = true;
      continue;
    }
    if (!seenSep) continue;
    const cells = t.replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
    rows.push({ time: cells[0] ?? '', source: cells[1] ?? '', action: cells[2] ?? '' });
  }

  const promptLines = sections.get('可复制提示词') ?? [];
  const variables = [];
  const codeLines = [];
  let inFence = false;
  for (const l of promptLines) {
    if (/^\s*```/.test(l)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) {
      codeLines.push(l);
      continue;
    }
    const vm = /^-\s+`\{\{\s*([^{}]+?)\s*\}\}`\s*=\s*(.+)$/.exec(l.trim());
    if (vm) {
      const description = vm[2].trim();
      const ex = /如\s*[“"]([^”"]+)[”"]/.exec(description);
      variables.push({ name: vm[1].trim(), description, example: ex ? ex[1] : undefined });
    }
  }
  const reviewBullets = readBullets(sections.get('回看与实测') ?? []);
  const statusRaw = field(headBullets, '状态');
  const status = ['示意', '参考', '已复现'].includes(statusRaw) ? statusRaw : '示意';

  return {
    id,
    order,
    title,
    shortTitle,
    problem,
    expectedEffect: field(headBullets, '预期效果'),
    technique: field(headBullets, '怎么剪'),
    status,
    source: { kind: 'text', note: field(headBullets, '参考来源') },
    displayScope: field(headBullets, '展示范围'),
    materials: field(headBullets, '需要的素材'),
    before: { label: beforePair?.[0] ?? '剪前', text: beforePair?.[1] ?? '' },
    after: { label: afterPair?.[0] ?? '剪后', text: afterPair?.[1] ?? '' },
    timelineIntro: '',
    timeline: rows,
    promptIntro: '',
    promptTemplate: codeLines.join('\n').trim(),
    variables,
    review: field(reviewBullets, '怎么回看'),
    testRecord: field(reviewBullets, '实测记录'),
    contributors: [],
    demos: [],
  };
}

function fallbackParseLibrary(readme, files) {
  const ordered = [];
  const linkRe = /\]\(examples\/([A-Za-z0-9_-]+)\.md\)/g;
  let m;
  while ((m = linkRe.exec(readme))) {
    if (!ordered.includes(m[1])) ordered.push(m[1]);
  }
  const contents = new Map(
    files
      .filter((f) => f.name.endsWith('.md') && f.name !== 'TEMPLATE.md')
      .map((f) => [f.name.replace(/\.md$/i, ''), f.content]),
  );
  const out = [];
  let order = 1;
  for (const id of ordered) {
    const c = contents.get(id);
    if (c === undefined) continue;
    out.push(fallbackParseCaseFile(`${id}.md`, c, order++));
    contents.delete(id);
  }
  for (const id of [...contents.keys()].sort()) {
    out.push(fallbackParseCaseFile(`${id}.md`, contents.get(id), order++));
  }
  return out;
}

function fallbackAttachDemoManifest(records, manifest) {
  if (!manifest || !Array.isArray(manifest.items)) return records.map((r) => ({ ...r }));
  const map = new Map();
  for (const item of manifest.items) {
    if (item?.caseId && item?.verification?.renderPassed && item?.verification?.variantPassed) {
      map.set(item.caseId, item);
    }
  }
  return records.map((r) => (map.has(r.id) ? { ...r, demo: map.get(r.id) } : { ...r }));
}

/**
 * 解析本机持久灵感库目录（与 motion-collect 共用，完全独立于 Git 仓库与临时构建目录）。
 */
export function resolveLocalStoreDir(explicitDir = null) {
  if (explicitDir && String(explicitDir).trim()) return resolve(String(explicitDir).trim());
  if (process.env.VIBE_MOTION_LOCAL_STORE && process.env.VIBE_MOTION_LOCAL_STORE.trim()) {
    return resolve(process.env.VIBE_MOTION_LOCAL_STORE.trim());
  }
  return join(homedir(), '.local', 'share', 'vibe-motion', 'local-library');
}

function loadLocalStoreCases({ localStoreDir = null, parseCaseFileFn = fallbackParseCaseFile, baseOrderStart = 26 } = {}) {
  const storeRoot = resolveLocalStoreDir(localStoreDir);
  const indexPath = join(storeRoot, 'index.json');
  if (!existsSync(indexPath)) return [];
  let indexData;
  try {
    indexData = JSON.parse(readFileSync(indexPath, 'utf8'));
  } catch {
    return [];
  }
  if (!Array.isArray(indexData?.entries)) return [];

  const out = [];
  let order = baseOrderStart;
  for (const entry of indexData.entries) {
    const id = typeof entry?.id === 'string' ? entry.id.trim() : '';
    if (!id || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(id)) continue;
    const pkgDir = join(storeRoot, 'packages', id);
    const motionPath = join(pkgDir, 'motion.json');
    if (!existsSync(motionPath)) continue;
    let motion;
    try {
      motion = JSON.parse(readFileSync(motionPath, 'utf8'));
    } catch {
      continue;
    }
    const draftPath = join(pkgDir, 'case-draft.md');
    let parsed = null;
    if (existsSync(draftPath)) {
      try {
        parsed = parseCaseFileFn(`${id}.md`, readFileSync(draftPath, 'utf8'), order);
      } catch {
        parsed = null;
      }
    }
    const vars = Object.entries(motion.variables ?? {}).map(([name, val]) => ({
      name,
      description: `示例：${val}`,
      example: String(val),
    }));
    const title = parsed?.title || (String(motion.title || id).includes('：') ? motion.title : `${motion.title || id}：${motion.intent || ''}`);
    const colon = title.indexOf('：');
    const shortTitle = parsed?.shortTitle || (colon >= 0 ? title.slice(0, colon).trim() : String(motion.title || id));
    const problem = parsed?.problem || (colon >= 0 ? title.slice(colon + 1).trim() : String(motion.intent || ''));
    const duration = Number(entry.duration ?? (motion.end - motion.start) ?? 0);

    out.push({
      id,
      order: order++,
      title,
      shortTitle,
      problem,
      expectedEffect: parsed?.expectedEffect || motion.intent || '',
      technique: parsed?.technique || motion.technique || '',
      status: parsed?.status || '示意',
      source: parsed?.source || { kind: 'text', note: motion.sourceRef || `本机持久收录（${id}）` },
      displayScope: parsed?.displayScope || `仅本机留存（${motion.rights || 'local-only'}）`,
      materials: parsed?.materials || `按下方 ${vars.length} 个变量准备对应自有素材。`,
      before: parsed?.before || { label: '剪前', text: motion.before || '' },
      after: parsed?.after || { label: '剪后', text: motion.after || '' },
      timelineIntro: parsed?.timelineIntro || '',
      timeline: parsed?.timeline ?? [],
      promptIntro: parsed?.promptIntro || '',
      promptTemplate: parsed?.promptTemplate || motion.prompt?.template || '',
      variables: parsed?.variables && parsed.variables.length > 0 ? parsed.variables : vars,
      review: parsed?.review || motion.review || '',
      testRecord: parsed?.testRecord || motion.verification?.note || '',
      contributors: [],
      demos: [],
      demo: {
        id,
        caseId: motion.caseId || id,
        duration,
        defaults: { ...(motion.variables ?? {}) },
        beats: Array.isArray(motion.beats) ? motion.beats : [],
      },
      localOnly: true,
      rights: motion.rights || 'local-only',
      localMotionPath: motionPath,
    });
  }
  return out;
}

/**
 * 加载灵感库全部案例（含本机持久收录库）与可选 Demo 清单（不依赖前端服务在线）。
 */
export async function loadLibrary(explicitPath, options = {}) {
  const located = locateLibrary(explicitPath);
  if (!located) {
    throw new Error(
      '未能自动定位 vibe-motion 灵感库。请通过 --library <路径> 指定，或设置环境变量 VIBE_MOTION_HOME，或在 Orca 中登记 vibe-square/vibe-motion 仓库。',
    );
  }
  const root = located.path;
  const tools = await tryLoadRepoTools(root);
  const readme = readFileSync(join(root, 'README.md'), 'utf8');
  const examplesDir = join(root, 'examples');
  const files = readdirSync(examplesDir)
    .filter((name) => name.endsWith('.md'))
    .sort()
    .map((name) => ({ name, content: readFileSync(join(examplesDir, name), 'utf8') }));

  const baseRecords = tools.parseLibrary(readme, files);
  const manifestPath = join(root, 'public', 'demos', 'manifest.json');
  let manifest = null;
  if (existsSync(manifestPath)) {
    try {
      manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    } catch {
      manifest = null;
    }
  }
  const repoCases = tools.attachDemoManifest(baseRecords, manifest);
  const cases = [...repoCases];
  const seen = new Set(cases.map((c) => c.id));
  const localCases = loadLocalStoreCases({
    localStoreDir: options.localStoreDir ?? null,
    parseCaseFileFn: tools.parseCaseFile ?? fallbackParseCaseFile,
    baseOrderStart: cases.length + 1,
  });
  let localCaseCount = 0;
  for (const lc of localCases) {
    if (!seen.has(lc.id)) {
      seen.add(lc.id);
      cases.push(lc);
      localCaseCount++;
    }
  }

  return {
    root,
    source: located.source,
    parserSource: tools.source,
    cases,
    repoCaseCount: repoCases.length,
    localCaseCount,
    resolvePrompt: tools.resolvePrompt,
    extractVariableNames: tools.extractVariableNames,
  };
}

/**
 * 从案例 ID、门户详情链接 (#/case/id, ?case=id) 或 examples/id.md 路径提取 caseId。
 */
export function extractCaseIdFromRef(ref) {
  if (typeof ref !== 'string') return null;
  const trimmed = ref.trim();
  if (!trimmed) return null;

  // 门户详情链接：http://127.0.0.1:4181/#/case/diagonal-dual-compare 或 ?case=...
  const hashMatch = /#\/?case\/([A-Za-z0-9_-]+)/i.exec(trimmed);
  if (hashMatch) return hashMatch[1];

  const queryMatch = /[?&#]case=([A-Za-z0-9_-]+)/i.exec(trimmed);
  if (queryMatch) return queryMatch[1];

  // Markdown 路径：examples/diagonal-dual-compare.md
  const mdMatch = /(?:^|[\\/])examples[\\/]([A-Za-z0-9_-]+)\.md$/i.exec(trimmed);
  if (mdMatch) return mdMatch[1];

  // 纯 caseId
  if (/^[a-z0-9][a-z0-9_-]{1,63}$/i.test(trimmed)) return trimmed;
  return null;
}

function normalizeSearchText(str) {
  return String(str || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u3000\s]+/g, ' ')
    .trim();
}

function extractSearchUnits(query) {
  const norm = normalizeSearchText(query);
  const stopWords = new Set([
    '用灵感库',
    '灵感库',
    '里的',
    '把这',
    '这两',
    '做成',
    '一段',
    '一个',
    '怎么',
    '如何',
    '可以',
    '帮我',
    '我想',
    '想要',
    '给我',
    '视频',
    '片段',
    '剪辑',
    '效果',
    '的',
    '把',
    '和',
    '与',
    '在',
    '从',
    '到',
    '让',
    '是',
    '了',
  ]);

  const words = norm
    .split(/[\s,，。！？?!、；;：:（）()《》【】\[\]"'“”‘’/\\|+-]+/)
    .filter((w) => w.length > 0 && !stopWords.has(w));

  const bigrams = [];
  for (const w of words) {
    if (/^[a-z0-9_-]+$/.test(w)) {
      if (w.length >= 2) bigrams.push(w);
    } else {
      // 中文按 2-gram 与 3-gram 切分，覆盖自然语言整句提问
      const chars = [...w];
      if (chars.length <= 2) {
        if (!stopWords.has(w)) bigrams.push(w);
      } else {
        for (let i = 0; i < chars.length - 1; i++) {
          const bg = chars[i] + chars[i + 1];
          if (!stopWords.has(bg)) bigrams.push(bg);
        }
        for (let i = 0; i < chars.length - 2; i++) {
          bigrams.push(chars[i] + chars[i + 1] + chars[i + 2]);
        }
      }
    }
  }
  return {
    norm,
    words: [...new Set(words)],
    grams: [...new Set(bigrams)],
  };
}

/**
 * 支持自然语言按剪辑问题、手法、预期效果检索案例，并返回按相关度排序的候选列表。
 */
export function searchCases(cases, query, options = {}) {
  const scope = options.scope || 'all';
  const limit = options.limit || 5;
  const trimmed = String(query || '').trim();
  if (!trimmed) {
    return cases.slice(0, limit).map((c) => ({ record: c, score: 1, matchedBy: 'index' }));
  }

  // 1. 精确 ID 或详情链接直接命中
  const refId = extractCaseIdFromRef(trimmed);
  if (refId) {
    const exact = cases.find((c) => c.id.toLowerCase() === refId.toLowerCase());
    if (exact) {
      return [{ record: exact, score: 1000, matchedBy: 'exact-id' }];
    }
  }

  // 2. 自然语言语义词元 + 中文 2/3-gram 加权评分
  const { norm, words, grams } = extractSearchUnits(trimmed);
  const scored = [];

  for (const c of cases) {
    const fields = {
      id: normalizeSearchText(c.id),
      shortTitle: normalizeSearchText(c.shortTitle),
      problem: normalizeSearchText(`${c.problem} ${c.before?.text ?? ''}`),
      technique: normalizeSearchText(
        `${c.technique} ${c.after?.text ?? ''} ${(c.timeline ?? []).map((r) => r.action).join(' ')}`,
      ),
      effect: normalizeSearchText(`${c.expectedEffect} ${c.after?.text ?? ''}`),
      extra: normalizeSearchText(
        `${c.materials} ${c.promptTemplate} ${(c.variables ?? []).map((v) => `${v.name} ${v.description}`).join(' ')}`,
      ),
    };

    let weightedFields;
    if (scope === 'problem') {
      weightedFields = [
        [fields.shortTitle, 3],
        [fields.problem, 5],
      ];
    } else if (scope === 'technique') {
      weightedFields = [
        [fields.shortTitle, 4],
        [fields.technique, 5],
      ];
    } else if (scope === 'effect') {
      weightedFields = [
        [fields.shortTitle, 3],
        [fields.effect, 5],
      ];
    } else {
      weightedFields = [
        [fields.id, 6],
        [fields.shortTitle, 5],
        [fields.problem, 3.5],
        [fields.technique, 3.5],
        [fields.effect, 3],
        [fields.extra, 1.2],
      ];
    }

    let score = 0;
    const matchedTerms = new Set();

    // 完整子串加分
    if (norm.length >= 2) {
      if (fields.shortTitle.includes(norm)) score += 40;
      if (fields.technique.includes(norm) || fields.problem.includes(norm)) score += 25;
    }

    for (const w of words) {
      for (const [text, weight] of weightedFields) {
        if (text.includes(w)) {
          score += weight * (w.length >= 4 ? 4 : 2.5);
          matchedTerms.add(w);
        }
      }
    }

    for (const g of grams) {
      const gramBonus = g.length >= 3 ? 2.2 : 1.0;
      for (const [text, weight] of weightedFields) {
        if (text.includes(g)) {
          score += weight * gramBonus;
          matchedTerms.add(g);
        }
      }
    }

    if (score > 0) {
      scored.push({
        record: c,
        score: Math.round(score * 10) / 10,
        matchedBy: 'semantic-rank',
        matchedTerms: [...matchedTerms].slice(0, 8),
      });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.record.order - b.record.order);
  return scored.slice(0, limit);
}

/**
 * 从案例记录提取节拍列表（优先 demo.beats，其次解析 timeline 表格时间）。
 */
export function extractCaseBeats(record) {
  if (record?.demo?.beats && Array.isArray(record.demo.beats) && record.demo.beats.length > 0) {
    return record.demo.beats.map((b) => ({
      at: Number(b.at) || 0,
      action: String(b.action || '').trim(),
    }));
  }
  const rows = record?.timeline ?? [];
  const beats = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const m = /(\d{1,2}):(\d{2}(?:\.\d+)?)/.exec(String(row.time || ''));
    const at = m ? Number(m[1]) * 60 + Number(m[2]) : i * 2;
    beats.push({
      at: Math.round(at * 100) / 100,
      action: String(row.action || row.source || `阶段 ${i + 1}`).trim(),
    });
  }
  if (beats.length === 0) {
    beats.push({ at: 0, action: record?.technique || '按案例节奏展开' });
  }
  return beats;
}

/**
 * 提取案例的默认变量表（优先 demo.defaults，其次从变量说明提取示例值）。
 */
export function extractCaseDefaults(record) {
  const out = {};
  if (record?.demo?.defaults && typeof record.demo.defaults === 'object') {
    for (const [k, v] of Object.entries(record.demo.defaults)) {
      if (typeof v === 'string') out[k] = v;
    }
  }
  for (const v of record?.variables ?? []) {
    if (!out[v.name] && v.example) out[v.name] = v.example;
  }
  return out;
}
