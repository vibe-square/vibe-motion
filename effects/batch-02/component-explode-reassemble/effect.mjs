import {
  clamp,
  ease,
  lerp,
  ramp,
  tween,
  pickText,
  parsePercent,
  hasAny,
} from '../../shared/math.mjs';
import {
  FONT_SANS,
  FONT_MONO,
  fillRoundRect,
  strokeRoundRect,
  fillCircle,
  line,
  linearGradient,
  radialGradient,
  text,
  hexAlpha,
  pill,
  drawVignette,
} from '../../shared/draw.mjs';

/**
 * 拆解成分再重组（9:16 竖屏 · 720×1280 · 30fps · 6.8s）
 *   0.00–1.20s  100% 复合块紧贴一体立住中央
 *   1.20–2.45s  四层按精确厚度比例竖向拉开成爆炸视图，右侧亮出角色与占比
 *   2.45–4.15s  单独高亮占比最大的瓶颈层，其余三层退后衬托
 *   4.15–5.35s  四层平滑扣合重组为一体，保留内部色带边界
 *   5.35–6.80s  底部守恒求和式与结论卡停稳 1.45s 供阅读
 */
export const DURATION = 6.8;

const DEFAULT_PARAMS = {
  整体对象: '单次 AI Agent 上下文构成（示意）',
  总量标签: '4,200 Token · 100%',
  四层构成: '系统指令 14%｜历史对话 31%｜检索资料 42%｜本轮问答 13%',
  重点大头: '检索资料',
};

function parseLayers(raw, fallback) {
  const parts = String(raw || '')
    .split(/[｜|；;，,]/)
    .map((s) => s.trim())
    .filter(Boolean);
  const items = [0, 1, 2, 3].map((i) => {
    const str = parts[i] || fallback[i];
    const pct = Math.round(clamp(parsePercent(str, 0.25), 0.06, 0.72) * 100);
    const label = str.replace(/\s*\d+(?:\.\d+)?\s*%/g, '').trim() || `组件 ${i + 1}`;
    return { label, pct };
  });
  // 严格保证四项占比之和为 100%
  const sum = items.reduce((acc, it) => acc + it.pct, 0);
  if (sum > 0 && sum !== 100) {
    let acc = 0;
    for (let i = 0; i < 3; i++) {
      items[i].pct = Math.max(8, Math.round((items[i].pct / sum) * 100));
      acc += items[i].pct;
    }
    items[3].pct = Math.max(8, 100 - acc);
  }
  return items;
}

function buildModel(params) {
  const title = pickText(params, '整体对象', DEFAULT_PARAMS.整体对象);
  const totalLabel = pickText(params, '总量标签', DEFAULT_PARAMS.总量标签);
  const focusKey = pickText(params, '重点大头', DEFAULT_PARAMS.重点大头);
  const layers = parseLayers(pickText(params, '四层构成', DEFAULT_PARAMS.四层构成), [
    '系统指令 14%',
    '历史对话 31%',
    '检索资料 42%',
    '本轮问答 13%',
  ]);

  let focusIdx = layers.findIndex((l) => l.label.includes(focusKey) || focusKey.includes(l.label));
  if (focusIdx < 0) {
    focusIdx = layers.reduce((best, cur, idx) => (cur.pct > layers[best].pct ? idx : best), 0);
  }

  const isWeb = hasAny(`${title} ${totalLabel} ${focusKey}`, ['Web', '首屏', '渲染', 'JS', 'ms', 'HTML', 'DNS']);
  const roles = isWeb
    ? ['网络握手建连', '构建 DOM 骨架', '主线程阻塞大头', '图层光栅合成']
    : ['固定规则提示', '多轮会话累积', '冗余片段占大头', '当前输入与回复'];

  const colors = isWeb
    ? ['#60B6FF', '#45D9C4', '#FF785A', '#B794FF']
    : ['#4FD1E8', '#9C8CFF', '#FF9F4A', '#44E5B5'];

  const palette = isWeb
    ? {
        bgTop: '#110D1A',
        bgBot: '#07060C',
        cardBg: 'rgba(245, 240, 255, 0.044)',
        cardStroke: 'rgba(185, 170, 255, 0.16)',
        ink: '#F6F3FA',
        muted: 'rgba(220, 214, 238, 0.62)',
        accent: '#FF785A',
      }
    : {
        bgTop: '#0A121C',
        bgBot: '#060A11',
        cardBg: 'rgba(235, 245, 255, 0.042)',
        cardStroke: 'rgba(148, 204, 255, 0.16)',
        ink: '#F2F7FB',
        muted: 'rgba(205, 224, 242, 0.62)',
        accent: '#FF9F4A',
      };

  return {
    title,
    totalLabel,
    layers: layers.map((l, idx) => ({ ...l, role: roles[idx], color: colors[idx] })),
    focusIdx,
    palette,
  };
}

function drawPhaseStrip(ctx, t, pal) {
  const steps = [
    { num: '01', label: '完整一体', start: 0, end: 1.2 },
    { num: '02', label: '爆炸拆解', start: 1.2, end: 4.15 },
    { num: '03', label: '扣合重组', start: 4.15, end: DURATION },
  ];
  const x0 = 56;
  const totalW = 608;
  const gap = 12;
  const itemW = (totalW - gap * 2) / 3;
  const y = 162;
  const h = 36;

  steps.forEach((step, idx) => {
    const sx = x0 + idx * (itemW + gap);
    const active = t >= step.start && t < step.end;
    const done = t >= step.end;
    fillRoundRect(
      ctx,
      sx,
      y,
      itemW,
      h,
      10,
      active ? hexAlpha(pal.accent, 0.16) : done ? 'rgba(255,255,255,0.06)' : 'rgba(255,255,255,0.025)',
    );
    strokeRoundRect(
      ctx,
      sx,
      y,
      itemW,
      h,
      10,
      active ? hexAlpha(pal.accent, 0.72) : done ? 'rgba(255,255,255,0.18)' : 'rgba(255,255,255,0.08)',
      active ? 1.8 : 1,
    );
    text(ctx, step.num, sx + 14, y + h / 2 + 1, {
      size: 16,
      weight: 700,
      family: FONT_MONO,
      color: active ? pal.accent : pal.muted,
      baseline: 'middle',
      maxWidth: 32,
    });
    text(ctx, step.label, sx + 44, y + h / 2 + 1, {
      size: 17,
      weight: active ? 700 : 600,
      color: active ? pal.ink : pal.muted,
      baseline: 'middle',
      maxWidth: itemW - 56,
    });
  });
}

export function draw(ctx, t, width, height, params = {}) {
  const m = buildModel(params);
  const pal = m.palette;

  ctx.save();
  ctx.scale(width / 720, height / 1280);

  // 1. 背景
  ctx.fillStyle = linearGradient(ctx, 0, 0, 0, 1280, [
    [0, pal.bgTop],
    [1, pal.bgBot],
  ]);
  ctx.fillRect(0, 0, 720, 1280);

  ctx.fillStyle = radialGradient(ctx, 360, 540, 20, 480, [
    [0, hexAlpha(pal.accent, 0.1)],
    [1, 'rgba(0,0,0,0)'],
  ]);
  ctx.fillRect(0, 0, 720, 1280);

  // 2. 顶部标题区
  const headIn = 0.42 + 0.58 * ramp(t, 0, 0.35, ease.outCubic);
  pill(ctx, '结构动画 · 拆解重组', 56, 68, {
    size: 16,
    weight: 700,
    family: FONT_SANS,
    bg: hexAlpha(pal.accent, 0.16),
    fg: pal.accent,
    stroke: hexAlpha(pal.accent, 0.48),
    padX: 14,
    padY: 7,
    alpha: headIn,
  });
  text(ctx, m.totalLabel, 664, 68, {
    size: 16,
    weight: 700,
    family: FONT_MONO,
    color: pal.muted,
    align: 'right',
    baseline: 'middle',
    maxWidth: 210,
    alpha: headIn,
  });
  text(ctx, m.title, 56, 122, {
    size: 31,
    weight: 800,
    color: pal.ink,
    baseline: 'middle',
    maxWidth: 608,
    alpha: headIn,
  });
  drawPhaseStrip(ctx, t, pal);

  // 3. 主拆合舞台卡片（y = 216..918）
  const cardX = 56;
  const cardY = 216;
  const cardW = 608;
  const cardH = 702;
  fillRoundRect(ctx, cardX, cardY, cardW, cardH, 24, pal.cardBg);
  strokeRoundRect(ctx, cardX, cardY, cardW, cardH, 24, pal.cardStroke, 1.5);

  // 拆开与扣合核心进度（0 = 紧贴一体，1 = 完全拉开爆炸视图）
  const explodeOpen = tween(t, 1.2, 2.3, ease.inOutCubic);
  const reassembleClose = tween(t, 4.15, 5.2, ease.inOutCubic);
  const explodeAmount = explodeOpen * (1 - reassembleClose);

  // 瓶颈聚焦：2.45..4.15 突出最大层，扣合后全部清晰呈现
  const spotIn = tween(t, 2.45, 2.95, ease.outCubic);
  const spotOut = tween(t, 4.15, 4.75, ease.inOutCubic);
  const spotlight = spotIn * (1 - spotOut);

  // 重组完成标记（扣合后不再变回盲黑盒，而是保留清晰内部分层色彩！）
  const anatomyLearned = ramp(t, 1.5, 0.6, ease.outCubic);

  // 卡片顶部实时说明
  let hint = `整体黑盒态：总计 ${m.totalLabel}，看不清内部构成`;
  if (t >= 1.2 && t < 2.45) hint = '竖向拉开爆炸拆解：厚度严格对应真实占比';
  else if (t >= 2.45 && t < 4.15) hint = `瓶颈锁定：「${m.layers[m.focusIdx].label}」独占 ${m.layers[m.focusIdx].pct}%`;
  else if (t >= 4.15) hint = '扣合回整体：保留分层边界，一眼记清大头在哪';
  text(ctx, hint, cardX + 24, cardY + 34, {
    size: 18,
    weight: 700,
    color: t >= 2.45 ? pal.accent : pal.muted,
    baseline: 'middle',
    maxWidth: cardW - 48,
  });

  // 左侧垂直总量支架（紧贴态高度 = 380px，爆炸态总高度 = 380 + 3*44 = 512px，始终垂直居中在舞台内！）
  const totalSolidH = 380;
  const gapPx = 44 * explodeAmount;
  const stackedTotalH = totalSolidH + gapPx * 3;
  const stageCenterY = cardY + 372;
  const startY = stageCenterY - stackedTotalH / 2;

  // 复合块水平位置：一体态居中宽 280px，拆开态微左移至 x = 114（宽 224px）腾出右侧充足说明区（x = 368..642）！
  // 重组后保持居中清晰透视（或留在左侧并保留右侧图例对应线，更利于一眼对照！）
  // 决定：一体态居中 -> 拆开左移并展开右侧标注 -> 扣合时仍保留清晰引导线指向右侧 4 条紧凑图例！
  const leftShift = explodeOpen; // 拆开后固定在左，右侧永远有清晰标注对应，零闪烁跳动！
  const blockX = lerp(220, 108, leftShift);
  const blockW = lerp(280, 218, leftShift);

  // 左侧大括号（100% 总量守恒尺，随拆开态柔和退后、扣合态重新亮起！）
  const braceAlpha = lerp(0.85, 0.32, explodeAmount);
  const braceX = blockX - 22;
  line(ctx, braceX, startY + 2, braceX, startY + stackedTotalH - 2, hexAlpha(pal.ink, 0.45 * braceAlpha), 2);
  line(ctx, braceX, startY + 2, braceX + 8, startY + 2, hexAlpha(pal.ink, 0.45 * braceAlpha), 2);
  line(ctx, braceX, startY + stackedTotalH - 2, braceX + 8, startY + stackedTotalH - 2, hexAlpha(pal.ink, 0.45 * braceAlpha), 2);

  // 外包整体轮廓（在一体态与扣合完成态清晰包住 4 层！）
  const shellAlpha = 1 - explodeAmount;
  if (shellAlpha > 0.05) {
    strokeRoundRect(
      ctx,
      blockX - 6,
      startY - 6,
      blockW + 12,
      stackedTotalH + 12,
      20,
      hexAlpha(pal.ink, 0.48 * shellAlpha),
      2,
    );
  }

  // 逐层绘制 4 个组件（保持每层厚度严格 = pct/100 * 380px！）
  const pulse = 0.5 + 0.5 * Math.sin(t * 4.0);
  let curY = startY;
  const layerRects = m.layers.map((layer, idx) => {
    const lh = (layer.pct / 100) * totalSolidH;
    const rect = { ...layer, idx, x: blockX, y: curY, w: blockW, h: lh };
    curY += lh + gapPx;
    return rect;
  });

  // 右侧说明区固定 4 行均匀槽位（y = cardY + 132..616），保证即使某层占比只有 13%（49px 高），右侧卡片也绝不重叠！
  const rightX = 368;
  const rightW = 270;
  const labelSlotH = 98;
  const labelGap = 18;
  const labelStartY = cardY + 136;

  layerRects.forEach((lr, idx) => {
    const isFocus = idx === m.focusIdx;
    const dimFactor = isFocus ? 1 : lerp(1, 0.3, spotlight);
    const cornerR = lerp(idx === 0 || idx === 3 ? 12 : 3, 12, explodeAmount);

    // 拆开前呈现偏暗灰蓝的“黑盒外观”，拆开后亮出清晰彩色成分并永久记住
    const fillAlpha = lerp(0.28, isFocus ? 0.94 : 0.78, anatomyLearned) * dimFactor;
    const focusGlow = isFocus && (spotlight > 0.2 || reassembleClose > 0.5);

    if (focusGlow) {
      fillRoundRect(
        ctx,
        lr.x - 5,
        lr.y - 4,
        lr.w + 10,
        lr.h + 8,
        cornerR + 3,
        hexAlpha(lr.color, 0.18 + pulse * 0.08),
      );
    }

    fillRoundRect(ctx, lr.x, lr.y, lr.w, lr.h, cornerR, hexAlpha(lr.color, fillAlpha));
    strokeRoundRect(
      ctx,
      lr.x,
      lr.y,
      lr.w,
      lr.h,
      cornerR,
      isFocus && spotlight > 0.2 ? '#FFFFFF' : hexAlpha('#FFFFFF', 0.38 * dimFactor),
      isFocus && spotlight > 0.2 ? 2.4 : 1.3,
    );

    // 层内文字（高占比层直接写名称+百分比，窄层写紧凑单行）
    const midY = lr.y + lr.h / 2;
    const darkInk = anatomyLearned > 0.45 && dimFactor > 0.6;
    if (lr.h >= 64) {
      text(ctx, lr.label, lr.x + lr.w / 2, midY - 12, {
        size: 19,
        weight: 800,
        color: darkInk ? '#081018' : pal.ink,
        align: 'center',
        baseline: 'middle',
        maxWidth: lr.w - 24,
        alpha: dimFactor,
      });
      text(ctx, `${lr.pct}%`, lr.x + lr.w / 2, midY + 15, {
        size: 22,
        weight: 900,
        family: FONT_MONO,
        color: darkInk ? '#081018' : lr.color,
        align: 'center',
        baseline: 'middle',
        alpha: dimFactor,
      });
    } else {
      text(ctx, `${lr.label} ${lr.pct}%`, lr.x + lr.w / 2, midY + 1, {
        size: 16,
        weight: 800,
        color: darkInk ? '#081018' : pal.ink,
        align: 'center',
        baseline: 'middle',
        maxWidth: lr.w - 18,
        alpha: dimFactor,
      });
    }

    // 右侧独立卡片 + 折线引导线（始终清晰无拥挤！）
    const labelIn = ramp(t, 1.45 + idx * 0.14, 0.42, ease.outCubic);
    if (labelIn > 0.01) {
      const ly = labelStartY + idx * (labelSlotH + labelGap);
      const lMidY = ly + labelSlotH / 2;
      const a = labelIn * dimFactor;

      // 从左侧分层右中点连向右侧卡片左中点的平滑折线
      ctx.save();
      ctx.globalAlpha *= a;
      const p0x = lr.x + lr.w + 4;
      const p0y = midY;
      const p1x = rightX - 18;
      const p1y = lMidY;
      const elbowX = (p0x + p1x) * 0.5;
      ctx.beginPath();
      ctx.moveTo(p0x, p0y);
      ctx.lineTo(elbowX, p0y);
      ctx.lineTo(elbowX, p1y);
      ctx.lineTo(rightX - 2, p1y);
      ctx.strokeStyle = hexAlpha(lr.color, isFocus ? 0.9 : 0.55);
      ctx.lineWidth = isFocus && spotlight > 0.2 ? 2.4 : 1.5;
      ctx.stroke();
      fillCircle(ctx, p0x, p0y, 3.5, lr.color);

      // 右侧成分详情卡
      fillRoundRect(
        ctx,
        rightX,
        ly,
        rightW,
        labelSlotH,
        15,
        isFocus && spotlight > 0.2 ? hexAlpha(lr.color, 0.16) : 'rgba(255,255,255,0.035)',
      );
      strokeRoundRect(
        ctx,
        rightX,
        ly,
        rightW,
        labelSlotH,
        15,
        isFocus && spotlight > 0.2 ? lr.color : hexAlpha(lr.color, 0.42),
        isFocus && spotlight > 0.2 ? 2 : 1.2,
      );

      // 左侧色条
      fillRoundRect(ctx, rightX + 12, ly + 16, 6, labelSlotH - 32, 3, lr.color);

      text(ctx, lr.label, rightX + 28, ly + 31, {
        size: 18,
        weight: 800,
        color: pal.ink,
        baseline: 'middle',
        maxWidth: 158,
      });
      text(ctx, `${lr.pct}%`, rightX + rightW - 16, ly + 31, {
        size: 22,
        weight: 900,
        family: FONT_MONO,
        color: lr.color,
        align: 'right',
        baseline: 'middle',
        maxWidth: 66,
      });
      text(ctx, lr.role, rightX + 28, ly + 68, {
        size: 15,
        weight: 600,
        color: isFocus && spotlight > 0.2 ? pal.ink : pal.muted,
        baseline: 'middle',
        maxWidth: rightW - 44,
      });
      ctx.restore();
    }
  });

  // 初始未拆开时的整体标签（仅在 0..1.35s 显示在黑盒上方）
  const initTagAlpha = 1 - ramp(t, 1.05, 0.35, ease.outCubic);
  if (initTagAlpha > 0.02) {
    pill(ctx, `完整黑盒 · ${m.totalLabel}`, 360, startY - 30, {
      size: 16,
      weight: 800,
      family: FONT_MONO,
      bg: 'rgba(255,255,255,0.08)',
      fg: pal.ink,
      stroke: 'rgba(255,255,255,0.28)',
      align: 'center',
      padX: 16,
      padY: 7,
      alpha: initTagAlpha,
    });
  }

  // 主卡片底部求和守恒条（y = cardY + cardH - 38）
  const sumBarIn = ramp(t, 4.4, 0.5, ease.outCubic);
  if (sumBarIn > 0.01) {
    const eqStr = `${m.layers.map((l) => `${l.pct}%`).join(' + ')} = 100%（厚度守恒）`;
    pill(ctx, eqStr, cardX + cardW / 2, cardY + cardH - 38, {
      size: 15,
      weight: 700,
      family: FONT_MONO,
      bg: 'rgba(255,255,255,0.06)',
      fg: pal.ink,
      stroke: 'rgba(255,255,255,0.18)',
      align: 'center',
      padX: 16,
      padY: 7,
      alpha: sumBarIn,
    });
  }

  // 4. 底部结论卡（y = 940..1224，稳定阅读停顿 1.45s）
  const footY = 940;
  const footH = 282;
  fillRoundRect(ctx, cardX, footY, cardW, footH, 24, pal.cardBg);
  strokeRoundRect(ctx, cardX, footY, cardW, footH, 24, pal.cardStroke, 1.5);

  const fLayer = m.layers[m.focusIdx];
  const fIn = ramp(t, 4.5, 0.55, ease.outCubic);

  // 横向完整比例条（重组后的另一种紧凑复核视角）
  const hBarX = cardX + 24;
  const hBarY = footY + 34;
  const hBarW = cardW - 48;
  const hBarH = 26;
  fillRoundRect(ctx, hBarX, hBarY, hBarW, hBarH, 8, 'rgba(255,255,255,0.08)');
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(hBarX, hBarY, hBarW, hBarH, 8);
  ctx.clip();
  let hx = hBarX;
  m.layers.forEach((l) => {
    const sw = (l.pct / 100) * hBarW * (0.25 + 0.75 * anatomyLearned);
    ctx.fillStyle = l.color;
    ctx.fillRect(hx, hBarY, Math.max(0, sw - 2), hBarH);
    hx += sw;
  });
  ctx.restore();

  text(ctx, `重组全景：${m.totalLabel}`, hBarX, hBarY + hBarH + 22, {
    size: 15,
    weight: 700,
    family: FONT_MONO,
    color: pal.muted,
    baseline: 'middle',
    maxWidth: 280,
  });
  text(ctx, `最大项：${fLayer.label} ${fLayer.pct}%`, hBarX + hBarW, hBarY + hBarH + 22, {
    size: 15,
    weight: 800,
    color: fLayer.color,
    align: 'right',
    baseline: 'middle',
    maxWidth: 260,
  });

  // 底部机制说明块
  const boxY = footY + 106;
  ctx.save();
  ctx.globalAlpha *= 0.24 + 0.76 * fIn;
  fillRoundRect(ctx, cardX + 24, boxY, cardW - 48, 152, 18, hexAlpha(fLayer.color, 0.11));
  strokeRoundRect(ctx, cardX + 24, boxY, cardW - 48, 152, 18, hexAlpha(fLayer.color, 0.5), 1.6);

  fillCircle(ctx, cardX + 48, boxY + 44, 5.8 + pulse * 1.5, fLayer.color);
  text(ctx, `「${fLayer.label}」独占 ${fLayer.pct}%，决定整体上限`, cardX + 68, boxY + 45, {
    size: 22,
    weight: 800,
    color: pal.ink,
    baseline: 'middle',
    maxWidth: cardW - 108,
  });
  text(ctx, '先拆开看清各层职责与厚度差，再扣回一体让结构刻进整体印象', cardX + 44, boxY + 94, {
    size: 16,
    weight: 600,
    color: pal.muted,
    baseline: 'middle',
    maxWidth: cardW - 88,
  });
  text(ctx, `优化优先级：先压「${fLayer.label}」，收益远高于微调其余小层`, cardX + 44, boxY + 128, {
    size: 15,
    weight: 700,
    color: fLayer.color,
    baseline: 'middle',
    maxWidth: cardW - 88,
  });
  ctx.restore();

  drawVignette(ctx, 720, 1280, 0.22, '#000000');
  line(ctx, 56, 1254, 56 + 608 * clamp(t / DURATION), 1254, hexAlpha(fLayer.color, 0.55), 3);

  ctx.restore();
}
