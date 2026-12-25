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
 * 节点逐层分支展开（9:16 竖屏 · 720×1280 · 30fps · 6.8s）
 *   0.00–1.05s  根节点（100%）立住
 *   1.05–2.25s  一级连线生长并展开左右两个一级分支（严格之和=100%）
 *   2.25–3.45s  二级连线生长并展开 4 个叶节点（严格父=两子之和）
 *   3.45–5.20s  压暗旁支，信号光点沿重点追踪路径从根滑落至叶，同步点亮面包屑
 *   5.20–6.80s  全树柔和回亮保留上下文，重点路径高亮定格 1.6s 供阅读
 */
export const DURATION = 6.8;

const DEFAULT_PARAMS = {
  树状主题: 'AI 请求路由决策树（示意）',
  根节点: '全部请求 · 100%',
  一级分支: '简单问答 62%｜复杂推理 38%',
  二级叶节点: '缓存直出 28%｜轻量模型 34%｜检索增强 22%｜深度思考 16%',
  重点追踪路径: '全部请求 → 复杂推理 → 深度思考',
};

function parseItem(raw, fallbackLabel, fallbackPct) {
  const s = String(raw || '').trim();
  const pct = Math.round(clamp(parsePercent(s, fallbackPct / 100), 0.05, 0.95) * 100);
  const label = s
    .replace(/[·•:：\s]*\d+(?:\.\d+)?\s*%/g, '')
    .replace(/[·•:：\s]+$/g, '')
    .trim();
  return { label: label || fallbackLabel, pct };
}

function buildModel(params) {
  const title = pickText(params, '树状主题', DEFAULT_PARAMS.树状主题);
  const rootRaw = pickText(params, '根节点', DEFAULT_PARAMS.根节点);
  const rootLabel = rootRaw.replace(/[·•:：\s]*100\s*%/g, '').trim() || '全部样本';

  const l1Parts = pickText(params, '一级分支', DEFAULT_PARAMS.一级分支)
    .split(/[｜|；;，,]/)
    .map((s) => s.trim())
    .filter(Boolean);
  const b0 = parseItem(l1Parts[0], '分支一', 62);
  const b1 = parseItem(l1Parts[1], '分支二', 100 - b0.pct);
  // 严格守恒一级之和 = 100
  const l1Sum = b0.pct + b1.pct;
  const pL0 = l1Sum > 0 ? Math.round((b0.pct / l1Sum) * 100) : 60;
  const pL1 = 100 - pL0;

  const l2Parts = pickText(params, '二级叶节点', DEFAULT_PARAMS.二级叶节点)
    .split(/[｜|；;，,]/)
    .map((s) => s.trim())
    .filter(Boolean);
  const rawLeaves = [
    parseItem(l2Parts[0], '叶一', Math.round(pL0 * 0.45)),
    parseItem(l2Parts[1], '叶二', Math.round(pL0 * 0.55)),
    parseItem(l2Parts[2], '叶三', Math.round(pL1 * 0.58)),
    parseItem(l2Parts[3], '叶四', Math.round(pL1 * 0.42)),
  ];

  // 严格保证每个父节点 = 两个子节点之和
  const s0 = rawLeaves[0].pct + rawLeaves[1].pct;
  const lf0 = s0 > 0 ? Math.round((rawLeaves[0].pct / s0) * pL0) : Math.round(pL0 / 2);
  const lf1 = pL0 - lf0;
  const s1 = rawLeaves[2].pct + rawLeaves[3].pct;
  const lf2 = s1 > 0 ? Math.round((rawLeaves[2].pct / s1) * pL1) : Math.round(pL1 / 2);
  const lf3 = pL1 - lf2;

  const leaves = [
    { label: rawLeaves[0].label, pct: lf0, parent: 0 },
    { label: rawLeaves[1].label, pct: lf1, parent: 0 },
    { label: rawLeaves[2].label, pct: lf2, parent: 1 },
    { label: rawLeaves[3].label, pct: lf3, parent: 1 },
  ];

  const traceStr = pickText(params, '重点追踪路径', DEFAULT_PARAMS.重点追踪路径);
  let focusLeaf = leaves.findIndex((lf) => traceStr.includes(lf.label));
  if (focusLeaf < 0) focusLeaf = 3;
  const focusBranch = leaves[focusLeaf].parent;

  const incident = hasAny(`${title} ${rootLabel} ${traceStr}`, ['502', '故障', '根因', '告警', '异常', '超时']);
  const palette = incident
    ? {
        bgTop: '#130E16',
        bgBot: '#09070B',
        cardBg: 'rgba(255, 240, 244, 0.044)',
        cardStroke: 'rgba(255, 175, 165, 0.16)',
        ink: '#F8F2F4',
        muted: 'rgba(232, 214, 220, 0.62)',
        root: '#FFD166',
        left: '#60B6FF',
        right: '#FF785A',
        focus: '#FF9E57',
      }
    : {
        bgTop: '#0A121C',
        bgBot: '#060A10',
        cardBg: 'rgba(236, 246, 255, 0.042)',
        cardStroke: 'rgba(148, 204, 255, 0.16)',
        ink: '#F2F7FB',
        muted: 'rgba(205, 224, 242, 0.62)',
        root: '#E2FF66',
        left: '#49D6B8',
        right: '#7CA8FF',
        focus: '#9CB8FF',
      };

  return {
    title,
    rootLabel,
    branches: [
      { label: b0.label, pct: pL0 },
      { label: b1.label, pct: pL1 },
    ],
    leaves,
    focusBranch,
    focusLeaf,
    palette,
  };
}

function drawPhaseStrip(ctx, t, pal) {
  const steps = [
    { num: '01', label: '立住起点', start: 0, end: 1.05 },
    { num: '02', label: '逐层分叉', start: 1.05, end: 3.45 },
    { num: '03', label: '路径追踪', start: 3.45, end: DURATION },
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
    const tone = idx === 2 ? pal.root : pal.left;
    fillRoundRect(
      ctx,
      sx,
      y,
      itemW,
      h,
      10,
      active ? hexAlpha(tone, 0.16) : done ? 'rgba(255,255,255,0.06)' : 'rgba(255,255,255,0.025)',
    );
    strokeRoundRect(
      ctx,
      sx,
      y,
      itemW,
      h,
      10,
      active ? hexAlpha(tone, 0.72) : done ? 'rgba(255,255,255,0.18)' : 'rgba(255,255,255,0.08)',
      active ? 1.8 : 1,
    );
    text(ctx, step.num, sx + 14, y + h / 2 + 1, {
      size: 16,
      weight: 700,
      family: FONT_MONO,
      color: active ? tone : pal.muted,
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

function cubicPoint(x0, y0, cx1, cy1, cx2, cy2, x1, y1, u) {
  const inv = 1 - u;
  return {
    x: inv * inv * inv * x0 + 3 * inv * inv * u * cx1 + 3 * inv * u * u * cx2 + u * u * u * x1,
    y: inv * inv * inv * y0 + 3 * inv * inv * u * cy1 + 3 * inv * u * u * cy2 + u * u * u * y1,
  };
}

function drawTreeEdge(ctx, x0, y0, x1, y1, prog, color, width, alpha, tag = null) {
  if (prog <= 0.005 || alpha <= 0.01) return;
  const midY = (y0 + y1) * 0.5;
  const steps = 28;
  const maxStep = Math.max(1, Math.floor(steps * clamp(prog)));

  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.beginPath();
  for (let i = 0; i <= maxStep; i++) {
    const pt = cubicPoint(x0, y0, x0, midY, x1, midY, x1, y1, i / steps);
    if (i === 0) ctx.moveTo(pt.x, pt.y);
    else ctx.lineTo(pt.x, pt.y);
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.stroke();

  if (tag && prog > 0.65) {
    const pt = cubicPoint(x0, y0, x0, midY, x1, midY, x1, y1, 0.52);
    const tAlpha = clamp((prog - 0.65) / 0.35);
    fillCircle(ctx, pt.x, pt.y, 12, '#0B1018');
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, 12, 0, Math.PI * 2);
    ctx.stroke();
    text(ctx, tag, pt.x, pt.y + 1, {
      size: 13,
      weight: 800,
      family: FONT_MONO,
      color,
      align: 'center',
      baseline: 'middle',
      maxWidth: 18,
      alpha: tAlpha,
    });
  }
  ctx.restore();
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

  const focusColor = m.focusBranch === 0 ? pal.left : pal.right;
  ctx.fillStyle = radialGradient(ctx, 360, 480, 20, 480, [
    [0, hexAlpha(focusColor, 0.1)],
    [1, 'rgba(0,0,0,0)'],
  ]);
  ctx.fillRect(0, 0, 720, 1280);

  // 2. 顶部标题区
  const headIn = 0.42 + 0.58 * ramp(t, 0, 0.35, ease.outCubic);
  pill(ctx, '结构动画 · 树状展开', 56, 68, {
    size: 16,
    weight: 700,
    family: FONT_SANS,
    bg: hexAlpha(pal.root, 0.16),
    fg: pal.root,
    stroke: hexAlpha(pal.root, 0.48),
    padX: 14,
    padY: 7,
    alpha: headIn,
  });
  text(ctx, '3 层 · 父 = 子之和', 664, 68, {
    size: 16,
    weight: 600,
    family: FONT_MONO,
    color: pal.muted,
    align: 'right',
    baseline: 'middle',
    maxWidth: 180,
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

  // 3. 主树状舞台卡片（y = 216..880）
  const cardX = 56;
  const cardY = 216;
  const cardW = 608;
  const cardH = 664;
  fillRoundRect(ctx, cardX, cardY, cardW, cardH, 24, pal.cardBg);
  strokeRoundRect(ctx, cardX, cardY, cardW, cardH, 24, pal.cardStroke, 1.5);

  // 动画进度
  const rootIn = 0.45 + 0.55 * ramp(t, 0, 0.45, ease.outCubic);
  const edge1P = tween(t, 1.05, 1.85, ease.inOutCubic);
  const node1P = tween(t, 1.55, 2.15, ease.outBack);
  const edge2P = tween(t, 2.25, 3.05, ease.inOutCubic);
  const node2P = tween(t, 2.75, 3.35, ease.outBack);

  // 路径追踪阶段：3.45..5.20 压暗旁支，5.20..5.85 柔和回亮
  const dimEnter = tween(t, 3.45, 3.95, ease.outCubic);
  const dimRelease = tween(t, 5.2, 5.85, ease.inOutCubic);
  const siblingAlpha = lerp(lerp(1, 0.25, dimEnter), 0.74, dimRelease);
  const traceP1 = tween(t, 3.6, 4.3, ease.inOutCubic);
  const traceP2 = tween(t, 4.3, 5.0, ease.inOutCubic);

  // 卡片上方实时提示
  let hint = '先立住 100% 根节点，暂不铺开全树';
  if (t >= 1.05 && t < 2.25) hint = `第一层拆分：${m.branches[0].pct}% + ${m.branches[1].pct}% = 100%`;
  else if (t >= 2.25 && t < 3.45) hint = '第二层继续细拆，每组子叶严格等于父占比';
  else if (t >= 3.45 && t < 5.2) hint = `压暗旁支 · 沿重点路径定位「${m.leaves[m.focusLeaf].label}」`;
  else if (t >= 5.2) hint = '全树回亮保留全局，重点路径保持锁定';
  text(ctx, hint, cardX + 24, cardY + 32, {
    size: 18,
    weight: 700,
    color: t >= 3.45 ? focusColor : pal.muted,
    baseline: 'middle',
    maxWidth: cardW - 48,
  });

  // 节点坐标定义（严格居中并留足安全边距）
  const rootPos = { x: 360, y: 326, w: 220, h: 66 };
  const l1Pos = [
    { x: 210, y: 508, w: 222, h: 68 },
    { x: 510, y: 508, w: 222, h: 68 },
  ];
  const l2Pos = [
    { x: 138, y: 716, w: 136, h: 108 },
    { x: 286, y: 716, w: 136, h: 108 },
    { x: 434, y: 716, w: 136, h: 108 },
    { x: 582, y: 716, w: 136, h: 108 },
  ];

  // 层级左侧淡标签（L0 / L1 / L2）
  text(ctx, 'L0', cardX + 18, rootPos.y, { size: 13, weight: 700, family: FONT_MONO, color: hexAlpha(pal.muted, 0.55), baseline: 'middle' });
  if (edge1P > 0.1) text(ctx, 'L1', cardX + 18, l1Pos[0].y, { size: 13, weight: 700, family: FONT_MONO, color: hexAlpha(pal.muted, 0.55 * edge1P), baseline: 'middle' });
  if (edge2P > 0.1) text(ctx, 'L2', cardX + 18, l2Pos[0].y, { size: 13, weight: 700, family: FONT_MONO, color: hexAlpha(pal.muted, 0.55 * edge2P), baseline: 'middle' });

  // 绘制一级连线（Root -> L1）
  for (let i = 0; i < 2; i++) {
    const isFocus = i === m.focusBranch;
    const edgeColor = i === 0 ? pal.left : pal.right;
    const a = isFocus ? 1 : siblingAlpha;
    const w = isFocus && dimEnter > 0.2 ? 4.4 : 2.8;
    drawTreeEdge(
      ctx,
      rootPos.x,
      rootPos.y + rootPos.h / 2,
      l1Pos[i].x,
      l1Pos[i].y - l1Pos[i].h / 2,
      edge1P,
      edgeColor,
      w,
      a,
      i === 0 ? 'A' : 'B',
    );
  }

  // 绘制二级连线（L1 -> L2）
  for (let i = 0; i < 4; i++) {
    const parentIdx = m.leaves[i].parent;
    const isFocus = i === m.focusLeaf;
    const edgeColor = parentIdx === 0 ? pal.left : pal.right;
    const a = isFocus ? 1 : siblingAlpha;
    const w = isFocus && dimEnter > 0.2 ? 4.4 : 2.5;
    drawTreeEdge(
      ctx,
      l1Pos[parentIdx].x,
      l1Pos[parentIdx].y + l1Pos[parentIdx].h / 2,
      l2Pos[i].x,
      l2Pos[i].y - l2Pos[i].h / 2,
      edge2P,
      edgeColor,
      w,
      a,
    );
  }

  // 重点追踪光点沿曲线滑落（Root -> FocusBranch -> FocusLeaf）
  if (traceP1 > 0.01 && traceP2 < 0.99) {
    let pt;
    if (traceP1 < 1) {
      const p0 = { x: rootPos.x, y: rootPos.y + rootPos.h / 2 };
      const p1 = { x: l1Pos[m.focusBranch].x, y: l1Pos[m.focusBranch].y - l1Pos[m.focusBranch].h / 2 };
      const midY = (p0.y + p1.y) * 0.5;
      pt = cubicPoint(p0.x, p0.y, p0.x, midY, p1.x, midY, p1.x, p1.y, traceP1);
    } else {
      const p0 = { x: l1Pos[m.focusBranch].x, y: l1Pos[m.focusBranch].y + l1Pos[m.focusBranch].h / 2 };
      const p1 = { x: l2Pos[m.focusLeaf].x, y: l2Pos[m.focusLeaf].y - l2Pos[m.focusLeaf].h / 2 };
      const midY = (p0.y + p1.y) * 0.5;
      pt = cubicPoint(p0.x, p0.y, p0.x, midY, p1.x, midY, p1.x, p1.y, traceP2);
    }
    fillCircle(ctx, pt.x, pt.y, 14, hexAlpha(pal.root, 0.32));
    fillCircle(ctx, pt.x, pt.y, 6.5, '#FFFFFF');
  }

  // 绘制根节点
  ctx.save();
  ctx.globalAlpha *= rootIn;
  fillRoundRect(ctx, rootPos.x - rootPos.w / 2, rootPos.y - rootPos.h / 2, rootPos.w, rootPos.h, 18, '#161F2D');
  strokeRoundRect(ctx, rootPos.x - rootPos.w / 2, rootPos.y - rootPos.h / 2, rootPos.w, rootPos.h, 18, pal.root, 2.2);
  text(ctx, m.rootLabel, rootPos.x, rootPos.y - 10, {
    size: 20,
    weight: 800,
    color: pal.ink,
    align: 'center',
    baseline: 'middle',
    maxWidth: rootPos.w - 28,
  });
  text(ctx, '100%', rootPos.x, rootPos.y + 16, {
    size: 16,
    weight: 800,
    family: FONT_MONO,
    color: pal.root,
    align: 'center',
    baseline: 'middle',
  });
  ctx.restore();

  // 绘制一级分支节点
  if (node1P > 0.01) {
    for (let i = 0; i < 2; i++) {
      const pos = l1Pos[i];
      const br = m.branches[i];
      const isFocus = i === m.focusBranch;
      const col = i === 0 ? pal.left : pal.right;
      const a = clamp(node1P) * (isFocus ? 1 : siblingAlpha);
      const scale = lerp(0.86, 1, clamp(node1P));
      ctx.save();
      ctx.globalAlpha *= a;
      ctx.translate(pos.x, pos.y);
      ctx.scale(scale, scale);
      fillRoundRect(ctx, -pos.w / 2, -pos.h / 2, pos.w, pos.h, 16, isFocus && dimEnter > 0.2 ? hexAlpha(col, 0.2) : '#131B26');
      strokeRoundRect(ctx, -pos.w / 2, -pos.h / 2, pos.w, pos.h, 16, col, isFocus && dimEnter > 0.2 ? 2.6 : 1.8);
      text(ctx, br.label, -pos.w / 2 + 18, 1, {
        size: 19,
        weight: 800,
        color: pal.ink,
        baseline: 'middle',
        maxWidth: pos.w - 86,
      });
      text(ctx, `${br.pct}%`, pos.w / 2 - 18, 1, {
        size: 22,
        weight: 900,
        family: FONT_MONO,
        color: col,
        align: 'right',
        baseline: 'middle',
        maxWidth: 66,
      });
      ctx.restore();
    }
  }

  // 绘制二级叶节点（4 张卡片）
  const pulse = 0.5 + 0.5 * Math.sin(t * 4.0);
  if (node2P > 0.01) {
    for (let i = 0; i < 4; i++) {
      const pos = l2Pos[i];
      const lf = m.leaves[i];
      const isFocus = i === m.focusLeaf;
      const col = lf.parent === 0 ? pal.left : pal.right;
      const a = clamp(node2P) * (isFocus ? 1 : siblingAlpha);
      const scale = lerp(0.86, 1, clamp(node2P));
      const lit = isFocus && traceP2 > 0.85;

      ctx.save();
      ctx.globalAlpha *= a;
      ctx.translate(pos.x, pos.y);
      ctx.scale(scale, scale);
      if (lit) {
        fillRoundRect(ctx, -pos.w / 2 - 5, -pos.h / 2 - 5, pos.w + 10, pos.h + 10, 18, hexAlpha(col, 0.16 + pulse * 0.08));
      }
      fillRoundRect(ctx, -pos.w / 2, -pos.h / 2, pos.w, pos.h, 15, lit ? hexAlpha(col, 0.22) : '#121A24');
      strokeRoundRect(ctx, -pos.w / 2, -pos.h / 2, pos.w, pos.h, 15, lit ? '#FFFFFF' : col, lit ? 2.4 : 1.5);

      text(ctx, lf.label, 0, -24, {
        size: 17,
        weight: 800,
        color: pal.ink,
        align: 'center',
        baseline: 'middle',
        maxWidth: pos.w - 16,
      });
      text(ctx, `${lf.pct}%`, 0, 10, {
        size: 26,
        weight: 900,
        family: FONT_MONO,
        color: lit ? pal.root : col,
        align: 'center',
        baseline: 'middle',
        maxWidth: pos.w - 16,
      });
      // 卡片底部比例条
      const bw = pos.w - 24;
      fillRoundRect(ctx, -bw / 2, 34, bw, 7, 4, 'rgba(255,255,255,0.1)');
      fillRoundRect(ctx, -bw / 2, 34, bw * clamp(lf.pct / 50), 7, 4, lit ? pal.root : col);
      ctx.restore();
    }
  }

  // 主舞台底部守恒等式验证条（y = cardY + cardH - 36）
  const eqAlpha = ramp(t, 2.9, 0.45, ease.outCubic);
  if (eqAlpha > 0.01) {
    const eqY = cardY + cardH - 36;
    text(
      ctx,
      `比例核对：${m.leaves[0].pct}% + ${m.leaves[1].pct}% = ${m.branches[0].pct}%    ｜    ${m.leaves[2].pct}% + ${m.leaves[3].pct}% = ${m.branches[1].pct}%`,
      cardX + cardW / 2,
      eqY,
      {
        size: 15,
        weight: 700,
        family: FONT_MONO,
        color: pal.muted,
        align: 'center',
        baseline: 'middle',
        maxWidth: cardW - 44,
        alpha: eqAlpha,
      },
    );
  }

  // 4. 底部路径面包屑与结论卡（y = 902..1224）
  const footY = 902;
  const footH = 322;
  fillRoundRect(ctx, cardX, footY, cardW, footH, 24, pal.cardBg);
  strokeRoundRect(ctx, cardX, footY, cardW, footH, 24, pal.cardStroke, 1.5);

  const crumbIn = ramp(t, 3.65, 0.5, ease.outCubic);
  const fBranch = m.branches[m.focusBranch];
  const fLeaf = m.leaves[m.focusLeaf];

  text(ctx, '当前高亮决策路径（从根到叶）', cardX + 24, footY + 32, {
    size: 17,
    weight: 700,
    color: pal.muted,
    baseline: 'middle',
    maxWidth: 340,
  });

  // 三段式面包屑胶囊（100% 居于 cardW 内）
  const crumbY = footY + 96;
  const stepW = 166;
  const stepGap = 24;
  const startX = cardX + 28;
  const crumbItems = [
    { label: m.rootLabel, sub: '100%', col: pal.root, show: ramp(t, 3.55, 0.35, ease.outCubic) },
    { label: fBranch.label, sub: `${fBranch.pct}%`, col: focusColor, show: ramp(t, 4.1, 0.35, ease.outCubic) },
    { label: fLeaf.label, sub: `${fLeaf.pct}%`, col: pal.root, show: ramp(t, 4.7, 0.35, ease.outCubic) },
  ];

  crumbItems.forEach((ci, idx) => {
    const sx = startX + idx * (stepW + stepGap);
    ctx.save();
    ctx.globalAlpha *= 0.22 + 0.78 * ci.show;
    fillRoundRect(ctx, sx, crumbY - 34, stepW, 68, 14, idx === 2 && ci.show > 0.5 ? hexAlpha(focusColor, 0.18) : 'rgba(255,255,255,0.035)');
    strokeRoundRect(ctx, sx, crumbY - 34, stepW, 68, 14, hexAlpha(ci.col, 0.65), idx === 2 ? 2 : 1.4);
    text(ctx, ci.label, sx + stepW / 2, crumbY - 10, {
      size: 17,
      weight: 800,
      color: pal.ink,
      align: 'center',
      baseline: 'middle',
      maxWidth: stepW - 20,
    });
    text(ctx, ci.sub, sx + stepW / 2, crumbY + 16, {
      size: 16,
      weight: 800,
      family: FONT_MONO,
      color: ci.col,
      align: 'center',
      baseline: 'middle',
    });
    ctx.restore();

    if (idx < 2) {
      text(ctx, '→', sx + stepW + stepGap / 2, crumbY, {
        size: 20,
        weight: 800,
        color: pal.muted,
        align: 'center',
        baseline: 'middle',
        alpha: 0.3 + 0.7 * crumbItems[idx + 1].show,
      });
    }
  });

  // 底部机制结论卡
  const sumIn = ramp(t, 5.05, 0.5, ease.outCubic);
  const sumY = footY + 164;
  ctx.save();
  ctx.globalAlpha *= 0.22 + 0.78 * sumIn;
  fillRoundRect(ctx, cardX + 24, sumY, cardW - 48, 132, 18, hexAlpha(focusColor, 0.11));
  strokeRoundRect(ctx, cardX + 24, sumY, cardW - 48, 132, 18, hexAlpha(focusColor, 0.48), 1.5);
  fillCircle(ctx, cardX + 48, sumY + 42, 5.5 + pulse * 1.5, pal.root);
  text(ctx, '先逐层长出骨架，再压暗旁支走一遍主路径', cardX + 68, sumY + 43, {
    size: 21,
    weight: 800,
    color: pal.ink,
    baseline: 'middle',
    maxWidth: cardW - 108,
  });
  text(
    ctx,
    `示例焦点：「${fLeaf.label}」占全部 ${fLeaf.pct}%，归属于「${fBranch.label}」（${fBranch.pct}%）分支`,
    cardX + 44,
    sumY + 90,
    {
      size: 16,
      weight: 600,
      color: pal.muted,
      baseline: 'middle',
      maxWidth: cardW - 88,
    },
  );
  ctx.restore();

  drawVignette(ctx, 720, 1280, 0.22, '#000000');
  line(ctx, 56, 1254, 56 + 608 * clamp(t / DURATION), 1254, hexAlpha(pal.root, 0.55), 3);

  ctx.restore();
}
