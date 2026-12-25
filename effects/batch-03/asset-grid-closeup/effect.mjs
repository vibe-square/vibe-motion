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
  const { bg, bgBottom, body, trim, accent, accentBright, visor, seamColor } = palette;
  ctx.save();
  roundRectPath(ctx, x, y, w, h, 16);
  ctx.clip();

  // 影棚中性灰暖纸底色
  ctx.fillStyle = linearGradient(ctx, x, y, x, y + h, [
    [0, bg],
    [1, bgBottom],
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
    fillCircle(ctx, 0, 95, 4.5, accentBright);
    // 肩部条纹
    fillRoundRect(ctx, -72, 74, 22, 12, 4, accent);
    fillRoundRect(ctx, 50, 74, 22, 12, 4, accent);
    // 颈环
    fillRoundRect(ctx, -24, 34, 48, 28, 10, '#334155');
    // 耳侧信号模块
    fillRoundRect(ctx, -74, -36, 18, 44, 7, trim);
    fillRoundRect(ctx, 56, -36, 18, 44, 7, trim);
    fillCircle(ctx, -65, -14, 6, accent);
    fillCircle(ctx, 65, -14, 6, accent);
    fillCircle(ctx, -65, -14, 2.5, accentBright);
    fillCircle(ctx, 65, -14, 2.5, accentBright);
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
    // 1. 侧视图（明显 90° 右向轮廓：凸起面罩、显著耳侧信号灯焦点、背部背包轮廓）
    fillRoundRect(ctx, -84, 62, 48, 108, 14, trim);
    fillRoundRect(ctx, -46, 54, 102, 130, 32, body);
    fillRoundRect(ctx, -24, 76, 54, 14, 5, accent);
    fillRoundRect(ctx, -18, 34, 42, 26, 10, '#334155');
    fillRoundRect(ctx, -54, -84, 114, 122, 44, body);
    fillRoundRect(ctx, 16, -46, 48, 44, 16, visor);
    fillCircle(ctx, 44, -24, 5.5, '#ffffff');
    // 核心核验细节：耳侧大型信号灯模块（中心严格位于局部 (-14, -18)）
    fillCircle(ctx, -14, -18, 25, trim);
    strokeCircle(ctx, -14, -18, 19, '#e2e8f0', 2.5);
    fillCircle(ctx, -14, -18, 13 + pulse * 1.4, accent);
    fillCircle(ctx, -14, -18, 6, accentBright);
    line(ctx, -18, -84, -34, -118, trim, 5);
    fillCircle(ctx, -34, -120, 7, accent);
  } else if (angleIdx === 2) {
    // 2. 背视图（完整背部结构：无面罩、核心肩部反光条与竖向中缝严格位于局部 (0, 77)！）
    fillRoundRect(ctx, -78, 56, 156, 128, 36, body);
    // 清晰肩部横向反光灯条（y=66..88，中心 y=77）
    fillRoundRect(ctx, -66, 66, 132, 22, 7, accent);
    fillRoundRect(ctx, -56, 72, 112, 6, 3, accentBright);
    // 中央竖向接缝线与双侧定位铆钉（贯穿肩条中点 (0, 77)）
    line(ctx, 0, 58, 0, 178, seamColor, 4.2);
    fillCircle(ctx, -10, 77, 3.2, seamColor);
    fillCircle(ctx, 10, 77, 3.2, seamColor);
    // 背部电池包模块
    fillRoundRect(ctx, -46, 98, 92, 72, 14, trim);
    for (let k = 0; k < 3; k++) {
      fillRoundRect(ctx, -32, 110 + k * 17, 64, 8, 4, k === 0 ? accent : 'rgba(255,255,255,0.28)');
    }
    // 颈后护甲
    fillRoundRect(ctx, -24, 34, 48, 24, 8, '#334155');
    // 头部背面（无眼部面罩，改为后脑通风散热条）
    fillRoundRect(ctx, -60, -86, 120, 124, 46, body);
    fillRoundRect(ctx, -34, -38, 68, 10, 4, trim);
    fillRoundRect(ctx, -26, -20, 52, 10, 4, trim);
    line(ctx, -26, -86, -34, -118, trim, 5);
    fillCircle(ctx, -34, -120, 7, accent);
  } else {
    // 3. 全身标准站姿（完整头-躯干-四肢-脚底投影比例）
    fillEllipse(ctx, 0, 124, 54, 11, 'rgba(15,23,42,0.18)');
    fillRoundRect(ctx, -34, 44, 24, 76, 10, trim);
    fillRoundRect(ctx, 10, 44, 24, 76, 10, trim);
    fillRoundRect(ctx, -40, 104, 34, 18, 7, body);
    fillRoundRect(ctx, 6, 104, 34, 18, 7, body);
    fillRoundRect(ctx, -64, -16, 20, 68, 9, trim);
    fillRoundRect(ctx, 44, -16, 20, 68, 9, trim);
    fillRoundRect(ctx, -42, -22, 84, 74, 20, body);
    fillRoundRect(ctx, -20, -6, 40, 28, 7, trim);
    fillCircle(ctx, 0, 8, 7, accent);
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

  // 根据文案语义与锁定视角决定真实配色，确保画面局部颜色与字幕描述 100% 对应：
  // 默认「机甲信使 K-09」（橙色信号灯）使用炭灰机身 + 鲜明橙色 #f97316；
  // 变体「巡检机甲 R-02」（背部青蓝肩条）使用冷钢蓝机身 + 青蓝反光条 #06b6d4
  const isCyanVariant =
    /青|蓝|巡检|R-02/i.test(`${subject} ${detailNote}`) ||
    (targetIdx === 2 && !/橙|红/.test(detailNote));
  const palette = isCyanVariant
    ? {
        bg: '#dce9f2',
        bgBottom: '#c6d8e6',
        body: '#1e3f5a',
        trim: '#366080',
        accent: '#06b6d4',
        accentBright: '#cffafe',
        visor: '#0f172a',
        seamColor: '#0b1724',
      }
    : {
        bg: '#efe9de',
        bgBottom: '#dbd3c5',
        body: '#242b38',
        trim: '#475569',
        accent: '#f97316',
        accentBright: '#ffedd5',
        visor: '#0f172a',
        seamColor: '#111827',
      };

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

  // 使用与 drawAssetAngle 完全一致的局部坐标映射计算焦点，确保标圈像素级命中真实细节：
  // 侧视 (idx=1)：耳侧信号灯 (-14, -18)；背视 (idx=2)：背部横向肩条与中缝交点 (0, 77)；
  // 正视 (idx=0)：胸前能源核心 (0, 95)；全身 (idx=3)：躯干核心 (0, 8)
  const tgt = cellRect(targetIdx);
  const cellScale = Math.min(tgt.w / 240, tgt.h / 310);
  const focusLocal =
    targetIdx === 1
      ? { x: -14, y: -18 }
      : targetIdx === 2
        ? { x: 0, y: 77 }
        : targetIdx === 0
          ? { x: 0, y: 95 }
          : { x: 0, y: 8 };
  const focusX = tgt.x + tgt.w * 0.5 + focusLocal.x * cellScale;
  const focusY = tgt.y + tgt.h * 0.52 + focusLocal.y * cellScale;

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

  // 锁定目标细节的脉冲准星圈（位于推近焦点处，白底描边保证深浅色背景均清晰可见）
  if (reticleP > 0.05) {
    const ringR = lerp(48, 30, zoomP) + Math.sin(t * 7) * 2.5;
    strokeCircle(ctx, focusX, focusY, ringR, 'rgba(15,23,42,0.75)', 6 / camScale + 2.5);
    strokeCircle(ctx, focusX, focusY, ringR, '#ffffff', 3.5 / camScale + 1.6);
    strokeCircle(ctx, focusX, focusY, ringR, palette.accent, 2 / camScale + 1.0);
    strokeCircle(ctx, focusX, focusY, ringR + 9, hexAlpha(palette.accent, 0.45), 2 / camScale + 0.8);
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
