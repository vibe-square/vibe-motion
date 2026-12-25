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
import { clamp, ease, hasAny, lerp, pickText, tween } from '../../shared/math.mjs';

function splitClauses(raw, fallback) {
  const arr = String(raw ?? '')
    .split(/\s*[｜|、,，]\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
  while (arr.length < 3) arr.push(fallback[arr.length] || `要求 ${arr.length + 1}`);
  return arr.slice(0, 3);
}

// 场景 1（默认）：夜班地铁窗边特写 —— 实演：1 人物抬眼停顿 -> 2 镜头缓缓前推 -> 3 窗外冷光掠过面部
function drawSubwayCinemaScene(ctx, x, y, w, h, t) {
  const liftEyes = tween(t, 1.15, 2.15, ease.outCubic);
  const dollyIn = tween(t, 2.8, 4.5, ease.inOutCubic);
  const coldSweep = tween(t, 4.5, 5.85, ease.inOutSine);

  const zoom = lerp(1.0, 1.38, dollyIn);
  const swayX = Math.sin(t * 2.2) * 3.5;
  const swayY = Math.cos(t * 1.8) * 2.5;

  ctx.save();
  roundRectPath(ctx, x, y, w, h, 24);
  ctx.clip();

  // 应用真实镜头推近变换（镜头缓缓前推！）
  ctx.save();
  ctx.translate(x + w * 0.5 + swayX, y + h * 0.48 + swayY);
  ctx.scale(zoom, zoom);
  ctx.translate(-(x + w * 0.5), -(y + h * 0.48));

  // 车厢暗调室内墙与车窗
  ctx.fillStyle = linearGradient(ctx, x, y, x, y + h, [
    [0, '#0c111b'],
    [0.5, '#131b2b'],
    [1, '#090d14'],
  ]);
  ctx.fillRect(x - 100, y - 100, w + 200, h + 200);

  // 车窗外飞驰夜景光斑
  fillRoundRect(ctx, x + 36, y + 70, w - 72, h * 0.54, 24, '#070b14');
  strokeRoundRect(ctx, x + 36, y + 70, w - 72, h * 0.54, 24, '#243044', 6);
  for (let i = 0; i < 8; i++) {
    const lx = x + w - (((t * 180 + i * 115) % (w + 180)) - 90);
    const ly = y + 130 + ((i * 53) % 240);
    const col = i % 3 === 0 ? '#38bdf8' : i % 3 === 1 ? '#fbbf24' : '#f472b6';
    fillRoundRect(ctx, lx, ly, 68 + (i % 3) * 24, 10, 5, hexAlpha(col, 0.32));
  }

  // 原创车厢乘客特写（靠窗坐姿、深青大衣、圆框眼镜）
  const cx = x + w * 0.5;
  const cy = y + h * 0.54;
  const headTiltY = lerp(12, 0, liftEyes);

  // 肩膀与大衣领
  fillRoundRect(ctx, cx - 165, cy + 125, 330, 260, 72, '#1c2b3a');
  polygon(
    ctx,
    [
      [cx - 56, cy + 125],
      [cx, cy + 215],
      [cx + 56, cy + 125],
    ],
    '#0f1722',
  );
  // 脖颈
  fillRoundRect(ctx, cx - 28, cy + 72, 56, 64, 16, '#dcb497');
  // 头发轮廓
  fillEllipse(ctx, cx, cy - 22 + headTiltY, 102, 114, '#181c26');
  // 脸庞
  fillEllipse(ctx, cx, cy + 4 + headTiltY, 84, 102, '#e8c2a5');
  // 刘海
  polygon(
    ctx,
    [
      [cx - 88, cy - 16 + headTiltY],
      [cx - 66, cy - 102 + headTiltY],
      [cx + 8, cy - 114 + headTiltY],
      [cx + 76, cy - 88 + headTiltY],
      [cx + 88, cy - 10 + headTiltY],
      [cx + 42, cy - 52 + headTiltY],
      [cx - 12, cy - 38 + headTiltY],
      [cx - 56, cy - 48 + headTiltY],
    ],
    '#181c26',
  );

  // 眉毛与眼部：从低垂目光（t<1.15）平滑抬眼直视镜头并停顿（Clause 1！）
  const eyeY = cy - 4 + headTiltY;
  const pupilY = lerp(6, -1, liftEyes);
  const lidOpen = lerp(0.45, 1.0, liftEyes);
  line(ctx, cx - 50, eyeY - 24, cx - 18, eyeY - 26, '#181c26', 4.5);
  line(ctx, cx + 18, eyeY - 26, cx + 50, eyeY - 24, '#181c26', 4.5);
  fillEllipse(ctx, cx - 34, eyeY, 13, 10 * lidOpen, '#f8fafc');
  fillEllipse(ctx, cx + 34, eyeY, 13, 10 * lidOpen, '#f8fafc');
  fillEllipse(ctx, cx - 34, eyeY + pupilY, 7, 7 * lidOpen, '#0f172a');
  fillEllipse(ctx, cx + 34, eyeY + pupilY, 7, 7 * lidOpen, '#0f172a');
  if (liftEyes > 0.4) {
    fillCircle(ctx, cx - 31, eyeY + pupilY - 2, 2.4, '#ffffff');
    fillCircle(ctx, cx + 37, eyeY + pupilY - 2, 2.4, '#ffffff');
  }

  // 金属细圆框眼镜
  strokeCircle(ctx, cx - 34, eyeY, 27, '#94a3b8', 3);
  strokeCircle(ctx, cx + 34, eyeY, 27, '#94a3b8', 3);
  line(ctx, cx - 7, eyeY, cx + 7, eyeY, '#94a3b8', 3);

  // 鼻影与平静微启嘴角
  line(ctx, cx, eyeY + 12, cx + 2, eyeY + 32, '#ba8f73', 2.6);
  line(ctx, cx - 14, eyeY + 56, cx + 14, eyeY + 56, '#8b4a4a', 4);

  // Clause 3：窗外一道醒目冷蓝白光柱从右向左掠过面部与眼镜反光！
  if (coldSweep > 0.01 && coldSweep < 0.99) {
    const beamX = lerp(x + w + 140, x - 140, coldSweep);
    const beamGrad = linearGradient(ctx, beamX - 130, y, beamX + 130, y + 120, [
      [0, 'rgba(56,189,248,0)'],
      [0.45, 'rgba(125,211,252,0.52)'],
      [0.55, 'rgba(240,249,255,0.68)'],
      [1, 'rgba(56,189,248,0)'],
    ]);
    ctx.fillStyle = beamGrad;
    ctx.fillRect(x - 100, y - 100, w + 200, h + 200);
  }

  ctx.restore();

  // 取景器四角标线（随推近略收紧，辅助呈现镜头前推变化）
  const pad = lerp(22, 34, dollyIn);
  const cornerLen = 22;
  const col = 'rgba(255,255,255,0.45)';
  line(ctx, x + pad, y + pad, x + pad + cornerLen, y + pad, col, 2.5);
  line(ctx, x + pad, y + pad, x + pad, y + pad + cornerLen, col, 2.5);
  line(ctx, x + w - pad, y + pad, x + w - pad - cornerLen, y + pad, col, 2.5);
  line(ctx, x + w - pad, y + pad, x + w - pad, y + pad + cornerLen, col, 2.5);
  line(ctx, x + pad, y + h - pad, x + pad + cornerLen, y + h - pad, col, 2.5);
  line(ctx, x + pad, y + h - pad, x + pad, y + h - pad - cornerLen, col, 2.5);
  line(ctx, x + w - pad, y + h - pad, x + w - pad - cornerLen, y + h - pad, col, 2.5);
  line(ctx, x + w - pad, y + h - pad, x + w - pad, y + h - pad - cornerLen, col, 2.5);

  text(ctx, `CAM ZOOM ${zoom.toFixed(2)}×`, x + w - 26, y + h - 22, {
    size: 15,
    weight: 700,
    family: FONT_MONO,
    color: 'rgba(226,232,240,0.72)',
    align: 'right',
  });

  ctx.restore();
}

// 场景 2（变体）：暗室控制台交互演示 —— 实演：1 手指轻触屏幕 -> 2 画面急速拉远 -> 3 暖色光环展开
function drawConsoleScene(ctx, x, y, w, h, t) {
  const tapP = tween(t, 1.15, 2.25, ease.outBack);
  const pullBack = tween(t, 2.8, 4.45, ease.outQuart);
  const ringExpand = tween(t, 4.5, 5.9, ease.outCubic);

  const zoom = lerp(1.42, 0.96, pullBack);

  ctx.save();
  roundRectPath(ctx, x, y, w, h, 24);
  ctx.clip();

  ctx.save();
  ctx.translate(x + w * 0.5, y + h * 0.5);
  ctx.scale(zoom, zoom);
  ctx.translate(-(x + w * 0.5), -(y + h * 0.5));

  ctx.fillStyle = linearGradient(ctx, x, y, x, y + h, [
    [0, '#0a0f18'],
    [1, '#151c2c'],
  ]);
  ctx.fillRect(x - 120, y - 120, w + 240, h + 240);

  // 周围控制台仪表板（拉远后完整显现！）
  const cx = x + w * 0.5;
  const cy = y + h * 0.5;
  strokeRoundRect(ctx, x + 28, y + 60, w - 56, h - 120, 22, 'rgba(148,163,184,0.22)', 2);
  for (let i = 0; i < 4; i++) {
    fillRoundRect(ctx, x + 52 + i * 144, y + 86, 122, 64, 12, '#131d2f');
    strokeRoundRect(ctx, x + 52 + i * 144, y + 86, 122, 64, 12, 'rgba(56,189,248,0.3)', 1.5);
    fillRoundRect(ctx, x + 68 + i * 144, y + 114, 72, 12, 5, 'rgba(56,189,248,0.5)');
  }

  // 中央玻璃触控面板
  fillRoundRect(ctx, cx - 150, cy - 110, 300, 220, 24, '#0f1b2e');
  strokeRoundRect(ctx, cx - 150, cy - 110, 300, 220, 24, tapP > 0.6 ? '#f59e0b' : '#38bdf8', 3);
  fillCircle(ctx, cx, cy, 42, hexAlpha(tapP > 0.6 ? '#f59e0b' : '#38bdf8', 0.25));
  strokeCircle(ctx, cx, cy, 24, tapP > 0.6 ? '#fbbf24' : '#7dd3fc', 3);

  // Clause 1：机械/人手轮廓从右下伸入轻触面板中央并点亮波纹
  const handX = lerp(cx + 210, cx + 12, clamp(tapP, 0, 1));
  const handY = lerp(cy + 220, cy + 16, clamp(tapP, 0, 1));
  line(ctx, handX + 120, handY + 130, handX + 18, handY + 24, '#cbd5e1', 26);
  fillCircle(ctx, handX, handY, 16, '#f8fafc');
  if (tapP > 0.72) {
    const rTap = (tapP - 0.72) * 140;
    strokeCircle(ctx, cx, cy, 26 + rTap, hexAlpha('#fbbf24', Math.max(0, 1 - rTap / 50)), 4);
  }

  // Clause 3：多层暖色光环从中心向外铺满展开
  if (ringExpand > 0.02) {
    for (let k = 0; k < 4; k++) {
      const rr = (ringExpand * 360) - k * 68;
      if (rr > 10) {
        strokeCircle(ctx, cx, cy, rr, hexAlpha(k % 2 === 0 ? '#f59e0b' : '#fde047', 0.75 - k * 0.14), 5 - k * 0.7);
      }
    }
    const warmGlow = radialGradient(ctx, cx, cy, 20, 290 * ringExpand, [
      [0, 'rgba(251,191,36,0.34)'],
      [1, 'rgba(251,191,36,0)'],
    ]);
    ctx.fillStyle = warmGlow;
    ctx.fillRect(x - 100, y - 100, w + 200, h + 200);
  }

  ctx.restore();

  text(ctx, `CAM ZOOM ${zoom.toFixed(2)}×`, x + w - 26, y + h - 22, {
    size: 15,
    weight: 700,
    family: FONT_MONO,
    color: 'rgba(226,232,240,0.72)',
    align: 'right',
  });

  ctx.restore();
}

export function draw(ctx, t, width, height, params) {
  const shotPrompt = pickText(params, '片中镜头指令', '人物抬眼停顿｜镜头缓缓前推｜窗外冷光掠过');
  const sceneName = pickText(params, '画面场景', '夜班地铁窗边特写');
  const barTitle = pickText(params, '核验标签', '片中镜头指令 · 逐句核验');
  const conclusion = pickText(params, '核验结论', '三项动作与运镜按序兑现');

  const clauses = splitClauses(shotPrompt, ['人物抬眼停顿', '镜头缓缓前推', '窗外冷光掠过']);
  const useConsole = hasAny(`${shotPrompt} ${sceneName}`, ['手指', '屏幕', '拉远', '光环', '控制台']);

  // 整体暗底
  ctx.fillStyle = '#090c12';
  ctx.fillRect(0, 0, width, height);

  // 当前激活/已完成的短语索引
  const activeIdx = t < 1.1 ? -1 : t < 2.8 ? 0 : t < 4.5 ? 1 : t < 5.9 ? 2 : 3;
  const lime = '#bef264';
  const limeDark = '#1a2e05';
  const checkGreen = '#34d399';

  // 1. 顶部高对比「片中指令核验条」（核心剪法视觉区：与可复制剪辑提示词明确区分）
  const barEnter = tween(t, 0.0, 0.75, ease.outCubic);
  const barX = 28;
  const barY = lerp(42, 74, barEnter);
  const barW = width - 56; // 664
  const barH = 224;

  fillRoundRect(ctx, barX, barY, barW, barH, 22, '#131924');
  strokeRoundRect(ctx, barX, barY, barW, barH, 22, activeIdx >= 0 ? hexAlpha(lime, 0.85) : 'rgba(255,255,255,0.16)', 2.5);

  // 顶栏小标题 + 命中计数
  pill(ctx, barTitle, barX + 18, barY + 34, {
    size: 16,
    weight: 900,
    family: FONT_SANS,
    bg: lime,
    fg: '#0c1117',
    padX: 14,
    padY: 5,
  });
  const doneCount = activeIdx < 0 ? 0 : Math.min(3, activeIdx + (t >= 5.9 ? 0 : 0));
  const verifiedNum = t < 2.8 ? (t >= 1.1 ? 1 : 0) : t < 4.5 ? 2 : 3;
  text(ctx, t >= 5.9 ? '✓ 3/3 全部命中' : `核验进度 ${verifiedNum}/3`, barX + barW - 18, barY + 34, {
    size: 17,
    weight: 800,
    family: FONT_MONO,
    color: t >= 5.9 ? checkGreen : lime,
    align: 'right',
    baseline: 'middle',
  });

  // 三段逐句点亮的指令胶囊（大号高对比中文，手机端 390px 也能一秒读清！）
  const rowH = 44;
  for (let i = 0; i < 3; i++) {
    const ry = barY + 64 + i * (rowH + 8);
    const isNow = activeIdx === i;
    const isDone = activeIdx > i;

    const bgCol = isNow ? lime : isDone ? 'rgba(52,211,153,0.16)' : 'rgba(255,255,255,0.06)';
    const bdCol = isNow ? '#ecfccb' : isDone ? checkGreen : 'rgba(255,255,255,0.12)';
    const fgCol = isNow ? limeDark : isDone ? '#ecfdf5' : 'rgba(226,232,240,0.72)';

    fillRoundRect(ctx, barX + 18, ry, barW - 36, rowH, 11, bgCol);
    strokeRoundRect(ctx, barX + 18, ry, barW - 36, rowH, 11, bdCol, isNow ? 2.5 : 1.2);

    // 序号/状态图标
    const tagTxt = isDone ? '✓' : `0${i + 1}`;
    fillCircle(ctx, barX + 42, ry + rowH / 2, 13, isNow ? '#1a2e05' : isDone ? checkGreen : 'rgba(255,255,255,0.14)');
    text(ctx, tagTxt, barX + 42, ry + rowH / 2 + 1, {
      size: 14,
      weight: 900,
      family: FONT_MONO,
      color: isNow ? lime : isDone ? '#06281e' : '#cbd5e1',
      align: 'center',
      baseline: 'middle',
    });

    // 指令短语正文
    text(ctx, clauses[i], barX + 68, ry + rowH / 2 + 1, {
      size: 23,
      weight: isNow ? 900 : 700,
      color: fgCol,
      baseline: 'middle',
      maxWidth: barW - 180,
    });

    // 右侧状态词
    const stTxt = isNow ? '正在实演' : isDone ? '已核实' : '待触发';
    text(ctx, stTxt, barX + barW - 32, ry + rowH / 2 + 1, {
      size: 15,
      weight: 800,
      family: FONT_MONO,
      color: isNow ? limeDark : isDone ? checkGreen : 'rgba(148,163,184,0.55)',
      align: 'right',
      baseline: 'middle',
    });
  }

  // 2. 下方主视口：实际演出每一句镜头指令的原创动态成片
  const vpX = 28;
  const vpY = 322;
  const vpW = width - 56;
  const vpH = 742;

  if (useConsole) {
    drawConsoleScene(ctx, vpX, vpY, vpW, vpH, t);
  } else {
    drawSubwayCinemaScene(ctx, vpX, vpY, vpW, vpH, t);
  }
  strokeRoundRect(
    ctx,
    vpX,
    vpY,
    vpW,
    vpH,
    24,
    activeIdx >= 0 && activeIdx < 3 ? hexAlpha(lime, 0.72) : 'rgba(255,255,255,0.16)',
    2.5,
  );

  // 成片左上角克制场景标
  pill(ctx, `成片画面 · ${sceneName}`, vpX + 18, vpY + 34, {
    size: 16,
    weight: 700,
    family: FONT_SANS,
    bg: 'rgba(9,12,18,0.74)',
    fg: '#e2e8f0',
    padX: 14,
    padY: 6,
  });

  // 3. 底部验货收束栏
  const footY = height - 182;
  fillRoundRect(ctx, 28, footY, width - 56, 126, 22, 'rgba(15,21,31,0.94)');
  strokeRoundRect(ctx, 28, footY, width - 56, 126, 22, hexAlpha(t >= 5.9 ? checkGreen : lime, 0.55), 2);

  const footSub =
    activeIdx < 0
      ? '顶部亮出镜头指令，准备边看边验'
      : activeIdx < 3
        ? `当前核对第 ${activeIdx + 1} 句：${clauses[activeIdx]}`
        : `核验完成 · ${conclusion}`;
  text(ctx, t >= 5.9 ? 'VERIFIED · 逐句对齐' : 'LIVE CHECK · 边看边核对', 54, footY + 34, {
    size: 16,
    weight: 800,
    family: FONT_MONO,
    color: t >= 5.9 ? checkGreen : lime,
  });
  text(ctx, footSub, width / 2, footY + 84, {
    size: 29,
    weight: 900,
    color: '#ffffff',
    align: 'center',
    baseline: 'middle',
    maxWidth: width - 108,
  });
}
