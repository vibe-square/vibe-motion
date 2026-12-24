import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import type { Browser } from 'playwright-core';
import {
  launchHeadlessBrowser,
  saveContactSheetPng,
  startRenderServer,
  verifyVideoPlayableInBrowser,
} from './browser.ts';
import {
  analyzeRgbaFrame,
  diffRgbaFrames,
  encodeRgbaToJpeg,
  fingerprintDistance,
  probeVideo,
  reencodeSmallerMp4,
  startMp4Encoder,
  verifyFullDecode,
} from './media.ts';
import {
  auditEffectSource,
  validateMeta,
  type BatchRenderReport,
  type EffectMeta,
  type EffectRenderResult,
  type FrameQualityMetrics,
  type ValidationDiagnostic,
  type VariantMetrics,
} from './schema.ts';

export interface RenderBatchOptions {
  sourceDir: string;
  outDir: string;
  effectsRoot?: string;
  only?: string[];
  width?: number;
  height?: number;
  fps?: number;
  maxSizeKb?: number;
  skipPlayCheck?: boolean;
  onProgress?: (message: string) => void;
}

interface PageAuditResult {
  overflowCount: number;
  overflowSamples: string[];
  nanArgCount: number;
}

function sampleTimestamps(duration: number, beats: ReadonlyArray<{ at: number }>, count: number): number[] {
  const set = new Set<number>();
  set.add(0);
  set.add(Math.max(0, duration - 1 / 30));
  for (const b of beats) {
    if (b.at >= 0 && b.at <= duration) set.add(Number(b.at.toFixed(2)));
  }
  const sorted = [...set].sort((a, b) => a - b);
  if (sorted.length >= count) {
    const picked: number[] = [];
    for (let i = 0; i < count; i++) {
      const idx = Math.round((i / (count - 1)) * (sorted.length - 1));
      picked.push(sorted[idx]);
    }
    return [...new Set(picked)].sort((a, b) => a - b);
  }
  for (let i = 1; i < count - 1; i++) {
    const t = Number(((i / (count - 1)) * Math.max(0.1, duration - 1 / 30)).toFixed(2));
    set.add(t);
  }
  return [...set].sort((a, b) => a - b).slice(0, count);
}

function listEffectSlugs(sourceDir: string, only?: string[]): string[] {
  if (!existsSync(sourceDir)) {
    throw new Error(`找不到效果源目录：${sourceDir}`);
  }
  const all = readdirSync(sourceDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith('.'))
    .map((d) => d.name)
    .sort();
  if (!only || only.length === 0) return all;
  const want = new Set(only);
  return all.filter((slug) => want.has(slug));
}

async function renderSingleEffect(opts: {
  slug: string;
  effectDir: string;
  effectsRoot: string;
  outDir: string;
  width: number;
  height: number;
  fps: number;
  maxSizeKb: number;
  skipPlayCheck: boolean;
  browser: Browser;
  server: Awaited<ReturnType<typeof startRenderServer>>;
  onProgress?: (message: string) => void;
}): Promise<EffectRenderResult> {
  const { slug, effectDir, effectsRoot, outDir, width, height, fps, maxSizeKb, browser, server } = opts;
  const diagnostics: ValidationDiagnostic[] = [];
  const metaPath = join(effectDir, 'meta.json');
  const effectPath = join(effectDir, 'effect.mjs');
  const itemOutDir = join(outDir, slug);
  const tmpTilesDir = join(itemOutDir, '.tiles');
  mkdirSync(tmpTilesDir, { recursive: true });

  const failResult = (meta: EffectMeta | null): EffectRenderResult => ({
    slug,
    effectDir,
    meta,
    outputs: {},
    verification: { renderPassed: false, variantPassed: false, promptReproduced: false },
    passed: false,
    diagnostics,
  });

  if (!existsSync(metaPath)) {
    diagnostics.push({
      severity: 'error',
      code: 'file.meta.missing',
      message: `缺少 ${slug}/meta.json`,
    });
    return failResult(null);
  }
  if (!existsSync(effectPath)) {
    diagnostics.push({
      severity: 'error',
      code: 'file.effect.missing',
      message: `缺少 ${slug}/effect.mjs`,
    });
    return failResult(null);
  }

  let rawMeta: unknown;
  try {
    rawMeta = JSON.parse(readFileSync(metaPath, 'utf8'));
  } catch (error) {
    diagnostics.push({
      severity: 'error',
      code: 'meta.json.parse',
      message: `meta.json 解析失败：${error instanceof Error ? error.message : String(error)}`,
    });
    return failResult(null);
  }

  const metaCheck = validateMeta(rawMeta, slug);
  diagnostics.push(...metaCheck.diagnostics);
  const sourceAudit = auditEffectSource(effectPath, effectsRoot);
  diagnostics.push(...sourceAudit);

  const meta = metaCheck.meta;
  if (!meta || diagnostics.some((d) => d.severity === 'error')) {
    rmSync(tmpTilesDir, { recursive: true, force: true });
    return failResult(meta);
  }

  const totalFrames = Math.max(1, Math.round(meta.duration * fps));
  const videoPath = join(itemOutDir, 'demo.mp4');
  const posterPath = join(itemOutDir, 'poster.jpg');
  const contactSheetPath = join(itemOutDir, 'contact-sheet.png');
  const variantSheetPath = join(itemOutDir, 'variant-diff.png');

  const relModule = relative(resolve(effectsRoot), resolve(effectPath)).split('\\').join('/');
  const moduleUrl = `${server.origin}/effects/${relModule}`;

  const page = await browser.newPage({ viewport: { width, height } });
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  let renderPassed = false;
  let variantPassed = false;
  let frameMetrics: FrameQualityMetrics | undefined;
  let variantMetrics: VariantMetrics | undefined;

  const encoder = startMp4Encoder({ outputPath: videoPath, width, height, fps, crf: 23 });
  try {
    opts.onProgress?.(`[${slug}] 渲染主序列 (${totalFrames} 帧, ${width}×${height} @ ${fps}fps)...`);
    await page.goto(`${server.origin}/harness.html`, { waitUntil: 'load' });
    await page.evaluate(
      async ({ url, w, h }: { url: string; w: number; h: number }) => {
        const win = window as unknown as {
          __loadEffect: (url: string, w: number, h: number) => Promise<boolean>;
          __resetAudit: () => void;
        };
        await win.__loadEffect(url, w, h);
        win.__resetAudit();
      },
      { url: moduleUrl, w: width, h: height },
    );

    const sheetTimes = sampleTimestamps(meta.duration, meta.beats, 8);
    const sheetFrameIndices = new Map<number, number>();
    for (const st of sheetTimes) {
      const idx = Math.min(totalFrames - 1, Math.max(0, Math.round(st * fps)));
      if (!sheetFrameIndices.has(idx)) sheetFrameIndices.set(idx, st);
    }

    // 选择 4 个关键时间点用于默认/变体对比
    const variantTimes = [0.2, 0.42, 0.65, 0.85].map((r) =>
      Number(Math.min(meta.duration - 1 / fps, Math.max(0, meta.duration * r)).toFixed(2)),
    );
    const variantFrameMap = new Map<number, number>();
    for (const vt of variantTimes) {
      const idx = Math.min(totalFrames - 1, Math.max(0, Math.round(vt * fps)));
      if (!variantFrameMap.has(idx)) variantFrameMap.set(idx, vt);
    }

    const defaultSampleBuffers = new Map<number, Buffer>();
    const contactTiles: Array<{ label: string; jpegPath: string }> = [];
    const spanSampleBuffers: Buffer[] = [];
    const spanStride = Math.max(1, Math.floor(totalFrames / 6));

    let blackFrames = 0;
    let uniformFrames = 0;
    let motionSum = 0;
    let maxMotion = 0;
    let frozenRun = 0;
    let longestFrozenRun = 0;
    let prevRgba: Buffer | null = null;
    let bestPosterScore = -1;
    let bestPosterIndex = Math.floor(totalFrames * 0.45);
    let bestPosterRgba: Buffer | null = null;
    let midFingerprint: number[] = [];
    const midFrameIndex = Math.floor(totalFrames * 0.5);

    let currentFrameIndex = 0;
    server.setFrameHandler(async (rgba: Buffer) => {
      const expectedBytes = width * height * 4;
      if (rgba.length !== expectedBytes) {
        throw new Error(`帧字节数异常：期望 ${expectedBytes}，实际 ${rgba.length}`);
      }
      await encoder.writeFrame(rgba);

      const stats = analyzeRgbaFrame(rgba, width, height);
      if (stats.meanLuma < 3 && stats.stdLuma < 2) blackFrames++;
      if (stats.stdLuma < 2.2) uniformFrames++;
      if (currentFrameIndex === midFrameIndex) midFingerprint = stats.fingerprint;
      if (currentFrameIndex % spanStride === 0 || currentFrameIndex === totalFrames - 1) {
        spanSampleBuffers.push(Buffer.from(rgba));
      }

      if (prevRgba) {
        const d = diffRgbaFrames(prevRgba, rgba, width, height);
        motionSum += d.mae;
        if (d.mae > maxMotion) maxMotion = d.mae;
        if (d.mae < 0.03) {
          frozenRun++;
          if (frozenRun > longestFrozenRun) longestFrozenRun = frozenRun;
        } else {
          frozenRun = 0;
        }
      }
      prevRgba = Buffer.from(rgba);

      // 自动挑选代表性封面帧：避开首尾 12%，倾向对比度高且亮度适中的画面
      const progress = currentFrameIndex / Math.max(1, totalFrames - 1);
      const centerWeight = progress >= 0.12 && progress <= 0.88 ? 1.25 : 0.7;
      const lumaPenalty = stats.meanLuma < 6 || stats.meanLuma > 248 ? 0.2 : 1;
      const score = stats.stdLuma * centerWeight * lumaPenalty;
      if (score > bestPosterScore) {
        bestPosterScore = score;
        bestPosterIndex = currentFrameIndex;
        bestPosterRgba = Buffer.from(rgba);
      }

      if (sheetFrameIndices.has(currentFrameIndex)) {
        const jpegPath = join(tmpTilesDir, `sheet-${String(currentFrameIndex).padStart(4, '0')}.jpg`);
        await encodeRgbaToJpeg(rgba, width, height, jpegPath, 5);
        const ts = currentFrameIndex / fps;
        contactTiles.push({ label: `t=${ts.toFixed(2)}s (#${currentFrameIndex})`, jpegPath });
      }
      if (variantFrameMap.has(currentFrameIndex)) {
        defaultSampleBuffers.set(currentFrameIndex, Buffer.from(rgba));
      }
    });

    for (let i = 0; i < totalFrames; i++) {
      currentFrameIndex = i;
      const t = i / fps;
      await page.evaluate(
        async ({ ts, params, postUrl }: { ts: number; params: Record<string, string>; postUrl: string }) => {
          const win = window as unknown as {
            __renderFrameAndPost: (t: number, p: Record<string, string>, url: string) => Promise<void>;
          };
          await win.__renderFrameAndPost(ts, params, postUrl);
        },
        { ts: t, params: meta.defaults, postUrl: `${server.origin}/frame` },
      );
    }

    await encoder.finish();

    const defaultAudit = await page.evaluate((): PageAuditResult => {
      const win = window as unknown as { __getAudit: () => PageAuditResult };
      return win.__getAudit();
    });

    if (bestPosterRgba) {
      await encodeRgbaToJpeg(bestPosterRgba, width, height, posterPath, 4);
    }

    let timelineSpanDiff = 0;
    for (let i = 0; i < spanSampleBuffers.length; i++) {
      for (let j = i + 1; j < spanSampleBuffers.length; j++) {
        const d = diffRgbaFrames(spanSampleBuffers[i], spanSampleBuffers[j], width, height);
        if (d.mae > timelineSpanDiff) timelineSpanDiff = d.mae;
      }
    }

    frameMetrics = {
      totalFrames,
      blackFrameRatio: blackFrames / totalFrames,
      uniformFrameRatio: uniformFrames / totalFrames,
      avgMotionDiff: totalFrames > 1 ? motionSum / (totalFrames - 1) : 0,
      maxMotionDiff: maxMotion,
      timelineSpanDiff,
      longestFrozenRun,
      posterFrameIndex: bestPosterIndex,
      posterTimestamp: Number((bestPosterIndex / fps).toFixed(2)),
      fingerprint: midFingerprint,
      overflowCount: defaultAudit.overflowCount,
      overflowSamples: defaultAudit.overflowSamples,
      nanArgCount: defaultAudit.nanArgCount,
    };

    // 变体采样验证
    opts.onProgress?.(`[${slug}] 校验变体参数差异 (${variantFrameMap.size} 采样点)...`);
    await page.evaluate(() => {
      (window as unknown as { __resetAudit: () => void }).__resetAudit();
    });
    const variantErrors: string[] = [];
    const variantTiles: Array<{ label: string; jpegPath: string }> = [];
    let vDiffSum = 0;
    let vChangedSum = 0;
    let vMaxDiff = 0;
    let vSamples = 0;

    let capturedVariantRgba: Buffer | null = null;
    server.setFrameHandler((rgba: Buffer) => {
      capturedVariantRgba = Buffer.from(rgba);
    });

    for (const [frameIdx] of [...variantFrameMap.entries()].sort((a, b) => a[0] - b[0])) {
      const t = frameIdx / fps;
      capturedVariantRgba = null;
      try {
        await page.evaluate(
          async ({ ts, params, postUrl }: { ts: number; params: Record<string, string>; postUrl: string }) => {
            const win = window as unknown as {
              __renderFrameAndPost: (t: number, p: Record<string, string>, url: string) => Promise<void>;
            };
            await win.__renderFrameAndPost(ts, params, postUrl);
          },
          { ts: t, params: meta.variant, postUrl: `${server.origin}/frame` },
        );
      } catch (err) {
        variantErrors.push(`t=${t.toFixed(2)}s: ${err instanceof Error ? err.message : String(err)}`);
        continue;
      }
      const defBuf = defaultSampleBuffers.get(frameIdx);
      const varBuf: Buffer | null = capturedVariantRgba;
      if (defBuf && varBuf) {
        const d = diffRgbaFrames(defBuf, varBuf, width, height);
        vDiffSum += d.mae;
        vChangedSum += d.changedRatio;
        if (d.mae > vMaxDiff) vMaxDiff = d.mae;
        vSamples++;

        const defJpg = join(tmpTilesDir, `var-def-${frameIdx}.jpg`);
        const varJpg = join(tmpTilesDir, `var-alt-${frameIdx}.jpg`);
        await encodeRgbaToJpeg(defBuf, width, height, defJpg, 5);
        await encodeRgbaToJpeg(varBuf, width, height, varJpg, 5);
        variantTiles.push(
          { label: `默认 t=${t.toFixed(2)}s`, jpegPath: defJpg },
          { label: `变体 t=${t.toFixed(2)}s (Δ${d.mae.toFixed(1)})`, jpegPath: varJpg },
        );
      }
    }

    const variantAudit = await page.evaluate((): PageAuditResult => {
      const win = window as unknown as { __getAudit: () => PageAuditResult };
      return win.__getAudit();
    });

    variantMetrics = {
      sampleCount: vSamples,
      avgDiff: vSamples > 0 ? vDiffSum / vSamples : 0,
      changedPixelRatio: vSamples > 0 ? vChangedSum / vSamples : 0,
      maxDiff: vMaxDiff,
      overflowCount: variantAudit.overflowCount,
      overflowSamples: variantAudit.overflowSamples,
      nanArgCount: variantAudit.nanArgCount,
      errors: variantErrors,
    };

    // 生成联系表与变体对比图（置于渲染输出目录，不进入 public/）
    await saveContactSheetPng(browser, contactTiles, {
      cols: 4,
      tileW: 216,
      tileH: 384,
      headerText: `${slug} · ${meta.title} (${width}×${height} @ ${fps}fps, ${meta.duration}s)`,
      outputPath: contactSheetPath,
    });
    if (variantTiles.length > 0) {
      await saveContactSheetPng(browser, variantTiles, {
        cols: 4,
        tileW: 216,
        tileH: 384,
        headerText: `${slug} · 默认 vs 变体对比 (avgΔ=${variantMetrics.avgDiff.toFixed(2)}, changed=${(variantMetrics.changedPixelRatio * 100).toFixed(1)}%)`,
        outputPath: variantSheetPath,
      });
    }
  } catch (error) {
    encoder.abort();
    diagnostics.push({
      severity: 'error',
      code: 'render.runtime',
      message: `渲染执行失败：${error instanceof Error ? error.message : String(error)}`,
      hint: '检查 effect.mjs 中的同步 draw() 实现与参数读取。',
    });
  } finally {
    await page.close();
    rmSync(tmpTilesDir, { recursive: true, force: true });
  }

  if (pageErrors.length > 0) {
    diagnostics.push({
      severity: 'error',
      code: 'render.pageerror',
      message: `页面运行时抛出未捕获异常：${pageErrors.slice(0, 3).join(' | ')}`,
    });
  }

  // 若体积超预算，尝试以更高 CRF 自动压一次，保留视觉清晰度
  let probe = existsSync(videoPath) ? await probeVideo(videoPath) : undefined;
  if (probe && probe.sizeBytes > maxSizeKb * 1024) {
    const tmpSmall = join(itemOutDir, 'demo.reencode.mp4');
    await reencodeSmallerMp4(videoPath, tmpSmall, 27);
    const smallProbe = await probeVideo(tmpSmall);
    if (smallProbe.sizeBytes < probe.sizeBytes) {
      renameSync(tmpSmall, videoPath);
      probe = smallProbe;
    } else if (existsSync(tmpSmall)) {
      unlinkSync(tmpSmall);
    }
  }

  // 容器、码流与解码校验
  if (!probe) {
    diagnostics.push({
      severity: 'error',
      code: 'video.missing',
      message: '未生成有效的 MP4 文件。',
    });
  } else {
    if (probe.width !== width || probe.height !== height) {
      diagnostics.push({
        severity: 'error',
        code: 'video.resolution',
        message: `成片分辨率 ${probe.width}×${probe.height} 与期望 ${width}×${height} 不一致。`,
      });
    }
    if (probe.codec !== 'h264' || probe.pixFmt !== 'yuv420p') {
      diagnostics.push({
        severity: 'error',
        code: 'video.codec',
        message: `编码/像素格式为 ${probe.codec}/${probe.pixFmt}，要求 h264/yuv420p 以确保网页兼容。`,
      });
    }
    if (probe.audioStreams > 0) {
      diagnostics.push({
        severity: 'error',
        code: 'video.audio_present',
        message: `检测到 ${probe.audioStreams} 条音轨，首批 Demo 必须无音轨。`,
      });
    }
    if (!probe.faststart) {
      diagnostics.push({
        severity: 'error',
        code: 'video.faststart',
        message: 'MP4 缺少 +faststart（moov 未位于 mdat 之前），影响首帧快速播放。',
      });
    }
    if (Math.abs(probe.fps - fps) > 0.5) {
      diagnostics.push({
        severity: 'error',
        code: 'video.fps',
        message: `帧率 ${probe.fps.toFixed(2)}fps 偏离目标 ${fps}fps。`,
      });
    }
    if (Math.abs(probe.frameCount - totalFrames) > 2) {
      diagnostics.push({
        severity: 'error',
        code: 'video.frames',
        message: `总帧数 ${probe.frameCount} 与期望 ${totalFrames} 不匹配。`,
      });
    }
    if (Math.abs(probe.duration - meta.duration) > 0.15) {
      diagnostics.push({
        severity: 'error',
        code: 'video.duration',
        message: `成片时长 ${probe.duration.toFixed(2)}s 与 meta.duration (${meta.duration}s) 偏差过大。`,
      });
    }
    if (probe.sizeBytes > maxSizeKb * 1024) {
      diagnostics.push({
        severity: 'error',
        code: 'video.size_budget',
        message: `体积 ${(probe.sizeBytes / 1024).toFixed(0)}KB 超出上限 ${maxSizeKb}KB。`,
        hint: '减少高频全屏噪点或缩短时长，保持流畅清晰与轻量化。',
      });
    }
    const decodeCheck = await verifyFullDecode(videoPath);
    if (!decodeCheck.ok) {
      diagnostics.push({
        severity: 'error',
        code: 'video.decode',
        message: `ffmpeg 完整解码检查失败：${decodeCheck.error ?? '未知错误'}`,
      });
    }
  }

  // 画面质量校验（黑屏/纯色/冻结/溢出/NaN）
  if (frameMetrics) {
    if (frameMetrics.nanArgCount > 0) {
      diagnostics.push({
        severity: 'error',
        code: 'visual.nan_args',
        message: `主渲染中检测到 ${frameMetrics.nanArgCount} 次非有限数值（NaN/Infinity）绘图参数。`,
      });
    }
    if (frameMetrics.blackFrameRatio > 0.35) {
      diagnostics.push({
        severity: 'error',
        code: 'visual.black_frames',
        message: `黑屏帧占比 ${(frameMetrics.blackFrameRatio * 100).toFixed(1)}% 过高（阈值 ≤35%）。`,
        hint: '检查首尾过渡或背景色绘制，避免长时间全黑。',
      });
    }
    if (frameMetrics.uniformFrameRatio > 0.45) {
      diagnostics.push({
        severity: 'error',
        code: 'visual.uniform_frames',
        message: `纯色无内容帧占比 ${(frameMetrics.uniformFrameRatio * 100).toFixed(1)}% 过高。`,
      });
    }
    if (frameMetrics.avgMotionDiff < 0.06 && frameMetrics.timelineSpanDiff < 2.0) {
      diagnostics.push({
        severity: 'error',
        code: 'visual.frozen',
        message: `画面几乎静止/冻结（平均帧差 ${frameMetrics.avgMotionDiff.toFixed(2)}，跨段最大差 ${frameMetrics.timelineSpanDiff.toFixed(2)}）。`,
        hint: '确认 draw(ctx, t, ...) 随时间 t 产生清晰视觉推进。',
      });
    } else if (frameMetrics.longestFrozenRun > Math.max(fps * 2.5, totalFrames * 0.7)) {
      diagnostics.push({
        severity: 'error',
        code: 'visual.long_freeze',
        message: `连续冻结 ${frameMetrics.longestFrozenRun} 帧（${(frameMetrics.longestFrozenRun / fps).toFixed(2)}s），疑似画面卡死。`,
      });
    }
    if (frameMetrics.overflowCount > Math.max(8, totalFrames * 0.15)) {
      diagnostics.push({
        severity: 'error',
        code: 'visual.overflow',
        message: `检测到 ${frameMetrics.overflowCount} 次文字横向越界裁切：${frameMetrics.overflowSamples.join('；')}`,
        hint: '请为大字标题使用自适应字号或 maxWidth，确保 720×1280 安全区内完整可见。',
      });
    } else if (frameMetrics.overflowCount > 0) {
      diagnostics.push({
        severity: 'warn',
        code: 'visual.overflow_minor',
        message: `少量帧出现边缘文字裁切（${frameMetrics.overflowCount} 次）：${frameMetrics.overflowSamples.join('；')}`,
      });
    }
  }

  // 浏览器真实播放验证
  let playability: EffectRenderResult['playability'];
  if (!opts.skipPlayCheck && existsSync(videoPath)) {
    const relOut = relative(resolve(outDir), resolve(videoPath)).split('\\').join('/');
    playability = await verifyVideoPlayableInBrowser(
      browser,
      `${server.origin}/out/${relOut}`,
      width,
      height,
    );
    if (!playability.playable || !playability.nonBlackFrame) {
      diagnostics.push({
        severity: 'error',
        code: 'video.browser_play',
        message: `浏览器播放校验失败：playable=${String(playability.playable)}, nonBlack=${String(playability.nonBlackFrame)}, err=${playability.error ?? '无'}`,
      });
    }
  }

  // 主渲染是否通过（不含变体诊断）
  renderPassed = !diagnostics.some((d) => d.severity === 'error');

  // 变体校验（单独标记 variantPassed）
  const variantDiags: ValidationDiagnostic[] = [];
  if (!variantMetrics || variantMetrics.sampleCount === 0) {
    variantDiags.push({
      severity: 'error',
      code: 'variant.missing',
      message: '未完成变体参数采样渲染。',
    });
  } else {
    if (variantMetrics.errors.length > 0) {
      variantDiags.push({
        severity: 'error',
        code: 'variant.runtime',
        message: `变体渲染报错：${variantMetrics.errors.join(' | ')}`,
      });
    }
    if (variantMetrics.nanArgCount > 0) {
      variantDiags.push({
        severity: 'error',
        code: 'variant.nan_args',
        message: `变体渲染检测到 ${variantMetrics.nanArgCount} 次 NaN/Infinity 绘图参数。`,
      });
    }
    if (variantMetrics.overflowCount > 2) {
      variantDiags.push({
        severity: 'error',
        code: 'variant.overflow',
        message: `变体文案横向越界（${variantMetrics.overflowCount} 次）：${variantMetrics.overflowSamples.join('；')}`,
        hint: '变体换用不同长度文案时也必须适配安全区，避免溢出。',
      });
    }
    if (variantMetrics.maxDiff < 0.8 && variantMetrics.changedPixelRatio < 0.004) {
      variantDiags.push({
        severity: 'error',
        code: 'variant.no_visual_change',
        message: `替换为 variant 参数后画面几乎无变化（maxΔ=${variantMetrics.maxDiff.toFixed(2)}, changed=${(variantMetrics.changedPixelRatio * 100).toFixed(2)}%）。`,
        hint: '确保 effect.mjs 真正读取 params 并在画面中呈现变量内容，而非写死文本或图形。',
      });
    }
  }
  diagnostics.push(...variantDiags);
  variantPassed = variantDiags.every((d) => d.severity !== 'error');

  const passed = renderPassed && variantPassed && diagnostics.every((d) => d.severity !== 'error');

  return {
    slug,
    effectDir,
    meta,
    outputs: {
      videoPath: existsSync(videoPath) ? videoPath : undefined,
      posterPath: existsSync(posterPath) ? posterPath : undefined,
      contactSheetPath: existsSync(contactSheetPath) ? contactSheetPath : undefined,
      variantSheetPath: existsSync(variantSheetPath) ? variantSheetPath : undefined,
    },
    probe,
    frames: frameMetrics,
    variant: variantMetrics,
    playability,
    verification: {
      renderPassed,
      variantPassed,
      promptReproduced: false,
      verifiedAt: new Date().toISOString(),
    },
    passed,
    diagnostics,
  };
}

/** 批量渲染并校验指定目录下的所有效果，输出 render-report.json 与联系表。 */
export async function renderBatch(options: RenderBatchOptions): Promise<BatchRenderReport> {
  const sourceDir = resolve(options.sourceDir);
  const outDir = resolve(options.outDir);
  const effectsRoot = resolve(options.effectsRoot ?? dirname(sourceDir));
  const width = options.width ?? 720;
  const height = options.height ?? 1280;
  const fps = options.fps ?? 30;
  const maxSizeKb = options.maxSizeKb ?? 3072;
  const skipPlayCheck = options.skipPlayCheck ?? false;

  mkdirSync(outDir, { recursive: true });
  const slugs = listEffectSlugs(sourceDir, options.only);
  if (slugs.length === 0) {
    throw new Error(`目录 ${sourceDir} 中没有找到可渲染的效果子目录`);
  }

  const server = await startRenderServer({
    effectsRoot,
    extraRoots: { '/out/': outDir },
  });
  const browser = await launchHeadlessBrowser();
  const items: EffectRenderResult[] = [];

  try {
    for (const slug of slugs) {
      const res = await renderSingleEffect({
        slug,
        effectDir: join(sourceDir, slug),
        effectsRoot,
        outDir,
        width,
        height,
        fps,
        maxSizeKb,
        skipPlayCheck,
        browser,
        server,
        onProgress: options.onProgress,
      });
      items.push(res);
    }
  } finally {
    await browser.close();
    await server.close();
  }

  // 若使用 --only 局部重跑且已有报告，合并保留其余未重跑条目，方便单条修复后直接复验全批
  const reportPath = join(outDir, 'render-report.json');
  let mergedItems = items;
  if (options.only && options.only.length > 0 && existsSync(reportPath)) {
    try {
      const prev = JSON.parse(readFileSync(reportPath, 'utf8')) as BatchRenderReport;
      const bySlug = new Map<string, EffectRenderResult>();
      for (const oldItem of prev.items ?? []) bySlug.set(oldItem.slug, oldItem);
      for (const fresh of items) bySlug.set(fresh.slug, fresh);
      mergedItems = [...bySlug.values()].sort((a, b) => a.slug.localeCompare(b.slug));
    } catch {
      mergedItems = items;
    }
  }

  // 批次内跨作品去重检测（caseId 冲突 + 画面指纹高度雷同）
  const seenCaseIds = new Map<string, string>();
  for (const item of mergedItems) {
    const cid = item.meta?.caseId;
    if (cid) {
      const prev = seenCaseIds.get(cid);
      if (prev) {
        item.diagnostics.push({
          severity: 'error',
          code: 'batch.duplicate_caseId',
          message: `caseId "${cid}" 与 "${prev}" 重复，不能把两份不同 Demo 挂到同一个 caseId。`,
        });
        item.passed = false;
      } else {
        seenCaseIds.set(cid, item.slug);
      }
    }
  }
  for (let i = 0; i < mergedItems.length; i++) {
    const a = mergedItems[i];
    if (!a.frames?.fingerprint?.length) continue;
    for (let j = i + 1; j < mergedItems.length; j++) {
      const b = mergedItems[j];
      if (!b.frames?.fingerprint?.length) continue;
      const dist = fingerprintDistance(a.frames.fingerprint, b.frames.fingerprint);
      if (dist < 2.2) {
        b.diagnostics.push({
          severity: 'error',
          code: 'batch.duplicate_visual',
          message: `中段画面与 "${a.slug}" 高度雷同（指纹距 ${dist.toFixed(2)}），疑似重复作品。`,
        });
        b.passed = false;
      }
    }
  }

  const report: BatchRenderReport = {
    version: 1,
    generatedAt: new Date().toISOString(),
    sourceDir,
    outDir,
    config: { width, height, fps, maxSizeKb },
    summary: {
      total: mergedItems.length,
      passed: mergedItems.filter((i) => i.passed).length,
      failed: mergedItems.filter((i) => !i.passed).length,
      renderPassed: mergedItems.filter((i) => i.verification.renderPassed).length,
      variantPassed: mergedItems.filter((i) => i.verification.variantPassed).length,
      promptReproduced: 0,
    },
    items: mergedItems,
  };

  writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
  return report;
}
