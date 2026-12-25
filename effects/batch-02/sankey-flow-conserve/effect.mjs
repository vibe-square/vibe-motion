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
  line,
  linearGradient,
  radialGradient,
  text,
  hexAlpha,
  pill,
  drawVignette,
} from '../../shared/draw.mjs';

/**
 * 分流汇聚比例守恒（9:16 竖屏 · 720×1280 · 30fps · 7.0s）
 *   0.00–1.20s  左侧来源列（总高 100%）展开
 *   1.20–2.45s  阶段一→二平滑贝塞尔流带按精确厚度汇聚到中转列（100%）
 *   2.45–3.55s  阶段二→三流带汇入右侧结果列（100%）
 *   3.55–5.35s  单支流高亮隔离 + 中线流动光点，其余流带压暗退后
 *   5.35–7.00s  全图柔和回亮 + 底部 100% 守恒校验与结论卡停稳 1.5s
 */
export const DURATION = 7.0;

const DEFAULT_PARAMS = {
  流向主题: '100M Token 消耗流向（示意）',
  来源分布: '日常问答 55%｜代码助手 30%｜文档分析 15%',
  中转阶段: '缓存直出 35%｜推理生成 65%',
  去向结果: '低耗完成 45%｜高耗长链 40%｜重试损耗 15%',
  重点支流: '推理生成 → 高耗与重试',
};

function parseNames(raw, fallbacks) {
  const parts = String(raw || '')
    .split(/[｜|；;，,]/)
    .map((s) => s.replace(/\s*\d+(?:\.\d+)?\s*%/g, '').trim())
    .filter(Boolean);
  return fallbacks.map((fb, idx) => parts[idx] || fb);
}

function buildModel(params) {
  const title = pickText(params, '流向主题', DEFAULT_PARAMS.流向主题);
  const focusLabel = pickText(params, '重点支流', DEFAULT_PARAMS.重点支流);
  const isFunnel = hasAny(`${title} ${pickText(params, '来源分布', '')} ${focusLabel}`, [
    '月活',
    '流量',
    '漏斗',
    '留存',
    '搜索',
    '体验',
    '激活',
  ]);

  if (isFunnel) {
    const s1 = parseNames(pickText(params, '来源分布', ''), ['自然搜索', '社媒推荐', '直接访问']);
    const s2 = parseNames(pickText(params, '中转阶段', ''), ['完成体验', '首屏流失']);
    const s3 = parseNames(pickText(params, '去向结果', ''), ['留存复用', '单次离开', '未激活']);
    return {
      title,
      focusLabel,
      stageTitles: ['流量来源', '首屏转化', '最终去向'],
      col1: [
        { label: s1[0], val: 50, color: '#45D9C4' },
        { label: s1[1], val: 35, color: '#9F8BFF' },
        { label: s1[2], val: 15, color: '#F6C453' },
      ],
      col2: [
        { label: s2[0], val: 60, color: '#45D9C4' },
        { label: s2[1], val: 40, color: '#FF7B6B' },
      ],
      col3: [
        { label: s3[0], val: 38, color: '#8BF567' },
        { label: s3[1], val: 22, color: '#69B8FF' },
        { label: s3[2], val: 40, color: '#FF7B6B' },
      ],
      // 严格守恒：50=36+14, 35=15+20, 15=9+6 -> col2: 36+15+9=60, 14+20+6=40
      links12: [
        { from: 0, to: 0, val: 36, focus: true },
        { from: 0, to: 1, val: 14, focus: false },
        { from: 1, to: 0, val: 15, focus: true },
        { from: 1, to: 1, val: 20, focus: false },
        { from: 2, to: 0, val: 9, focus: true },
        { from: 2, to: 1, val: 6, focus: false },
      ],
      // 严格守恒：60=38+22, 40=40 -> col3: 38, 22, 40
      links23: [
        { from: 0, to: 0, val: 38, focus: true },
        { from: 0, to: 1, val: 22, focus: false },
        { from: 1, to: 2, val: 40, focus: false },
      ],
      summaryTitle: '38% 留存全部来自「完成体验」主通道',
      summarySub: '自然搜索贡献 60% 有效体验（36/60），首屏流失 40% 直接沉没未激活',
      palette: {
        bgTop: '#0F0D1B',
        bgBot: '#07060F',
        cardBg: 'rgba(242, 238, 255, 0.044)',
        cardStroke: 'rgba(182, 168, 255, 0.16)',
        ink: '#F5F3FC',
        muted: 'rgba(218, 212, 240, 0.62)',
        accent: '#8BF567',
      },
    };
  }

  const s1 = parseNames(pickText(params, '来源分布', DEFAULT_PARAMS.来源分布), ['日常问答', '代码助手', '文档分析']);
  const s2 = parseNames(pickText(params, '中转阶段', DEFAULT_PARAMS.中转阶段), ['缓存直出', '推理生成']);
  const s3 = parseNames(pickText(params, '去向结果', DEFAULT_PARAMS.去向结果), ['低耗完成', '高耗长链', '重试损耗']);

  return {
    title,
    focusLabel,
    stageTitles: ['调用来源', '执行路径', '算力结果'],
    col1: [
      { label: s1[0], val: 55, color: '#55C4FF' },
      { label: s1[1], val: 30, color: '#FFB057' },
      { label: s1[2], val: 15, color: '#B794FF' },
    ],
    col2: [
      { label: s2[0], val: 35, color: '#3CE0B0' },
      { label: s2[1], val: 65, color: '#FF7D54' },
    ],
    col3: [
      { label: s3[0], val: 45, color: '#3CE0B0' },
      { label: s3[1], val: 40, color: '#FFA447' },
      { label: s3[2], val: 15, color: '#FF5D6C' },
    ],
    // 严格守恒：55=25+30, 30=8+22, 15=2+13 -> col2: 25+8+2=35, 30+22+13=65
    links12: [
      { from: 0, to: 0, val: 25, focus: false },
      { from: 0, to: 1, val: 30, focus: true },
      { from: 1, to: 0, val: 8, focus: false },
      { from: 1, to: 1, val: 22, focus: true },
      { from: 2, to: 0, val: 2, focus: false },
      { from: 2, to: 1, val: 13, focus: true },
    ],
    // 严格守恒：35=35, 65=10+40+15 -> col3: 35+10=45, 40, 15
    links23: [
      { from: 0, to: 0, val: 35, focus: false },
      { from: 1, to: 0, val: 10, focus: false },
      { from: 1, to: 1, val: 40, focus: true },
      { from: 1, to: 2, val: 15, focus: true },
    ],
    summaryTitle: '全部重试损耗（15%）与高耗均出自「推理生成」',
    summarySub: '缓存直出 35% 零重试直达低耗完成；三列总带宽始终 100% 守恒',
    palette: {
      bgTop: '#0A121D',
      bgBot: '#060A11',
      cardBg: 'rgba(235, 245, 255, 0.042)',
      cardStroke: 'rgba(145, 200, 255, 0.16)',
      ink: '#F2F6FA',
      muted: 'rgba(205, 222, 240, 0.62)',
      accent: '#FF9A4D',
    },
  };
}

function drawPhaseStrip(ctx, t, pal) {
  const steps = [
    { num: '01', label: '左源立柱', start: 0, end: 1.2 },
    { num: '02', label: '分流汇聚', start: 1.2, end: 3.55 },
    { num: '03', label: '支流追踪', start: 3.55, end: DURATION },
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
    fillRoundRect(
      ctx,
      sx,
      y,
      itemW,
      h,
      10,
      active ? hexAlpha(pal.accent, 0.16) : done ? 'rgba(255,255,255,0.06)' : 'rgba(255,255,255,0.025)',
    );
    strokeRoundRect(
      ctx,
      sx,
      y,
      itemW,
      h,
      10,
      active ? hexAlpha(pal.accent, 0.72) : done ? 'rgba(255,255,255,0.18)' : 'rgba(255,255,255,0.08)',
      active ? 1.8 : 1,
    );
    text(ctx, step.num, sx + 14, y + h / 2 + 1, {
      size: 16,
      weight: 700,
      family: FONT_MONO,
      color: active ? pal.accent : pal.muted,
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

function layoutColumn(nodes, yStart, totalUnitH, gap) {
  const totalGap = gap * Math.max(0, nodes.length - 1);
  let y = yStart;
  return nodes.map((n) => {
    const h = (n.val / 100) * totalUnitH;
    const rect = { ...n, y, h, outCursor: y, inCursor: y };
    y += h + gap;
    return rect;
  });
}

/** 绘制等厚平滑桑基贝塞尔流带，支持横向裁剪扫出动画与中线流动光点。 */
function drawRibbon(ctx, x0, y0Top, y0Bot, x1, y1Top, y1Bot, colStart, colEnd, revealP, alpha, flowPhase = -1) {
  if (revealP <= 0.01 || alpha <= 0.01) return;
  const cx = (x0 + x1) * 0.5;

  ctx.save();
  // 横向裁剪实现从左向右的扫出生长动画
  const clipW = (x1 - x0 + 4) * clamp(revealP);
  ctx.beginPath();
  ctx.rect(x0 - 2, Math.min(y0Top, y1Top) - 10, clipW, Math.max(y0Bot, y1Bot) - Math.min(y0Top, y1Top) + 20);
  ctx.clip();

  ctx.globalAlpha *= alpha;
  ctx.beginPath();
  ctx.moveTo(x0, y0Top);
  ctx.bezierCurveTo(cx, y0Top, cx, y1Top, x1, y1Top);
  ctx.lineTo(x1, y1Bot);
  ctx.bezierCurveTo(cx, y1Bot, cx, y0Bot, x0, y0Bot);
  ctx.closePath();

  const grad = linearGradient(ctx, x0, 0, x1, 0, [
    [0, colStart],
    [1, colEnd],
  ]);
  ctx.fillStyle = grad;
  ctx.fill();

  // 中线流动光点（高亮追踪期使用）
  if (flowPhase >= 0 && revealP > 0.9) {
    const u = flowPhase % 1;
    const inv = 1 - u;
    const ym0 = (y0Top + y0Bot) * 0.5;
    const ym1 = (y1Top + y1Bot) * 0.5;
    const px = inv * inv * inv * x0 + 3 * inv * inv * u * cx + 3 * inv * u * u * cx + u * u * u * x1;
    const py = inv * inv * inv * ym0 + 3 * inv * inv * u * ym0 + 3 * inv * u * u * ym1 + u * u * u * ym1;
    fillCircle(ctx, px, py, 4.2, '#FFFFFF');
  }
  ctx.restore();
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

  ctx.fillStyle = radialGradient(ctx, 360, 520, 20, 480, [
    [0, hexAlpha(pal.accent, 0.09)],
    [1, 'rgba(0,0,0,0)'],
  ]);
  ctx.fillRect(0, 0, 720, 1280);

  // 2. 顶部标题区
  const headIn = 0.42 + 0.58 * ramp(t, 0, 0.35, ease.outCubic);
  pill(ctx, '结构动画 · 桑基守恒', 56, 68, {
    size: 16,
    weight: 700,
    family: FONT_SANS,
    bg: hexAlpha(pal.accent, 0.16),
    fg: pal.accent,
    stroke: hexAlpha(pal.accent, 0.48),
    padX: 14,
    padY: 7,
    alpha: headIn,
  });
  text(ctx, '总带宽 = 100%', 664, 68, {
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

  // 3. 主桑基舞台卡片（y = 216..910）
  const cardX = 56;
  const cardY = 216;
  const cardW = 608;
  const cardH = 694;
  fillRoundRect(ctx, cardX, cardY, cardW, cardH, 24, pal.cardBg);
  strokeRoundRect(ctx, cardX, cardY, cardW, cardH, 24, pal.cardStroke, 1.5);

  // 阶段动画进度
  const col1In = 0.45 + 0.55 * ramp(t, 0, 0.55, ease.outCubic);
  const flow12P = tween(t, 1.2, 2.25, ease.inOutCubic);
  const col2In = ramp(t, 2.0, 0.45, ease.outCubic);
  const flow23P = tween(t, 2.45, 3.45, ease.inOutCubic);
  const col3In = ramp(t, 3.2, 0.45, ease.outCubic);

  // 单支流高亮隔离：3.55..5.35 压暗非焦点流带，5.35..6.0 柔和回亮
  const isoEnter = tween(t, 3.55, 4.05, ease.outCubic);
  const isoRelease = tween(t, 5.35, 6.0, ease.inOutCubic);
  const nonFocusRibbonAlpha = lerp(lerp(0.46, 0.11, isoEnter), 0.34, isoRelease);
  const focusRibbonAlpha = lerp(lerp(0.5, 0.78, isoEnter), 0.68, isoRelease);

  // 卡片上方提示
  let topHint = '第 1 列：立住左源 100% 总带宽';
  if (t >= 1.2 && t < 2.45) topHint = '第 1 → 2 列：流带厚度严格守恒，汇入中转层';
  else if (t >= 2.45 && t < 3.55) topHint = '第 2 → 3 列：展开最终去向，三列总高始终 100%';
  else if (t >= 3.55 && t < 5.35) topHint = `支流隔离：聚焦「${m.focusLabel}」追踪源头`;
  else if (t >= 5.35) topHint = '全貌回亮 · 每一级入流严格等于出流';
  text(ctx, topHint, cardX + 24, cardY + 32, {
    size: 18,
    weight: 700,
    color: t >= 3.55 ? pal.accent : pal.muted,
    baseline: 'middle',
    maxWidth: cardW - 48,
  });

  // 三列柱条布局：左文字 x=68..182, Col1 x=190, Col2 x=350, Col3 x=510, 右文字 x=540..652
  const barW = 20;
  const x1 = 190;
  const x2 = 350;
  const x3 = 510;
  const unitTotalH = 440; // 1% = 4.4px，三列总实高完全相同 = 440px！
  const yStart = cardY + 124;

  const nodes1 = layoutColumn(m.col1, yStart, unitTotalH, 16);
  const nodes2 = layoutColumn(m.col2, yStart + 8, unitTotalH, 16);
  const nodes3 = layoutColumn(m.col3, yStart, unitTotalH, 16);

  // 三列顶部阶段标题
  const colHeaders = [
    { x: x1 + barW / 2, title: m.stageTitles[0], alpha: col1In },
    { x: x2 + barW / 2, title: m.stageTitles[1], alpha: Math.max(0.25, col2In) },
    { x: x3 + barW / 2, title: m.stageTitles[2], alpha: Math.max(0.25, col3In) },
  ];
  colHeaders.forEach((h) => {
    text(ctx, h.title, h.x, cardY + 84, {
      size: 16,
      weight: 800,
      color: pal.ink,
      align: 'center',
      baseline: 'middle',
      maxWidth: 116,
      alpha: h.alpha,
    });
    text(ctx, '100%', h.x, cardY + 104, {
      size: 13,
      weight: 700,
      family: FONT_MONO,
      color: pal.muted,
      align: 'center',
      baseline: 'middle',
      alpha: h.alpha,
    });
  });

  // 绘制阶段 1 -> 2 流带
  const flowPhase = (t * 0.55) % 1;
  m.links12.forEach((lk, idx) => {
    const src = nodes1[lk.from];
    const dst = nodes2[lk.to];
    const h = (lk.val / 100) * unitTotalH;
    const y0Top = src.outCursor;
    const y0Bot = y0Top + h;
    src.outCursor = y0Bot;
    const y1Top = dst.inCursor;
    const y1Bot = y1Top + h;
    dst.inCursor = y1Bot;

    drawRibbon(
      ctx,
      x1 + barW,
      y0Top,
      y0Bot,
      x2,
      y1Top,
      y1Bot,
      src.color,
      dst.color,
      flow12P,
      lk.focus ? focusRibbonAlpha : nonFocusRibbonAlpha,
      lk.focus && isoEnter > 0.35 ? (flowPhase + idx * 0.22) % 1 : -1,
    );
  });

  // 绘制阶段 2 -> 3 流带
  m.links23.forEach((lk, idx) => {
    const src = nodes2[lk.from];
    const dst = nodes3[lk.to];
    const h = (lk.val / 100) * unitTotalH;
    const y0Top = src.outCursor;
    const y0Bot = y0Top + h;
    src.outCursor = y0Bot;
    const y1Top = dst.inCursor;
    const y1Bot = y1Top + h;
    dst.inCursor = y1Bot;

    drawRibbon(
      ctx,
      x2 + barW,
      y0Top,
      y0Bot,
      x3,
      y1Top,
      y1Bot,
      src.color,
      dst.color,
      flow23P,
      lk.focus ? focusRibbonAlpha : nonFocusRibbonAlpha,
      lk.focus && isoEnter > 0.35 ? (flowPhase + 0.5 + idx * 0.25) % 1 : -1,
    );
  });

  // 绘制三列柱条与清晰无遮挡标签
  // Col 1（标签居左）
  nodes1.forEach((n) => {
    ctx.save();
    ctx.globalAlpha *= col1In;
    fillRoundRect(ctx, x1, n.y, barW, n.h, 6, n.color);
    const cy = n.y + n.h / 2;
    text(ctx, n.label, x1 - 12, cy - 10, {
      size: 17,
      weight: 800,
      color: pal.ink,
      align: 'right',
      baseline: 'middle',
      maxWidth: 112,
    });
    text(ctx, `${n.val}%`, x1 - 12, cy + 13, {
      size: 16,
      weight: 800,
      family: FONT_MONO,
      color: n.color,
      align: 'right',
      baseline: 'middle',
      maxWidth: 80,
    });
    ctx.restore();
  });

  // Col 2（暗色不透明胶囊居中压在柱条中点，100% 清晰无流带干扰！）
  if (col2In > 0.01) {
    nodes2.forEach((n) => {
      ctx.save();
      ctx.globalAlpha *= col2In;
      fillRoundRect(ctx, x2, n.y, barW, n.h, 6, n.color);
      const cy = n.y + n.h / 2;
      const bw = 112;
      const bh = 48;
      fillRoundRect(ctx, x2 + barW / 2 - bw / 2, cy - bh / 2, bw, bh, 12, 'rgba(10, 15, 24, 0.92)');
      strokeRoundRect(ctx, x2 + barW / 2 - bw / 2, cy - bh / 2, bw, bh, 12, hexAlpha(n.color, 0.72), 1.5);
      text(ctx, n.label, x2 + barW / 2, cy - 9, {
        size: 15,
        weight: 800,
        color: pal.ink,
        align: 'center',
        baseline: 'middle',
        maxWidth: bw - 14,
      });
      text(ctx, `${n.val}%`, x2 + barW / 2, cy + 12, {
        size: 15,
        weight: 800,
        family: FONT_MONO,
        color: n.color,
        align: 'center',
        baseline: 'middle',
        maxWidth: bw - 14,
      });
      ctx.restore();
    });
  }

  // Col 3（标签居右）
  if (col3In > 0.01) {
    nodes3.forEach((n) => {
      ctx.save();
      ctx.globalAlpha *= col3In;
      fillRoundRect(ctx, x3, n.y, barW, n.h, 6, n.color);
      const cy = n.y + n.h / 2;
      text(ctx, n.label, x3 + barW + 12, cy - 10, {
        size: 17,
        weight: 800,
        color: pal.ink,
        align: 'left',
        baseline: 'middle',
        maxWidth: 112,
      });
      text(ctx, `${n.val}%`, x3 + barW + 12, cy + 13, {
        size: 16,
        weight: 800,
        family: FONT_MONO,
        color: n.color,
        align: 'left',
        baseline: 'middle',
        maxWidth: 80,
      });
      ctx.restore();
    });
  }

  // 主卡片底部三列守恒核对带（y = cardY + cardH - 42）
  const checkIn = ramp(t, 3.2, 0.45, ease.outCubic);
  if (checkIn > 0.01) {
    const cy = cardY + cardH - 40;
    pill(ctx, '总带宽严格守恒：100%  →  100%  →  100%', cardX + cardW / 2, cy, {
      size: 15,
      weight: 700,
      family: FONT_MONO,
      bg: 'rgba(255,255,255,0.06)',
      fg: pal.ink,
      stroke: 'rgba(255,255,255,0.18)',
      align: 'center',
      padX: 16,
      padY: 7,
      alpha: checkIn,
    });
  }

  // 4. 底部核心发现与机制总结卡（y = 932..1224）
  const footY = 932;
  const footH = 290;
  fillRoundRect(ctx, cardX, footY, cardW, footH, 24, pal.cardBg);
  strokeRoundRect(ctx, cardX, footY, cardW, footH, 24, pal.cardStroke, 1.5);

  const pulse = 0.5 + 0.5 * Math.sin(t * 3.8);
  const sumIn = ramp(t, 4.1, 0.55, ease.outCubic);

  // 焦点支流标签条
  pill(ctx, `重点支流 · ${m.focusLabel}`, cardX + 24, footY + 42, {
    size: 16,
    weight: 700,
    family: FONT_SANS,
    bg: hexAlpha(pal.accent, 0.16),
    fg: pal.accent,
    stroke: hexAlpha(pal.accent, 0.52),
    padX: 14,
    padY: 7,
    alpha: 0.3 + 0.7 * sumIn,
  });

  // 核心结论卡
  const boxY = footY + 86;
  ctx.save();
  ctx.globalAlpha *= 0.24 + 0.76 * sumIn;
  fillRoundRect(ctx, cardX + 24, boxY, cardW - 48, 178, 18, hexAlpha(pal.accent, 0.1));
  strokeRoundRect(ctx, cardX + 24, boxY, cardW - 48, 178, 18, hexAlpha(pal.accent, 0.46), 1.5);

  fillCircle(ctx, cardX + 48, boxY + 46, 5.5 + pulse * 1.5, pal.accent);
  text(ctx, m.summaryTitle, cardX + 68, boxY + 47, {
    size: 21,
    weight: 800,
    color: pal.ink,
    baseline: 'middle',
    maxWidth: cardW - 108,
  });

  text(ctx, m.summarySub, cardX + 44, boxY + 96, {
    size: 16,
    weight: 600,
    color: pal.muted,
    baseline: 'middle',
    maxWidth: cardW - 88,
  });

  line(ctx, cardX + 44, boxY + 128, cardX + cardW - 44, boxY + 128, 'rgba(255,255,255,0.1)', 1);
  text(ctx, '剪法要点：单列总高锁死 100%，用流带粗细与单支高亮一眼对账', cardX + 44, boxY + 154, {
    size: 15,
    weight: 700,
    color: pal.accent,
    baseline: 'middle',
    maxWidth: cardW - 88,
  });
  ctx.restore();

  drawVignette(ctx, 720, 1280, 0.22, '#000000');
  line(ctx, 56, 1254, 56 + 608 * clamp(t / DURATION), 1254, hexAlpha(pal.accent, 0.55), 3);

  ctx.restore();
}
