import {
  clamp,
  ease,
  lerp,
  ramp,
  tween,
  pickText,
  hasAny,
  seededRandom,
  hashString,
} from '../../shared/math.mjs';
import {
  FONT_SANS,
  FONT_MONO,
  fillRoundRect,
  strokeRoundRect,
  fillCircle,
  line,
  arrow,
  linearGradient,
  radialGradient,
  text,
  hexAlpha,
  pill,
  drawVignette,
} from '../../shared/draw.mjs';

/**
 * 同组粒子重排聚群（9:16 竖屏 · 720×1280 · 30fps · 6.8s）
 * 严格守恒同一批 36 颗样本粒子：
 *   0.00–1.35s  36 颗粒子散点混排（未归类，看不出分布）
 *   1.35–2.95s  飞入横轴 6 个分箱堆成优化前直方图，标出中位线
 *   2.95–3.55s  短暂停顿 + 锁定优化前虚线轮廓
 *   3.55–5.15s  亮出优化措施，同一批 36 颗粒子平滑迁移到优化后分箱，中位线同步滑移
 *   5.15–6.80s  底部守恒对比卡定格，留足 1.4s 稳定阅读停顿
 */
export const DURATION = 6.8;

const DEFAULT_PARAMS = {
  样本总体: '36 次 Agent 请求耗时（示意）',
  横轴维度: '单次响应耗时（越低越好）',
  优化前状态: '优化前 · 中位 2.1s',
  优化措施: '前缀缓存 + 并发工具调用',
  优化后状态: '优化后 · 中位 0.6s',
};

function expandBins(counts) {
  const slots = [];
  for (let b = 0; b < counts.length; b++) {
    for (let s = 0; s < counts[b]; s++) {
      slots.push({ bin: b, slot: s });
    }
  }
  return slots;
}

function buildModel(params) {
  const title = pickText(params, '样本总体', DEFAULT_PARAMS.样本总体);
  const axisLabel = pickText(params, '横轴维度', DEFAULT_PARAMS.横轴维度);
  const beforeLabel = pickText(params, '优化前状态', DEFAULT_PARAMS.优化前状态);
  const actionLabel = pickText(params, '优化措施', DEFAULT_PARAMS.优化措施);
  const afterLabel = pickText(params, '优化后状态', DEFAULT_PARAMS.优化后状态);

  // 判断目标方向：默认“越低越好”（向左迁移），若包含“越高/召回/相关/准确/分值”则向右迁移
  const higherIsBetter = hasAny(`${title} ${axisLabel} ${actionLabel}`, [
    '越高',
    '召回',
    '相关',
    '重排',
    '准确',
    '命中',
    '分值',
    'Rerank',
  ]);

  const bins = higherIsBetter
    ? ['0.45', '0.55', '0.65', '0.75', '0.85', '0.95']
    : ['0.4s', '0.8s', '1.2s', '1.8s', '2.4s', '3.2s'];

  // 严格保证前后总数均为 36 颗粒子！
  const beforeCounts = higherIsBetter ? [6, 9, 9, 6, 4, 2] : [2, 3, 5, 8, 10, 8];
  const afterCounts = higherIsBetter ? [0, 1, 3, 5, 14, 13] : [13, 13, 5, 3, 1, 1];

  const totalUnits = 36;
  const beforeGood = higherIsBetter ? beforeCounts[4] + beforeCounts[5] : beforeCounts[0] + beforeCounts[1];
  const afterGood = higherIsBetter ? afterCounts[4] + afterCounts[5] : afterCounts[0] + afterCounts[1];
  const goodDesc = higherIsBetter ? '高相关(≥0.80)' : '快响应(<1.0s)';

  // 中位线归一化横坐标（0..6 分箱坐标）
  const beforeMedPos = higherIsBetter ? 2.33 : 4.0;
  const afterMedPos = higherIsBetter ? 4.86 : 1.38;

  // 为每颗粒子分配确定性的散点位置、前分箱位置、后分箱位置
  const rng = seededRandom(hashString(`${title}|${axisLabel}`) ^ 0x51a7c3);
  const beforeSlots = expandBins(beforeCounts);
  const afterSlots = expandBins(afterCounts);

  // 优化后按同顺序映射（若向左迁移则低序先占位，向右则反向顺滑交叉最小）
  const units = [];
  for (let i = 0; i < totalUnits; i++) {
    const bSlot = beforeSlots[i];
    const aSlot = afterSlots[i];
    units.push({
      id: i,
      // 散点坐标归一化在 [0.06, 0.94] × [0.12, 0.88]
      sx: 0.08 + rng() * 0.84,
      sy: 0.14 + rng() * 0.72,
      bBin: bSlot.bin,
      bSlot: bSlot.slot,
      aBin: aSlot.bin,
      aSlot: aSlot.slot,
      stagger: (i / totalUnits) * 0.34,
      arcLift: 18 + rng() * 44,
    });
  }

  const palette = higherIsBetter
    ? {
        bgTop: '#100E1B',
        bgBot: '#07070E',
        cardBg: 'rgba(242, 238, 255, 0.044)',
        cardStroke: 'rgba(182, 168, 255, 0.16)',
        ink: '#F5F3FC',
        muted: 'rgba(218, 212, 240, 0.62)',
        bad: '#FF9254',
        mid: '#D8B4FE',
        good: '#A8FF60',
        binColors: ['#FF7B54', '#FF9F5A', '#F4C95D', '#B69CFF', '#76E5B1', '#A8FF60'],
      }
    : {
        bgTop: '#0B131C',
        bgBot: '#060A10',
        cardBg: 'rgba(235, 246, 255, 0.042)',
        cardStroke: 'rgba(145, 202, 255, 0.15)',
        ink: '#F2F6FA',
        muted: 'rgba(205, 222, 238, 0.62)',
        bad: '#FF7058',
        mid: '#F6C453',
        good: '#3CE5C0',
        binColors: ['#3CE5C0', '#4FD1E8', '#7EA8FF', '#F6C453', '#FF9452', '#FF6858'],
      };

  return {
    title,
    axisLabel,
    beforeLabel,
    actionLabel,
    afterLabel,
    higherIsBetter,
    bins,
    beforeCounts,
    afterCounts,
    totalUnits,
    beforeGood,
    afterGood,
    goodDesc,
    beforeMedPos,
    afterMedPos,
    units,
    palette,
  };
}

function drawPhaseStrip(ctx, t, pal) {
  const steps = [
    { num: '01', label: '散点混排', start: 0, end: 1.35 },
    { num: '02', label: '初排成柱', start: 1.35, end: 3.55 },
    { num: '03', label: '同组迁移', start: 3.55, end: DURATION },
  ];
  const x0 = 56;
  const totalW = 608;
  const gap = 12;
  const itemW = (totalW - gap * 2) / 3;
  const y = 162;
  const h = 36;

  steps.forEach((step, idx) => {
    const sx = x0 + idx * (itemW + gap);
    const active = t >= step.start && t < step.end;
    const done = t >= step.end;
    const tone = idx === 2 ? pal.good : pal.bad;
    fillRoundRect(
      ctx,
      sx,
      y,
      itemW,
      h,
      10,
      active ? hexAlpha(tone, 0.16) : done ? 'rgba(255,255,255,0.06)' : 'rgba(255,255,255,0.025)',
    );
    strokeRoundRect(
      ctx,
      sx,
      y,
      itemW,
      h,
      10,
      active ? hexAlpha(tone, 0.72) : done ? 'rgba(255,255,255,0.18)' : 'rgba(255,255,255,0.08)',
      active ? 1.8 : 1,
    );
    text(ctx, step.num, sx + 14, y + h / 2 + 1, {
      size: 16,
      weight: 700,
      family: FONT_MONO,
      color: active ? tone : pal.muted,
      baseline: 'middle',
      maxWidth: 32,
    });
    text(ctx, step.label, sx + 44, y + h / 2 + 1, {
      size: 17,
      weight: active ? 700 : 600,
      color: active ? pal.ink : pal.muted,
      baseline: 'middle',
      maxWidth: itemW - 56,
    });
  });
}

function lerpHexColor(a, b, u) {
  const parse = (hex) => {
    const h = hex.replace('#', '');
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  };
  const ca = parse(a);
  const cb = parse(b);
  const r = Math.round(lerp(ca[0], cb[0], clamp(u)));
  const g = Math.round(lerp(ca[1], cb[1], clamp(u)));
  const bl = Math.round(lerp(ca[2], cb[2], clamp(u)));
  return `rgb(${r},${g},${bl})`;
}

export function draw(ctx, t, width, height, params = {}) {
  const m = buildModel(params);
  const pal = m.palette;

  ctx.save();
  ctx.scale(width / 720, height / 1280);

  // 1. 背景
  ctx.fillStyle = linearGradient(ctx, 0, 0, 0, 1280, [
    [0, pal.bgTop],
    [1, pal.bgBot],
  ]);
  ctx.fillRect(0, 0, 720, 1280);

  const shiftPGlobal = tween(t, 3.6, 5.15, ease.inOutCubic);
  ctx.fillStyle = radialGradient(ctx, 360, 520, 20, 480, [
    [0, hexAlpha(shiftPGlobal > 0.5 ? pal.good : pal.bad, 0.1)],
    [1, 'rgba(0,0,0,0)'],
  ]);
  ctx.fillRect(0, 0, 720, 1280);

  // 2. 顶部标题区
  const headIn = 0.42 + 0.58 * ramp(t, 0, 0.35, ease.outCubic);
  pill(ctx, '结构动画 · 守恒重排', 56, 68, {
    size: 16,
    weight: 700,
    family: FONT_SANS,
    bg: hexAlpha(shiftPGlobal > 0.5 ? pal.good : pal.bad, 0.16),
    fg: shiftPGlobal > 0.5 ? pal.good : pal.bad,
    stroke: hexAlpha(shiftPGlobal > 0.5 ? pal.good : pal.bad, 0.48),
    padX: 14,
    padY: 7,
    alpha: headIn,
  });
  text(ctx, `N = ${m.totalUnits} 守恒`, 664, 68, {
    size: 16,
    weight: 700,
    family: FONT_MONO,
    color: pal.muted,
    align: 'right',
    baseline: 'middle',
    maxWidth: 160,
    alpha: headIn,
  });

  text(ctx, m.title, 56, 122, {
    size: 31,
    weight: 800,
    color: pal.ink,
    baseline: 'middle',
    maxWidth: 608,
    alpha: headIn,
  });

  drawPhaseStrip(ctx, t, pal);

  // 3. 主舞台卡片（y = 216..880）
  const cardX = 56;
  const cardY = 216;
  const cardW = 608;
  const cardH = 664;
  fillRoundRect(ctx, cardX, cardY, cardW, cardH, 24, pal.cardBg);
  strokeRoundRect(ctx, cardX, cardY, cardW, cardH, 24, pal.cardStroke, 1.5);

  // 顶部提示与干预胶囊
  if (t < 3.55) {
    const label = t < 1.35 ? '未归类前：36 条样本散落，难以判断整体表现' : `归类对齐：${m.beforeLabel}`;
    text(ctx, label, cardX + 24, cardY + 34, {
      size: 18,
      weight: 700,
      color: t < 1.35 ? pal.muted : pal.bad,
      baseline: 'middle',
      maxWidth: cardW - 48,
    });
  } else {
    const actIn = ramp(t, 3.55, 0.35, ease.outCubic);
    text(ctx, '施加优化：', cardX + 24, cardY + 34, {
      size: 18,
      weight: 700,
      color: pal.muted,
      baseline: 'middle',
      maxWidth: 100,
      alpha: actIn,
    });
    pill(ctx, m.actionLabel, cardX + 118, cardY + 34, {
      size: 17,
      weight: 700,
      family: FONT_SANS,
      bg: hexAlpha(pal.good, 0.16),
      fg: pal.good,
      stroke: hexAlpha(pal.good, 0.55),
      padX: 14,
      padY: 6,
      alpha: actIn,
    });
  }

  // 绘图区坐标（留足顶部放中位线标签与迁移弧线，底部放 6 个刻度与轴标题）
  const plotX = cardX + 34;
  const plotW = cardW - 68; // 540px -> 6 个分箱每箱 90px
  const plotTop = cardY + 120;
  const plotBot = cardY + 568;
  const plotH = plotBot - plotTop; // 448px
  const binW = plotW / 6;
  const unitW = 62;
  const unitH = 22;
  const unitGap = 4;
  const unitPitch = unitH + unitGap; // 26px，14 层 = 364px，稳稳落在 448px 内！

  const axisIn = ramp(t, 1.25, 0.45, ease.outCubic);
  const ghostIn = ramp(t, 3.25, 0.45, ease.outCubic);

  // 达标区淡背景高亮带（左两列或右两列）
  if (axisIn > 0.01) {
    const goodX = m.higherIsBetter ? plotX + binW * 4 : plotX;
    fillRoundRect(ctx, goodX, plotTop + 20, binW * 2, plotH - 20, 12, hexAlpha(pal.good, 0.065 * axisIn));
    text(ctx, m.goodDesc, goodX + binW, plotTop + 38, {
      size: 14,
      weight: 700,
      color: hexAlpha(pal.good, 0.78 * axisIn),
      align: 'center',
      baseline: 'middle',
      maxWidth: binW * 1.9,
    });
  }

  // 坐标底线与刻度
  if (axisIn > 0.01) {
    line(ctx, plotX, plotBot + 4, plotX + plotW, plotBot + 4, hexAlpha('#FFFFFF', 0.28 * axisIn), 2);
    for (let b = 0; b < 6; b++) {
      const bx = plotX + (b + 0.5) * binW;
      text(ctx, m.bins[b], bx, plotBot + 26, {
        size: 16,
        weight: 700,
        family: FONT_MONO,
        color: pal.muted,
        align: 'center',
        baseline: 'middle',
        maxWidth: binW - 8,
        alpha: axisIn,
      });
    }
    text(ctx, m.axisLabel, cardX + cardW / 2, plotBot + 58, {
      size: 16,
      weight: 600,
      color: pal.muted,
      align: 'center',
      baseline: 'middle',
      maxWidth: plotW,
      alpha: axisIn,
    });
  }

  // 优化前直方图虚线轮廓（在迁移时留作视觉对照基准！）
  if (ghostIn > 0.01) {
    ctx.save();
    ctx.setLineDash([5, 5]);
    ctx.strokeStyle = hexAlpha(pal.bad, 0.48 * ghostIn);
    ctx.lineWidth = 1.8;
    for (let b = 0; b < 6; b++) {
      const cnt = m.beforeCounts[b];
      if (cnt <= 0) continue;
      const gx = plotX + b * binW + (binW - unitW) / 2;
      const gh = cnt * unitPitch - unitGap;
      const gy = plotBot - gh;
      ctx.strokeRect(gx - 2, gy - 2, unitW + 4, gh + 4);
    }
    ctx.restore();
  }

  // 计算每颗粒子的位置与颜色并绘制（严格同一批 36 颗！）
  const binSlotCenter = (bin, slot) => ({
    x: plotX + (bin + 0.5) * binW,
    y: plotBot - unitH / 2 - slot * unitPitch,
  });

  for (const u of m.units) {
    // 阶段一→二：散点到优化前直方图
    const p1 = tween(t, 1.35 + u.stagger, 2.55 + u.stagger, ease.inOutCubic);
    // 阶段二→三：优化前到优化后直方图
    const p2 = tween(t, 3.6 + u.stagger, 4.78 + u.stagger, ease.inOutCubic);

    const scatterX = plotX + u.sx * plotW;
    const scatterY = plotTop + 40 + u.sy * (plotH - 90);
    const bPos = binSlotCenter(u.bBin, u.bSlot);
    const aPos = binSlotCenter(u.aBin, u.aSlot);

    let px, py, col;
    if (p2 <= 0.001) {
      const lift = Math.sin(p1 * Math.PI) * u.arcLift * 0.55;
      px = lerp(scatterX, bPos.x, p1);
      py = lerp(scatterY, bPos.y, p1) - lift;
      col = lerpHexColor('#8AA4C2', pal.binColors[u.bBin], p1);
    } else {
      const lift = Math.sin(p2 * Math.PI) * u.arcLift;
      px = lerp(bPos.x, aPos.x, p2);
      py = lerp(bPos.y, aPos.y, p2) - lift;
      col = lerpHexColor(pal.binColors[u.bBin], pal.binColors[u.aBin], p2);
    }

    // 散点态是圆角小方粒（24×20），排进直方图时平滑延展为规整条块（62×22）
    const curW = lerp(24, unitW, p1);
    const curH = lerp(20, unitH, p1);
    const curR = lerp(8, 5, p1);

    fillRoundRect(ctx, px - curW / 2, py - curH / 2, curW, curH, curR, col);
    strokeRoundRect(ctx, px - curW / 2, py - curH / 2, curW, curH, curR, 'rgba(255,255,255,0.28)', 1);
  }

  // 分箱顶部计数标签（直观核对总和 = 36！）
  const beforeCountAlpha = ramp(t, 2.55, 0.35, ease.outCubic) * (1 - ramp(t, 3.6, 0.3, ease.outCubic));
  const afterCountAlpha = ramp(t, 4.85, 0.35, ease.outCubic);
  for (let b = 0; b < 6; b++) {
    const bx = plotX + (b + 0.5) * binW;
    if (beforeCountAlpha > 0.02 && m.beforeCounts[b] > 0) {
      const topY = plotBot - m.beforeCounts[b] * unitPitch - 14;
      text(ctx, String(m.beforeCounts[b]), bx, topY, {
        size: 16,
        weight: 800,
        family: FONT_MONO,
        color: pal.binColors[b],
        align: 'center',
        baseline: 'middle',
        alpha: beforeCountAlpha,
      });
    }
    if (afterCountAlpha > 0.02 && m.afterCounts[b] > 0) {
      const topY = plotBot - m.afterCounts[b] * unitPitch - 14;
      text(ctx, String(m.afterCounts[b]), bx, topY, {
        size: 16,
        weight: 800,
        family: FONT_MONO,
        color: pal.binColors[b],
        align: 'center',
        baseline: 'middle',
        alpha: afterCountAlpha,
      });
    }
  }

  // 中位线与重心迁移箭头（位于绘图区顶部安全带 y = cardY + 78..112）
  const medShow = ramp(t, 2.5, 0.4, ease.outCubic);
  if (medShow > 0.01) {
    const oldMedX = plotX + (m.beforeMedPos / 6) * plotW;
    const newMedX = plotX + (m.afterMedPos / 6) * plotW;
    const curMedX = lerp(oldMedX, newMedX, shiftPGlobal);
    const curMedColor = shiftPGlobal < 0.5 ? pal.bad : pal.good;

    // 保留旧中位虚线
    if (shiftPGlobal > 0.05) {
      ctx.save();
      ctx.setLineDash([4, 4]);
      line(ctx, oldMedX, plotTop - 8, oldMedX, plotBot, hexAlpha(pal.bad, 0.45), 1.6);
      ctx.restore();
    }

    // 活动主中位线
    line(ctx, curMedX, plotTop - 12, curMedX, plotBot, hexAlpha(curMedColor, 0.9 * medShow), 2.4);
    fillCircle(ctx, curMedX, plotTop - 12, 5, curMedColor);

    // 位移方向箭头（从旧中位指向新中位）
    if (shiftPGlobal > 0.15) {
      const arrY = plotTop - 26;
      const tipX = lerp(oldMedX, newMedX, shiftPGlobal);
      if (Math.abs(tipX - oldMedX) > 22) {
        arrow(ctx, oldMedX, arrY, tipX, arrY, pal.good, 3, 11);
      }
      text(ctx, '重心整体迁移', (oldMedX + newMedX) / 2, arrY - 18, {
        size: 15,
        weight: 800,
        color: pal.good,
        align: 'center',
        baseline: 'middle',
        maxWidth: 160,
        alpha: ramp(t, 4.1, 0.4, ease.outCubic),
      });
    } else {
      text(ctx, '中位线', clamp(oldMedX, plotX + 40, plotX + plotW - 40), plotTop - 28, {
        size: 15,
        weight: 800,
        color: pal.bad,
        align: 'center',
        baseline: 'middle',
        maxWidth: 90,
        alpha: medShow,
      });
    }
  }

  // 4. 底部对照与守恒结论卡（y = 902..1224）
  const footY = 902;
  const footH = 322;
  fillRoundRect(ctx, cardX, footY, cardW, footH, 24, pal.cardBg);
  strokeRoundRect(ctx, cardX, footY, cardW, footH, 24, pal.cardStroke, 1.5);

  const beforePct = Math.round((m.beforeGood / m.totalUnits) * 100);
  const afterPct = Math.round((m.afterGood / m.totalUnits) * 100);
  const colGap = 16;
  const subW = (cardW - 48 - colGap) / 2;
  const subY = footY + 24;
  const subH = 156;

  // 左卡：优化前
  const bIn = ramp(t, 2.35, 0.45, ease.outCubic);
  ctx.save();
  ctx.globalAlpha *= 0.24 + 0.76 * bIn;
  fillRoundRect(ctx, cardX + 24, subY, subW, subH, 16, 'rgba(255,255,255,0.03)');
  strokeRoundRect(ctx, cardX + 24, subY, subW, subH, 16, hexAlpha(pal.bad, 0.42), 1.5);
  text(ctx, m.beforeLabel, cardX + 42, subY + 30, {
    size: 17,
    weight: 700,
    color: pal.bad,
    baseline: 'middle',
    maxWidth: subW - 36,
  });
  text(ctx, `${beforePct}%`, cardX + 42, subY + 84, {
    size: 46,
    weight: 900,
    family: FONT_MONO,
    color: pal.ink,
    baseline: 'middle',
    maxWidth: 130,
  });
  text(ctx, `${m.beforeGood} / ${m.totalUnits} 条达标`, cardX + 42, subY + 128, {
    size: 15,
    weight: 600,
    color: pal.muted,
    baseline: 'middle',
    maxWidth: subW - 36,
  });
  ctx.restore();

  // 右卡：优化后
  const aIn = ramp(t, 4.75, 0.5, ease.outCubic);
  const rx = cardX + 24 + subW + colGap;
  ctx.save();
  ctx.globalAlpha *= 0.22 + 0.78 * aIn;
  fillRoundRect(ctx, rx, subY, subW, subH, 16, hexAlpha(pal.good, 0.11));
  strokeRoundRect(ctx, rx, subY, subW, subH, 16, hexAlpha(pal.good, 0.65), 1.8);
  text(ctx, m.afterLabel, rx + 18, subY + 30, {
    size: 17,
    weight: 800,
    color: pal.good,
    baseline: 'middle',
    maxWidth: subW - 36,
  });
  const animAfterPct = Math.round(lerp(beforePct, afterPct, aIn));
  text(ctx, `${animAfterPct}%`, rx + 18, subY + 84, {
    size: 46,
    weight: 900,
    family: FONT_MONO,
    color: pal.good,
    baseline: 'middle',
    maxWidth: 130,
  });
  text(ctx, `${m.afterGood} / ${m.totalUnits} 条达标（+${afterPct - beforePct}pt）`, rx + 18, subY + 128, {
    size: 15,
    weight: 700,
    color: pal.ink,
    baseline: 'middle',
    maxWidth: subW - 36,
  });
  ctx.restore();

  // 底部总结条
  const pulse = 0.5 + 0.5 * Math.sin(t * 3.8);
  const sumY = footY + 202;
  ctx.save();
  ctx.globalAlpha *= 0.22 + 0.78 * aIn;
  fillRoundRect(ctx, cardX + 24, sumY, cardW - 48, 96, 16, 'rgba(255,255,255,0.035)');
  strokeRoundRect(ctx, cardX + 24, sumY, cardW - 48, 96, 16, hexAlpha(pal.good, 0.4), 1.4);
  fillCircle(ctx, cardX + 46, sumY + 34, 5.5 + pulse * 1.4, pal.good);
  text(ctx, '同一批 36 颗样本不切屏重排，迁移方向一目了然', cardX + 64, sumY + 35, {
    size: 20,
    weight: 800,
    color: pal.ink,
    baseline: 'middle',
    maxWidth: cardW - 104,
  });
  text(ctx, `背景虚线保留原轮廓，${m.goodDesc}占比由 ${beforePct}% 跃升至 ${afterPct}%`, cardX + 42, sumY + 70, {
    size: 16,
    weight: 600,
    color: pal.muted,
    baseline: 'middle',
    maxWidth: cardW - 84,
  });
  ctx.restore();

  drawVignette(ctx, 720, 1280, 0.22, '#000000');
  line(ctx, 56, 1254, 56 + 608 * clamp(t / DURATION), 1254, hexAlpha(pal.good, 0.55), 3);

  ctx.restore();
}
