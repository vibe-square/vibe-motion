import {
  clamp,
  ease,
  lerp,
  ramp,
  pickText,
  seededRandom,
  hashString,
  TAU,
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
  text,
  measure,
  hexAlpha,
  wrapLines,
  roundRectPath,
} from '../../shared/draw.mjs';

/**
 * 数据连续变形（chart-collapse-reveal）
 * 9:16 · 720×1280 · 30fps · 7.6s · 无音轨
 *
 * 同一批点从散点图连续变形成条形图，中间不做淡化翻页：
 *   0.30–1.60s  三组彩色散点依次出现，灰色连线拉出同组关系（第一张图：散点）
 *   1.60–2.55s  停留阅读
 *   2.55–3.10s  连线先向各自中点回缩退去
 *   3.10–4.10s  所有点向各自组的中心收拢，汇成三颗同色种子点
 *   4.10–4.75s  留白：只保留三颗同色点与呼吸光环
 *   4.75–6.00s  种子点原地向下长出柱子，坐标轴展开，数值与组名落位（第二张图：条形）
 *   6.00–7.60s  结论落定，停稳阅读
 *
 * 三个颜色从头到尾含义不变：蓝 / 橙 / 青绿 = 三组样本。
 * 所有数字、组名、文案均来自 params，未使用任何外部素材或随机源。
 */
export const DURATION = 7.6;

const DEFAULT_PARAMS = {
  主题: '24 道错题，其实只分三类',
  三组名称: '概念不清｜步骤跳步｜审题偏差',
  三组数量: '12｜8｜4',
  第一张图: '散点图：每个点是一道错题，灰线连着同一类',
  第二张图: '条形图：同一批点原地长成柱子，高度就是数量',
  结论: '一半的错，都卡在“概念不清”',
};

const COLORS = ['#3A63F2', '#EE7A34', '#0E9E8A'];
const INK = '#16181E';
const MUTED = '#7A7462';
const PAPER = '#F3EFE4';
const PANEL = '#FCFAF4';
const ACCENT = '#FFD166';

const T_POINTS = 0.32;
const T_LINKS = 0.9;
const T_RETRACT = 2.55;
const T_COLLAPSE = 3.1;
const T_GROW = 4.75;
const T_CONCLUSION = 6.0;

const COLS = [170, 360, 550];
const BASELINE_Y = 880;
const MAX_BAR_H = 360;
const BAR_W = 104;

function splitList(raw, fallback) {
  const parts = String(raw ?? '')
    .split(/\s*[｜|]\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
  const out = parts.slice(0, 3);
  while (out.length < 3) out.push(fallback[out.length]);
  return out;
}

function parseCounts(raw) {
  const nums = String(raw ?? '')
    .split(/\s*[｜|]\s*/)
    .map((s) => Number((s.match(/\d+/) || [''])[0]))
    .filter((n) => Number.isFinite(n) && n > 0)
    .slice(0, 3);
  const fallback = [12, 8, 4];
  while (nums.length < 3) nums.push(fallback[nums.length]);
  return nums.map((n) => clamp(Math.round(n), 2, 20));
}

function buildModel(params) {
  const theme = pickText(params, '主题', DEFAULT_PARAMS.主题);
  const names = splitList(pickText(params, '三组名称', DEFAULT_PARAMS.三组名称), ['第一组', '第二组', '第三组']);
  const counts = parseCounts(pickText(params, '三组数量', DEFAULT_PARAMS.三组数量));
  const captionA = pickText(params, '第一张图', DEFAULT_PARAMS.第一张图);
  const captionB = pickText(params, '第二张图', DEFAULT_PARAMS.第二张图);
  const conclusion = pickText(params, '结论', DEFAULT_PARAMS.结论);
  const total = counts.reduce((a, b) => a + b, 0);
  const maxCount = Math.max(...counts);

  const rng = seededRandom(hashString(`${theme}|${names.join('|')}|${counts.join('|')}`) ^ 0x9e3779b9);
  const groups = COLS.map((cx, g) => {
    const count = counts[g];
    const cy = BASELINE_Y - (count / maxCount) * MAX_BAR_H;
    const spread = 40 + Math.min(count, 20) * 2.2;
    const pts = [];
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * TAU + (rng() - 0.5) * 0.7 + g * 0.85;
      const r = spread * (0.22 + 0.78 * Math.sqrt(rng()));
      const jx = (rng() - 0.5) * 8;
      const jy = (rng() - 0.5) * 8;
      let x = cx + Math.cos(angle) * r + jx;
      let y = cy + Math.sin(angle) * r * 0.9 + jy;
      x = clamp(x, 86, 634);
      y = clamp(y, 320, 858);
      pts.push({ x, y, baseX: x, baseY: y, i });
    }
    return { name: names[g], count, color: COLORS[g], cx, cy, pts };
  });

  // 同组连线（环形相邻 + 隔点弦）+ 两条跨组桥接，构成“同组关系网”
  const links = [];
  let order = 0;
  groups.forEach((grp, g) => {
    const n = grp.pts.length;
    for (let i = 0; i < n; i++) {
      links.push({ a: grp.pts[i], b: grp.pts[(i + 1) % n], group: g, order: order++ });
      if (i % 2 === 0 && n > 3) {
        links.push({ a: grp.pts[i], b: grp.pts[(i + 2) % n], group: g, order: order++ });
      }
    }
  });
  for (let g = 0; g < 2; g++) {
    let best = null;
    for (const pa of groups[g].pts) {
      for (const pb of groups[g + 1].pts) {
        const d = (pa.x - pb.x) ** 2 + (pa.y - pb.y) ** 2;
        if (!best || d < best.d) best = { a: pa, b: pb, d };
      }
    }
    if (best) links.push({ a: best.a, b: best.b, group: -1, order: order++ });
  }
  // 每条连线出场次序重新归一，用于错峰动画
  links.forEach((lk, idx) => {
    lk.seq = idx / Math.max(1, links.length - 1);
  });

  return { theme, names, counts, total, maxCount, captionA, captionB, conclusion, groups, links };
}

function drawHeader(ctx, m, t) {
  const a = ramp(t, 0, 0.35, ease.outCubic);
  ctx.save();
  ctx.globalAlpha = a;
  // 顶部细线 + 小标
  fillCircle(ctx, 60, 78, 6, '#EE7A34');
  text(ctx, '数据连续变形 · AI 教学图解', 76, 85, {
    size: 19,
    weight: 700,
    family: FONT_MONO,
    color: MUTED,
  });
  const lines = wrapLines(ctx, m.theme, 608, 44, 800, FONT_SANS).slice(0, 2);
  lines.forEach((ln, i) => {
    text(ctx, ln, 56 + (1 - a) * -10, 150 + i * 54, {
      size: 44,
      weight: 800,
      color: INK,
      maxWidth: 608,
    });
  });
  ctx.restore();
}

function drawLegend(ctx, m, t) {
  const a = ramp(t, 0.12, 0.35, ease.outCubic);
  ctx.save();
  ctx.globalAlpha = a;
  const y = 268;
  let size = 22;
  const gap = 30;
  const widths = m.names.map((n) => 18 + 8 + measure(ctx, n, size, 700, FONT_SANS));
  let total = widths.reduce((s, w) => s + w, 0) + gap * 2;
  if (total > 560) {
    size = Math.max(16, (size * 560) / total);
    const w2 = m.names.map((n) => 18 + 8 + measure(ctx, n, size, 700, FONT_SANS));
    total = w2.reduce((s, w) => s + w, 0) + gap * 2;
  }
  let x = 72;
  m.names.forEach((n, i) => {
    const w = 18 + 8 + measure(ctx, n, size, 700, FONT_SANS);
    fillCircle(ctx, x + 9, y, 9, m.groups[i].color);
    text(ctx, n, x + 26, y + 1, {
      size,
      weight: 700,
      color: INK,
      baseline: 'middle',
      maxWidth: 170,
    });
    x += w + gap;
  });
  // 右侧总数
  const totalLabel = t >= T_GROW + 0.55 ? `合计 ${m.total}` : '每个点 = 1 份';
  text(ctx, totalLabel, 648, y + 1, {
    size: 18,
    weight: 700,
    family: FONT_MONO,
    color: MUTED,
    align: 'right',
    baseline: 'middle',
    maxWidth: 150,
  });
  ctx.restore();
}

function drawLinks(ctx, m, t) {
  if (t < T_LINKS || t > T_RETRACT + 0.75) return;
  ctx.save();
  ctx.strokeStyle = 'rgba(110, 104, 90, 0.46)';
  ctx.lineWidth = 1.8;
  ctx.lineCap = 'round';
  for (const lk of m.links) {
    const ax = lk.a.x;
    const ay = lk.a.y;
    const bx = lk.b.x;
    const by = lk.b.y;
    const midX = (ax + bx) / 2;
    const midY = (ay + by) / 2;
    let x1 = ax;
    let y1 = ay;
    let x2 = bx;
    let y2 = by;
    let alpha = 1;
    if (t < T_RETRACT) {
      const p = ramp(t, T_LINKS + lk.seq * 0.45, 0.42, ease.outCubic);
      if (p <= 0) continue;
      x2 = lerp(ax, bx, p);
      y2 = lerp(ay, by, p);
      alpha = 0.25 + 0.75 * p;
    } else {
      const r = ramp(t, T_RETRACT + lk.seq * 0.1, 0.5, ease.inOutCubic);
      x1 = lerp(ax, midX, r);
      y1 = lerp(ay, midY, r);
      x2 = lerp(bx, midX, r);
      y2 = lerp(by, midY, r);
      alpha = 1 - r * 0.55;
      if (Math.hypot(x2 - x1, y2 - y1) < 0.6) continue;
    }
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }
  ctx.restore();
}

function drawPoints(ctx, m, t) {
  if (t >= T_COLLAPSE + 1.15) return;
  const collapse = ramp(t, T_COLLAPSE, 0.85, ease.inOutCubic);
  ctx.save();
  m.groups.forEach((grp, g) => {
    grp.pts.forEach((p, i) => {
      const appear = ramp(t, T_POINTS + g * 0.1 + i * 0.03, 0.32, ease.outBack);
      if (appear <= 0) return;
      // 散点阶段的轻微漂浮
      const floatX = Math.sin(t * 1.3 + i * 1.7 + g) * 1.8 * (1 - collapse);
      const floatY = Math.cos(t * 1.1 + i * 2.3 + g * 0.6) * 1.8 * (1 - collapse);
      const delay = g * 0.05 + (i / Math.max(1, grp.count)) * 0.14;
      const e = clamp((t - T_COLLAPSE - delay) / 0.72);
      const ec = ease.inOutCubic(e);
      const x0 = p.baseX + floatX;
      const y0 = p.baseY + floatY;
      const dx = grp.cx - x0;
      const dy = grp.cy - y0;
      // 向中心收拢时带一点旋转弧线
      const len = Math.hypot(dx, dy) || 1;
      const swirl = Math.sin(ec * Math.PI) * 16 * (g % 2 === 0 ? 1 : -1);
      const nx = -dy / len;
      const ny = dx / len;
      const x = lerp(x0, grp.cx, ec) + nx * swirl;
      const y = lerp(y0, grp.cy, ec) + ny * swirl;
      const r = 8.6 * appear * (1 - ec);
      if (r <= 0.3) return;
      ctx.globalAlpha = 1 - ec * 0.2;
      fillCircle(ctx, x, y, r, grp.color);
      // 高光小点
      fillCircle(ctx, x - r * 0.28, y - r * 0.3, r * 0.28, 'rgba(255,255,255,0.55)');
    });
  });
  ctx.restore();
}

function drawSeedsAndBars(ctx, m, t) {
  ctx.save();
  const axisP = ramp(t, T_GROW - 0.08, 0.42, ease.outCubic);
  if (axisP > 0) {
    // 基线
    const half = 286 * axisP;
    line(ctx, 360 - half, BASELINE_Y, 360 + half, BASELINE_Y, hexAlpha(INK, 0.62), 3);
    // 两条淡淡的参考线
    for (let k = 1; k <= 2; k++) {
      const gy = BASELINE_Y - (MAX_BAR_H * k) / 2;
      ctx.save();
      ctx.globalAlpha = 0.55 * axisP;
      ctx.setLineDash([4, 8]);
      ctx.strokeStyle = hexAlpha(INK, 0.18);
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(360 - half * 0.92, gy);
      ctx.lineTo(360 + half * 0.92, gy);
      ctx.stroke();
      ctx.restore();
    }
  }

  m.groups.forEach((grp, g) => {
    // 种子点出现（坍缩后）
    const seed = ramp(t, T_COLLAPSE + 0.42 + g * 0.06, 0.5, ease.outBack);
    if (seed <= 0.01) return;
    const grow = ramp(t, T_GROW + g * 0.11, 0.9, ease.outCubic);
    const bottom = lerp(grp.cy, BASELINE_Y, grow);
    const barH = bottom - grp.cy;
    const pulse = 0.5 + 0.5 * Math.sin(t * 3.2 + g * 1.3);

    // 呼吸光环（持续到片尾，保持画面有生命感）
    const ringR = 24 + 10 + pulse * 7;
    strokeCircle(ctx, grp.cx, grp.cy, ringR, hexAlpha(grp.color, 0.2 + 0.16 * (1 - pulse)), 2.5);

    if (barH > 1.5) {
      const r = Math.min(20, barH / 2);
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(grp.cx - BAR_W / 2, bottom);
      ctx.lineTo(grp.cx - BAR_W / 2, grp.cy + r);
      ctx.arcTo(grp.cx - BAR_W / 2, grp.cy, grp.cx - BAR_W / 2 + r, grp.cy, r);
      ctx.lineTo(grp.cx + BAR_W / 2 - r, grp.cy);
      ctx.arcTo(grp.cx + BAR_W / 2, grp.cy, grp.cx + BAR_W / 2, grp.cy + r, r);
      ctx.lineTo(grp.cx + BAR_W / 2, bottom);
      ctx.closePath();
      ctx.fillStyle = linearGradient(ctx, 0, grp.cy, 0, bottom, [
        [0, grp.color],
        [1, hexAlpha(grp.color, 0.8)],
      ]);
      ctx.fill();
      // 柱体上一道缓慢下移的柔光，增加呼吸感
      const shineY = grp.cy + ((t * 0.34 + g * 0.21) % 1) * Math.max(1, barH);
      ctx.save();
      ctx.clip();
      const gsh = ctx.createLinearGradient(0, shineY - 26, 0, shineY + 26);
      gsh.addColorStop(0, 'rgba(255,255,255,0)');
      gsh.addColorStop(0.5, 'rgba(255,255,255,0.22)');
      gsh.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = gsh;
      ctx.fillRect(grp.cx - BAR_W / 2, shineY - 26, BAR_W, 52);
      ctx.restore();
      ctx.restore();
    }

    // 种子圆点（柱顶“图钉”）
    const dotR = 24 * seed;
    fillCircle(ctx, grp.cx, grp.cy, dotR, grp.color);
    fillCircle(ctx, grp.cx, grp.cy, dotR, grp.color);
    strokeCircle(ctx, grp.cx, grp.cy, dotR, hexAlpha('#FFFFFF', 0.92), 4.5);
    fillCircle(ctx, grp.cx - dotR * 0.3, grp.cy - dotR * 0.32, dotR * 0.24, 'rgba(255,255,255,0.6)');

    // 数值标签
    const vp = ramp(t, T_GROW + 0.62 + g * 0.08, 0.36, ease.outBack);
    if (vp > 0) {
      ctx.save();
      ctx.globalAlpha = clamp(vp, 0, 1);
      text(ctx, String(grp.count), grp.cx, grp.cy - 56 - (1 - vp) * 10, {
        size: 46,
        weight: 800,
        family: FONT_MONO,
        color: grp.color,
        align: 'center',
      });
      ctx.restore();
    }
    // 组名与占比
    const lp = ramp(t, T_GROW + 0.28 + g * 0.1, 0.32, ease.outCubic);
    if (lp > 0) {
      ctx.save();
      ctx.globalAlpha = lp;
      text(ctx, grp.name, grp.cx, BASELINE_Y + 46, {
        size: 25,
        weight: 800,
        color: INK,
        align: 'center',
        maxWidth: 190,
      });
      const pct = Math.round((grp.count / m.total) * 100);
      text(ctx, `${pct}%`, grp.cx, BASELINE_Y + 78, {
        size: 22,
        weight: 700,
        family: FONT_MONO,
        color: MUTED,
        align: 'center',
      });
      ctx.restore();
    }
  });
  ctx.restore();
}

function drawCaptionCard(ctx, m, t) {
  const cardA = ramp(t, 0.05, 0.4, ease.outCubic);
  if (cardA <= 0) return;
  const x = 44;
  const y = 1004 + (1 - cardA) * 24;
  const w = 632;
  const h = 224;
  ctx.save();
  ctx.globalAlpha = cardA;
  fillRoundRect(ctx, x, y, w, h, 28, INK);
  // 顶部细彩条：三色各占一段，呼应三组
  const segW = (w - 48) / 3;
  m.groups.forEach((grp, i) => {
    fillRoundRect(ctx, x + 24 + i * segW + (i ? 4 : 0), y + 16, segW - 4, 5, 3, hexAlpha(grp.color, 0.95));
  });

  let step = 'STEP 1 · 散点图';
  let caption = m.captionA;
  let stageStart = 0;
  if (t >= T_RETRACT && t < T_GROW) {
    step = 'STEP 2 · 坍缩成三点';
    caption = '连线先退去，再向各组中心收成同色三点';
    stageStart = T_RETRACT;
  } else if (t >= T_GROW) {
    step = 'STEP 3 · 条形图';
    caption = m.captionB;
    stageStart = T_GROW;
  }
  const ca = ramp(t, stageStart, 0.24, ease.outCubic);
  ctx.save();
  ctx.globalAlpha = cardA * ca;
  // 步骤小标签
  const stepW = measure(ctx, step, 19, 800, FONT_MONO) + 28;
  fillRoundRect(ctx, x + 24, y + 36, stepW, 36, 18, 'rgba(255,255,255,0.12)');
  text(ctx, step, x + 38, y + 55, {
    size: 19,
    weight: 800,
    family: FONT_MONO,
    color: ACCENT,
    baseline: 'middle',
  });
  const lines = wrapLines(ctx, caption, w - 48, 27, 700, FONT_SANS).slice(0, 2);
  lines.forEach((ln, i) => {
    text(ctx, ln, x + 26, y + 108 + i * 38, {
      size: 27,
      weight: 700,
      color: '#F3EFE4',
      maxWidth: w - 48,
    });
  });
  ctx.restore();

  // 结论
  const conA = ramp(t, T_CONCLUSION, 0.4, ease.outCubic);
  if (conA > 0) {
    ctx.save();
    ctx.globalAlpha = cardA * conA;
    fillRoundRect(ctx, x + 24, y + 168, 6, 30, 3, ACCENT);
    text(ctx, m.conclusion, x + 42, y + 192, {
      size: 29,
      weight: 800,
      color: ACCENT,
      maxWidth: w - 70,
    });
    ctx.restore();
  }
  ctx.restore();
}

export function draw(ctx, t, width, height, params) {
  const w = width;
  const h = height;
  const time = Math.max(0, Number.isFinite(t) ? t : 0);
  const model = buildModel(params || {});

  ctx.save();
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, w, h);

  // 纸面淡点阵 + 顶部暖光
  ctx.save();
  ctx.fillStyle = 'rgba(22, 24, 30, 0.05)';
  for (let yy = 30; yy < h; yy += 44) {
    for (let xx = 22; xx < w; xx += 44) {
      ctx.beginPath();
      ctx.arc(xx, yy, 1.3, 0, TAU);
      ctx.fill();
    }
  }
  const glow = ctx.createRadialGradient(560, 120, 20, 560, 120, 420);
  glow.addColorStop(0, 'rgba(238, 122, 52, 0.14)');
  glow.addColorStop(1, 'rgba(238, 122, 52, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, 560);
  ctx.restore();

  // 画布按 720×1280 基准等比缩放
  ctx.save();
  ctx.scale(w / 720, h / 1280);

  drawHeader(ctx, model, time);

  // 图表主面板
  const panelA = ramp(time, 0.05, 0.4, ease.outCubic);
  ctx.save();
  ctx.globalAlpha = panelA;
  fillRoundRect(ctx, 44, 222, 632, 758, 30, PANEL);
  strokeRoundRect(ctx, 44, 222, 632, 758, 30, hexAlpha(INK, 0.08), 1.5);
  ctx.restore();

  drawLegend(ctx, model, time);

  // 散点阶段：裁剪在面板内
  ctx.save();
  roundRectPath(ctx, 52, 290, 616, 682, 22);
  ctx.clip();
  drawLinks(ctx, model, time);
  drawPoints(ctx, model, time);
  drawSeedsAndBars(ctx, model, time);
  ctx.restore();

  drawCaptionCard(ctx, model, time);

  ctx.restore();
  ctx.restore();
}
