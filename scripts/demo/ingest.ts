import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { DemoManifest, PlayableDemo } from '../../src/data/types.ts';
import { extractVariableNames } from '../../src/lib/prompt.ts';
import type { BatchRenderReport, EffectMeta, EffectRenderResult } from './schema.ts';

export interface IngestOptions {
  reportPath: string;
  repoRoot: string;
  publicDemosDir?: string;
  examplesDir?: string;
  readmePath?: string;
  apply: boolean;
  allowPartial?: boolean;
}

export interface IngestPlanItem {
  slug: string;
  caseId: string;
  title: string;
  mode: 'attach-existing' | 'create-new';
  readmeAction: 'already-indexed' | 'append-row';
  videoDest: string;
  posterDest: string;
  caseFilePath: string;
  demoEntry: PlayableDemo;
}

export interface IngestResult {
  applied: boolean;
  ok: boolean;
  accepted: IngestPlanItem[];
  rejected: Array<{ slug: string; reasons: string[] }>;
  manifestPath: string;
  manifestCount: number;
  createdCaseFiles: string[];
  preservedCaseFiles: string[];
  addedReadmeRows: string[];
}

function formatSeconds(sec: number): string {
  const clamped = Math.max(0, sec);
  const mins = Math.floor(clamped / 60);
  const rem = clamped - mins * 60;
  const whole = Math.floor(rem);
  const tenths = Math.round((rem - whole) * 10);
  const mm = String(mins).padStart(2, '0');
  const ss = String(whole).padStart(2, '0');
  return tenths > 0 && tenths < 10 ? `${mm}:${ss}.${tenths}` : `${mm}:${ss}`;
}

function stripTrailingPeriod(text: string): string {
  return text.trim().replace(/[。．.]+$/, '');
}

function escapeTableCell(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
}

function deriveCaseStatus(meta: EffectMeta): '参考' | '示意' {
  return /https?:\/\//i.test(meta.source) ? '参考' : '示意';
}

function formatHeading(meta: EffectMeta): string {
  if (meta.title.includes('：')) return meta.title.trim();
  if (meta.problem && meta.problem !== meta.title) {
    return `${meta.title.trim()}：${meta.problem.trim()}`;
  }
  return meta.title.trim();
}

function buildTimelineRows(meta: EffectMeta): Array<{ time: string; source: string; action: string }> {
  const beats = meta.beats.slice().sort((a, b) => a.at - b.at);
  const rows: Array<{ time: string; source: string; action: string }> = [];
  for (let i = 0; i < beats.length; i++) {
    const start = beats[i].at;
    const end = i + 1 < beats.length ? beats[i + 1].at : meta.duration;
    rows.push({
      time: `演示示意 ${formatSeconds(start)}–${formatSeconds(Math.max(start, end))}`,
      source: '原创视觉演示（或自有对应素材）',
      action: beats[i].action,
    });
  }
  // 保证至少 3 行以符合案例结构要求
  while (rows.length < 3) {
    const idx = rows.length;
    const segStart = (meta.duration / 3) * idx;
    const segEnd = (meta.duration / 3) * (idx + 1);
    rows.push({
      time: `演示示意 ${formatSeconds(segStart)}–${formatSeconds(segEnd)}`,
      source: '原创视觉演示（或自有对应素材）',
      action: idx === 0 ? meta.technique : meta.outcome,
    });
  }
  return rows;
}

/**
 * 为尚未收录的新剪法生成符合 examples/TEMPLATE.md 约定的中文案例文档。
 * 绝不将程序渲染的视觉演示误标为“已复现”。
 */
export function generateNewCaseMarkdown(meta: EffectMeta): string {
  const status = deriveCaseStatus(meta);
  const heading = formatHeading(meta);
  const vars = extractVariableNames(meta.prompt);
  const varLines = vars.map((name) => {
    const defVal = meta.defaults[name] ?? '';
    const varVal = meta.variant[name] ?? '';
    const examplePart = defVal ? `（如“${defVal}”${varVal && varVal !== defVal ? `，可换为“${varVal}”` : ''}）` : '';
    return `- \`{{${name}}}\` = 对应画面、文字或操作素材${examplePart}`;
  });
  const timelineRows = buildTimelineRows(meta);
  const tableLines = timelineRows.map(
    (r) => `| ${escapeTableCell(r.time)} | ${escapeTableCell(r.source)} | ${escapeTableCell(r.action)} |`,
  );

  const sourceLine = `${meta.source}（提示词来历：${meta.promptOrigin}）`;
  const displayScope =
    status === '参考'
      ? '本站原创视觉演示视频与封面可站内播放；外部参考仅保留出处说明与剪法观察，不搬运第三方画面或音轨。'
      : '本站原创图形与文案视觉演示，视频（无音轨）与封面可站内播放；提示词尚未用真实拍摄素材独立试剪。';

  return [
    `# ${heading}`,
    '',
    `- **预期效果** ${meta.outcome}`,
    `- **怎么剪** ${meta.technique}`,
    `- **状态** ${status}`,
    `- **参考来源** ${sourceLine}`,
    `- **展示范围** ${displayScope}`,
    `- **需要的素材** 按下方变量准备对应文字、画面或操作素材（示例见默认值与变体参数）。`,
    '',
    '## 剪前与剪后',
    '',
    `- **剪前** ${meta.problem}`,
    `- **剪后** ${stripTrailingPeriod(meta.technique)}，最终达成“${stripTrailingPeriod(meta.outcome)}”。站内已附 ${meta.duration} 秒原创视觉演示供回看节奏。`,
    '',
    '## 节奏与切点',
    '',
    '下表为原创视觉演示的示意节拍；用于自有素材时，按语速与动作幅度微调起止秒数。',
    '',
    '| 成片时间 | 取自原素材 | 画面与声音 |',
    '| --- | --- | --- |',
    ...tableLines,
    '',
    '## 可复制提示词',
    '',
    `提示词来历：${meta.promptOrigin}。尚未用真实拍摄素材独立试剪，请按自己的素材替换以下变量后试用。`,
    '',
    ...varLines,
    '',
    '```text',
    meta.prompt.trim(),
    '```',
    '',
    '## 回看与实测',
    '',
    `- **怎么回看** 静音回看站内 ${meta.duration} 秒视觉演示的关键节拍，再对照自己套用提示词前后的版本，检查是否达到“${stripTrailingPeriod(meta.outcome)}”。`,
    `- **实测记录** 站内原创视觉演示已通过离线渲染与变体替换验证（renderPassed / variantPassed）；提示词尚未用真实拍摄素材独立试剪（promptReproduced=false），不计为“已复现”。`,
    '',
  ].join('\n');
}

function buildReadmeRow(meta: EffectMeta): string {
  const heading = escapeTableCell(formatHeading(meta));
  const outcome = escapeTableCell(meta.outcome);
  const technique = escapeTableCell(meta.technique);
  const status = deriveCaseStatus(meta);
  const statusLabel =
    status === '参考' ? '外部参考 + 原创 Demo（提示词未试剪）' : '示意 + 原创 Demo（提示词未试剪）';
  return `| [${heading}](examples/${meta.caseId}.md) | ${outcome} | ${technique} | ${statusLabel} |`;
}

/** 幂等地向 README.md 案例索引表末尾追加缺失行；若已存在该案例链接则跳过。 */
export function appendReadmeRowsIdempotent(
  readmeContent: string,
  rows: Array<{ caseId: string; row: string }>,
): { nextContent: string; addedCaseIds: string[] } {
  const lines = readmeContent.replace(/\r\n?/g, '\n').split('\n');
  const pending = rows.filter(
    ({ caseId }) => !readmeContent.includes(`(examples/${caseId}.md)`),
  );
  if (pending.length === 0) {
    return { nextContent: readmeContent, addedCaseIds: [] };
  }

  // 找到案例索引表最后一行（包含 ](examples/ 的表格行）
  let lastTableRowIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].trim().startsWith('|') && lines[i].includes('](examples/')) {
      lastTableRowIdx = i;
    }
  }
  if (lastTableRowIdx < 0) {
    throw new Error('无法在 README.md 中定位案例索引表');
  }

  const inserted = pending.map((p) => p.row);
  lines.splice(lastTableRowIdx + 1, 0, ...inserted);
  return {
    nextContent: lines.join('\n'),
    addedCaseIds: pending.map((p) => p.caseId),
  };
}

function toPlayableDemo(item: EffectRenderResult): PlayableDemo {
  if (!item.meta || !item.probe) {
    throw new Error(`条目 ${item.slug} 缺少 meta 或 probe 数据`);
  }
  return {
    id: item.meta.id,
    caseId: item.meta.caseId,
    videoUrl: `/demos/${item.slug}/demo.mp4`,
    posterUrl: `/demos/${item.slug}/poster.jpg`,
    width: item.probe.width,
    height: item.probe.height,
    fps: Math.round(item.probe.fps),
    duration: Number(item.probe.duration.toFixed(2)),
    sizeBytes: item.probe.sizeBytes,
    source: item.meta.source,
    promptOrigin: item.meta.promptOrigin,
    prompt: item.meta.prompt,
    defaults: { ...item.meta.defaults },
    variant: { ...item.meta.variant },
    beats: item.meta.beats.map((b) => ({ at: b.at, action: b.action })),
    verification: {
      renderPassed: item.verification.renderPassed,
      variantPassed: item.verification.variantPassed,
      promptReproduced: false,
      verifiedAt: item.verification.verifiedAt,
    },
  };
}

/**
 * 批量预检与幂等入库：
 * - 拒绝所有渲染、解码、播放或变体验证失败的条目；
 * - 按稳定 caseId 幂等更新 public/demos/manifest.json 与静态资源，不重复生成；
 * - 严格保护已有手工案例 Markdown，不覆写原有来源、变量、状态或文案；
 * - 仅为新 caseId 自动生成符合模板的案例文件并追加 README 索引行。
 */
export function runIngest(options: IngestOptions): IngestResult {
  const repoRoot = resolve(options.repoRoot);
  const reportPath = resolve(options.reportPath);
  const publicDemosDir = resolve(options.publicDemosDir ?? join(repoRoot, 'public', 'demos'));
  const examplesDir = resolve(options.examplesDir ?? join(repoRoot, 'examples'));
  const readmePath = resolve(options.readmePath ?? join(repoRoot, 'README.md'));
  const manifestPath = join(publicDemosDir, 'manifest.json');

  if (!existsSync(reportPath)) {
    throw new Error(`找不到渲染报告：${reportPath}`);
  }
  const report = JSON.parse(readFileSync(reportPath, 'utf8')) as BatchRenderReport;
  const readmeContent = readFileSync(readmePath, 'utf8');

  const accepted: IngestPlanItem[] = [];
  const rejected: Array<{ slug: string; reasons: string[] }> = [];
  const seenCaseIds = new Set<string>();

  for (const item of report.items) {
    const reasons: string[] = [];
    if (!item.passed) reasons.push('综合校验未通过');
    if (!item.verification?.renderPassed) reasons.push('renderPassed=false');
    if (!item.verification?.variantPassed) reasons.push('variantPassed=false');
    if (!item.meta) reasons.push('缺少有效 meta.json');
    if (!item.probe) reasons.push('缺少 ffprobe 校验结果');
    if (!item.outputs.videoPath || !existsSync(item.outputs.videoPath)) reasons.push('缺少成片 demo.mp4');
    if (!item.outputs.posterPath || !existsSync(item.outputs.posterPath)) reasons.push('缺少封面 poster.jpg');
    for (const d of item.diagnostics) {
      if (d.severity === 'error') reasons.push(`[${d.code}] ${d.message}`);
    }
    if (item.meta && seenCaseIds.has(item.meta.caseId)) {
      reasons.push(`重复的 caseId "${item.meta.caseId}"`);
    }

    if (reasons.length > 0 || !item.meta) {
      rejected.push({ slug: item.slug, reasons: [...new Set(reasons)] });
      continue;
    }

    seenCaseIds.add(item.meta.caseId);
    const caseFilePath = join(examplesDir, `${item.meta.caseId}.md`);
    const caseExists = existsSync(caseFilePath);
    const readmeIndexed = readmeContent.includes(`(examples/${item.meta.caseId}.md)`);

    accepted.push({
      slug: item.slug,
      caseId: item.meta.caseId,
      title: item.meta.title,
      mode: caseExists ? 'attach-existing' : 'create-new',
      readmeAction: readmeIndexed ? 'already-indexed' : 'append-row',
      videoDest: join(publicDemosDir, item.slug, 'demo.mp4'),
      posterDest: join(publicDemosDir, item.slug, 'poster.jpg'),
      caseFilePath,
      demoEntry: toPlayableDemo(item),
    });
  }

  const ok = rejected.length === 0 || Boolean(options.allowPartial);

  // 读取已有 manifest 做幂等合并（按 caseId 去重）
  const mergedByCaseId = new Map<string, PlayableDemo>();
  if (existsSync(manifestPath)) {
    try {
      const existing = JSON.parse(readFileSync(manifestPath, 'utf8')) as DemoManifest;
      for (const prev of existing.items ?? []) {
        if (prev?.caseId) mergedByCaseId.set(prev.caseId, prev);
      }
    } catch {
      // 若旧 manifest 损坏，按新入库清单重建
    }
  }
  for (const plan of accepted) {
    mergedByCaseId.set(plan.caseId, plan.demoEntry);
  }
  const mergedItems = [...mergedByCaseId.values()].sort((a, b) => a.caseId.localeCompare(b.caseId));

  const createdCaseFiles: string[] = [];
  const preservedCaseFiles: string[] = [];
  let addedReadmeRows: string[] = [];

  for (const plan of accepted) {
    if (plan.mode === 'create-new') createdCaseFiles.push(plan.caseFilePath);
    else preservedCaseFiles.push(plan.caseFilePath);
  }

  if (options.apply && ok) {
    mkdirSync(publicDemosDir, { recursive: true });
    for (const plan of accepted) {
      const srcItem = report.items.find((i) => i.slug === plan.slug);
      if (!srcItem?.outputs.videoPath || !srcItem.outputs.posterPath || !srcItem.meta) continue;
      mkdirSync(join(publicDemosDir, plan.slug), { recursive: true });
      copyFileSync(srcItem.outputs.videoPath, plan.videoDest);
      copyFileSync(srcItem.outputs.posterPath, plan.posterDest);

      if (plan.mode === 'create-new' && !existsSync(plan.caseFilePath)) {
        mkdirSync(examplesDir, { recursive: true });
        writeFileSync(plan.caseFilePath, generateNewCaseMarkdown(srcItem.meta), 'utf8');
      }
    }

    let existingItemsJson = '';
    if (existsSync(manifestPath)) {
      try {
        const prev = JSON.parse(readFileSync(manifestPath, 'utf8')) as DemoManifest;
        existingItemsJson = JSON.stringify(prev.items ?? []);
      } catch {
        existingItemsJson = '';
      }
    }
    const nextItemsJson = JSON.stringify(mergedItems);
    if (existingItemsJson !== nextItemsJson) {
      const nextManifest: DemoManifest = {
        version: 1,
        generatedAt: new Date().toISOString(),
        items: mergedItems,
      };
      writeFileSync(manifestPath, JSON.stringify(nextManifest, null, 2) + '\n', 'utf8');
    }

    const rowsToAppend = accepted
      .filter((p) => p.readmeAction === 'append-row')
      .map((p) => {
        const srcItem = report.items.find((i) => i.slug === p.slug)!;
        return { caseId: p.caseId, row: buildReadmeRow(srcItem.meta!) };
      });
    if (rowsToAppend.length > 0) {
      const updated = appendReadmeRowsIdempotent(readmeContent, rowsToAppend);
      if (updated.addedCaseIds.length > 0) {
        writeFileSync(readmePath, updated.nextContent, 'utf8');
        addedReadmeRows = updated.addedCaseIds;
      }
    }
  } else {
    addedReadmeRows = accepted.filter((p) => p.readmeAction === 'append-row').map((p) => p.caseId);
  }

  return {
    applied: options.apply && ok,
    ok,
    accepted,
    rejected,
    manifestPath,
    manifestCount: mergedItems.length,
    createdCaseFiles,
    preservedCaseFiles,
    addedReadmeRows,
  };
}
