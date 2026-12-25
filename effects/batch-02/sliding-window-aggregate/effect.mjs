import {
  clamp,
  ease,
  lerp,
  ramp,
  tween,
  pickText,
  hasAny,
} from '../../shared/math.mjs';
import {
  FONT_SANS,
  FONT_MONO,
  fillRoundRect,
  strokeRoundRect,
  fillCircle,
  strokeCircle,
  line,
  linearGradient,
  radialGradient,
  text,
  hexAlpha,
  pill,
  drawVignette,
} from '../../shared/draw.mjs';

/**
 * 滑窗扫描实时汇总（9:16 竖屏 · 720×1280 · 30fps · 7.0s）
 *   0.00–1.05s  上下双轨垂直对齐建立，上轨展开 10 根原始波动柱条
 *   1.05–5.20s  3 格加权扫描窗逐格右移，实时计算当前 3 点加权值并垂直落入下轨连成曲线
 *   5.20–7.00s  扫描完成，高亮“单点毛刺压平 vs 持续变化保留”，底部结论停稳 1.7s
 */
export const DURATION = 7.0;

const DEFAULT_PARAMS = {
  信号主题: 'AI 接口秒级延迟滑窗监控（示意）',
  原始数据: '42,48,45,96,51,46,88,92,85,50',
  窗口权重: '等权 3 格平均（1/3 · 1/3 · 1/3）',
  核心洞察: '单秒毛刺 96ms 被压至 64ms，持续高峰 88ms 精准触发告警',
};

function parseSeries(raw, fallback) {
  const nums = String(raw || '')
    .split(/[,，\s｜|]+/)
    .map((v) => Number(v))
    .filter((v) => Number.isFinite(v));
  if (nums.length >= 6) return nums.slice(0, 10);
  return fallback;
}

function buildModel(params) {
  const title = pickText(params, '信号主题', DEFAULT_PARAMS.信号主题);
  const weightText = pickText(params, '窗口权重', DEFAULT_PARAMS.窗口权重);
  const insight = pickText(params, '核心洞察', DEFAULT_PARAMS.核心洞察);
  const rawSeries = parseSeries(pickText(params, '原始数据', DEFAULT_PARAMS.原始数据), [
    42, 48, 45, 96, 51, 46, 88, 92, 85, 50,
  ]);

  const isGaussian = hasAny(weightText, ['0.25', '0.5', '中心', '高斯', '转化']);
  const weights = isGaussian ? [0.25, 0.5, 0.25] : [1 / 3, 1 / 3, 1 / 3];
  const weightLabels = isGaussian ? ['0.25', '0.50', '0.25'] : ['1/3', '1/3', '1/3'];

  const isConv = hasAny(`${title} ${insight}`, ['转化', '留存', '日度', '上线', '阶跃']);
  const unit = isConv ? '%' : 'ms';
  const threshold = isConv ? 60 : 78;
  const thresholdLabel = isConv ? '阶跃线 60%' : '告警线 78ms';

  // 计算精确的 3 格滑窗输出（中心索引 1..N-2）
  const outputs = [];
  for (let i = 1; i < rawSeries.length - 1; i++) {
    const val = rawSeries[i - 1] * weights[0] + rawSeries[i] * weights[1] + rawSeries[i + 1] * weights[2];
    outputs.push({ idx: i, val: Number(val.toFixed(1)) });
  }

  const maxVal = Math.max(100, ...rawSeries) * 1.06;

  const palette = isConv
    ? {
        bgTop: '#100D1D',
        bgBot: '#070610',
        cardBg: 'rgba(242, 238, 255, 0.044)',
        cardStroke: 'rgba(182, 168, 255, 0.16)',
        ink: '#F5F3FC',
        muted: 'rgba(218, 212, 240, 0.62)',
        raw: '#8D7DFF',
        win: '#FFE066',
        out: '#3DE5C4',
        alert: '#FF8663',
      }
    : {
        bgTop: '#0A121C',
        bgBot: '#060A11',
        cardBg: 'rgba(235, 245, 255, 0.042)',
        cardStroke: 'rgba(145, 202, 255, 0.16)',
        ink: '#F2F7FB',
        muted: 'rgba(205, 224, 242, 0.62)',
        raw: '#58B4FF',
        win: '#FFD257',
        out: '#42E5B8',
        alert: '#FF6B5B',
      };

  return {
    title,
    weightText,
    insight,
    rawSeries,
    weights,
    weightLabels,
    outputs,
    maxVal,
    unit,
    threshold,
    thresholdLabel,
    isConv,
    palette,
  };
}

function drawPhaseStrip(ctx, t, pal) {
  const steps = [
    { num: '01', label: '原始波动', start: 0, end: 1.05 },
    { num: '02', label: '滑窗扫描', start: 1.05, end: 5.2 },
    { num: '03', label: '真伪分离', start: 5.2, end: DURATION },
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
    const tone = idx === 1 ? pal.win : pal.out;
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

export function draw(ctx, t, width, height, params = {}) {
  const m = buildModel(params);
  const pal = m.palette;
  const N = m.rawSeries.length;
  const outCount = m.outputs.length; // 8 个滑窗位置（center = 1..8）

  ctx.save();
  ctx.scale(width / 720, height / 1280);

  // 1. 背景
  ctx.fillStyle = linearGradient(ctx, 0, 0, 0, 1280, [
    [0, pal.bgTop],
    [1, pal.bgBot],
  ]);
  ctx.fillRect(0, 0, 720, 1280);

  ctx.fillStyle = radialGradient(ctx, 360, 560, 20, 480, [
    [0, hexAlpha(pal.out, 0.09)],
    [1, 'rgba(0,0,0,0)'],
  ]);
  ctx.fillRect(0, 0, 720, 1280);

  // 2. 顶部标题区
  const headIn = 0.42 + 0.58 * ramp(t, 0, 0.35, ease.outCubic);
  pill(ctx, '结构动画 · 滑窗卷积', 56, 68, {
    size: 16,
    weight: 700,
    family: FONT_SANS,
    bg: hexAlpha(pal.win, 0.16),
    fg: pal.win,
    stroke: hexAlpha(pal.win, 0.48),
    padX: 14,
    padY: 7,
    alpha: headIn,
  });
  text(ctx, '3 格同步扫描', 664, 68, {
    size: 16,
    weight: 600,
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

  // 3. 主双轨对比舞台（y = 216..1046）
  const cardX = 56;
  const cardY = 216;
  const cardW = 608;
  const cardH = 830;
  fillRoundRect(ctx, cardX, cardY, cardW, cardH, 24, pal.cardBg);
  strokeRoundRect(ctx, cardX, cardY, cardW, cardH, 24, pal.cardStroke, 1.5);

  const trackX = cardX + 34;
  const trackW = cardW - 68; // 540px -> 10 格每格 54px
  const slotW = trackW / N;
  const slotCenterX = (i) => trackX + (i + 0.5) * slotW;

  // 上轨：原始波动柱条（y = 294..514）
  const upTop = cardY + 84;
  const upBot = cardY + 298;
  const upH = upBot - upTop; // 214px

  // 中间算式桥梁（y = 556..634，留足上方滑窗权重间距）
  const midY = cardY + 382;

  // 下轨：滑窗输出曲线（y = 682..944）
  const dnTop = cardY + 474;
  const dnBot = cardY + 732;
  const dnH = dnBot - dnTop; // 258px

  // 滑窗位置推进（1.05s..5.20s 走完 0..outCount-1，每步柔和驻留便于看清！）
  const rawIn = 0.45 + 0.55 * ramp(t, 0, 0.5, ease.outCubic);
  const scanProg = clamp((t - 1.05) / 4.15);
  const scanFloat = scanProg * (outCount - 1);
  // 带轻微阶梯停顿感的连续滑动位置
  const stepFloor = Math.min(outCount - 1, Math.floor(scanFloat));
  const stepFrac = scanFloat - stepFloor;
  const smoothStep = stepFloor + ease.inOutCubic(clamp((stepFrac - 0.12) / 0.76));
  const activeCenterPos = 1 + smoothStep; // 1.0 .. 8.0
  const activeDiscrete = Math.min(outCount - 1, Math.round(smoothStep));
  const activeCenterIdx = activeDiscrete + 1;
  const scanning = t >= 1.05;

  // 卡片顶部说明
  text(ctx, `上轨：原始序列（${m.weightText}）`, cardX + 24, cardY + 34, {
    size: 17,
    weight: 700,
    color: pal.muted,
    baseline: 'middle',
    maxWidth: cardW - 48,
    alpha: rawIn,
  });

  // 上轨柱条绘制
  line(ctx, trackX, upBot, trackX + trackW, upBot, 'rgba(255,255,255,0.24)', 1.6);
  for (let i = 0; i < N; i++) {
    const val = m.rawSeries[i];
    const cx = slotCenterX(i);
    const bh = (val / m.maxVal) * (upH - 26);
    const inWin = scanning && Math.abs(i - activeCenterPos) <= 1.25;
    const isOutlier = !m.isConv && i === 3;
    const col = inWin ? pal.win : isOutlier ? pal.alert : pal.raw;
    const barAlpha = scanning && t < 5.2 ? (inWin ? 0.96 : 0.34) : 0.72 * rawIn;

    fillRoundRect(ctx, cx - 18, upBot - bh, 36, bh, 6, hexAlpha(col, barAlpha));
    if (inWin) {
      strokeRoundRect(ctx, cx - 18, upBot - bh, 36, bh, 6, '#FFFFFF', 1.5);
    }

    text(ctx, String(val), cx, upBot - bh - 12, {
      size: 14,
      weight: 800,
      family: FONT_MONO,
      color: inWin ? pal.win : pal.muted,
      align: 'center',
      baseline: 'middle',
      alpha: scanning && t < 5.2 ? (inWin ? 1 : 0.45) : rawIn,
    });
    text(ctx, `T${i + 1}`, cx, upBot + 16, {
      size: 13,
      weight: 600,
      family: FONT_MONO,
      color: hexAlpha(pal.muted, 0.7),
      align: 'center',
      baseline: 'middle',
      alpha: rawIn,
    });
  }

  // 固定 3 格高亮扫描窗（覆盖 [activeCenterPos-1, activeCenterPos+1]）
  if (scanning) {
    const winIn = ramp(t, 1.05, 0.35, ease.outCubic);
    const winFadeEnd = lerp(1, 0.35, tween(t, 5.35, 5.9, ease.outCubic));
    const winX = trackX + (activeCenterPos - 1) * slotW - 4;
    const winW = slotW * 3 + 8;
    const winY = upTop - 10;
    const winH = upH + 56;

    ctx.save();
    ctx.globalAlpha *= winIn * winFadeEnd;
    fillRoundRect(ctx, winX, winY, winW, winH, 14, hexAlpha(pal.win, 0.1));
    strokeRoundRect(ctx, winX, winY, winW, winH, 14, pal.win, 2.4);

    // 窗口底部三格权重标签（稳稳落在窗口框内，不压边线）
    for (let k = -1; k <= 1; k++) {
      const kx = trackX + (activeCenterPos + k + 0.5) * slotW;
      text(ctx, `×${m.weightLabels[k + 1]}`, kx, upBot + 34, {
        size: 12,
        weight: 800,
        family: FONT_MONO,
        color: pal.win,
        align: 'center',
        baseline: 'middle',
      });
    }
    ctx.restore();
  }

  // 中间实时加权汇总算式栏（清晰展示 3 点如何合成 1 点！）
  const calcIn = ramp(t, 1.15, 0.4, ease.outCubic);
  if (calcIn > 0.01) {
    const vL = m.rawSeries[activeCenterIdx - 1];
    const vM = m.rawSeries[activeCenterIdx];
    const vR = m.rawSeries[activeCenterIdx + 1];
    const resVal = m.outputs[activeDiscrete].val;
    const centerScreenX = slotCenterX(activeCenterPos);

    // 垂直映射引导线（从窗口中心直落到下轨对应落点）
    const outY = dnBot - (resVal / m.maxVal) * (dnH - 30) - 10;
    const guideFade = lerp(1, 0.25, tween(t, 5.35, 5.9, ease.outCubic));
    ctx.save();
    ctx.setLineDash([5, 5]);
    line(ctx, centerScreenX, upBot + 44, centerScreenX, outY, hexAlpha(pal.win, 0.72 * calcIn * guideFade), 2);
    ctx.restore();

    // 算式胶囊卡片
    fillRoundRect(ctx, cardX + 28, midY - 28, cardW - 56, 56, 14, 'rgba(11, 17, 28, 0.94)');
    strokeRoundRect(ctx, cardX + 28, midY - 28, cardW - 56, 56, 14, hexAlpha(pal.win, 0.62 * calcIn), 1.6);

    const formulaStr = m.isConv
      ? `T${activeCenterIdx + 1}：${vL}×0.25 + ${vM}×0.50 + ${vR}×0.25  =  ${resVal}${m.unit}`
      : `T${activeCenterIdx + 1}：( ${vL} + ${vM} + ${vR} ) ÷ 3  =  ${resVal}${m.unit}`;

    text(ctx, formulaStr, cardX + cardW / 2, midY + 1, {
      size: 19,
      weight: 800,
      family: FONT_MONO,
      color: pal.win,
      align: 'center',
      baseline: 'middle',
      maxWidth: cardW - 84,
      alpha: calcIn,
    });
  }

  // 下轨：滑窗输出平滑趋势区
  text(ctx, `下轨：滑窗实时输出曲线（单位 ${m.unit}）`, cardX + 24, dnTop - 22, {
    size: 17,
    weight: 700,
    color: pal.out,
    baseline: 'middle',
    maxWidth: 380,
  });

  // 判定阈值线（标签居左，位于低值起步区上方留白处，绝不与右侧高位数值重叠）
  const thY = dnBot - (m.threshold / m.maxVal) * (dnH - 30) - 10;
  ctx.save();
  ctx.setLineDash([6, 6]);
  line(ctx, trackX, thY, trackX + trackW, thY, hexAlpha(pal.alert, 0.65), 1.6);
  ctx.restore();
  text(ctx, m.thresholdLabel, trackX + 2, thY - 12, {
    size: 13,
    weight: 700,
    color: pal.alert,
    align: 'left',
    baseline: 'middle',
  });

  // 下轨基线与淡参考轮廓（原始数据淡淡叠底方便一眼对比！）
  line(ctx, trackX, dnBot, trackX + trackW, dnBot, 'rgba(255,255,255,0.24)', 1.6);
  ctx.save();
  ctx.beginPath();
  for (let i = 0; i < N; i++) {
    const px = slotCenterX(i);
    const py = dnBot - (m.rawSeries[i] / m.maxVal) * (dnH - 30) - 10;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.setLineDash([3, 5]);
  ctx.strokeStyle = hexAlpha(pal.raw, 0.28);
  ctx.lineWidth = 1.6;
  ctx.stroke();
  ctx.restore();

  // 绘制已经扫出来的下轨平滑曲线与各输出点
  if (scanning) {
    const revealedCount = Math.min(outCount, Math.floor(smoothStep + 0.08) + 1);

    // 渐变填充
    if (revealedCount >= 2) {
      ctx.beginPath();
      const firstPtX = slotCenterX(m.outputs[0].idx);
      ctx.moveTo(firstPtX, dnBot);
      for (let k = 0; k < revealedCount; k++) {
        const o = m.outputs[k];
        ctx.lineTo(slotCenterX(o.idx), dnBot - (o.val / m.maxVal) * (dnH - 30) - 10);
      }
      ctx.lineTo(slotCenterX(m.outputs[revealedCount - 1].idx), dnBot);
      ctx.closePath();
      ctx.fillStyle = linearGradient(ctx, 0, dnTop, 0, dnBot, [
        [0, hexAlpha(pal.out, 0.24)],
        [1, hexAlpha(pal.out, 0.02)],
      ]);
      ctx.fill();

      // 主平滑曲线
      ctx.beginPath();
      for (let k = 0; k < revealedCount; k++) {
        const o = m.outputs[k];
        const px = slotCenterX(o.idx);
        const py = dnBot - (o.val / m.maxVal) * (dnH - 30) - 10;
        if (k === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.strokeStyle = pal.out;
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke();
    }

    // 输出圆点与数值
    for (let k = 0; k < revealedCount; k++) {
      const o = m.outputs[k];
      const px = slotCenterX(o.idx);
      const py = dnBot - (o.val / m.maxVal) * (dnH - 30) - 10;
      const isCur = k === activeDiscrete && t < 5.3;
      const overTh = o.val >= m.threshold;
      const dotCol = overTh ? pal.alert : pal.out;

      if (isCur) fillCircle(ctx, px, py, 13, hexAlpha(pal.win, 0.32));
      fillCircle(ctx, px, py, isCur ? 7 : 5.5, dotCol);
      strokeCircle(ctx, px, py, isCur ? 7 : 5.5, '#FFFFFF', 1.6);

      text(ctx, String(Math.round(o.val)), px, py - 16, {
        size: 14,
        weight: 800,
        family: FONT_MONO,
        color: overTh ? pal.alert : pal.out,
        align: 'center',
        baseline: 'middle',
      });
    }
  }

  // 扫完后的关键标注对比（毛刺压平 vs 持续有效段）
  const calloutIn = ramp(t, 5.2, 0.48, ease.outCubic);
  if (calloutIn > 0.01) {
    const cY = dnBot + 46;
    pill(ctx, m.isConv ? '抖动已滤除' : '单秒毛刺已压平', cardX + 34, cY, {
      size: 15,
      weight: 700,
      family: FONT_SANS,
      bg: hexAlpha(pal.out, 0.15),
      fg: pal.out,
      stroke: hexAlpha(pal.out, 0.5),
      padX: 13,
      padY: 6,
      alpha: calloutIn,
    });
    pill(ctx, m.isConv ? '真实阶跃已锁定' : '持续异常精准告警', cardX + cardW - 34, cY, {
      size: 15,
      weight: 700,
      family: FONT_SANS,
      bg: hexAlpha(pal.alert, 0.16),
      fg: pal.alert,
      stroke: hexAlpha(pal.alert, 0.55),
      align: 'right',
      padX: 13,
      padY: 6,
      alpha: calloutIn,
    });
  }

  // 4. 底部结论卡（y = 1072..1224，留足 1.5s 阅读停顿）
  const pulse = 0.5 + 0.5 * Math.sin(t * 3.8);
  const footIn = ramp(t, 5.15, 0.5, ease.outCubic);
  const fy = 1072 + lerp(18, 0, footIn);
  ctx.save();
  ctx.globalAlpha *= 0.22 + 0.78 * footIn;
  fillRoundRect(ctx, cardX, fy, cardW, 148, 22, hexAlpha(pal.out, 0.11));
  strokeRoundRect(ctx, cardX, fy, cardW, 148, 22, hexAlpha(pal.out, 0.5), 1.6);
  fillCircle(ctx, cardX + 28, fy + 44, 5.8 + pulse * 1.5, pal.win);
  text(ctx, '滑窗本质：用邻近几格的加权和换掉单点抖动', cardX + 48, fy + 45, {
    size: 21,
    weight: 800,
    color: pal.ink,
    baseline: 'middle',
    maxWidth: cardW - 72,
  });
  text(ctx, m.insight, cardX + 26, fy + 98, {
    size: 17,
    weight: 600,
    color: pal.muted,
    baseline: 'middle',
    maxWidth: cardW - 52,
  });
  ctx.restore();

  drawVignette(ctx, 720, 1280, 0.22, '#000000');
  line(ctx, 56, 1254, 56 + 608 * clamp(t / DURATION), 1254, hexAlpha(pal.out, 0.55), 3);

  ctx.restore();
}
