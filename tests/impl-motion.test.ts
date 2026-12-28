import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import {
  buildMotionRecord,
  findLeakedLocalPaths,
  isSafeRelativeMediaPath,
  loadMotionRecord,
  validateMotionRecord,
// @ts-expect-error untyped ESM skill module
} from '../skills/impl-motion/scripts/lib/motion_schema.mjs';
import {
  extractCaseIdFromRef,
  loadLibrary,
  searchCases,
// @ts-expect-error untyped ESM skill module
} from '../skills/impl-motion/scripts/lib/library.mjs';
import {
  MissingAssetsError,
  buildExecutionPlan,
  parseAspectRatio,
  prepareIsolatedOutputDir,
  resolveAndValidateInputs,
  selectEngine,
// @ts-expect-error untyped ESM skill module
} from '../skills/impl-motion/scripts/lib/engine.mjs';

const execFileAsync = promisify(execFile);
const REPO_ROOT = new URL('..', import.meta.url).pathname;
const CLI_PATH = join(REPO_ROOT, 'skills', 'impl-motion', 'scripts', 'impl_motion.mjs');

async function generateTestLandscapeClip(
  outPath: string,
  { color = '0x2563eb', boxColor = '0xfbbf24', duration = 5.5, withAudio = false },
): Promise<void> {
  const args = [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-f',
    'lavfi',
    '-i',
    `color=c=${color}:s=640x360:r=30:d=${duration}`,
  ];
  if (withAudio) {
    args.push('-f', 'lavfi', '-i', `sine=frequency=440:duration=${duration}`);
  }
  args.push(
    '-vf',
    `drawbox=x='40+460*t/${duration}':y=70:w=110:h=110:color=${boxColor}:t=fill,drawbox=x=24:y=220:w=592:h=88:color=0xffffff@0.22:t=fill`,
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-pix_fmt',
    'yuv420p',
    '-movflags',
    '+faststart',
  );
  if (withAudio) {
    args.push('-c:a', 'aac', '-b:a', '96k', '-shortest');
  } else {
    args.push('-an');
  }
  args.push(outPath);
  await execFileAsync('ffmpeg', args, { timeout: 30000 });
}

test('motion.json schema：合法记录校验通过、保留额外字段、拒绝非法路径与泄露路径', () => {
  const valid = validateMotionRecord({
    schemaVersion: 1,
    id: 'clip-a',
    caseId: 'diagonal-dual-compare',
    title: '同动作两版对比',
    intent: '对齐同一个动作，看清两版差异',
    video: 'demo.mp4',
    start: 0,
    end: 6.8,
    prompt: {
      original: null,
      template: '对齐 {{同步动作}} 后双窗对比',
      origin: 'derived',
    },
    variables: { 同步动作: '雨中撑伞过街' },
    beats: [{ at: 0, action: '两窗就位' }],
    assets: [{ role: 'poster', path: 'poster.jpg' }],
    rights: 'local-only',
    parentId: null,
    customTag: 'preserve-me',
  });
  assert.equal(valid.valid, true);
  assert.equal(valid.record.customTag, 'preserve-me');

  // 允许无 caseId 的新风格记录
  const noCase = validateMotionRecord({
    schemaVersion: 1,
    id: 'new-style-01',
    caseId: null,
    title: '新风格节奏',
    intent: '验证无 caseId 支持',
    video: 'clip.mp4',
    start: 0.5,
    end: 5.5,
    prompt: { original: '原提示词', template: '模板 {{主题}}', origin: 'original' },
    variables: { 主题: '演示' },
    beats: [{ at: 0, action: '起手' }],
    assets: [],
    rights: 'local-only',
    parentId: 'clip-a',
  });
  assert.equal(noCase.valid, true);
  assert.equal(noCase.record.caseId, null);
  assert.equal(noCase.record.parentId, 'clip-a');

  // 拒绝路径遍历、URL、绝对路径与本机路径泄露
  assert.equal(isSafeRelativeMediaPath('../secret.mp4'), false);
  assert.equal(isSafeRelativeMediaPath('/Users/alice/private.mp4'), false);
  assert.equal(isSafeRelativeMediaPath('https://example.com/demo.mp4'), false);
  assert.equal(isSafeRelativeMediaPath('sub/output.mp4'), true);

  const traversal = validateMotionRecord({
    schemaVersion: 1,
    id: 'bad-path',
    caseId: null,
    title: '越界路径',
    intent: '应当拒绝',
    video: '../../etc/passwd',
    start: 0,
    end: 3,
    prompt: { original: null, template: '', origin: 'derived' },
    variables: {},
    beats: [],
    assets: [],
    rights: 'local-only',
    parentId: null,
  });
  assert.equal(traversal.valid, false);

  const leaked = findLeakedLocalPaths({ note: 'source at /Users/someone/secret/raw.mp4' });
  assert.equal(leaked.length, 1);

  assert.throws(() =>
    buildMotionRecord({
      id: 'leak-test',
      caseId: null,
      title: '泄露检测',
      intent: '测试',
      video: 'output.mp4',
      start: 0,
      end: 3,
      prompt: { original: '/Users/test/private.mp4', template: 'x', origin: 'recorded' },
      variables: {},
      beats: [{ at: 0, action: 'a' }],
      assets: [],
      rights: 'local-only',
      parentId: null,
    }),
  );
});

test('灵感库检索：自然语言、精确 ID、详情链接与案例路径都能准确命中', async () => {
  const lib = await loadLibrary(REPO_ROOT);
  assert.ok(lib.cases.length >= 25);

  const diagHits = searchCases(
    lib.cases,
    '用灵感库里的斜对角双窗，把这两版横屏片段从同一动作开始做成一段竖屏对比',
  );
  assert.equal(diagHits[0].record.id, 'diagonal-dual-compare');

  const verifyHits = searchCases(lib.cases, '先念指令再放成片观众忘了要求，边看画面边逐句核对');
  assert.equal(verifyHits[0].record.id, 'prompt-bar-live-verify');

  const pointHits = searchCases(lib.cases, '开头绕太久怎么更快说到重点');
  assert.equal(pointHits[0].record.id, 'point-first');

  assert.equal(extractCaseIdFromRef('http://127.0.0.1:4181/#/case/diagonal-dual-compare'), 'diagonal-dual-compare');
  assert.equal(extractCaseIdFromRef('http://127.0.0.1:4181/?case=prompt-bar-live-verify'), 'prompt-bar-live-verify');
  assert.equal(extractCaseIdFromRef('examples/split-seam-motion.md'), 'split-seam-motion');
});

test('安全边界：缺少关键素材立即报错，不静默回退到原 demo；无 caseId 走 beat-sequence；不覆盖非空目录', async () => {
  assert.equal(selectEngine({ caseId: null, upstreamRecord: null }), 'beat-sequence');
  assert.equal(selectEngine({ caseId: 'diagonal-dual-compare' }), 'diagonal-dual-compare');
  assert.deepEqual(parseAspectRatio('9:16'), { label: '9:16', width: 720, height: 1280 });
  assert.deepEqual(parseAspectRatio('16:9'), { label: '16:9', width: 1280, height: 720 });

  await assert.rejects(
    () => resolveAndValidateInputs('diagonal-dual-compare', []),
    (err: unknown) =>
      err instanceof MissingAssetsError &&
      Array.isArray((err as { details?: { missing?: unknown[] } }).details?.missing) &&
      (err as { details: { missing: unknown[] } }).details.missing.length === 2,
  );

  // 非空输出目录未传 --overwrite 时拒绝覆盖
  const tmp = mkdtempSync(join(tmpdir(), 'impl-motion-guard-'));
  try {
    writeFileSync(join(tmp, 'keep.txt'), 'existing', 'utf8');
    assert.throws(() => prepareIsolatedOutputDir({ cwd: tmp, outDir: tmp, runId: 'x', overwrite: false }));

    // 含恶意命令/越权字段的 motion.json 必须被拒绝或只作数据不执行
    const badMotionPath = join(tmp, 'bad-motion.json');
    writeFileSync(
      badMotionPath,
      JSON.stringify({
        schemaVersion: 1,
        id: 'evil',
        caseId: null,
        title: 'evil',
        intent: 'test',
        video: 'https://evil.example/video.mp4',
        start: 0,
        end: 3,
        prompt: { original: null, template: '', origin: 'derived' },
        variables: {},
        beats: [],
        assets: [],
        rights: 'local-only',
        parentId: null,
      }),
      'utf8',
    );
    assert.throws(() => loadMotionRecord(badMotionPath));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('端到端实测（外部干净工程）：斜对角双窗对比、输入替换视觉变化验证、无 caseId 衍生与零路径泄露', async () => {
  const workDir = mkdtempSync(join(tmpdir(), 'impl-motion-e2e-'));
  try {
    const rawDir = join(workDir, 'raw');
    mkdirSync(rawDir, { recursive: true });
    const clipA = join(rawDir, 'v1-warm.mp4');
    const clipB = join(rawDir, 'v2-cool.mp4');
    const clipBAlt = join(rawDir, 'v2-alt-crimson.mp4');

    await Promise.all([
      generateTestLandscapeClip(clipA, { color: '0x9a3412', boxColor: '0xfde047', duration: 5.5 }),
      generateTestLandscapeClip(clipB, { color: '0x0f766e', boxColor: '0x38bdf8', duration: 5.5 }),
      generateTestLandscapeClip(clipBAlt, { color: '0x7e22ce', boxColor: '0xf43f5e', duration: 5.5 }),
    ]);

    // 1. 缺第二段素材时 CLI 返回退出码 2 且绝不生成成片
    await assert.rejects(
      () =>
        execFileAsync(
          process.execPath,
          [CLI_PATH, 'render', '--library', REPO_ROOT, '--case', 'diagonal-dual-compare', '--clip-a', clipA],
          { cwd: workDir },
        ),
      (err: unknown) => typeof err === 'object' && err !== null && 'code' in err && (err as { code?: unknown }).code === 2,
    );

    // 2. 用自然语言触发斜对角双窗对比（cwd 在仓库外的干净目录！）
    const out1 = join(workDir, 'out-compare-1');
    const res1 = await execFileAsync(
      process.execPath,
      [
        CLI_PATH,
        'render',
        '--library',
        REPO_ROOT,
        '--case',
        '用灵感库里的斜对角双窗，把这两版横屏片段从同一动作开始做成一段竖屏对比',
        '--clip-a',
        clipA,
        '--clip-b',
        clipB,
        '--start-a',
        '0.3',
        '--start-b',
        '0.6',
        '--aspect',
        '9:16',
        '--duration',
        '6.2',
        '--var',
        '版本A=暖色旧版',
        '--var',
        '版本B=青色新版',
        '--var',
        '同步动作=滑块横向移动',
        '--var',
        '关键差异=青色轨迹稳定清晰',
        '--out',
        out1,
      ],
      { cwd: workDir },
    );
    const json1 = JSON.parse(res1.stdout);
    assert.equal(json1.ok, true);
    assert.equal(json1.motion.caseId, 'diagonal-dual-compare');
    assert.equal(json1.motion.video, 'output.mp4');
    assert.equal(json1.report.video.width, 720);
    assert.equal(json1.report.video.height, 1280);
    assert.equal(json1.report.video.codec, 'h264');
    assert.equal(json1.report.video.pixFmt, 'yuv420p');
    assert.equal(json1.report.video.faststart, true);
    assert.equal(json1.report.video.audioStreams, 0); // 无音轨输入不擅自加音乐
    assert.equal(json1.report.video.fullDecodePassed, true);
    assert.equal(json1.report.allNonBlack, true);
    assert.equal(json1.report.privacyCheckPassed, true);
    // 严格核对节拍递增（就位 -> 同起点同步播放 -> 峰值定格）
    assert.equal(json1.motion.beats.length, 3);
    assert.equal(json1.motion.beats[0].at, 0);
    assert.ok(json1.motion.beats[1].at >= 0.8 && json1.motion.beats[1].at <= 1.2, `beat[1].at=${json1.motion.beats[1].at}`);
    assert.ok(json1.motion.beats[2].at >= 3.8 && json1.motion.beats[2].at < 6.0, `beat[2].at=${json1.motion.beats[2].at}`);
    assert.ok(existsSync(join(out1, 'timeline.json')));
    assert.ok(existsSync(join(out1, 'render-params.json')));
    assert.ok(existsSync(join(out1, 'rerender.mjs')));
    assert.ok(existsSync(join(out1, 'poster.jpg')));
    assert.ok(existsSync(join(out1, 'local-sources.json')));
    assert.equal(findLeakedLocalPaths(JSON.parse(readFileSync(join(out1, 'motion.json'), 'utf8'))).length, 0);

    // 3. 替换 clipB 为完全不同画面，验证 verify --compare 检测到真实视觉变化
    const out2 = join(workDir, 'out-compare-2');
    await execFileAsync(
      process.execPath,
      [
        CLI_PATH,
        'render',
        '--library',
        REPO_ROOT,
        '--case',
        'diagonal-dual-compare',
        '--clip-a',
        clipA,
        '--clip-b',
        clipBAlt,
        '--duration',
        '6.2',
        '--var',
        '版本A=暖色旧版',
        '--var',
        '版本B=紫红对照',
        '--var',
        '同步动作=滑块横向移动',
        '--var',
        '关键差异=紫红输入替换可见变化',
        '--out',
        out2,
      ],
      { cwd: workDir },
    );

    const verRes = await execFileAsync(
      process.execPath,
      [CLI_PATH, 'verify', out1, '--compare', join(out2, 'output.mp4')],
      { cwd: workDir },
    );
    const verJson = JSON.parse(verRes.stdout);
    assert.equal(verJson.ok, true);
    assert.equal(verJson.visualDiff.different, true);
    assert.ok(verJson.visualDiff.maxMae >= 3.0, `expected measurable visual diff, got MAE=${verJson.visualDiff.maxMae}`);

    // 4. 无 caseId 的自定义 motion.json 衍生：保持自定义节拍与模板，新 id + parentId 指向原 id
    const customDir = join(workDir, 'custom-upstream');
    mkdirSync(customDir, { recursive: true });
    const customMotionPath = join(customDir, 'motion.json');
    writeFileSync(
      customMotionPath,
      JSON.stringify(
        {
          schemaVersion: 1,
          id: 'custom-rhythm-01',
          caseId: null,
          title: '三拍递进实测节奏',
          intent: '按自定义三拍先立画面再切对照最后收束结论',
          video: 'placeholder.mp4',
          start: 0,
          end: 4.8,
          prompt: {
            original: null,
            template: '用 {{核心主体}} 按三拍展示 {{结论摘要}}',
            origin: 'derived',
          },
          variables: { 核心主体: '旧素材', 结论摘要: '旧结论' },
          beats: [
            { at: 0, action: '第一拍：展示基准画面' },
            { at: 1.6, action: '第二拍：切入新版画面对照' },
            { at: 3.2, action: '第三拍：定格总结核心差异' },
          ],
          assets: [],
          rights: 'local-only',
          parentId: null,
          customMeta: { pacing: 'tri-beat' },
        },
        null,
        2,
      ),
      'utf8',
    );

    const outDerived = join(workDir, 'out-derived-nocase');
    const derivedRes = await execFileAsync(
      process.execPath,
      [
        CLI_PATH,
        'render',
        '--motion',
        customMotionPath,
        '--input',
        clipA,
        '--input',
        clipB,
        '--var',
        '核心主体=本次真实实测素材',
        '--var',
        '结论摘要=三拍切换准确可读',
        '--out',
        outDerived,
      ],
      { cwd: workDir },
    );
    const derivedJson = JSON.parse(derivedRes.stdout);
    assert.equal(derivedJson.ok, true);
    assert.equal(derivedJson.motion.caseId, null);
    assert.equal(derivedJson.motion.parentId, 'custom-rhythm-01');
    assert.notEqual(derivedJson.motion.id, 'custom-rhythm-01');
    assert.equal(derivedJson.motion.prompt.origin, 'recorded');
    assert.match(derivedJson.motion.prompt.original, /本次真实实测素材/);
    assert.match(derivedJson.motion.prompt.original, /三拍切换准确可读/);
    assert.equal(derivedJson.motion.beats.length, 3);
    assert.deepEqual(derivedJson.motion.customMeta, { pacing: 'tri-beat' });
    assert.equal(derivedJson.report.video.fullDecodePassed, true);

    // 5. buildExecutionPlan 保留 parentId 与非重复 id
    const plan = buildExecutionPlan({
      upstream: loadMotionRecord(customMotionPath),
      runId: 'custom-rhythm-01',
    });
    assert.notEqual(plan.id, 'custom-rhythm-01');
    assert.equal(plan.parentId, 'custom-rhythm-01');

    // 6. 音频策略：含真实音轨输入在 --audio auto 下保留原声，在 --audio mute 下静音
    const voicedClip = join(rawDir, 'voiced.mp4');
    await generateTestLandscapeClip(voicedClip, { color: '0x1e3a8a', boxColor: '0x38bdf8', duration: 4.0, withAudio: true });
    const outVoiced = join(workDir, 'out-voiced');
    const voicedRes = await execFileAsync(
      process.execPath,
      [
        CLI_PATH,
        'render',
        '--library',
        REPO_ROOT,
        '--case',
        'prompt-bar-live-verify',
        '--main',
        voicedClip,
        '--duration',
        '3.5',
        '--audio',
        'auto',
        '--out',
        outVoiced,
      ],
      { cwd: workDir },
    );
    const voicedJson = JSON.parse(voicedRes.stdout);
    assert.equal(voicedJson.ok, true);
    assert.equal(voicedJson.report.video.audioStreams, 1);

    // 7. 双向互读回归：motion-collect 样例 -> impl-motion（替换变量并剥离陈旧 clip 元数据）-> rerender 保留 parentId -> motion-collect collect --from-motion & validate --strict & 去重
    const collectCli = join(REPO_ROOT, 'skills', 'motion-collect', 'scripts', 'motion-collect.mjs');
    if (existsSync(collectCli)) {
      const upstreamPkgDir = join(workDir, 'upstream-from-collect');
      mkdirSync(upstreamPkgDir, { recursive: true });
      const upstreamMotion = join(upstreamPkgDir, 'motion.json');
      writeFileSync(
        upstreamMotion,
        JSON.stringify(
          {
            schemaVersion: 1,
            id: 'collect-pkg-dual-01',
            caseId: 'diagonal-dual-compare',
            title: '斜对角双窗同屏对比',
            intent: '同步对比两版横屏动作差异',
            video: 'clip.mp4',
            start: 0,
            end: 6.2,
            prompt: {
              original: null,
              template: '对比 {{版本A}} 与 {{版本B}} 的 {{同步动作}}，突出 {{关键差异}}。',
              origin: 'derived',
            },
            variables: {
              版本A: '旧版',
              版本B: '新版',
              同步动作: '雨夜回眸过街',
              关键差异: '轮廓稳定',
            },
            beats: [
              { at: 0, action: '双窗就位' },
              { at: 1, action: '对齐雨夜回眸过街起点同步播放' },
              { at: 4.2, action: '峰值同时定格' },
            ],
            assets: [],
            rights: 'local-only',
            parentId: null,
            sourceRef: '上游旧样片来源（不应带入新成片）',
            promptEvidence: '上游旧样片推导依据（不应带入新成片）',
            verification: { width: 540, height: 960, promptReproduced: false },
          },
          null,
          2,
        ),
        'utf8',
      );

      const outImpl = join(workDir, 'roundtrip-impl');
      const implRes = await execFileAsync(
        process.execPath,
        [
          CLI_PATH,
          'render',
          '--library',
          REPO_ROOT,
          '--motion',
          upstreamMotion,
          '--clip-a',
          clipA,
          '--clip-b',
          clipB,
          '--var',
          '版本A=旧方案',
          '--var',
          '版本B=新方案',
          '--var',
          '同步动作=滑块横移',
          '--var',
          '关键差异=轨迹零抖动',
          '--id',
          'roundtrip-impl-v1',
          '--out',
          outImpl,
        ],
        { cwd: workDir },
      );
      const implJson = JSON.parse(implRes.stdout);
      assert.equal(implJson.ok, true);
      assert.equal(implJson.motion.parentId, 'collect-pkg-dual-01');
      // 校验陈旧字段未被错误继承，且 beat.action 中旧变量已同步替换为新值
      assert.equal(implJson.motion.sourceRef, undefined);
      assert.equal(implJson.motion.promptEvidence, undefined);
      assert.equal(implJson.motion.verification, undefined);
      assert.match(implJson.motion.beats[1].action, /滑块横移/);
      assert.doesNotMatch(implJson.motion.beats[1].action, /雨夜回眸过街/);

      // rerender 替换 clipB 后仍保留 parentId
      await execFileAsync(process.execPath, [join(outImpl, 'rerender.mjs'), '--clip-b', clipBAlt], {
        cwd: workDir,
      });
      const rerenderedMotion = JSON.parse(readFileSync(join(outImpl, 'motion.json'), 'utf8'));
      assert.equal(rerenderedMotion.parentId, 'collect-pkg-dual-01');

      // 交给 motion-collect collect --from-motion 回读 + strict 校验 + 重复收录去重
      const collectOut = join(workDir, 'roundtrip-collected');
      const col1 = JSON.parse(
        (
          await execFileAsync(
            process.execPath,
            [
              collectCli,
              'collect',
              '--library',
              REPO_ROOT,
              '--no-orca',
              '--from-motion',
              join(outImpl, 'motion.json'),
              '--out',
              collectOut,
              '--json',
            ],
            { cwd: workDir },
          )
        ).stdout,
      );
      assert.equal(col1.ok, true);
      assert.equal(col1.deduplicated, false);
      assert.equal(col1.caseId, 'diagonal-dual-compare');
      assert.equal(col1.parentId, rerenderedMotion.id);

      const strictVal = JSON.parse(
        (
          await execFileAsync(
            process.execPath,
            [collectCli, 'validate', '--path', col1.packageDir, '--strict', '--json'],
            { cwd: workDir },
          )
        ).stdout,
      );
      assert.equal(strictVal.ok, true);
      assert.deepEqual(strictVal.errors, []);
      assert.deepEqual(strictVal.privacyLeaks, []);

      // 重复收录同一份 motion.json 触发幂等去重
      const col2 = JSON.parse(
        (
          await execFileAsync(
            process.execPath,
            [
              collectCli,
              'collect',
              '--library',
              REPO_ROOT,
              '--no-orca',
              '--from-motion',
              join(outImpl, 'motion.json'),
              '--out',
              collectOut,
              '--json',
            ],
            { cwd: workDir },
          )
        ).stdout,
      );
      assert.equal(col2.ok, true);
      assert.equal(col2.deduplicated, true);
      assert.equal(col2.id, col1.id);
    }
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});
