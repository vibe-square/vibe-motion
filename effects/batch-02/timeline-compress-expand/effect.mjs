import {
  clamp,
  ease,
  lerp,
  ramp,
  tween,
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
  line,
  linearGradient,
  radialGradient,
  text,
  hexAlpha,
  pill,
  drawVignette,
} from '../../shared/draw.mjs';

/**
 * 时间轴压缩与局部展开（9:16 竖屏 · 720×1280 · 30fps · 6.8s）
 *   0.00–1.30s  顶部全局长跨度时间轴压缩呈现，衬托一处极窄的异常尖峰
 *   1.30–2.60s  取景框锁定窄窗口，梯形放大射线向下平滑展开局部详图时间轴
 *   2.60–5.10s  局部轴内按时间顺序依次点亮 4 个里程碑节点与同步曲线
 *   5.10–6.80s  底部全局/局部双尺度结论卡定格，留足 1.4s+ 阅读停顿
 */
export const DURATION = 6.8;

const DEFAULT_PARAMS = {
  时间轴主题: '一次 24 小时系统故障复盘（示意）',
  全局跨度: '全天 24 小时（00:00–24:00）',
  局部窗口: '14:00–14:12 · 仅占全天 0.8%',
  关键节点四步: '14:00 推送配置｜14:03 连接池打满｜14:07 触发自动熔断｜14:12 回滚恢复正常',
};

function parseSteps(raw, fallback) {
  const parts = String(raw || '')
    .split(/[｜|；;，,]/)
    .map((s) => s.trim())
    .filter(Boolean);
  return [0, 1, 2, 3].map((i) => {
    const str = parts[i] || fallback[i];
    const m = /^(\S+)\s+(.+)$/.exec(str);
    return m ? { time: m[1], desc: m[2] } : { time: `T${i + 1}`, desc: str };
  });
}

function buildModel(params) {
  const title = pickText(params, '时间轴主题', DEFAULT_PARAMS.时间轴主题);
  const globalSpan = pickText(params, '全局跨度', DEFAULT_PARAMS.全局跨度);
  const localWin = pickText(params, '局部窗口', DEFAULT_PARAMS.局部窗口);
  const steps = parseSteps(pickText(params, '关键节点四步', DEFAULT_PARAMS.关键节点四步), [
    '14:00 推送配置',
    '14:03 连接池打满',
    '14:07 触发自动熔断',
    '14:12 回滚恢复正常',
  ]);

  const isAgent = hasAny(`${title} ${globalSpan} ${localWin}`, ['60 秒', 'Agent', '推理', '链路', '检索']);
  if (isAgent) {
    return {
      title,
      globalSpan,
      localWin,
      steps,
      globalTicks: ['00s', '15s', '30s', '45s', '60s'],
      winStartFrac: 22 / 60, // 0.367
      winEndFrac: 30 / 60, // 0.500
      localPosFracs: [0.06, 0.31, 0.65, 0.94],
      localHeights: [0.24, 0.92, 0.72, 0.22],
      summaryHead: '占全链路 13.3% 的 8 秒，吃掉 68% 等待时间',
      summarySub: '上方总轴保住 60 秒全局比例，下方局部轴把超时与切源四步摊开看清',
      palette: {
        bgTop: '#100D1D',
        bgBot: '#070610',
        cardBg: 'rgba(242, 238, 255, 0.044)',
        cardStroke: 'rgba(182, 168, 255, 0.16)',
        ink: '#F5F3FC',
        muted: 'rgba(218, 212, 240, 0.62)',
        base: '#5C7FA8',
        alert: '#C58BFF',
        peak: '#FF8663',
        ok: '#44E5B5',
      },
    };
  }

  return {
    title,
    globalSpan,
    localWin,
    steps,
    globalTicks: ['00:00', '06:00', '12:00', '18:00', '24:00'],
    winStartFrac: 14 / 24, // 0.583
    winEndFrac: 14.7 / 24, // 视觉可点选最小宽，标签严标 0.8%
    localPosFracs: [0.06, 0.31, 0.63, 0.94],
    localHeights: [0.22, 0.94, 0.64, 0.18],
    summaryHead: '只占全天 0.8% 的 12 分钟，承载 94% 告警量',
    summarySub: '双轴同屏：上轴压缩 24 小时不丢尺度，下轴展开 4 步还原故障闭环',
    palette: {
      bgTop: '#0A121D',
      bgBot: '#060A11',
      cardBg: 'rgba(235, 246, 255, 0.042)',
      cardStroke: 'rgba(148, 204, 255, 0.16)',
      ink: '#F2F7FB',
      muted: 'rgba(205, 224, 242, 0.62)',
      base: '#4C7A9E',
      alert: '#FF7852',
      peak: '#FF5D6C',
      ok: '#3CE0B0',
    },
  };
}

function drawPhaseStrip(ctx, t, pal) {
  const steps = [
    { num: '01', label: '全局压缩', start: 0, end: 1.3 },
    { num: '02', label: '梯形展开', start: 1.3, end: 2.6 },
    { num: '03', label: '逐点拆解', start: 2.6, end: DURATION },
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
    const tone = idx === 2 ? pal.ok : pal.alert;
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

  ctx.fillStyle = radialGradient(ctx, 360, 560, 20, 480, [
    [0, hexAlpha(pal.alert, 0.1)],
    [1, 'rgba(0,0,0,0)'],
  ]);
  ctx.fillRect(0, 0, 720, 1280);

  // 2. 顶部标题区
  const headIn = 0.42 + 0.58 * ramp(t, 0, 0.35, ease.outCubic);
  pill(ctx, '结构动画 · 双轴缩放', 56, 68, {
    size: 16,
    weight: 700,
    family: FONT_SANS,
    bg: hexAlpha(pal.alert, 0.16),
    fg: pal.alert,
    stroke: hexAlpha(pal.alert, 0.48),
    padX: 14,
    padY: 7,
    alpha: headIn,
  });
  text(ctx, '全局 × 局部同屏', 664, 68, {
    size: 16,
    weight: 600,
    family: FONT_MONO,
    color: pal.muted,
    align: 'right',
    baseline: 'middle',
    maxWidth: 160,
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

  // 3. 上部全局压缩总览轴卡片（y = 216..428）
  const cardX = 56;
  const cardW = 608;
  const topCardY = 216;
  const topCardH = 212;
  fillRoundRect(ctx, cardX, topCardY, cardW, topCardH, 24, pal.cardBg);
  strokeRoundRect(ctx, cardX, topCardY, cardW, topCardH, 24, pal.cardStroke, 1.5);

  const gIn = 0.45 + 0.55 * ramp(t, 0, 0.5, ease.outCubic);
  text(ctx, `全局视角 · ${m.globalSpan}`, cardX + 24, topCardY + 32, {
    size: 18,
    weight: 800,
    color: pal.ink,
    baseline: 'middle',
    maxWidth: 420,
    alpha: gIn,
  });
  pill(ctx, '真实跨度压缩', cardX + cardW - 24, topCardY + 32, {
    size: 14,
    weight: 700,
    family: FONT_SANS,
    bg: 'rgba(255,255,255,0.07)',
    fg: pal.muted,
    align: 'right',
    padX: 11,
    padY: 5,
    alpha: gIn,
  });

  // 全局 48 段细柱（几乎全是低位平稳基线，只有窄窗口内出现高尖峰）
  const gAxisX = cardX + 32;
  const gAxisW = cardW - 64; // 544px
  const gAxisBot = topCardY + 162;
  const gMaxH = 88;
  const barCount = 48;
  const barStep = gAxisW / barCount;

  const winX1 = gAxisX + m.winStartFrac * gAxisW;
  const winX2 = gAxisX + m.winEndFrac * gAxisW;
  const winW = Math.max(18, winX2 - winX1);

  for (let i = 0; i < barCount; i++) {
    const frac = (i + 0.5) / barCount;
    const inWin = frac >= m.winStartFrac - 0.01 && frac <= m.winEndFrac + 0.01;
    const bx = gAxisX + i * barStep + 1.5;
    const bw = Math.max(4, barStep - 3);
    const wave = 0.11 + 0.05 * Math.sin(i * 1.7);
    const h = (inWin ? 0.88 - Math.abs(frac - (m.winStartFrac + m.winEndFrac) * 0.5) * 3 : wave) * gMaxH;
    fillRoundRect(
      ctx,
      bx,
      gAxisBot - h,
      bw,
      h,
      2,
      inWin ? pal.peak : hexAlpha(pal.base, 0.55 * gIn),
    );
  }

  // 全局横轴基线与 5 个刻度
  line(ctx, gAxisX, gAxisBot + 2, gAxisX + gAxisW, gAxisBot + 2, 'rgba(255,255,255,0.28)', 1.8);
  m.globalTicks.forEach((tk, idx) => {
    const tx = gAxisX + (idx / (m.globalTicks.length - 1)) * gAxisW;
    text(ctx, tk, tx, gAxisBot + 24, {
      size: 14,
      weight: 700,
      family: FONT_MONO,
      color: pal.muted,
      align: idx === 0 ? 'left' : idx === m.globalTicks.length - 1 ? 'right' : 'center',
      baseline: 'middle',
      alpha: gIn,
    });
  });

  // 窄窗口锁定取景框
  const lensLock = tween(t, 1.25, 1.85, ease.outCubic);
  if (lensLock > 0.01) {
    const bx = winX1 - 4;
    const by = gAxisBot - gMaxH - 8;
    const bh = gMaxH + 12;
    fillRoundRect(ctx, bx, by, winW + 8, bh, 8, hexAlpha(pal.alert, 0.18 * lensLock));
    strokeRoundRect(ctx, bx, by, winW + 8, bh, 8, hexAlpha(pal.alert, 0.95 * lensLock), 2.4);
  }

  // 4. 梯形放大射线（平滑从上部窄窗口扇形展开至下部局部时间轴卡片顶部 y = 428..500）
  const rayP = tween(t, 1.45, 2.45, ease.inOutCubic);
  const localCardY = 500;
  const localCardH = 556;
  if (rayP > 0.01) {
    const topL = winX1 - 4;
    const topR = winX1 + winW + 4;
    const topY = gAxisBot + 4;
    const botL = lerp(topL, cardX + 20, rayP);
    const botR = lerp(topR, cardX + cardW - 20, rayP);
    const botY = lerp(topY, localCardY + 4, rayP);

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(topL, topY);
    ctx.lineTo(topR, topY);
    ctx.lineTo(botR, botY);
    ctx.lineTo(botL, botY);
    ctx.closePath();
    ctx.fillStyle = linearGradient(ctx, 0, topY, 0, localCardY, [
      [0, hexAlpha(pal.alert, 0.34 * rayP)],
      [1, hexAlpha(pal.alert, 0.06 * rayP)],
    ]);
    ctx.fill();

    // 左右两条亮边射线
    line(ctx, topL, topY, botL, botY, hexAlpha(pal.alert, 0.78 * rayP), 2);
    line(ctx, topR, topY, botR, botY, hexAlpha(pal.alert, 0.78 * rayP), 2);
    ctx.restore();

    // 中间放大倍数/窗口胶囊
    pill(ctx, `局部展开 · ${m.localWin}`, 360, (topY + localCardY) * 0.5 + 4, {
      size: 15,
      weight: 800,
      family: FONT_SANS,
      bg: '#101826',
      fg: pal.alert,
      stroke: hexAlpha(pal.alert, 0.72),
      align: 'center',
      padX: 14,
      padY: 6,
      alpha: ramp(t, 1.85, 0.4, ease.outCubic),
    });
  }

  // 5. 下部局部详图时间轴卡片（y = 500..1056）
  const localIn = ramp(t, 2.05, 0.55, ease.outCubic);
  if (localIn > 0.01) {
    ctx.save();
    ctx.globalAlpha *= localIn;
    fillRoundRect(ctx, cardX, localCardY, cardW, localCardH, 24, pal.cardBg);
    strokeRoundRect(ctx, cardX, localCardY, cardW, localCardH, 24, hexAlpha(pal.alert, 0.42), 1.8);

    text(ctx, '局部详图 · 关键 4 步逐点拆解', cardX + 24, localCardY + 32, {
      size: 18,
      weight: 800,
      color: pal.alert,
      baseline: 'middle',
      maxWidth: cardW - 48,
    });

    // 局部走势曲线区（y = localCardY + 68..224）
    const lx = cardX + 36;
    const lw = cardW - 72; // 536px
    const curveTop = localCardY + 68;
    const curveBot = localCardY + 218;
    const curveH = curveBot - curveTop;

    // 柔和水平网格线
    for (let g = 0; g <= 2; g++) {
      const gy = curveTop + (g / 2) * curveH;
      line(ctx, lx, gy, lx + lw, gy, 'rgba(255,255,255,0.07)', 1);
    }

    // 局部轴线
    line(ctx, lx, curveBot, lx + lw, curveBot, 'rgba(255,255,255,0.3)', 2);

    // 4 个里程碑节点坐标
    const pts = m.localPosFracs.map((f, idx) => ({
      x: lx + f * lw,
      y: curveBot - m.localHeights[idx] * (curveH - 20) - 10,
    }));

    // 曲线按进度沿 4 个节点推进绘制（2.55s..4.85s）
    const curveP = tween(t, 2.55, 4.85, ease.inOutCubic);
    const totalSegs = 60;
    const drawSegs = Math.max(1, Math.floor(totalSegs * curveP));

    // 分段线性+平滑插值
    const sampleY = (u) => {
      if (u <= m.localPosFracs[0]) return pts[0].y;
      if (u >= m.localPosFracs[3]) return pts[3].y;
      for (let i = 0; i < 3; i++) {
        const f0 = m.localPosFracs[i];
        const f1 = m.localPosFracs[i + 1];
        if (u >= f0 && u <= f1) {
          const k = ease.inOutCubic((u - f0) / (f1 - f0));
          return lerp(pts[i].y, pts[i + 1].y, k);
        }
      }
      return pts[3].y;
    };

    if (curveP > 0.01) {
      // 曲线下面积渐变
      ctx.beginPath();
      const firstX = lx + m.localPosFracs[0] * lw;
      ctx.moveTo(firstX, curveBot);
      for (let i = 0; i <= drawSegs; i++) {
        const u = lerp(m.localPosFracs[0], m.localPosFracs[3], i / totalSegs);
        ctx.lineTo(lx + u * lw, sampleY(u));
      }
      const endU = lerp(m.localPosFracs[0], m.localPosFracs[3], drawSegs / totalSegs);
      ctx.lineTo(lx + endU * lw, curveBot);
      ctx.closePath();
      ctx.fillStyle = linearGradient(ctx, 0, curveTop, 0, curveBot, [
        [0, hexAlpha(pal.peak, 0.28)],
        [1, hexAlpha(pal.peak, 0.02)],
      ]);
      ctx.fill();

      // 主曲线描边
      ctx.beginPath();
      for (let i = 0; i <= drawSegs; i++) {
        const u = lerp(m.localPosFracs[0], m.localPosFracs[3], i / totalSegs);
        const px = lx + u * lw;
        const py = sampleY(u);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.strokeStyle = linearGradient(ctx, lx, 0, lx + lw, 0, [
        [0, pal.alert],
        [0.35, pal.peak],
        [0.7, pal.alert],
        [1, pal.ok],
      ]);
      ctx.lineWidth = 3.8;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke();
    }

    // 逐个点亮曲线上的 4 个圆点 + 底部 2×2 里程碑事件卡片（零拥挤！）
    const stepStarts = [2.6, 3.25, 3.9, 4.55];
    const stepColors = [pal.alert, pal.peak, pal.alert, pal.ok];
    const gridTopY = localCardY + 258;
    const gridGapX = 16;
    const gridGapY = 16;
    const subW = (cardW - 48 - gridGapX) / 2;
    const subH = 126;

    m.steps.forEach((st, idx) => {
      const sIn = ramp(t, stepStarts[idx], 0.42, ease.outBack);
      const col = stepColors[idx];
      const pt = pts[idx];

      // 轴上垂线与发光点
      if (sIn > 0.05) {
        const a = clamp(sIn);
        ctx.save();
        ctx.setLineDash([3, 4]);
        line(ctx, pt.x, pt.y + 8, pt.x, curveBot, hexAlpha(col, 0.55 * a), 1.4);
        ctx.restore();

        fillCircle(ctx, pt.x, pt.y, 11 * a, hexAlpha(col, 0.25));
        fillCircle(ctx, pt.x, pt.y, 5.5 * a, col);
        strokeCircle(ctx, pt.x, pt.y, 5.5 * a, '#FFFFFF', 1.6);

        text(ctx, `0${idx + 1}`, pt.x, curveBot + 20, {
          size: 14,
          weight: 800,
          family: FONT_MONO,
          color: col,
          align: 'center',
          baseline: 'middle',
          alpha: a,
        });
      }

      // 下方 2×2 清晰事件卡片（01/02 在上排，03/04 在下排）
      const gx = cardX + 24 + (idx % 2) * (subW + gridGapX);
      const gy = gridTopY + Math.floor(idx / 2) * (subH + gridGapY);
      const cardA = 0.2 + 0.8 * clamp(sIn);
      ctx.save();
      ctx.globalAlpha *= cardA;
      fillRoundRect(
        ctx,
        gx,
        gy,
        subW,
        subH,
        16,
        sIn > 0.4 ? hexAlpha(col, 0.11) : 'rgba(255,255,255,0.025)',
      );
      strokeRoundRect(
        ctx,
        gx,
        gy,
        subW,
        subH,
        16,
        sIn > 0.4 ? hexAlpha(col, 0.65) : 'rgba(255,255,255,0.1)',
        sIn > 0.4 ? 1.8 : 1,
      );

      // 编号胶囊 + 时间戳
      pill(ctx, `0${idx + 1}`, gx + 16, gy + 32, {
        size: 14,
        weight: 800,
        family: FONT_MONO,
        bg: hexAlpha(col, 0.22),
        fg: col,
        padX: 10,
        padY: 4,
      });
      text(ctx, st.time, gx + 68, gy + 33, {
        size: 18,
        weight: 800,
        family: FONT_MONO,
        color: col,
        baseline: 'middle',
        maxWidth: subW - 86,
      });
      text(ctx, st.desc, gx + 18, gy + 82, {
        size: 21,
        weight: 800,
        color: pal.ink,
        baseline: 'middle',
        maxWidth: subW - 36,
      });
      ctx.restore();
    });

    ctx.restore();
  }

  // 6. 底部双尺度结论卡（y = 1078..1224，稳定停顿 1.5s）
  const footIn = ramp(t, 5.05, 0.5, ease.outCubic);
  const pulse = 0.5 + 0.5 * Math.sin(t * 3.8);
  const fy = 1078 + lerp(18, 0, footIn);
  ctx.save();
  ctx.globalAlpha *= 0.22 + 0.78 * footIn;
  fillRoundRect(ctx, cardX, fy, cardW, 142, 22, hexAlpha(pal.alert, 0.11));
  strokeRoundRect(ctx, cardX, fy, cardW, 142, 22, hexAlpha(pal.alert, 0.52), 1.6);
  fillCircle(ctx, cardX + 28, fy + 44, 5.8 + pulse * 1.5, pal.ok);
  text(ctx, m.summaryHead, cardX + 48, fy + 45, {
    size: 22,
    weight: 800,
    color: pal.ink,
    baseline: 'middle',
    maxWidth: cardW - 72,
  });
  text(ctx, m.summarySub, cardX + 26, fy + 96, {
    size: 16,
    weight: 600,
    color: pal.muted,
    baseline: 'middle',
    maxWidth: cardW - 52,
  });
  ctx.restore();

  drawVignette(ctx, 720, 1280, 0.22, '#000000');
  line(ctx, 56, 1254, 56 + 608 * clamp(t / DURATION), 1254, hexAlpha(pal.alert, 0.55), 3);

  ctx.restore();
}
