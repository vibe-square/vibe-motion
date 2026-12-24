import {
  clamp,
  ease,
  ramp,
  tween,
  bell,
  lerp,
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
  fillEllipse,
  line,
  polyline,
  linearGradient,
  measure,
  fitSize,
  text,
  hexAlpha,
  pill,
  spark,
  drawDotGrid,
  drawVignette,
} from '../../shared/draw.mjs';

/**
 * 字与手和界面互动
 * 01 原地换态：同一坐标连续切换四种字面状态。
 * 02 触点亮字：手指按下的每个键，同步点亮对应字。
 * 03 翻转换气：纯浅底，整词绕纵轴翻转两圈。
 * 04 字被收走：文字本身折成纸团，落进废纸篓。
 */
export const DURATION = 6.2;

const DEFAULT_PARAMS = {
  短语一: '换风格',
  短语二: '点亮它',
  短语三: '再循环',
  短语四: '全收走',
  交互动作素材: '单指依次点亮三个按键',
};

const STAGE_1_END = 1.35;
const STAGE_2_END = 2.85;
const STAGE_3_END = 4.05;
const FOLD_START = 4.72;

function makeTheme(params) {
  const p1 = pickText(params, '短语一', DEFAULT_PARAMS.短语一);
  const p2 = pickText(params, '短语二', DEFAULT_PARAMS.短语二);
  const p3 = pickText(params, '短语三', DEFAULT_PARAMS.短语三);
  const p4 = pickText(params, '短语四', DEFAULT_PARAMS.短语四);
  const tap = pickText(params, '交互动作素材', DEFAULT_PARAMS.交互动作素材);
  const twoHands = hasAny(tap, ['双指', '两指', '双手', '左右手']);
  const dark = {
    bg: '#090B0F',
    panel: '#12161E',
    ink: '#090B0F',
    cream: '#F5F0E4',
    accent: twoHands ? '#66E8FF' : '#D5FF4C',
    accent2: twoHands ? '#FFB648' : '#FF5D46',
    blue: twoHands ? '#FF5D46' : '#617BFF',
    muted: 'rgba(245,240,228,0.2)',
    skin: twoHands ? '#E9C9A8' : '#F2D7BB',
    skinShade: twoHands ? '#C89E7A' : '#D3AD88',
  };
  return {
    p1,
    p2,
    p3,
    p4,
    tap,
    twoHands,
    dark,
    light: {
      bg: '#F1EBDD',
      ink: '#14161B',
      accent: '#FF5D46',
      muted: 'rgba(20,22,27,0.24)',
    },
  };
}

function charsOf(str) {
  return Array.from(String(str || '').trim());
}

/** 逐字排版，返回每个字的中心 x、字号与总宽。 */
function layoutPhrase(ctx, str, { maxWidth = 610, startSize = 190, weight = 800, gap = 10, centerX = 360 } = {}) {
  const chars = charsOf(str);
  if (!chars.length) return { chars: [], xs: [], size: startSize, total: 0 };
  let size = startSize;
  const raw = chars.reduce((sum, ch) => sum + measure(ctx, ch, 1, weight), 0);
  const gapRatio = gap / size;
  const unit = Math.max(0.01, raw + gapRatio * (chars.length - 1));
  if (size * unit > maxWidth) size = maxWidth / unit;
  size = Math.max(40, size);
  const widths = chars.map((ch) => measure(ctx, ch, size, weight));
  const total = widths.reduce((a, b) => a + b, 0) + gap * (chars.length - 1);
  const xs = [];
  let cursor = centerX - total / 2;
  for (let i = 0; i < chars.length; i++) {
    xs.push(cursor + widths[i] / 2);
    cursor += widths[i] + gap;
  }
  return { chars, xs, size, widths, total };
}

function drawChrome(ctx, stage, t, theme, light = false) {
  const ink = light ? theme.light.ink : theme.dark.cream;
  const accent = light ? theme.light.ink : theme.dark.accent;
  const muted = light ? theme.light.muted : 'rgba(245,240,228,0.28)';
  const labels = ['原地换态', '触点亮字', '翻转换气', '字被收走'];
  ctx.save();
  fillCircle(ctx, 48, 58, 6, accent);
  text(ctx, `0${stage + 1} / 04`, 64, 59, {
    size: 20,
    weight: 700,
    family: FONT_MONO,
    color: ink,
    baseline: 'middle',
  });
  text(ctx, labels[stage], 176, 59, {
    size: 20,
    weight: 600,
    family: FONT_SANS,
    color: hexAlpha(ink, 0.72),
    baseline: 'middle',
  });
  for (let i = 0; i < 4; i++) {
    const active = i === stage;
    const done = i < stage;
    const w = active ? 44 : 18;
    const x = 676 - (3 - i) * 46 - (active ? 26 : 0);
    fillRoundRect(ctx, x, 55, w, 7, 4, active ? accent : done ? hexAlpha(ink, 0.55) : muted);
  }
  ctx.restore();
}

function drawDarkBase(ctx, theme, t) {
  ctx.fillStyle = linearGradient(ctx, 0, 0, 720, 1280, [
    [0, '#080A0E'],
    [0.55, '#0D1016'],
    [1, '#0A0C11'],
  ]);
  ctx.fillRect(0, 0, 720, 1280);
  drawDotGrid(ctx, 720, 1280, 44, 'rgba(245,240,228,0.075)', 1.4, 10, 12);
  ctx.save();
  ctx.globalAlpha = 0.13;
  fillCircle(ctx, 610, 220, 270, theme.dark.accent);
  fillCircle(ctx, 110, 1060, 260, theme.dark.accent2);
  ctx.restore();
}

/* ----------------------------- 01 原地换态 ----------------------------- */

function drawStageOne(ctx, t, theme) {
  const D = theme.dark;
  drawDarkBase(ctx, theme, t);
  drawChrome(ctx, 0, t, theme);

  const local = clamp(t, 0, STAGE_1_END);
  const changes = [0, 0.36, 0.72, 1.06];
  let state = 0;
  for (let i = 0; i < changes.length; i++) if (local >= changes[i]) state = i;
  const since = local - changes[state];
  const punch = state === 0 ? 1 : 1 + 0.045 * Math.exp(-since * 14) * Math.cos(since * 28);
  const fadeIn = ramp(local, 0, 0.16, ease.outCubic);

  const layout = layoutPhrase(ctx, theme.p1, {
    maxWidth: 600,
    startSize: 194,
    weight: 800,
    gap: 4,
  });
  const cx = 360;
  const cy = 452;
  const phraseWidth = layout.total;
  const bboxW = phraseWidth + 54;
  const bboxH = layout.size * 1.14;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(punch, punch);
  ctx.translate(-cx, -cy);
  ctx.globalAlpha = fadeIn;

  // 固定的细十字准星，强调文字坐标完全没动。
  ctx.save();
  ctx.globalAlpha = 0.34;
  line(ctx, cx - 280, cy, cx - 176, cy, D.cream, 1.5);
  line(ctx, cx + 176, cy, cx + 280, cy, D.cream, 1.5);
  line(ctx, cx, cy - 190, cx, cy - 148, D.cream, 1.5);
  line(ctx, cx, cy + 148, cx, cy + 190, D.cream, 1.5);
  ctx.restore();

  if (state === 0) {
    text(ctx, theme.p1, cx + 12, cy + 12, {
      size: layout.size,
      weight: 800,
      color: D.accent2,
      align: 'center',
      baseline: 'middle',
    });
    text(ctx, theme.p1, cx, cy, {
      size: layout.size,
      weight: 800,
      color: D.cream,
      align: 'center',
      baseline: 'middle',
    });
    // 右上角的小方块，像字面自带的角标。
    fillRoundRect(ctx, cx + phraseWidth / 2 - 18, cy - layout.size * 0.58, 34, 34, 8, D.accent);
  } else if (state === 1) {
    text(ctx, theme.p1, cx, cy, {
      size: layout.size,
      weight: 800,
      color: D.accent,
      align: 'center',
      baseline: 'middle',
    });
    // 用背景色水平切条，让字面在同一位置变成条纹材质。
    ctx.save();
    ctx.fillStyle = D.bg;
    const left = cx - bboxW / 2;
    for (let yy = cy - bboxH / 2 + 14; yy < cy + bboxH / 2; yy += 27) {
      ctx.fillRect(left, yy, bboxW, 9);
    }
    ctx.restore();
  } else if (state === 2) {
    const grad = linearGradient(ctx, cx - phraseWidth / 2, cy - 90, cx + phraseWidth / 2, cy + 90, [
      [0, '#FFE173'],
      [0.48, D.accent2],
      [1, '#FF3D6E'],
    ]);
    text(ctx, theme.p1, cx - 7, cy + 2, {
      size: layout.size,
      weight: 800,
      color: D.blue,
      align: 'center',
      baseline: 'middle',
    });
    ctx.save();
    ctx.font = `800 ${layout.size}px ${FONT_SANS}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = grad;
    ctx.fillText(theme.p1, cx + 7, cy);
    ctx.strokeStyle = D.cream;
    ctx.lineWidth = 3;
    ctx.lineJoin = 'round';
    ctx.strokeText(theme.p1, cx + 7, cy);
    ctx.restore();
    // 扫描线
    ctx.save();
    ctx.globalAlpha = 0.22;
    for (let yy = cy - bboxH / 2 + 12; yy < cy + bboxH / 2; yy += 12) {
      line(ctx, cx - phraseWidth / 2 - 20, yy, cx + phraseWidth / 2 + 20, yy, D.bg, 2);
    }
    ctx.restore();
  } else {
    fillRoundRect(ctx, cx - bboxW / 2, cy - bboxH / 2, bboxW, bboxH, 30, D.cream);
    fillRoundRect(ctx, cx - bboxW / 2, cy - bboxH / 2, bboxW, 18, 9, D.accent);
    text(ctx, theme.p1, cx, cy + 4, {
      size: layout.size,
      weight: 800,
      color: D.ink,
      align: 'center',
      baseline: 'middle',
    });
    fillCircle(ctx, cx + bboxW / 2 - 36, cy + bboxH / 2 - 32, 11, D.accent2);
  }
  ctx.restore();

  // 变化节点的小脉冲
  const pulse = bell(local, changes[state] + 0.02, 0.1);
  if (state > 0 && pulse > 0.02) {
    ctx.save();
    ctx.globalAlpha = pulse * 0.9;
    strokeCircle(ctx, 360, 452, 210 + (1 - pulse) * 26, hexAlpha(D.cream, 0.35), 2);
    ctx.restore();
  }

  // 顶部小提示与底部四个状态刻度。
  text(ctx, '坐标锁死', 46, 1102, {
    size: 20,
    weight: 600,
    family: FONT_MONO,
    color: 'rgba(245,240,228,0.5)',
    baseline: 'middle',
  });
  text(ctx, '只换字面状态', 46, 1134, {
    size: 24,
    weight: 600,
    color: 'rgba(245,240,228,0.78)',
    baseline: 'middle',
  });
  for (let i = 0; i < 4; i++) {
    const on = i <= state;
    fillRoundRect(ctx, 466 + i * 54, 1114, 42, 8, 4, on ? D.accent : 'rgba(245,240,228,0.18)');
  }
}

/* ----------------------------- 02 触点亮字 ----------------------------- */

function pressAmount(t, tapTime) {
  return (
    ramp(t, tapTime - 0.1, 0.09, ease.outCubic) *
    (1 - ramp(t, tapTime + 0.015, 0.11, ease.inCubic))
  );
}

function drawHand(ctx, x, tipY, theme, opts = {}) {
  const { mirror = false, sleeve = theme.dark.accent, scale = 1, alpha = 1 } = opts;
  const D = theme.dark;
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.translate(x, tipY);
  ctx.scale(mirror ? -scale : scale, scale);

  // 手背投影
  ctx.save();
  ctx.translate(12, 14);
  ctx.globalAlpha *= 0.28;
  fillRoundRect(ctx, -70, 104, 142, 150, 46, '#000000');
  fillRoundRect(ctx, -22, -2, 46, 130, 22, '#000000');
  ctx.restore();

  // 食指
  fillRoundRect(ctx, -22, -6, 44, 140, 22, D.skin);
  fillRoundRect(ctx, -22, -6, 15, 122, 10, hexAlpha(D.skinShade, 0.5));
  // 指节纹
  line(ctx, -14, 46, 14, 46, hexAlpha(D.skinShade, 0.62), 2.5);
  line(ctx, -16, 78, 16, 78, hexAlpha(D.skinShade, 0.45), 2.5);

  // 手掌
  fillRoundRect(ctx, -72, 104, 146, 158, 48, D.skin);
  fillRoundRect(ctx, 28, 112, 46, 142, 26, hexAlpha(D.skinShade, 0.34));
  // 拇指
  ctx.save();
  ctx.translate(-58, 168);
  ctx.rotate(-0.62);
  fillRoundRect(ctx, -24, -10, 46, 104, 23, D.skin);
  fillRoundRect(ctx, 4, 0, 14, 80, 7, hexAlpha(D.skinShade, 0.4));
  ctx.restore();

  // 袖口
  fillRoundRect(ctx, -82, 244, 166, 112, 26, sleeve);
  fillRoundRect(ctx, -82, 244, 166, 16, 8, hexAlpha('#ffffff', 0.2));
  fillRoundRect(ctx, -82, 324, 166, 42, 18, hexAlpha(D.ink, 0.32));
  ctx.restore();
}

/** 手在若干键位之间移动：返回指尖 x 与当前按压量。 */
function handTrack(t, keys, indices, restX) {
  let x = restX;
  let keyIndex = -1;
  let press = 0;
  let lastX = restX;
  for (let k = 0; k < indices.length; k++) {
    const idx = indices[k];
    const tapTime = keys[idx].tapTime;
    const targetX = keys[idx].x;
    if (t >= tapTime - 0.23) {
      const move = tween(t, tapTime - 0.23, tapTime - 0.06, ease.outCubic);
      x = lerp(lastX, targetX, move);
      keyIndex = idx;
    }
    // 只有在两拍之间的空隙才回到 restX 方向，避免每拍都甩手。
    if (t > tapTime + 0.06) lastX = targetX;
    const p = pressAmount(t, tapTime);
    if (p > press) press = p;
  }
  // 两拍之间的休止：轻抬。
  let lift = 0;
  for (const idx of indices) {
    lift = Math.max(lift, pressAmount(t, keys[idx].tapTime));
  }
  const restY = 948;
  const tipY = restY - press * 138 + (1 - lift) * Math.sin(t * 2.4) * 3;
  return { x: keyIndex >= 0 ? x : restX, tipY, keyIndex, press };
}

function drawStageTwo(ctx, t, theme) {
  const D = theme.dark;
  drawDarkBase(ctx, theme, t);
  drawChrome(ctx, 1, t, theme);
  const local = t - STAGE_1_END;
  const appear = ramp(t, STAGE_1_END, 0.18, ease.outCubic);

  const layout = layoutPhrase(ctx, theme.p2, {
    maxWidth: 610,
    startSize: 158,
    weight: 800,
    gap: 22,
  });
  const n = Math.max(1, layout.chars.length);
  const tapStart = 1.62;
  const tapGap = n <= 3 ? 0.35 : Math.min(0.3, 0.95 / n);
  const keyY = 842;
  const keyH = 164;
  const maxRow = 590;
  const keyGap = 24;
  const keyW = Math.min(168, (maxRow - keyGap * (n - 1)) / n);
  const rowW = keyW * n + keyGap * (n - 1);
  const rowLeft = 360 - rowW / 2;
  const keys = [];
  for (let i = 0; i < n; i++) {
    keys.push({
      index: i,
      x: rowLeft + keyW / 2 + i * (keyW + keyGap),
      tapTime: tapStart + i * tapGap,
    });
  }

  // 上方：逐字点亮的短语
  const phraseY = 388;
  for (let i = 0; i < n; i++) {
    const key = keys[i];
    const since = t - key.tapTime;
    const lit = since >= 0;
    const pop = lit ? 1 + 0.16 * Math.exp(-since * 10) * Math.cos(since * 24) : 1;
    const cx = layout.xs[i];
    if (lit) {
      // 光晕
      ctx.save();
      ctx.globalAlpha = 0.2 * Math.exp(-since * 2.4) + 0.05;
      fillCircle(ctx, cx, phraseY, layout.size * 0.74, D.accent);
      ctx.restore();
    }
    ctx.save();
    ctx.translate(cx, phraseY);
    ctx.scale(pop, pop);
    ctx.translate(-cx, -phraseY);
    text(ctx, layout.chars[i], cx, phraseY, {
      size: layout.size,
      weight: 800,
      color: lit ? D.accent : 'rgba(245,240,228,0.17)',
      align: 'center',
      baseline: 'middle',
    });
    ctx.restore();
    if (lit) {
      // 字下的短横线
      const lineW = layout.widths[i] * 0.72 * ramp(since, 0, 0.18, ease.outCubic);
      fillRoundRect(ctx, cx - lineW / 2, phraseY + layout.size * 0.53, lineW, 6, 3, D.accent);
    }
  }
  // 短语下方的浅基线
  line(ctx, 118, phraseY + layout.size * 0.67, 602, phraseY + layout.size * 0.67, 'rgba(245,240,228,0.14)', 2);

  // 连接光束：键 → 字
  for (let i = 0; i < n; i++) {
    const key = keys[i];
    const p = ramp(t, key.tapTime - 0.01, 0.16, ease.outCubic);
    if (p <= 0) continue;
    const fromY = keyY - keyH / 2 - 4;
    const toY = phraseY + layout.size * 0.58;
    const curY = lerp(fromY, toY, p);
    line(ctx, key.x, fromY, key.x, curY, hexAlpha(D.accent, 0.75), 3);
    fillCircle(ctx, key.x, curY, 5, D.accent);
    // 在键顶留下一个小光点
    ctx.save();
    ctx.globalAlpha = 0.35;
    fillCircle(ctx, key.x, keyY - keyH / 2, 26, D.accent);
    ctx.restore();
  }

  // 按键
  for (let i = 0; i < n; i++) {
    const key = keys[i];
    const press = pressAmount(t, key.tapTime);
    const lit = t >= key.tapTime;
    const kx = key.x - keyW / 2;
    const ky = keyY - keyH / 2;
    const scale = 1 - press * 0.055;
    ctx.save();
    ctx.translate(key.x, keyY);
    ctx.scale(scale, scale);
    ctx.translate(-key.x, -keyY);
    // 键帽底边
    fillRoundRect(ctx, kx, ky + 12, keyW, keyH, 26, lit ? hexAlpha(D.accent, 0.32) : 'rgba(245,240,228,0.1)');
    fillRoundRect(
      ctx,
      kx,
      ky,
      keyW,
      keyH,
      26,
      lit ? hexAlpha(D.accent, 0.14) : 'rgba(245,240,228,0.055)',
    );
    strokeRoundRect(ctx, kx, ky, keyW, keyH, 26, lit ? D.accent : 'rgba(245,240,228,0.26)', lit ? 4 : 2.5);
    // 键面小圆点 + 序号
    fillCircle(ctx, key.x, keyY - 16, 14, lit ? D.accent : 'rgba(245,240,228,0.25)');
    text(ctx, `0${i + 1}`, key.x, keyY + 34, {
      size: 23,
      weight: 700,
      family: FONT_MONO,
      color: lit ? D.accent : 'rgba(245,240,228,0.42)',
      align: 'center',
      baseline: 'middle',
    });
    ctx.restore();
  }

  // 手：单指一路点完，或双指交替
  const tracks = theme.twoHands
    ? [
        { indices: keys.filter((_, i) => i % 2 === 0).map((k) => k.index), restX: 140, mirror: false, sleeve: D.accent2, scale: 0.86 },
        { indices: keys.filter((_, i) => i % 2 === 1).map((k) => k.index), restX: 580, mirror: true, sleeve: D.blue, scale: 0.86 },
      ]
    : [{ indices: keys.map((k) => k.index), restX: keys[0].x, mirror: false, sleeve: D.accent, scale: 0.94 }];

  for (const track of tracks) {
    if (!track.indices.length) continue;
    const pos = handTrack(t, keys, track.indices, track.restX);
    // 入场：从底部滑入
    const enter = ramp(t, STAGE_1_END + 0.02, 0.34, ease.outCubic);
    const exit = ramp(t, STAGE_2_END - 0.16, 0.16, ease.inCubic);
    const handY = pos.tipY + (1 - enter) * 240 + exit * 360;
    drawHand(ctx, pos.x, handY, theme, {
      mirror: track.mirror,
      sleeve: track.sleeve,
      scale: track.scale,
      alpha: clamp(enter * 1.5),
    });
  }

  // 顶部提示，避开从下方伸入的手。
  const hint = theme.twoHands ? '双指轮流按下，字随触点逐个亮' : '每次按下，只点亮对应的那一个字';
  text(ctx, hint, 46, 118, {
    size: 22,
    weight: 600,
    color: 'rgba(245,240,228,0.62)',
    align: 'left',
    baseline: 'middle',
    maxWidth: 500,
    minSize: 16,
  });
  if (local > 0.1) {
    // 已点亮计数
    const litCount = keys.filter((k) => t >= k.tapTime).length;
    pill(ctx, `${litCount} / ${n}`, 656, 114, {
      size: 19,
      family: FONT_MONO,
      bg: 'rgba(245,240,228,0.1)',
      fg: litCount === n ? D.accent : 'rgba(245,240,228,0.7)',
      align: 'right',
      padX: 13,
      padY: 8,
    });
  }
}

/* ----------------------------- 03 翻转换气 ----------------------------- */

function drawStageThree(ctx, t, theme) {
  const L = theme.light;
  const local = t - STAGE_2_END;
  const span = STAGE_3_END - STAGE_2_END;
  ctx.fillStyle = L.bg;
  ctx.fillRect(0, 0, 720, 1280);
  drawDotGrid(ctx, 720, 1280, 52, 'rgba(20,22,27,0.1)', 1.4, 8, 10);
  drawChrome(ctx, 2, t, theme, true);

  // 缓慢转动的细环，给“循环”一个方向感，但不抢字。
  ctx.save();
  ctx.translate(360, 468);
  ctx.rotate(-local * 0.55);
  ctx.strokeStyle = 'rgba(20,22,27,0.22)';
  ctx.lineWidth = 2.5;
  ctx.setLineDash([5, 15]);
  ctx.beginPath();
  ctx.arc(0, 0, 246, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.arc(0, 0, 246, -0.4, 0.5);
  ctx.strokeStyle = L.accent;
  ctx.lineWidth = 5;
  ctx.stroke();
  // 箭头
  const ax = Math.cos(0.5) * 246;
  const ay = Math.sin(0.5) * 246;
  ctx.translate(ax, ay);
  ctx.rotate(0.5 + Math.PI / 2);
  fillCircle(ctx, 0, 0, 8, L.accent);
  ctx.restore();

  const layout = layoutPhrase(ctx, theme.p3, {
    maxWidth: 590,
    startSize: 186,
    weight: 800,
    gap: 6,
  });
  const front = ramp(t, STAGE_2_END, 0.18, ease.outCubic);
  const u = clamp(local / span, 0, 1);
  const angle = u * Math.PI * 4; // 两整圈
  const sx = Math.cos(angle);
  const face = sx >= 0;

  ctx.save();
  ctx.translate(360, 468);
  ctx.scale(fadeToEdge(sx), 1);
  ctx.translate(-360, -468);
  if (Math.abs(sx) < 0.1) {
    fillRoundRect(ctx, 355, 468 - layout.size * 0.64, 10, layout.size * 1.28, 5, L.ink);
  } else {
    text(ctx, theme.p3, 360, 468, {
      size: layout.size,
      weight: 800,
      color: face ? L.ink : L.accent,
      align: 'center',
      baseline: 'middle',
      alpha: front,
    });
    if (!face) {
      // 背面加一条下划线，让反向状态更明确。
      fillRoundRect(ctx, 360 - layout.total * 0.32, 468 + layout.size * 0.55, layout.total * 0.64, 9, 5, L.ink);
    }
  }
  ctx.restore();

  ctx.save();
  ctx.globalAlpha = front;
  text(ctx, '一整圈翻回正面，再翻一圈换气', 360, 1050, {
    size: 23,
    weight: 600,
    color: 'rgba(20,22,27,0.62)',
    align: 'center',
    baseline: 'middle',
  });
  // 小刻度：显示两圈进度
  for (let i = 0; i < 2; i++) {
    const p = clamp(u * 2 - i, 0, 1);
    fillRoundRect(ctx, 286 + i * 80, 1088, 68, 6, 3, 'rgba(20,22,27,0.14)');
    fillRoundRect(ctx, 286 + i * 80, 1088, 68 * p, 6, 3, L.ink);
  }
  ctx.restore();
}

function fadeToEdge(sx) {
  // 保留翻转的透视感，但不让字完全消失，边缘保持一条细缝。
  return Math.abs(sx) < 0.035 ? (sx < 0 ? -0.035 : 0.035) : sx;
}

/* ----------------------------- 04 字被收走 ----------------------------- */

function crumpleBall(ctx, x, y, r, rot, color, shade, ink, seed = 0) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  const pts = [];
  const n = 11;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const wobble = 1 + 0.1 * Math.sin(i * 2.7 + seed * 1.9) + 0.05 * Math.cos(i * 4.1 + seed);
    pts.push([Math.cos(a) * r * wobble, Math.sin(a) * r * wobble]);
  }
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.strokeStyle = hexAlpha(ink, 0.45);
  ctx.lineWidth = 2.5;
  ctx.lineJoin = 'round';
  ctx.stroke();
  // 折痕面
  ctx.beginPath();
  ctx.moveTo(-r * 0.52, -r * 0.2);
  ctx.lineTo(r * 0.06, -r * 0.58);
  ctx.lineTo(r * 0.44, -r * 0.05);
  ctx.lineTo(-r * 0.08, r * 0.3);
  ctx.closePath();
  ctx.fillStyle = shade;
  ctx.fill();
  ctx.strokeStyle = hexAlpha(ink, 0.34);
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(-r * 0.52, -r * 0.2);
  ctx.lineTo(-r * 0.08, r * 0.3);
  ctx.lineTo(r * 0.1, r * 0.7);
  ctx.moveTo(-r * 0.08, r * 0.3);
  ctx.lineTo(r * 0.44, -r * 0.05);
  ctx.moveTo(r * 0.06, -r * 0.58);
  ctx.lineTo(r * 0.44, -r * 0.05);
  ctx.stroke();
  // 高光
  fillCircle(ctx, -r * 0.28, -r * 0.36, r * 0.14, hexAlpha('#ffffff', 0.56));
  ctx.restore();
}

function drawBasketBack(ctx, theme) {
  const D = theme.dark;
  // 地面影子
  fillEllipse(ctx, 360, 1168, 196, 30, 'rgba(0,0,0,0.42)');
  // 桶身
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(196, 1014);
  ctx.lineTo(524, 1014);
  ctx.lineTo(494, 1158);
  ctx.quadraticCurveTo(492, 1170, 478, 1170);
  ctx.lineTo(242, 1170);
  ctx.quadraticCurveTo(228, 1170, 226, 1158);
  ctx.closePath();
  ctx.fillStyle = 'rgba(15,20,29,0.94)';
  ctx.fill();
  ctx.strokeStyle = hexAlpha(D.cream, 0.5);
  ctx.lineWidth = 4;
  ctx.stroke();
  // 竖向 / 横向铁网
  ctx.fillStyle = hexAlpha(D.cream, 0.18);
  for (let i = 1; i < 8; i++) {
    const u = i / 8;
    const topX = lerp(204, 516, u);
    const botX = lerp(232, 488, u);
    ctx.beginPath();
    ctx.moveTo(topX, 1026);
    ctx.lineTo(botX, 1160);
    ctx.lineTo(botX + 5, 1160);
    ctx.lineTo(topX + 6, 1026);
    ctx.closePath();
    ctx.fill();
  }
  for (let j = 1; j < 4; j++) {
    const yy = 1014 + j * 38;
    const inset = j * 7;
    ctx.beginPath();
    ctx.moveTo(200 + inset, yy);
    ctx.lineTo(520 - inset, yy);
    ctx.lineTo(520 - inset - 3, yy + 5);
    ctx.lineTo(200 + inset + 3, yy + 5);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

function drawBasketFront(ctx, theme) {
  const D = theme.dark;
  // 桶口前沿
  fillRoundRect(ctx, 190, 1002, 340, 24, 12, D.cream);
  fillRoundRect(ctx, 194, 1008, 332, 7, 4, hexAlpha(D.ink, 0.35));
  fillRoundRect(ctx, 206, 998, 308, 12, 6, hexAlpha(D.accent, 0.9));
}

function drawStageFour(ctx, t, theme) {
  const D = theme.dark;
  // 深蓝黑底 + 中心聚光
  ctx.fillStyle = linearGradient(ctx, 0, 0, 0, 1280, [
    [0, '#080A10'],
    [0.62, '#0D1320'],
    [1, '#07090D'],
  ]);
  ctx.fillRect(0, 0, 720, 1280);
  ctx.save();
  ctx.globalAlpha = 0.13;
  fillCircle(ctx, 360, 800, 330, D.accent);
  ctx.restore();
  drawDotGrid(ctx, 720, 1280, 44, 'rgba(245,240,228,0.06)', 1.3, 14, 8);
  drawChrome(ctx, 3, t, theme);

  const layout = layoutPhrase(ctx, theme.p4, {
    maxWidth: 590,
    startSize: 168,
    weight: 800,
    gap: 18,
  });
  const n = Math.max(1, layout.chars.length);
  const phraseY = 404;
  const enter = ramp(t, STAGE_3_END, 0.22, ease.outBack);

  drawBasketBack(ctx, theme);

  // 槽位：球落在桶口内的不同位置
  const spacing = n <= 3 ? 86 : Math.min(72, 250 / Math.max(1, n - 1));
  const slots = layout.chars.map((_, i) => {
    const col = i - (n - 1) / 2;
    return {
      x: 360 + col * spacing,
      y: 1082 - (i % 2) * 20 - (n > 3 ? (i % 3) * 6 : 0),
      r: n <= 3 ? 42 : Math.max(28, 42 - (n - 3) * 4),
    };
  });

  let anySettled = false;
  for (let i = 0; i < n; i++) {
    const cx = layout.xs[i];
    const foldStart = FOLD_START + i * 0.065;
    const foldDur = 0.4;
    const foldP = ramp(t, foldStart, foldDur, ease.inOutCubic);
    const dropStart = foldStart + 0.33;
    const slot = slots[i];
    const ballStart = { x: 360 + (i - (n - 1) / 2) * 30, y: 738 };
    const dropT = clamp((t - dropStart) / 0.4);
    const settled = dropT >= 1;
    if (settled) anySettled = true;

    // 文字阶段（尚未完全折成纸团）
    if (foldP < 0.92) {
      const tx = lerp(cx, ballStart.x, foldP);
      const ty = lerp(phraseY, ballStart.y, foldP);
      const sc = lerp(1, 0.15, foldP) * (i === 0 ? enter : 1);
      ctx.save();
      ctx.translate(tx, ty);
      ctx.rotate(foldP * foldP * (i % 2 === 0 ? 1 : -1) * 2.6);
      ctx.scale(sc, sc);
      text(ctx, layout.chars[i], 0, 0, {
        size: layout.size,
        weight: 800,
        color: foldP > 0.5 ? lerpHex(D.cream, '#C9BCA3', (foldP - 0.5) * 2) : D.cream,
        align: 'center',
        baseline: 'middle',
        alpha: 1 - ramp(foldP, 0.78, 0.14),
      });
      ctx.restore();
    }

    // 纸团阶段
    if (foldP >= 0.86) {
      let bx;
      let by;
      let br = slot.r;
      let rot;
      if (dropT <= 0) {
        const p = (foldP - 0.86) / 0.14;
        bx = ballStart.x;
        by = ballStart.y;
        br = slot.r * (0.75 + p * 0.25);
        rot = p * 0.8;
      } else if (dropT < 1) {
        const e = ease.inQuad(dropT);
        bx = lerp(ballStart.x, slot.x, e);
        by = lerp(ballStart.y, slot.y, e);
        rot = 0.8 + dropT * 5.2 * (i % 2 ? 1 : -1);
      } else {
        const settle = t - (dropStart + 0.4);
        const bounce = Math.exp(-settle * 11) * Math.sin(settle * 28) * 7;
        bx = slot.x;
        by = slot.y - Math.max(0, bounce);
        rot = 0.8 + 5.2 * (i % 2 ? 1 : -1) + settle * 0.3;
      }
      ctx.save();
      // 落下时的轻微运动残影
      if (dropT > 0 && dropT < 1) {
        const e = ease.inQuad(Math.max(0, dropT - 0.1));
        ctx.globalAlpha = 0.22;
        fillCircle(ctx, lerp(ballStart.x, slot.x, e), lerp(ballStart.y, slot.y, e), slot.r * 0.86, D.cream);
        ctx.globalAlpha = 1;
      }
      crumpleBall(ctx, bx, by, br, rot, D.cream, '#CFC3AB', D.ink, i + 3);
      ctx.restore();
    }
  }

  drawBasketFront(ctx, theme);

  // 收走后的提示：最后一团落定后出现小勾与短暂停留。
  const settledAt = FOLD_START + (n - 1) * 0.065 + 0.73;
  const done = ramp(t, settledAt, 0.2, ease.outCubic);
  if (done > 0) {
    ctx.save();
    ctx.globalAlpha = done;
    pill(ctx, `${n} 个字，已收走`, 360, 1212, {
      size: 22,
      family: FONT_SANS,
      bg: hexAlpha(D.accent, 0.95),
      fg: D.ink,
      align: 'center',
      padX: 20,
      padY: 10,
    });
    spark(ctx, 560, 840, 16 + (1 - done) * 12, D.accent, 4, t * 0.8, 0.28);
    spark(ctx, 176, 934, 10, hexAlpha(D.cream, 0.7), 4, -t * 0.6, 0.3);
    ctx.restore();
  }

  // 纸团还悬在空中的短提示
  if (t < FOLD_START && t > STAGE_3_END + 0.15) {
    const a = ramp(t, STAGE_3_END + 0.15, 0.2) * (1 - ramp(t, FOLD_START - 0.16, 0.16));
    text(ctx, '文字本身就是被收走的东西', 360, 806, {
      size: 25,
      weight: 600,
      color: hexAlpha(D.cream, 0.62 * a),
      align: 'center',
      baseline: 'middle',
    });
    // 空桶提示
    text(ctx, '空', 360, 1088, {
      size: 22,
      weight: 600,
      color: hexAlpha(D.cream, 0.25 * a),
      align: 'center',
      baseline: 'middle',
    });
  }
}

function lerpHex(a, b, t) {
  const pa = hexRgb(a);
  const pb = hexRgb(b);
  const u = clamp(t, 0, 1);
  return `rgb(${Math.round(lerp(pa[0], pb[0], u))}, ${Math.round(lerp(pa[1], pb[1], u))}, ${Math.round(lerp(pa[2], pb[2], u))})`;
}

function hexRgb(c) {
  const h = String(c).replace('#', '');
  return [
    parseInt(h.slice(0, 2), 16) || 0,
    parseInt(h.slice(2, 4), 16) || 0,
    parseInt(h.slice(4, 6), 16) || 0,
  ];
}

export function draw(ctx, t, width, height, params) {
  const theme = makeTheme(params || {});
  const time = clamp(Number(t) || 0, 0, DURATION);
  const sx = width / 720;
  const sy = height / 1280;

  ctx.save();
  ctx.fillStyle = '#080A0E';
  ctx.fillRect(0, 0, width, height);
  ctx.scale(sx, sy);
  ctx.beginPath();
  ctx.rect(0, 0, 720, 1280);
  ctx.clip();

  if (time < STAGE_1_END) {
    drawStageOne(ctx, time, theme);
    drawVignette(ctx, 720, 1280, 0.4, '#000000');
  } else if (time < STAGE_2_END) {
    drawStageTwo(ctx, time, theme);
    drawVignette(ctx, 720, 1280, 0.34, '#000000');
  } else if (time < STAGE_3_END) {
    drawStageThree(ctx, time, theme);
  } else {
    drawStageFour(ctx, time, theme);
    drawVignette(ctx, 720, 1280, 0.44, '#000000');
  }
  ctx.restore();
}
