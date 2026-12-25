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
 * 因果环路极性反转（9:16 竖屏 · 720×1280 · 30fps · 7.0s）
 *   0.00–2.90s  三节点正向闭环（+ × + × + = +），脉冲加速传导，下方曲线持续飙升
 *   2.90–4.30s  平滑重排为四节点闭环，左侧插入负反馈抑制节点与冷色负链（−）
 *   4.30–5.60s  环心极性翻转（负反馈 · 自动收敛），脉冲减速变稳，下方曲线阻尼回落安全带
 *   5.60–7.00s  停稳 1.4s 供完整阅读，保留轻柔巡航脉冲
 */
export const DURATION = 7.0;

const DEFAULT_PARAMS = {
  系统名称: 'AI 合成数据训练闭环（示意）',
  节点一: '合成输出增多',
  节点二: '回灌训练语料',
  节点三: '分布偏移加剧',
  抑制节点: '人工真值校验',
};

function buildModel(params) {
  const title = pickText(params, '系统名称', DEFAULT_PARAMS.系统名称);
  const n1 = pickText(params, '节点一', DEFAULT_PARAMS.节点一);
  const n2 = pickText(params, '节点二', DEFAULT_PARAMS.节点二);
  const n3 = pickText(params, '节点三', DEFAULT_PARAMS.节点三);
  const damp = pickText(params, '抑制节点', DEFAULT_PARAMS.抑制节点);

  const isService = hasAny(`${title} ${n1} ${n2} ${damp}`, ['微服务', '重试', '超时', '限流', '退避', '队列']);
  const palette = isService
    ? {
        bgTop: '#100D1D',
        bgBot: '#080710',
        cardBg: 'rgba(240, 236, 255, 0.045)',
        cardStroke: 'rgba(182, 168, 255, 0.16)',
        ink: '#F4F2FA',
        muted: 'rgba(220, 214, 240, 0.62)',
        pos: '#FF7062',
        posSoft: 'rgba(255, 112, 98, 0.18)',
        neg: '#44E5B5',
        negSoft: 'rgba(68, 229, 181, 0.16)',
        accent: '#FFD166',
        yLabel: '队列负载（示意）',
      }
    : {
        bgTop: '#0E1118',
        bgBot: '#07090D',
        cardBg: 'rgba(244, 246, 252, 0.042)',
        cardStroke: 'rgba(176, 194, 224, 0.15)',
        ink: '#F5F6FA',
        muted: 'rgba(214, 222, 236, 0.62)',
        pos: '#FF6B4A',
        posSoft: 'rgba(255, 107, 74, 0.18)',
        neg: '#36D9C6',
        negSoft: 'rgba(54, 217, 198, 0.16)',
        accent: '#F6E05E',
        yLabel: '分布偏移度（示意）',
      };

  return { title, n1, n2, n3, damp, palette };
}

function drawPhaseStrip(ctx, t, pal) {
  const steps = [
    { num: '01', label: '正向放大', start: 0, end: 2.9 },
    { num: '02', label: '插入负链', start: 2.9, end: 4.3 },
    { num: '03', label: '极性收敛', start: 4.3, end: DURATION },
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
    const tone = idx === 0 ? pal.pos : pal.neg;
    fillRoundRect(
      ctx,
      sx,
      y,
      itemW,
      h,
      10,
      active ? hexAlpha(tone, 0.18) : done ? 'rgba(255,255,255,0.06)' : 'rgba(255,255,255,0.025)',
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

/** 沿圆弧绘制带箭头和极性徽章的定向连线，并支持沿弧运动的信号脉冲。 */
function drawRingArc(ctx, cx, cy, R, aStart, aEnd, opts) {
  const { color, sign, alpha = 1, pulsePhase = -1, width = 3.5 } = opts;
  if (alpha <= 0.01) return;
  let span = aEnd - aStart;
  while (span <= 0) span += Math.PI * 2;
  const pad = 0.29; // 为节点卡片留出清晰起止间隙
  const s = aStart + pad;
  const e = aStart + span - pad;
  if (e <= s + 0.05) return;

  ctx.save();
  ctx.globalAlpha *= alpha;

  // 主弧线
  ctx.beginPath();
  ctx.arc(cx, cy, R, s, e, false);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.stroke();

  // 末端箭头（切线方向）
  const ex = cx + Math.cos(e) * R;
  const ey = cy + Math.sin(e) * R;
  const tangent = e + Math.PI / 2;
  const head = 12;
  ctx.beginPath();
  ctx.moveTo(ex, ey);
  ctx.lineTo(ex - head * Math.cos(tangent - 0.52), ey - head * Math.sin(tangent - 0.52));
  ctx.lineTo(ex - head * Math.cos(tangent + 0.52), ey - head * Math.sin(tangent + 0.52));
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();

  // 弧中点极性徽章（+ 或 −）
  const midA = (s + e) * 0.5;
  const bx = cx + Math.cos(midA) * (R + 24);
  const by = cy + Math.sin(midA) * (R + 24);
  fillCircle(ctx, bx, by, 14, '#0B0F17');
  strokeCircle(ctx, bx, by, 14, color, 2);
  text(ctx, sign, bx, by + 1, {
    size: 20,
    weight: 900,
    family: FONT_MONO,
    color,
    align: 'center',
    baseline: 'middle',
    maxWidth: 22,
  });

  // 流动光点脉冲
  if (pulsePhase >= 0 && pulsePhase <= 1) {
    const pa = lerp(s, e, pulsePhase);
    const px = cx + Math.cos(pa) * R;
    const py = cy + Math.sin(pa) * R;
    fillCircle(ctx, px, py, 10, hexAlpha(color, 0.28));
    fillCircle(ctx, px, py, 5.2, '#FFFFFF');
  }

  ctx.restore();
}

function drawNodePill(ctx, x, y, label, opts) {
  const { bg, stroke, fg, badge, badgeColor, alpha = 1, w = 152, h = 54 } = opts;
  if (alpha <= 0.01) return;
  ctx.save();
  ctx.globalAlpha *= alpha;
  fillRoundRect(ctx, x - w / 2, y - h / 2, w, h, 16, bg);
  strokeRoundRect(ctx, x - w / 2, y - h / 2, w, h, 16, stroke, 2);
  if (badge) {
    fillCircle(ctx, x - w / 2 + 20, y, 10, hexAlpha(badgeColor, 0.24));
    text(ctx, badge, x - w / 2 + 20, y + 1, {
      size: 13,
      weight: 800,
      family: FONT_MONO,
      color: badgeColor,
      align: 'center',
      baseline: 'middle',
      maxWidth: 18,
    });
    text(ctx, label, x + 10, y + 1, {
      size: 18,
      weight: 800,
      color: fg,
      align: 'center',
      baseline: 'middle',
      maxWidth: w - 46,
    });
  } else {
    text(ctx, label, x, y + 1, {
      size: 18,
      weight: 800,
      color: fg,
      align: 'center',
      baseline: 'middle',
      maxWidth: w - 24,
    });
  }
  ctx.restore();
}

/** 0..1 归一化时间上的系统偏移曲线（0..0.46 飙升，0.46..1.0 阻尼收敛回安全带）。 */
function curveValueAt(u) {
  const split = 0.46;
  if (u <= split) {
    const p = u / split;
    return 0.24 + 0.66 * Math.pow(p, 1.65);
  }
  const q = (u - split) / (1 - split);
  // 过冲后阻尼振荡回到安全目标值 0.30
  const decay = Math.exp(-3.4 * q);
  const osc = Math.cos(q * Math.PI * 2.1);
  return 0.30 + 0.60 * decay * (0.65 + 0.35 * osc);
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

  const flipP = tween(t, 4.15, 4.85, ease.inOutCubic);
  const auraColor = flipP < 0.5 ? pal.pos : pal.neg;
  ctx.fillStyle = radialGradient(ctx, 360, 520, 20, 440, [
    [0, hexAlpha(auraColor, 0.11)],
    [1, 'rgba(0,0,0,0)'],
  ]);
  ctx.fillRect(0, 0, 720, 1280);

  // 2. 顶部标题区
  const headIn = 0.42 + 0.58 * ramp(t, 0, 0.35, ease.outCubic);
  pill(ctx, '结构动画 · 反馈环路', 56, 68, {
    size: 16,
    weight: 700,
    family: FONT_SANS,
    bg: hexAlpha(flipP < 0.5 ? pal.pos : pal.neg, 0.16),
    fg: flipP < 0.5 ? pal.pos : pal.neg,
    stroke: hexAlpha(flipP < 0.5 ? pal.pos : pal.neg, 0.48),
    padX: 14,
    padY: 7,
    alpha: headIn,
  });
  text(ctx, flipP < 0.5 ? 'NET SIGN: +' : 'NET SIGN: −', 664, 68, {
    size: 16,
    weight: 700,
    family: FONT_MONO,
    color: flipP < 0.5 ? pal.pos : pal.neg,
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

  // 3. 中部主环路舞台（y = 216..828）
  const cardX = 56;
  const cardY = 216;
  const cardW = 608;
  const cardH = 612;
  fillRoundRect(ctx, cardX, cardY, cardW, cardH, 24, pal.cardBg);
  strokeRoundRect(ctx, cardX, cardY, cardW, cardH, 24, pal.cardStroke, 1.5);

  const cx = 360;
  const cy = 532;
  const R = 176;

  // 拓扑变形进度：3 节点 -> 4 节点
  const morphP = tween(t, 2.9, 4.15, ease.inOutCubic);
  const dampIn = tween(t, 3.15, 4.1, ease.outBack);

  // 节点角度：
  // 初始 3 节点：top=-90°, right-bot=30°, left-bot=150°
  // 插入 4 节点：top=-90°, right=0°, bottom=90°, left=180°
  const a1 = -Math.PI / 2;
  const a2 = lerp(Math.PI / 6, 0, morphP);
  const a3 = lerp((5 * Math.PI) / 6, Math.PI / 2, morphP);
  const a4 = Math.PI;

  // 卡片上方提示
  let stageHint = '三条正向作用首尾相接，误差越滚越大';
  if (t >= 2.9 && t < 4.3) stageHint = `在闭环左侧插入负向节点「${m.damp}」`;
  else if (t >= 4.3) stageHint = '只需一条负链，整环总极性即由正翻负';
  text(ctx, stageHint, cardX + 24, cardY + 32, {
    size: 18,
    weight: 700,
    color: flipP < 0.5 ? pal.pos : pal.neg,
    baseline: 'middle',
    maxWidth: cardW - 48,
  });

  // 背景淡圆轨道
  strokeCircle(ctx, cx, cy, R, 'rgba(255,255,255,0.08)', 1.5);

  // 脉冲相位（正反馈加速，负反馈放缓平稳）
  const orbitRate = flipP < 0.5 ? 0.52 + t * 0.08 : 0.34;
  const pBase = (t * orbitRate) % 1;

  // 1 -> 2 (+)
  drawRingArc(ctx, cx, cy, R, a1, a2, {
    color: pal.pos,
    sign: '+',
    alpha: 0.92,
    pulsePhase: pBase,
  });
  // 2 -> 3 (+)
  drawRingArc(ctx, cx, cy, R, a2, a3, {
    color: pal.pos,
    sign: '+',
    alpha: 0.92,
    pulsePhase: (pBase + 0.33) % 1,
  });

  if (morphP < 0.45) {
    // 3 节点闭合弧：3 -> 1 (+)
    drawRingArc(ctx, cx, cy, R, a3, a1 + Math.PI * 2, {
      color: pal.pos,
      sign: '+',
      alpha: 0.92 * (1 - clamp(morphP / 0.45)),
      pulsePhase: (pBase + 0.66) % 1,
    });
  } else {
    // 4 节点拆为两段：3 -> 4 (+) 与 4 -> 1 (−)
    const splitA = clamp((morphP - 0.45) / 0.55);
    drawRingArc(ctx, cx, cy, R, a3, a4, {
      color: pal.pos,
      sign: '+',
      alpha: 0.92 * splitA,
      pulsePhase: (pBase + 0.55) % 1,
    });
    drawRingArc(ctx, cx, cy, R, a4, a1 + Math.PI * 2, {
      color: pal.neg,
      sign: '−',
      alpha: 0.98 * splitA,
      pulsePhase: (pBase + 0.8) % 1,
      width: 4.4,
    });
  }

  // 环心极性仪表盘
  const ringR = 78;
  const centerColor = flipP < 0.5 ? pal.pos : pal.neg;
  fillCircle(ctx, cx, cy, ringR, hexAlpha(centerColor, 0.13));
  strokeCircle(ctx, cx, cy, ringR, hexAlpha(centerColor, 0.72), 2.2);

  text(ctx, flipP < 0.5 ? '+ × + × +' : '+ × + × + × (−)', cx, cy - 28, {
    size: 14,
    weight: 700,
    family: FONT_MONO,
    color: pal.muted,
    align: 'center',
    baseline: 'middle',
    maxWidth: 138,
  });
  text(ctx, flipP < 0.5 ? '正反馈' : '负反馈', cx, cy + 4, {
    size: 28,
    weight: 900,
    color: centerColor,
    align: 'center',
    baseline: 'middle',
    maxWidth: 130,
  });
  text(ctx, flipP < 0.5 ? '持续放大' : '自动收敛', cx, cy + 34, {
    size: 16,
    weight: 700,
    color: pal.ink,
    align: 'center',
    baseline: 'middle',
    maxWidth: 130,
  });

  // 绘制节点卡片（确保左右节点稳稳落在 56..664 卡片内部！）
  const nodePos = (ang) => ({
    x: cx + Math.cos(ang) * R,
    y: cy + Math.sin(ang) * R,
  });
  const p1 = nodePos(a1);
  const p2 = nodePos(a2);
  const p3 = nodePos(a3);
  // 左右节点水平微调，保证 w=146 卡片边距充足
  const clampNodeX = (x) => clamp(x, cardX + 92, cardX + cardW - 92);

  drawNodePill(ctx, clampNodeX(p1.x), p1.y, m.n1, {
    bg: '#151B27',
    stroke: hexAlpha(pal.pos, 0.72),
    fg: pal.ink,
    badge: '1',
    badgeColor: pal.pos,
    w: 164,
  });
  drawNodePill(ctx, clampNodeX(p2.x), p2.y, m.n2, {
    bg: '#151B27',
    stroke: hexAlpha(pal.pos, 0.72),
    fg: pal.ink,
    badge: '2',
    badgeColor: pal.pos,
    w: 158,
  });
  drawNodePill(ctx, clampNodeX(p3.x), p3.y, m.n3, {
    bg: '#151B27',
    stroke: hexAlpha(pal.pos, 0.72),
    fg: pal.ink,
    badge: '3',
    badgeColor: pal.pos,
    w: 164,
  });

  if (dampIn > 0.01) {
    const p4 = nodePos(a4);
    const enterX = lerp(cardX + 40, clampNodeX(p4.x), clamp(dampIn));
    drawNodePill(ctx, enterX, p4.y, m.damp, {
      bg: '#0E2424',
      stroke: pal.neg,
      fg: pal.ink,
      badge: '−',
      badgeColor: pal.neg,
      alpha: clamp(dampIn),
      w: 158,
    });
  }

  // 4. 下部同步状态响应曲线卡（y = 850..1224）
  const chartY = 850;
  const chartH = 374;
  fillRoundRect(ctx, cardX, chartY, cardW, chartH, 24, pal.cardBg);
  strokeRoundRect(ctx, cardX, chartY, cardW, chartH, 24, pal.cardStroke, 1.5);

  text(ctx, `系统走势联动 · ${pal.yLabel}`, cardX + 24, chartY + 30, {
    size: 18,
    weight: 700,
    color: pal.ink,
    baseline: 'middle',
    maxWidth: 380,
  });
  pill(ctx, flipP < 0.5 ? '失控爬升' : '回落安全带', cardX + cardW - 24, chartY + 30, {
    size: 15,
    weight: 700,
    family: FONT_SANS,
    bg: hexAlpha(centerColor, 0.16),
    fg: centerColor,
    stroke: hexAlpha(centerColor, 0.5),
    align: 'right',
    padX: 12,
    padY: 5,
  });

  const plotX = cardX + 40;
  const plotY = chartY + 66;
  const plotW = cardW - 80;
  const plotH = 176;

  // 安全阈值带（y 对应 val = 0.18..0.38）
  const safeTopY = plotY + plotH * (1 - 0.40);
  const safeBotY = plotY + plotH * (1 - 0.16);
  fillRoundRect(ctx, plotX, safeTopY, plotW, safeBotY - safeTopY, 6, hexAlpha(pal.neg, 0.10));
  text(ctx, '安全稳定区', plotX + plotW - 10, safeTopY + 15, {
    size: 13,
    weight: 700,
    color: hexAlpha(pal.neg, 0.8),
    align: 'right',
    baseline: 'middle',
    maxWidth: 100,
  });

  // 坐标轴线
  line(ctx, plotX, plotY, plotX, plotY + plotH, 'rgba(255,255,255,0.22)', 1.5);
  line(ctx, plotX, plotY + plotH, plotX + plotW, plotY + plotH, 'rgba(255,255,255,0.22)', 1.5);

  // 干预分界虚线（u = 0.46）
  const splitX = plotX + plotW * 0.46;
  if (t >= 2.8) {
    const sAlpha = ramp(t, 2.8, 0.35, ease.outCubic);
    ctx.save();
    ctx.setLineDash([5, 5]);
    line(ctx, splitX, plotY + 4, splitX, plotY + plotH, hexAlpha(pal.neg, 0.72 * sAlpha), 1.8);
    ctx.restore();
    text(ctx, `接入${m.damp}`, splitX + 8, plotY + 14, {
      size: 14,
      weight: 700,
      color: pal.neg,
      baseline: 'middle',
      maxWidth: 180,
      alpha: sAlpha,
    });
  }

  // 按当前时间推进绘制曲线（0.3s..5.8s 走完 0..1）
  const traceP = clamp((t - 0.25) / 5.45);
  const samples = 96;
  const endIdx = Math.max(1, Math.floor(samples * traceP));

  // 分段上色：前半段（<=0.46）暖红，后半段（>0.46）冷绿
  for (let seg = 0; seg < 2; seg++) {
    const iStart = seg === 0 ? 0 : Math.floor(samples * 0.46);
    const iEnd = seg === 0 ? Math.min(endIdx, Math.floor(samples * 0.46)) : endIdx;
    if (iEnd <= iStart) continue;
    ctx.beginPath();
    for (let i = iStart; i <= iEnd; i++) {
      const u = i / samples;
      const vx = plotX + u * plotW;
      const vy = plotY + plotH * (1 - curveValueAt(u));
      if (i === iStart) ctx.moveTo(vx, vy);
      else ctx.lineTo(vx, vy);
    }
    ctx.strokeStyle = seg === 0 ? pal.pos : pal.neg;
    ctx.lineWidth = 3.6;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();
  }

  // 曲线当前高亮游标点
  const headU = endIdx / samples;
  const hx = plotX + headU * plotW;
  const hy = plotY + plotH * (1 - curveValueAt(headU));
  const headCol = headU <= 0.46 ? pal.pos : pal.neg;
  fillCircle(ctx, hx, hy, 10, hexAlpha(headCol, 0.28));
  fillCircle(ctx, hx, hy, 4.8, '#FFFFFF');

  // 底部机制结论条（y = chartY + 266..352）
  const footIn = ramp(t, 4.85, 0.5, ease.outCubic);
  const fy = chartY + 266;
  ctx.save();
  ctx.globalAlpha *= 0.22 + 0.78 * footIn;
  fillRoundRect(ctx, cardX + 24, fy, cardW - 48, 84, 16, hexAlpha(pal.neg, 0.11));
  strokeRoundRect(ctx, cardX + 24, fy, cardW - 48, 84, 16, hexAlpha(pal.neg, 0.48), 1.5);
  text(ctx, '判断闭环走向：数环内负向连线个数', cardX + 42, fy + 29, {
    size: 20,
    weight: 800,
    color: pal.ink,
    baseline: 'middle',
    maxWidth: cardW - 84,
  });
  text(ctx, `偶数条(含 0 条)放大失控 · 插入奇数条负链「${m.damp}」即可收敛`, cardX + 42, fy + 60, {
    size: 16,
    weight: 600,
    color: pal.muted,
    baseline: 'middle',
    maxWidth: cardW - 84,
  });
  ctx.restore();

  drawVignette(ctx, 720, 1280, 0.22, '#000000');
  line(ctx, 56, 1254, 56 + 608 * clamp(t / DURATION), 1254, hexAlpha(centerColor, 0.55), 3);

  ctx.restore();
}
