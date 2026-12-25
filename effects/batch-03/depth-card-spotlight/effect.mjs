import {
  FONT_MONO,
  FONT_SANS,
  fillRoundRect,
  font,
  hexAlpha,
  line,
  linearGradient,
  pill,
  polygon,
  radialGradient,
  strokeRoundRect,
  text,
} from '../../shared/draw.mjs';
import { clamp, ease, hashString, lerp, pickText, ramp, tween } from '../../shared/math.mjs';

function splitItems(raw, fallback) {
  const arr = String(raw ?? '')
    .split(/\s*[｜|、,，]\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
  while (arr.length < 3) arr.push(fallback[arr.length] || `选项 ${arr.length + 1}`);
  return arr.slice(0, 3);
}

// 简单可靠的 3D 透视投影：把世界坐标 (wx, wy, wz) 投射到 720x1280 屏幕
// wx: 左右(-1..1), wy: 高度(向上为正), wz: 纵深(0 在前景, 正值远离镜头)
function makeCamera(w, h, camX, camY, camYaw) {
  const fov = 840;
  const horizonY = h * 0.35;
  const cosY = Math.cos(camYaw);
  const sinY = Math.sin(camYaw);

  return function project(wx, wy, wz) {
    const dx = wx - camX;
    const dy = wy - camY;
    const dz = wz + 3.05;
    const rx = dx * cosY - dz * sinY;
    const rz = Math.max(0.45, dx * sinY + dz * cosY);
    const scale = fov / rz;
    return {
      x: w * 0.5 + rx * scale,
      y: horizonY - dy * scale,
      scale,
      z: rz,
    };
  };
}

function drawQuad(ctx, pts, fill, stroke = null, lw = 1.5) {
  polygon(
    ctx,
    pts.map((p) => [p.x, p.y]),
    fill,
    stroke,
    lw,
  );
}

// 在 3D 空间立起一块带立体厚度、投影与正面的实体立牌
function drawStandingCard(ctx, proj, opts) {
  const {
    cx,
    baseY,
    cz,
    cardW,
    cardH,
    thickness = 0.08,
    tilt = 0,
    faceFill,
    sideFill,
    topFill,
    borderColor,
    shadowAlpha = 0.28,
    alpha = 1,
    drawFace,
  } = opts;

  const halfW = cardW / 2;
  const topOffsetZ = Math.sin(tilt) * cardH;
  const effH = Math.cos(tilt) * cardH;

  // 1. 地面投影（沿左后方向投射，增强立体悬浮与落地感）
  const shBack = Math.max(0.28, cardH * 0.62);
  const sBL = proj(cx - halfW - 0.05, baseY, cz + 0.02);
  const sBR = proj(cx + halfW + 0.06, baseY, cz + 0.02);
  const sTR = proj(cx + halfW + 0.28, baseY, cz + shBack + 0.14);
  const sTL = proj(cx - halfW + 0.14, baseY, cz + shBack + 0.14);

  ctx.save();
  ctx.globalAlpha = clamp(alpha, 0, 1);

  const shGrad = linearGradient(ctx, sBL.x, sBL.y, sTL.x, sTL.y, [
    [0, `rgba(18,22,33,${shadowAlpha})`],
    [1, 'rgba(18,22,33,0)'],
  ]);
  drawQuad(ctx, [sBL, sBR, sTR, sTL], shGrad);

  // 正面四角与背面四角
  const fBL = proj(cx - halfW, baseY, cz);
  const fBR = proj(cx + halfW, baseY, cz);
  const fTR = proj(cx + halfW, baseY + effH, cz + topOffsetZ);
  const fTL = proj(cx - halfW, baseY + effH, cz + topOffsetZ);

  const bBL = proj(cx - halfW, baseY, cz + thickness);
  const bBR = proj(cx + halfW, baseY, cz + thickness);
  const bTR = proj(cx + halfW, baseY + effH, cz + topOffsetZ + thickness);
  const bTL = proj(cx - halfW, baseY + effH, cz + topOffsetZ + thickness);

  // 2. 顶边厚度面 & 侧边厚度面（按镜头相对位置选择可见侧面）
  drawQuad(ctx, [fTL, fTR, bTR, bTL], topFill);
  if (bBR.x > fBR.x) {
    drawQuad(ctx, [fBR, bBR, bTR, fTR], sideFill);
  } else {
    drawQuad(ctx, [bBL, fBL, fTL, bTL], sideFill);
  }

  // 3. 正面卡片
  drawQuad(ctx, [fBL, fBR, fTR, fTL], faceFill, borderColor, 2);

  // 4. 用仿射矩阵把 2D 卡片内容贴合到透视正面
  if (drawFace) {
    const pxW = Math.hypot(fBR.x - fBL.x, fBR.y - fBL.y);
    const pxH = Math.hypot(fTL.x - fBL.x, fTL.y - fBL.y);
    if (pxW > 18 && pxH > 18) {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(fTL.x, fTL.y);
      ctx.lineTo(fTR.x, fTR.y);
      ctx.lineTo(fBR.x, fBR.y);
      ctx.lineTo(fBL.x, fBL.y);
      ctx.closePath();
      ctx.clip();

      // 使用顶边/左边构建 2D 仿射变换（在适度透视下非常锐利且无模糊）
      const ux = (fTR.x - fTL.x) / pxW;
      const uy = (fTR.y - fTL.y) / pxW;
      const vx = (fBL.x - fTL.x) / pxH;
      const vy = (fBL.y - fTL.y) / pxH;
      ctx.transform(ux, uy, vx, vy, fTL.x, fTL.y);
      drawFace(pxW, pxH);
      ctx.restore();
    }
  }

  ctx.restore();
}

export function draw(ctx, t, width, height, params) {
  const trackLabel = pickText(params, '轨道标签', '年度旗舰模型盘点');
  const bgItems = splitItems(pickText(params, '背景选项', '旧版引擎 A｜轻量模型 B｜开源方案 C'), [
    '旧版引擎 A',
    '轻量模型 B',
    '开源方案 C',
  ]);
  const heroName = pickText(params, '主角名称', '星轨 2.6');
  const dateTag = pickText(params, '节点标签', '12月16日');
  const heroHighlight = pickText(params, '核心亮点', '多镜叙事更稳');

  // 根据变量哈希切换配色倾向（确保默认与变体在整体氛围与点缀色上也有清晰差别）
  const seed = hashString(`${trackLabel}|${heroName}`);
  const isAltPalette = seed % 2 === 1;
  const accent = isAltPalette ? '#2563eb' : '#d94826';
  const accentDark = isAltPalette ? '#1d4ed8' : '#a83217';
  const accentSoft = isAltPalette ? '#dbeafe' : '#fde8e1';
  const bgTop = isAltPalette ? '#e9eef6' : '#f2ede4';
  const bgMid = isAltPalette ? '#dde5f1' : '#e6dfd3';
  const bgBot = isAltPalette ? '#cfd9e8' : '#d7cec0';
  const ink = '#141821';
  const mutedInk = '#525b6c';

  // 关键时间节拍
  const bgEnter = ramp(t, 0.0, 0.9, ease.outCubic);
  const heroRise = tween(t, 1.55, 2.85, ease.outBack);
  const heroSettle = tween(t, 1.55, 3.05, ease.outCubic);
  const bgRecede = tween(t, 1.5, 2.9, ease.inOutCubic);
  const parallaxPhase = tween(t, 3.0, 5.4, ease.inOutSine);
  const stampPop = tween(t, 3.25, 3.95, ease.outBack);
  const settleBreath = Math.sin(t * 1.4) * 0.012;

  // 相机轨道：先略向右扫过背景队列，再随主角升起做左右视差横移（清晰展现前后景相对位移）
  const camX =
    lerp(-0.28, 0.08, ramp(t, 0, 1.5, ease.inOutSine)) +
    Math.sin(parallaxPhase * Math.PI * 1.5) * 0.34 * tween(t, 2.8, 3.5, ease.outCubic) +
    settleBreath;
  const camY = lerp(0.86, 0.66, heroSettle);
  const camYaw = lerp(0.06, -0.05, parallaxPhase) * 0.7;

  const proj = makeCamera(width, height, camX, camY, camYaw);

  // 1. 工作室柔光渐变背景
  const wallGrad = linearGradient(ctx, 0, 0, 0, height, [
    [0, bgTop],
    [0.52, bgMid],
    [1, bgBot],
  ]);
  ctx.fillStyle = wallGrad;
  ctx.fillRect(0, 0, width, height);

  // 顶部柔光灯晕
  const studioGlow = radialGradient(ctx, width * 0.52, height * 0.28, 40, width * 0.85, [
    [0, 'rgba(255,255,255,0.68)'],
    [0.6, 'rgba(255,255,255,0.16)'],
    [1, 'rgba(255,255,255,0)'],
  ]);
  ctx.fillStyle = studioGlow;
  ctx.fillRect(0, 0, width, height);

  // 2. 透视台面与网格线（真实 3D 投影地平线）
  const tableY = -0.78;
  const tFL = proj(-3.2, tableY, -0.4);
  const tFR = proj(3.2, tableY, -0.4);
  const tBR = proj(3.8, tableY, 4.4);
  const tBL = proj(-3.8, tableY, 4.4);
  const floorGrad = linearGradient(ctx, 0, tBL.y, 0, height, [
    [0, isAltPalette ? '#dce4f0' : '#e4ddd0'],
    [0.45, isAltPalette ? '#eef2f9' : '#f6f2eb'],
    [1, isAltPalette ? '#cfd8e7' : '#d6cdc0'],
  ]);
  drawQuad(ctx, [tFL, tFR, tBR, tBL], floorGrad);

  // 台面透视参考线
  ctx.save();
  for (let gx = -2.4; gx <= 2.41; gx += 0.6) {
    const p1 = proj(gx, tableY, -0.2);
    const p2 = proj(gx, tableY, 4.0);
    line(ctx, p1.x, p1.y, p2.x, p2.y, 'rgba(20,24,33,0.06)', 1.2);
  }
  for (let gz = 0.0; gz <= 3.8; gz += 0.55) {
    const p1 = proj(-2.8, tableY, gz);
    const p2 = proj(2.8, tableY, gz);
    line(ctx, p1.x, p1.y, p2.x, p2.y, 'rgba(20,24,33,0.06)', 1.2);
  }
  ctx.restore();

  // 3. 标志性透视彩色长条轨道（远景带 + 前景槽）
  const bandZ1 = lerp(1.18, 1.48, bgRecede);
  const bandZ2 = bandZ1 + 0.54;
  const rFL = proj(-2.7, tableY + 0.004, bandZ1);
  const rFR = proj(2.7, tableY + 0.004, bandZ1);
  const rBR = proj(2.9, tableY + 0.004, bandZ2);
  const rBL = proj(-2.9, tableY + 0.004, bandZ2);
  drawQuad(
    ctx,
    [rFL, rFR, rBR, rBL],
    linearGradient(ctx, rFL.x, rFL.y, rBR.x, rBR.y, [
      [0, accent],
      [1, accentDark],
    ]),
  );

  // 前景凹槽导轨线（预告主角升起槽位）
  const slotL = proj(-1.45, tableY + 0.006, 0.34);
  const slotR = proj(1.45, tableY + 0.006, 0.34);
  line(ctx, slotL.x, slotL.y, slotR.x, slotR.y, hexAlpha(ink, 0.24), 5);
  line(ctx, slotL.x, slotL.y + 3, slotR.x, slotR.y + 3, 'rgba(255,255,255,0.6)', 2);

  // 4. 顶部主题栏（清晰、克制、不抢 3D 舞台）
  pill(ctx, '3D 纵深主次切换', 44, 92, {
    size: 20,
    weight: 700,
    family: FONT_SANS,
    bg: hexAlpha(ink, 0.08),
    fg: ink,
    padX: 16,
    padY: 8,
  });
  text(ctx, `STAGE ${heroSettle < 0.5 ? '01 · 背景铺排' : '02 · 主角前置'}`, width - 44, 92, {
    size: 18,
    weight: 600,
    family: FONT_MONO,
    color: mutedInk,
    align: 'right',
    baseline: 'middle',
    maxWidth: 260,
  });
  text(ctx, trackLabel, 44, 152, {
    size: 42,
    weight: 900,
    color: ink,
    maxWidth: width - 88,
  });
  line(ctx, 44, 178, 44 + 136, 178, accent, 5);

  // 5. 后景 3 张背景选项卡（放在略抬高的后景台阶上，退景后顶部与名称仍清晰可见，与前景主卡形成真实前后遮挡）
  const bgBaseZ = lerp(1.38, 1.82, bgRecede);
  const bgStepY = tableY + 0.24;
  const bgXs = [-1.02, 0.02, 1.04];
  const bgOrder = camX > 0 ? [0, 1, 2] : [2, 1, 0];

  // 后景略抬高的展示台边沿（增强阶梯景深感）
  const pedFL = proj(-2.4, bgStepY, bgBaseZ - 0.14);
  const pedFR = proj(2.4, bgStepY, bgBaseZ - 0.14);
  const pedBL = proj(-2.4, tableY, bgBaseZ - 0.14);
  const pedBR = proj(2.4, tableY, bgBaseZ - 0.14);
  drawQuad(ctx, [pedBL, pedBR, pedFR, pedFL], hexAlpha(ink, 0.08));

  for (const i of bgOrder) {
    const stagger = ramp(t, i * 0.14, 0.65, ease.outBack);
    const cardH = 1.18 * clamp(stagger, 0.05, 1.04);
    const zPos = bgBaseZ + i * 0.06;
    const dimMix = bgRecede * 0.32;
    const bgFace = isAltPalette
      ? `rgb(${Math.round(lerp(249, 224, dimMix))}, ${Math.round(lerp(251, 230, dimMix))}, ${Math.round(lerp(255, 240, dimMix))})`
      : `rgb(${Math.round(lerp(252, 228, dimMix))}, ${Math.round(lerp(250, 223, dimMix))}, ${Math.round(lerp(246, 216, dimMix))})`;

    drawStandingCard(ctx, proj, {
      cx: bgXs[i],
      baseY: bgStepY,
      cz: zPos,
      cardW: 0.9,
      cardH,
      thickness: 0.08,
      tilt: -0.05,
      faceFill: bgFace,
      sideFill: '#b8c0ce',
      topFill: '#eef1f6',
      borderColor: hexAlpha(ink, lerp(0.22, 0.12, bgRecede)),
      shadowAlpha: lerp(0.26, 0.15, bgRecede),
      alpha: bgEnter * lerp(1, 0.78, bgRecede),
      drawFace: (pw, ph) => {
        // 顶部编号 + 选项名偏上排布，确保前景主卡升起后仍能认出后排参照
        fillRoundRect(ctx, pw * 0.08, ph * 0.08, pw * 0.34, ph * 0.13, 6, hexAlpha(ink, 0.09));
        text(ctx, `0${i + 1}`, pw * 0.25, ph * 0.145, {
          size: Math.max(12, pw * 0.11),
          weight: 700,
          family: FONT_MONO,
          color: mutedInk,
          align: 'center',
          baseline: 'middle',
        });
        text(ctx, bgItems[i], pw * 0.5, ph * 0.34, {
          size: Math.max(16, pw * 0.19),
          weight: 900,
          color: hexAlpha(ink, lerp(0.95, 0.7, bgRecede)),
          align: 'center',
          baseline: 'middle',
          maxWidth: pw * 0.84,
        });
        fillRoundRect(ctx, pw * 0.14, ph * 0.54, pw * 0.72, Math.max(4, ph * 0.035), 4, hexAlpha(ink, 0.12));
        fillRoundRect(ctx, pw * 0.14, ph * 0.65, pw * 0.48, Math.max(4, ph * 0.035), 4, hexAlpha(ink, 0.09));
      },
    });
  }

  // 6. 轨道上压字标语（处于后景与前景之间，形成层次夹心）
  const stripMid = proj(0.0, tableY + 0.01, bandZ1 + 0.26);
  if (bgEnter > 0.2) {
    text(ctx, '参照背景队列 · 按序退景', stripMid.x, stripMid.y, {
      size: 20,
      weight: 800,
      color: 'rgba(255,255,255,0.92)',
      align: 'center',
      baseline: 'middle',
      alpha: bgEnter * lerp(0.95, 0.65, bgRecede),
      maxWidth: 420,
    });
  }

  // 7. 前景主角大卡 + 立体节点标签徽标（先画主卡，再画更靠前的右上方节点立牌，杜绝遮挡文字）
  if (t >= 1.45) {
    const liftT = clamp(heroRise, 0, 1.05);
    const heroZ = lerp(0.84, 0.26, clamp(heroSettle, 0, 1));
    const heroBaseY = lerp(tableY - 0.58, tableY - 0.06, clamp(liftT, 0, 1.04));
    const heroH = 1.04 * clamp(heroSettle * 1.15, 0.2, 1);

    // 7a. 主角前景大卡
    drawStandingCard(ctx, proj, {
      cx: -0.06,
      baseY: heroBaseY,
      cz: heroZ,
      cardW: 1.72,
      cardH: heroH,
      thickness: 0.12,
      tilt: -0.05,
      faceFill: '#ffffff',
      sideFill: '#c7cfdc',
      topFill: '#ffffff',
      borderColor: hexAlpha(accent, 0.92),
      shadowAlpha: 0.4 * clamp(heroSettle, 0, 1),
      alpha: clamp((t - 1.45) / 0.25, 0, 1),
      drawFace: (pw, ph) => {
        fillRoundRect(ctx, 0, 0, Math.max(12, pw * 0.04), ph, 0, accent);

        fillRoundRect(ctx, pw * 0.09, ph * 0.11, pw * 0.34, ph * 0.16, 999, accentSoft);
        text(ctx, '今日主角', pw * 0.26, ph * 0.19, {
          size: Math.max(15, pw * 0.056),
          weight: 800,
          color: accentDark,
          align: 'center',
          baseline: 'middle',
          maxWidth: pw * 0.3,
        });

        text(ctx, 'Z-FRONT', pw * 0.93, ph * 0.19, {
          size: Math.max(12, pw * 0.042),
          weight: 700,
          family: FONT_MONO,
          color: mutedInk,
          align: 'right',
          baseline: 'middle',
        });

        text(ctx, heroName, pw * 0.09, ph * 0.5, {
          size: Math.max(32, pw * 0.155),
          weight: 900,
          color: ink,
          baseline: 'middle',
          maxWidth: pw * 0.84,
        });

        if (stampPop > 0.02) {
          const popScale = clamp(stampPop, 0, 1.05);
          const barW = pw * 0.82 * clamp(popScale, 0.1, 1);
          fillRoundRect(ctx, pw * 0.09, ph * 0.7, barW, ph * 0.21, 10, ink);
          text(ctx, heroHighlight, pw * 0.13, ph * 0.805, {
            size: Math.max(17, pw * 0.068),
            weight: 800,
            color: '#ffffff',
            baseline: 'middle',
            alpha: clamp(popScale, 0, 1),
            maxWidth: pw * 0.74,
          });
        }
      },
    });

    // 7b. 右上方错前升起的立体节点标签立牌（绘制在主卡之上，完整可读且进一步强化三层景深）
    const badgeRise = tween(t, 1.85, 2.95, ease.outBack);
    drawStandingCard(ctx, proj, {
      cx: 0.56,
      baseY: lerp(tableY + 0.35, heroBaseY + heroH - 0.16, clamp(badgeRise, 0, 1.04)),
      cz: heroZ - 0.14,
      cardW: 0.64,
      cardH: 0.28,
      thickness: 0.07,
      tilt: -0.04,
      faceFill: accent,
      sideFill: accentDark,
      topFill: hexAlpha(accent, 0.88),
      borderColor: 'rgba(255,255,255,0.72)',
      shadowAlpha: 0.22 * clamp(badgeRise, 0, 1),
      alpha: clamp(badgeRise * 1.3, 0, 1),
      drawFace: (pw, ph) => {
        text(ctx, dateTag, pw * 0.5, ph * 0.52, {
          size: Math.max(16, pw * 0.22),
          weight: 900,
          color: '#ffffff',
          align: 'center',
          baseline: 'middle',
          maxWidth: pw * 0.86,
        });
      },
    });
  }

  // 8. 底部深度图解条（直观标出后景→前景的空间映射，保证手机端一秒读懂）
  const footY = height - 186;
  fillRoundRect(ctx, 40, footY, width - 80, 134, 22, 'rgba(20,24,33,0.92)');
  strokeRoundRect(ctx, 40, footY, width - 80, 134, 22, 'rgba(255,255,255,0.12)', 1.5);

  // 景深条
  const barX = 72;
  const barY = footY + 46;
  const barW = width - 144;
  fillRoundRect(ctx, barX, barY, barW, 10, 5, 'rgba(255,255,255,0.14)');
  const activeW = barW * lerp(0.28, 0.92, clamp(heroSettle, 0, 1));
  fillRoundRect(ctx, barX, barY, activeW, 10, 5, accent);

  text(ctx, '后景参照（保留顺序）', barX, barY - 14, {
    size: 18,
    weight: 600,
    color: 'rgba(255,255,255,0.65)',
  });
  text(ctx, `前景主焦：${heroName}`, barX + barW, barY - 14, {
    size: 18,
    weight: 800,
    color: '#ffffff',
    align: 'right',
    maxWidth: 320,
  });

  const caption =
    t < 1.6
      ? `先立起 ${bgItems.length} 个背景参照：${bgItems.join(' / ')}`
      : t < 3.2
        ? `旧选项退景，${heroName}（${dateTag}）升至前景`
        : `镜头微移产生前后视差，锁定重点：${heroHighlight}`;
  text(ctx, caption, width / 2, footY + 98, {
    size: 24,
    weight: 800,
    color: '#f8fafc',
    align: 'center',
    baseline: 'middle',
    maxWidth: width - 124,
  });
}
