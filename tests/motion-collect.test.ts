import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { parseCaseFile } from '../scripts/cases.ts';

const execFileAsync = promisify(execFile);
const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(THIS_DIR, '..');
const SKILL_DIR = join(REPO_ROOT, 'skills', 'motion-collect');
const CLI_PATH = join(SKILL_DIR, 'scripts', 'motion-collect.mjs');
const DIAGONAL_DEMO = join(REPO_ROOT, 'public', 'demos', 'diagonal-dual-compare', 'demo.mp4');

interface CliRunOptions {
  cwd?: string;
  env?: Record<string, string>;
}

interface CliRunResult {
  code: number;
  stdout: string;
  stderr: string;
  json: Record<string, unknown> | null;
}

function asRecord(value: unknown): Record<string, unknown> {
  assert.ok(typeof value === 'object' && value !== null && !Array.isArray(value), 'expected JSON object');
  return value as Record<string, unknown>;
}

async function runCli(args: string[], options: CliRunOptions = {}): Promise<CliRunResult> {
  const cwd = options.cwd ?? tmpdir();
  const isolatedStore = join(tmpdir(), `mc-test-isolated-store-${process.pid}`);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    VIBE_MOTION_LOCAL_STORE: isolatedStore,
    ...(options.env ?? {}),
  };
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [CLI_PATH, ...args], {
      cwd,
      env,
      timeout: 60000,
    });
    return {
      code: 0,
      stdout,
      stderr,
      json: stdout.trim().startsWith('{') ? (JSON.parse(stdout) as Record<string, unknown>) : null,
    };
  } catch (err: unknown) {
    const execErr = err as { code?: unknown; stdout?: unknown; stderr?: unknown };
    const stdout = execErr.stdout ? String(execErr.stdout) : '';
    const stderr = execErr.stderr ? String(execErr.stderr) : '';
    let json: Record<string, unknown> | null = null;
    try {
      if (stdout.trim().startsWith('{')) json = JSON.parse(stdout) as Record<string, unknown>;
    } catch {
      json = null;
    }
    return {
      code: typeof execErr.code === 'number' ? execErr.code : 1,
      stdout,
      stderr,
      json,
    };
  }
}

/** 用 ffmpeg 生成一段 4.5 秒、含清晰高对比镜头切换的原创合成测试视频（零外部素材、零私人视频）。 */
async function createSyntheticMultiBeatVideo(outputPath: string): Promise<void> {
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
      'color=c=#0f172a:s=480x854:r=25:d=1.5',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=s=480x854:r=25:d=1.5',
      '-f',
      'lavfi',
      '-i',
      'color=c=#14532d:s=480x854:r=25:d=1.5',
      '-filter_complex',
      '[0:v][1:v][2:v]concat=n=3:v=1:a=0,format=yuv420p[v]',
      '-map',
      '[v]',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-crf',
      '24',
      '-movflags',
      '+faststart',
      outputPath,
    ],
    { timeout: 30000 },
  );
}

test('Skill 目录结构、YAML frontmatter 与引用链接完整有效', () => {
  const skillMdPath = join(SKILL_DIR, 'SKILL.md');
  assert.ok(existsSync(skillMdPath), '缺少 SKILL.md');
  const content = readFileSync(skillMdPath, 'utf8');
  assert.match(content, /^---\nname:\s*motion-collect\n/m);
  assert.match(content, /description:\s*.+/m);
  assert.ok(!content.includes('[TODO:'), 'SKILL.md 不应包含未完成的 TODO 占位符');
  assert.ok(existsSync(join(SKILL_DIR, 'agents', 'openai.yaml')), '缺少 agents/openai.yaml');
  assert.ok(existsSync(join(SKILL_DIR, 'references', 'motion-schema.md')), '缺少 motion-schema.md');
  assert.ok(existsSync(join(SKILL_DIR, 'references', 'handoff-protocol.md')), '缺少 handoff-protocol.md');
  assert.ok(existsSync(CLI_PATH), '缺少 scripts/motion-collect.mjs');
});

test('外部工程目录可按环境变量、本机配置或 Orca 登记定位灵感库', async () => {
  const work = mkdtempSync(join(tmpdir(), 'mc-locate-'));
  try {
    // 1. 环境变量定位（禁用 Orca）
    const envRes = await runCli(
      ['locate-library', '--case-id', 'diagonal-dual-compare', '--no-orca', '--json'],
      { cwd: work, env: { VIBE_MOTION_LIB: REPO_ROOT } },
    );
    assert.equal(envRes.code, 0);
    const envJson = asRecord(envRes.json);
    assert.equal(envJson.found, true);
    assert.equal(envJson.source, 'env:VIBE_MOTION_LIB');
    assert.equal(asRecord(envJson.exactMatch).id, 'diagonal-dual-compare');
    assert.equal(envJson.parserSource, 'repo-cases-ts');

    // 2. 本机配置文件定位（~/.config/vibe-motion/config.json）
    const fakeHome = join(work, 'home');
    mkdirSync(join(fakeHome, '.config', 'vibe-motion'), { recursive: true });
    writeFileSync(
      join(fakeHome, '.config', 'vibe-motion', 'config.json'),
      JSON.stringify({ libraryPath: REPO_ROOT }),
      'utf8',
    );
    const cfgRes = await runCli(['locate-library', '--no-orca', '--json'], {
      cwd: work,
      env: { HOME: fakeHome, VIBE_MOTION_LIB: '', VIBE_MOTION_DIR: '' },
    });
    assert.equal(cfgRes.code, 0);
    assert.equal(asRecord(cfgRes.json).source, 'local-config');

    // 3. mock Orca 项目登记定位
    const mockPath = join(work, 'mock-orca.json');
    writeFileSync(
      mockPath,
      JSON.stringify({
        repos: [
          {
            displayName: 'vibe-motion',
            path: REPO_ROOT,
            gitRemoteIdentity: { canonicalKey: 'github.com/vibe-square/vibe-motion' },
          },
        ],
      }),
      'utf8',
    );
    const orcaRes = await runCli(
      ['locate-library', '--mock-orca', mockPath, '--query', '斜对角双窗', '--json'],
      { cwd: work, env: { HOME: work, VIBE_MOTION_LIB: '', VIBE_MOTION_DIR: '' } },
    );
    assert.equal(orcaRes.code, 0);
    const orcaJson = asRecord(orcaRes.json);
    assert.equal(orcaJson.found, true);
    assert.equal(orcaJson.source, 'orca-repo-registry');
    const candidates = orcaJson.candidates as Array<Record<string, unknown>>;
    assert.ok(candidates.some((c) => c.id === 'diagonal-dual-compare'));
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test('本地新片（无历史提示词、caseId=null）：抽帧核验、收录包、案例草稿与重复收录幂等去重', async () => {
  const work = mkdtempSync(join(tmpdir(), 'mc-new-clip-'));
  try {
    const rawVideo = join(work, 'my-edit.mp4');
    await createSyntheticMultiBeatVideo(rawVideo);

    // 1. inspect 抽帧与场景切换检测
    const inspectOut = join(work, 'inspect-out');
    const ins = await runCli(
      [
        'inspect',
        '--video',
        rawVideo,
        '--start',
        '0',
        '--end',
        '4.5',
        '--beats',
        '0,1.5,3.0',
        '--detect-scenes',
        '--out',
        inspectOut,
        '--json',
      ],
      { cwd: work },
    );
    assert.equal(ins.code, 0);
    const insJson = asRecord(ins.json);
    assert.equal(insJson.ok, true);
    assert.equal(asRecord(insJson.decode).ok, true);
    assert.ok((insJson.frames as unknown[]).length >= 3);
    assert.ok(existsSync(String(insJson.posterPath)));
    assert.ok(existsSync(String(insJson.contactSheetPath)));
    assert.ok((insJson.sceneCutCandidates as number[]).length >= 2, '应检测到高对比镜头切换切点');

    // 2. collect 无原提示词的新剪法（caseId=null）
    const outRoot = join(work, 'collected');
    const metaPath = join(work, 'meta.json');
    writeFileSync(
      metaPath,
      JSON.stringify({
        caseId: null,
        title: '三段高对比切镜转场',
        intent: '用明暗与质感骤变在 4.5 秒内拉出三段情绪转折',
        technique: '每 1.5 秒在拍点硬切不同明暗与纹理画面，制造清晰停顿与对比',
        before: '整段画面明暗与纹理平铺直叙，三句递进听不出转折。',
        after: '0.0s 深色暗底铺垫、1.5s 硬切高对比测试画面拉高注意力、3.0s 切入深绿收束停稳。',
        prompt: {
          original: null,
          template:
            '将 {{主画面}} 按三拍切分：0–1.5s {{第一段落}} 铺垫，1.5–3.0s 硬切 {{第二段落}} 拉高对比，3.0–4.5s 切入 {{收束段落}} 停稳。',
          origin: 'derived',
        },
        variables: {
          主画面: '产品功能演示三步讲解',
          第一段落: '深海蓝暗底开场',
          第二段落: '高对比信息画面',
          收束段落: '深绿舒缓收束画面',
        },
        beats: [
          { at: 0, action: '深海蓝暗底入场，建立平缓基调' },
          { at: 1.5, action: '硬切高对比画面，强调核心转折' },
          { at: 3.0, action: '切入深绿收束并停稳至 4.5s' },
        ],
        rights: 'local-only',
      }),
      'utf8',
    );

    const run1 = await runCli(
      ['collect', '--local-only', '--video', rawVideo, '--meta-file', metaPath, '--out', outRoot, '--no-orca', '--json'],
      { cwd: work },
    );
    assert.equal(run1.code, 0, run1.stderr || run1.stdout);
    const run1Json = asRecord(run1.json);
    assert.equal(run1Json.ok, true);
    assert.equal(run1Json.deduplicated, false);
    assert.equal(run1Json.caseId, null);
    assert.equal(run1Json.parentId, null);
    assert.equal(run1Json.rights, 'local-only');

    const motion1 = asRecord(JSON.parse(readFileSync(String(run1Json.motionPath), 'utf8')));
    assert.equal(motion1.schemaVersion, 1);
    assert.equal(motion1.caseId, null);
    assert.equal(asRecord(motion1.prompt).original, null);
    assert.equal(asRecord(motion1.prompt).origin, 'derived');
    assert.equal(motion1.video, 'clip.mp4');
    assert.equal(motion1.start, 0);
    assert.ok(Math.abs(Number(motion1.end) - 4.5) < 0.15);
    assert.equal(asRecord(motion1.verification).promptReproduced, false);

    // 验证生成的 case-draft.md 能被仓库 scripts/cases.ts 正确解析且未误标“已复现”
    const draftMd = readFileSync(String(run1Json.caseDraftPath), 'utf8');
    const parsedCase = parseCaseFile(`${String(motion1.id)}.md`, draftMd, 1);
    assert.equal(parsedCase.status, '示意');
    assert.equal(parsedCase.expectedEffect, motion1.intent);
    assert.equal(parsedCase.variables.length, 4);
    assert.ok(parsedCase.timeline.length >= 3);
    assert.ok(!draftMd.includes(work), 'case-draft.md 不得泄露本机绝对路径');
    assert.match(draftMd, /原工程无历史提示词记录/);
    assert.doesNotMatch(draftMd, /保留自原工程历史提示词/);

    // 验证私有源路径仅保存在 .local/local-provenance.json
    const provenance = asRecord(JSON.parse(readFileSync(String(run1Json.localProvenancePath), 'utf8')));
    assert.equal(provenance.localOnly, true);
    assert.equal(provenance.sourceVideoPath, rawVideo);

    // 3. 重复收录同一作品：严格幂等去重，不重复生成新目录
    const run2 = await runCli(
      ['collect', '--local-only', '--video', rawVideo, '--meta-file', metaPath, '--out', outRoot, '--no-orca', '--json'],
      { cwd: work },
    );
    assert.equal(run2.code, 0);
    const run2Json = asRecord(run2.json);
    assert.equal(run2Json.deduplicated, true);
    assert.equal(run2Json.id, run1Json.id);
    assert.equal(run2Json.packageDir, run1Json.packageDir);

    const indexJson = asRecord(JSON.parse(readFileSync(join(outRoot, '.collect-index.json'), 'utf8')));
    assert.equal((indexJson.entries as unknown[]).length, 1);

    // 4. validate 校验通过
    const val = await runCli(['validate', '--path', String(run1Json.packageDir), '--strict', '--json'], {
      cwd: work,
    });
    assert.equal(val.code, 0);
    const valJson = asRecord(val.json);
    assert.equal(valJson.ok, true);
    assert.equal((valJson.privacyLeaks as unknown[]).length, 0);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test('读取 impl-motion 输出的 motion.json（已知案例 diagonal-dual-compare）：保留真实来源、衍生 parentId、选区重算与隐私过滤', async () => {
  assert.ok(existsSync(DIAGONAL_DEMO), '仓库缺少 diagonal-dual-compare 示例视频');
  const work = mkdtempSync(join(tmpdir(), 'mc-impl-interop-'));
  try {
    const implDir = join(work, 'impl-output');
    mkdirSync(implDir, { recursive: true });
    copyFileSync(DIAGONAL_DEMO, join(implDir, 'demo.mp4'));

    const upstreamMotion = {
      schemaVersion: 1,
      id: 'impl-diag-01',
      caseId: 'diagonal-dual-compare',
      title: '斜对角双窗同屏对比',
      intent: '对齐同一动作起点，不裁横屏画幅一眼比出稳定度与光影差距',
      video: 'demo.mp4',
      start: 0,
      end: 6.8,
      prompt: {
        original: '用斜对角双窗把旧引擎 2.5 和新引擎 2.6 的雨夜回眸过街对齐播放并在 4.6 秒同时定格对比。',
        template: '对齐 {{版本A}} 与 {{版本B}} 的 {{同步动作}}，斜对角双窗同步播放并在峰值帧定格标出 {{关键差异}}。',
        origin: 'recorded',
      },
      variables: {
        版本A: '旧引擎 2.5',
        版本B: '新引擎 2.6',
        同步动作: '雨夜回眸过街',
        关键差异: '轮廓稳定 · 逆光无闪烁',
      },
      beats: [
        { at: 0, action: '左上与右下双窗滑入并标出版本标签' },
        { at: 1.0, action: '两段素材从同一动作起点同步播放' },
        { at: 4.6, action: '动作峰值帧两窗同时定格并高亮差异' },
      ],
      assets: [],
      rights: 'local-only',
      parentId: null,
      generatorTool: 'remotion-cli',
      layoutPreset: { cornerRadius: 24, aspect: '9:16' },
      debugProjectDir: '/Users/alice/private-edits/secret-project',
    };
    const upstreamPath = join(implDir, 'motion.json');
    writeFileSync(upstreamPath, JSON.stringify(upstreamMotion, null, 2), 'utf8');

    const outRoot = join(work, 'collected');

    // 1. 直接读取 impl-motion 的 motion.json 收录（不手工搬字段）
    const res1 = await runCli(
      [
        'collect',
        '--local-only',
        '--from-motion',
        upstreamPath,
        '--out',
        outRoot,
        '--library',
        REPO_ROOT,
        '--no-orca',
        '--json',
      ],
      { cwd: work },
    );
    assert.equal(res1.code, 0, res1.stderr || res1.stdout);
    const res1Json = asRecord(res1.json);
    assert.equal(res1Json.ok, true);
    assert.equal(res1Json.caseId, 'diagonal-dual-compare');
    assert.equal(res1Json.parentId, 'impl-diag-01');
    assert.notEqual(res1Json.id, 'impl-diag-01');

    const collected = asRecord(JSON.parse(readFileSync(String(res1Json.motionPath), 'utf8')));
    assert.equal(asRecord(collected.prompt).original, upstreamMotion.prompt.original);
    assert.equal(asRecord(collected.prompt).origin, 'recorded');
    assert.equal(collected.generatorTool, 'remotion-cli');
    assert.deepEqual(collected.layoutPreset, { cornerRadius: 24, aspect: '9:16' });
    assert.equal('debugProjectDir' in collected, false, '含本机绝对路径的额外字段应自动从分享版 motion.json 剥离');

    // 再次收录同一 impl-motion 产物：幂等去重
    const res1Dup = await runCli(
      [
        'collect',
        '--local-only',
        '--from-motion',
        upstreamPath,
        '--out',
        outRoot,
        '--library',
        REPO_ROOT,
        '--no-orca',
        '--json',
      ],
      { cwd: work },
    );
    assert.equal(res1Dup.code, 0);
    const res1DupJson = asRecord(res1Dup.json);
    assert.equal(res1DupJson.deduplicated, true);
    assert.equal(res1DupJson.id, res1Json.id);

    // 2. 子区间截取（1.0s–4.6s）+ --derive 衍生链验证
    const resTrim = await runCli(
      [
        'collect',
        '--local-only',
        '--from-motion',
        String(res1Json.motionPath),
        '--start',
        '1.0',
        '--end',
        '4.6',
        '--derive',
        '--out',
        outRoot,
        '--library',
        REPO_ROOT,
        '--no-orca',
        '--json',
      ],
      { cwd: work },
    );
    assert.equal(resTrim.code, 0, resTrim.stderr || resTrim.stdout);
    const resTrimJson = asRecord(resTrim.json);
    assert.equal(resTrimJson.parentId, res1Json.id);
    assert.notEqual(resTrimJson.id, res1Json.id);
    const trimmed = asRecord(JSON.parse(readFileSync(String(resTrimJson.motionPath), 'utf8')));
    assert.equal(trimmed.start, 0);
    assert.ok(Math.abs(Number(trimmed.end) - 3.6) < 0.2);
    const trimmedBeats = trimmed.beats as Array<{ at: number; action: string }>;
    assert.equal(trimmedBeats[0].at, 0, '选区 1.0s 处的原切点应重算为相对 0s');
    assert.ok(trimmedBeats.some((b) => Math.abs(b.at - 3.6) < 0.2), '4.6s 定格切点应重算为 3.6s');
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test('失败边界：时间越界、原提示词缺失冒充原文、越权路径、软链逃逸、隐私泄露与伪造已复现均被拦截', async () => {
  const work = mkdtempSync(join(tmpdir(), 'mc-boundaries-'));
  try {
    const outRoot = join(work, 'collected');

    // 1. 时间边界越界
    const invalidRanges: Array<[string, string[]]> = [
      ['负数起点', ['--start', '-1', '--end', '3']],
      ['终点<=起点', ['--start', '3', '--end', '2']],
      ['终点超出时长', ['--start', '0', '--end', '99']],
      ['选区过短', ['--start', '1', '--end', '1.02']],
    ];
    for (const [label, args] of invalidRanges) {
      const r = await runCli(
        ['collect', '--local-only', '--video', DIAGONAL_DEMO, ...args, '--out', outRoot, '--no-orca', '--json'],
        { cwd: work },
      );
      assert.notEqual(r.code, 0, `${label} 应报错拦截`);
      assert.equal(asRecord(r.json).ok, false);
    }

    // 2. 缺失原提示词但强行标为 recorded -> 拦截
    const forged = await runCli(
      [
        'collect',
        '--local-only',
        '--video',
        DIAGONAL_DEMO,
        '--prompt-origin',
        'recorded',
        '--out',
        outRoot,
        '--no-orca',
        '--json',
      ],
      { cwd: work },
    );
    assert.notEqual(forged.code, 0);
    assert.match(String(asRecord(forged.json).error), /prompt\.original/);

    // 3. validate 拦截绝对路径、目录穿越、软链逃逸、隐私泄露、缺失变量、伪造“已复现”
    const badPkg = join(work, 'bad-pkg');
    mkdirSync(badPkg, { recursive: true });
    copyFileSync(DIAGONAL_DEMO, join(badPkg, 'clip.mp4'));

    const outsideSecret = join(work, 'outside-secret.txt');
    writeFileSync(outsideSecret, 'top-secret', 'utf8');
    symlinkSync(outsideSecret, join(badPkg, 'escape-link.txt'));

    writeFileSync(
      join(badPkg, 'case-draft.md'),
      '# 伪造案例\n\n- **状态** 已复现\n- **参考来源** /Users/bob/private/video.mp4\n',
      'utf8',
    );
    writeFileSync(
      join(badPkg, 'motion.json'),
      JSON.stringify({
        schemaVersion: 1,
        id: 'bad-1',
        caseId: null,
        title: '泄露测试',
        intent: '包含本机路径 /Users/bob/movies/raw.mp4 与密钥 ghp_123456789012345678901234',
        video: '../outside.mp4',
        start: 0,
        end: 5,
        prompt: {
          original: null,
          template: '使用 {{缺失变量}} 生成对比',
          origin: 'original',
        },
        variables: {},
        beats: [{ at: 9.5, action: '越界切点' }],
        assets: [{ role: 'leak', path: 'escape-link.txt' }],
        rights: 'local-only',
        parentId: 'bad-1',
      }),
      'utf8',
    );

    const val = await runCli(['validate', '--path', badPkg, '--json'], { cwd: work });
    assert.notEqual(val.code, 0);
    const valJson = asRecord(val.json);
    assert.equal(valJson.ok, false);
    const errors = valJson.errors as Array<{ code: string; message: string }>;
    const codes = new Set(errors.map((e) => e.code));
    assert.ok(codes.has('schema.video'), '应拦截目录穿越 video 路径');
    assert.ok(codes.has('prompt.provenance_conflict'), '应拦截 null original 标为 original');
    assert.ok(codes.has('prompt.variables.missing'), '应拦截模板变量缺失');
    assert.ok(codes.has('schema.beats.out_of_bounds'), '应拦截越界 beat');
    assert.ok(codes.has('schema.assets.path'), '应拦截软链逃逸包外');
    assert.ok(codes.has('schema.parentId.self'), '应拦截 parentId 指向自身');
    assert.ok(codes.has('privacy.macos-home-path'), '应拦截本机绝对路径泄露');
    assert.ok(codes.has('privacy.github-token'), '应拦截凭据泄露');
    assert.ok(codes.has('draft.status.false_reproduced'), '应拦截伪造已复现状态');

    // 4. 含 __proto__ 的输入仅作纯数据读取且不会污染对象原型
    const protoPkg = join(work, 'proto-pkg');
    mkdirSync(protoPkg, { recursive: true });
    copyFileSync(DIAGONAL_DEMO, join(protoPkg, 'clip.mp4'));
    writeFileSync(
      join(protoPkg, 'motion.json'),
      '{"__proto__":{"polluted":true},"schemaVersion":1,"id":"ok-proto","caseId":null,"title":"纯数据测试","intent":"验证不执行不污染","video":"clip.mp4","start":0,"end":6.8,"prompt":{"original":null,"template":"测试 {{素材}}","origin":"derived"},"variables":{"素材":"示例"},"beats":[{"at":0,"action":"起播"}],"assets":[],"rights":"local-only","parentId":null}',
      'utf8',
    );
    const protoVal = await runCli(['validate', '--path', protoPkg, '--json'], { cwd: work });
    assert.equal(protoVal.code, 0);
    assert.equal(asRecord(protoVal.json).ok, true);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test('Orca handoff：支持 dry-run、mock 模拟发送与无 Orca 离线回退（绝不触发真实 bot:Motion 消息）', async () => {
  const work = mkdtempSync(join(tmpdir(), 'mc-handoff-'));
  try {
    const outRoot = join(work, 'collected');
    const col = await runCli(
      [
        'collect',
        '--local-only',
        '--video',
        DIAGONAL_DEMO,
        '--case-id',
        'diagonal-dual-compare',
        '--out',
        outRoot,
        '--library',
        REPO_ROOT,
        '--no-orca',
        '--json',
      ],
      { cwd: work },
    );
    assert.equal(col.code, 0);
    const colJson = asRecord(col.json);

    // 1. mock Orca 发送（模拟 bot:Motion 在线）
    const mockOnline = join(work, 'mock-online.json');
    writeFileSync(
      mockOnline,
      JSON.stringify({
        bots: [{ name: 'Motion', paused: false }],
        repos: [{ displayName: 'vibe-motion', path: REPO_ROOT }],
        sendResponse: { ok: true, result: { messageId: 'mock-msg-001', recipient: 'bot:Motion' } },
      }),
      'utf8',
    );
    const mockRes = await runCli(
      ['handoff', '--package', String(colJson.packageDir), '--mock-orca', mockOnline, '--json'],
      { cwd: work },
    );
    assert.equal(mockRes.code, 0);
    const mockJson = asRecord(mockRes.json);
    assert.equal(mockJson.status, 'mock-sent');
    assert.equal(mockJson.sent, false);
    assert.equal(mockJson.mockSent, true);
    assert.equal(mockJson.targetBot, 'bot:Motion');
    assert.ok(existsSync(String(mockJson.receiptPath)));
    const handoffMsg = readFileSync(String(mockJson.messagePath), 'utf8');
    assert.match(handoffMsg, /local-only/);
    assert.match(handoffMsg, /diagonal-dual-compare/);

    // 2. 无 Orca 离线回退 -> 本地可导入包 + 明确收录状态
    const offlineRes = await runCli(
      ['handoff', '--package', String(colJson.packageDir), '--no-orca', '--library', REPO_ROOT, '--json'],
      { cwd: work },
    );
    assert.equal(offlineRes.code, 0);
    const offlineJson = asRecord(offlineRes.json);
    assert.equal(offlineJson.status, 'local-import-ready');
    assert.equal(offlineJson.collectionStatus, 'local-saved-pending-import');
    assert.equal(offlineJson.sent, false);
    assert.ok(existsSync(String(offlineJson.bundlePath)));

    // 3. 真实本机 Orca 只读 dry-run（绝不真实发送）
    const dryRes = await runCli(
      ['handoff', '--package', String(colJson.packageDir), '--dry-run', '--library', REPO_ROOT, '--json'],
      { cwd: work },
    );
    assert.equal(dryRes.code, 0);
    const dryJson = asRecord(dryRes.json);
    assert.equal(dryJson.sent, false);
    assert.ok(['dry-run', 'local-import-ready'].includes(String(dryJson.status)));
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});
