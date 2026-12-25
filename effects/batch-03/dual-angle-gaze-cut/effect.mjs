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
  strokeCircle,
  strokeRoundRect,
  text,
} from '../../shared/draw.mjs';
import { clamp, ease, hashString, lerp, pickText, ramp, tween } from '../../shared/math.mjs';

function splitThree(raw, fallback) {
  const arr = String(raw ?? '')
    .split(/\s*[｜|、,，]\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
  while (arr.length < 3) arr.push(fallback[arr.length] || `材料 ${arr.length + 1}`);
  return arr.slice(0, 3);
}

// 真实机位 A 背景（正对书桌背后：左侧显示器 + 右侧暖光台灯 + 后墙书架）
function drawStudioBgFront(ctx, w, h, accent, t) {
  ctx.fillStyle = linearGradient(ctx, 0, 0, 0, h, [
    [0, '#131926'],
    [0.6, '#1a2234'],
    [1, '#0e131e'],
  ]);
  ctx.fillRect(0, 0, w, h);

  // 背景书架（平视正交）
  fillRoundRect(ctx, 42, 240, 210, 320, 12, '#101622');
  strokeRoundRect(ctx, 42, 240, 210, 320, 12, 'rgba(255,255,255,0.06)', 1.5);
  for (let row = 0; row < 3; row++) {
    const sy = 310 + row * 92;
    fillRoundRect(ctx, 54, sy, 186, 8, 3, '#263147');
    for (let b = 0; b < 5; b++) {
      fillRoundRect(ctx, 62 + b * 32, sy - 44 - ((b * 7 + row * 5) % 16), 20, 44 + ((b * 7 + row * 5) % 16), 3, b % 2 ? '#2c3d59' : '#3a4b6a');
    }
  }

  // 右侧暖光台灯 + 光晕
  const lampGlow = radialGradient(ctx, 595, 365, 18, 220, [
    [0, 'rgba(251,191,36,0.42)'],
    [0.45, 'rgba(251,191,36,0.12)'],
    [1, 'rgba(251,191,36,0)'],
  ]);
  ctx.fillStyle = lampGlow;
  ctx.fillRect(360, 140, 360, 460);
  fillRoundRect(ctx, 588, 370, 12, 160, 5, '#3b4254');
  polygon(
    ctx,
    [
      [545, 375],
      [645, 375],
      [626, 315],
      [564, 315],
    ],
    '#f59e0b',
  );

  // 桌面副屏显示器（略偏左后）
  fillRoundRect(ctx, 76, 560, 220, 138, 12, '#0b1019');
  strokeRoundRect(ctx, 76, 560, 220, 138, 12, hexAlpha(accent, 0.45), 2);
  const pulse = 0.5 + 0.5 * Math.sin(t * 3.1);
  fillRoundRect(ctx, 96, 584, 110, 14, 4, hexAlpha(accent, 0.35 + pulse * 0.25));
  fillRoundRect(ctx, 96, 610, 165, 10, 4, 'rgba(255,255,255,0.14)');
  fillRoundRect(ctx, 96, 630, 135, 10, 4, 'rgba(255,255,255,0.1)');
  fillRoundRect(ctx, 96, 650, 82, 22, 6, hexAlpha('#38bdf8', 0.3));
}

// 真实机位 B 背景（45° 斜侧透视：后墙与书架呈明显斜线透视，暖灯移至远后方，右侧腾出干净暗蓝留白区供材料卡展示）
function drawStudioBgSide45(ctx, w, h, accent, t) {
  ctx.fillStyle = linearGradient(ctx, 0, 0, w, h, [
    [0, '#101624'],
    [0.5, '#161f30'],
    [1, '#0c111b'],
  ]);
  ctx.fillRect(0, 0, w, h);

  // 左侧斜向透视墙面与墙角折线
  polygon(
    ctx,
    [
      [0, 160],
      [340, 235],
      [340, 880],
      [0, 960],
    ],
    '#141c2c',
  );
  line(ctx, 340, 180, 340, 910, 'rgba(255,255,255,0.06)', 2);

  // 斜向透视书架层板（明显收敛斜率，而非正面图平移）
  for (let row = 0; row < 3; row++) {
    const yL = 290 + row * 96;
    const yR = 328 + row * 82;
    line(ctx, 18, yL, 260, yR, '#2c3852', 7);
  }

  // 远后方的暖色台灯（缩小且位置退到斜后方）
  const lampGlow = radialGradient(ctx, 275, 420, 12, 165, [
    [0, 'rgba(251,191,36,0.34)'],
    [0.5, 'rgba(251,191,36,0.1)'],
    [1, 'rgba(251,191,36,0)'],
  ]);
  ctx.fillStyle = lampGlow;
  ctx.fillRect(100, 250, 350, 350);
  polygon(
    ctx,
    [
      [252, 430],
      [304, 434],
      [294, 392],
      [264, 390],
    ],
    '#f59e0b',
  );

  // 右侧干净的暗场展示区（带微弱坐标边框，等待材料卡弹出）
  fillRoundRect(ctx, 336, 280, 352, 650, 24, 'rgba(10,15,24,0.48)');
  strokeRoundRect(ctx, 336, 280, 352, 650, 24, hexAlpha(accent, 0.2), 1.5);
  const scanY = 310 + ((t * 48) % 580);
  line(ctx, 356, scanY, 668, scanY, hexAlpha(accent, 0.08), 2);
}

// 独立原创角色：林澈（短深蓝发、圆琥珀镜框、暖陶红卫衣）—— 机位 A 正面（对称五官、双耳可见）
function drawCharacterFront(ctx, cx, cy, scale, t, accent, gestureUp, hoodieColor = '#b84a39') {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);

  const breathe = Math.sin(t * 2.6) * 2.5;
  const blink = Math.abs(Math.sin(t * 1.15 + 0.4)) > 0.985 ? 0.15 : 1;
  const mouthOpen = 4 + Math.abs(Math.sin(t * 9.5)) * 7;

  // 肩膀与连帽卫衣（对称正面）
  fillRoundRect(ctx, -138, 120 + breathe, 276, 230, 74, hoodieColor);
  // 卫衣领口阴影与抽绳
  fillEllipse(ctx, 0, 128 + breathe, 56, 24, 'rgba(0,0,0,0.24)');
  line(ctx, -22, 146 + breathe, -26, 226 + breathe, '#f5ebe0', 4);
  line(ctx, 22, 146 + breathe, 26, 226 + breathe, '#f5ebe0', 4);

  // 脖颈
  fillRoundRect(ctx, -26, 76 + breathe, 52, 60, 18, '#e8be9e');
  fillEllipse(ctx, 0, 108 + breathe, 26, 12, 'rgba(130,72,48,0.22)');

  // 后层头发轮廓
  fillEllipse(ctx, 0, -24 + breathe, 96, 104, '#1b263b');

  // 左右对称耳朵
  fillEllipse(ctx, -84, 6 + breathe, 14, 22, '#e2b391');
  fillEllipse(ctx, 84, 6 + breathe, 14, 22, '#e2b391');

  // 正面脸型
  fillEllipse(ctx, 0, 4 + breathe, 80, 96, '#f2ccb0');

  // 刘海与侧发（原创层次短发 + 一缕青灰挑染）
  polygon(
    ctx,
    [
      [-86, -24 + breathe],
      [-64, -98 + breathe],
      [0, -112 + breathe],
      [68, -94 + breathe],
      [88, -20 + breathe],
      [62, -52 + breathe],
      [20, -40 + breathe],
      [-16, -64 + breathe],
      [-58, -38 + breathe],
    ],
    '#1b263b',
  );
  polygon(
    ctx,
    [
      [18, -98 + breathe],
      [52, -88 + breathe],
      [68, -34 + breathe],
      [34, -56 + breathe],
    ],
    accent,
  );

  // 眉毛与正面双眼
  line(ctx, -46, -24 + breathe, -18, -26 + breathe, '#1b263b', 4.5);
  line(ctx, 18, -26 + breathe, 46, -24 + breathe, '#1b263b', 4.5);
  fillEllipse(ctx, -32, -4 + breathe, 9, 9 * blink, '#161b26');
  fillEllipse(ctx, 32, -4 + breathe, 9, 9 * blink, '#161b26');
  if (blink > 0.5) {
    fillCircle(ctx, -29, -7 + breathe, 2.5, '#ffffff');
    fillCircle(ctx, 35, -7 + breathe, 2.5, '#ffffff');
  }

  // 圆框眼镜（对称双镜框）
  strokeCircle(ctx, -33, -4 + breathe, 24, '#f59e0b', 3.5);
  strokeCircle(ctx, 33, -4 + breathe, 24, '#f59e0b', 3.5);
  line(ctx, -9, -4 + breathe, 9, -4 + breathe, '#f59e0b', 3.5);

  // 正面鼻子与说话嘴型
  line(ctx, 0, 6 + breathe, 2, 24 + breathe, '#c79372', 3);
  fillEllipse(ctx, 0, 48 + breathe, 16, mouthOpen, '#8c3b3b');
  fillRoundRect(ctx, -10, 42 + breathe, 20, 4, 2, '#fff7ed');

  // 抬起的右手手势（在切镜前向上做转折起势，与机位 B 动作连贯）
  const handY = lerp(230, 146, gestureUp) + breathe;
  const handX = lerp(96, 84, gestureUp);
  fillRoundRect(ctx, handX - 24, handY, 48, 52, 16, '#f2ccb0');
  fillRoundRect(ctx, handX - 20, handY - 24, 14, 30, 7, '#f2ccb0');
  fillRoundRect(ctx, handX - 3, handY - 30, 14, 34, 7, '#f2ccb0');

  // 前景桌面麦克风（固定在画面右下角，建立真实书桌机位感）
  line(ctx, 210, 320, 126, 212, '#2d3748', 11);
  fillRoundRect(ctx, 94, 164, 44, 74, 20, '#1f2937');
  strokeRoundRect(ctx, 94, 164, 44, 74, 20, '#4b5563', 2);

  ctx.restore();
}

// 同一原创角色：林澈 —— 机位 B 约 45° 侧面三四分视角（面向右侧、鼻梁轮廓、近侧眼镜腿、侧肩透视）
function drawCharacterSide45(ctx, cx, cy, scale, t, accent, pointRight, hoodieColor = '#b84a39') {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);

  const breathe = Math.sin(t * 2.6) * 2.5;
  const blink = Math.abs(Math.sin(t * 1.2 + 0.9)) > 0.985 ? 0.15 : 1;
  const mouthOpen = 3.5 + Math.abs(Math.sin(t * 10.2)) * 6.5;

  // 侧身 45° 肩膀（近侧左肩更宽在前，远侧右肩收窄在后）
  polygon(
    ctx,
    [
      [-115, 345 + breathe],
      [-126, 168 + breathe],
      [-58, 124 + breathe],
      [48, 124 + breathe],
      [96, 158 + breathe],
      [108, 345 + breathe],
    ],
    hoodieColor,
  );
  // 近侧肩缝高光与领口斜切
  line(ctx, -56, 134 + breathe, -86, 260 + breathe, 'rgba(0,0,0,0.24)', 6);
  line(ctx, 18, 142 + breathe, 24, 224 + breathe, '#f5ebe0', 4);
  line(ctx, 42, 140 + breathe, 48, 216 + breathe, '#f5ebe0', 4);

  // 倾斜脖颈（3/4 透视）
  polygon(
    ctx,
    [
      [-32, 74 + breathe],
      [20, 74 + breathe],
      [34, 142 + breathe],
      [-26, 142 + breathe],
    ],
    '#e4b795',
  );

  // 后脑勺饱满发量（3/4 侧面明显向左后突出）
  fillEllipse(ctx, -28, -22 + breathe, 88, 102, '#1b263b');

  // 3/4 侧面脸部轮廓（右侧突出额头、鼻梁与下巴）
  polygon(
    ctx,
    [
      [-48, -82 + breathe],
      [42, -80 + breathe],
      [72, -32 + breathe],
      [88, 14 + breathe], // 鼻尖轮廓
      [70, 26 + breathe],
      [68, 56 + breathe],
      [42, 92 + breathe], // 下巴
      [-28, 86 + breathe],
      [-56, 32 + breathe],
    ],
    '#f2ccb0',
  );

  // 仅见近侧左耳（真实侧面结构）
  fillEllipse(ctx, -46, 12 + breathe, 15, 24, '#e2b391');

  // 侧面刘海与挑染（朝右甩出）
  polygon(
    ctx,
    [
      [-94, -14 + breathe],
      [-74, -104 + breathe],
      [18, -112 + breathe],
      [74, -68 + breathe],
      [64, -36 + breathe],
      [18, -56 + breathe],
      [-38, -24 + breathe],
      [-52, 26 + breathe],
    ],
    '#1b263b',
  );
  polygon(
    ctx,
    [
      [4, -102 + breathe],
      [52, -80 + breathe],
      [74, -40 + breathe],
      [36, -56 + breathe],
    ],
    accent,
  );

  // 3/4 视角双眼（近眼圆大，远眼略窄靠近右侧轮廓，眼球看向右侧！）
  line(ctx, 0, -26 + breathe, 30, -26 + breathe, '#1b263b', 4.5);
  line(ctx, 48, -26 + breathe, 68, -24 + breathe, '#1b263b', 4);
  fillEllipse(ctx, 18, -4 + breathe, 9, 9 * blink, '#161b26');
  fillEllipse(ctx, 56, -4 + breathe, 6.5, 8.5 * blink, '#161b26');
  if (blink > 0.5) {
    fillCircle(ctx, 22, -6 + breathe, 2.5, '#ffffff');
    fillCircle(ctx, 59, -6 + breathe, 2, '#ffffff');
  }

  // 3/4 眼镜：近侧圆框 + 明显向左连向耳朵的镜腿 + 远侧透视椭圆框
  strokeCircle(ctx, 16, -4 + breathe, 24, '#f59e0b', 3.5);
  ctx.beginPath();
  ctx.ellipse(57, -4 + breathe, 14, 23, 0, 0, Math.PI * 2);
  ctx.strokeStyle = '#f59e0b';
  ctx.lineWidth = 3.2;
  ctx.stroke();
  line(ctx, 40, -4 + breathe, 44, -4 + breathe, '#f59e0b', 3.2);
  line(ctx, -8, -6 + breathe, -48, 2 + breathe, '#f59e0b', 3.8); // 镜腿！

  // 侧面说话嘴型
  fillEllipse(ctx, 56, 48 + breathe, 11, mouthOpen, '#8c3b3b');

  // 承接正面动作：手顺势向右引导材料区
  const armX = lerp(42, 74, pointRight);
  const armY = lerp(170, 148, pointRight) + breathe;
  fillRoundRect(ctx, armX - 18, armY, 54, 34, 14, '#f2ccb0');
  fillRoundRect(ctx, armX + 26, armY + 4, 28, 12, 6, '#f2ccb0');

  ctx.restore();
}

export function draw(ctx, t, width, height, params) {
  const frontVerdict = pickText(params, '正面判断', '决定成片质感的不是词有多长');
  const turnCue = pickText(params, '转折提示', '真正要锁定的是这三样材料');
  const cards = splitThree(pickText(params, '右侧材料', '角色设定卡｜主场景空镜｜光线参考图'), [
    '角色设定卡',
    '主场景空镜',
    '光线参考图',
  ]);
  const closing = pickText(params, '收束结论', '先备齐三件套再开生成');

  const seed = hashString(frontVerdict);
  const isAlt = (seed % 3) !== 0;
  const accent = isAlt ? '#38bdf8' : '#2dd4bf';
  const warmAccent = isAlt ? '#fb7185' : '#f59e0b';
  const hoodieColor = isAlt ? '#2f5d8c' : '#b84a39';

  // 三个真实切段：Cam A 正面 (0..2.4s) -> 硬切 Cam B 45° 侧面 (2.4..5.35s) -> 硬切回 Cam A 正面 (5.35..6.6s)
  const isSide = t >= 2.4 && t < 5.35;
  const isClosing = t >= 5.35;

  if (!isSide) {
    drawStudioBgFront(ctx, width, height, accent, t);
    const gestureUp = isClosing ? 0.35 : tween(t, 1.85, 2.38, ease.outCubic);
    drawCharacterFront(ctx, width * 0.5, 595, 1.42, t, accent, gestureUp, hoodieColor);
  } else {
    drawStudioBgSide45(ctx, width, height, accent, t);
    const pointRight = tween(t, 2.4, 2.95, ease.outBack);
    drawCharacterSide45(ctx, 168, 610, 1.38, t, accent, clamp(pointRight, 0, 1.05), hoodieColor);

    // 视线导视虚线（从侧脸目光射向右侧材料框，强调视线牵引，淡雅不抢戏）
    const gazeAlpha = tween(t, 2.55, 2.95, ease.outCubic) * 0.42;
    ctx.save();
    ctx.setLineDash([8, 10]);
    line(ctx, 260, 598, 344, 520, hexAlpha(warmAccent, gazeAlpha), 2.5);
    ctx.restore();

    // 右侧三张圆角材料卡依次弹出（0.65s 间隔）
    const cardIcons = ['01', '02', '03'];
    const cardColors = [accent, warmAccent, '#a78bfa'];
    for (let i = 0; i < 3; i++) {
      const p = tween(t, 2.7 + i * 0.65, 3.2 + i * 0.65, ease.outBack);
      if (p <= 0.01) continue;
      const cx = lerp(420, 358, clamp(p, 0, 1.04));
      const cy = 314 + i * 202;
      const cw = 308;
      const ch = 176;

      ctx.save();
      ctx.globalAlpha = clamp(p * 1.4, 0, 1);
      fillRoundRect(ctx, cx, cy, cw, ch, 20, '#162033');
      strokeRoundRect(ctx, cx, cy, cw, ch, 20, hexAlpha(cardColors[i], 0.85), 2.5);

      // 左侧微型原创图形缩略示意（非纯文字框！）
      const thumbX = cx + 18;
      const thumbY = cy + 20;
      const thumbW = 92;
      const thumbH = 136;
      fillRoundRect(ctx, thumbX, thumbY, thumbW, thumbH, 12, '#0c1320');
      strokeRoundRect(ctx, thumbX, thumbY, thumbW, thumbH, 12, hexAlpha(cardColors[i], 0.4), 1.5);

      if (i === 0) {
        // 缩略示意 1：角色三视图简形
        fillCircle(ctx, thumbX + 46, thumbY + 46, 18, hexAlpha(cardColors[i], 0.85));
        fillRoundRect(ctx, thumbX + 24, thumbY + 72, 44, 42, 12, hexAlpha(cardColors[i], 0.45));
      } else if (i === 1) {
        // 缩略示意 2：场景透视构图框
        polygon(
          ctx,
          [
            [thumbX + 12, thumbY + 114],
            [thumbX + 42, thumbY + 56],
            [thumbX + 80, thumbY + 114],
          ],
          hexAlpha(cardColors[i], 0.6),
        );
        fillCircle(ctx, thumbX + 66, thumbY + 34, 12, warmAccent);
      } else {
        // 缩略示意 3：光线/参数波形
        for (let k = 0; k < 4; k++) {
          const bh = 28 + ((k * 23) % 52);
          fillRoundRect(ctx, thumbX + 14 + k * 18, thumbY + 112 - bh, 12, bh, 4, hexAlpha(cardColors[i], 0.85));
        }
      }

      // 右半文字与序号
      pill(ctx, `材料 ${cardIcons[i]}`, cx + 126, cy + 46, {
        size: 16,
        weight: 800,
        family: FONT_MONO,
        bg: hexAlpha(cardColors[i], 0.2),
        fg: cardColors[i],
        padX: 12,
        padY: 5,
      });
      text(ctx, cards[i], cx + 126, cy + 104, {
        size: 27,
        weight: 800,
        color: '#f8fafc',
        baseline: 'middle',
        maxWidth: 168,
      });
      line(ctx, cx + 126, cy + 140, cx + 276, cy + 140, hexAlpha(cardColors[i], 0.35), 3);
      ctx.restore();
    }
  }

  // 顶部真实机位指示器（让观众一眼识别 A/B 机位硬切时机）
  const cutFlash = Math.max(
    1 - clamp(Math.abs(t - 2.4) / 0.22, 0, 1),
    1 - clamp(Math.abs(t - 5.35) / 0.22, 0, 1),
  );
  fillRoundRect(ctx, 36, 74, width - 72, 112, 20, 'rgba(10,14,22,0.82)');
  strokeRoundRect(
    ctx,
    36,
    74,
    width - 72,
    112,
    20,
    cutFlash > 0.1 ? warmAccent : 'rgba(255,255,255,0.12)',
    cutFlash > 0.1 ? 3 : 1.5,
  );

  // 左：机位徽章
  pill(ctx, isSide ? 'CAM B · 45° 侧机位' : 'CAM A · 0° 正机位', 56, 112, {
    size: 19,
    weight: 800,
    family: FONT_MONO,
    bg: isSide ? warmAccent : accent,
    fg: '#0b1019',
    padX: 16,
    padY: 7,
  });

  // 右：语义阶段指示
  const phaseLabel = !isSide
    ? isClosing
      ? '阶段 3 · 回正收束'
      : '阶段 1 · 正面抛判断'
    : '阶段 2 · 侧切引材料';
  text(ctx, phaseLabel, width - 56, 112, {
    size: 20,
    weight: 800,
    color: '#f8fafc',
    align: 'right',
    baseline: 'middle',
    maxWidth: 270,
  });

  // 三段语义进度点
  const stageIdx = !isSide ? (isClosing ? 2 : 0) : 1;
  const stageNames = ['正面立判断', '45° 视线导图', '回正给结论'];
  for (let i = 0; i < 3; i++) {
    const sx = 64 + i * 204;
    const active = i === stageIdx;
    fillCircle(ctx, sx, 158, active ? 7 : 5, active ? (isSide ? warmAccent : accent) : 'rgba(255,255,255,0.25)');
    text(ctx, stageNames[i], sx + 16, 158, {
      size: 18,
      weight: active ? 800 : 500,
      color: active ? '#ffffff' : 'rgba(255,255,255,0.5)',
      baseline: 'middle',
      maxWidth: 165,
    });
  }

  // 底部高对比同步口播字幕区
  const subY = height - 186;
  fillRoundRect(ctx, 36, subY, width - 72, 128, 22, 'rgba(9,13,20,0.92)');
  strokeRoundRect(ctx, 36, subY, width - 72, 128, 22, hexAlpha(isSide ? warmAccent : accent, 0.5), 2);

  const subTag = !isSide ? (isClosing ? '正机位收口' : '正机位观点') : '45° 侧机位转折';
  text(ctx, subTag, 64, subY + 34, {
    size: 17,
    weight: 700,
    family: FONT_MONO,
    color: isSide ? warmAccent : accent,
  });

  const subText = !isSide ? (isClosing ? closing : frontVerdict) : turnCue;
  text(ctx, subText, width / 2, subY + 86, {
    size: 32,
    weight: 900,
    color: '#fde047',
    strokeColor: '#090d14',
    strokeWidth: 5,
    align: 'center',
    baseline: 'middle',
    maxWidth: width - 120,
  });
}
