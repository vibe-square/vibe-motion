import {
  clamp,
  ease,
  lerp,
  ramp,
  tween,
  bell,
  pickText,
  parsePercent,
  hasAny,
} from '../../shared/math.mjs';
import {
  FONT_SANS,
  FONT_MONO,
  fillRoundRect,
  strokeRoundRect,
  fillCircle,
  line,
  linearGradient,
  radialGradient,
  text,
  hexAlpha,
  pill,
  drawDiagonalHatch,
  drawVignette,
} from '../../shared/draw.mjs';

/**
 * 面积筛选重算占比（9:16 竖屏 · 720×1280 · 30fps · 6.8s）
 * 用 10×10 守恒网格正方形直观演示：
 *   0.00–1.30s  总体 100 格展开并按基础比例竖向切分
 *   1.30–2.90s  筛选条件在两栏内部各自横切，未命中区压暗，留存两块按面积高亮
 *   2.90–3.50s  阅读停顿：直接对照两块亮区的真实面积
 *   3.50–5.00s  两块亮区沿弧线复制到下方分数区（分子/分母）并展开归一化占比条
 *   5.00–6.80s  结论卡与精确占比定格，留足 1.2s+ 阅读停顿
 */
export const DURATION = 6.8;

const DEFAULT_PARAMS = {
  总体名称: '100 条 AI 告警日志（示意）',
  目标分组: '真故障 · 10%',
  其余分组: '正常波动 · 90%',
  筛选条件: '触发高危预警',
  两类命中: '真故障命中 80%｜误报率 20%',
};

function splitLabelAndPct(raw, fallbackLabel, fallbackPct) {
  const s = String(raw || '').trim();
  const pct = clamp(parsePercent(s, fallbackPct), 0.04, 0.92);
  const label = s
    .replace(/[·•|｜:：\s]*\d+(?:\.\d+)?\s*%/g, '')
    .replace(/[·•|｜:：\s]+$/g, '')
    .trim();
  return { label: label || fallbackLabel, pct };
}

function parseHitRates(raw) {
  const s = String(raw || '').trim();
  const parts = s.split(/[｜|；;，,]/).map((p) => p.trim()).filter(Boolean);
  const hitA = clamp(parsePercent(parts[0] ?? '', 0.8), 0.08, 0.98);
  const hitB = clamp(parsePercent(parts[1] ?? '', 0.2), 0.05, 0.92);
  const labelA = (parts[0] ?? '目标命中').replace(/\s*\d+(?:\.\d+)?\s*%/g, '').trim() || '目标命中';
  const labelB = (parts[1] ?? '其余误报').replace(/\s*\d+(?:\.\d+)?\s*%/g, '').trim() || '其余误报';
  return { hitA, hitB, labelA, labelB };
}

function buildModel(params) {
  const title = pickText(params, '总体名称', DEFAULT_PARAMS.总体名称);
  const gA = splitLabelAndPct(pickText(params, '目标分组', DEFAULT_PARAMS.目标分组), '目标分组', 0.1);
  const gB = splitLabelAndPct(pickText(params, '其余分组', DEFAULT_PARAMS.其余分组), '其余分组', 1 - gA.pct);
  const filterName = pickText(params, '筛选条件', DEFAULT_PARAMS.筛选条件);
  const hits = parseHitRates(pickText(params, '两类命中', DEFAULT_PARAMS.两类命中));

  // 严格保证两组基础占比之和为 100%
  const baseSum = gA.pct + gB.pct;
  const baseA = baseSum > 0 ? clamp(gA.pct / baseSum, 0.06, 0.9) : 0.1;
  const baseB = 1 - baseA;

  const unitsA = Number((baseA * hits.hitA * 100).toFixed(1));
  const unitsB = Number((baseB * hits.hitB * 100).toFixed(1));
  const totalHit = Math.max(0.1, unitsA + unitsB);
  const posterior = unitsA / totalHit;

  const isAuditTheme = hasAny(`${title} ${gA.label} ${filterName}`, ['幻觉', '质检', '模型', '标红', '回答', '审核']);
  const palette = isAuditTheme
    ? {
        bgTop: '#0E0D1B',
        bgBot: '#090C15',
        gridTint: 'rgba(176, 168, 255, 0.14)',
        cardBg: 'rgba(255, 255, 255, 0.045)',
        cardStroke: 'rgba(196, 190, 255, 0.16)',
        ink: '#F4F3FA',
        muted: 'rgba(232, 230, 248, 0.62)',
        accentA: '#B794FF',
        accentADark: '#4B357A',
        accentB: '#3CE0B0',
        accentBDark: '#145242',
        highlight: '#FFE066',
      }
    : {
        bgTop: '#0B121D',
        bgBot: '#070B12',
        gridTint: 'rgba(148, 196, 255, 0.13)',
        cardBg: 'rgba(255, 255, 255, 0.042)',
        cardStroke: 'rgba(165, 206, 255, 0.15)',
        ink: '#F3F5F8',
        muted: 'rgba(220, 230, 242, 0.62)',
        accentA: '#FF9B42',
        accentADark: '#6B3812',
        accentB: '#48C6EF',
        accentBDark: '#164A61',
        highlight: '#E2FF5C',
      };

  return {
    title,
    labelA: gA.label,
    labelB: gB.label,
    baseA,
    baseB,
    filterName,
    hitA: hits.hitA,
    hitB: hits.hitB,
    hitLabelA: hits.labelA,
    hitLabelB: hits.labelB,
    unitsA,
    unitsB,
    totalHit,
    posterior,
    palette,
  };
}

function fmtNum(v) {
  return Math.abs(v - Math.round(v)) < 0.05 ? String(Math.round(v)) : v.toFixed(1);
}

function drawPhaseBar(ctx, t, pal) {
  const steps = [
    { num: '01', label: '总体切分', start: 0.0, end: 1.3 },
    { num: '02', label: '条件压暗', start: 1.3, end: 3.5 },
    { num: '03', label: '面积重算', start: 3.5, end: DURATION },
  ];
  const x0 = 56;
  const totalW = 608;
  const gap = 12;
  const itemW = (totalW - gap * 2) / 3;
  const y = 166;
  const h = 36;

  steps.forEach((step, idx) => {
    const sx = x0 + idx * (itemW + gap);
    const active = t >= step.start && t < step.end;
    const done = t >= step.end;
    const bg = active
      ? hexAlpha(pal.accentA, 0.18)
      : done
        ? 'rgba(255,255,255,0.06)'
        : 'rgba(255,255,255,0.025)';
    const stroke = active
      ? hexAlpha(pal.accentA, 0.72)
      : done
        ? 'rgba(255,255,255,0.2)'
        : 'rgba(255,255,255,0.08)';
    fillRoundRect(ctx, sx, y, itemW, h, 10, bg);
    strokeRoundRect(ctx, sx, y, itemW, h, 10, stroke, active ? 1.8 : 1);

    text(ctx, step.num, sx + 14, y + h / 2 + 1, {
      size: 16,
      weight: 700,
      family: FONT_MONO,
      color: active ? pal.accentA : pal.muted,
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

function drawCurvedGuide(ctx, x1, y1, x2, y2, progress, color) {
  if (progress <= 0.005) return;
  const steps = 28;
  const maxStep = Math.max(1, Math.floor(steps * clamp(progress)));
  const cpx = lerp(x1, x2, 0.5);
  const cpy = (y1 + y2) * 0.5 + 16;

  ctx.save();
  ctx.beginPath();
  for (let i = 0; i <= maxStep; i++) {
    const u = i / steps;
    const inv = 1 - u;
    const px = inv * inv * x1 + 2 * inv * u * cpx + u * u * x2;
    const py = inv * inv * y1 + 2 * inv * u * cpy + u * u * y2;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.setLineDash([6, 6]);
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.2;
  ctx.lineCap = 'round';
  ctx.stroke();
  ctx.restore();
}

export function draw(ctx, t, width, height, params = {}) {
  const m = buildModel(params);
  const pal = m.palette;

  ctx.save();
  ctx.scale(width / 720, height / 1280);

  // 1. 背景与柔和光晕
  const bgGrad = linearGradient(ctx, 0, 0, 0, 1280, [
    [0, pal.bgTop],
    [1, pal.bgBot],
  ]);
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, 720, 1280);

  const glow = radialGradient(ctx, 360, 440, 20, 460, [
    [0, hexAlpha(pal.accentB, 0.11)],
    [0.55, hexAlpha(pal.accentA, 0.05)],
    [1, 'rgba(0,0,0,0)'],
  ]);
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 720, 1280);

  // 2. 顶部标题区（留足安全边距 x=56..664；首帧已有清晰构图）
  const headIn = 0.38 + 0.62 * ramp(t, 0, 0.38, ease.outCubic);
  pill(ctx, '结构动画 · 面积守恒', 56, 70, {
    size: 16,
    weight: 700,
    family: FONT_SANS,
    bg: hexAlpha(pal.accentA, 0.16),
    fg: pal.accentA,
    stroke: hexAlpha(pal.accentA, 0.45),
    padX: 14,
    padY: 7,
    alpha: headIn,
  });
  text(ctx, '10×10 = 100 格', 664, 70, {
    size: 16,
    weight: 600,
    family: FONT_MONO,
    color: pal.muted,
    align: 'right',
    baseline: 'middle',
    maxWidth: 180,
    alpha: headIn,
  });

  text(ctx, m.title, 56, 126, {
    size: 32,
    weight: 800,
    color: pal.ink,
    baseline: 'middle',
    maxWidth: 608,
    alpha: headIn,
  });

  drawPhaseBar(ctx, t, pal);

  // 3. 中部主舞台：守恒面积正方形（外包信息卡留白清晰）
  const cardX = 56;
  const cardY = 220;
  const cardW = 608;
  const cardH = 524;
  fillRoundRect(ctx, cardX, cardY, cardW, cardH, 24, pal.cardBg);
  strokeRoundRect(ctx, cardX, cardY, cardW, cardH, 24, pal.cardStroke, 1.5);

  const sqSize = 336;
  const sqX = 192; // 左侧留 136px 放纵轴标签，右侧留 136px 放右侧命中率标签
  const sqY = 330;

  // 动画进度参数
  const boxIn = 0.38 + 0.62 * ramp(t, 0, 0.45, ease.outCubic);
  const splitP = tween(t, 0.45, 1.12, ease.inOutCubic);
  const filterIn = tween(t, 1.32, 1.82, ease.outCubic);
  const cutA = tween(t, 1.65, 2.38, ease.inOutCubic);
  const cutB = tween(t, 1.88, 2.68, ease.inOutCubic);
  const dimNonMatch = tween(t, 2.05, 2.78, ease.outCubic);
  const extractP = tween(t, 3.55, 4.75, ease.inOutCubic);
  const ratioIn = tween(t, 4.55, 5.15, ease.outCubic);
  const conclusionIn = tween(t, 5.05, 5.65, ease.outCubic);

  // 顶部栏说明 / 筛选条件胶囊
  if (t < 1.32) {
    text(ctx, '第 1 步：把总体按基础占比竖向切开', cardX + 24, cardY + 30, {
      size: 19,
      weight: 700,
      color: pal.muted,
      baseline: 'middle',
      maxWidth: cardW - 48,
      alpha: boxIn,
    });
  } else {
    const fAlpha = ramp(t, 1.32, 0.35, ease.outCubic);
    text(ctx, '条件筛选：', cardX + 24, cardY + 30, {
      size: 18,
      weight: 700,
      color: pal.muted,
      baseline: 'middle',
      maxWidth: 110,
      alpha: fAlpha,
    });
    pill(ctx, m.filterName, cardX + 122, cardY + 30, {
      size: 17,
      weight: 700,
      family: FONT_SANS,
      bg: hexAlpha(pal.highlight, 0.16),
      fg: pal.highlight,
      stroke: hexAlpha(pal.highlight, 0.55),
      padX: 14,
      padY: 6,
      alpha: fAlpha,
    });
  }

  // 计算两栏宽度（由 50/50 丝滑过渡到真实 baseA / baseB）
  const curBaseA = lerp(0.5, m.baseA, splitP);
  const colAW = sqSize * curBaseA;
  const colBW = sqSize - colAW;

  // 正方形内部渲染（裁剪在圆角矩形内）
  ctx.save();
  ctx.globalAlpha *= boxIn;

  // 底部基础填充
  const nonMatchAlpha = lerp(0.86, 0.16, dimNonMatch);
  fillRoundRect(ctx, sqX, sqY, sqSize, sqSize, 10, '#101724');

  // 栏 A（左）与栏 B（右）的基础面积块
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(sqX, sqY, sqSize, sqSize, 10);
  ctx.clip();

  ctx.fillStyle = hexAlpha(pal.accentA, nonMatchAlpha * 0.72);
  ctx.fillRect(sqX, sqY, colAW, sqSize);
  ctx.fillStyle = hexAlpha(pal.accentB, nonMatchAlpha * 0.52);
  ctx.fillRect(sqX + colAW, sqY, colBW, sqSize);

  // 未命中区压暗与细斜线纹理
  const hitAH = sqSize * m.hitA * cutA;
  const hitBH = sqSize * m.hitB * cutB;
  const nonHitAH = sqSize - hitAH;
  const nonHitBH = sqSize - hitBH;

  if (dimNonMatch > 0.01) {
    drawDiagonalHatch(ctx, sqX, sqY, colAW, nonHitAH, 14, hexAlpha('#ffffff', 0.08 * dimNonMatch), 1.2);
    drawDiagonalHatch(ctx, sqX + colAW, sqY, colBW, nonHitBH, 14, hexAlpha('#ffffff', 0.07 * dimNonMatch), 1.2);
  }

  // 命中留存亮块（从底部按各自命中率升起/锁亮）
  const rectA = { x: sqX, y: sqY + sqSize - hitAH, w: colAW, h: hitAH };
  const rectB = { x: sqX + colAW, y: sqY + sqSize - hitBH, w: colBW, h: hitBH };

  if (hitAH > 1) {
    const gradA = linearGradient(ctx, rectA.x, rectA.y, rectA.x, rectA.y + rectA.h, [
      [0, pal.accentA],
      [1, hexAlpha(pal.accentA, 0.78)],
    ]);
    ctx.fillStyle = gradA;
    ctx.fillRect(rectA.x, rectA.y, rectA.w, rectA.h);
  }
  if (hitBH > 1) {
    const gradB = linearGradient(ctx, rectB.x, rectB.y, rectB.x, rectB.y + rectB.h, [
      [0, pal.accentB],
      [1, hexAlpha(pal.accentB, 0.76)],
    ]);
    ctx.fillStyle = gradB;
    ctx.fillRect(rectB.x, rectB.y, rectB.w, rectB.h);
  }

  // 10×10 守恒网格线（让面积直观可数）
  const step = sqSize / 10;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.lineWidth = 1;
  for (let i = 1; i < 10; i++) {
    const gx = sqX + i * step;
    const gy = sqY + i * step;
    ctx.beginPath();
    ctx.moveTo(gx, sqY);
    ctx.lineTo(gx, sqY + sqSize);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(sqX, gy);
    ctx.lineTo(sqX + sqSize, gy);
    ctx.stroke();
  }

  // 竖向切分主线
  line(ctx, sqX + colAW, sqY, sqX + colAW, sqY + sqSize, '#FFFFFF', 2.8, 'butt');

  // 两条水平命中切线（高亮扫落）
  if (cutA > 0.02) {
    line(ctx, sqX, rectA.y, sqX + colAW, rectA.y, '#FFFFFF', 2.6, 'butt');
  }
  if (cutB > 0.02) {
    line(ctx, sqX + colAW, rectB.y, sqX + sqSize, rectB.y, '#FFFFFF', 2.6, 'butt');
  }

  // 高亮边框包裹留存亮块（在对比停顿期柔和脉冲）
  const pulse = 0.65 + 0.35 * Math.sin((t - 2.6) * 4.2);
  if (dimNonMatch > 0.3) {
    const strokeA = hexAlpha('#FFFFFF', (0.55 + 0.3 * pulse) * dimNonMatch);
    ctx.strokeStyle = strokeA;
    ctx.lineWidth = 2.4;
    ctx.strokeRect(rectA.x + 1.2, rectA.y + 1.2, Math.max(0, rectA.w - 2.4), Math.max(0, rectA.h - 2.4));
    ctx.strokeRect(rectB.x + 1.2, rectB.y + 1.2, Math.max(0, rectB.w - 2.4), Math.max(0, rectB.h - 2.4));
  }

  ctx.restore(); // end clip

  // 外框线
  strokeRoundRect(ctx, sqX, sqY, sqSize, sqSize, 10, 'rgba(255,255,255,0.42)', 2);

  // 顶部两栏基础比例标注（用左右固定错位，避免窄栏拥挤重叠！）
  const topLabelY = sqY - 18;
  text(ctx, `${m.labelA} ${Math.round(m.baseA * 100)}%`, sqX, topLabelY, {
    size: 18,
    weight: 700,
    color: pal.accentA,
    align: 'left',
    baseline: 'alphabetic',
    maxWidth: 185,
  });
  text(ctx, `${m.labelB} ${Math.round(m.baseB * 100)}%`, sqX + sqSize, topLabelY, {
    size: 18,
    weight: 700,
    color: pal.accentB,
    align: 'right',
    baseline: 'alphabetic',
    maxWidth: 185,
  });

  // 左右两侧命中率支架标注（左侧标 A 命中率，右侧标 B 命中率，完全不遮挡正方形！）
  if (cutA > 0.25) {
    const aAlpha = ramp(t, 1.85, 0.45, ease.outCubic);
    const bx = sqX - 16;
    line(ctx, bx, rectA.y + 2, bx, sqY + sqSize - 2, hexAlpha(pal.accentA, 0.85 * aAlpha), 2.5);
    line(ctx, bx, rectA.y + 2, bx + 7, rectA.y + 2, hexAlpha(pal.accentA, 0.85 * aAlpha), 2);
    line(ctx, bx, sqY + sqSize - 2, bx + 7, sqY + sqSize - 2, hexAlpha(pal.accentA, 0.85 * aAlpha), 2);
    const midAY = (rectA.y + sqY + sqSize) * 0.5;
    text(ctx, `${Math.round(m.hitA * 100)}%`, bx - 10, midAY - 11, {
      size: 22,
      weight: 800,
      family: FONT_MONO,
      color: pal.accentA,
      align: 'right',
      baseline: 'middle',
      maxWidth: 88,
      alpha: aAlpha,
    });
    text(ctx, m.hitLabelA, bx - 10, midAY + 14, {
      size: 14,
      weight: 600,
      color: pal.muted,
      align: 'right',
      baseline: 'middle',
      maxWidth: 94,
      alpha: aAlpha,
    });
  }

  if (cutB > 0.25) {
    const bAlpha = ramp(t, 2.05, 0.45, ease.outCubic);
    const rx = sqX + sqSize + 16;
    line(ctx, rx, rectB.y + 2, rx, sqY + sqSize - 2, hexAlpha(pal.accentB, 0.85 * bAlpha), 2.5);
    line(ctx, rx - 7, rectB.y + 2, rx, rectB.y + 2, hexAlpha(pal.accentB, 0.85 * bAlpha), 2);
    line(ctx, rx - 7, sqY + sqSize - 2, rx, sqY + sqSize - 2, hexAlpha(pal.accentB, 0.85 * bAlpha), 2);
    const midBY = (rectB.y + sqY + sqSize) * 0.5;
    text(ctx, `${Math.round(m.hitB * 100)}%`, rx + 10, midBY - 11, {
      size: 22,
      weight: 800,
      family: FONT_MONO,
      color: pal.accentB,
      align: 'left',
      baseline: 'middle',
      maxWidth: 88,
      alpha: bAlpha,
    });
    text(ctx, m.hitLabelB, rx + 10, midBY + 14, {
      size: 14,
      weight: 600,
      color: pal.muted,
      align: 'left',
      baseline: 'middle',
      maxWidth: 94,
      alpha: bAlpha,
    });
  }

  // 正方形下方：留存面积格数直读条（清晰避免压住窄块）
  const readAlpha = ramp(t, 2.45, 0.4, ease.outCubic);
  if (readAlpha > 0.01) {
    const footY = sqY + sqSize + 36;
    pill(ctx, `${m.labelA}命中：${fmtNum(m.unitsA)} 格`, cardX + 28, footY, {
      size: 17,
      weight: 700,
      family: FONT_SANS,
      bg: hexAlpha(pal.accentA, 0.16),
      fg: pal.accentA,
      stroke: hexAlpha(pal.accentA, 0.48),
      padX: 14,
      padY: 7,
      alpha: readAlpha,
    });
    pill(ctx, `${m.labelB}命中：${fmtNum(m.unitsB)} 格`, cardX + cardW - 28, footY, {
      size: 17,
      weight: 700,
      family: FONT_SANS,
      bg: hexAlpha(pal.accentB, 0.15),
      fg: pal.accentB,
      stroke: hexAlpha(pal.accentB, 0.45),
      padX: 14,
      padY: 7,
      align: 'right',
      alpha: readAlpha,
    });
  }

  ctx.restore(); // end boxIn

  // 4. 下部视觉分数与比例重算区（y = 762..1074）
  const ratioCardY = 762;
  const ratioCardH = 312;
  const ratioFrameIn = ramp(t, 3.4, 0.45, ease.outCubic);

  if (ratioFrameIn > 0.01) {
    ctx.save();
    ctx.globalAlpha *= ratioFrameIn;
    fillRoundRect(ctx, cardX, ratioCardY, cardW, ratioCardH, 24, pal.cardBg);
    strokeRoundRect(ctx, cardX, ratioCardY, cardW, ratioCardH, 24, pal.cardStroke, 1.5);

    // 目标分子与分母中按同一面积比例缩小的块（保持严格面积比 = unitsA : unitsB）
    const areaScale = 0.21; // 线性缩放系数，保证窄块和宽块都在容器内清晰可读且不顶字
    const numW = Math.max(11, rectA.w * areaScale);
    const numH = Math.max(14, rectA.h * areaScale);
    const denAW = numW;
    const denAH = numH;
    const denBW = Math.max(18, rectB.w * areaScale);
    const denBH = Math.max(12, rectB.h * areaScale);

    // 视觉分数居中在左半部分（x=88..356），右半部分（x=384..636）展示等式结果
    const fracCenterX = 216;
    const fracLineY = ratioCardY + 132;

    const targetNumX = fracCenterX - numW / 2;
    const targetNumY = fracLineY - 12 - numH;

    const plusGap = 26;
    const denTotalW = denAW + plusGap + denBW;
    const targetDenAX = fracCenterX - denTotalW / 2;
    const denRowH = Math.max(denAH, denBH);
    const targetDenAY = fracLineY + 14 + Math.max(0, (denRowH - denAH) * 0.5);
    const targetDenBX = targetDenAX + denAW + plusGap;
    const targetDenBY = fracLineY + 14 + Math.max(0, (denRowH - denBH) * 0.5);

    // 引导弧线：从正方形亮块滑向分数区，落位后柔化退后不干扰文字
    const guideFade = lerp(1, 0.22, tween(t, 4.75, 5.35, ease.outCubic));
    drawCurvedGuide(
      ctx,
      rectA.x + rectA.w * 0.5,
      rectA.y + rectA.h * 0.5,
      targetNumX + numW * 0.5,
      targetNumY + numH * 0.5,
      ramp(t, 3.5, 0.75, ease.outCubic),
      hexAlpha(pal.accentA, 0.48 * guideFade),
    );
    drawCurvedGuide(
      ctx,
      rectB.x + rectB.w * 0.5,
      rectB.y + rectB.h * 0.5,
      targetDenBX + denBW * 0.5,
      targetDenBY + denBH * 0.5,
      ramp(t, 3.65, 0.75, ease.outCubic),
      hexAlpha(pal.accentB, 0.45 * guideFade),
    );

    // 卡片小标题放在引导线之后，始终清晰置顶
    text(ctx, '只保留命中亮块 · 原面积重算占比', cardX + 24, ratioCardY + 30, {
      size: 18,
      weight: 700,
      color: pal.muted,
      baseline: 'middle',
      maxWidth: cardW - 48,
    });

    // 分数横线与加号
    const symAlpha = ramp(t, 4.15, 0.45, ease.outCubic);
    const fracLineHalf = Math.max(76, denTotalW * 0.5 + 16);
    line(
      ctx,
      fracCenterX - fracLineHalf,
      fracLineY,
      fracCenterX + fracLineHalf,
      fracLineY,
      hexAlpha(pal.ink, 0.78 * symAlpha),
      2.6,
    );
    text(ctx, '+', targetDenAX + denAW + plusGap * 0.5, fracLineY + 14 + denRowH * 0.5, {
      size: 23,
      weight: 700,
      family: FONT_MONO,
      color: pal.muted,
      align: 'center',
      baseline: 'middle',
      alpha: symAlpha,
    });

    // 复制并滑入的块：分子 A、分母 A、分母 B
    const flyA = tween(t, 3.55, 4.5, ease.inOutCubic);
    const flyB = tween(t, 3.72, 4.68, ease.inOutCubic);

    const drawFlyingBlock = (src, dstX, dstY, dstW, dstH, prog, color) => {
      if (prog <= 0.01) return;
      const cx = lerp(src.x, dstX, prog);
      const cy = lerp(src.y, dstY, prog);
      const cw = lerp(src.w, dstW, prog);
      const ch = lerp(src.h, dstH, prog);
      fillRoundRect(ctx, cx, cy, cw, ch, 4, color);
      strokeRoundRect(ctx, cx, cy, cw, ch, 4, 'rgba(255,255,255,0.65)', 1.4);
    };

    drawFlyingBlock(rectA, targetNumX, targetNumY, numW, numH, flyA, pal.accentA);
    drawFlyingBlock(rectA, targetDenAX, targetDenAY, denAW, denAH, clamp((flyA - 0.12) / 0.88), pal.accentA);
    drawFlyingBlock(rectB, targetDenBX, targetDenBY, denBW, denBH, flyB, pal.accentB);

    // 数值小标注（停在视觉分数旁，与下方进度条留足间距）
    if (symAlpha > 0.05) {
      text(ctx, `${fmtNum(m.unitsA)} 格`, targetNumX + numW + 10, targetNumY + numH * 0.5, {
        size: 16,
        weight: 700,
        family: FONT_MONO,
        color: pal.accentA,
        baseline: 'middle',
        maxWidth: 78,
        alpha: symAlpha,
      });
      text(ctx, `共 ${fmtNum(m.totalHit)} 格`, fracCenterX, Math.min(ratioCardY + 220, fracLineY + 14 + denRowH + 17), {
        size: 15,
        weight: 600,
        family: FONT_MONO,
        color: pal.muted,
        align: 'center',
        baseline: 'middle',
        maxWidth: 160,
        alpha: symAlpha,
      });
    }

    // 右侧：大号真实占比结果（= 30.8%）
    if (ratioIn > 0.01) {
      const rightX = 496;
      text(ctx, '=', 364, fracLineY, {
        size: 32,
        weight: 700,
        family: FONT_MONO,
        color: pal.muted,
        align: 'center',
        baseline: 'middle',
        alpha: ratioIn,
      });
      const shownPct = lerp(0, m.posterior * 100, ease.outCubic(ratioIn));
      text(ctx, `${shownPct.toFixed(1)}%`, rightX, fracLineY - 6, {
        size: 56,
        weight: 900,
        family: FONT_MONO,
        color: pal.highlight,
        align: 'center',
        baseline: 'middle',
        maxWidth: 224,
        alpha: ratioIn,
      });
      text(ctx, `${m.labelA}在命中池中的占比`, rightX, fracLineY + 38, {
        size: 16,
        weight: 600,
        color: pal.muted,
        align: 'center',
        baseline: 'middle',
        maxWidth: 230,
        alpha: ratioIn,
      });
    }

    // 底部归一化占比条（把两块面积横向拉直成 100% 满宽条，直观对照）
    const barX = cardX + 24;
    const barY = ratioCardY + 244;
    const barW = cardW - 48;
    const barH = 24;
    const barP = ease.outCubic(ratioIn);
    if (barP > 0.01) {
      const wA = barW * m.posterior * barP;
      const wB = barW * (1 - m.posterior) * barP;
      fillRoundRect(ctx, barX, barY, barW, barH, 8, 'rgba(255,255,255,0.08)');
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(barX, barY, barW, barH, 8);
      ctx.clip();
      ctx.fillStyle = pal.accentA;
      ctx.fillRect(barX, barY, wA, barH);
      ctx.fillStyle = pal.accentB;
      ctx.fillRect(barX + wA + 2, barY, Math.max(0, wB - 2), barH);
      ctx.restore();

      text(ctx, `${m.labelA} ${(m.posterior * 100).toFixed(1)}%`, barX, barY + barH + 22, {
        size: 15,
        weight: 700,
        color: pal.accentA,
        baseline: 'middle',
        maxWidth: 260,
        alpha: ratioIn,
      });
      text(ctx, `${m.labelB} ${((1 - m.posterior) * 100).toFixed(1)}%`, barX + barW, barY + barH + 22, {
        size: 15,
        weight: 700,
        color: pal.accentB,
        align: 'right',
        baseline: 'middle',
        maxWidth: 260,
        alpha: ratioIn,
      });
    }

    ctx.restore();
  }

  // 5. 底部结论卡（y = 1094..1224，1.2s+ 稳定阅读停顿，附轻微动态指示点）
  if (conclusionIn > 0.01) {
    const slideY = lerp(24, 0, conclusionIn);
    const cy = 1094 + slideY;
    ctx.save();
    ctx.globalAlpha *= conclusionIn;
    fillRoundRect(ctx, cardX, cy, cardW, 130, 22, hexAlpha(pal.accentA, 0.12));
    strokeRoundRect(ctx, cardX, cy, cardW, 130, 22, hexAlpha(pal.accentA, 0.52), 1.8);

    // 柔和脉冲圆点（保证结尾停顿期生动可读且不僵死）
    const beatPulse = 0.55 + 0.45 * Math.sin(t * 3.6);
    fillCircle(ctx, cardX + 28, cy + 38, 6 + beatPulse * 1.6, pal.highlight);

    const headline =
      m.posterior < 0.5
        ? `命中率虽高，但 ${m.labelA} 仅占 ${ (m.posterior * 100).toFixed(1) }%`
        : `底数扩大后，${m.labelA} 在命中池占到 ${(m.posterior * 100).toFixed(1)}%`;

    text(ctx, headline, cardX + 48, cy + 39, {
      size: 24,
      weight: 800,
      color: pal.ink,
      baseline: 'middle',
      maxWidth: cardW - 72,
    });

    text(
      ctx,
      `原因：${m.labelB}底数占 ${Math.round(m.baseB * 100)}%，即使仅 ${Math.round(m.hitB * 100)}% 触发也会撑大分母`,
      cardX + 26,
      cy + 88,
      {
        size: 18,
        weight: 600,
        color: pal.muted,
        baseline: 'middle',
        maxWidth: cardW - 52,
      },
    );
    ctx.restore();
  }

  // 柔和暗角增强层次
  drawVignette(ctx, 720, 1280, 0.24, '#000000');

  // 轻微的时间进度细线（底部 4px）
  const prog = clamp(t / DURATION);
  line(ctx, 56, 1254, 56 + 608 * prog, 1254, hexAlpha(pal.highlight, 0.55), 3);

  ctx.restore();
}
