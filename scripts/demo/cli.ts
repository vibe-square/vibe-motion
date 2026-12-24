import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { runIngest } from './ingest.ts';
import { renderBatch } from './pipeline.ts';
import type { BatchRenderReport } from './schema.ts';

function parseArgs(argv: string[]): { cmd: string; flags: Record<string, string | boolean> } {
  const [cmd = 'help', ...rest] = argv;
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < rest.length; i++) {
    const token = rest[i];
    if (!token.startsWith('--')) continue;
    const eq = token.indexOf('=');
    if (eq >= 0) {
      flags[token.slice(2, eq)] = token.slice(eq + 1);
    } else {
      const key = token.slice(2);
      const next = rest[i + 1];
      if (next && !next.startsWith('--')) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = true;
      }
    }
  }
  return { cmd, flags };
}

function strFlag(flags: Record<string, string | boolean>, key: string, fallback: string): string {
  const v = flags[key];
  return typeof v === 'string' && v.trim() ? v.trim() : fallback;
}

function numFlag(flags: Record<string, string | boolean>, key: string, fallback: number): number {
  const v = flags[key];
  if (typeof v !== 'string') return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function printReportSummary(report: BatchRenderReport): void {
  const s = report.summary;
  console.log(
    `\n渲染验收汇总：共 ${s.total} 组 | 通过 ${s.passed} | 失败 ${s.failed} | 渲染成功 ${s.renderPassed} | 变体成功 ${s.variantPassed} | 提示词独立复现 ${s.promptReproduced}`,
  );
  for (const item of report.items) {
    const status = item.passed ? 'PASS' : 'FAIL';
    const size = item.probe ? `${(item.probe.sizeBytes / 1024).toFixed(0)}KB` : '-';
    const dur = item.probe ? `${item.probe.duration.toFixed(2)}s` : '-';
    const varDiff = item.variant ? `Δ${item.variant.avgDiff.toFixed(1)}` : '-';
    console.log(
      `  [${status}] ${item.slug} (caseId=${item.meta?.caseId ?? '-'}) | ${dur} ${size} | render=${item.verification.renderPassed} variant=${item.verification.variantPassed}(${varDiff}) reproduced=false`,
    );
    for (const d of item.diagnostics) {
      console.log(`         ${d.severity.toUpperCase()} [${d.code}] ${d.message}${d.hint ? ` -> ${d.hint}` : ''}`);
    }
  }
}

function printUsage(): void {
  console.log(`vibe-motion 剪辑 Demo 批处理工具

用法：
  node scripts/demo/cli.ts render [--source effects/batch-01] [--out .demo-build/batch-01] [--only slug1,slug2] [--fps 30] [--max-size-kb 3072]
  node scripts/demo/cli.ts report [--report .demo-build/batch-01/render-report.json]
  node scripts/demo/cli.ts ingest [--report .demo-build/batch-01/render-report.json] [--dry-run | --apply] [--allow-partial]
  node scripts/demo/cli.ts all [--source effects/batch-01] [--out .demo-build/batch-01] [--apply]
`);
}

async function main(): Promise<void> {
  const { cmd, flags } = parseArgs(process.argv.slice(2));
  const repoRoot = process.cwd();
  const defaultSource = join(repoRoot, 'effects', 'batch-01');
  const defaultOut = join(repoRoot, '.demo-build', 'batch-01');

  if (cmd === 'help' || flags.help) {
    printUsage();
    return;
  }

  if (cmd === 'render' || cmd === 'all') {
    const sourceDir = resolve(strFlag(flags, 'source', defaultSource));
    const outDir = resolve(strFlag(flags, 'out', defaultOut));
    const onlyRaw = strFlag(flags, 'only', '');
    const only = onlyRaw ? onlyRaw.split(',').map((s) => s.trim()).filter(Boolean) : undefined;
    const report = await renderBatch({
      sourceDir,
      outDir,
      width: numFlag(flags, 'width', 720),
      height: numFlag(flags, 'height', 1280),
      fps: numFlag(flags, 'fps', 30),
      maxSizeKb: numFlag(flags, 'max-size-kb', 3072),
      skipPlayCheck: Boolean(flags['skip-play-check']),
      only,
      onProgress: (msg) => console.log(msg),
    });
    printReportSummary(report);
    if (report.summary.failed > 0 && !flags['allow-partial']) {
      process.exitCode = 1;
      if (cmd === 'all') {
        console.error('\n存在校验失败条目，已中止入库。请根据上述诊断修复后重跑。');
        return;
      }
      return;
    }
    if (cmd === 'render') return;
    // all 模式继续入库（默认预检，需 --apply 才写入仓库）
    const apply = Boolean(flags.apply);
    const ingestRes = runIngest({
      reportPath: join(outDir, 'render-report.json'),
      repoRoot,
      apply,
      allowPartial: Boolean(flags['allow-partial']),
    });
    printIngestSummary(ingestRes);
    if (!ingestRes.ok) process.exitCode = 1;
    return;
  }

  if (cmd === 'report') {
    const reportPath = resolve(strFlag(flags, 'report', join(defaultOut, 'render-report.json')));
    if (!existsSync(reportPath)) {
      console.error(`找不到报告文件：${reportPath}`);
      process.exitCode = 1;
      return;
    }
    const report = JSON.parse(readFileSync(reportPath, 'utf8')) as BatchRenderReport;
    printReportSummary(report);
    if (report.summary.failed > 0) process.exitCode = 1;
    return;
  }

  if (cmd === 'ingest') {
    const reportPath = resolve(strFlag(flags, 'report', join(defaultOut, 'render-report.json')));
    const apply = Boolean(flags.apply) && !Boolean(flags['dry-run']);
    const ingestRes = runIngest({
      reportPath,
      repoRoot,
      apply,
      allowPartial: Boolean(flags['allow-partial']),
    });
    printIngestSummary(ingestRes);
    if (!ingestRes.ok) process.exitCode = 1;
    return;
  }

  console.error(`未知子命令：${cmd}`);
  printUsage();
  process.exitCode = 1;
}

function printIngestSummary(res: ReturnType<typeof runIngest>): void {
  const modeLabel = res.applied ? '已写入入库' : '预检模式 (dry-run，未写入文件)';
  console.log(`\n入库结果 [${modeLabel}]：可入库 ${res.accepted.length} 组 | 拒绝 ${res.rejected.length} 组 | 清单总计 ${res.manifestCount} 组`);
  for (const item of res.accepted) {
    console.log(
      `  + ${item.slug} -> caseId=${item.caseId} (${item.mode === 'attach-existing' ? '保留已有手工案例' : '生成新案例文档'}, README=${item.readmeAction})`,
    );
  }
  for (const rej of res.rejected) {
    console.log(`  ! 拒绝 ${rej.slug}: ${rej.reasons.join('；')}`);
  }
}

void main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
