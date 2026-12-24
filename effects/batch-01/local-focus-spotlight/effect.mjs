import {
  clamp,
  ease,
  ramp,
  bell,
  lerp,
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
  fillEllipse,
  line,
  polyline,
  linearGradient,
  radialGradient,
  measure,
  text,
  hexAlpha,
  pill,
  spark,
  drawDotGrid,
  drawVignette,
} from '../../shared/draw.mjs';

/**
 * 局部聚焦（遮罩聚光推镜）
 * 0–0.85s   完整画面，信息拥挤。
 * 0.85–1.7  同一条推镜压暗其余区域，只让聚焦点一亮起。
 * 2.0–2.85  聚光孔平滑移到聚焦点二。
 * 3.15–4.0  移到聚焦点三。
 * 4.35–5.15 拉回全图，三个编号重点归位并保持连线。
 */
export const DURATION = 5.8;

const DEFAULT_PARAMS = {
  聚焦画面: '数据分析面板',
  聚焦点一: '顶部指标卡：本周转化率 38%',
  聚焦点二: '折线图：周三 14:00 的峰值',
  聚焦点三: '同步日志：第 3 条重试成功',
};

function splitPoint(raw) {
  const str = String(raw || '').trim();
  const parts = str.split(/\s*[：:]\s*/);
  if (parts.length >= 2) return { title: parts[0], detail: parts.slice(1).join('：') };
  return { title: str, detail: '' };
}

function makeTheme(params) {
  const code = hasAny(pickText(params, '聚焦画面', DEFAULT_PARAMS.聚焦画面), ['代码', '审查', '程序', 'IDE']);
  const raw = [
    pickText(params, '聚焦点一', DEFAULT_PARAMS.聚焦点一),
    pickText(params, '聚焦点二', DEFAULT_PARAMS.聚焦点二),
    pickText(params, '聚焦点三', DEFAULT_PARAMS.聚焦点三),
  ];
  const accent = code ? '#7CC8FF' : '#D5FF4C';
  const hot = code ? '#FF6B52' : '#FF7A45';

  // 每个聚焦点在底板世界坐标中的矩形与镜头目标屏幕位置、缩放
  const dashboardRects = [
    { cx: 127, cy: 177, w: 222, h: 188, s: { x: 360, y: 560 }, scale: 1.38 },
    { cx: 440, cy: 430, w: 364, h: 260, s: { x: 360, y: 560 }, scale: 1.3 },
    { cx: 360, cy: 1140, w: 648, h: 110, s: { x: 360, y: 600 }, scale: 1.12 },
  ];
  const codeRects = [
    { cx: 252, cy: 640, w: 436, h: 66, s: { x: 360, y: 590 }, scale: 1.5 },
    { cx: 593, cy: 250, w: 220, h: 332, s: { x: 360, y: 540 }, scale: 1.45 },
    { cx: 598, cy: 1162, w: 200, h: 100, s: { x: 360, y: 600 }, scale: 1.5 },
  ];
  return {
    code,
    accent,
    hot,
    raw,
    points: raw.map(splitPoint),
    rects: code ? codeRects : dashboardRects,
    screenName: pickText(params, '聚焦画面', DEFAULT_PARAMS.聚焦画面),
  };
}

/* ----------------------------- 镜头关键帧 ----------------------------- */

function buildKeys(theme) {
  const [r1, r2, r3] = theme.rects;
  // 全景状态留出顶部 HUD 独立空间（y=0..92）与底部收尾说明空间，避免标签压住看板标题或贴边
  const overview = {
    fx: 360, fy: 640, sx: 360, sy: 668, scale: 0.9, dim: 0,
    hole: { cx: 360, cy: 640, w: 2000, h: 2400 },
  };
  const k1 = { fx: r1.cx, fy: r1.cy, sx: r1.s.x, sy: r1.s.y, scale: r1.scale, dim: 1, hole: { cx: r1.cx, cy: r1.cy, w: r1.w, h: r1.h } };
  const k2 = { fx: r2.cx, fy: r2.cy, sx: r2.s.x, sy: r2.s.y, scale: r2.scale, dim: 1, hole: { cx: r2.cx, cy: r2.cy, w: r2.w, h: r2.h } };
  const k3 = { fx: r3.cx, fy: r3.cy, sx: r3.s.x, sy: r3.s.y, scale: r3.scale, dim: 1, hole: { cx: r3.cx, cy: r3.cy, w: r3.w, h: r3.h } };
  return [
    { t: 0.0, ...overview },
    { t: 0.85, ...overview },
    { t: 1.7, ...k1 },
    { t: 2.0, ...k1 },
    { t: 2.85, ...k2 },
    { t: 3.15, ...k2 },
    { t: 4.0, ...k3 },
    { t: 4.35, ...k3 },
    { t: 5.15, ...overview },
    { t: DURATION, ...overview },
  ];
}

function lerpState(a, b, u) {
  return {
    fx: lerp(a.fx, b.fx, u),
    fy: lerp(a.fy, b.fy, u),
    sx: lerp(a.sx, b.sx, u),
    sy: lerp(a.sy, b.sy, u),
    scale: lerp(a.scale, b.scale, u),
    dim: lerp(a.dim, b.dim, u),
    hole: {
      cx: lerp(a.hole.cx, b.hole.cx, u),
      cy: lerp(a.hole.cy, b.hole.cy, u),
      w: lerp(a.hole.w, b.hole.w, u),
      h: lerp(a.hole.h, b.hole.h, u),
    },
  };
}

function camStateAt(keys, t) {
  if (t <= keys[0].t) return { ...keys[0], hole: { ...keys[0].hole } };
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i];
    const b = keys[i + 1];
    if (t >= a.t && t <= b.t) {
      const u = b.t <= a.t ? 1 : ease.inOutCubic(clamp((t - a.t) / (b.t - a.t)));
      return lerpState(a, b, u);
    }
  }
  const last = keys[keys.length - 1];
  return { ...last, hole: { ...last.hole } };
}

function worldToScreen(cam, wx, wy) {
  return {
    x: (wx - cam.fx) * cam.scale + cam.sx,
    y: (wy - cam.fy) * cam.scale + cam.sy,
  };
}

/* ----------------------------- 底板一：数据分析面板 ----------------------------- */

function drawDashboard(ctx, t) {
  const bg = '#0D131C';
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 720, 1280);

  // 顶栏
  text(ctx, '增长看板', 26, 50, { size: 28, weight: 800, color: '#F2EFE6', baseline: 'middle' });
  pill(ctx, '本周 · 实时', 686, 50, {
    size: 17,
    family: FONT_SANS,
    weight: 600,
    bg: 'rgba(213,255,76,0.14)',
    fg: '#D5FF4C',
    align: 'right',
    padX: 13,
    padY: 7,
  });
  line(ctx, 24, 80, 696, 80, 'rgba(242,239,230,0.08)', 2);

  const card = 'rgba(242,239,230,0.055)';
  const stroke = 'rgba(242,239,230,0.1)';
  const muted = 'rgba(242,239,230,0.5)';

  // 三张指标卡
  const kpis = [
    { label: '本周转化率', value: '38%', delta: '▲ 6.2%', color: '#D5FF4C', pts: [0.2, 0.35, 0.28, 0.52, 0.48, 0.72, 0.9] },
    { label: '新增用户', value: '12.4k', delta: '▲ 3.1%', color: '#69C9FF', pts: [0.3, 0.32, 0.44, 0.4, 0.56, 0.66, 0.78] },
    { label: '客单价', value: '¥286', delta: '▼ 1.4%', color: '#FFB45C', pts: [0.6, 0.55, 0.66, 0.58, 0.5, 0.52, 0.47] },
  ];
  kpis.forEach((k, i) => {
    const x = 24 + i * 226;
    const y = 92;
    const w = 212;
    const h = 170;
    fillRoundRect(ctx, x, y, w, h, 22, card);
    strokeRoundRect(ctx, x, y, w, h, 22, stroke, 1.5);
    text(ctx, k.label, x + 18, y + 32, { size: 18, weight: 600, color: muted, baseline: 'middle' });
    text(ctx, k.value, x + 18, y + 82, { size: 44, weight: 800, family: FONT_MONO, color: '#F2EFE6', baseline: 'middle' });
    text(ctx, k.delta, x + 18, y + 124, { size: 17, weight: 700, family: FONT_MONO, color: k.color, baseline: 'middle' });
    // 迷你折线
    ctx.save();
    polyline(
      ctx,
      k.pts.map((p, j) => [x + 128 + j * 11, y + 132 - p * 46]),
      hexAlpha(k.color, 0.75),
      2.5,
    );
    ctx.restore();
    fillCircle(ctx, x + 128 + 6 * 11, y + 132 - k.pts[6] * 46, 3.5, k.color);
  });

  // 折线图卡
  const cx = 24;
  const cy = 282;
  const cw = 672;
  const ch = 410;
  fillRoundRect(ctx, cx, cy, cw, ch, 24, card);
  strokeRoundRect(ctx, cx, cy, cw, ch, 24, stroke, 1.5);
  text(ctx, '每日转化趋势', cx + 22, cy + 36, { size: 22, weight: 800, color: '#F2EFE6', baseline: 'middle' });
  // 图例
  fillCircle(ctx, cx + 470, cy + 36, 5, '#5ED6C2');
  text(ctx, '转化', cx + 482, cy + 37, { size: 16, weight: 600, color: muted, baseline: 'middle' });
  fillCircle(ctx, cx + 548, cy + 36, 5, '#FFB45C');
  text(ctx, '访问', cx + 560, cy + 37, { size: 16, weight: 600, color: muted, baseline: 'middle' });

  const px0 = 70;
  const px1 = 662;
  const py0 = 352;
  const py1 = 590;
  // 网格
  for (let i = 0; i <= 4; i++) {
    const yy = py0 + ((py1 - py0) * i) / 4;
    line(ctx, px0, yy, px1, yy, 'rgba(242,239,230,0.07)', 1.5);
    text(ctx, `${100 - i * 25}`, px0 - 12, yy, { size: 13, weight: 600, family: FONT_MONO, color: 'rgba(242,239,230,0.32)', align: 'right', baseline: 'middle' });
  }
  const days = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
  const conv = [0.36, 0.42, 0.62, 0.5, 0.68, 0.57, 0.76];
  const visit = [0.52, 0.46, 0.5, 0.44, 0.56, 0.5, 0.6];
  const xs = days.map((_, i) => px0 + i * ((px1 - px0) / 6));
  const toY = (v) => py1 - v * (py1 - py0);
  days.forEach((d, i) => {
    text(ctx, d, xs[i], py1 + 22, { size: 15, weight: 600, color: muted, align: 'center', baseline: 'middle' });
  });
  // 访问曲线（虚线）
  ctx.save();
  ctx.setLineDash([6, 8]);
  polyline(ctx, xs.map((x, i) => [x, toY(visit[i])]), 'rgba(255,180,92,0.65)', 3);
  ctx.restore();
  // 转化曲线 + 面积
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(xs[0], py1);
  xs.forEach((x, i) => ctx.lineTo(x, toY(conv[i])));
  ctx.lineTo(xs[6], py1);
  ctx.closePath();
  ctx.fillStyle = linearGradient(ctx, 0, py0, 0, py1, [
    [0, 'rgba(94,214,194,0.3)'],
    [1, 'rgba(94,214,194,0)'],
  ]);
  ctx.fill();
  ctx.restore();
  polyline(ctx, xs.map((x, i) => [x, toY(conv[i])]), '#5ED6C2', 4.5);
  // 峰值点：周三 14:00（index 3 附近）
  const peakX = xs[3] + 26;
  const peakY = toY(0.62) - 6;
  ctx.save();
  ctx.setLineDash([5, 6]);
  line(ctx, peakX, py0 + 10, peakX, py1, 'rgba(213,255,76,0.5)', 2);
  ctx.restore();
  fillCircle(ctx, peakX, peakY, 20, 'rgba(213,255,76,0.2)');
  fillCircle(ctx, peakX, peakY, 9, '#D5FF4C');
  strokeCircle(ctx, peakX, peakY, 9, '#0D131C', 2.5);
  // 峰值标签
  fillRoundRect(ctx, peakX - 4, peakY - 56, 156, 38, 12, '#D5FF4C');
  text(ctx, '周三 14:00 峰值', peakX + 74, peakY - 36, { size: 17, weight: 800, color: '#0D131C', align: 'center', baseline: 'middle' });
  // 其它散点
  xs.forEach((x, i) => {
    if (i === 3) return;
    fillCircle(ctx, x, toY(conv[i]), 6, '#5ED6C2');
    strokeCircle(ctx, x, toY(conv[i]), 6, '#0D131C', 2);
  });

  // 两列小卡：渠道来源 + 留存
  const twoY = 712;
  const twoH = 214;
  fillRoundRect(ctx, 24, twoY, 316, twoH, 22, card);
  strokeRoundRect(ctx, 24, twoY, 316, twoH, 22, stroke, 1.5);
  text(ctx, '渠道来源', 44, twoY + 32, { size: 20, weight: 800, color: '#F2EFE6', baseline: 'middle' });
  const bars = [
    ['自然搜索', 0.42, '#5ED6C2'],
    ['内容推荐', 0.31, '#69C9FF'],
    ['直接访问', 0.18, '#FFB45C'],
    ['其他渠道', 0.09, 'rgba(242,239,230,0.3)'],
  ];
  bars.forEach(([name, v, color], i) => {
    const yy = twoY + 70 + i * 34;
    text(ctx, name, 44, yy, { size: 15, weight: 600, color: muted, baseline: 'middle' });
    fillRoundRect(ctx, 128, yy - 6, 136, 12, 6, 'rgba(242,239,230,0.09)');
    fillRoundRect(ctx, 128, yy - 6, 136 * v * 2, 12, 6, color);
    text(ctx, `${Math.round(v * 100)}%`, 316, yy, { size: 14, weight: 700, family: FONT_MONO, color: '#F2EFE6', align: 'right', baseline: 'middle' });
  });

  fillRoundRect(ctx, 360, twoY, 336, twoH, 22, card);
  strokeRoundRect(ctx, 360, twoY, 336, twoH, 22, stroke, 1.5);
  text(ctx, '次日留存', 382, twoY + 32, { size: 20, weight: 800, color: '#F2EFE6', baseline: 'middle' });
  strokeCircle(ctx, 456, twoY + 126, 52, 'rgba(242,239,230,0.12)', 12);
  ctx.save();
  ctx.strokeStyle = '#D5FF4C';
  ctx.lineWidth = 12;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(456, twoY + 126, 52, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * 0.68);
  ctx.stroke();
  ctx.restore();
  text(ctx, '68%', 456, twoY + 128, { size: 26, weight: 800, family: FONT_MONO, color: '#F2EFE6', align: 'center', baseline: 'middle' });
  const stats = [['老用户', '74%'], ['新用户', '52%'], ['回访', '31%']];
  stats.forEach(([k, v], i) => {
    const yy = twoY + 86 + i * 34;
    text(ctx, k, 542, yy, { size: 16, weight: 600, color: muted, baseline: 'middle' });
    text(ctx, v, 672, yy, { size: 17, weight: 700, family: FONT_MONO, color: '#F2EFE6', align: 'right', baseline: 'middle' });
  });

  // 同步日志卡
  const logY = 946;
  fillRoundRect(ctx, 24, logY, 672, 278, 24, card);
  strokeRoundRect(ctx, 24, logY, 672, 278, 24, stroke, 1.5);
  text(ctx, '同步日志', 46, logY + 32, { size: 20, weight: 800, color: '#F2EFE6', baseline: 'middle' });
  pill(ctx, '4 条记录', 672, logY + 32, {
    size: 15,
    family: FONT_SANS,
    weight: 600,
    bg: 'rgba(242,239,230,0.08)',
    fg: muted,
    align: 'right',
    padX: 12,
    padY: 6,
  });
  const logs = [
    ['01', '请求超时 · 504', '14:02:11', '#8A93A3'],
    ['02', '自动回退 · 307', '14:02:13', '#FFB45C'],
    ['03', '重试成功 · 200 OK', '14:02:15', '#D5FF4C'],
    ['04', '写入队列 · 完成', '14:02:16', '#69C9FF'],
  ];
  logs.forEach(([no, msg, tm, color], i) => {
    const ry = logY + 62 + i * 52;
    const active = i === 2;
    fillRoundRect(ctx, 40, ry, 640, 44, 12, active ? 'rgba(213,255,76,0.14)' : 'rgba(242,239,230,0.03)');
    if (active) strokeRoundRect(ctx, 40, ry, 640, 44, 12, 'rgba(213,255,76,0.5)', 2);
    fillCircle(ctx, 62, ry + 22, 6, color);
    text(ctx, no, 80, ry + 23, { size: 15, weight: 700, family: FONT_MONO, color: 'rgba(242,239,230,0.45)', baseline: 'middle' });
    text(ctx, msg, 116, ry + 23, { size: 20, weight: 700, color: active ? '#D5FF4C' : 'rgba(242,239,230,0.78)', baseline: 'middle' });
    text(ctx, tm, 660, ry + 23, { size: 15, weight: 600, family: FONT_MONO, color: muted, align: 'right', baseline: 'middle' });
  });
}

/* ----------------------------- 底板二：代码审查面板 ----------------------------- */

function drawCodePanel(ctx, t) {
  ctx.fillStyle = '#0E131A';
  ctx.fillRect(0, 0, 720, 1280);
  // 顶栏
  text(ctx, '代码审查', 24, 48, { size: 27, weight: 800, color: '#EEF2F7', baseline: 'middle' });
  pill(ctx, 'PR #128 · retry.ts', 696, 48, {
    size: 16,
    family: FONT_MONO,
    weight: 600,
    bg: 'rgba(124,200,255,0.12)',
    fg: '#7CC8FF',
    align: 'right',
    padX: 12,
    padY: 7,
  });
  line(ctx, 20, 78, 700, 78, 'rgba(238,242,247,0.08)', 2);

  // 编辑器面板
  fillRoundRect(ctx, 20, 100, 448, 880, 22, 'rgba(238,242,247,0.045)');
  strokeRoundRect(ctx, 20, 100, 448, 880, 22, 'rgba(238,242,247,0.1)', 1.5);
  // 文件标签
  fillRoundRect(ctx, 20, 100, 448, 50, 22, 'rgba(238,242,247,0.07)');
  fillRoundRect(ctx, 20, 128, 448, 22, 0, 'rgba(238,242,247,0.07)');
  fillRoundRect(ctx, 38, 116, 128, 34, 10, '#1B2633');
  text(ctx, 'retry.ts', 58, 133, { size: 16, weight: 700, family: FONT_MONO, color: '#EEF2F7', baseline: 'middle' });

  const codeLines = [
    'export async function pay(req) {',
    '  const order = await load(req.id)',
    '  if (!order) return fail(404)',
    '  const user = order.user',
    '  const retry = req.retry ?? 0',
    '  const trace = startTrace("pay")',
    '',
    '  try {',
    '    return await charge(order)',
    '  } catch (err) {',
    '    trace.error(err)',
    '    if (user.profile.id === null)',
    '    return retryPay(order, retry)',
    '  } finally {',
    '    trace.end()',
    '  }',
    '}',
  ];
  const lineY = (n) => 176 + n * 44;
  codeLines.forEach((ln, i) => {
    const n = i + 1;
    const yy = lineY(n);
    const bug = n === 12;
    if (bug) {
      fillRoundRect(ctx, 30, yy - 21, 428, 42, 10, 'rgba(255,107,82,0.16)');
      fillRoundRect(ctx, 30, yy - 21, 5, 42, 2.5, '#FF6B52');
      fillCircle(ctx, 434, yy, 5, '#FF6B52');
    }
    text(ctx, String(n).padStart(2, ' '), 62, yy + 1, {
      size: 18,
      weight: 600,
      family: FONT_MONO,
      color: bug ? '#FF8B76' : 'rgba(238,242,247,0.32)',
      align: 'right',
      baseline: 'middle',
    });
    text(ctx, ln || ' ', 82, yy + 1, {
      size: 18,
      weight: bug ? 800 : 600,
      family: FONT_MONO,
      color: bug ? '#FFB4A4' : n === 11 || n === 13 ? '#C7D3E0' : 'rgba(238,242,247,0.82)',
      baseline: 'middle',
      maxWidth: 360,
      minSize: 12,
    });
    if (bug) {
      // 在空指针读取处画红框
      const preW = measure(ctx, '    if (', 18, 800, FONT_MONO);
      const tokW = measure(ctx, 'user.profile.id', 18, 800, FONT_MONO);
      strokeRoundRect(ctx, 82 + preW - 4, yy - 15, tokW + 8, 30, 6, '#FF6B52', 2.5);
    }
  });

  // 右侧报错堆栈面板（聚焦点二）
  fillRoundRect(ctx, 484, 86, 218, 330, 20, 'rgba(255,107,82,0.08)');
  strokeRoundRect(ctx, 484, 86, 218, 330, 20, 'rgba(255,107,82,0.35)', 1.5);
  pill(ctx, 'TypeError', 502, 116, {
    size: 15,
    family: FONT_MONO,
    weight: 700,
    bg: 'rgba(255,107,82,0.2)',
    fg: '#FF8B76',
    padX: 10,
    padY: 6,
  });
  text(ctx, '报错堆栈', 502, 150, { size: 19, weight: 800, color: '#EEF2F7', baseline: 'middle' });
  text(ctx, '无法读取 null 的', 502, 188, { size: 15, weight: 600, color: 'rgba(238,242,247,0.78)', baseline: 'middle' });
  text(ctx, '“profile” 属性', 502, 212, { size: 15, weight: 600, color: '#FFB4A4', baseline: 'middle' });
  const stack = [
    'at pay (retry.ts:12:18)',
    'at retryPay (retry.ts:13)',
    'at handler (api.ts:44)',
    'at run (queue.ts:21)',
  ];
  stack.forEach((s, i) => {
    text(ctx, s, 502, 252 + i * 30, {
      size: 12.5,
      weight: i === 0 ? 700 : 500,
      family: FONT_MONO,
      color: i === 0 ? '#FFD7CE' : 'rgba(238,242,247,0.55)',
      baseline: 'middle',
      maxWidth: 186,
      minSize: 10.5,
    });
  });

  // 中部“影响范围”小卡，增加信息密度
  fillRoundRect(ctx, 484, 436, 218, 244, 20, 'rgba(238,242,247,0.045)');
  strokeRoundRect(ctx, 484, 436, 218, 244, 20, 'rgba(238,242,247,0.1)', 1.5);
  text(ctx, '影响范围', 502, 466, { size: 19, weight: 800, color: '#EEF2F7', baseline: 'middle' });
  const scope = [['触发路径', '支付回调'], ['风险等级', '高'], ['影响订单', '约 12%']];
  scope.forEach(([k, v], i) => {
    const yy = 508 + i * 48;
    text(ctx, k, 502, yy, { size: 14, weight: 600, color: 'rgba(238,242,247,0.5)', baseline: 'middle' });
    text(ctx, v, 684, yy, { size: 15, weight: 700, color: i === 1 ? '#FF8B76' : '#EEF2F7', align: 'right', baseline: 'middle' });
    line(ctx, 502, yy + 22, 684, yy + 22, 'rgba(238,242,247,0.07)', 1.5);
  });

  // 代码下方文件列表（增加信息密度）
  fillRoundRect(ctx, 484, 700, 218, 280, 20, 'rgba(238,242,247,0.045)');
  strokeRoundRect(ctx, 484, 700, 218, 280, 20, 'rgba(238,242,247,0.1)', 1.5);
  text(ctx, '相关文件', 502, 730, { size: 19, weight: 800, color: '#EEF2F7', baseline: 'middle' });
  [['retry.ts', '修改 +4 −1'], ['api.ts', '未变更'], ['queue.ts', '未变更'], ['pay.test.ts', '待补充']].forEach(([f, s], i) => {
    const yy = 770 + i * 48;
    fillCircle(ctx, 508, yy, 4, i === 0 ? '#7CC8FF' : 'rgba(238,242,247,0.3)');
    text(ctx, f, 522, yy, { size: 15, weight: 600, family: FONT_MONO, color: '#EEF2F7', baseline: 'middle' });
    text(ctx, s, 686, yy + 20, { size: 12, weight: 500, color: 'rgba(238,242,247,0.45)', align: 'right', baseline: 'middle' });
  });

  // 底部修复建议栏（聚焦点三）
  fillRoundRect(ctx, 20, 1000, 680, 236, 24, 'rgba(238,242,247,0.055)');
  strokeRoundRect(ctx, 20, 1000, 680, 236, 24, 'rgba(238,242,247,0.1)', 1.5);
  text(ctx, '审查建议', 46, 1038, { size: 20, weight: 800, color: '#EEF2F7', baseline: 'middle' });
  text(ctx, '先判空，再读取 profile', 46, 1090, { size: 22, weight: 600, color: 'rgba(238,242,247,0.8)', baseline: 'middle' });
  fillRoundRect(ctx, 46, 1122, 440, 72, 14, '#121A24');
  text(ctx, 'if (!user?.profile) return fail(422)', 64, 1159, { size: 16, weight: 600, family: FONT_MONO, color: '#9FE0A6', baseline: 'middle' });
  // 修复按钮
  fillRoundRect(ctx, 512, 1124, 172, 72, 20, '#7CC8FF');
  fillRoundRect(ctx, 520, 1130, 156, 18, 9, 'rgba(255,255,255,0.35)');
  text(ctx, '应用修复', 598, 1162, { size: 24, weight: 800, color: '#0B1A26', align: 'center', baseline: 'middle' });

  // 背景细小标注
  text(ctx, 'main ← fix/null-check', 46, 954, { size: 14, weight: 600, family: FONT_MONO, color: 'rgba(238,242,247,0.34)', baseline: 'middle' });
}

/* ----------------------------- 叠加层：压暗、聚光、标注 ----------------------------- */

function appendRoundRect(ctx, x, y, w, h, r) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.arcTo(x + w, y, x + w, y + rr, rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.arcTo(x + w, y + h, x + w - rr, y + h, rr);
  ctx.lineTo(x + rr, y + h);
  ctx.arcTo(x, y + h, x, y + h - rr, rr);
  ctx.lineTo(x, y + rr);
  ctx.arcTo(x, y, x + rr, y, rr);
  ctx.closePath();
}

function activeFocusIndex(t) {
  if (t >= 1.58 && t < 3.0) return 0;
  if (t >= 3.0 && t < 4.18) return 1;
  if (t >= 4.18 && t < 4.62) return 2;
  return -1;
}

function drawOverlay(ctx, t, theme, cam) {
  const P = { accent: theme.accent, hot: theme.hot };
  const keys = buildKeys(theme);
  const holeCenter = worldToScreen(cam, cam.hole.cx, cam.hole.cy);
  const hw = cam.hole.w * cam.scale;
  const hh = cam.hole.h * cam.scale;
  const hx = holeCenter.x - hw / 2;
  const hy = holeCenter.y - hh / 2;
  const radius = 26;

  // 1) 压暗遮罩：整屏减去聚光孔
  if (cam.dim > 0.002) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, 720, 1280);
    appendRoundRect(ctx, hx, hy, hw, hh, radius);
    ctx.fillStyle = `rgba(5,9,14,${0.78 * cam.dim})`;
    ctx.fill('evenodd');
    ctx.restore();
  }

  // 2) 聚光孔描边 + 四角刻线
  if (cam.dim > 0.05 && hw < 1400) {
    ctx.save();
    ctx.globalAlpha = cam.dim;
    // 柔光外圈
    for (let i = 3; i >= 1; i--) {
      const pad = i * 6;
      ctx.globalAlpha = cam.dim * (0.1 + (3 - i) * 0.06);
      ctx.strokeStyle = P.accent;
      ctx.lineWidth = 2;
      ctx.beginPath();
      appendRoundRect(ctx, hx - pad, hy - pad, hw + pad * 2, hh + pad * 2, radius + pad);
      ctx.stroke();
    }
    ctx.globalAlpha = cam.dim * 0.9;
    ctx.strokeStyle = hexAlpha(P.accent, 0.75);
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    appendRoundRect(ctx, hx, hy, hw, hh, radius);
    ctx.stroke();
    // 四角 L 形取景标记
    const len = 20;
    ctx.strokeStyle = P.accent;
    ctx.lineWidth = 4.5;
    ctx.lineCap = 'round';
    const corners = [
      [hx - 8, hy - 8, 1, 1],
      [hx + hw + 8, hy - 8, -1, 1],
      [hx - 8, hy + hh + 8, 1, -1],
      [hx + hw + 8, hy + hh + 8, -1, -1],
    ];
    for (const [cx, cy, dx, dy] of corners) {
      ctx.beginPath();
      ctx.moveTo(cx + dx * len, cy + dy * 4);
      ctx.lineTo(cx + dx * 4, cy + dy * 4);
      ctx.lineTo(cx + dx * 4, cy + dy * len);
      ctx.stroke();
    }
    ctx.restore();
  }

  // 3) 聚焦标注卡片
  const idx = activeFocusIndex(t);
  if (idx >= 0) {
    const rect = theme.rects[idx];
    const settleAt = [1.3, 2.5, 3.72, 4.0][idx];
    const inP = ramp(t, settleAt, 0.22, ease.outCubic);
    const fadeOut = 1 - ramp(t, [1.92, 3.08, 4.28][idx], 0.16, ease.inCubic);
    const a = inP * fadeOut;
    if (a > 0.01) {
      const pt = theme.points[idx];
      const holeBottom = hy + hh;
      const cardW = 632;
      const cardH = 90;
      let cy = holeBottom + 34;
      let above = false;
      if (cy + cardH > 1252) {
        cy = hy - 34 - cardH;
        above = true;
      }
      const cx = 44;
      const oy = (1 - inP) * 14;
      ctx.save();
      ctx.globalAlpha = a;
      ctx.translate(0, oy);
      // 连线
      ctx.strokeStyle = hexAlpha(P.accent, 0.7);
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(holeCenter.x, above ? hy - 6 : holeBottom + 6);
      ctx.lineTo(holeCenter.x, above ? cy + cardH + 2 : cy - 2);
      ctx.stroke();
      fillCircle(ctx, holeCenter.x, above ? hy - 6 : holeBottom + 6, 5, P.accent);

      // 卡片
      fillRoundRect(ctx, cx, cy, cardW, cardH, 22, 'rgba(11,16,23,0.92)');
      strokeRoundRect(ctx, cx, cy, cardW, cardH, 22, hexAlpha(P.accent, 0.45), 2);
      fillRoundRect(ctx, cx, cy + 20, 6, cardH - 40, 3, P.accent);
      fillCircle(ctx, cx + 48, cy + cardH / 2, 24, P.accent);
      text(ctx, `0${idx + 1}`, cx + 48, cy + cardH / 2 + 2, {
        size: 21,
        weight: 800,
        family: FONT_MONO,
        color: '#0B1017',
        align: 'center',
        baseline: 'middle',
      });
      text(ctx, pt.title, cx + 88, cy + (pt.detail ? 32 : 46), {
        size: 26,
        weight: 800,
        color: '#F4EFE3',
        baseline: 'middle',
        maxWidth: cardW - 116,
        minSize: 18,
      });
      if (pt.detail) {
        text(ctx, pt.detail, cx + 88, cy + 64, {
          size: 23,
          weight: 600,
          color: P.accent,
          baseline: 'middle',
          maxWidth: cardW - 116,
          minSize: 16,
        });
      }
      // 右侧小标签
      text(ctx, '只看这一处', cx + cardW - 22, cy + 24, {
        size: 16,
        weight: 600,
        color: 'rgba(244,239,227,0.45)',
        align: 'right',
        baseline: 'middle',
      });
      ctx.restore();
    }
  }

  // 4) 顶部独立 HUD 条（与下方看板留出清晰分区，避免压住看板标题与右上角信息）
  ctx.save();
  // 推近期间给顶栏加一层轻遮罩底带，避免焦外放大文字穿过顶栏
  const hudScrim = Math.max(0.92, cam.dim * 0.96);
  ctx.fillStyle = linearGradient(ctx, 0, 0, 0, 94, [
    [0, `rgba(9,13,20,${hudScrim})`],
    [0.78, `rgba(9,13,20,${hudScrim * 0.88})`],
    [1, 'rgba(9,13,20,0)'],
  ]);
  ctx.fillRect(0, 0, 720, 94);
  const topLabel = (() => {
    if (t < 0.85) return { bg: 'rgba(22,30,42,0.92)', fg: '#F4EFE3', text: '信息很多，先看哪里？' };
    if (t < 4.35) {
      const n = idx >= 0 ? idx + 1 : 1;
      return { bg: P.accent, fg: '#0B1017', text: `局部聚焦 · 0${n}/03 · 其余压暗` };
    }
    return { bg: 'rgba(22,30,42,0.94)', fg: P.accent, text: '回到全图 · 三个重点归位' };
  })();
  pill(ctx, topLabel.text, 34, 48, {
    size: 19,
    family: FONT_SANS,
    weight: 800,
    bg: topLabel.bg,
    fg: topLabel.fg,
    padX: 16,
    padY: 9,
  });
  if (cam.dim > 0.08) {
    // 推近聚焦时右上角显示压暗比例，并随遮罩同步淡出
    ctx.globalAlpha = 0.85 * cam.dim;
    text(ctx, 'DIM 78%', 686, 49, {
      size: 17,
      weight: 700,
      family: FONT_MONO,
      color: 'rgba(244,239,227,0.68)',
      align: 'right',
      baseline: 'middle',
    });
  } else {
    // 全景态右上角安静标注当前画面主题，与下方看板“本周·实时 / PR #128”分处不同行
    ctx.globalAlpha = 0.72 * (1 - cam.dim / 0.08);
    text(ctx, theme.screenName, 686, 49, {
      size: 16,
      weight: 600,
      family: FONT_SANS,
      color: 'rgba(244,239,227,0.62)',
      align: 'right',
      baseline: 'middle',
      maxWidth: 230,
      minSize: 13,
    });
  }
  ctx.restore();

  // 5) 回到全图后的三个编号重点（保持原位）
  const pins = ramp(t, 4.72, 0.3, ease.outCubic);
  if (pins > 0.01) {
    // 徽标放在各聚焦区域右上角，避免挡住区域内的数据与文字
    const pos = theme.rects.map((r) => worldToScreen(cam, r.cx + r.w / 2 - 20, r.cy - r.h / 2 + 20));
    // 连接线 1→2→3
    ctx.save();
    ctx.globalAlpha = pins * 0.7;
    ctx.setLineDash([8, 10]);
    ctx.lineDashOffset = -t * 26;
    ctx.strokeStyle = P.accent;
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(pos[0].x, pos[0].y);
    for (let i = 1; i < pos.length; i++) ctx.lineTo(pos[i].x, pos[i].y);
    ctx.stroke();
    ctx.restore();

    for (let i = 0; i < pos.length; i++) {
      const appear = ramp(t, 4.72 + i * 0.09, 0.26, ease.outBack);
      if (appear <= 0.01) continue;
      const px = pos[i].x;
      const py = pos[i].y;
      ctx.save();
      ctx.globalAlpha = Math.min(1, appear);
      // 光晕
      fillCircle(ctx, px, py, 34 * appear, hexAlpha(P.accent, 0.2));
      fillCircle(ctx, px, py, 26 * appear, '#0B1017');
      strokeCircle(ctx, px, py, 26 * appear, P.accent, 3.5);
      text(ctx, `${i + 1}`, px, py + 2, {
        size: 24,
        weight: 800,
        family: FONT_MONO,
        color: P.accent,
        align: 'center',
        baseline: 'middle',
      });
      // 编号旁小标签
      const pt = theme.points[i];
      const label = pt.title;
      const lw = measure(ctx, label, 16, 700) + 22;
      let lx = px + 34;
      if (lx + lw > 704) lx = px - 34 - lw;
      if (lx < 10) lx = 10;
      const ly = py;
      fillRoundRect(ctx, lx, ly - 17, lw, 34, 10, 'rgba(11,16,23,0.9)');
      text(ctx, label, lx + 11, ly + 1, { size: 16, weight: 700, color: '#F4EFE3', baseline: 'middle' });
      ctx.restore();
    }

    // 底部收尾说明（避开底部边界，居中停稳）
    const cap = ramp(t, 5.0, 0.3, ease.outCubic);
    if (cap > 0.01) {
      ctx.save();
      ctx.globalAlpha = cap;
      fillRoundRect(ctx, 40, 1194, 640, 64, 20, 'rgba(11,16,23,0.94)');
      strokeRoundRect(ctx, 40, 1194, 640, 64, 20, hexAlpha(P.accent, 0.35), 1.5);
      text(ctx, '按顺序只亮一处，其余退后；回看时三个重点仍在原位', 360, 1227, {
        size: 22,
        weight: 700,
        color: '#F4EFE3',
        align: 'center',
        baseline: 'middle',
        maxWidth: 600,
        minSize: 16,
      });
      ctx.restore();
    }
  }
}

export function draw(ctx, t, width, height, params) {
  const theme = makeTheme(params || {});
  const time = clamp(Number(t) || 0, 0, DURATION);
  const keys = buildKeys(theme);
  const cam = camStateAt(keys, time);
  const sx = width / 720;
  const sy = height / 1280;

  ctx.save();
  ctx.fillStyle = '#0B1017';
  ctx.fillRect(0, 0, width, height);
  ctx.scale(sx, sy);
  ctx.beginPath();
  ctx.rect(0, 0, 720, 1280);
  ctx.clip();

  // 底板：随镜头平移缩放（全景态加轻边框区分看板外沿与画布边界）
  ctx.save();
  ctx.translate(cam.sx, cam.sy);
  ctx.scale(cam.scale, cam.scale);
  ctx.translate(-cam.fx, -cam.fy);
  if (theme.code) drawCodePanel(ctx, time);
  else drawDashboard(ctx, time);
  strokeRoundRect(ctx, 8, 8, 704, 1244, 28, 'rgba(242,239,230,0.12)', 1.5);
  ctx.restore();

  drawOverlay(ctx, time, theme, cam);

  // 整体轻微暗角（在聚光激活时让边缘更暗）
  if (cam.dim > 0.01) {
    drawVignette(ctx, 720, 1280, 0.3 * cam.dim, '#02050A');
  }
  ctx.restore();
}
