import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import {
  deduplicateCatalog,
  loadCatalog,
// @ts-expect-error untyped ESM skill module
} from '../skills/motion-search/scripts/lib/catalog.mjs';
import {
  searchEditingOptions,
// @ts-expect-error untyped ESM skill module
} from '../skills/motion-search/scripts/lib/search.mjs';

const execFileAsync = promisify(execFile);
const REPO_ROOT = new URL('..', import.meta.url).pathname;
const SEARCH_CLI = join(REPO_ROOT, 'skills', 'motion-search', 'scripts', 'motion-search.mjs');
const IMPL_CLI = join(REPO_ROOT, 'skills', 'impl-motion', 'scripts', 'impl_motion.mjs');

async function generateSyntheticClip(
  outPath: string,
  { color = '0x1d4ed8', boxColor = '0xfacc15', duration = 8 },
): Promise<void> {
  await execFileAsync(
    'ffmpeg',
    [
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      `color=c=${color}:s=640x360:r=30:d=${duration}`,
      '-vf',
      `drawbox=x='40+460*t/${duration}':y=90:w=96:h=96:color=${boxColor}:t=fill`,
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
      '-an',
      outPath,
    ],
    { timeout: 30000 },
  );
}

function snapshotDirTree(rootDir: string): string[] {
  const out: string[] = [];
  function walk(dir: string, rel = '') {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = join(dir, entry.name);
      const r = rel ? `${rel}/${entry.name}` : entry.name;
      const st = statSync(full);
      out.push(`${r}|${entry.isDirectory() ? 'D' : 'F'}|${st.size}|${Math.round(st.mtimeMs)}`);
      if (entry.isDirectory()) walk(full, r);
    }
  }
  walk(rootDir);
  return out;
}

function createMockLocalStore(baseDir: string): string {
  const storeDir = join(baseDir, 'mock-local-store');
  const pkg1 = join(storeDir, 'packages', 'local-three-draft-rhythm');
  const pkg2 = join(storeDir, 'packages', 'local-three-draft-copy');
  const pkg3 = join(storeDir, 'packages', 'local-three-draft-clipdup');
  const pkg4 = join(storeDir, 'packages', 'diagonal-dual-compare');
  for (const d of [pkg1, pkg2, pkg3, pkg4]) mkdirSync(d, { recursive: true });

  const makeMotion = (id: string, overrides: Record<string, unknown> = {}) => ({
    schemaVersion: 1,
    id,
    caseId: null,
    title: '三版改稿撕页推进：口播复盘多次修改怎么一眼看清演进',
    intent: '用三张撕页感标题卡把三次改稿的删减逻辑压进 6 秒',
    technique: '00:00 抛痛点；00:02 划掉初稿；00:04 亮出终稿结论',
    video: 'clip.mp4',
    start: 0,
    end: 6,
    prompt: {
      original: null,
      template: '按三轮改稿 {{第一版}} -> {{第二版}} -> {{终稿}} 推进展示',
      origin: 'derived',
    },
    variables: { 第一版: '铺垫过长', 第二版: '砍掉一半', 终稿: '第一句给结果' },
    beats: [
      { at: 0, action: '抛出初稿痛点' },
      { at: 2, action: '划掉冗长铺垫进入第二版' },
      { at: 4, action: '定格终稿核心结论' },
    ],
    assets: [],
    rights: 'local-only',
    parentId: null,
    ...overrides,
  });

  writeFileSync(join(pkg1, 'motion.json'), JSON.stringify(makeMotion('local-three-draft-rhythm'), null, 2));
  writeFileSync(join(pkg2, 'motion.json'), JSON.stringify(makeMotion('local-three-draft-copy'), null, 2));
  writeFileSync(join(pkg3, 'motion.json'), JSON.stringify(makeMotion('local-three-draft-clipdup'), null, 2));
  writeFileSync(
    join(pkg4, 'motion.json'),
    JSON.stringify(makeMotion('diagonal-dual-compare', { caseId: 'diagonal-dual-compare', title: '重复 ID 案例' }), null, 2),
  );

  writeFileSync(
    join(storeDir, 'index.json'),
    JSON.stringify(
      {
        version: 1,
        entries: [
          {
            id: 'local-three-draft-rhythm',
            duration: 6,
            contentSha256: 'sha-content-unique-001',
            clipSha256: 'sha-clip-unique-001',
          },
          {
            id: 'local-three-draft-copy',
            duration: 6,
            contentSha256: 'sha-content-unique-001',
            clipSha256: 'sha-clip-other-002',
          },
          {
            id: 'local-three-draft-clipdup',
            duration: 6,
            contentSha256: 'sha-content-other-003',
            clipSha256: 'sha-clip-unique-001',
          },
          {
            id: 'diagonal-dual-compare',
            duration: 6,
            contentSha256: 'sha-content-dup-id-004',
            clipSha256: 'sha-clip-dup-id-004',
          },
        ],
      },
      null,
      2,
    ),
  );
  return storeDir;
}

test('技能目录完整且包含有效 SKILL.md、openai.yaml 与参考文档', () => {
  const skillRoot = join(REPO_ROOT, 'skills', 'motion-search');
  assert.ok(existsSync(join(skillRoot, 'SKILL.md')));
  assert.ok(existsSync(join(skillRoot, 'agents', 'openai.yaml')));
  assert.ok(existsSync(join(skillRoot, 'references', 'examples-zh.md')));
  assert.ok(existsSync(join(skillRoot, 'references', 'handoff-contract.md')));
  assert.ok(existsSync(SEARCH_CLI));

  const skillMd = readFileSync(join(skillRoot, 'SKILL.md'), 'utf8');
  assert.match(skillMd, /^---\nname:\s*motion-search\n/);
  assert.match(skillMd, /原创建议/);
  assert.match(skillMd, /impl-motion/);
});

test('两种不同情境（口播讲三次改稿 vs 两版录屏横评）返回明显不同的跨家族候选且诚实标注可渲染性', async () => {
  const catalog = await loadCatalog({
    libraryPath: REPO_ROOT,
    includeLocalStore: false,
    noOrca: true,
  });
  assert.equal(catalog.libraryStatus, 'builtin-only');
  assert.ok(catalog.builtinCount >= 25);

  const talkRes = searchEditingOptions(catalog, {
    query: '单机位口播讲三次改稿过程，一镜到底太闷没有顿挫感，想让观众记住每次改了什么',
    assets: 'talking-head',
    aspect: '9:16',
  });
  const compareRes = searchEditingOptions(catalog, {
    query: '旧版和新版导出流程的两版横屏录屏横评，想不裁画面一眼看出速度和稳定性差距',
    assets: 'two-screen-clips',
    aspect: '9:16',
  });

  const talkTop3 = talkRes.candidates.slice(0, 3);
  const compareTop3 = compareRes.candidates.slice(0, 3);
  assert.equal(talkTop3.length, 3);
  assert.equal(compareTop3.length, 3);

  // 两组结果绝不是同一套
  assert.notDeepEqual(
    talkTop3.map((c: { id: string }) => c.id),
    compareTop3.map((c: { id: string }) => c.id),
  );
  // 各自前 3 名来自不同剪法家族
  assert.equal(new Set(talkTop3.map((c: { family: string }) => c.family)).size, 3);
  assert.equal(new Set(compareTop3.map((c: { family: string }) => c.family)).size, 3);

  // 两版录屏横评命中斜对角双窗且可直接渲染；缺少讲解者时画中画必须标不可直接渲染
  const diag = compareRes.candidates.find((c: { id: string }) => c.id === 'diagonal-dual-compare');
  assert.ok(diag);
  assert.equal(diag.directRenderable, true);
  assert.equal(diag.assetFit, 'ready');

  const pip = compareRes.candidates.find((c: { id: string }) => c.id === 'corner-pip-walkthrough');
  if (pip) {
    assert.equal(pip.directRenderable, false);
    assert.match(String(pip.missingSummary), /口播|speaker/);
  }

  // 宿主图形动效（如时间轴压缩展开）绝不标为可直接渲染
  const timelineCase = talkRes.candidates.find((c: { id: string }) => c.id === 'timeline-compress-expand');
  if (timelineCase) {
    assert.equal(timelineCase.directRenderable, false);
    assert.equal(timelineCase.assetFit, 'host-tool-required');
  }

  // “换一组”排除已展示案例
  const excludedIds = talkTop3.map((c: { id: string }) => c.id);
  const nextBatch = searchEditingOptions(catalog, {
    query: '单机位口播讲三次改稿过程，一镜到底太闷没有顿挫感，想让观众记住每次改了什么',
    assets: 'talking-head',
    aspect: '9:16',
    excludeIds: excludedIds,
  });
  for (const cand of nextBatch.candidates) {
    assert.ok(!excludedIds.includes(cand.id), `excluded case ${cand.id} should not appear in next batch`);
  }
});

test('能从外部工程检索本机授权收录、同一来源去重且不泄露本机绝对路径', async () => {
  const tmpRoot = mkdtempSync(join(tmpdir(), 'motion-search-local-'));
  const externalProject = join(tmpRoot, 'external-project');
  mkdirSync(externalProject, { recursive: true });
  try {
    const mockStore = createMockLocalStore(tmpRoot);
    const { stdout } = await execFileAsync(
      'node',
      [
        SEARCH_CLI,
        'search',
        '口播复盘三次改稿，用撕页推进看清删减逻辑',
        '--assets',
        'talking-head',
        '--library',
        REPO_ROOT,
        '--local-store',
        mockStore,
        '--no-orca',
      ],
      { cwd: externalProject, timeout: 15000 },
    );

    const data = JSON.parse(stdout);
    assert.equal(data.ok, true);
    assert.equal(data.readOnly, true);
    assert.equal(data.libraryStatus, 'builtin+local');
    assert.equal(data.counts.localStore, 1);
    assert.equal(data.counts.deduped, 3);

    const localHit = data.candidates.find((c: { id: string }) => c.id === 'local-three-draft-rhythm');
    assert.ok(localHit, 'should retrieve unique local-store case');
    assert.equal(localHit.origin, 'local-store');
    assert.equal(localHit.localOnly, true);

    // 去重验证：重复 ID / contentSha256 / clipSha256 均不重复出现
    assert.ok(!data.candidates.some((c: { id: string }) => c.id === 'local-three-draft-copy'));
    assert.ok(!data.candidates.some((c: { id: string }) => c.id === 'local-three-draft-clipdup'));

    // 隐私边界：输出 JSON 不含本机存储目录路径
    assert.ok(!stdout.includes(mockStore), 'output must not leak local store absolute path');
    assert.ok(!stdout.includes(tmpRoot), 'output must not leak temp root absolute path');
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('同外部原片链接去重逻辑有效且区分不同时间戳', () => {
  const { records, deduped } = deduplicateCatalog([
    { id: 'a', origin: 'builtin', source: { kind: 'external', url: 'https://www.youtube.com/watch?v=abc&t=10s', timeRange: '00:10–00:15' } },
    { id: 'b', origin: 'local-store', source: { kind: 'external', url: 'https://youtube.com/watch?v=abc&t=10s', timeRange: '00:10–00:15' } },
    { id: 'c', origin: 'builtin', source: { kind: 'external', url: 'https://youtube.com/watch?v=abc&t=40s', timeRange: '00:40–00:46' } },
  ]);
  assert.deepEqual(
    records.map((r: { id: string }) => r.id),
    ['a', 'c'],
  );
  assert.equal(deduped.length, 1);
  assert.equal(deduped[0].reason, 'duplicate-source-url');
});

test('无时间码纯文稿、库离线、无关片段与不足三条命中均处理正确', async () => {
  const tmpRoot = mkdtempSync(join(tmpdir(), 'motion-search-edge-'));
  try {
    // 1. 纯文稿无时间码 inspect-segment
    const scriptFile = join(tmpRoot, 'script.md');
    writeFileSync(
      scriptFile,
      [
        '上一段我们刚聊完为什么旧版留存低。',
        '第一版我把背景讲了二十秒，观众直接划走。',
        '第二版我删掉了一半铺垫，但重点还是不够尖。',
        '第三版干脆第一句先亮结果，留存立刻翻倍。',
        '下一段我们看后台完整曲线。',
      ].join('\n'),
      'utf8',
    );
    const { stdout: segOut } = await execFileAsync(
      'node',
      [SEARCH_CLI, 'inspect-segment', '--script', scriptFile, '--lines', '2-4'],
      { cwd: tmpRoot, timeout: 10000 },
    );
    const seg = JSON.parse(segOut);
    assert.equal(seg.ok, true);
    assert.equal(seg.readOnly, true);
    assert.equal(seg.hasTimecodes, false);
    assert.equal(seg.sentenceAnchors.length, 3);
    assert.match(seg.beforeContext, /旧版留存低/);
    assert.match(seg.afterContext, /后台完整曲线/);
    assert.ok(seg.estimatedDuration > 3);

    // 2. 纯文稿（script-only）检索：所有候选都不可标为可直接渲染
    const { stdout: textOnlyOut } = await execFileAsync(
      'node',
      [
        SEARCH_CLI,
        'search',
        '口播讲三次改稿，需要顿挫感和前后对照',
        '--assets',
        'script-only',
        '--library',
        REPO_ROOT,
        '--no-local-store',
        '--no-orca',
      ],
      { cwd: tmpRoot, timeout: 10000 },
    );
    const textOnly = JSON.parse(textOnlyOut);
    assert.equal(textOnly.ok, true);
    assert.ok(textOnly.candidates.length >= 3);
    for (const c of textOnly.candidates) {
      assert.equal(c.directRenderable, false, `${c.id} must not be directRenderable with script-only`);
      assert.ok(c.missingSummary, `${c.id} should explain missing video assets`);
    }

    // 3. 库离线降级（不依赖 4181 或本地库在线）
    const { stdout: offlineOut } = await execFileAsync(
      'node',
      [SEARCH_CLI, 'search', '这一段怎么剪出反差感', '--offline'],
      { cwd: tmpRoot, timeout: 10000 },
    );
    const offline = JSON.parse(offlineOut);
    assert.equal(offline.ok, true);
    assert.equal(offline.libraryStatus, 'offline');
    assert.equal(offline.candidates.length, 0);
    assert.equal(offline.coverage.needsOriginalSuggestions, 3);
    assert.match(offline.coverage.advisory, /原创建议/);

    // 4. 无关片段：不强塞无关案例，要求用原创建议
    const { stdout: irrelOut } = await execFileAsync(
      'node',
      [
        SEARCH_CLI,
        'search',
        '雨滴落在荷叶上的纯自然环境音冥想空镜，不加字也不做产品演示',
        '--assets',
        'single-video',
        '--library',
        REPO_ROOT,
        '--no-local-store',
        '--no-orca',
      ],
      { cwd: tmpRoot, timeout: 10000 },
    );
    const irrel = JSON.parse(irrelOut);
    assert.equal(irrel.ok, true);
    assert.equal(irrel.coverage.matchedRelevantCount, 0);
    assert.equal(irrel.coverage.needsOriginalSuggestions, 3);

    // 5. 不足三条命中：构造仅 1 条有效案例的微型目录，验证 shortfall === 2
    const tinyCatalog = {
      libraryStatus: 'builtin-only',
      totalCount: 1,
      builtinCount: 1,
      localCount: 0,
      dedupedCount: 0,
      records: [
        {
          id: 'point-first',
          order: 1,
          origin: 'builtin',
          localOnly: false,
          linkedCaseId: 'point-first',
          shortTitle: '开头绕太久，怎么更快说到重点',
          title: '开头绕太久，怎么更快说到重点？',
          problem: '开头绕太久',
          expectedEffect: '听完第一句就知道接下来要做什么',
          technique: '先说观点，再切到操作画面',
          status: '示意',
          materials: '一段口播',
          before: { text: '开头铺垫太长' },
          after: { text: '先说重点' },
          beats: [{ at: 0, action: '先抛观点' }],
          variables: [],
          defaults: {},
          review: '',
          reviewLinks: [],
          family: 'structure-narrative',
          familyLabel: '叙事结构重排',
          implMotionEngine: 'beat-sequence',
          executionCapability: 'direct-beat-sequence',
          requiredRoles: ['main'],
          executionNote: '',
          tags: ['口播', '开头', '重点', '铺垫'],
        },
      ],
    };
    const shortRes = searchEditingOptions(tinyCatalog, {
      query: '口播开头铺垫太长，怎么更快说到重点',
      assets: 'talking-head',
    });
    assert.equal(shortRes.coverage.matchedRelevantCount, 1);
    assert.equal(shortRes.coverage.needsOriginalSuggestions, 2);
    assert.match(shortRes.coverage.advisory, /原创建议/);
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('隔离外部工程端到端验收：选前零副作用，用户选 B 后交接给 impl-motion plan 与该段和剪法完全一致', async () => {
  const tmpRoot = mkdtempSync(join(tmpdir(), 'motion-search-e2e-'));
  const rawDir = join(tmpRoot, 'raw');
  const emptyLocalStore = join(tmpRoot, 'empty-local-store');
  mkdirSync(rawDir, { recursive: true });
  mkdirSync(emptyLocalStore, { recursive: true });

  const clipA = join(rawDir, 'export-v1.mp4');
  const clipB = join(rawDir, 'export-v2.mp4');

  try {
    await generateSyntheticClip(clipA, { color: '0x334155', boxColor: '0xef4444', duration: 8 });
    await generateSyntheticClip(clipB, { color: '0x1e3a8a', boxColor: '0x22c55e', duration: 8 });

    const beforeSnapshot = snapshotDirTree(tmpRoot);

    // Step 1: 只读 inspect-segment（核验不假装看过画面）
    const { stdout: segOut } = await execFileAsync(
      'node',
      [SEARCH_CLI, 'inspect-segment', '--video', './raw/export-v1.mp4', '--video', './raw/export-v2.mp4', '--start', '00:02', '--end', '00:07.5'],
      { cwd: tmpRoot, timeout: 15000 },
    );
    const seg = JSON.parse(segOut);
    assert.equal(seg.ok, true);
    assert.equal(seg.range.start, 2);
    assert.equal(seg.range.end, 7.5);
    assert.equal(seg.range.duration, 5.5);
    assert.equal(seg.visualInspected, false);
    assert.equal(seg.videos.length, 2);
    assert.equal(seg.videos[0].aspect, '16:9');
    assert.equal(seg.videos[0].visualInspected, false);

    // Step 2: 只读 search（外部工程 cwd，不依赖 4181）
    const { stdout: searchOut } = await execFileAsync(
      'node',
      [
        SEARCH_CLI,
        'search',
        '旧版和新版导出流程的两版横屏录屏横评，想不裁画面一眼看出速度和稳定性差距',
        '--assets',
        'two-screen-clips',
        '--aspect',
        '9:16',
        '--duration',
        '5.5',
        '--library',
        REPO_ROOT,
        '--local-store',
        emptyLocalStore,
        '--no-orca',
      ],
      { cwd: tmpRoot, timeout: 15000 },
    );
    const searchData = JSON.parse(searchOut);
    assert.equal(searchData.ok, true);
    assert.ok(searchData.candidates.some((c: { id: string }) => c.id === 'diagonal-dual-compare'));

    // 选前严格无副作用：工程目录文件树与时间戳零变化
    assert.deepEqual(snapshotDirTree(tmpRoot), beforeSnapshot);

    // Step 3: 用户选 B（diagonal-dual-compare），执行只读 handoff
    const { stdout: handoffOut } = await execFileAsync(
      'node',
      [
        SEARCH_CLI,
        'handoff',
        '--choice',
        'B',
        '--round',
        '1',
        '--title',
        '斜对角双窗同屏对比',
        '--case',
        'diagonal-dual-compare',
        '--start',
        '2',
        '--end',
        '7.5',
        '--aspect',
        '9:16',
        '--asset',
        'clipA=./raw/export-v1.mp4',
        '--asset',
        'clipB=./raw/export-v2.mp4',
        '--var',
        '版本A=旧版导出',
        '--var',
        '版本B=新版导出',
        '--var',
        '同步动作=点击导出进度条推进',
        '--var',
        '关键差异=新版进度稳定且提前完成',
        '--beat',
        '0=两窗从对角滑入就位',
        '--beat',
        '1.2=点击导出同步播放',
        '--beat',
        '4.0=完成帧同时定格对比',
        '--library',
        REPO_ROOT,
        '--local-store',
        emptyLocalStore,
        '--no-orca',
      ],
      { cwd: tmpRoot, timeout: 15000 },
    );
    const handoff = JSON.parse(handoffOut);
    assert.equal(handoff.ok, true);
    assert.equal(handoff.readOnly, true);
    assert.equal(handoff.selection.choice, 'B');
    assert.equal(handoff.selection.caseId, 'diagonal-dual-compare');
    assert.equal(handoff.selection.segment.start, 2);
    assert.equal(handoff.selection.segment.duration, 5.5);
    assert.equal(handoff.execution.directRenderable, true);
    assert.ok(handoff.handoff.planCommand);

    // handoff 本身也保持零副作用
    assert.deepEqual(snapshotDirTree(tmpRoot), beforeSnapshot);

    // Step 4: 将 handoff 生成的参数直接交给真实 impl_motion.mjs plan 验证一致性
    const { stdout: planOut } = await execFileAsync(
      'node',
      [IMPL_CLI, ...handoff.handoff.planArgs, '--library', REPO_ROOT, '--local-store', emptyLocalStore],
      { cwd: tmpRoot, timeout: 20000 },
    );
    const planRes = JSON.parse(planOut);
    assert.equal(planRes.ok, true);
    assert.equal(planRes.readyToRender, true);
    assert.deepEqual(planRes.missingAssets, []);
    assert.equal(planRes.plan.caseId, 'diagonal-dual-compare');
    assert.equal(planRes.plan.engine, 'diagonal-dual-compare');
    assert.equal(planRes.plan.duration, 5.5);
    assert.equal(planRes.plan.aspect.label, '9:16');
    assert.equal(planRes.plan.variables['版本A'], '旧版导出');
    assert.equal(planRes.plan.variables['版本B'], '新版导出');
    assert.equal(planRes.plan.beats.length, 3);
    assert.equal(planRes.plan.beats[1].at, 1.2);
    assert.deepEqual(planRes.plan.promptUnresolvedVars, []);
    assert.equal(handoff.handoff.implMotionSpec.inputs.length, 2);
    assert.equal(handoff.handoff.implMotionSpec.inputs[0].start, 2);
    assert.equal(handoff.handoff.implMotionSpec.inputs[1].start, 2);
    assert.ok(handoff.handoff.planArgs.includes('--start-a') && handoff.handoff.planArgs.includes('--start-b'));

    // impl-motion plan 也是只读无副作用
    assert.deepEqual(snapshotDirTree(tmpRoot), beforeSnapshot);

    // Step 5: 核验宿主工具案例与缺素材方案在 handoff 中绝不标为可直接渲染
    const { stdout: hostOnlyOut } = await execFileAsync(
      'node',
      [
        SEARCH_CLI,
        'handoff',
        '--choice',
        'C',
        '--case',
        'timeline-compress-expand',
        '--start',
        '0',
        '--end',
        '7',
        '--library',
        REPO_ROOT,
        '--local-store',
        emptyLocalStore,
        '--no-orca',
      ],
      { cwd: tmpRoot, timeout: 15000 },
    );
    const hostOnly = JSON.parse(hostOnlyOut);
    assert.equal(hostOnly.execution.directRenderable, false);
    assert.equal(hostOnly.handoff.planCommand, null);
    assert.equal(hostOnly.handoff.renderCommand, null);
    assert.ok(hostOnly.execution.missingAssets.length >= 1);
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('motion-search：自然语言询问口播气口精剪与空镜压切，命中 speech-trim-broll-cover 并保留三类不同剪法供人类选', async () => {
  const tmpRoot = mkdtempSync(join(tmpdir(), 'ms-koda-case-'));
  const emptyLocalStore = join(tmpRoot, 'empty-local-store');
  mkdirSync(emptyLocalStore, { recursive: true });
  try {
    const beforeSnapshot = snapshotDirTree(tmpRoot);
    const { stdout } = await execFileAsync(
      'node',
      [
        SEARCH_CLI,
        'search',
        '--query',
        '我这段口播停顿和水词太多，还有说错重来，一刀删掉又怕人头跳切太生硬，怎么精剪利落？',
        '--goal',
        '让观众觉得节奏紧凑、不露跳切破绽',
        '--assets',
        'talking-head',
        '--aspect',
        '9:16',
        '--library',
        REPO_ROOT,
        '--local-store',
        emptyLocalStore,
        '--no-orca',
      ],
      { cwd: tmpRoot, timeout: 15000 },
    );
    const res = JSON.parse(stdout);
    const topIds = (res.candidates as Array<{ id: string; family: string }>).slice(0, 6).map((c) => c.id);
    assert.ok(
      topIds.includes('speech-trim-broll-cover'),
      `expected speech-trim-broll-cover in top candidates, got ${topIds.join(', ')}`,
    );
    // 必须包含至少 3 个不同剪法家族，且不自动替人决定或写入任何文件
    const families = new Set((res.candidates as Array<{ id: string; family: string }>).slice(0, 6).map((c) => c.family));
    assert.ok(families.size >= 3, `expected >=3 distinct families for A/B/C human choice, got ${[...families].join(', ')}`);
    assert.equal(res.readOnly, true);
    assert.deepEqual(snapshotDirTree(tmpRoot), beforeSnapshot);
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('motion-search：batch-05 三条新增案例（数据连续变形、计数标签放大转场、一根线串起工作流）均能按自然语言精准命中并保持跨家族三选一与如实标注边界', async () => {
  const catalog = await loadCatalog({
    libraryPath: REPO_ROOT,
    includeLocalStore: false,
    noOrca: true,
  });
  assert.equal(catalog.builtinCount, 29);

  const scenarios = [
    {
      expectedId: 'chart-collapse-reveal',
      query: '多张 AI 教学图表连续讲，怎么让散点连线退去收成三点再原地长出新图，不要像翻 PPT 淡化割裂？',
      assets: 'script-only',
    },
    {
      expectedId: 'counter-mask-reveal',
      query: '开头想先报一个滚动数字标签，再把这个计数胶囊直接放大当遮罩露出对应结果清单，怎么避免硬切生硬？',
      assets: 'single-video',
    },
    {
      expectedId: 'thread-workflow-guide',
      query: '演示收集、查询、人工三选一再应用到剪辑时间线的多步骤工作流，界面切面太碎怎么用一根强调色线条连贯串起来？',
      assets: 'screen-recording',
    },
  ];

  for (const s of scenarios) {
    const res = searchEditingOptions(catalog, {
      query: s.query,
      assets: s.assets,
      aspect: '9:16',
    });
    const top6 = res.candidates.slice(0, 6);
    const hit = top6.find((c: { id: string }) => c.id === s.expectedId);
    assert.ok(
      hit,
      `expected ${s.expectedId} in top 6 for query "${s.query}", got ${top6.map((c: { id: string }) => c.id).join(', ')}`,
    );
    assert.equal(hit.directRenderable, false, `${s.expectedId} must honestly report host-tool-required`);
    assert.equal(hit.assetFit, 'host-tool-required');
    const families = new Set(top6.map((c: { family: string }) => c.family));
    assert.ok(
      families.size >= 3,
      `expected >=3 distinct families for ${s.expectedId}, got ${[...families].join(', ')}`,
    );
  }
});
