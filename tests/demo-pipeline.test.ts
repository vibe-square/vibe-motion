import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { attachDemoManifest, parseCaseFile, parseLibrary } from '../scripts/cases.ts';
import { auditEffectSource, validateMeta, type BatchRenderReport, type EffectMeta } from '../scripts/demo/schema.ts';
import { appendReadmeRowsIdempotent, generateNewCaseMarkdown, runIngest } from '../scripts/demo/ingest.ts';
import { extractVariableNames } from '../src/lib/prompt.ts';
import type { DemoManifest } from '../src/data/types.ts';

function sampleMeta(overrides: Partial<EffectMeta> = {}): EffectMeta {
  return {
    id: 'demo-sample-cut',
    caseId: 'demo-sample-cut',
    title: '节奏对照：怎么让开场三秒更有抓手？',
    problem: '开场铺垫太长，观众前三秒划走',
    technique: '首帧直接抛出对比结果，再快速展开两步拆解',
    outcome: '观众两秒内看清前后反差并停留看拆解',
    duration: 6,
    prompt: '请将 {{核心对比}} 置于 0 秒开场，随后按 {{步骤说明}} 快切展开。',
    defaults: {
      核心对比: '旧版 12 秒 vs 新版 3 秒',
      步骤说明: '砍掉寒暄并放大关键操作',
    },
    variant: {
      核心对比: '模型优化前 4.8s vs 优化后 0.6s',
      步骤说明: '首帧放延迟数字并切到实测曲线',
    },
    beats: [
      { at: 0, action: '抛出前后对比大字' },
      { at: 2.0, action: '切入第一步拆解画面' },
      { at: 4.2, action: '结果定格与亮点标出' },
    ],
    source: '原创视觉演示（非搬运外部素材）',
    promptOrigin: '原创',
    ...overrides,
  };
}

test('validateMeta：合法元数据通过校验，变量缺失或变体相同被拒绝', () => {
  const ok = validateMeta(sampleMeta(), 'demo-sample-cut');
  assert.ok(ok.meta);
  assert.equal(ok.diagnostics.filter((d) => d.severity === 'error').length, 0);

  const idMismatch = validateMeta(sampleMeta({ id: 'other-id' }), 'demo-sample-cut');
  assert.equal(idMismatch.meta, null);
  assert.ok(idMismatch.diagnostics.some((d) => d.code === 'meta.id.mismatch'));

  const missingVar = validateMeta(
    sampleMeta({ defaults: { 核心对比: '仅填一个' } }),
    'demo-sample-cut',
  );
  assert.equal(missingVar.meta, null);
  assert.ok(missingVar.diagnostics.some((d) => d.code === 'meta.defaults.missing_var'));

  const sameVariant = validateMeta(
    sampleMeta({
      variant: {
        核心对比: '旧版 12 秒 vs 新版 3 秒',
        步骤说明: '砍掉寒暄并放大关键操作',
      },
    }),
    'demo-sample-cut',
  );
  assert.equal(sameVariant.meta, null);
  assert.ok(sameVariant.diagnostics.some((d) => d.code === 'meta.variant.identical'));
});

test('auditEffectSource：允许本地相对模块，拦截远程链接、网络调用、async draw 与越界导入', () => {
  const dir = mkdtempSync(join(tmpdir(), 'vibe-audit-'));
  try {
    const effectsRoot = join(dir, 'effects');
    const sharedDir = join(effectsRoot, 'shared');
    const okDir = join(effectsRoot, 'batch-01', 'good-demo');
    const badDir = join(effectsRoot, 'batch-01', 'bad-demo');
    mkdirSync(sharedDir, { recursive: true });
    mkdirSync(okDir, { recursive: true });
    mkdirSync(badDir, { recursive: true });

    writeFileSync(join(sharedDir, 'ease.mjs'), 'export const easeOut = (t) => 1 - (1 - t) ** 3;\n');
    writeFileSync(
      join(okDir, 'effect.mjs'),
      "import { easeOut } from '../../shared/ease.mjs';\nexport function draw(ctx, t) { ctx.globalAlpha = easeOut(t); }\n",
    );
    const okDiags = auditEffectSource(join(okDir, 'effect.mjs'), effectsRoot);
    assert.equal(okDiags.filter((d) => d.severity === 'error').length, 0);

    writeFileSync(
      join(badDir, 'effect.mjs'),
      "import foo from 'https://cdn.example.com/x.js';\nexport async function draw() { await fetch('https://x.test'); eval('1'); }\n",
    );
    const badDiags = auditEffectSource(join(badDir, 'effect.mjs'), effectsRoot);
    const codes = new Set(badDiags.map((d) => d.code));
    assert.ok(codes.has('effect.export.draw_async'));
    assert.ok(codes.has('effect.security.remote_url'));
    assert.ok(codes.has('effect.security.network'));
    assert.ok(codes.has('effect.security.dynamic_eval'));
    assert.ok(codes.has('effect.import.non_relative'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('attachDemoManifest：仅挂载渲染与变体双通过的 Demo，保留既有案例字段不变', () => {
  const root = new URL('..', import.meta.url).pathname;
  const readme = readFileSync(join(root, 'README.md'), 'utf8');
  const splitMd = readFileSync(join(root, 'examples', 'split-seam-motion.md'), 'utf8');
  const base = parseLibrary(readme, [{ name: 'split-seam-motion.md', content: splitMd }]);

  const manifest: DemoManifest = {
    version: 1,
    generatedAt: '2026-12-24T00:00:00.000Z',
    items: [
      {
        id: 'split-seam-motion',
        caseId: 'split-seam-motion',
        videoUrl: '/demos/split-seam-motion/demo.mp4',
        posterUrl: '/demos/split-seam-motion/poster.jpg',
        width: 720,
        height: 1280,
        fps: 30,
        duration: 6,
        sizeBytes: 420000,
        source: '参考 Nike 分屏，原创重构视觉演示',
        promptOrigin: '根据观察推导',
        prompt: '使用 {{左画面}} 与 {{右画面}} 贴齐中缝。',
        defaults: { 左画面: '旧流程', 右画面: '新流程' },
        variant: { 左画面: '方案 A', 右画面: '方案 B' },
        beats: [{ at: 0, action: '左右对位' }],
        verification: { renderPassed: true, variantPassed: true, promptReproduced: false },
      },
    ],
  };

  const merged = attachDemoManifest(base, manifest);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].source.author, 'NIKE JAPAN');
  assert.equal(merged[0].status, '参考');
  assert.equal(merged[0].variables.length, 4);
  assert.equal(merged[0].demo?.videoUrl, '/demos/split-seam-motion/demo.mp4');
  assert.equal(merged[0].demo?.verification.promptReproduced, false);

  // 变体未通过的条目不得被挂载
  const failedManifest: DemoManifest = {
    ...manifest,
    items: [
      {
        ...manifest.items[0],
        verification: { renderPassed: true, variantPassed: false, promptReproduced: false },
      },
    ],
  };
  const mergedFailed = attachDemoManifest(base, failedManifest);
  assert.equal(mergedFailed[0].demo, undefined);
});

test('generateNewCaseMarkdown：生成符合模板规范的新案例，状态绝不误标为已复现', () => {
  const meta = sampleMeta();
  const md = generateNewCaseMarkdown(meta);
  const parsed = parseCaseFile(`${meta.caseId}.md`, md, 8);
  assert.equal(parsed.id, meta.caseId);
  assert.equal(parsed.status, '示意');
  assert.ok(parsed.timeline.length >= 3);
  assert.equal(parsed.promptTemplate, meta.prompt);
  assert.deepEqual(
    parsed.variables.map((v) => v.name),
    extractVariableNames(meta.prompt),
  );
  assert.equal(parsed.variables[0].example, meta.defaults['核心对比']);
  assert.match(parsed.testRecord, /不计为“已复现”/);
});

test('runIngest：支持预检、拒绝失败项、保护手工案例、且重复运行严格幂等', () => {
  const dir = mkdtempSync(join(tmpdir(), 'vibe-ingest-'));
  try {
    const repoRoot = join(dir, 'repo');
    const examplesDir = join(repoRoot, 'examples');
    const buildOut = join(dir, 'build-out');
    mkdirSync(examplesDir, { recursive: true });
    mkdirSync(join(buildOut, 'split-seam-motion'), { recursive: true });
    mkdirSync(join(buildOut, 'new-fresh-cut'), { recursive: true });

    const existingCaseContent = readFileSync(
      join(new URL('..', import.meta.url).pathname, 'examples', 'split-seam-motion.md'),
      'utf8',
    );
    writeFileSync(join(examplesDir, 'split-seam-motion.md'), existingCaseContent, 'utf8');

    const readmeInitial = [
      '# vibe-motion',
      '',
      '## 按问题和预期效果找剪法',
      '',
      '| 遇到的问题 | 预期效果 | 怎么剪 | 状态 |',
      '| --- | --- | --- | --- |',
      '| [中缝动作对位分屏：两段不同画面怎么剪成同一个动作？](examples/split-seam-motion.md) | 效果 | 剪法 | 外部参考（提示词未试剪） |',
      '',
      '## 后续章节',
      '',
    ].join('\n');
    writeFileSync(join(repoRoot, 'README.md'), readmeInitial, 'utf8');

    // 伪造已通过的产物文件（仅用于测入库逻辑）
    for (const slug of ['split-seam-motion', 'new-fresh-cut']) {
      writeFileSync(join(buildOut, slug, 'demo.mp4'), Buffer.from('fake-mp4-' + slug));
      writeFileSync(join(buildOut, slug, 'poster.jpg'), Buffer.from('fake-jpg-' + slug));
    }

    const reportWithFailure: BatchRenderReport = {
      version: 1,
      generatedAt: '2026-12-24T00:00:00.000Z',
      sourceDir: join(dir, 'effects'),
      outDir: buildOut,
      config: { width: 720, height: 1280, fps: 30, maxSizeKb: 3072 },
      summary: { total: 2, passed: 1, failed: 1, renderPassed: 1, variantPassed: 1, promptReproduced: 0 },
      items: [
        {
          slug: 'split-seam-motion',
          effectDir: join(dir, 'effects', 'split-seam-motion'),
          meta: sampleMeta({ id: 'split-seam-motion', caseId: 'split-seam-motion' }),
          outputs: {
            videoPath: join(buildOut, 'split-seam-motion', 'demo.mp4'),
            posterPath: join(buildOut, 'split-seam-motion', 'poster.jpg'),
          },
          probe: {
            width: 720,
            height: 1280,
            codec: 'h264',
            pixFmt: 'yuv420p',
            fps: 30,
            frameCount: 180,
            duration: 6,
            audioStreams: 0,
            sizeBytes: 120000,
            faststart: true,
          },
          verification: { renderPassed: true, variantPassed: true, promptReproduced: false },
          passed: true,
          diagnostics: [],
        },
        {
          slug: 'broken-demo',
          effectDir: join(dir, 'effects', 'broken-demo'),
          meta: sampleMeta({ id: 'broken-demo', caseId: 'broken-demo' }),
          outputs: {},
          verification: { renderPassed: false, variantPassed: false, promptReproduced: false },
          passed: false,
          diagnostics: [{ severity: 'error', code: 'visual.black_frames', message: '黑屏帧过多' }],
        },
      ],
    };

    const failReportPath = join(buildOut, 'fail-report.json');
    writeFileSync(failReportPath, JSON.stringify(reportWithFailure), 'utf8');
    const blocked = runIngest({ reportPath: failReportPath, repoRoot, apply: true });
    assert.equal(blocked.ok, false);
    assert.equal(blocked.applied, false);
    assert.equal(blocked.rejected.length, 1);
    assert.equal(existsSync(join(repoRoot, 'public', 'demos', 'manifest.json')), false);

    // 全部通过的报告：先预检，再应用，再重复应用检查幂等
    const passReport: BatchRenderReport = {
      ...reportWithFailure,
      summary: { total: 2, passed: 2, failed: 0, renderPassed: 2, variantPassed: 2, promptReproduced: 0 },
      items: [
        reportWithFailure.items[0],
        {
          ...reportWithFailure.items[0],
          slug: 'new-fresh-cut',
          effectDir: join(dir, 'effects', 'new-fresh-cut'),
          meta: sampleMeta({ id: 'new-fresh-cut', caseId: 'new-fresh-cut' }),
          outputs: {
            videoPath: join(buildOut, 'new-fresh-cut', 'demo.mp4'),
            posterPath: join(buildOut, 'new-fresh-cut', 'poster.jpg'),
          },
        },
      ],
    };
    const passReportPath = join(buildOut, 'pass-report.json');
    writeFileSync(passReportPath, JSON.stringify(passReport), 'utf8');

    const dry = runIngest({ reportPath: passReportPath, repoRoot, apply: false });
    assert.equal(dry.ok, true);
    assert.equal(dry.applied, false);
    assert.equal(dry.accepted.length, 2);
    assert.equal(existsSync(join(examplesDir, 'new-fresh-cut.md')), false);

    const first = runIngest({ reportPath: passReportPath, repoRoot, apply: true });
    assert.equal(first.ok, true);
    assert.equal(first.applied, true);
    assert.equal(first.manifestCount, 2);
    assert.deepEqual(first.addedReadmeRows, ['new-fresh-cut']);
    // 已有手工案例一字未改
    assert.equal(readFileSync(join(examplesDir, 'split-seam-motion.md'), 'utf8'), existingCaseContent);
    // 新案例已创建且可被解析
    assert.equal(existsSync(join(examplesDir, 'new-fresh-cut.md')), true);
    // 模拟人工编辑新案例后重跑入库：绝不能覆写手工改动，也不能重复写入 README 行
    const editedNote = '\n<!-- 手工补充说明 -->\n';
    writeFileSync(
      join(examplesDir, 'new-fresh-cut.md'),
      readFileSync(join(examplesDir, 'new-fresh-cut.md'), 'utf8') + editedNote,
      'utf8',
    );
    const second = runIngest({ reportPath: passReportPath, repoRoot, apply: true });
    assert.equal(second.ok, true);
    assert.equal(second.applied, true);
    assert.equal(second.manifestCount, 2);
    assert.deepEqual(second.addedReadmeRows, []);
    assert.ok(readFileSync(join(examplesDir, 'new-fresh-cut.md'), 'utf8').includes('手工补充说明'));
    const readmeAfter = readFileSync(join(repoRoot, 'README.md'), 'utf8');
    assert.equal((readmeAfter.match(/examples\/new-fresh-cut\.md/g) ?? []).length, 1);
    assert.equal((readmeAfter.match(/examples\/split-seam-motion\.md/g) ?? []).length, 1);

    // 确认 appendReadmeRowsIdempotent 本身也是幂等的
    const again = appendReadmeRowsIdempotent(readmeAfter, [
      { caseId: 'new-fresh-cut', row: '| dup | a | b | c |' },
    ]);
    assert.deepEqual(again.addedCaseIds, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('已入库的 10 组原创 Demo 清单、静态成片与案例关联完整且未误标复现', () => {
  const root = new URL('..', import.meta.url).pathname;
  const manifestPath = join(root, 'public', 'demos', 'manifest.json');
  assert.equal(existsSync(manifestPath), true, 'public/demos/manifest.json 应已生成');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as DemoManifest;
  assert.equal(manifest.items.length, 10);

  const readme = readFileSync(join(root, 'README.md'), 'utf8');
  const caseFiles = [
    'split-seam-motion.md',
    'kinetic-type-interact.md',
    'double-action-impact.md',
    'whip-silhouette-release.md',
    'progressive-cuts-slowmo.md',
    'point-first.md',
    'question-contrast.md',
    'local-focus-spotlight.md',
    'shape-match-transition.md',
    'rhythmic-type-layout.md',
  ].map((name) => ({ name, content: readFileSync(join(root, 'examples', name), 'utf8') }));

  const attached = attachDemoManifest(parseLibrary(readme, caseFiles), manifest);
  assert.equal(attached.length, 10);
  for (const rec of attached) {
    assert.ok(rec.demo, `${rec.id} 应挂载原创 Demo`);
    assert.equal(rec.demo.verification.renderPassed, true);
    assert.equal(rec.demo.verification.variantPassed, true);
    assert.equal(rec.demo.verification.promptReproduced, false);
    assert.notEqual(rec.status, '已复现');
    const videoFile = join(root, 'public', rec.demo.videoUrl.replace(/^\/+/, ''));
    const posterFile = join(root, 'public', rec.demo.posterUrl.replace(/^\/+/, ''));
    assert.equal(existsSync(videoFile), true, `missing ${videoFile}`);
    assert.equal(existsSync(posterFile), true, `missing ${posterFile}`);
  }
});
