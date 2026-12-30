import {
  clamp,
  ease,
  lerp,
  ramp,
  pickText,
  seededRandom,
  hashString,
  TAU,
  bell,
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
  measure,
  hexAlpha,
  wrapLines,
  roundRectPath,
} from '../../shared/draw.mjs';

/**
 * 计数标签放大转场（counter-mask-reveal）
 * 9:16 · 720×1280 · 30fps · 7.4s · 无音轨
 *
 * 0.00–0.55s  深色底，一句话前半句入场
 * 0.55–1.75s  句中的琥珀色数字标签弹出，数字在 0.95 秒内滚动到目标值并定格
 * 1.75–2.05s  定格小弹跳 + 光环扩散
 * 2.05–2.77s  同一枚数字标签本体放大铺满画幅，成为圆角遮罩，露出里面的结果页
 * 2.50–4.10s  结果标题、与数字一一对应的 N 张编号卡片逐张落位，底部核对条弹出
 * 4.10–7.40s  停稳阅读（卡片轻微浮动与柔光流动，保持画面呼吸感）
 */
export const DURATION = 7.4;

const DEFAULT_PARAMS = {
  场景标签: '计数遮罩转场 · 教学示例',
  前句: '45 分钟的一节课',
  计数前词: '拆成',
  计数: '9',
  计数后词: '个 5 分钟小节',
  结果标题: '刚才的数字，在这里逐个对上',
  小节条目: '热身回顾｜概念讲解｜例题示范｜同桌互讲｜随堂练习｜错题订正｜小组展示｜当堂检测｜总结回顾',
  核对句: '计数 9 = 小节 9 · 一一对应',
};

const BG_A_TOP = '#181336';
const BG_A_BOT = '#0C0A1E';
const PAPER = '#F4EFE3';
const INK = '#1A1522';
const MUTED = '#6F6759';
const ACCENT = '#FFB020';
const ACCENT_DEEP = '#C96A00';

const T_EXPAND = 2.05;
const EXPAND_DUR = 0.72;
const T_HEAD = 2.15;
const T_CARDS = 2.28;
const T_FOOT = 3.6;

function splitItems(raw, count, fallbackPrefix) {
  const parts = String(raw ?? '')
    .split(/\s*[｜|]\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
  const out = [];
  for (let i = 0; i < count; i++) {
    out.push(parts[i] || `${fallbackPrefix} ${String(i + 1).padStart(2, '0')}`);
  }
  return out;
}

function buildModel(params) {
  const tag = pickText(params, '场景标签', DEFAULT_PARAMS.场景标签);
  const before = pickText(params, '前句', DEFAULT_PARAMS.前句);
  const pre = pickText(params, '计数前词', DEFAULT_PARAMS.计数前词);
  const rawCount = pickText(params, '计数', DEFAULT_PARAMS.计数);
  const parsed = Number((rawCount.match(/\d+/) || ['9'])[0]);
  const count = clamp(Number.isFinite(parsed) ? Math.round(parsed) : 9, 2, 12);
  const post = pickText(params, '计数后词', DEFAULT_PARAMS.计数后词);
  const title = pickText(params, '结果标题', DEFAULT_PARAMS.结果标题);
  const itemsRaw = pickText(params, '小节条目', DEFAULT_PARAMS.小节条目);
  const items = splitItems(itemsRaw, count, '条目');
  const check = pickText(params, '核对句', DEFAULT_PARAMS.核对句);
  return { tag, before, pre, count, post, title, items, check };
}

function drawKicker(ctx, tag, stepLabel, ink, muted, accent, alpha) {
  ctx.save();
  ctx.globalAlpha *= alpha;
  fillCircle(ctx, 62, 88, 6, accent);
  text(ctx, tag, 78, 95, {
    size: 19,
    weight: 700,
    family: FONT_MONO,
    color: muted,
    maxWidth: 440,
  });
  const sw = measure(ctx, stepLabel, 19, 800, FONT_MONO) + 28;
  fillRoundRect(ctx, 664 - sw, 70, sw, 36, 18, hexAlpha(accent, 0.16));
  text(ctx, stepLabel, 664 - sw / 2, 89, {
    size: 19,
    weight: 800,
    family: FONT_MONO,
    color: accent,
    align: 'center',
    baseline: 'middle',
  });
  ctx.restore();
}

function sceneA(ctx, m, t) {
  // 深色背景 + 柔光 + 细点阵
  const bg = linearGradient(ctx, 0, 0, 0, 1280, [
    [0, BG_A_TOP],
    [1, BG_A_BOT],
  ]);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 720, 1280);

  ctx.save();
  ctx.fillStyle = 'rgba(255,255,255,0.045)';
  for (let yy = 34; yy < 1280; yy += 46) {
    for (let xx = 24; xx < 720; xx += 46) {
      ctx.beginPath();
      ctx.arc(xx, yy, 1.3, 0, TAU);
      ctx.fill();
    }
  }
  const g1 = ctx.createRadialGradient(360, 640, 40, 360, 640, 460);
  g1.addColorStop(0, 'rgba(255,176,32,0.20)');
  g1.addColorStop(0.55, 'rgba(255,176,32,0.06)');
  g1.addColorStop(1, 'rgba(255,176,32,0)');
  ctx.fillStyle = g1;
  ctx.fillRect(0, 0, 720, 1280);
  ctx.restore();

  // 文本整体在遮罩扩张时快速退场
  const outA = 1 - ramp(t, T_EXPAND, 0.26, ease.outCubic);
  ctx.save();
  ctx.globalAlpha = outA;

  drawKicker(ctx, m.tag, '01 计数', '#F5F1E8', '#9C93BC', ACCENT, ramp(t, 0.05, 0.35, ease.outCubic));

  // 第一行：前句
  const l1 = ramp(t, 0.15, 0.42, ease.outCubic);
  ctx.save();
  ctx.globalAlpha = outA * l1;
  text(ctx, m.before, 360, 520 + (1 - l1) * 22, {
    size: 62,
    weight: 800,
    color: '#F5F1E8',
    align: 'center',
    maxWidth: 620,
  });
  ctx.restore();

  // 第二行：计数前词 + 数字标签 + 计数后词
  const nStr = String(m.count);
  let s = 1;
  const baseSize = 58;
  const numSize = 94;
  let wPre = measure(ctx, m.pre, baseSize, 800, FONT_SANS);
  let wPost = measure(ctx, m.post, baseSize, 800, FONT_SANS);
  let pillW = Math.max(146, measure(ctx, nStr, numSize, 900, FONT_MONO) + 78);
  let pillH = 144;
  const gap = 18;
  const totalW = wPre + gap + pillW + gap + wPost;
  if (totalW > 620) {
    s = 620 / totalW;
    wPre *= s;
    wPost *= s;
    pillW *= s;
    pillH *= s;
  }
  const rowY = 668;
  const x0 = 360 - (wPre + gap + pillW + gap + wPost) / 2;
  const pillX = x0 + wPre + gap;
  const pillY = rowY - pillH / 2;

  // 前词
  const preP = ramp(t, 0.42, 0.34, ease.outCubic);
  if (preP > 0) {
    ctx.save();
    ctx.globalAlpha = outA * preP;
    text(ctx, m.pre, x0, rowY + (1 - preP) * 16, {
      size: baseSize * s,
      weight: 800,
      color: '#F5F1E8',
      baseline: 'middle',
    });
    ctx.restore();
  }

  // 数字标签（弹出 → 滚动 → 定格）
  const pillIn = ramp(t, 0.5, 0.42, ease.outBack);
  if (pillIn > 0.01) {
    const settle = bell(t, 1.82, 0.26);
    const pulse = bell(t, 1.82, 0.55);
    const scale = (0.55 + 0.45 * pillIn) * (1 + 0.07 * settle);
    const cx = pillX + pillW / 2;
    const cy = rowY;
    // 定格光环
    if (pulse > 0.01) {
      strokeCircle(ctx, cx, cy, pillH * 0.62 + (1 - pulse) * 60, hexAlpha(ACCENT, 0.5 * pulse), 4);
    }
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(scale, scale);
    // 标签投影
    fillRoundRect(ctx, -pillW / 2, -pillH / 2 + 8, pillW, pillH, pillH * 0.3, 'rgba(0,0,0,0.28)');
    fillRoundRect(ctx, -pillW / 2, -pillH / 2, pillW, pillH, pillH * 0.3, ACCENT);
    // 顶部高光
    fillRoundRect(ctx, -pillW / 2 + 10, -pillH / 2 + 8, pillW - 20, pillH * 0.26, pillH * 0.13, 'rgba(255,255,255,0.28)');
    // 滚动数字
    const roll = ramp(t, 0.72, 0.98, ease.outCubic);
    const shown = Math.min(m.count, Math.round(m.count * roll));
    const rollLift = roll < 1 ? Math.sin(roll * Math.PI * 2) * 4 : 0;
    text(ctx, String(shown), 0, 4 + rollLift, {
      size: numSize * s,
      weight: 900,
      family: FONT_MONO,
      color: '#22131F',
      align: 'center',
      baseline: 'middle',
    });
    ctx.restore();
  }

  // 后词
  const postP = ramp(t, 1.28, 0.34, ease.outCubic);
  if (postP > 0) {
    ctx.save();
    ctx.globalAlpha = outA * postP;
    text(ctx, m.post, pillX + pillW + gap, rowY + (1 - postP) * 16, {
      size: baseSize * s,
      weight: 800,
      color: '#F5F1E8',
      baseline: 'middle',
      maxWidth: wPost + 4,
    });
    ctx.restore();
  }

  // 句下小提示
  const hintA = ramp(t, 1.5, 0.35, ease.outCubic);
  if (hintA > 0) {
    ctx.save();
    ctx.globalAlpha = outA * hintA * 0.85;
    text(ctx, '先记住这个数字，下一页逐个数给你看', 360, 778, {
      size: 24,
      weight: 600,
      color: '#9C93BC',
      align: 'center',
      maxWidth: 600,
    });
    ctx.restore();
  }
  ctx.restore();

  return { pillX, pillY, pillW, pillH, rowY, cx: pillX + pillW / 2, cy: rowY, scale: s };
}

function drawCard(ctx, x, y, w, h, index, label, appear, t, accentPulse) {
  if (appear <= 0.001) return;
  const sc = 0.88 + 0.12 * appear;
  const lift = (1 - appear) * 22 + Math.sin(t * 1.6 + index * 0.9) * 1.5;
  const cx = x + w / 2;
  const cy = y + h / 2 + lift;
  ctx.save();
  ctx.globalAlpha = clamp(appear, 0, 1);
  ctx.translate(cx, cy);
  ctx.scale(sc, sc);
  ctx.translate(-w / 2, -h / 2);

  // 卡片阴影与底
  fillRoundRect(ctx, 0, 5, w, h, 22, 'rgba(26, 21, 34, 0.10)');
  fillRoundRect(ctx, 0, 0, w, h, 22, '#FFFFFF');
  strokeRoundRect(ctx, 0, 0, w, h, 22, hexAlpha(INK, 0.12), 2);

  // 编号徽章
  fillRoundRect(ctx, 16, 16, 50, 44, 13, ACCENT);
  text(ctx, String(index + 1).padStart(2, '0'), 41, 39, {
    size: 22,
    weight: 900,
    family: FONT_MONO,
    color: '#22131F',
    align: 'center',
    baseline: 'middle',
  });
  // 右上角小对勾
  const tick = clamp(appear, 0, 1);
  ctx.save();
  ctx.globalAlpha *= tick;
  strokeCircle(ctx, w - 34, 38, 13, hexAlpha(ACCENT_DEEP, 0.55), 2.5);
  ctx.beginPath();
  ctx.moveTo(w - 41, 38);
  ctx.lineTo(w - 36, 43);
  ctx.lineTo(w - 27, 33);
  ctx.strokeStyle = ACCENT_DEEP;
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.restore();

  // 标签
  text(ctx, label, 16, h - 42, {
    size: 27,
    weight: 800,
    color: INK,
    maxWidth: w - 32,
  });

  // 底部进度条：第 i 张填到 (i+1)/N
  const barY = h - 24;
  fillRoundRect(ctx, 16, barY, w - 32, 6, 3, 'rgba(26, 21, 34, 0.10)');
  fillRoundRect(ctx, 16, barY, (w - 32) * tick, 6, 3, accentPulse > 0.5 ? ACCENT : hexAlpha(ACCENT, 0.92));
  ctx.restore();
}

function sceneB(ctx, m, t) {
  // 象牙纸面
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, 720, 1280);

  // 纸面点阵
  ctx.save();
  ctx.fillStyle = 'rgba(26, 21, 34, 0.045)';
  for (let yy = 30; yy < 1280; yy += 44) {
    for (let xx = 22; xx < 720; xx += 44) {
      ctx.beginPath();
      ctx.arc(xx, yy, 1.3, 0, TAU);
      ctx.fill();
    }
  }
  // 缓慢游走的柔光
  const gx = 560 + Math.sin(t * 0.8) * 90;
  const gy = 120 + Math.cos(t * 0.6) * 40;
  const glow = ctx.createRadialGradient(gx, gy, 20, gx, gy, 420);
  glow.addColorStop(0, 'rgba(255, 176, 32, 0.20)');
  glow.addColorStop(1, 'rgba(255, 176, 32, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 720, 720);
  ctx.restore();

  drawKicker(ctx, m.tag, '02 对应', INK, MUTED, ACCENT_DEEP, ramp(t, T_EXPAND + 0.15, 0.35, ease.outCubic));

  // 标题
  const titleLines = wrapLines(ctx, m.title, 608, 46, 800, FONT_SANS).slice(0, 2);
  const titleLastY = 196 + (titleLines.length - 1) * 56;
  const headP = ramp(t, T_HEAD, 0.42, ease.outCubic);
  if (headP > 0) {
    ctx.save();
    ctx.globalAlpha = headP;
    titleLines.forEach((ln, i) => {
      text(ctx, ln, 56, 196 + i * 56 + (1 - headP) * 20, {
        size: 46,
        weight: 800,
        color: INK,
        maxWidth: 608,
      });
    });
    // 标题下的琥珀短线，随停顿缓慢呼吸
    const ulW = 96 + Math.sin(t * 2.2) * 10;
    fillRoundRect(ctx, 56, titleLastY + 26, ulW, 7, 4, ACCENT);
    ctx.restore();
  }

  // 副信息：共 N 项
  const subY = titleLastY + 72;
  const subP = ramp(t, T_HEAD + 0.3, 0.4, ease.outCubic);
  if (subP > 0) {
    ctx.save();
    ctx.globalAlpha = subP;
    text(ctx, `共 ${m.count} 项 · 每一项都有编号`, 56, subY, {
      size: 24,
      weight: 700,
      color: MUTED,
      maxWidth: 600,
    });
    ctx.restore();
  }

  // 卡片网格
  const n = m.count;
  const cols = n <= 4 ? 2 : 3;
  const rows = Math.ceil(n / cols);
  const gap = 14;
  const gridX = 44;
  const gridW = 632;
  const areaY = subY + 48;
  const areaH = 1018 - areaY;
  const cardW = (gridW - (cols - 1) * gap) / cols;
  const cardH = Math.min(212, (areaH - (rows - 1) * gap) / rows);
  const totalH = rows * cardH + (rows - 1) * gap;
  const y0 = areaY + (areaH - totalH) / 2;

  for (let i = 0; i < n; i++) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = gridX + col * (cardW + gap);
    const y = y0 + row * (cardH + gap);
    const appear = ramp(t, T_CARDS + i * 0.085, 0.42, ease.outBack);
    const pulse = bell(t, T_CARDS + i * 0.085 + 0.2, 0.22);
    drawCard(ctx, x, y, cardW, cardH, i, m.items[i], appear, t, pulse);
  }

  // 底部核对条
  const footP = ramp(t, T_FOOT, 0.42, ease.outBack);
  if (footP > 0.01) {
    const fy = 1060 + (1 - footP) * 26;
    ctx.save();
    ctx.globalAlpha = clamp(footP, 0, 1);
    fillRoundRect(ctx, 44, fy, 632, 112, 28, INK);
    fillCircle(ctx, 82, fy + 56, 9 + Math.sin(t * 3.4) * 1.2, ACCENT);
    text(ctx, m.check, 106, fy + 58, {
      size: 27,
      weight: 800,
      color: '#F5F1E8',
      baseline: 'middle',
      maxWidth: 470,
    });
    text(ctx, `${m.count} / ${m.count}`, 648, fy + 58, {
      size: 30,
      weight: 900,
      family: FONT_MONO,
      color: ACCENT,
      align: 'right',
      baseline: 'middle',
    });
    ctx.restore();
  }
}

export function draw(ctx, t, width, height, params) {
  const w = width;
  const h = height;
  const time = Math.max(0, Number.isFinite(t) ? t : 0);
  const model = buildModel(params || {});

  ctx.save();
  ctx.scale(w / 720, h / 1280);

  // 场景 A（含数字标签位置）
  const pill = sceneA(ctx, model, time);

  // 遮罩扩张：同一枚数字标签放大铺满全屏
  const p = ramp(time, T_EXPAND, EXPAND_DUR, ease.inOutCubic);
  if (p > 0) {
    const endX = -48;
    const endY = -48;
    const endW = 816;
    const endH = 1376;
    const mx = lerp(pill.pillX, endX, p);
    const my = lerp(pill.pillY, endY, p);
    const mw = lerp(pill.pillW, endW, p);
    const mh = lerp(pill.pillH, endH, p);
    const mr = lerp(pill.pillH * 0.3, 0, p);

    ctx.save();
    roundRectPath(ctx, mx, my, mw, mh, mr);
    ctx.clip();
    sceneB(ctx, model, time);
    ctx.restore();

    // 遮罩边缘的琥珀色描边与光晕
    const edgeA = 1 - ramp(time, T_EXPAND + EXPAND_DUR * 0.72, EXPAND_DUR * 0.4, ease.outCubic);
    if (edgeA > 0.01) {
      ctx.save();
      ctx.globalAlpha = edgeA;
      strokeRoundRect(ctx, mx, my, mw, mh, mr, ACCENT, 8);
      ctx.restore();
    }

    // 数字随遮罩放大并淡出
    const numA = 1 - ramp(time, T_EXPAND, EXPAND_DUR * 0.55, ease.outCubic);
    if (numA > 0.01) {
      const cx = lerp(pill.cx, 360, p);
      const cy = lerp(pill.cy, 640, p);
      const sc = 1 + p * 2.4;
      ctx.save();
      ctx.globalAlpha = numA;
      ctx.translate(cx, cy);
      ctx.scale(sc, sc);
      text(ctx, String(model.count), 0, 0, {
        size: 94 * (pill.scale ?? 1),
        weight: 900,
        family: FONT_MONO,
        color: '#22131F',
        align: 'center',
        baseline: 'middle',
      });
      ctx.restore();
    }
  }

  ctx.restore();
}
