import {
  clamp,
  ease,
  lerp,
  ramp,
  pickText,
  mod,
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
  text,
  measure,
  hexAlpha,
  wrapLines,
  roundRectPath,
} from '../../shared/draw.mjs';

/**
 * 一根线串起工作流（thread-workflow-guide）
 * 9:16 · 720×1280 · 30fps · 8.8s · 无音轨
 *
 * 全片只有一根钴蓝色强调线，依次变身贯穿四个阶段（先由人选定，再由线锁定并应用）：
 *   0.00–1.45s  收集：句子里的“收进”下方画出下划线，三种剪法依次收进灵感库
 *   1.45–2.85s  查询：下划线立起变成输入框里的光标，逐字打出查询词
 *   2.90–4.15s  三选一：三张候选卡片均等并排出现；人用指针移入并点击选定其中一张（非系统自动决定）
 *   4.20–5.15s  响应人选：强调线在人点击选定之后飞向所选卡片并绕成选中框，卡片抬起、其余变淡
 *   5.25–6.35s  应用：强调线从选中卡片向下连到剪辑时间线，片段块写入轨道
 *   6.35–8.80s  播放头扫过片段，预览窗循环播放与所选方案呼应的小动画，停稳收尾
 */
export const DURATION = 8.8;

const DEFAULT_PARAMS = {
  场景标签: '单线贯穿 · 灵感库工作流',
  开场句: '把三种剪法，收进灵感库',
  高亮动词: '收进',
  查询词: '怎么让数字更直观',
  三个选项: '数据变形｜计数转场｜单线贯穿',
  选定项: 'B',
  步骤标签: '收集｜查询｜三选一｜应用',
  套用说明: '套用到开场 0:00–0:03',
};

const PAPER = '#EEF1F7';
const CARD = '#FFFFFF';
const INK = '#10141C';
const MUTED = '#6C7486';
const ACCENT = '#2456F0';
const ACCENT_SOFT = '#E3E9FF';
const OPTION_COLORS = ['#3A63F2', '#EE7A34', '#0E9E8A'];

// 关键时间（严格遵循：三选一均等展示 → 人点选定 → 强调线再飞向选中卡片绕框 → 连入时间线）
const T_UNDER0 = 0.35;
const UNDER_DUR = 0.5;
const T_MORPH0 = 1.45;
const MORPH_DUR = 0.42;
const T_TYPE = 1.85;
const TYPE_DUR = 0.85;
const T_POINTER0 = 3.55;
const T_CLICK = 4.15;
const T_FLY0 = 4.22;
const FLY_DUR = 0.38;
const T_FRAME0 = 4.6;
const FRAME_DUR = 0.52;
const T_CONN0 = 5.25;
const CONN_DUR = 0.55;
const T_CLIP0 = 5.8;
const CLIP_DUR = 0.5;
const T_PLAY0 = 6.35;
const PLAY_DUR = 1.85;

// 版式
const ZONE_A = { x: 44, y: 166, w: 632, h: 286 };
const SEARCH = { x: 44, y: 470, w: 632, h: 86 };
const CARD_W = 196;
const CARD_H = 286;
const CARD_Y = 622;
const CARD_GAP = 22;
const TIME_PANEL = { x: 44, y: 1000, w: 632, h: 240 };
const PREVIEW = { x: 64, y: 1058, w: 200, h: 156 };
const CLIP = { x: 286, y: 1088, w: 300, h: 54 };

function splitList(raw, count, fallback) {
  const parts = String(raw ?? '')
    .split(/\s*[｜|]\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
  const out = parts.slice(0, count);
  while (out.length < count) out.push(fallback[out.length]);
  return out;
}

function optionKind(name) {
  if (/计数|数字|胶囊|遮罩/.test(name)) return 1;
  if (/数据|变形|散点|柱/.test(name)) return 0;
  if (/线|贯穿|串|流程/.test(name)) return 2;
  return 0;
}

function buildModel(params) {
  const tag = pickText(params, '场景标签', DEFAULT_PARAMS.场景标签);
  const opening = pickText(params, '开场句', DEFAULT_PARAMS.开场句);
  let verb = pickText(params, '高亮动词', DEFAULT_PARAMS.高亮动词);
  const query = pickText(params, '查询词', DEFAULT_PARAMS.查询词);
  const options = splitList(pickText(params, '三个选项', DEFAULT_PARAMS.三个选项), 3, ['方案一', '方案二', '方案三']);
  const rawSel = pickText(params, '选定项', DEFAULT_PARAMS.选定项);
  let chosen = 1;
  const letter = rawSel.match(/[ABC]/i);
  if (letter) {
    chosen = 'ABC'.indexOf(letter[0].toUpperCase());
  } else {
    const idx = options.findIndex((o) => rawSel.includes(o));
    if (idx >= 0) chosen = idx;
  }
  chosen = clamp(chosen, 0, 2);
  const steps = splitList(pickText(params, '步骤标签', DEFAULT_PARAMS.步骤标签), 4, ['收集', '查询', '三选一', '应用']);
  const applyNote = pickText(params, '套用说明', DEFAULT_PARAMS.套用说明);

  let verbIdx = opening.indexOf(verb);
  if (verbIdx < 0) {
    verb = opening.slice(-2);
    verbIdx = Math.max(0, opening.length - 2);
  }
  const kinds = options.map(optionKind);

  return { tag, opening, verb, verbIdx, query, options, chosen, steps, applyNote, kinds };
}

function cardX(i) {
  return 44 + i * (CARD_W + CARD_GAP);
}

function activeStage(t) {
  if (t < 1.7) return 0;
  if (t < 2.95) return 1;
  if (t < T_CONN0) return 2;
  return 3;
}

/* ---------------- 迷你预览动画（卡片缩略图与时间线预览窗共用） ---------------- */

function miniData(ctx, time) {
  const p = mod(time, 2.6) / 2.6;
  const fade = p > 0.93 ? clamp(1 - (p - 0.93) / 0.07) : 1;
  ctx.save();
  ctx.globalAlpha = fade;
  const cols = ['#3A63F2', '#EE7A34', '#0E9E8A'];
  const cx = [24, 50, 76];
  const barH = [34, 26, 18];
  const base = 66;
  const offsets = [
    [-9, -3],
    [-2, -8],
    [7, -5],
    [9, 3],
    [1, 6],
    [-6, 5],
  ];
  const cp = ramp(p, 0.28, 0.22, ease.inOutCubic);
  for (let g = 0; g < 3; g++) {
    const cyc = base - barH[g];
    const appear = ramp(p, 0.02 + g * 0.04, 0.14, ease.outBack);
    // 散点
    const pr = 2.5 * (1 - cp) * appear;
    if (pr > 0.2) {
      for (let k = 0; k < offsets.length; k++) {
        const a = (g * 0.6) + k * 0.3;
        const ox = offsets[k][0] * Math.cos(a) - offsets[k][1] * Math.sin(a);
        const oy = offsets[k][0] * Math.sin(a) + offsets[k][1] * Math.cos(a);
        const x = lerp(cx[g] + ox, cx[g], cp);
        const y = lerp(cyc + oy, cyc, cp);
        fillCircle(ctx, x, y, pr, cols[g]);
      }
    }
    // 柱子
    const bp = ramp(p, 0.5 + g * 0.03, 0.26, ease.outCubic);
    if (bp > 0) {
      const h = barH[g] * bp;
      fillRoundRect(ctx, cx[g] - 6.5, base - h, 13, h, 4, cols[g]);
    }
    // 种子点
    const sp = ramp(p, 0.44 + g * 0.02, 0.14, ease.outBack);
    if (sp > 0.01) {
      fillCircle(ctx, cx[g], cyc, 3.6 * sp, cols[g]);
      strokeCircle(ctx, cx[g], cyc, 3.6 * sp, 'rgba(255,255,255,0.95)', 1.2);
    }
  }
  // 基线
  const ap = ramp(p, 0.5, 0.2, ease.outCubic);
  if (ap > 0) {
    line(ctx, 50 - 40 * ap, base + 1, 50 + 40 * ap, base + 1, 'rgba(20,22,30,0.55)', 1.4);
  }
  ctx.restore();
}

function miniCounter(ctx, time) {
  const p = mod(time, 2.4) / 2.4;
  const fade = p > 0.95 ? clamp(1 - (p - 0.95) / 0.05) : 1;
  ctx.save();
  ctx.globalAlpha = fade;
  const exp = ramp(p, 0.26, 0.22, ease.inOutCubic);
  // 句子页
  const outA = 1 - ramp(p, 0.26, 0.1, ease.outCubic);
  if (outA > 0.01) {
    ctx.save();
    ctx.globalAlpha = fade * outA;
    fillRoundRect(ctx, 16, 18, 42, 8, 4, 'rgba(20,22,30,0.84)');
    fillRoundRect(ctx, 62, 18, 22, 8, 4, 'rgba(20,22,30,0.3)');
    fillRoundRect(ctx, 12, 46, 20, 8, 4, 'rgba(20,22,30,0.84)');
    fillRoundRect(ctx, 68, 46, 20, 8, 4, 'rgba(20,22,30,0.84)');
    fillRoundRect(ctx, 36, 38, 28, 24, 7, '#FFB020');
    text(ctx, '9', 50, 51, {
      size: 16,
      weight: 900,
      family: FONT_MONO,
      color: '#22131F',
      align: 'center',
      baseline: 'middle',
    });
    ctx.restore();
  }
  // 放大遮罩 → 结果网格
  if (exp > 0.001) {
    const mx = lerp(36, 0, exp);
    const my = lerp(38, 0, exp);
    const mw = lerp(28, 100, exp);
    const mh = lerp(24, 76, exp);
    const mr = lerp(7, 0, exp);
    ctx.save();
    roundRectPath(ctx, mx, my, mw, mh, mr);
    ctx.clip();
    ctx.fillStyle = '#F4EFE3';
    ctx.fillRect(0, 0, 100, 76);
    for (let i = 0; i < 9; i++) {
      const gp = ramp(p, 0.48 + i * 0.02, 0.12, ease.outBack);
      if (gp <= 0.01) continue;
      const gx = 14 + (i % 3) * 25;
      const gy = 13 + Math.floor(i / 3) * 18;
      const s = 0.7 + 0.3 * gp;
      ctx.save();
      ctx.globalAlpha = clamp(gp, 0, 1);
      ctx.translate(gx + 10, gy + 7);
      ctx.scale(s, s);
      fillRoundRect(ctx, -10, -7, 20, 14, 3.5, '#FFFFFF');
      strokeRoundRect(ctx, -10, -7, 20, 14, 3.5, 'rgba(20,22,30,0.18)', 1);
      fillRoundRect(ctx, -7, -4, 6, 5, 1.5, '#FFB020');
      ctx.restore();
    }
    ctx.restore();
    if (exp < 0.98) {
      strokeRoundRect(ctx, mx, my, mw, mh, mr, '#FFB020', 2);
    }
  }
  ctx.restore();
}

function miniThread(ctx, time) {
  const p = mod(time, 2.4) / 2.4;
  const fade = p > 0.93 ? clamp(1 - (p - 0.93) / 0.07) : 1;
  ctx.save();
  ctx.globalAlpha = fade;
  // 三个候选方框
  for (let i = 0; i < 3; i++) {
    const bp = ramp(p, 0.08 + i * 0.1, 0.14, ease.outBack);
    if (bp <= 0.01) continue;
    const bx = 14 + i * 26;
    const s = 0.7 + 0.3 * bp;
    ctx.save();
    ctx.globalAlpha = fade * clamp(bp, 0, 1);
    ctx.translate(bx + 9, 36);
    ctx.scale(s, s);
    fillRoundRect(ctx, -9, -11, 18, 22, 4, '#FFFFFF');
    strokeRoundRect(ctx, -9, -11, 18, 22, 4, 'rgba(20,22,30,0.22)', 1.2);
    ctx.restore();
  }
  // 下划线
  const lp = ramp(p, 0.0, 0.32, ease.outCubic);
  if (lp > 0) {
    line(ctx, 12, 56, 12 + 76 * lp, 56, ACCENT, 3.2);
  }
  // 选中第二张的框
  const fp = ramp(p, 0.42, 0.18, ease.inOutCubic);
  if (fp > 0) {
    ctx.save();
    ctx.globalAlpha = fade;
    strokeRoundRect(ctx, 14 + 26 - 3, 36 - 11 - 3, 24, 28, 6, ACCENT, 2.4);
    ctx.restore();
  }
  // 连接到时间线片段
  const cp = ramp(p, 0.62, 0.2, ease.outCubic);
  if (cp > 0) {
    fillRoundRect(ctx, 56, 63, 32 * cp, 9, 3, ACCENT);
    const playX = 56 + 32 * ramp(p, 0.78, 0.2, ease.inOutSine);
    line(ctx, playX, 60, playX, 74, ACCENT, 2);
  }
  ctx.restore();
}

function drawMini(ctx, kind, x, y, w, h, time) {
  ctx.save();
  roundRectPath(ctx, x, y, w, h, 14);
  ctx.clip();
  ctx.fillStyle = '#F6F3EC';
  ctx.fillRect(x, y, w, h);
  ctx.translate(x, y);
  ctx.scale(w / 100, h / 76);
  if (kind === 0) miniData(ctx, time);
  else if (kind === 1) miniCounter(ctx, time);
  else miniThread(ctx, time);
  ctx.restore();
}

/* ---------------- 各区块绘制 ---------------- */

function drawHeader(ctx, m, t) {
  const a = ramp(t, 0, 0.35, ease.outCubic);
  ctx.save();
  ctx.globalAlpha = a;
  fillCircle(ctx, 52, 78, 6, ACCENT);
  text(ctx, m.tag, 68, 85, {
    size: 19,
    weight: 700,
    family: FONT_MONO,
    color: MUTED,
    maxWidth: 560,
  });
  ctx.restore();

  // 步骤轨道
  const active = activeStage(t);
  const x0 = 44;
  const y = 104;
  const w = 149;
  const h = 38;
  const gap = 12;
  m.steps.forEach((label, i) => {
    const x = x0 + i * (w + gap);
    const done = i < active;
    const isActive = i === active;
    const appear = ramp(t, 0.04 + i * 0.05, 0.3, ease.outCubic);
    ctx.save();
    ctx.globalAlpha = appear;
    if (isActive) {
      fillRoundRect(ctx, x, y, w, h, 19, ACCENT);
    } else if (done) {
      fillRoundRect(ctx, x, y, w, h, 19, hexAlpha(INK, 0.08));
    } else {
      strokeRoundRect(ctx, x, y, w, h, 19, hexAlpha(INK, 0.16), 2);
    }
    const labelText = `${String(i + 1).padStart(2, '0')} ${label}`;
    text(ctx, labelText, x + w / 2, y + h / 2 + 1, {
      size: 20,
      weight: 800,
      family: FONT_MONO,
      color: isActive ? '#FFFFFF' : done ? INK : MUTED,
      align: 'center',
      baseline: 'middle',
      maxWidth: w - 14,
    });
    if (done) {
      fillCircle(ctx, x + w - 16, y + h / 2, 4, ACCENT);
    }
    ctx.restore();
  });
}

function drawZoneA(ctx, m, t) {
  const a = ramp(t, 0.1, 0.35, ease.outCubic);
  if (a <= 0) return;
  ctx.save();
  ctx.globalAlpha = a;
  const yOff = (1 - a) * 16;
  fillRoundRect(ctx, ZONE_A.x, ZONE_A.y + yOff, ZONE_A.w, ZONE_A.h, 26, CARD);
  strokeRoundRect(ctx, ZONE_A.x, ZONE_A.y + yOff, ZONE_A.w, ZONE_A.h, 26, hexAlpha(INK, 0.08), 1.5);
  ctx.restore();

  // 句子
  const senP = ramp(t, 0.22, 0.38, ease.outCubic);
  const baseSize = 38;
  const fullW = measure(ctx, m.opening, baseSize, 800, FONT_SANS);
  const size = fullW > 576 ? (baseSize * 576) / fullW : baseSize;
  const sx = 72;
  const sy = 228;
  if (senP > 0) {
    ctx.save();
    ctx.globalAlpha = a * senP;
    text(ctx, m.opening, sx, sy + (1 - senP) * 14, {
      size,
      weight: 800,
      color: INK,
      maxWidth: 576,
    });
    ctx.restore();
  }

  // 三张已收集的剪法卡片
  for (let i = 0; i < 3; i++) {
    const rp = ramp(t, 0.72 + i * 0.14, 0.36, ease.outBack);
    if (rp <= 0.01) continue;
    const rowY = 270 + i * 54;
    const rowX = 64 - (1 - rp) * 36;
    ctx.save();
    ctx.globalAlpha = a * clamp(rp, 0, 1);
    fillRoundRect(ctx, rowX, rowY, 592, 46, 13, '#F6F3EC');
    strokeRoundRect(ctx, rowX, rowY, 592, 46, 13, hexAlpha(INK, 0.08), 1.5);
    // 左侧小图标（按 m.kinds[i] 语义匹配，不按固定下标写死）
    const kind = m.kinds[i];
    fillRoundRect(ctx, rowX + 12, rowY + 9, 28, 28, 8, OPTION_COLORS[kind]);
    if (kind === 0) {
      fillCircle(ctx, rowX + 21, rowY + 26, 3, '#fff');
      fillCircle(ctx, rowX + 31, rowY + 19, 3, '#fff');
      fillCircle(ctx, rowX + 32, rowY + 30, 3, '#fff');
    } else if (kind === 1) {
      fillRoundRect(ctx, rowX + 18, rowY + 17, 16, 12, 4, '#fff');
    } else {
      line(ctx, rowX + 18, rowY + 31, rowX + 34, rowY + 15, '#fff', 3);
    }
    text(ctx, m.options[i], rowX + 52, rowY + 25, {
      size: 24,
      weight: 700,
      color: INK,
      baseline: 'middle',
      maxWidth: 400,
    });
    text(ctx, '已收集 ✓', rowX + 576, rowY + 25, {
      size: 20,
      weight: 700,
      color: ACCENT,
      align: 'right',
      baseline: 'middle',
    });
    ctx.restore();
  }
}

function drawSearchBox(ctx, m, t) {
  const sbIn = ramp(t, 1.5, 0.4, ease.outBack);
  if (sbIn <= 0.01) return;
  const active = t >= 1.55;
  const sc = 0.94 + 0.06 * sbIn;
  const cx = SEARCH.x + SEARCH.w / 2;
  const cy = SEARCH.y + SEARCH.h / 2;
  ctx.save();
  ctx.globalAlpha = clamp(sbIn, 0, 1);
  ctx.translate(cx, cy);
  ctx.scale(sc, sc);
  ctx.translate(-cx, -cy);
  fillRoundRect(ctx, SEARCH.x, SEARCH.y + 5, SEARCH.w, SEARCH.h, 24, 'rgba(16, 20, 28, 0.08)');
  fillRoundRect(ctx, SEARCH.x, SEARCH.y, SEARCH.w, SEARCH.h, 24, CARD);
  strokeRoundRect(
    ctx,
    SEARCH.x,
    SEARCH.y,
    SEARCH.w,
    SEARCH.h,
    24,
    active ? ACCENT : hexAlpha(INK, 0.14),
    active ? 3 : 2,
  );
  // 放大镜
  strokeCircle(ctx, 86, 511, 9, active ? ACCENT : MUTED, 2.6);
  line(ctx, 93, 518, 100, 525, active ? ACCENT : MUTED, 2.8);
  // 文字
  const len = m.query.length;
  const per = TYPE_DUR / Math.max(1, len);
  const typedCount = t < T_TYPE ? 0 : Math.min(len, Math.floor((t - T_TYPE) / per) + 1);
  const typed = m.query.slice(0, typedCount);
  if (typedCount > 0) {
    text(ctx, typed, 116, 515, {
      size: 30,
      weight: 700,
      color: INK,
      baseline: 'middle',
      maxWidth: 400,
    });
  } else {
    text(ctx, '搜一搜：想解决的问题', 116, 515, {
      size: 28,
      weight: 600,
      color: hexAlpha(MUTED, 0.72),
      baseline: 'middle',
    });
  }
  // 输入完成后的结果提示
  const doneP = ramp(t, T_TYPE + TYPE_DUR + 0.02, 0.25, ease.outCubic);
  if (doneP > 0) {
    ctx.save();
    ctx.globalAlpha = doneP;
    const chipW = 128;
    fillRoundRect(ctx, SEARCH.x + SEARCH.w - chipW - 18, SEARCH.y + 25, chipW, 36, 18, ACCENT_SOFT);
    text(ctx, '找到 3 个候选', SEARCH.x + SEARCH.w - chipW / 2 - 18, SEARCH.y + 44, {
      size: 19,
      weight: 800,
      color: ACCENT,
      align: 'center',
      baseline: 'middle',
    });
    ctx.restore();
  }
  ctx.restore();
}

function drawZoneCLabel(ctx, m, t) {
  const a = ramp(t, 2.8, 0.3, ease.outCubic);
  if (a <= 0) return;
  ctx.save();
  ctx.globalAlpha = a;
  fillRoundRect(ctx, 44, 566, 6, 24, 3, ACCENT);
  text(ctx, '三选一 · 由你来选', 60, 586, {
    size: 24,
    weight: 800,
    color: INK,
  });
  text(ctx, '3 个候选', 676, 586, {
    size: 19,
    weight: 700,
    family: FONT_MONO,
    color: MUTED,
    align: 'right',
  });
  ctx.restore();
}

function chosenTransform(t) {
  const lift = ramp(t, T_CLICK, 0.32, ease.outBack);
  return { lift, dy: -8 * lift, scale: 1 + 0.022 * lift };
}

function withCardTransform(ctx, i, t, chosen, fn) {
  const x = cardX(i);
  const cx = x + CARD_W / 2;
  const cy = CARD_Y + CARD_H / 2;
  const tr = chosen ? chosenTransform(t) : { dy: 0, scale: 1 };
  ctx.save();
  ctx.translate(cx, cy + tr.dy);
  ctx.scale(tr.scale, tr.scale);
  ctx.translate(-cx, -cy);
  fn(x, CARD_Y);
  ctx.restore();
}

function drawOptionCard(ctx, m, i, t) {
  const appear = ramp(t, 2.95 + i * 0.1, 0.42, ease.outBack);
  if (appear <= 0.01) return;
  const chosen = i === m.chosen;
  const dim = ramp(t, T_CLICK, 0.28, ease.outCubic);
  const selected = chosen && t >= T_CLICK;
  const x0 = cardX(i);
  const cx = x0 + CARD_W / 2;
  const cy = CARD_Y + CARD_H / 2;

  const tr = chosen ? chosenTransform(t) : { dy: 0, scale: 1 };
  ctx.save();
  ctx.globalAlpha = clamp(appear, 0, 1) * (chosen ? 1 : 1 - 0.52 * dim);
  const sc = (0.9 + 0.1 * appear) * tr.scale;
  ctx.translate(cx, cy + (1 - appear) * 22 + tr.dy);
  ctx.scale(sc, sc);
  ctx.translate(-cx, -cy);

  const x = x0;
  const y = CARD_Y;
  const w = CARD_W;
  const h = CARD_H;

  // 阴影
  if (selected) {
    fillRoundRect(ctx, x - 2, y + 8, w + 4, h, 24, hexAlpha(ACCENT, 0.22));
  } else {
    fillRoundRect(ctx, x, y + 5, w, h, 24, 'rgba(16, 20, 28, 0.08)');
  }
  fillRoundRect(ctx, x, y, w, h, 24, CARD);
  strokeRoundRect(ctx, x, y, w, h, 24, selected ? ACCENT : hexAlpha(INK, 0.12), selected ? 4 : 2);

  // 预览窗
  drawMini(ctx, m.kinds[i], x + 12, y + 12, w - 24, 126, t + i * 0.35);

  // 标题
  text(ctx, m.options[i], x + 16, y + 182, {
    size: 27,
    weight: 800,
    color: INK,
    maxWidth: w - 32,
  });

  // 方案标签
  const tag = `方案 ${'ABC'[i]}`;
  const tw = measure(ctx, tag, 19, 800, FONT_MONO) + 26;
  fillRoundRect(ctx, x + 16, y + 202, tw, 34, 17, selected ? ACCENT : ACCENT_SOFT);
  text(ctx, tag, x + 16 + tw / 2, y + 220, {
    size: 19,
    weight: 800,
    family: FONT_MONO,
    color: selected ? '#FFFFFF' : ACCENT,
    align: 'center',
    baseline: 'middle',
  });

  // 状态
  text(ctx, selected ? '已选 ✓' : '候选', x + w - 16, y + 220, {
    size: 20,
    weight: 800,
    color: selected ? ACCENT : MUTED,
    align: 'right',
    baseline: 'middle',
  });

  // 底部细条
  fillRoundRect(ctx, x + 16, y + h - 20, w - 32, 6, 3, selected ? ACCENT : hexAlpha(INK, 0.08));

  ctx.restore();
}

function drawPointer(ctx, m, t) {
  if (t < T_POINTER0) return;
  const ci = m.chosen;
  const x0 = cardX(ci);
  const tr = chosenTransform(t);
  const targetX = x0 + CARD_W / 2 + 16;
  const targetY = CARD_Y + 168 + tr.dy;
  const startX = clamp(targetX + (ci === 2 ? -64 : 68), 80, 660);
  const startY = targetY + 72;
  const mv = ramp(t, T_POINTER0, T_CLICK - T_POINTER0 - 0.08, ease.outCubic);
  const px = lerp(startX, targetX, mv);
  const py = lerp(startY, targetY, mv);
  const press = bell(t, T_CLICK, 0.16);
  const clickT = t - T_CLICK;
  const pointerA = 1 - ramp(t, T_CONN0 + 0.15, 0.3, ease.outCubic);
  if (pointerA <= 0.01) return;

  // 点击波纹
  if (clickT >= 0 && clickT < 0.5) {
    const rp = clamp(clickT / 0.5);
    strokeCircle(ctx, targetX, targetY, 10 + rp * 34, hexAlpha(ACCENT, 0.7 * (1 - rp)), 3);
  }

  ctx.save();
  ctx.globalAlpha = pointerA;
  ctx.translate(px, py);
  const s = 1.15 * (1 - 0.14 * press);
  ctx.scale(s, s);
  // 指针箭头
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(0, 26);
  ctx.lineTo(7, 20);
  ctx.lineTo(12, 31);
  ctx.lineTo(17, 29);
  ctx.lineTo(12, 18);
  ctx.lineTo(21, 18);
  ctx.closePath();
  ctx.fillStyle = INK;
  ctx.fill();
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 2;
  ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.restore();

  // “你选定了” 浮签（落在卡片行下方的留白处，居中于所选卡片）
  const tagP = ramp(t, T_CLICK + 0.08, 0.28, ease.outBack);
  const tagA = 1 - ramp(t, T_CONN0 - 0.08, 0.24, ease.outCubic);
  if (tagP > 0.01 && tagA > 0.01) {
    const label = `你选定了 · 方案 ${'ABC'[ci]}`;
    const tw = measure(ctx, label, 22, 800, FONT_SANS) + 36;
    const tx = clamp(cardX(ci) + CARD_W / 2 - tw / 2, 44, 676 - tw);
    const ty = 926;
    ctx.save();
    ctx.globalAlpha = clamp(tagP, 0, 1) * tagA;
    ctx.translate(tx + tw / 2, ty + 20);
    const ts = 0.8 + 0.2 * tagP;
    ctx.scale(ts, ts);
    fillRoundRect(ctx, -tw / 2, -20, tw, 40, 20, ACCENT);
    text(ctx, label, 0, 1, {
      size: 22,
      weight: 800,
      color: '#FFFFFF',
      align: 'center',
      baseline: 'middle',
    });
    ctx.restore();
  }
}

function drawTimeline(ctx, m, t) {
  const a = ramp(t, 5.15, 0.4, ease.outCubic);
  if (a <= 0) return;
  const chosen = m.chosen;
  const kind = m.kinds[chosen];
  const name = m.options[chosen];
  const letter = 'ABC'[chosen];

  ctx.save();
  ctx.globalAlpha = a;
  const yOff = (1 - a) * 26;
  ctx.translate(0, yOff);

  fillRoundRect(ctx, TIME_PANEL.x, TIME_PANEL.y, TIME_PANEL.w, TIME_PANEL.h, 26, CARD);
  strokeRoundRect(
    ctx,
    TIME_PANEL.x,
    TIME_PANEL.y,
    TIME_PANEL.w,
    TIME_PANEL.h,
    26,
    hexAlpha(ACCENT, 0.25 + 0.25 * ramp(t, T_CONN0, 0.4, ease.outCubic)),
    2,
  );

  // 头部
  text(ctx, '剪辑时间线', 68, 1040, {
    size: 23,
    weight: 800,
    color: INK,
  });
  const applied = ramp(t, T_CLIP0, 0.35, ease.outCubic);
  if (applied > 0) {
    ctx.save();
    ctx.globalAlpha = a * applied;
    text(ctx, `已套用：方案 ${letter} · ${name}`, 652, 1040, {
      size: 20,
      weight: 800,
      color: ACCENT,
      align: 'right',
      maxWidth: 440,
    });
    ctx.restore();
  }

  // 预览窗
  fillRoundRect(ctx, PREVIEW.x, PREVIEW.y, PREVIEW.w, PREVIEW.h, 16, '#1D2330');
  const pvIn = ramp(t, T_CLIP0 - 0.12, 0.32, ease.outBack);
  if (pvIn > 0.01) {
    ctx.save();
    ctx.globalAlpha = a * clamp(pvIn, 0, 1);
    drawMini(ctx, kind, PREVIEW.x + 8, PREVIEW.y + 8, PREVIEW.w - 16, PREVIEW.h - 16, Math.max(0, t - T_CLIP0 + 0.4));
    ctx.restore();
  } else {
    text(ctx, '预览', PREVIEW.x + PREVIEW.w / 2, PREVIEW.y + PREVIEW.h / 2, {
      size: 20,
      weight: 700,
      color: 'rgba(255,255,255,0.4)',
      align: 'center',
      baseline: 'middle',
    });
  }

  // 标尺
  const rulerP = ramp(t, 5.5, 0.4, ease.outCubic);
  if (rulerP > 0) {
    line(ctx, 286, 1076, 286 + 366 * rulerP, 1076, hexAlpha(INK, 0.25), 2);
    for (let i = 0; i <= 6; i++) {
      const tx = 286 + i * 61;
      if (tx > 286 + 366 * rulerP) break;
      line(ctx, tx, 1072, tx, 1080, hexAlpha(INK, 0.3), 2);
    }
  }

  // 片段块
  const clipP = ramp(t, T_CLIP0, CLIP_DUR, ease.outCubic);
  if (clipP > 0) {
    const cw = CLIP.w * clipP;
    ctx.save();
    roundRectPath(ctx, CLIP.x, CLIP.y, Math.max(2, cw), CLIP.h, 14);
    ctx.clip();
    ctx.fillStyle = ACCENT;
    ctx.fillRect(CLIP.x, CLIP.y, cw, CLIP.h);
    // 片段底部一条柔和高光
    fillRoundRect(ctx, CLIP.x + 10, CLIP.y + CLIP.h - 12, Math.max(0, cw - 20), 4, 2, 'rgba(255,255,255,0.3)');
    text(ctx, `方案 ${letter} · ${name}`, CLIP.x + 18, CLIP.y + 28, {
      size: 22,
      weight: 800,
      color: '#FFFFFF',
      baseline: 'middle',
      maxWidth: CLIP.w - 36,
    });
    ctx.restore();
  }

  // 字幕轨
  const capP = ramp(t, T_CLIP0 + 0.18, 0.4, ease.outCubic);
  if (capP > 0) {
    fillRoundRect(ctx, 286, 1152, 300 * capP, 20, 8, ACCENT_SOFT);
    if (capP > 0.5) {
      text(ctx, `字幕 · ${name}`, 298, 1163, {
        size: 15,
        weight: 700,
        color: ACCENT,
        baseline: 'middle',
        maxWidth: 280,
      });
    }
  }

  // 节奏轨
  const rp = ramp(t, T_CLIP0 + 0.24, 0.4, ease.outCubic);
  if (rp > 0) {
    for (let k = 0; k < 14; k++) {
      const bh = 4 + Math.abs(Math.sin(k * 1.9)) * 12;
      const on = k / 14 <= rp;
      if (!on) continue;
      fillRoundRect(ctx, 286 + k * 21.5, 1192 - bh, 13, bh, 4, hexAlpha(ACCENT, 0.55));
    }
  }

  // 套用说明
  const noteP = ramp(t, T_CLIP0 + 0.3, 0.35, ease.outCubic);
  if (noteP > 0) {
    ctx.save();
    ctx.globalAlpha = a * noteP;
    text(ctx, m.applyNote, 652, 1222, {
      size: 18,
      weight: 700,
      family: FONT_MONO,
      color: MUTED,
      align: 'right',
      maxWidth: 360,
    });
    ctx.restore();
  }

  ctx.restore();
}

/* ---------------- 强调线（贯穿全片的同一根线） ---------------- */

function drawBar(ctx, cx, cy, w, h) {
  const r = Math.min(w, h) / 2;
  fillRoundRect(ctx, cx - w / 2, cy - h / 2, w, h, r, ACCENT);
}

function quadPoint(p0, p1, p2, e) {
  const a = (1 - e) * (1 - e);
  const b = 2 * (1 - e) * e;
  const c = e * e;
  return { x: a * p0.x + b * p1.x + c * p2.x, y: a * p0.y + b * p1.y + c * p2.y };
}

function drawPartialPolyline(ctx, pts, progress) {
  if (progress <= 0 || pts.length < 2) return;
  let remain = progress;
  const segs = [];
  let total = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const len = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
    segs.push(len);
    total += len;
  }
  let budget = total * clamp(progress, 0, 1);
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 0; i < segs.length; i++) {
    if (budget <= 0) break;
    const len = segs[i];
    const t = Math.min(1, budget / Math.max(0.001, len));
    ctx.lineTo(lerp(pts[i].x, pts[i + 1].x, t), lerp(pts[i].y, pts[i + 1].y, t));
    budget -= len;
  }
  ctx.stroke();
}

function drawThread(ctx, m, t, geo) {
  const ci = m.chosen;
  const chosenX = cardX(ci);
  const tr = chosenTransform(t);
  const cx = chosenX + CARD_W / 2;
  const cardBottom = CARD_Y + CARD_H + 7 + tr.dy;
  const frameRect = { x: chosenX - 7, y: CARD_Y - 7 + tr.dy, w: CARD_W + 14, h: CARD_H + 14 };

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // A. 下划线（画在句子动词下方）
  if (t >= T_UNDER0 && t < T_MORPH0) {
    const p = ramp(t, T_UNDER0, UNDER_DUR, ease.outCubic);
    const fullW = geo.underline.x2 - geo.underline.x1;
    drawBar(ctx, geo.underline.x1 + (fullW * p) / 2, geo.underline.y, Math.max(5, fullW * p), 5);
  }

  // B. 下划线立起 → 输入框光标
  if (t >= T_MORPH0 && t < T_FLY0) {
    const e = ramp(t, T_MORPH0, MORPH_DUR, ease.inOutCubic);
    const w0 = geo.underline.x2 - geo.underline.x1;
    const c0 = { x: (geo.underline.x1 + geo.underline.x2) / 2, y: geo.underline.y, w: w0, h: 5 };
    const c1 = { x: geo.cursorHome.x, y: geo.cursorHome.y, w: 5, h: 40 };
    const bx = lerp(c0.x, c1.x, e);
    const by = lerp(c0.y, c1.y, e) - Math.sin(e * Math.PI) * 24;
    const bw = lerp(c0.w, c1.w, e);
    const bh = lerp(c0.h, c1.h, e);
    // 光标闪烁（输入时保持常亮）
    const typing = t >= T_TYPE && t <= T_TYPE + TYPE_DUR;
    const blink = typing || mod(t * 2.2, 1) < 0.62 ? 1 : 0.18;
    ctx.save();
    if (e >= 1) ctx.globalAlpha = blink;
    drawBar(ctx, bx, by, bw, bh);
    ctx.restore();
  }

  // C. 光标飞向选定卡片
  if (t >= T_FLY0 && t < T_FRAME0) {
    const e = ramp(t, T_FLY0, FLY_DUR, ease.inOutCubic);
    const p0 = { x: geo.cursorHome.x, y: geo.cursorHome.y };
    const p2 = { x: frameRect.x, y: frameRect.y + 28 };
    const p1 = { x: (p0.x + p2.x) / 2, y: 560 };
    const q = quadPoint(p0, p1, p2, e);
    drawBar(ctx, q.x, q.y, 5, lerp(40, 8, e));
  }

  // D. 绕选定卡片画成选中框（跟随卡片抬起）
  if (t >= T_FRAME0) {
    const fp = ramp(t, T_FRAME0, FRAME_DUR, ease.inOutCubic);
    ctx.save();
    withCardTransform(ctx, ci, t, true, (x, y) => {
      const rect = { x: x - 7, y: y - 7, w: CARD_W + 14, h: CARD_H + 14 };
      const P = 2 * (rect.w + rect.h) + 40;
      ctx.save();
      ctx.strokeStyle = ACCENT;
      ctx.lineWidth = 4.5;
      ctx.setLineDash([P * fp, P]);
      ctx.lineDashOffset = 0;
      roundRectPath(ctx, rect.x, rect.y, rect.w, rect.h, 30);
      ctx.stroke();
      ctx.restore();
    });
    ctx.restore();
  }

  // E. 从选中卡片连到时间线片段（适配 A / B / C 任意卡片位置，避开左侧“剪辑时间线”与右侧“已套用”文字）
  if (t >= T_CONN0) {
    const cp = ramp(t, T_CONN0, CONN_DUR, ease.inOutCubic);
    const clipAnchorX = clamp(cx, 320, 400);
    const pts =
      Math.abs(cx - clipAnchorX) < 12
        ? [
            { x: cx, y: cardBottom },
            { x: cx, y: CLIP.y },
          ]
        : [
            { x: cx, y: cardBottom },
            { x: cx, y: 978 },
            { x: clipAnchorX, y: 978 },
            { x: clipAnchorX, y: CLIP.y },
          ];
    const connFade = 1 - ramp(t, T_PLAY0, 0.4, ease.outCubic) * 0.55;
    ctx.save();
    ctx.globalAlpha = connFade;
    ctx.strokeStyle = ACCENT;
    ctx.lineWidth = 4.5;
    drawPartialPolyline(ctx, pts, cp);
    ctx.restore();
  }

  // F. 播放头扫过片段
  if (t >= T_PLAY0) {
    const pp = ramp(t, T_PLAY0, PLAY_DUR, ease.inOutSine);
    const px = CLIP.x + CLIP.w * pp;
    ctx.save();
    ctx.fillStyle = ACCENT;
    ctx.strokeStyle = ACCENT;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(px, 1066);
    ctx.lineTo(px, 1198);
    ctx.stroke();
    // 顶部小三角
    ctx.beginPath();
    ctx.moveTo(px - 8, 1060);
    ctx.lineTo(px + 8, 1060);
    ctx.lineTo(px, 1072);
    ctx.closePath();
    ctx.fill();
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
  ctx.scale(w / 720, h / 1280);

  // 冷调纸面
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, 720, 1280);
  ctx.save();
  ctx.fillStyle = 'rgba(16, 20, 28, 0.045)';
  for (let yy = 30; yy < 1280; yy += 44) {
    for (let xx = 22; xx < 720; xx += 44) {
      ctx.beginPath();
      ctx.arc(xx, yy, 1.3, 0, TAU);
      ctx.fill();
    }
  }
  const glow = ctx.createRadialGradient(120, 80, 10, 120, 80, 380);
  glow.addColorStop(0, 'rgba(36, 86, 240, 0.12)');
  glow.addColorStop(1, 'rgba(36, 86, 240, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 720, 520);
  ctx.restore();

  // 句子下划线几何
  const baseSize = 38;
  const fullW = measure(ctx, model.opening, baseSize, 800, FONT_SANS);
  const size = fullW > 576 ? (baseSize * 576) / fullW : baseSize;
  const prefixW = measure(ctx, model.opening.slice(0, model.verbIdx), size, 800, FONT_SANS);
  const verbW = measure(ctx, model.verb, size, 800, FONT_SANS);
  const underline = {
    x1: 72 + prefixW,
    x2: 72 + prefixW + verbW,
    y: 244,
  };

  // 光标在输入框中的位置（随打字推进）
  const len = model.query.length;
  const per = TYPE_DUR / Math.max(1, len);
  const typedCount = time < T_TYPE ? 0 : Math.min(len, Math.floor((time - T_TYPE) / per) + 1);
  const typed = model.query.slice(0, typedCount);
  const typedW = typedCount > 0 ? Math.min(400, measure(ctx, typed, 30, 700, FONT_SANS)) : 0;
  const cursorHome = { x: 116 + typedW + 4, y: 515 };

  drawHeader(ctx, model, time);
  drawZoneA(ctx, model, time);
  drawSearchBox(ctx, model, time);
  drawZoneCLabel(ctx, model, time);

  // 卡片：未选中的先画，选中的最后画（抬起时在最上层）
  for (let i = 0; i < 3; i++) {
    if (i !== model.chosen) drawOptionCard(ctx, model, i, time);
  }
  drawOptionCard(ctx, model, model.chosen, time);

  drawTimeline(ctx, model, time);
  drawThread(ctx, model, time, { underline, cursorHome });
  drawPointer(ctx, model, time);

  ctx.restore();
}
