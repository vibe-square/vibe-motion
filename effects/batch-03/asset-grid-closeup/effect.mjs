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
  roundRectPath,
  strokeCircle,
  strokeRoundRect,
  text,
} from '../../shared/draw.mjs';
import { clamp, ease, hashString, lerp, pickText, ramp, tween } from '../../shared/math.mjs';

function splitFour(raw, fallback) {
  const arr = String(raw ?? '')
    .split(/\s*[｜|、,，]\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
  while (arr.length < 4) arr.push(fallback[arr.length] || `视角 ${arr.length + 1}`);
  return arr.slice(0, 4);
}

// 原创多角度主体绘制（真正区分 0:正视, 1:侧视, 2:背视, 3:全身 四种不同视角！）
function drawAssetAngle(ctx, x, y, w, h, angleIdx, palette, t) {
  const { bg, body, trim, accent, visor } = palette;
  ctx.save();
  roundRectPath(ctx, x, y, w, h, 16);
  ctx.clip();

  // 影棚中性灰暖纸底色
  ctx.fillStyle = linearGradient(ctx, x, y, x, y + h, [
    [0, bg],
    [1, '#d8d3c8'],
  ]);
  ctx.fillRect(x, y, w, h);

  // 摄影棚极淡垂直中轴线
  line(ctx, x + w / 2, y + 20, x + w / 2, y + h - 20, 'rgba(20,24,33,0.06)', 1);

  const cx = x + w * 0.5;
  const cy = y + h * 0.52;
  const s = Math.min(w / 240, h / 310);
  const pulse = 0.5 + 0.5 * Math.sin(t * 4.2);

  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(s, s);

  if (angleIdx === 0) {
    // 0. 正视图（半身特写：对称头盔/护目镜/胸章/双耳信号灯）
    fillRoundRect(ctx, -78, 56, 156, 128, 36, body);
    fillRoundRect(ctx, -28, 72, 56, 46, 10, trim);
    fillCircle(ctx, 0, 95, 11, accent);
    // 肩部条纹
    fillRoundRect(ctx, -72, 74, 22, 12, 4, accent);
    fillRoundRect(ctx, 50, 74, 22, 12, 4, accent);
    // 颈环
    fillRoundRect(ctx, -24, 34, 48, 28, 10, '#334155');
    // 耳侧信号模块
    fillRoundRect(ctx, -74, -36, 18, 44, 7, trim);
    fillRoundRect(ctx, 56, -36, 18, 44, 7, trim);
    fillCircle(ctx, -65, -14, 5.5, accent);
    fillCircle(ctx, 65, -14, 5.5, accent);
    // 头部外壳
    fillRoundRect(ctx, -60, -86, 120, 124, 46, body);
    // 护目镜面罩
    fillRoundRect(ctx, -44, -44, 88, 44, 18, visor);
    fillCircle(ctx, -18, -22, 6, '#ffffff');
    fillCircle(ctx, 18, -22, 6, '#ffffff');
    // 天线
    line(ctx, 28, -86, 36, -118, trim, 5);
    fillCircle(ctx, 36, -120, 7, accent);
  } else if (angleIdx === 1) {
    // 1. 侧视图（明显 90° 右向轮廓：凸起面罩、显著耳侧橙色信号灯焦点、背部背包轮廓！）
    // 背包凸起在左后侧
    fillRoundRect(ctx, -84, 62, 48, 108, 14, trim);
    // 侧身躯干
    fillRoundRect(ctx, -46, 54, 102, 130, 32, body);
    fillRoundRect(ctx, -24, 76, 54, 14, 5, accent);
    // 颈环
    fillRoundRect(ctx, -18, 34, 42, 26, 10, '#334155');
    // 侧面头部轮廓（右侧突出面罩）
    fillRoundRect(ctx, -54, -84, 114, 122, 44, body);
    fillRoundRect(ctx, 16, -46, 48, 44, 16, visor);
    fillCircle(ctx, 44, -24, 5.5, '#ffffff');
    // 核心核验细节：耳侧大型信号灯模块（居中偏左，推近特写超清晰！）
    fillCircle(ctx, -14, -18, 24, trim);
    strokeCircle(ctx, -14, -18, 18, '#e2e8f0', 2.5);
    fillCircle(ctx, -14, -18, 10 + pulse * 1.4, accent);
    fillCircle(ctx, -14, -18, 4.5, '#fffbeb');
    // 侧面后倾天线
    line(ctx, -18, -84, -34, -118, trim, 5);
    fillCircle(ctx, -34, -120, 7, accent);
  } else if (angleIdx === 2) {
    // 2. 背视图（完整背部结构：无面罩、核心肩部反光条接缝 + 能源背包！）
    fillRoundRect(ctx, -78, 56, 156, 128, 36, body);
    // 核心核验细节：背部横向高亮反光条与中央接缝
    fillRoundRect(ctx, -64, 66, 128, 18, 6, accent);
    line(ctx, 0, 62, 0, 178, '#0f172a', 3);
    // 背部电池包模块
    fillRoundRect(ctx, -46, 94, 92, 74, 14, trim);
    for (let k = 0; k < 3; k++) {
      fillRoundRect(ctx, -32, 108 + k * 18, 64, 9, 4, k === 0 ? accent : 'rgba(255,255,255,0.28)');
    }
    // 颈后护甲
    fillRoundRect(ctx, -24, 34, 48, 26, 8, '#334155');
    // 头部背面（无眼部面罩，改为后脑通风散热条）
    fillRoundRect(ctx, -60, -86, 120, 124, 46, body);
    fillRoundRect(ctx, -34, -38, 68, 10, 4, trim);
    fillRoundRect(ctx, -26, -20, 52, 10, 4, trim);
    line(ctx, -26, -86, -34, -118, trim, 5);
    fillCircle(ctx, -34, -120, 7, accent);
  } else {
    // 3. 全身标准站姿（完整头-躯干-四肢-脚底投影比例）
    fillEllipse(ctx, 0, 124, 54, 11, 'rgba(15,23,42,0.18)');
    // 双腿与靴子
    fillRoundRect(ctx, -34, 44, 24, 76, 10, trim);
    fillRoundRect(ctx, 10, 44, 24, 76, 10, trim);
    fillRoundRect(ctx, -40, 104, 34, 18, 7, body);
    fillRoundRect(ctx, 6, 104, 34, 18, 7, body);
    // 双臂
    fillRoundRect(ctx, -64, -16, 20, 68, 9, trim);
    fillRoundRect(ctx, 44, -16, 20, 68, 9, trim);
    // 躯干
    fillRoundRect(ctx, -42, -22, 84, 74, 20, body);
    fillRoundRect(ctx, -20, -6, 40, 28, 7, trim);
    fillCircle(ctx, 0, 8, 7, accent);
    // 头部
    fillRoundRect(ctx, -36, -98, 72, 74, 28, body);
    fillRoundRect(ctx, -26, -72, 52, 26, 11, visor);
    fillCircle(ctx, -10, -59, 4, '#ffffff');
    fillCircle(ctx, 10, -59, 4, '#ffffff');
    line(ctx, 16, -98, 22, -118, trim, 3.5);
    fillCircle(ctx, 22, -120, 4.5, accent);
  }

  ctx.restore();
  ctx.restore();
}

export function draw(ctx, t, width, height, params) {
  const subject = pickText(params, '主体名称', '机甲信使 K-09');
  const labels = splitFour(pickText(params, '四格视角', '正视｜侧视｜背视｜全身'), [
    '正视',
    '侧视',
    '背视',
    '全身',
  ]);
  const targetSlotLabel = pickText(params, '锁定格位', '侧视');
  const detailNote = pickText(params, '锁定差异', '耳侧橙色信号灯一致');

  // 确定锁定哪一格（默认第 2 格侧视，或按变量名精确匹配到对应格位！）
  let targetIdx = labels.findIndex((lb) => lb.includes(targetSlotLabel) || targetSlotLabel.includes(lb));
  if (targetIdx < 0) targetIdx = 1;

  const seed = hashString(`${subject}|${targetSlotLabel}`);
  const isAlt = seed % 2 === 1;
  const palette = isAlt
    ? { bg: '#e3ebf2', body: '#1e3a5f', trim: '#3b5c82', accent: '#f43f5e', visor: '#0f172a' }
    : { bg: '#ebe6dc', body: '#232936', trim: '#475569', accent: '#f97316', visor: '#0ea5e9' };

  // 舞台基础暗底
  ctx.fillStyle = '#11151d';
  ctx.fillRect(0, 0, width, height);

  // 四个阶段进度：
  // 0..1.25s 单幅正面大图
  // 1.25..2.55s 缩入并展开 2x2 对齐网格
  // 2.75..3.55s 锁定目标格并平滑推近特写 (2.05x)
  // 5.15..5.95s 平滑拉回完整 2x2 网格
  const gridExpand = tween(t, 1.25, 2.35, ease.inOutCubic);
  const zoomIn = tween(t, 2.85, 3.65, ease.inOutCubic);
  const zoomOut = tween(t, 5.1, 5.85, ease.inOutCubic);
  const zoomP = clamp(zoomIn - zoomOut, 0, 1);
  const reticleP = tween(t, 2.55, 2.95, ease.outBack) * (1 - zoomOut * 0.55);

  // 2x2 网格区域定义（留出顶部标题栏和底部解说栏）
  const stageX = 36;
  const stageY = 204;
  const stageW = width - 72; // 648
  const stageH = 836;
  const gap = 16;
  const cellW = (stageW - gap) / 2; // 316
  const cellH = (stageH - gap) / 2; // 410

  const cellRect = (idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    return {
      x: stageX + col * (cellW + gap),
      y: stageY + row * (cellH + gap),
      w: cellW,
      h: cellH,
    };
  };

  // 计算推近目标格的焦点坐标（侧视聚焦耳侧信号灯，背视聚焦肩部反光条）
  const tgt = cellRect(targetIdx);
  const focusRelX = targetIdx === 1 ? 0.45 : 0.5;
  const focusRelY = targetIdx === 1 ? 0.47 : targetIdx === 2 ? 0.67 : 0.46;
  const focusX = tgt.x + tgt.w * focusRelX;
  const focusY = tgt.y + tgt.h * focusRelY;

  const camScale = lerp(1, 2.02, zoomP);
  const stageCenterX = stageX + stageW / 2;
  const stageCenterY = stageY + stageH / 2;

  // 裁剪在主舞台区内做推近/拉回变换，绝不遮盖顶部栏与底部字幕！
  ctx.save();
  roundRectPath(ctx, stageX - 4, stageY - 4, stageW + 8, stageH + 8, 22);
  ctx.clip();

  ctx.save();
  ctx.translate(stageCenterX, stageCenterY);
  ctx.scale(camScale, camScale);
  ctx.translate(-lerp(stageCenterX, focusX, zoomP), -lerp(stageCenterY, focusY, zoomP));

  // 第 0 格：从居中单幅大图平滑缩回左上格
  const singleW = 460;
  const singleH = 600;
  const singleX = stageX + (stageW - singleW) / 2;
  const singleY = stageY + (stageH - singleH) / 2;
  const r0 = cellRect(0);
  const c0x = lerp(singleX, r0.x, gridExpand);
  const c0y = lerp(singleY, r0.y, gridExpand);
  const c0w = lerp(singleW, r0.w, gridExpand);
  const c0h = lerp(singleH, r0.h, gridExpand);

  // 先绘其余 3 格（随 gridExpand 依次显现）
  if (gridExpand > 0.05) {
    for (let i = 1; i < 4; i++) {
      const r = cellRect(i);
      const localP = clamp((gridExpand - i * 0.14) / 0.55, 0, 1);
      if (localP <= 0.01) continue;
      const dimOthers = zoomP * (i === targetIdx ? 0 : 0.55);
      ctx.save();
      ctx.globalAlpha = ease.outCubic(localP) * (1 - dimOthers);
      drawAssetAngle(ctx, r.x, r.y, r.w, r.h, i, palette, t);
      strokeRoundRect(
        ctx,
        r.x,
        r.y,
        r.w,
        r.h,
        16,
        i === targetIdx && reticleP > 0.1 ? palette.accent : 'rgba(255,255,255,0.2)',
        i === targetIdx && reticleP > 0.1 ? 3.5 : 1.5,
      );
      pill(ctx, `0${i + 1} ${labels[i]}`, r.x + 14, r.y + 28, {
        size: 16,
        weight: 800,
        family: FONT_SANS,
        bg: i === targetIdx && reticleP > 0.1 ? palette.accent : 'rgba(17,21,29,0.82)',
        fg: '#ffffff',
        padX: 12,
        padY: 5,
      });
      ctx.restore();
    }
  }

  // 绘第 0 格
  ctx.save();
  ctx.globalAlpha = 1 - zoomP * (targetIdx === 0 ? 0 : 0.55);
  drawAssetAngle(ctx, c0x, c0y, c0w, c0h, 0, palette, t);
  strokeRoundRect(
    ctx,
    c0x,
    c0y,
    c0w,
    c0h,
    16,
    targetIdx === 0 && reticleP > 0.1 ? palette.accent : 'rgba(255,255,255,0.24)',
    2,
  );
  pill(ctx, gridExpand < 0.4 ? `主视图 · ${labels[0]}` : `01 ${labels[0]}`, c0x + 16, c0y + 30, {
    size: 17,
    weight: 800,
    family: FONT_SANS,
    bg: 'rgba(17,21,29,0.84)',
    fg: '#ffffff',
    padX: 14,
    padY: 6,
  });
  ctx.restore();

  // 网格展开后的水平比例对齐标尺（证明四格头身/眼线对齐）
  if (gridExpand > 0.85 && zoomP < 0.4) {
    const guideA = (1 - zoomP / 0.4) * 0.42;
    ctx.save();
    ctx.setLineDash([7, 7]);
    line(ctx, stageX, stageY + cellH * 0.46, stageX + stageW, stageY + cellH * 0.46, hexAlpha(palette.accent, guideA), 1.6);
    line(ctx, stageX, stageY + cellH * 0.68, stageX + stageW, stageY + cellH * 0.68, hexAlpha('#38bdf8', guideA), 1.6);
    ctx.restore();
  }

  // 锁定目标细节的脉冲准星圈（位于推近焦点处）
  if (reticleP > 0.05) {
    const ringR = lerp(48, 30, zoomP) + Math.sin(t * 7) * 2.5;
    strokeCircle(ctx, focusX, focusY, ringR, palette.accent, 3 / camScale + 1.5);
    strokeCircle(ctx, focusX, focusY, ringR + 8, hexAlpha(palette.accent, 0.35), 2 / camScale + 0.8);
    // 十字瞄准短刻线
    const tick = 10;
    line(ctx, focusX - ringR - tick, focusY, focusX - ringR + 4, focusY, palette.accent, 2.5);
    line(ctx, focusX + ringR - 4, focusY, focusX + ringR + tick, focusY, palette.accent, 2.5);
  }

  ctx.restore();

  // 推近特写时的局部放大提示浮条（画在舞台裁剪内、不随画面放大变形，清晰可读！）
  if (zoomP > 0.45) {
    const badgeA = clamp((zoomP - 0.45) / 0.35, 0, 1);
    ctx.save();
    ctx.globalAlpha = badgeA;
    fillRoundRect(ctx, stageX + 20, stageY + stageH - 96, stageW - 40, 74, 16, 'rgba(15,20,30,0.92)');
    strokeRoundRect(ctx, stageX + 20, stageY + stageH - 96, stageW - 40, 74, 16, palette.accent, 2.5);
    pill(ctx, `2.0× 特写 · ${labels[targetIdx]}`, stageX + 36, stageY + stageH - 59, {
      size: 16,
      weight: 800,
      family: FONT_MONO,
      bg: palette.accent,
      fg: '#ffffff',
      padX: 12,
      padY: 5,
    });
    text(ctx, detailNote, stageX + stageW - 38, stageY + stageH - 59, {
      size: 22,
      weight: 900,
      color: '#f8fafc',
      align: 'right',
      baseline: 'middle',
      maxWidth: 365,
    });
    ctx.restore();
  }

  ctx.restore();

  // 顶部标题与结构栏
  pill(ctx, '同主体 2×2 资产矩阵', 36, 94, {
    size: 19,
    weight: 800,
    family: FONT_SANS,
    bg: hexAlpha(palette.accent, 0.2),
    fg: palette.accent,
    padX: 15,
    padY: 7,
  });
  const modeTxt =
    t < 1.3 ? '01 单幅立象' : t < 2.85 ? '02 四格对齐' : t < 5.15 ? `03 推近 ${labels[targetIdx]}` : '04 拉回全局';
  text(ctx, modeTxt, width - 36, 94, {
    size: 19,
    weight: 700,
    family: FONT_MONO,
    color: '#cbd5e1',
    align: 'right',
    baseline: 'middle',
    maxWidth: 250,
  });
  text(ctx, subject, 36, 156, {
    size: 40,
    weight: 900,
    color: '#f8fafc',
    maxWidth: width - 72,
  });

  // 底部同步解说区
  const footY = height - 186;
  fillRoundRect(ctx, 36, footY, width - 72, 130, 22, 'rgba(17,22,32,0.94)');
  strokeRoundRect(ctx, 36, footY, width - 72, 130, 22, hexAlpha(palette.accent, 0.45), 1.8);

  const subTitle =
    t < 1.3
      ? `先立住「${subject}」单幅正面特征`
      : t < 2.85
        ? `拼成 2×2 四角网格，眼线与肩线一目了然`
        : t < 5.15
          ? `锁定「${labels[targetIdx]}」推近核验：${detailNote}`
          : `拉回完整四格，保留已核验标记`;
  text(ctx, subTitle, width / 2, footY + 52, {
    size: 27,
    weight: 900,
    color: '#fde047',
    align: 'center',
    baseline: 'middle',
    maxWidth: width - 112,
  });

  // 底部四视角小胶囊状态条
  const chipW = (width - 136) / 4;
  for (let i = 0; i < 4; i++) {
    const cx = 54 + i * (chipW + 10);
    const active = i === targetIdx && t >= 2.6;
    fillRoundRect(ctx, cx, footY + 84, chipW, 30, 8, active ? palette.accent : 'rgba(255,255,255,0.08)');
    text(ctx, labels[i], cx + chipW / 2, footY + 99, {
      size: 16,
      weight: 800,
      color: active ? '#ffffff' : 'rgba(226,232,240,0.68)',
      align: 'center',
      baseline: 'middle',
      maxWidth: chipW - 10,
    });
  }
}
