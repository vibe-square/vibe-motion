import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseLibrary, parseCaseFile } from '../scripts/cases.ts';
import { filterCases, hasActiveFilter, type CaseFilter } from '../src/lib/query.ts';
import { resolvePrompt, extractVariableNames } from '../src/lib/prompt.ts';
import { renderInline } from '../src/lib/inline.ts';

const root = new URL('..', import.meta.url).pathname;
const readme = readFileSync(join(root, 'README.md'), 'utf8');
const files = readdirSync(join(root, 'examples'))
  .filter((name) => name.endsWith('.md'))
  .map((name) => ({ name, content: readFileSync(join(root, 'examples', name), 'utf8') }));

const cases = parseLibrary(readme, files);
const byId = (id: string) => {
  const found = cases.find((c) => c.id === id);
  assert.ok(found, `missing case ${id}`);
  return found;
};

test('解析 README 索引顺序与全部真实案例（保留首批 10 条顺序并支持后续批次扩展）', () => {
  assert.ok(cases.length >= 11, `expected >= 11 cases, got ${cases.length}`);
  assert.deepEqual(
    cases.slice(0, 10).map((c) => c.id),
    [
      'split-seam-motion',
      'kinetic-type-interact',
      'double-action-impact',
      'whip-silhouette-release',
      'progressive-cuts-slowmo',
      'point-first',
      'question-contrast',
      'local-focus-spotlight',
      'shape-match-transition',
      'rhythmic-type-layout',
    ],
  );
  assert.deepEqual(
    cases.map((c) => c.order),
    cases.map((_, idx) => idx + 1),
  );
  assert.ok(cases.filter((c) => c.status === '参考').length >= 6);
  assert.ok(cases.filter((c) => c.status === '示意').length >= 5);
  assert.equal(cases.filter((c) => c.status === '已复现').length, 0);
  // 模板文件不被当作案例
  assert.ok(!cases.some((c) => c.id === 'TEMPLATE'));
  // 所有案例 ID 均唯一
  assert.equal(new Set(cases.map((c) => c.id)).size, cases.length);
});

test('每条案例的必备内容都非空，提示词变量与模板一致', () => {
  for (const c of cases) {
    assert.ok(c.title.length > 4, `${c.id} title`);
    assert.ok(c.shortTitle.length > 0, `${c.id} shortTitle`);
    assert.ok(c.expectedEffect.length > 0, `${c.id} expectedEffect`);
    assert.ok(c.technique.length > 0, `${c.id} technique`);
    assert.ok(c.displayScope.length > 0, `${c.id} displayScope`);
    assert.ok(c.materials.length > 0, `${c.id} materials`);
    assert.ok(c.before.text.length > 0, `${c.id} before`);
    assert.ok(c.after.text.length > 0, `${c.id} after`);
    assert.ok(c.timeline.length >= 3, `${c.id} timeline rows`);
    for (const row of c.timeline) {
      assert.ok(row.time && row.source && row.action, `${c.id} timeline cell`);
    }
    assert.ok(c.promptTemplate.length > 40, `${c.id} prompt`);
    assert.ok(c.variables.length >= 1, `${c.id} variables`);
    assert.ok(c.review.length > 0, `${c.id} review`);
    assert.ok(c.testRecord.length > 0, `${c.id} testRecord`);
    // 模板里出现的变量都应当在变量说明里列出
    for (const name of extractVariableNames(c.promptTemplate)) {
      assert.ok(
        c.variables.some((v) => v.name === name),
        `${c.id} variable ${name} has no description`,
      );
    }
    // 预留字段当前为空数组，不伪造贡献者或演示
    assert.deepEqual(c.contributors, []);
    assert.deepEqual(c.demos, []);
  }
});

test('Apple 字与手互动案例解析出准确出处、时间段与 5 个变量', () => {
  const c = byId('kinetic-type-interact');
  assert.equal(c.shortTitle, '字与手和界面互动');
  assert.equal(c.problem, '大字标题怎么不显得像静态贴图？');
  assert.equal(c.status, '参考');
  assert.equal(c.source.kind, 'external');
  assert.equal(c.source.title, 'Introducing Apple Creator Studio');
  assert.equal(c.source.timeRange, '00:16–00:23');
  assert.equal(c.source.author, 'Apple');
  assert.match(c.source.url ?? '', /youtube\.com\/watch\?v=ISYIEmQxs2M&t=16s/);
  assert.match(c.source.authorNote ?? '', /官方发布频道 Apple/);
  assert.deepEqual(
    c.variables.map((v) => v.name),
    ['短语一', '短语二', '短语三', '短语四', '交互动作素材'],
  );
  assert.equal(c.variables[0].example, '换风格');
  assert.equal(c.variables[3].example, '全删掉');
  assert.match(c.promptTemplate, /\{\{短语一\}\}/);
  assert.match(c.promptTemplate, /\{\{交互动作素材\}\}/);
  assert.equal(c.before.label, '剪前');
  assert.equal(c.after.label, '剪后');
});

test('不同写法的来源、状态与剪前剪后标签都能解析', () => {
  const double = byId('double-action-impact');
  assert.equal(double.before.label, '剪前（卡在接触点切走）');
  assert.equal(double.after.label, '剪后（跨镜头重叠接触瞬间）');
  assert.equal(double.source.author, 'Every Frame a Painting');
  assert.equal(double.source.timeRange, '05:47–06:16');
  assert.match(double.source.url ?? '', /t=347s/);

  const progressive = byId('progressive-cuts-slowmo');
  assert.equal(progressive.source.author, '南门录像厅');
  assert.equal(progressive.source.timeRange, '03:08–03:34');
  assert.equal(progressive.source.title, '「剪辑节奏」如何剪出高级感！控制画面节奏？');

  const whip = byId('whip-silhouette-release');
  assert.equal(whip.source.author, 'Leonardo Dalessandri');
  assert.equal(whip.source.timeRange, '01:55–01:59');

  const split = byId('split-seam-motion');
  assert.equal(split.source.author, 'NIKE JAPAN');
  assert.equal(split.source.timeRange, '00:16–00:20');

  const point = byId('point-first');
  assert.equal(point.source.kind, 'text');
  assert.equal(point.source.url, undefined);
  assert.equal(point.source.timeRange, undefined);
  assert.match(point.source.note, /文字示意/);
  assert.equal(point.shortTitle, '开头绕太久，怎么更快说到重点');
  assert.equal(point.problem, '');

  const q = byId('question-contrast');
  assert.equal(q.source.kind, 'text');
  assert.equal(q.status, '示意');
});

test('节奏与切点表格的说明段落与行数', () => {
  const split = byId('split-seam-motion');
  assert.match(split.timelineIntro, /下表先记原片/);
  assert.equal(split.timeline.length, 3);
  const kinetic = byId('kinetic-type-interact');
  assert.equal(kinetic.timeline.length, 4);
  assert.match(kinetic.timeline[0].time, /原片 00:16\.8–00:17\.8/);
});

test('新增案例即使还没写进 README 也能被读入（稳定内容 ID = 文件名）', () => {
  const sample = [
    '# 示例手法：测试问题怎么改？',
    '',
    '- **预期效果** 测试效果',
    '- **怎么剪** 测试剪法',
    '- **状态** 示意',
    '- **参考来源** 无原片。文字示意。',
    '- **展示范围** 仅文字。',
    '- **需要的素材** 一段口播。',
    '',
    '## 剪前与剪后',
    '',
    '- **剪前** 旧顺序',
    '- **剪后** 新顺序',
    '',
    '## 节奏与切点',
    '',
    '| 成片时间 | 取自原素材 | 画面与声音 |',
    '| --- | --- | --- |',
    '| 00:00–00:02 | 口播 00:00–00:02 | 只有一句。 |',
    '',
    '## 可复制提示词',
    '',
    '- `{{口播}}` = 一段口播（如“示例口播”）',
    '',
    '```text',
    '请用 {{口播}} 试剪。',
    '```',
    '',
    '## 回看与实测',
    '',
    '- **怎么回看** 看第一句。',
    '- **实测记录** 未实测。',
  ].join('\n');
  const rec = parseCaseFile('new-sample.md', sample, 8);
  assert.equal(rec.id, 'new-sample');
  assert.equal(rec.shortTitle, '示例手法');
  assert.equal(rec.problem, '测试问题怎么改？');
  assert.deepEqual(rec.variables.map((v) => v.name), ['口播']);
  assert.equal(rec.variables[0].example, '示例口播');
  assert.equal(rec.promptTemplate, '请用 {{口播}} 试剪。');
});

test('可选贡献者、复现演示与原片作者分开解析', () => {
  const sample = [
    '# 示例剪法：问题？',
    '',
    '- **预期效果** 效果',
    '- **怎么剪** 剪法',
    '- **状态** 已复现',
    '- **参考来源** [原片标题（00:01–00:05）](https://example.com/watch?v=abc&t=1s)，官方发布频道 原片作者',
    '- **展示范围** 仅作者许可范围内展示。',
    '- **需要的素材** 素材。',
    '- **贡献者** 整理甲、提示词乙',
    '- **复现演示** [试剪成片（00:00–00:05）](https://example.com/demo)',
    '',
    '## 剪前与剪后',
    '',
    '- **剪前** 甲',
    '- **剪后** 乙',
    '',
    '## 节奏与切点',
    '',
    '| 成片时间 | 取自原素材 | 画面与声音 |',
    '| --- | --- | --- |',
    '| 00:00–00:02 | 口播 | 说明 |',
    '',
    '## 可复制提示词',
    '',
    '- `{{素材}}` = 素材',
    '',
    '```text',
    '用 {{素材}}。',
    '```',
    '',
    '## 回看与实测',
    '',
    '- **怎么回看** 回看。',
    '- **实测记录** 已实测。',
  ].join('\n');
  const rec = parseCaseFile('with-contrib.md', sample, 9);
  assert.equal(rec.source.author, '原片作者');
  assert.deepEqual(rec.contributors.map((c) => c.name), ['整理甲', '提示词乙']);
  assert.equal(rec.demos.length, 1);
  assert.equal(rec.demos[0].label, '试剪成片（00:00–00:05）');
  assert.equal(rec.demos[0].url, 'https://example.com/demo');
});

const baseFilter: CaseFilter = { query: '', scope: 'all', status: 'all' };
const ids = (filter: Partial<CaseFilter>) => filterCases(cases, { ...baseFilter, ...filter }).map((c) => c.id);

test('按问题、手法、预期效果分别筛选', () => {
  assert.deepEqual(ids({ query: '静态贴图', scope: 'problem' }), ['kinetic-type-interact']);
  // “静态贴图”只在问题标题里；效果字段没有这个词
  assert.deepEqual(ids({ query: '静态贴图', scope: 'effect' }), []);
  // “标题”确实出现在预期效果（“PPT 标题”）里，效果范围也应该找到
  assert.deepEqual(ids({ query: '标题', scope: 'effect' }), ['kinetic-type-interact']);
  assert.ok(ids({ query: '动作', scope: 'effect' }).includes('split-seam-motion'));
  assert.ok(ids({ query: '动作', scope: 'effect' }).includes('double-action-impact'));
  assert.deepEqual(ids({ query: '分屏', scope: 'technique' }), ['split-seam-motion']);
  assert.deepEqual(ids({ query: '静态贴图', scope: 'all' }), ['kinetic-type-interact']);
});

test('状态筛选、组合筛选与无结果', () => {
  assert.deepEqual(ids({ status: '示意' }), [
    'point-first',
    'question-contrast',
    'local-focus-spotlight',
    'shape-match-transition',
    'rhythmic-type-layout',
  ]);
  assert.deepEqual(ids({ status: '已复现' }), []);
  assert.deepEqual(ids({ query: '快切', scope: 'all' }), ['whip-silhouette-release', 'progressive-cuts-slowmo']);
  assert.deepEqual(ids({ query: '切镜 发飘', scope: 'all' }), ['double-action-impact']);
  assert.deepEqual(ids({ query: '不存在的关键词xyz' }), []);
  const trimmedTitleHits = ids({ query: '  标题  ' });
  assert.deepEqual(trimmedTitleHits, ids({ query: '标题' }));
  assert.ok(trimmedTitleHits.includes('kinetic-type-interact'));
  assert.ok(trimmedTitleHits.includes('rhythmic-type-layout'));
  assert.equal(ids({}).length, cases.length);
  assert.equal(filterCases(cases, baseFilter).length, cases.length);
});

test('不按平台或创作场景分类：结果只由问题、效果、手法与文本决定', () => {
  // 搜平台名不应命中（标题、手法、来源里都没有平台字段）
  assert.deepEqual(ids({ query: '抖音', scope: 'all' }), []);
  assert.deepEqual(ids({ query: '哔哩哔哩', scope: 'all' }), []);
  // 搜索原片作者仍可在全部范围内找到对应案例
  assert.deepEqual(ids({ query: 'Apple', scope: 'all' }), ['kinetic-type-interact']);
});

test('筛选状态判断与清除后恢复全部', () => {
  assert.equal(hasActiveFilter(baseFilter), false);
  assert.equal(hasActiveFilter({ ...baseFilter, query: ' ' }), false);
  assert.equal(hasActiveFilter({ ...baseFilter, query: '标题' }), true);
  assert.equal(hasActiveFilter({ ...baseFilter, scope: 'effect' }), true);
  assert.equal(hasActiveFilter({ ...baseFilter, status: '参考' }), true);
  assert.equal(filterCases(cases, baseFilter).length, cases.length);
});

test('提示词替换变量：全部替换、重复替换、未填写保留占位', () => {
  const tpl = '用 {{短语一}} 和 {{短语二}}，再说 {{短语一}}。';
  const r1 = resolvePrompt(tpl, { 短语一: '换风格', 短语二: '点一下' });
  assert.equal(r1.text, '用 换风格 和 点一下，再说 换风格。');
  assert.deepEqual(r1.remaining, []);

  const r2 = resolvePrompt(tpl, { 短语一: '  换风格  ' });
  assert.equal(r2.text, '用 换风格 和 {{短语二}}，再说 换风格。');
  assert.deepEqual(r2.remaining, ['短语二']);

  const r3 = resolvePrompt(tpl, {});
  assert.equal(r3.text, tpl);
  assert.deepEqual(r3.remaining, ['短语一', '短语二']);
});

test('提示词替换把用户输入当作普通文本（$& 等不会被当作替换模式）', () => {
  const r = resolvePrompt('素材：{{素材}}', { 素材: "$& $1 $$ $' <script>" });
  assert.equal(r.text, "素材：$& $1 $$ $' <script>");
  assert.deepEqual(extractVariableNames('{{a}} {{ b }} {{a}}'), ['a', 'b']);
});

test('行内格式安全转义并高亮代码与变量', () => {
  const html = renderInline('用 `Prompt it.` 和 {{短语一}}，<b>不是标签</b>');
  assert.ok(!html.includes('<b>'));
  assert.ok(html.includes('&lt;b&gt;'));
  assert.ok(html.includes('<code>Prompt it.</code>'));
  assert.ok(html.includes('{{短语一}}'));
});

test('batch-05 三条新增案例解析、出处、变量与去重检索全部正确且保留既有 26 条', () => {
  assert.equal(cases.length, 29);
  const batch05Ids = ['chart-collapse-reveal', 'counter-mask-reveal', 'thread-workflow-guide'] as const;
  for (const id of batch05Ids) {
    assert.equal(cases.filter((c) => c.id === id).length, 1, `${id} should appear exactly once`);
    const c = byId(id);
    assert.equal(c.status, '参考');
    assert.match(c.promptIntro, /根据观察推导/);
    assert.match(c.promptIntro, /原文不可得/);
    assert.match(c.source.note, /音频未核实/);
    assert.match(c.testRecord, /promptReproduced=false/);
    assert.ok(c.variables.length >= 6, `${id} should have >=6 replaceable variables`);
  }

  const chart = byId('chart-collapse-reveal');
  assert.equal(chart.shortTitle, '数据连续变形');
  assert.match(chart.source.note, /Cursor · X/);
  assert.match(chart.source.note, /00:06\.31/);
  assert.match(chart.source.note, /00:08\.46/);
  assert.ok(ids({ query: '种子点', scope: 'effect' }).includes('chart-collapse-reveal'));
  assert.ok(ids({ query: '一换图就割裂', scope: 'problem' }).includes('chart-collapse-reveal'));
  const chartGroupsVar = chart.variables.find((v) => v.name === '三组名称');
  assert.equal(chartGroupsVar?.example, '概念不清｜遗漏步骤｜审题偏差');
  assert.ok(!chart.technique.includes('桥接'), 'chart-collapse-reveal must not mention cross-group bridge links');
  const chartEffectSrc = readFileSync(join(root, 'effects', 'batch-05', 'chart-collapse-reveal', 'effect.mjs'), 'utf8');
  assert.ok(!chartEffectSrc.includes('group: -1'), 'chart-collapse-reveal effect must not add cross-group links');
  assert.ok(!chartEffectSrc.includes('步骤跳步'), 'chart-collapse-reveal effect must use 遗漏步骤');

  const counter = byId('counter-mask-reveal');
  assert.equal(counter.shortTitle, '计数标签放大转场');
  assert.match(counter.source.note, /Motionimo · X/);
  assert.match(counter.source.note, /00:02\.04/);
  assert.match(counter.source.note, /00:02\.71/);
  assert.ok(ids({ query: '数字标签', scope: 'technique' }).includes('counter-mask-reveal'));
  assert.ok(ids({ query: '一一对应', scope: 'effect' }).includes('counter-mask-reveal'));

  const thread = byId('thread-workflow-guide');
  assert.equal(thread.shortTitle, '一根线串起工作流');
  assert.match(thread.source.note, /Tyler Mommsen · YouTube/);
  assert.match(thread.source.note, /00:04\.08/);
  assert.match(thread.source.note, /00:07\.88/);
  assert.match(thread.source.note, /00:11\.67/);
  assert.match(thread.source.note, /00:15\.47/);
  assert.ok(ids({ query: '三选一', scope: 'effect' }).includes('thread-workflow-guide'));
  assert.ok(ids({ query: '输入框光标', scope: 'technique' }).includes('thread-workflow-guide'));
  assert.ok(!thread.promptTemplate.includes('三张剪法'), 'should not use unnatural classifier 三张剪法');
});
