import {
  FONT_MONO,
  FONT_SANS,
  FONT_SERIF,
  fillCircle,
  fillEllipse,
  fillRoundRect,
  hexAlpha,
  line,
  linearGradient,
  pill,
  radialGradient,
  roundRectPath,
  strokeCircle,
  strokeRoundRect,
  text,
} from '../../shared/draw.mjs';
import { clamp, ease, hasAny, lerp, pickText, ramp, tween } from '../../shared/math.mjs';

function splitItems(raw, fallbackList) {
  const parts = String(raw ?? '')
    .split(/\s*[｜|、,，]\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
  return parts.length > 0 ? parts : fallbackList;
}

function parseDurationPair(raw, defBefore = 18.4, defAfter = 9.6) {
  const matches = String(raw ?? '').match(/\d+(?:\.\d+)?/g);
  if (!matches || matches.length < 2) return { before: defBefore, after: defAfter };
  const a = Number(matches[0]);
  const b = Number(matches[1]);
  if (!Number.isFinite(a) || !Number.isFinite(b) || a <= 0 || b <= 0) {
    return { before: defBefore, after: defAfter };
  }
  return { before: a, after: b };
}

// 绘制原创简约科技讲者镜头（isGraded=false 为剪前灰平光与卡壳姿态；isGraded=true 为剪后高对比暖冷光与笃定姿态）
function drawSpeakerShot(ctx, x, y, w, h, animT, isGraded, hesitation) {
  ctx.save();
  roundRectPath(ctx, x, y, w, h, 20);
  ctx.clip();

  // 背景：剪前灰平冷暗；剪后深蓝暗调配柔和逆光
  ctx.fillStyle = linearGradient(ctx, x, y, x + w, y + h, isGraded
    ? [
        [0, '#0d1829'],
        [0.55, '#172844'],
        [1, '#0b1320'],
      ]
    : [
        [0, '#2a2e35'],
        [0.55, '#363b43'],
        [1, '#252930'],
      ]);
  ctx.fillRect(x, y, w, h);

  // 演播室柔和侧窗光条
  const winGlow = radialGradient(
    ctx,
    x + w * 0.82,
    y + h * 0.28,
    18,
    w * 0.58,
    isGraded
      ? [
          [0, 'rgba(56, 189, 248, 0.34)'],
          [0.5, 'rgba(99, 102, 241, 0.14)'],
          [1, 'rgba(0, 0, 0, 0)'],
        ]
      : [
          [0, 'rgba(203, 213, 225, 0.16)'],
          [1, 'rgba(0, 0, 0, 0)'],
        ],
  );
  ctx.fillStyle = winGlow;
  ctx.fillRect(x, y, w, h);

  // 背景柔焦几何架子（增加景深）
  for (let i = 0; i < 3; i++) {
    const sx = x + 36 + i * 74;
    fillRoundRect(
      ctx,
      sx,
      y + 44 + (i % 2) * 20,
      46,
      h - 110,
      8,
      isGraded ? 'rgba(148, 163, 184, 0.08)' : 'rgba(203, 213, 225, 0.06)',
    );
  }

  // 讲者轮廓（居中偏左，留出右侧呼吸空间）
  const cx = x + (isGraded ? w * 0.38 : w * 0.48);
  const headBob = hesitation
    ? Math.sin(animT * 5.2) * 3.5
    : Math.sin(animT * 3.4) * 2.2;
  const tilt = hesitation ? Math.sin(animT * 2.6) * 4 : 0;
  const headY = y + h * 0.38 + headBob;

  // 肩膀与上衣
  ctx.save();
  ctx.fillStyle = isGraded ? '#0f172a' : '#475569';
  ctx.beginPath();
  ctx.ellipse(cx, y + h * 0.96, w * 0.24, h * 0.38, 0, Math.PI, 0);
  ctx.fill();
  if (isGraded) {
    // 暖色轮廓边缘光
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
    ctx.lineWidth = 3;
    ctx.stroke();
  }
  ctx.restore();

  // 脖颈
  fillRoundRect(ctx, cx - 18, headY + 46, 36, 48, 10, isGraded ? '#d4a685' : '#9ca3af');

  // 头部与简笔神态
  ctx.save();
  ctx.translate(cx, headY);
  ctx.rotate((tilt * Math.PI) / 180);
  fillEllipse(ctx, 0, 0, 48, 58, isGraded ? '#e5b899' : '#aeb5be');
  // 发型轮廓
  ctx.beginPath();
  ctx.arc(0, -14, 50, Math.PI * 1.05, Math.PI * 1.98);
  ctx.fillStyle = isGraded ? '#111827' : '#334155';
  ctx.fill();
  // 眼镜框（科技讲者辨识特征）
  strokeRoundRect(ctx, -34, -14, 28, 18, 6, isGraded ? '#e2e8f0' : '#475569', 2.6);
  strokeRoundRect(ctx, 6, -14, 28, 18, 6, isGraded ? '#e2e8f0' : '#475569', 2.6);
  line(ctx, -6, -5, 6, -5, isGraded ? '#e2e8f0' : '#475569', 2.4);
  // 眼神（卡壳时低垂停顿，精剪后平视笃定）
  const eyeY = hesitation ? -3 : -5;
  fillCircle(ctx, -20, eyeY, 3.2, '#0f172a');
  fillCircle(ctx, 20, eyeY, 3.2, '#0f172a');
  // 口型动效（停顿区闭口，讲话区规律开合）
  const mouthOpen = hesitation ? 1.5 + Math.abs(Math.sin(animT * 2.2)) * 2.5 : 3 + Math.abs(Math.sin(animT * 11)) * 6;
  fillEllipse(ctx, 0, 26, 11, mouthOpen, isGraded ? '#7c2d12' : '#475569');
  ctx.restore();

  // 麦克风立架（左下前景细节）
  line(ctx, x + 56, y + h, x + 104, y + h * 0.72, '#1e293b', 7);
  fillRoundRect(ctx, x + 94, y + h * 0.65, 24, 42, 10, '#0f172a');
  strokeRoundRect(ctx, x + 94, y + h * 0.65, 24, 42, 10, isGraded ? '#38bdf8' : '#64748b', 2);

  ctx.restore();
}

// 绘制原创空镜 B-roll（默认：三层 Agent 记忆架构动态图；变体：PR 代码审校差异面板）
function drawTechBroll(ctx, x, y, w, h, animT, isCodeVariant, coreParts, brollLabel, brollBigWord) {
  ctx.save();
  roundRectPath(ctx, x, y, w, h, 20);
  ctx.clip();

  const accent = isCodeVariant ? '#34d399' : '#38bdf8';
  const accent2 = isCodeVariant ? '#fbbf24' : '#a78bfa';

  // 深色科技背景
  ctx.fillStyle = linearGradient(ctx, x, y, x + w, y + h, isCodeVariant
    ? [
        [0, '#081b1a'],
        [0.55, '#0f282a'],
        [1, '#071316'],
      ]
    : [
        [0, '#0b1026'],
        [0.55, '#151c40'],
        [1, '#090d1e'],
      ]);
  ctx.fillRect(x, y, w, h);

  // 背景细网格
  ctx.strokeStyle = hexAlpha(accent, 0.09);
  ctx.lineWidth = 1;
  for (let gx = x + 32; gx < x + w; gx += 44) {
    ctx.beginPath();
    ctx.moveTo(gx, y);
    ctx.lineTo(gx, y + h);
    ctx.stroke();
  }
  for (let gy = y + 32; gy < y + h; gy += 44) {
    ctx.beginPath();
    ctx.moveTo(x, gy);
    ctx.lineTo(x + w, gy);
    ctx.stroke();
  }

  // 右上角空镜标识胶囊
  pill(ctx, `空镜压切 · ${brollLabel}`, x + w - 20, y + 34, {
    size: 16,
    weight: 800,
    family: FONT_MONO,
    bg: hexAlpha(accent, 0.2),
    fg: accent,
    stroke: hexAlpha(accent, 0.55),
    align: 'right',
    padX: 12,
    padY: 6,
  });

  const reveal = ramp(animT, 0, 0.65, ease.outCubic);

  if (isCodeVariant) {
    // 变体情境：PR 代码审校差异面板（三项检视卡高亮流转）
    const cardX = x + 28;
    const cardW = w - 56;
    const rows = [
      { tag: '01 边界检查', code: 'if (len > MAX_LIMIT) return err;', hit: true },
      { tag: '02 回滚路径', code: 'await rollbackSnapshot(txId);', hit: animT > 0.65 },
      { tag: '03 清晰命名', code: 'const nextState = applyPatch();', hit: animT > 1.25 },
    ];
    for (let i = 0; i < 3; i++) {
      const ry = y + 76 + i * 74;
      const itemP = ramp(animT, i * 0.16, 0.36, ease.outBack);
      const slideX = cardX + (1 - itemP) * 32;
      const active = rows[i].hit;
      fillRoundRect(
        ctx,
        slideX,
        ry,
        cardW,
        58,
        12,
        active ? 'rgba(16, 185, 129, 0.18)' : 'rgba(15, 23, 42, 0.72)',
      );
      strokeRoundRect(
        ctx,
        slideX,
        ry,
        cardW,
        58,
        12,
        active ? '#34d399' : 'rgba(148, 163, 184, 0.22)',
        active ? 2.2 : 1.2,
      );
      pill(ctx, coreParts[i] || rows[i].tag, slideX + 14, ry + 29, {
        size: 15,
        weight: 800,
        family: FONT_SANS,
        bg: active ? '#34d399' : 'rgba(148,163,184,0.22)',
        fg: active ? '#042f2e' : '#cbd5e1',
        padX: 10,
        padY: 5,
      });
      text(ctx, rows[i].code, slideX + 156, ry + 30, {
        size: 17,
        weight: 600,
        family: FONT_MONO,
        color: active ? '#ecfdf5' : '#94a3b8',
        baseline: 'middle',
        maxWidth: cardW - 174,
      });
    }
  } else {
    // 默认情境：Agent 三层记忆架构立体叠层（L1 热内存 -> L2 项目账本 -> L3 长期档案）
    const layers = [
      { id: 'L1', name: coreParts[1] || '热内存', metric: '2ms 秒读', col: '#38bdf8' },
      { id: 'L2', name: coreParts[2] || '项目账本', metric: '跨会话对齐', col: '#a78bfa' },
      { id: 'L3', name: coreParts[0] || '长期归档', metric: '按需召回', col: '#fbbf24' },
    ];
    for (let i = 0; i < 3; i++) {
      const lp = ramp(animT, i * 0.14, 0.38, ease.outCubic);
      const ly = y + 76 + i * 74 + (1 - lp) * 20;
      const lx = x + 30;
      const lw = w - 60;
      const isFocus = i === 0 || (i === 1 && animT > 0.9);
      fillRoundRect(
        ctx,
        lx,
        ly,
        lw,
        58,
        14,
        isFocus ? hexAlpha(layers[i].col, 0.2) : 'rgba(15, 23, 42, 0.72)',
      );
      strokeRoundRect(
        ctx,
        lx,
        ly,
        lw,
        58,
        14,
        isFocus ? layers[i].col : 'rgba(148, 163, 184, 0.24)',
        isFocus ? 2.4 : 1.2,
      );
      pill(ctx, layers[i].id, lx + 14, ly + 29, {
        size: 16,
        weight: 900,
        family: FONT_MONO,
        bg: layers[i].col,
        fg: '#090d1e',
        padX: 11,
        padY: 5,
      });
      text(ctx, layers[i].name, lx + 78, ly + 29, {
        size: 24,
        weight: 800,
        color: '#f8fafc',
        baseline: 'middle',
        maxWidth: 260,
      });
      text(ctx, layers[i].metric, lx + lw - 18, ly + 29, {
        size: 17,
        weight: 700,
        family: FONT_MONO,
        color: layers[i].col,
        align: 'right',
        baseline: 'middle',
        maxWidth: 180,
      });
    }
    // 顶部光点沿 L1→L2 传导
    const pulseX = lerp(x + 80, x + w - 80, (animT * 0.65) % 1);
    fillCircle(ctx, pulseX, y + 105, 5, '#e0f2fe');
  }

  // 底部压入高对比大号重点字幕（仿精剪成片编辑感大字，清晰无遮挡）
  const wordP = ramp(animT, 0.15, 0.4, ease.outBack);
  fillRoundRect(ctx, x, y + h - 104, w, 104, 0, linearGradient(ctx, x, y + h - 104, x, y + h, [
    [0, 'rgba(7, 11, 20, 0)'],
    [0.55, 'rgba(7, 11, 20, 0.86)'],
    [1, 'rgba(7, 11, 20, 0.96)'],
  ]));
  ctx.save();
  ctx.globalAlpha = clamp(reveal, 0, 1);
  text(ctx, brollBigWord, x + 28, y + h - 34 + (1 - wordP) * 16, {
    size: 48,
    weight: 900,
    family: FONT_SERIF,
    color: '#ffffff',
    baseline: 'alphabetic',
    maxWidth: w - 56,
  });
  // 左侧荧光强调竖线
  fillRoundRect(ctx, x + 16, y + h - 76, 5, 48, 3, accent2);
  ctx.restore();

  ctx.restore();
}

export function draw(ctx, t, width, height, params) {
  const topic = pickText(params, '口播主题', 'Agent 记忆分层');
  const fillerItems = splitItems(pickText(params, '冗余气口', '停顿｜嗯｜重来'), ['停顿', '嗯', '重来']);
  const durPair = parseDurationPair(pickText(params, '时长压缩', '18.4s → 9.6s'), 18.4, 9.6);
  const coreParts = splitItems(pickText(params, '核心句段', '只留三层｜热内存｜项目账本'), [
    '只留三层',
    '热内存',
    '项目账本',
  ]);
  const brollParts = splitItems(pickText(params, '空镜与大字', '三层架构图｜热内存秒读'), [
    '三层架构图',
    '热内存秒读',
  ]);
  const brollLabel = brollParts[0] || '结构示意图';
  const brollBigWord = brollParts[1] || coreParts[1] || '关键重点';

  const isCodeVariant = hasAny(`${topic} ${brollLabel} ${coreParts.join(' ')}`, [
    '代码',
    '审校',
    'PR',
    '回滚',
    '差异',
  ]);
  const accent = isCodeVariant ? '#34d399' : '#38bdf8';
  const cutAccent = '#f43f5e';
  const seamAccent = '#fbbf24';
  const brollAccent = isCodeVariant ? '#10b981' : '#818cf8';

  // 阶段进度：
  // 0.0..2.2s  剪前 · 原始口播（红标显示 3 处冗余气口，时长 18.4s）
  // 2.2..4.4s  收缩 · 切点压扁红块（时长平滑压缩 18.4s -> 9.6s，标出跳切缝并铺入空镜大字轨）
  // 4.4..7.2s  剪后 · 同内容精剪成片（跳切缝由空镜+大字接管，底部显示剪前/剪后对照）
  const shrinkP = tween(t, 2.35, 3.55, ease.inOutCubic);
  const layerP = tween(t, 3.55, 4.3, ease.outCubic);
  const afterP = tween(t, 4.4, 4.9, ease.outCubic);
  const brollCutP = tween(t, 5.05, 5.45, ease.outCubic);
  const isBefore = t < 2.2;
  const isShrinking = t >= 2.2 && t < 4.4;
  const isAfter = t >= 4.4;

  const currentDur = lerp(durPair.before, durPair.after, shrinkP);
  const savedPct = Math.round(((durPair.before - durPair.after) / durPair.before) * 100);

  // 1. 暗色工作台底
  ctx.fillStyle = linearGradient(ctx, 0, 0, width, height, [
    [0, '#090d16'],
    [0.5, '#0f1626'],
    [1, '#080b12'],
  ]);
  ctx.fillRect(0, 0, width, height);

  // 柔和氛围光晕
  ctx.fillStyle = radialGradient(ctx, width * 0.8, 220, 20, 320, [
    [0, hexAlpha(isBefore ? cutAccent : accent, 0.16)],
    [1, 'rgba(0,0,0,0)'],
  ]);
  ctx.fillRect(0, 0, width, 540);

  // 2. 顶栏状态与实时压缩时长
  const stageBadge = isBefore
    ? '剪前 · 原始口播（含气口）'
    : isShrinking
      ? '切点收缩 · 删气口盖跳切'
      : '剪后 · 同内容精剪成片';
  const badgeBg = isBefore
    ? 'rgba(244, 63, 94, 0.2)'
    : isShrinking
      ? 'rgba(251, 191, 36, 0.2)'
      : hexAlpha(accent, 0.22);
  const badgeFg = isBefore ? '#fda4af' : isShrinking ? '#fde68a' : accent;

  pill(ctx, stageBadge, 36, 86, {
    size: 19,
    weight: 800,
    family: FONT_SANS,
    bg: badgeBg,
    fg: badgeFg,
    stroke: hexAlpha(badgeFg, 0.55),
    padX: 16,
    padY: 9,
  });

  // 顶部右侧同内容主题小标
  text(ctx, `同内容对照 · ${topic}`, width - 36, 86, {
    size: 19,
    weight: 700,
    color: '#cbd5e1',
    align: 'right',
    baseline: 'middle',
    maxWidth: 260,
  });

  // 主标题区（紧凑两行内，给监视窗和时间轴留足空间）
  text(
    ctx,
    isBefore ? '冗余气口打断句子' : isShrinking ? '词边界剥离气口' : '空镜压住跳切缝',
    36,
    158,
    {
      size: 40,
      weight: 900,
      color: '#ffffff',
      maxWidth: 420,
    },
  );

  // 大号动态时长读数（与时间线收缩严格联动！）
  const durColor = shrinkP > 0.7 ? accent : shrinkP > 0.05 ? seamAccent : '#fda4af';
  text(ctx, `${currentDur.toFixed(1)} s`, width - 36, 158, {
    size: 44,
    weight: 900,
    family: FONT_MONO,
    color: durColor,
    align: 'right',
    maxWidth: 200,
  });
  text(
    ctx,
    shrinkP > 0.7 ? `压缩 −${savedPct}%` : `原始 ${durPair.before.toFixed(1)}s`,
    width - 36,
    190,
    {
      size: 17,
      weight: 700,
      family: FONT_MONO,
      color: shrinkP > 0.7 ? accent : '#94a3b8',
      align: 'right',
    },
  );

  // 3. 中上部主监视窗（同内容：剪前平光口播 -> 剪后精剪口播 + 切入原创结构图空镜）
  const monX = 36;
  const monY = 224;
  const monW = width - 72;
  const monH = lerp(396, 438, afterP);

  strokeRoundRect(
    ctx,
    monX - 2,
    monY - 2,
    monW + 4,
    monH + 4,
    22,
    hexAlpha(isAfter ? accent : '#94a3b8', isAfter ? 0.55 : 0.22),
    2,
  );

  if (brollCutP < 0.99) {
    drawSpeakerShot(ctx, monX, monY, monW, monH, t, isAfter, !isAfter);
  }
  if (brollCutP > 0.01) {
    ctx.save();
    ctx.globalAlpha = brollCutP;
    drawTechBroll(ctx, monX, monY, monW, monH, Math.max(0, t - 5.05), isCodeVariant, coreParts, brollLabel, brollBigWord);
    ctx.restore();
  }

  // 监视窗左上角源时间码 / 成片状态角标
  if (!isAfter) {
    const rawTcSec = 4 + t * 1.1;
    const tcStr = `RAW 00:00:0${Math.floor(rawTcSec)}:${String(Math.floor((rawTcSec % 1) * 24)).padStart(2, '0')}`;
    pill(ctx, tcStr, monX + 18, monY + 32, {
      size: 16,
      weight: 700,
      family: FONT_MONO,
      bg: 'rgba(15, 23, 42, 0.78)',
      fg: '#cbd5e1',
      padX: 11,
      padY: 6,
    });
    // 剪前带水词的卡壳原始字幕
    fillRoundRect(ctx, monX + 20, monY + monH - 76, monW - 40, 56, 12, 'rgba(15, 23, 42, 0.82)');
    const f0 = fillerItems[0] || '停顿';
    const f1 = fillerItems[1] || '嗯';
    const rawLine = `“${topic}……[${f0}]，${f1}，重来说，${coreParts[0]}……”`;
    text(ctx, rawLine, monX + monW / 2, monY + monH - 48, {
      size: 21,
      weight: 600,
      color: '#e2e8f0',
      align: 'center',
      baseline: 'middle',
      maxWidth: monW - 64,
    });
  } else if (brollCutP < 0.35) {
    // 剪后刚切入的第一拍：高对比讲者 + 右侧大号核心短句
    pill(ctx, '精剪成片 · 口播无水词', monX + 18, monY + 32, {
      size: 16,
      weight: 800,
      family: FONT_SANS,
      bg: hexAlpha(accent, 0.24),
      fg: accent,
      stroke: hexAlpha(accent, 0.55),
      padX: 12,
      padY: 6,
    });
    text(ctx, coreParts[0] || '只留三层', monX + monW - 28, monY + monH * 0.54, {
      size: 46,
      weight: 900,
      family: FONT_SERIF,
      color: '#ffffff',
      align: 'right',
      baseline: 'middle',
      maxWidth: monW * 0.54,
    });
  }

  // 4. 核心可视化：时间轴收缩面板（剪前 4 段有效词 + 3 处红标气口 -> 收缩合拢 + 跳切缝空镜压盖）
  const tlBoxX = 36;
  const tlBoxY = monY + monH + 26;
  const tlBoxW = width - 72;
  const tlBoxH = 310;

  fillRoundRect(ctx, tlBoxX, tlBoxY, tlBoxW, tlBoxH, 22, 'rgba(15, 23, 42, 0.9)');
  strokeRoundRect(ctx, tlBoxX, tlBoxY, tlBoxW, tlBoxH, 22, 'rgba(148, 163, 184, 0.2)', 1.5);

  // 时间轴标题行
  text(
    ctx,
    isBefore ? '原始口播轨 · 红标为待删冗余气口' : isShrinking ? '词边界裁切 · 红标归零合拢' : '精剪双轨 · 空镜与大字压盖跳切缝',
    tlBoxX + 24,
    tlBoxY + 34,
    {
      size: 19,
      weight: 800,
      color: '#e2e8f0',
      maxWidth: tlBoxW - 140,
    },
  );
  text(ctx, `${currentDur.toFixed(1)}s`, tlBoxX + tlBoxW - 24, tlBoxY + 34, {
    size: 19,
    weight: 800,
    family: FONT_MONO,
    color: durColor,
    align: 'right',
  });

  // 轨道定义：4 段有效口播 + 3 段红标气口
  const trackX = tlBoxX + 24;
  const trackW = tlBoxW - 48;
  const speechTrackY = tlBoxY + 132;
  const speechTrackH = 74;

  // 背景轨道槽
  fillRoundRect(ctx, trackX, speechTrackY, trackW, speechTrackH, 12, 'rgba(30, 41, 59, 0.72)');

  const segments = [
    { kind: 'keep', baseW: 0.14, label: coreParts[0] || '句段1' },
    { kind: 'cut', baseW: 0.14, label: fillerItems[0] || '停顿' },
    { kind: 'keep', baseW: 0.16, label: coreParts[1] || '句段2' },
    { kind: 'cut', baseW: 0.12, label: fillerItems[1] || '嗯' },
    { kind: 'keep', baseW: 0.14, label: coreParts[2] || '句段3' },
    { kind: 'cut', baseW: 0.18, label: fillerItems[2] || '重来' },
    { kind: 'keep', baseW: 0.12, label: '收束' },
  ];

  // 收缩过程：cut 段宽度从 baseW 线性压到 0，keep 段左移合拢！
  let cursorX = trackX;
  const seamXs = [];
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const wFrac = seg.kind === 'cut' ? seg.baseW * (1 - shrinkP) : seg.baseW;
    const segW = wFrac * trackW;

    if (seg.kind === 'keep') {
      fillRoundRect(ctx, cursorX + 1.5, speechTrackY + 6, Math.max(2, segW - 3), speechTrackH - 12, 8, hexAlpha(accent, 0.24));
      strokeRoundRect(ctx, cursorX + 1.5, speechTrackY + 6, Math.max(2, segW - 3), speechTrackH - 12, 8, hexAlpha(accent, 0.72), 1.5);
      // 绘制模拟语声波形条
      const bars = Math.max(4, Math.floor((segW - 14) / 7));
      for (let b = 0; b < bars; b++) {
        const bx = cursorX + 8 + b * 7;
        const bh = 10 + Math.abs(Math.sin(b * 1.9 + i * 2.7)) * 24;
        fillRoundRect(ctx, bx, speechTrackY + speechTrackH - 14 - bh, 4, bh, 2, hexAlpha(accent, 0.85));
      }
      if (segW > 52) {
        text(ctx, seg.label, cursorX + segW / 2, speechTrackY + 22, {
          size: 14,
          weight: 800,
          color: '#f8fafc',
          align: 'center',
          baseline: 'middle',
          maxWidth: segW - 10,
        });
      }
    } else if (segW > 1.5) {
      // 红色待删气口区 + 顶部分类标签
      fillRoundRect(ctx, cursorX + 1, speechTrackY + 4, Math.max(2, segW - 2), speechTrackH - 8, 6, hexAlpha(cutAccent, 0.52));
      strokeRoundRect(ctx, cursorX + 1, speechTrackY + 4, Math.max(2, segW - 2), speechTrackH - 8, 6, cutAccent, 1.5);
      // 低平静音/杂音波纹
      const bars = Math.max(2, Math.floor((segW - 10) / 8));
      for (let b = 0; b < bars; b++) {
        const bx = cursorX + 6 + b * 8;
        const bh = 4 + (b % 2) * 3;
        fillRoundRect(ctx, bx, speechTrackY + speechTrackH - 14 - bh, 3, bh, 1.5, 'rgba(255,228,230,0.6)');
      }
      if (segW > 30) {
        ctx.save();
        ctx.globalAlpha = clamp(1 - shrinkP * 1.4, 0, 1);
        text(ctx, seg.label, cursorX + segW / 2, speechTrackY - 12, {
          size: 15,
          weight: 800,
          color: '#fda4af',
          align: 'center',
          baseline: 'alphabetic',
          maxWidth: segW + 12,
        });
        ctx.restore();
      }
      // 词边界裁切闪光线（在刚起切时闪亮）
      if (shrinkP > 0.02 && shrinkP < 0.85) {
        line(ctx, cursorX, speechTrackY - 4, cursorX, speechTrackY + speechTrackH + 4, seamAccent, 2.5);
        line(ctx, cursorX + segW, speechTrackY - 4, cursorX + segW, speechTrackY + speechTrackH + 4, seamAccent, 2.5);
      }
    } else {
      seamXs.push(cursorX);
    }
    cursorX += segW;
  }

  // 右侧收缩后空出的省时空白区（肉眼直接看懂省了近一半时长！）
  const savedW = trackX + trackW - cursorX;
  if (savedW > 34) {
    fillRoundRect(ctx, cursorX + 8, speechTrackY + 10, savedW - 12, speechTrackH - 20, 8, 'rgba(148, 163, 184, 0.07)');
    text(ctx, `省去 ${(durPair.before - currentDur).toFixed(1)}s`, cursorX + savedW / 2, speechTrackY + speechTrackH / 2, {
      size: 16,
      weight: 800,
      family: FONT_MONO,
      color: '#94a3b8',
      align: 'center',
      baseline: 'middle',
      maxWidth: savedW - 16,
    });
  }

  // 跳切缝标记与上方空镜/大字压切轨（合拢后精准盖住跳切缝！）
  const brollTrackY = tlBoxY + 68;
  const brollTrackH = 44;
  if (layerP > 0.02) {
    ctx.save();
    ctx.globalAlpha = layerP;
    const coverStartX = seamXs.length >= 1 ? Math.max(trackX + 20, seamXs[0] - 26) : trackX + trackW * 0.14;
    const coverEndX = seamXs.length >= 3 ? Math.min(cursorX - 6, seamXs[2] + 34) : cursorX - 10;
    const coverW = Math.max(120, coverEndX - coverStartX);
    const slideY = (1 - layerP) * -18;
    fillRoundRect(ctx, coverStartX, brollTrackY + slideY, coverW, brollTrackH, 10, hexAlpha(brollAccent, 0.34));
    strokeRoundRect(ctx, coverStartX, brollTrackY + slideY, coverW, brollTrackH, 10, brollAccent, 2);
    text(ctx, `空镜 + 大字压切：${brollLabel} · ${brollBigWord}`, coverStartX + coverW / 2, brollTrackY + slideY + brollTrackH / 2, {
      size: 16,
      weight: 800,
      color: '#f8fafc',
      align: 'center',
      baseline: 'middle',
      maxWidth: coverW - 18,
    });
    // 黄色虚线竖连跳切缝
    for (const sx of seamXs) {
      line(ctx, sx, brollTrackY + brollTrackH + 2, sx, speechTrackY + speechTrackH + 8, seamAccent, 2);
      fillCircle(ctx, sx, speechTrackY + speechTrackH + 8, 4, seamAccent);
    }
    ctx.restore();
  }

  // 轨道下方说明行
  text(
    ctx,
    layerP > 0.4 ? '黄点 = 删气口产生的跳切缝，由上方空镜无缝压盖' : `3 处冗余气口：${fillerItems.slice(0, 3).join(' / ')}`,
    tlBoxX + 24,
    tlBoxY + 246,
    {
      size: 16,
      weight: 700,
      color: layerP > 0.4 ? seamAccent : '#fda4af',
      maxWidth: tlBoxW - 48,
    },
  );

  // 播放头扫线
  const playProgress = isBefore
    ? clamp(t / 2.2, 0, 1)
    : isShrinking
      ? clamp((t - 2.2) / 2.2, 0, 0.72)
      : clamp((t - 4.4) / 2.8, 0, 1);
  const playEnd = isAfter ? cursorX : trackX + trackW;
  const playX = lerp(trackX + 4, Math.max(trackX + 40, playEnd - 4), playProgress);
  line(ctx, playX, tlBoxY + 62, playX, speechTrackY + speechTrackH + 14, '#ffffff', 2.5);
  fillCircle(ctx, playX, tlBoxY + 62, 5, '#ffffff');

  // 5. 底部同内容前后对照总结卡（固定在安全区，让观众静音一眼核对剪前 vs 剪后）
  const footY = height - 216;
  const footH = 160;
  fillRoundRect(ctx, 36, footY, width - 72, footH, 22, 'rgba(12, 18, 30, 0.94)');
  strokeRoundRect(ctx, 36, footY, width - 72, footH, 22, hexAlpha(isAfter ? accent : cutAccent, 0.5), 2);

  // 左侧：剪前
  const halfW = (width - 72) / 2;
  fillRoundRect(ctx, 52, footY + 20, halfW - 24, footH - 40, 14, 'rgba(244, 63, 94, 0.12)');
  text(ctx, `剪前 · ${durPair.before.toFixed(1)}s`, 68, footY + 52, {
    size: 20,
    weight: 900,
    family: FONT_MONO,
    color: '#fda4af',
  });
  text(ctx, `夹杂 ${fillerItems.slice(0, 3).join(' / ')}`, 68, footY + 88, {
    size: 18,
    weight: 700,
    color: '#e2e8f0',
    maxWidth: halfW - 52,
  });
  text(ctx, '句子破碎 · 硬删又跳切', 68, footY + 118, {
    size: 15,
    weight: 600,
    color: '#94a3b8',
    maxWidth: halfW - 52,
  });

  // 右侧：剪后
  const rightX = 36 + halfW + 8;
  fillRoundRect(ctx, rightX, footY + 20, halfW - 24, footH - 40, 14, hexAlpha(accent, isAfter ? 0.2 : 0.1));
  strokeRoundRect(ctx, rightX, footY + 20, halfW - 24, footH - 40, 14, hexAlpha(accent, isAfter ? 0.85 : 0.25), 2);
  text(ctx, `剪后 · ${durPair.after.toFixed(1)}s (−${savedPct}%)`, rightX + 16, footY + 52, {
    size: 20,
    weight: 900,
    family: FONT_MONO,
    color: accent,
    maxWidth: halfW - 48,
  });
  text(ctx, `${brollLabel} + ${brollBigWord}`, rightX + 16, footY + 88, {
    size: 18,
    weight: 800,
    color: '#ffffff',
    maxWidth: halfW - 48,
  });
  text(ctx, '气口清零 · 空镜盖住跳切', rightX + 16, footY + 118, {
    size: 15,
    weight: 700,
    color: '#cbd5e1',
    maxWidth: halfW - 48,
  });
}
