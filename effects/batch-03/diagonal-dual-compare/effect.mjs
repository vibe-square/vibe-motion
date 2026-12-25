import {
  FONT_MONO,
  FONT_SANS,
  fillCircle,
  fillEllipse,
  fillRoundRect,
  hexAlpha,
  line,
  linearGradient,
  pill,
  polygon,
  radialGradient,
  roundRectPath,
  strokeCircle,
  strokeRoundRect,
  text,
} from '../../shared/draw.mjs';
import { clamp, ease, hasAny, lerp, pickText, ramp, tween } from '../../shared/math.mjs';

// 场景 1：雨夜回眸过街（横屏 16:9 完整动态场景）
// isImproved=false 时呈现肉眼可见的轮廓抖动、色偏闪烁、重影与断裂倒影；isImproved=true 时平滑稳定、逆光清晰
function drawRainStreetScene(ctx, x, y, w, h, animT, isImproved) {
  ctx.save();
  roundRectPath(ctx, x, y, w, h, 18);
  ctx.clip();

  const p = clamp(animT / 3.6, 0, 1);
  // 故障抖动参数（仅旧版存在）
  const jitterX = isImproved ? 0 : Math.sin(animT * 37) * 4.5 + Math.cos(animT * 53) * 2.5;
  const jitterY = isImproved ? 0 : Math.cos(animT * 41) * 3.0;
  const colorFlicker = isImproved ? 0 : Math.sin(animT * 26) > 0.25 ? 1 : 0;

  // 夜空与湿润街道透视背景
  ctx.fillStyle = linearGradient(ctx, x, y, x, y + h, [
    [0, colorFlicker ? '#1a2722' : '#0f172a'],
    [0.62, colorFlicker ? '#261a2e' : '#1e293b'],
    [1, '#090d16'],
  ]);
  ctx.fillRect(x, y, w, h);

  // 远景建筑剪影与暖色路灯
  for (let i = 0; i < 6; i++) {
    const bx = x + i * (w / 6) - p * 18;
    const bh = h * (0.28 + ((i * 19) % 24) / 100);
    fillRoundRect(ctx, bx, y + h * 0.62 - bh, w / 6 - 6, bh, 3, '#131d31');
  }

  // 标志性暖黄路灯与雨雾光晕
  const lampX = x + w * 0.78 - p * 24;
  const lampY = y + h * 0.22;
  const lampColor = isImproved ? '#fbbf24' : colorFlicker ? '#4ade80' : '#f472b6';
  const glow = radialGradient(ctx, lampX, lampY, 6, 118, [
    [0, hexAlpha(lampColor, 0.75)],
    [0.45, hexAlpha(lampColor, 0.2)],
    [1, 'rgba(0,0,0,0)'],
  ]);
  ctx.fillStyle = glow;
  ctx.fillRect(x, y, w, h);
  line(ctx, lampX, lampY, lampX, y + h * 0.65, '#334155', 4);
  fillCircle(ctx, lampX, lampY, 7, '#fffbeb');

  // 湿润马路与斑马线
  fillRoundRect(ctx, x, y + h * 0.64, w, h * 0.36, 0, '#0b111d');
  for (let i = 0; i < 5; i++) {
    const zx = x + 36 + i * 86 - p * 14;
    polygon(
      ctx,
      [
        [zx, y + h * 0.72],
        [zx + 48, y + h * 0.72],
        [zx + 36, y + h * 0.84],
        [zx - 12, y + h * 0.84],
      ],
      'rgba(226,232,240,0.16)',
    );
  }

  // 主体：撑伞行人从左中走向右中并回眸（同步起点！）
  const walkX = x + lerp(w * 0.24, w * 0.58, ease.inOutSine(p)) + jitterX;
  const walkY = y + h * 0.56 + Math.sin(animT * 6.5) * 3 + jitterY;

  // 地面水洼倒影（新版连贯清晰，旧版破碎错位）
  if (isImproved) {
    fillEllipse(ctx, walkX, y + h * 0.83, 38, 10, hexAlpha('#fbbf24', 0.36));
    fillEllipse(ctx, lampX, y + h * 0.82, 26, 7, hexAlpha('#fbbf24', 0.32));
  } else {
    fillRoundRect(ctx, walkX - 42 + jitterX * 2, y + h * 0.8, 32, 9, 2, 'rgba(244,114,182,0.38)');
    fillRoundRect(ctx, walkX + 8 - jitterX * 2, y + h * 0.86, 26, 7, 2, 'rgba(74,222,128,0.34)');
  }

  // 旧版重影拖尾（明显破绽）
  if (!isImproved) {
    ctx.save();
    ctx.globalAlpha = 0.34;
    ctx.beginPath();
    ctx.arc(walkX - 18, walkY - 42, 46, Math.PI, 0);
    ctx.fillStyle = '#f43f5e';
    ctx.fill();
    fillRoundRect(ctx, walkX - 30, walkY - 12, 34, 62, 10, '#f43f5e');
    ctx.restore();
  }

  // 伞柄与伞面（旧版边缘畸变锯齿，新版圆润带暖色逆光描边）
  line(ctx, walkX + 4, walkY - 46, walkX + 4, walkY + 4, '#cbd5e1', 3);
  ctx.beginPath();
  if (isImproved) {
    ctx.arc(walkX, walkY - 38, 46, Math.PI, 0);
  } else {
    ctx.moveTo(walkX - 48, walkY - 36);
    ctx.lineTo(walkX - 20, walkY - 78 + jitterY * 2);
    ctx.lineTo(walkX + 18, walkY - 64 - jitterY * 2);
    ctx.lineTo(walkX + 50, walkY - 34);
  }
  ctx.closePath();
  ctx.fillStyle = isImproved ? '#e11d48' : colorFlicker ? '#be185d' : '#9f1239';
  ctx.fill();
  if (isImproved) {
    ctx.strokeStyle = '#fde68a';
    ctx.lineWidth = 3;
    ctx.stroke();
  }

  // 人物风衣与头部（到 p>0.65 回眸亮出逆光侧脸）
  fillRoundRect(ctx, walkX - 18, walkY - 10, 36, 62, 12, '#1e293b');
  if (isImproved) {
    // 清晰稳定的暖黄逆光轮廓光
    line(ctx, walkX + 18, walkY - 8, walkX + 18, walkY + 48, '#fde68a', 3);
  }
  fillCircle(ctx, walkX, walkY - 22, 13, '#f1c6a8');
  if (p > 0.55) {
    // 回眸眼点
    fillCircle(ctx, walkX + 5, walkY - 23, 2.2, '#0f172a');
  }

  // 细密斜雨丝
  ctx.strokeStyle = isImproved ? 'rgba(226,232,240,0.28)' : 'rgba(226,232,240,0.14)';
  ctx.lineWidth = 1.4;
  for (let i = 0; i < 20; i++) {
    const rx = x + (((i * 41 + animT * 110) % (w + 40)) - 20);
    const ry = y + (((i * 29 + animT * 240) % (h + 40)) - 20);
    ctx.beginPath();
    ctx.moveTo(rx, ry);
    ctx.lineTo(rx - 6, ry + 18);
    ctx.stroke();
  }

  ctx.restore();
}

// 场景 2（变体）：机械臂倒水入杯（横屏 16:9 完整动态场景，清晰展示穿模 vs 物理连贯）
function drawPouringRobotScene(ctx, x, y, w, h, animT, isImproved) {
  ctx.save();
  roundRectPath(ctx, x, y, w, h, 18);
  ctx.clip();

  const p = clamp(animT / 3.6, 0, 1);
  const tilt = ease.inOutCubic(clamp((p - 0.1) / 0.65, 0, 1));
  const pour = clamp((p - 0.25) / 0.65, 0, 1);
  const jitter = isImproved ? 0 : Math.sin(animT * 42) * 5;

  // 实验室冷暗工作台背景
  ctx.fillStyle = linearGradient(ctx, x, y, x, y + h, [
    [0, '#0f1724'],
    [0.68, '#172336'],
    [1, '#0b1019'],
  ]);
  ctx.fillRect(x, y, w, h);

  // 实验台面
  fillRoundRect(ctx, x, y + h * 0.72, w, h * 0.28, 0, '#1e293b');
  line(ctx, x, y + h * 0.72, x + w, y + h * 0.72, 'rgba(148,163,184,0.35)', 2);

  // 右侧玻璃烧杯
  const cupX = x + w * 0.56;
  const cupY = y + h * 0.46;
  const cupW = 84;
  const cupH = 92;

  // 液面上升
  const fillH = cupH * 0.72 * pour;
  if (fillH > 2) {
    if (isImproved) {
      fillRoundRect(ctx, cupX + 6, cupY + cupH - fillH - 4, cupW - 12, fillH, 6, 'rgba(56,189,248,0.78)');
      fillEllipse(ctx, cupX + cupW / 2, cupY + cupH - fillH - 4, cupW * 0.42, 5, '#bae6fd');
    } else {
      // 旧版穿模溢到杯壁外侧！
      fillRoundRect(ctx, cupX - 14 + jitter, cupY + cupH - fillH - 6, cupW + 24, fillH * 0.78, 4, 'rgba(244,63,94,0.58)');
    }
  }
  strokeRoundRect(ctx, cupX, cupY, cupW, cupH, 10, '#e2e8f0', 3);

  // 左侧机械臂 + 倾倒容器
  const armBaseX = x + w * 0.14;
  const armBaseY = y + h * 0.72;
  const jointX = x + w * 0.26 + jitter * 0.4;
  const jointY = y + h * 0.34;
  const wristX = x + w * 0.42 + jitter * 0.7;
  const wristY = y + h * 0.28 + tilt * 12;

  line(ctx, armBaseX, armBaseY, jointX, jointY, '#64748b', 14);
  line(ctx, jointX, jointY, wristX, wristY, '#94a3b8', 11);
  fillCircle(ctx, jointX, jointY, 11, '#38bdf8');
  fillCircle(ctx, wristX, wristY, 9, '#f59e0b');

  // 倾斜量杯
  ctx.save();
  ctx.translate(wristX + 14, wristY + 8);
  ctx.rotate(lerp(-0.1, 0.95, tilt));
  fillRoundRect(ctx, -20, -26, 46, 52, 8, '#334155');
  strokeRoundRect(ctx, -20, -26, 46, 52, 8, '#e2e8f0', 2.5);
  ctx.restore();

  // 水流弧线（新版平滑连续落入杯中；旧版断节漂移到杯外）
  if (pour > 0.04) {
    const spoutX = wristX + 38;
    const spoutY = wristY + 24;
    ctx.save();
    if (isImproved) {
      ctx.beginPath();
      ctx.moveTo(spoutX, spoutY);
      ctx.quadraticCurveTo(cupX + cupW * 0.44, spoutY + 12, cupX + cupW * 0.48, cupY + cupH - fillH);
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 8;
      ctx.lineCap = 'round';
      ctx.stroke();
    } else {
      ctx.setLineDash([12, 10]);
      ctx.beginPath();
      ctx.moveTo(spoutX, spoutY);
      ctx.lineTo(cupX - 10 + jitter * 1.5, cupY + cupH - 12);
      ctx.strokeStyle = '#fb7185';
      ctx.lineWidth = 7;
      ctx.stroke();
    }
    ctx.restore();
  }

  ctx.restore();
}

export function draw(ctx, t, width, height, params) {
  const labelA = pickText(params, '版本A', '旧引擎 2.5');
  const labelB = pickText(params, '版本B', '新引擎 2.6');
  const actionTitle = pickText(params, '同步动作', '雨夜回眸过街');
  const keyDiff = pickText(params, '关键差异', '轮廓稳定 · 逆光无闪烁');

  const useRobotScene = hasAny(`${actionTitle} ${keyDiff}`, ['机械', '倒水', '杯', '液', '穿模']);
  const drawScene = useRobotScene ? drawPouringRobotScene : drawRainStreetScene;
  const accentA = '#fb7185';
  const accentB = useRobotScene ? '#38bdf8' : '#34d399';

  // 1. 电影感模糊暗底 + 散景微光
  ctx.fillStyle = linearGradient(ctx, 0, 0, width, height, [
    [0, '#0a0e17'],
    [0.5, '#121929'],
    [1, '#090c14'],
  ]);
  ctx.fillRect(0, 0, width, height);

  const bokeh1 = radialGradient(ctx, 130, 320, 20, 240, [
    [0, hexAlpha(accentA, 0.2)],
    [1, 'rgba(0,0,0,0)'],
  ]);
  ctx.fillStyle = bokeh1;
  ctx.fillRect(0, 100, 400, 440);
  const bokeh2 = radialGradient(ctx, 590, 820, 20, 250, [
    [0, hexAlpha(accentB, 0.24)],
    [1, 'rgba(0,0,0,0)'],
  ]);
  ctx.fillStyle = bokeh2;
  ctx.fillRect(320, 580, 400, 460);

  // 节拍进度：
  // 0..1.0s 两扇完整 16:9 窗口滑入左上/右下对角 + 另两角标签就位
  // 1.0..4.6s 同步动作播放（animT: 0 -> 3.6s）
  // 4.6..6.8s 同时定格（animT 锁在 3.6s）并点亮差异对比圈
  const enterP = ramp(t, 0, 0.9, ease.outCubic);
  const isPlaying = t >= 1.0 && t < 4.6;
  const isFrozen = t >= 4.6;
  const animT = t < 1.0 ? 0 : clamp(t - 1.0, 0, 3.6);
  const freezeP = tween(t, 4.6, 5.15, ease.outBack);

  // 顶部栏
  pill(ctx, '斜对角 16:9 完整画幅对比', 36, 94, {
    size: 19,
    weight: 800,
    family: FONT_SANS,
    bg: 'rgba(255,255,255,0.1)',
    fg: '#f8fafc',
    padX: 16,
    padY: 7,
  });
  text(ctx, isFrozen ? 'SYNC FREEZE · 同时定格' : isPlaying ? `SYNC ${animT.toFixed(1)}s` : 'SYNC 0.0s', width - 36, 94, {
    size: 18,
    weight: 800,
    family: FONT_MONO,
    color: isFrozen ? '#fde047' : accentB,
    align: 'right',
    baseline: 'middle',
    maxWidth: 260,
  });
  text(ctx, `同起点动作：${actionTitle}`, 36, 154, {
    size: 34,
    weight: 900,
    color: '#ffffff',
    maxWidth: width - 72,
  });

  // 2. 两扇完整 16:9 圆角窗口（456×256，严格 16:9，零裁切！）
  const winW = 456;
  const winH = 256;
  const winAX = lerp(-60, 28, enterP);
  const winAY = 216;
  const winBX = lerp(width - winW + 60, width - winW - 28, enterP); // 236
  const winBY = 682;

  // 投影
  fillRoundRect(ctx, winAX + 8, winAY + 10, winW, winH, 18, 'rgba(0,0,0,0.45)');
  fillRoundRect(ctx, winBX + 8, winBY + 10, winW, winH, 18, 'rgba(0,0,0,0.45)');

  // 窗口 A（左上 · 对照/旧版）
  drawScene(ctx, winAX, winAY, winW, winH, animT, false);
  strokeRoundRect(ctx, winAX, winAY, winW, winH, 18, hexAlpha(accentA, 0.85), 3);

  // 窗口 B（右下 · 升级/新版）
  drawScene(ctx, winBX, winBY, winW, winH, animT, true);
  strokeRoundRect(ctx, winBX, winBY, winW, winH, 18, hexAlpha(accentB, 0.92), 3.5);

  // 3. 另外两个对角负空间放置高可读斜体版本标签（右上标 A，左下 B）
  const tagAAlpha = tween(t, 0.25, 0.85, ease.outCubic);
  ctx.save();
  ctx.globalAlpha = tagAAlpha;
  // 右上角标签（对应左上窗口 A）
  pill(ctx, '对照 A', 506, 286, {
    size: 16,
    weight: 800,
    family: FONT_MONO,
    bg: hexAlpha(accentA, 0.22),
    fg: accentA,
    padX: 12,
    padY: 5,
  });
  text(ctx, labelA, 506, 352, {
    size: 36,
    weight: 900,
    italic: true,
    color: '#ffffff',
    maxWidth: 192,
  });
  text(ctx, useRobotScene ? '水流断节穿模' : '边缘抖动色偏', 506, 396, {
    size: 18,
    weight: 700,
    color: hexAlpha(accentA, 0.92),
    maxWidth: 192,
  });
  line(ctx, 492, 344, 484, 344, accentA, 4);

  // 左下角标签（对应右下窗口 B）
  pill(ctx, '升级 B', 34, 756, {
    size: 16,
    weight: 800,
    family: FONT_MONO,
    bg: hexAlpha(accentB, 0.22),
    fg: accentB,
    padX: 12,
    padY: 5,
  });
  text(ctx, labelB, 34, 822, {
    size: 36,
    weight: 900,
    italic: true,
    color: '#ffffff',
    maxWidth: 192,
  });
  text(ctx, useRobotScene ? '液面连贯自然' : '轮廓逆光稳定', 34, 866, {
    size: 18,
    weight: 700,
    color: accentB,
    maxWidth: 192,
  });
  ctx.restore();

  // 4. 中间斜向同步通道（连接两窗，证明完全同起点同进度！）
  const midY = 578;
  fillRoundRect(ctx, 48, midY - 46, width - 96, 92, 18, 'rgba(15,23,42,0.88)');
  strokeRoundRect(ctx, 48, midY - 46, width - 96, 92, 18, 'rgba(255,255,255,0.12)', 1.5);

  // 同步进度轨
  const trX = 80;
  const trW = width - 160;
  fillRoundRect(ctx, trX, midY + 12, trW, 10, 5, 'rgba(255,255,255,0.14)');
  fillRoundRect(ctx, trX, midY + 12, trW * clamp(animT / 3.6, 0, 1), 10, 5, isFrozen ? '#fde047' : accentB);

  text(ctx, '同一动作起点同步播放', trX, midY - 12, {
    size: 19,
    weight: 800,
    color: '#e2e8f0',
  });
  text(ctx, `${animT.toFixed(1)}s / 3.6s`, trX + trW, midY - 12, {
    size: 18,
    weight: 800,
    family: FONT_MONO,
    color: isFrozen ? '#fde047' : accentB,
    align: 'right',
  });

  // 5. 同时定格时，在两扇窗口的相同主体部位弹出对应高亮核验方框！
  if (isFrozen && freezeP > 0.05) {
    const boxRelX = useRobotScene ? 0.5 : 0.48;
    const boxRelY = useRobotScene ? 0.42 : 0.34;
    const bw = 114;
    const bh = 112;
    const pulse = 1 + Math.sin(t * 7) * 0.03;

    const drawFocusBox = (wx, wy, col, tag) => {
      const fx = wx + winW * boxRelX;
      const fy = wy + winH * boxRelY;
      ctx.save();
      ctx.translate(fx + bw / 2, fy + bh / 2);
      ctx.scale(pulse * clamp(freezeP, 0.2, 1), pulse * clamp(freezeP, 0.2, 1));
      strokeRoundRect(ctx, -bw / 2, -bh / 2, bw, bh, 12, col, 3.5);
      pill(ctx, tag, 0, -bh / 2 - 14, {
        size: 14,
        weight: 900,
        family: FONT_MONO,
        bg: col,
        fg: '#0b1019',
        align: 'center',
        padX: 10,
        padY: 4,
      });
      ctx.restore();
    };
    drawFocusBox(winAX, winAY, accentA, 'A 破绽');
    drawFocusBox(winBX, winBY, accentB, 'B 稳定');
  }

  // 6. 底部总结条
  const footY = height - 186;
  fillRoundRect(ctx, 36, footY, width - 72, 130, 22, 'rgba(12,17,27,0.94)');
  strokeRoundRect(ctx, 36, footY, width - 72, 130, 22, hexAlpha(isFrozen ? '#fde047' : accentB, 0.55), 2);
  text(ctx, isFrozen ? '同时定格 · 肉眼核验差距' : '保留完整 16:9 画幅 · 不裁主体', 64, footY + 34, {
    size: 17,
    weight: 700,
    family: FONT_MONO,
    color: isFrozen ? '#fde047' : accentB,
  });
  text(ctx, keyDiff, width / 2, footY + 86, {
    size: 32,
    weight: 900,
    color: '#ffffff',
    align: 'center',
    baseline: 'middle',
    maxWidth: width - 112,
  });
}
