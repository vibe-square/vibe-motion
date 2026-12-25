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
 * 矩阵锁栏逐项对照（9:16 竖屏 · 720×1280 · 30fps · 6.6s）
 *   0.00–1.05s  固定行/列基准轴与 4×4 静默点阵立住
 *   1.05–2.85s  锁亮第 2 列（重点列一），其余列压暗，气泡按分值膨胀 + 弧线回指强关联行
 *   2.85–4.55s  锁框横向平滑移至第 3 列（重点列二），强关联气泡与解读卡同步切换
 *   4.55–6.60s  全表 16 格按分值面积与热力色阶同步显影，留足 1.2s+ 阅读停顿
 */
export const DURATION = 6.6;

const DEFAULT_PARAMS = {
  矩阵标题: 'AI 模型能力 × 任务匹配（示意）',
  行标题: '长文本｜代码｜视觉｜推理',
  列标题: '研报总结｜Bug 定位｜图表核对｜架构推演',
  重点列一: 'Bug 定位',
  重点列二: '图表核对',
  分值矩阵: '92,28,34,64｜22,95,18,74｜16,24,96,30｜58,86,78,94',
};

function splitItems(raw, fallback) {
  const parts = String(raw || '')
    .split(/[｜|、,，]/)
    .map((s) => s.trim())
    .filter(Boolean);
  const out = [];
  for (let i = 0; i < 4; i++) out.push(parts[i] ?? fallback[i]);
  return out;
}

function parseMatrix(raw) {
  const fallback = [
    [92, 28, 34, 64],
    [22, 95, 18, 74],
    [16, 24, 96, 30],
    [58, 86, 78, 94],
  ];
  const rowStrs = String(raw || '').split(/[｜|；;]/).map((s) => s.trim()).filter(Boolean);
  const grid = [];
  for (let r = 0; r < 4; r++) {
    const nums = (rowStrs[r] || '')
      .split(/[,，\s]+/)
      .map((n) => Number(n))
      .filter((n) => Number.isFinite(n));
    const row = [];
    for (let c = 0; c < 4; c++) {
      row.push(clamp(nums[c] ?? fallback[r][c], 5, 99));
    }
    grid.push(row);
  }
  return grid;
}

function findColIndex(cols, name, fallbackIdx) {
  const target = String(name || '').trim();
  const exact = cols.findIndex((c) => c === target);
  if (exact >= 0) return exact;
  const partial = cols.findIndex((c) => c.includes(target) || target.includes(c));
  return partial >= 0 ? partial : fallbackIdx;
}

function topRowsForCol(grid, colIdx) {
  return [0, 1, 2, 3]
    .map((r) => ({ r, val: grid[r][colIdx] }))
    .sort((a, b) => b.val - a.val);
}

function buildModel(params) {
  const title = pickText(params, '矩阵标题', DEFAULT_PARAMS.矩阵标题);
  const rows = splitItems(pickText(params, '行标题', DEFAULT_PARAMS.行标题), ['维度一', '维度二', '维度三', '维度四']);
  const cols = splitItems(pickText(params, '列标题', DEFAULT_PARAMS.列标题), ['任务一', '任务二', '任务三', '任务四']);
  const focus1 = findColIndex(cols, pickText(params, '重点列一', DEFAULT_PARAMS.重点列一), 1);
  let focus2 = findColIndex(cols, pickText(params, '重点列二', DEFAULT_PARAMS.重点列二), 2);
  if (focus2 === focus1) focus2 = (focus1 + 1) % 4;
  const grid = parseMatrix(pickText(params, '分值矩阵', DEFAULT_PARAMS.分值矩阵));

  const warm = hasAny(`${title} ${rows.join(' ')} ${cols.join(' ')}`, ['存储', '缓存', '向量', '索引', '备份', '检索']);
  const palette = warm
    ? {
        bgTop: '#140F0D',
        bgBot: '#090707',
        cardBg: 'rgba(255, 245, 235, 0.045)',
        cardStroke: 'rgba(255, 196, 148, 0.16)',
        ink: '#F8F2EC',
        muted: 'rgba(240, 224, 210, 0.6)',
        primary: '#FF9F4A',
        secondary: '#F5D565',
        mid: '#C77A52',
        railBg: 'rgba(255, 159, 74, 0.12)',
        railStroke: 'rgba(255, 180, 96, 0.72)',
      }
    : {
        bgTop: '#09121E',
        bgBot: '#060A11',
        cardBg: 'rgba(235, 245, 255, 0.042)',
        cardStroke: 'rgba(130, 200, 255, 0.16)',
        ink: '#F2F7FC',
        muted: 'rgba(206, 225, 245, 0.62)',
        primary: '#3DE3C6',
        secondary: '#7CC6FF',
        mid: '#4C82B0',
        railBg: 'rgba(61, 227, 198, 0.11)',
        railStroke: 'rgba(61, 227, 198, 0.72)',
      };

  return { title, rows, cols, focus1, focus2, grid, palette };
}

function drawPhaseStrip(ctx, t, pal) {
  const steps = [
    { num: '01', label: '锚定行列', start: 0, end: 1.05 },
    { num: '02', label: '逐列聚焦', start: 1.05, end: 4.55 },
    { num: '03', label: '全表显影', start: 4.55, end: DURATION },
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
      active ? hexAlpha(pal.primary, 0.16) : done ? 'rgba(255,255,255,0.06)' : 'rgba(255,255,255,0.025)',
    );
    strokeRoundRect(
      ctx,
      sx,
      y,
      itemW,
      h,
      10,
      active ? hexAlpha(pal.primary, 0.72) : done ? 'rgba(255,255,255,0.18)' : 'rgba(255,255,255,0.08)',
      active ? 1.8 : 1,
    );
    text(ctx, step.num, sx + 14, y + h / 2 + 1, {
      size: 16,
      weight: 700,
      family: FONT_MONO,
      color: active ? pal.primary : pal.muted,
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

function drawArcPointer(ctx, x1, y1, x2, y2, progress, color) {
  if (progress <= 0.01) return;
  const steps = 28;
  const maxStep = Math.max(1, Math.floor(steps * clamp(progress)));
  const cpx = x1 + (x2 - x1) * 0.25;
  const cpy = y2 - 22;

  ctx.save();
  ctx.beginPath();
  let lastX = x1;
  let lastY = y1;
  let prevX = x1;
  let prevY = y1;
  for (let i = 0; i <= maxStep; i++) {
    const u = i / steps;
    const inv = 1 - u;
    const px = inv * inv * x1 + 2 * inv * u * cpx + u * u * x2;
    const py = inv * inv * y1 + 2 * inv * u * cpy + u * u * y2;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
    prevX = lastX;
    prevY = lastY;
    lastX = px;
    lastY = py;
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.4;
  ctx.lineCap = 'round';
  ctx.stroke();

  if (progress > 0.78) {
    const ang = Math.atan2(lastY - prevY, lastX - prevX);
    const sz = 9;
    ctx.beginPath();
    ctx.moveTo(lastX, lastY);
    ctx.lineTo(lastX - sz * Math.cos(ang - 0.55), lastY - sz * Math.sin(ang - 0.55));
    ctx.lineTo(lastX - sz * Math.cos(ang + 0.55), lastY - sz * Math.sin(ang + 0.55));
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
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
    [0, hexAlpha(pal.primary, 0.1)],
    [0.6, hexAlpha(pal.secondary, 0.04)],
    [1, 'rgba(0,0,0,0)'],
  ]);
  ctx.fillRect(0, 0, 720, 1280);

  // 2. 顶部标题区（首帧清晰呈现）
  const headIn = 0.42 + 0.58 * ramp(t, 0, 0.35, ease.outCubic);
  pill(ctx, '结构动画 · 矩阵锁栏', 56, 68, {
    size: 16,
    weight: 700,
    family: FONT_SANS,
    bg: hexAlpha(pal.primary, 0.16),
    fg: pal.primary,
    stroke: hexAlpha(pal.primary, 0.48),
    padX: 14,
    padY: 7,
    alpha: headIn,
  });
  text(ctx, '4×4 关联强度', 664, 68, {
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

  // 3. 中部主矩阵卡（y = 216..848）
  const cardX = 56;
  const cardY = 216;
  const cardW = 608;
  const cardH = 632;
  fillRoundRect(ctx, cardX, cardY, cardW, cardH, 24, pal.cardBg);
  strokeRoundRect(ctx, cardX, cardY, cardW, cardH, 24, pal.cardStroke, 1.5);

  const gridLeft = 196;
  const gridTop = 342;
  const cellW = 110;
  const cellH = 114;

  // 阶段权重计算
  const lock1In = tween(t, 1.05, 1.65, ease.inOutCubic);
  const move12 = tween(t, 2.85, 3.45, ease.inOutCubic);
  const fullIn = tween(t, 4.55, 5.25, ease.inOutCubic);

  // 单列高亮框坐标（从 focus1 平滑滑到 focus2，最后全表展开淡出）
  const activeColPos = lerp(m.focus1, m.focus2, move12);
  const railAlpha = lock1In * (1 - fullIn);
  const railX = gridLeft + activeColPos * cellW + 4;
  const railW = cellW - 8;
  const railY = cardY + 62;
  const railH = gridTop + 4 * cellH - railY + 12;

  // 卡片上方提示文案
  let topHint = '先固定行与列基准轴，暂不铺满数字';
  if (t >= 1.05 && t < 2.85) topHint = `锁定「${m.cols[m.focus1]}」列 · 其余列压暗，只读强关联项`;
  else if (t >= 2.85 && t < 4.55) topHint = `横移锁定「${m.cols[m.focus2]}」列 · 同坐标直接对比差异`;
  else if (t >= 4.55) topHint = '撤去遮罩 · 全表 16 格按面积与色阶同步显影';

  text(ctx, topHint, cardX + 24, cardY + 32, {
    size: 18,
    weight: 700,
    color: t >= 1.05 ? pal.primary : pal.muted,
    baseline: 'middle',
    maxWidth: cardW - 48,
  });

  // 竖向锁栏底框
  if (railAlpha > 0.01) {
    ctx.save();
    ctx.globalAlpha *= railAlpha;
    fillRoundRect(ctx, railX, railY, railW, railH, 16, pal.railBg);
    strokeRoundRect(ctx, railX, railY, railW, railH, 16, pal.railStroke, 2);
    ctx.restore();
  }

  // 轴角小标
  text(ctx, '能力 \\ 任务', cardX + 26, gridTop - 30, {
    size: 14,
    weight: 600,
    family: FONT_MONO,
    color: hexAlpha(pal.muted, 0.72),
    baseline: 'middle',
    maxWidth: 112,
  });

  // 细网格分隔线
  for (let r = 0; r <= 4; r++) {
    const gy = gridTop + r * cellH;
    line(ctx, gridLeft, gy, gridLeft + 4 * cellW, gy, 'rgba(255,255,255,0.08)', 1);
  }
  for (let c = 0; c <= 4; c++) {
    const gx = gridLeft + c * cellW;
    line(ctx, gx, gridTop, gx, gridTop + 4 * cellH, 'rgba(255,255,255,0.08)', 1);
  }

  // 决定当前锁定列对应的强行索引（用于亮起左侧行标签与画回指弧线）
  const activeColDiscrete = move12 < 0.5 ? m.focus1 : m.focus2;
  const rankedActive = topRowsForCol(m.grid, activeColDiscrete);
  const topTwoRows = new Set([rankedActive[0].r, rankedActive[1].r]);

  // 顶部列标题（固定不动，随锁定状态调整明暗）
  for (let c = 0; c < 4; c++) {
    const cx = gridLeft + (c + 0.5) * cellW;
    const cy = gridTop - 30;
    const dist = Math.abs(c - activeColPos);
    const colFocus = clamp(1 - dist);
    const colAlpha = fullIn > 0.01
      ? lerp(lerp(0.28, 1, colFocus), 1, fullIn)
      : lerp(0.92, lerp(0.28, 1, colFocus), lock1In);

    const isFocused = colFocus > 0.65 && railAlpha > 0.2;
    if (isFocused) {
      fillRoundRect(ctx, cx - 48, cy - 18, 96, 36, 10, hexAlpha(pal.primary, 0.22));
    }
    text(ctx, m.cols[c], cx, cy + 1, {
      size: 18,
      weight: isFocused || fullIn > 0.5 ? 800 : 600,
      color: isFocused ? pal.primary : pal.ink,
      align: 'center',
      baseline: 'middle',
      maxWidth: cellW - 14,
      alpha: colAlpha,
    });
  }

  // 左侧行标题（固定不动，强关联行亮起胶囊框）
  for (let r = 0; r < 4; r++) {
    const ry = gridTop + (r + 0.5) * cellH;
    const rx = gridLeft - 18;
    const rowStrong = topTwoRows.has(r) && railAlpha > 0.15;
    const rowAlpha = fullIn > 0.01
      ? lerp(rowStrong ? 1 : 0.38, 1, fullIn)
      : lerp(0.92, rowStrong ? 1 : 0.36, lock1In);

    if (rowStrong) {
      fillRoundRect(ctx, cardX + 20, ry - 20, 114, 40, 11, hexAlpha(pal.secondary, 0.16 * railAlpha));
      strokeRoundRect(ctx, cardX + 20, ry - 20, 114, 40, 11, hexAlpha(pal.secondary, 0.65 * railAlpha), 1.5);
    }
    text(ctx, m.rows[r], rx, ry + 1, {
      size: 19,
      weight: rowStrong || fullIn > 0.5 ? 800 : 600,
      color: rowStrong ? pal.secondary : pal.ink,
      align: 'right',
      baseline: 'middle',
      maxWidth: 106,
      alpha: rowAlpha,
    });
  }

  // 绘制 16 格气泡与数值（气泡面积严格反映分值大小）
  const pulse = 0.5 + 0.5 * Math.sin(t * 4.0);
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      const score = m.grid[r][c];
      const norm = clamp((score - 10) / 90);
      const cx = gridLeft + (c + 0.5) * cellW;
      const cy = gridTop + (r + 0.5) * cellH;

      const dist = Math.abs(c - activeColPos);
      const colFocus = clamp(1 - dist);

      // 展示强度：初始 0 -> 锁列时仅当前列展开 -> 全表时全部展开
      const colReveal = clamp(colFocus * lock1In);
      const cellReveal = Math.max(colReveal, fullIn);
      const dimOthers = lerp(1, lerp(0.24, 1, colFocus), lock1In * (1 - fullIn));

      const restR = 5.5;
      const targetR = 12 + Math.sqrt(norm) * 28; // 面积与分值单调正相关（半径 12..40）
      const radius = lerp(restR, targetR, ease.outBack(cellReveal, 1.15));

      const isTopInCol = c === activeColDiscrete && topTwoRows.has(r) && railAlpha > 0.25;
      const isHigh = score >= 75;
      const fillColor = isHigh ? pal.primary : score >= 45 ? pal.secondary : pal.mid;

      // 光晕
      if (cellReveal > 0.2 && isHigh) {
        const haloR = radius + 8 + (isTopInCol ? pulse * 4 : 0);
        fillCircle(ctx, cx, cy, haloR, hexAlpha(fillColor, 0.18 * cellReveal * dimOthers));
      }

      // 主气泡
      fillCircle(
        ctx,
        cx,
        cy,
        radius,
        cellReveal > 0.05
          ? hexAlpha(fillColor, lerp(0.32, isHigh ? 0.92 : 0.56, cellReveal) * dimOthers)
          : 'rgba(255,255,255,0.22)',
      );

      if (isTopInCol || (fullIn > 0.5 && isHigh)) {
        strokeCircle(ctx, cx, cy, radius, hexAlpha('#FFFFFF', 0.72 * cellReveal * dimOthers), 1.8);
      }

      // 数值标签（在锁列或全表显影且分值足够清晰时显示）
      if (cellReveal > 0.45 && (isHigh || colFocus > 0.7 || fullIn > 0.6)) {
        const numAlpha = clamp((cellReveal - 0.45) / 0.45) * dimOthers;
        const darkText = isHigh && cellReveal > 0.6;
        text(ctx, String(Math.round(score)), cx, cy + 1, {
          size: isHigh ? 21 : 16,
          weight: 800,
          family: FONT_MONO,
          color: darkText ? '#071118' : pal.ink,
          align: 'center',
          baseline: 'middle',
          maxWidth: radius * 1.8,
          alpha: numAlpha,
        });
      }
    }
  }

  // 顶部回指弧线：在锁列稳定期，从最强交点回指到对应列标题底部
  const arc1P = tween(t, 1.55, 2.2, ease.outCubic) * (1 - tween(t, 2.65, 2.95, ease.outCubic));
  const arc2P = tween(t, 3.35, 3.95, ease.outCubic) * (1 - tween(t, 4.35, 4.65, ease.outCubic));
  const arcP = Math.max(arc1P, arc2P);
  if (arcP > 0.02) {
    const colIdx = arc1P >= arc2P ? m.focus1 : m.focus2;
    const top1 = topRowsForCol(m.grid, colIdx)[0];
    const fromX = cardX + 136;
    const fromY = gridTop + (top1.r + 0.5) * cellH;
    const toX = gridLeft + (colIdx + 0.5) * cellW - 22;
    const toY = gridTop - 10;
    drawArcPointer(ctx, fromX, fromY, toX, toY, arcP, hexAlpha(pal.secondary, 0.85));
  }

  // 底部图例标尺（位于矩阵卡片底部 y = 816）
  const legY = cardY + cardH - 26;
  text(ctx, '气泡面积与色阶 = 关联分值（示意）', cardX + 24, legY, {
    size: 14,
    weight: 600,
    color: pal.muted,
    baseline: 'middle',
    maxWidth: 320,
  });
  fillCircle(ctx, 470, legY, 5, hexAlpha(pal.mid, 0.7));
  text(ctx, '弱', 482, legY, { size: 14, weight: 600, color: pal.muted, baseline: 'middle', maxWidth: 28 });
  fillCircle(ctx, 526, legY, 8, hexAlpha(pal.secondary, 0.85));
  text(ctx, '中', 541, legY, { size: 14, weight: 600, color: pal.muted, baseline: 'middle', maxWidth: 28 });
  fillCircle(ctx, 588, legY, 11, pal.primary);
  text(ctx, '强(≥75)', 606, legY, { size: 14, weight: 700, color: pal.primary, baseline: 'middle', maxWidth: 60 });

  // 4. 底部动态解读与总结卡（y = 872..1224）
  const infoY = 872;
  const infoH = 348;
  fillRoundRect(ctx, cardX, infoY, cardW, infoH, 24, pal.cardBg);
  strokeRoundRect(ctx, cardX, infoY, cardW, infoH, 24, pal.cardStroke, 1.5);

  const f1Top = topRowsForCol(m.grid, m.focus1);
  const f2Top = topRowsForCol(m.grid, m.focus2);

  // 上半部：两张并列锁定对比卡（左 = 重点列一，右 = 重点列二）
  const subGap = 16;
  const subW = (cardW - 48 - subGap) / 2;
  const subY = infoY + 24;
  const subH = 166;

  const cards = [
    {
      colName: m.cols[m.focus1],
      top: f1Top,
      show: ramp(t, 1.25, 0.45, ease.outCubic),
      active: t >= 1.05 && t < 2.85,
    },
    {
      colName: m.cols[m.focus2],
      top: f2Top,
      show: ramp(t, 3.05, 0.45, ease.outCubic),
      active: t >= 2.85 && t < 4.55,
    },
  ];

  cards.forEach((cInfo, idx) => {
    const sx = cardX + 24 + idx * (subW + subGap);
    const alpha = 0.22 + 0.78 * cInfo.show;
    ctx.save();
    ctx.globalAlpha *= alpha;
    fillRoundRect(
      ctx,
      sx,
      subY,
      subW,
      subH,
      16,
      cInfo.active ? hexAlpha(pal.primary, 0.13) : 'rgba(255,255,255,0.03)',
    );
    strokeRoundRect(
      ctx,
      sx,
      subY,
      subW,
      subH,
      16,
      cInfo.active ? hexAlpha(pal.primary, 0.72) : 'rgba(255,255,255,0.12)',
      cInfo.active ? 1.8 : 1,
    );

    text(ctx, `列 ${idx + 1} · ${cInfo.colName}`, sx + 18, subY + 30, {
      size: 18,
      weight: 800,
      color: cInfo.active ? pal.primary : pal.ink,
      baseline: 'middle',
      maxWidth: subW - 36,
    });

    // Top 2 行横向迷你条
    [0, 1].forEach((rankIdx) => {
      const entry = cInfo.top[rankIdx];
      const by = subY + 72 + rankIdx * 48;
      text(ctx, m.rows[entry.r], sx + 18, by, {
        size: 16,
        weight: 700,
        color: rankIdx === 0 ? pal.ink : pal.muted,
        baseline: 'middle',
        maxWidth: 112,
      });
      text(ctx, String(Math.round(entry.val)), sx + subW - 18, by, {
        size: 18,
        weight: 800,
        family: FONT_MONO,
        color: rankIdx === 0 ? pal.primary : pal.secondary,
        align: 'right',
        baseline: 'middle',
        maxWidth: 50,
      });
      const bw = subW - 36;
      const barY = by + 16;
      fillRoundRect(ctx, sx + 18, barY, bw, 7, 4, 'rgba(255,255,255,0.08)');
      fillRoundRect(
        ctx,
        sx + 18,
        barY,
        bw * clamp(entry.val / 100) * cInfo.show,
        7,
        4,
        rankIdx === 0 ? pal.primary : pal.secondary,
      );
    });
    ctx.restore();
  });

  // 下半部：全表显影后的结论条
  const sumIn = ramp(t, 4.75, 0.55, ease.outCubic);
  const sumY = infoY + 212;
  ctx.save();
  ctx.globalAlpha *= 0.2 + 0.8 * sumIn;
  fillRoundRect(
    ctx,
    cardX + 24,
    sumY,
    cardW - 48,
    112,
    18,
    sumIn > 0.2 ? hexAlpha(pal.primary, 0.11) : 'rgba(255,255,255,0.025)',
  );
  strokeRoundRect(
    ctx,
    cardX + 24,
    sumY,
    cardW - 48,
    112,
    18,
    sumIn > 0.2 ? hexAlpha(pal.primary, 0.5) : 'rgba(255,255,255,0.08)',
    1.5,
  );

  fillCircle(ctx, cardX + 48, sumY + 38, 6 + pulse * 1.6, pal.primary);
  text(ctx, '先锁单列看清主因，再展全表立住全局', cardX + 68, sumY + 39, {
    size: 22,
    weight: 800,
    color: pal.ink,
    baseline: 'middle',
    maxWidth: cardW - 108,
  });
  text(
    ctx,
    `例：「${m.cols[m.focus1]}」首选 ${m.rows[f1Top[0].r]}(${Math.round(f1Top[0].val)})，「${m.cols[m.focus2]}」首选 ${m.rows[f2Top[0].r]}(${Math.round(f2Top[0].val)})`,
    cardX + 44,
    sumY + 80,
    {
      size: 16,
      weight: 600,
      color: pal.muted,
      baseline: 'middle',
      maxWidth: cardW - 88,
    },
  );
  ctx.restore();

  drawVignette(ctx, 720, 1280, 0.22, '#000000');
  line(ctx, 56, 1254, 56 + 608 * clamp(t / DURATION), 1254, hexAlpha(pal.primary, 0.55), 3);

  ctx.restore();
}
