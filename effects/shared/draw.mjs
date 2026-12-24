// 共用 Canvas 2D 绘制工具：不依赖 DOM、第三方库或任何外部字体文件。

export const FONT_SANS =
  '"PingFang SC", "Hiragino Sans GB", "Noto Sans CJK SC", "Source Han Sans SC", "Microsoft YaHei", sans-serif';
export const FONT_SERIF =
  '"Songti SC", "Noto Serif CJK SC", "Source Han Serif SC", "SimSun", serif';
export const FONT_MONO =
  '"SF Mono", "Menlo", "Consolas", "PingFang SC", monospace';

export function font(size, weight = 700, family = FONT_SANS, italic = false) {
  return `${italic ? 'italic ' : ''}${weight} ${Math.round(size * 100) / 100}px ${family}`;
}

export function roundRectPath(ctx, x, y, w, h, r = 0) {
  const radius = Math.max(0, Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.arcTo(x + w, y, x + w, y + radius, radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.arcTo(x + w, y + h, x + w - radius, y + h, radius);
  ctx.lineTo(x + radius, y + h);
  ctx.arcTo(x, y + h, x, y + h - radius, radius);
  ctx.lineTo(x, y + radius);
  ctx.arcTo(x, y, x + radius, y, radius);
  ctx.closePath();
}

export function fillRoundRect(ctx, x, y, w, h, r, fill) {
  roundRectPath(ctx, x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
}

export function strokeRoundRect(ctx, x, y, w, h, r, stroke, lineWidth = 1) {
  roundRectPath(ctx, x, y, w, h, r);
  ctx.strokeStyle = stroke;
  ctx.lineWidth = lineWidth;
  ctx.stroke();
}

export function fillCircle(ctx, cx, cy, r, fill) {
  if (r <= 0) return;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
}

export function strokeCircle(ctx, cx, cy, r, stroke, lineWidth = 1) {
  if (r <= 0) return;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.strokeStyle = stroke;
  ctx.lineWidth = lineWidth;
  ctx.stroke();
}

export function fillEllipse(ctx, cx, cy, rx, ry, fill, rotation = 0) {
  ctx.beginPath();
  ctx.ellipse(cx, cy, Math.max(0, rx), Math.max(0, ry), rotation, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
}

export function strokeEllipse(ctx, cx, cy, rx, ry, stroke, lineWidth = 1, rotation = 0) {
  ctx.beginPath();
  ctx.ellipse(cx, cy, Math.max(0, rx), Math.max(0, ry), rotation, 0, Math.PI * 2);
  ctx.strokeStyle = stroke;
  ctx.lineWidth = lineWidth;
  ctx.stroke();
}

export function line(ctx, x1, y1, x2, y2, color, width = 1, cap = 'round') {
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = cap;
  ctx.stroke();
}

export function polyline(ctx, points, color, width = 2, close = false) {
  if (!points.length) return;
  ctx.beginPath();
  ctx.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0], points[i][1]);
  if (close) ctx.closePath();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.stroke();
}

export function polygon(ctx, points, fill, stroke = null, lineWidth = 1) {
  if (!points.length) return;
  ctx.beginPath();
  ctx.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0], points[i][1]);
  ctx.closePath();
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.lineJoin = 'round';
    ctx.stroke();
  }
}

export function linearGradient(ctx, x0, y0, x1, y1, stops) {
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  for (const [offset, color] of stops) g.addColorStop(offset, color);
  return g;
}

export function radialGradient(ctx, cx, cy, r0, r1, stops) {
  const g = ctx.createRadialGradient(cx, cy, Math.max(0, r0), cx, cy, Math.max(0.01, r1));
  for (const [offset, color] of stops) g.addColorStop(offset, color);
  return g;
}

export function measure(ctx, text, size, weight = 700, family = FONT_SANS, italic = false) {
  ctx.save();
  ctx.font = font(size, weight, family, italic);
  const width = ctx.measureText(String(text ?? '')).width;
  ctx.restore();
  return width;
}

/** 让文本在 maxWidth 内尽量大；返回实际字号。 */
export function fitSize(ctx, text, maxWidth, startSize, weight = 700, family = FONT_SANS, minSize = 12, italic = false) {
  const w = measure(ctx, text, startSize, weight, family, italic);
  if (w <= maxWidth || w <= 0) return startSize;
  return Math.max(minSize, (startSize * maxWidth) / w);
}

/**
 * 绘制单行文字。为避免全局状态泄漏，内部 save/restore；
 * 需要返回值时使用 measure。
 */
export function text(ctx, str, x, y, opts = {}) {
  const {
    size = 40,
    weight = 700,
    family = FONT_SANS,
    italic = false,
    color = '#ffffff',
    align = 'left',
    baseline = 'alphabetic',
    maxWidth = null,
    minSize = 10,
    alpha = 1,
    strokeColor = null,
    strokeWidth = 0,
    rotate = 0,
    shadowColor = null,
    shadowBlur = 0,
    shadowOffsetY = 0,
  } = opts;
  const content = String(str ?? '');
  if (!content) return 0;
  let fontSize = size;
  if (maxWidth) fontSize = fitSize(ctx, content, maxWidth, size, weight, family, minSize, italic);
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.translate(x, y);
  if (rotate) ctx.rotate(rotate);
  ctx.font = font(fontSize, weight, family, italic);
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
  if (shadowColor) {
    ctx.shadowColor = shadowColor;
    ctx.shadowBlur = shadowBlur;
    ctx.shadowOffsetY = shadowOffsetY;
  }
  if (strokeColor && strokeWidth > 0) {
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = strokeWidth;
    ctx.lineJoin = 'round';
    ctx.strokeText(content, 0, 0);
  }
  ctx.fillStyle = color;
  ctx.fillText(content, 0, 0);
  const width = ctx.measureText(content).width;
  ctx.restore();
  return width;
}

/** 中文优先的按宽度折行；保留显式换行。返回行数组。 */
export function wrapLines(ctx, str, maxWidth, size, weight = 700, family = FONT_SANS) {
  const content = String(str ?? '');
  const paragraphs = content.split(/\n/);
  const result = [];
  ctx.save();
  ctx.font = font(size, weight, family);
  for (const paragraph of paragraphs) {
    if (!paragraph) {
      result.push('');
      continue;
    }
    // 把连续拉丁字母 / 数字 / 百分号当成不可拆的块，其余字符逐字判断。
    const tokens = [];
    const re = /[A-Za-z0-9_%+\-.,:×℃°]+|\s+|[^\s]/g;
    let m;
    while ((m = re.exec(paragraph))) tokens.push(m[0]);
    let current = '';
    for (const token of tokens) {
      const next = current + token;
      if (current && ctx.measureText(next).width > maxWidth) {
        result.push(current.trimEnd());
        current = token.trimStart();
      } else {
        current = next;
      }
    }
    result.push(current.trimEnd());
  }
  ctx.restore();
  return result;
}

/**
 * 绘制多行段落，返回结束 y 与行数。lines 可用 wrapLines 预先计算。
 */
export function paragraph(ctx, str, x, y, opts = {}) {
  const {
    size = 40,
    weight = 700,
    family = FONT_SANS,
    color = '#111111',
    maxWidth = 600,
    lineHeight = size * 1.45,
    align = 'left',
    alpha = 1,
    baseline = 'top',
  } = opts;
  const lines = wrapLines(ctx, str, maxWidth, size, weight, family);
  lines.forEach((ln, i) => {
    text(ctx, ln, x, y + i * lineHeight, { size, weight, family, color, align, baseline, alpha, maxWidth });
  });
  return { y: y + lines.length * lineHeight, lines };
}

export function drawDotGrid(ctx, w, h, spacing, color, radius = 1.5, ox = 0, oy = 0) {
  ctx.save();
  ctx.fillStyle = color;
  for (let y = oy % spacing; y <= h; y += spacing) {
    for (let x = ox % spacing; x <= w; x += spacing) {
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

/** 斜线排线填充，用于局部纹理或氛围。 */
export function drawDiagonalHatch(ctx, x, y, w, h, spacing, color, lineWidth = 2, angle = -Math.PI / 4) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  const diag = Math.hypot(w, h);
  ctx.translate(x + w / 2, y + h / 2);
  ctx.rotate(angle);
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  for (let d = -diag; d <= diag; d += spacing) {
    ctx.beginPath();
    ctx.moveTo(d, -diag);
    ctx.lineTo(d, diag);
    ctx.stroke();
  }
  ctx.restore();
}

/** 细密点阵 / 半调圆点，用于文字纹理切换。 */
export function drawHalftone(ctx, x, y, w, h, spacing, color, maxR = 4) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.fillStyle = color;
  for (let row = 0, yy = y; yy <= y + h; yy += spacing, row++) {
    for (let xx = x + (row % 2 ? spacing / 2 : 0); xx <= x + w; xx += spacing) {
      ctx.beginPath();
      ctx.arc(xx, yy, maxR, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

export function drawVignette(ctx, w, h, strength = 0.5, color = '#000000') {
  const g = radialGradient(ctx, w / 2, h * 0.46, Math.min(w, h) * 0.25, Math.hypot(w, h) * 0.62, [
    [0, 'rgba(0,0,0,0)'],
    [0.62, hexAlpha(color, strength * 0.25)],
    [1, hexAlpha(color, strength)],
  ]);
  ctx.save();
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}

/** 给任意 #rrggbb / rgb() 颜色追加 alpha，不依赖 ctx。 */
export function hexAlpha(color, alpha = 1) {
  const a = Math.max(0, Math.min(1, alpha));
  const c = String(color ?? '').trim();
  if (c.startsWith('#')) {
    let hex = c.slice(1);
    if (hex.length === 3) hex = hex.split('').map((ch) => ch + ch).join('');
    if (hex.length === 6) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      return `rgba(${r}, ${g}, ${b}, ${a})`;
    }
  }
  if (c.startsWith('rgb(')) return c.replace(/^rgb\((.+)\)$/, (_, body) => `rgba(${body}, ${a})`);
  if (c.startsWith('rgba(')) return c;
  return c;
}

/** 小号胶囊标签，返回宽度。 */
export function pill(ctx, str, x, y, opts = {}) {
  const {
    size = 22,
    weight = 700,
    family = FONT_MONO,
    bg = '#ffffff',
    fg = '#111111',
    padX = 16,
    padY = 10,
    radius = 999,
    align = 'left',
    baseline = 'middle',
    stroke = null,
    alpha = 1,
  } = opts;
  const label = String(str ?? '');
  const w = measure(ctx, label, size, weight, family) + padX * 2;
  const h = size + padY * 2;
  const left = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x;
  ctx.save();
  ctx.globalAlpha *= alpha;
  fillRoundRect(ctx, left, y - h / 2, w, h, radius, bg);
  if (stroke) strokeRoundRect(ctx, left, y - h / 2, w, h, radius, stroke, 2);
  text(ctx, label, left + padX, y + 1, { size, weight, family, color: fg, baseline, align: 'left' });
  ctx.restore();
  return w;
}

export function arrow(ctx, x1, y1, x2, y2, color, width = 3, headSize = 14) {
  const angle = Math.atan2(y2 - y1, x2 - x1);
  line(ctx, x1, y1, x2, y2, color, width);
  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - headSize * Math.cos(angle - 0.55), y2 - headSize * Math.sin(angle - 0.55));
  ctx.lineTo(x2 - headSize * Math.cos(angle + 0.55), y2 - headSize * Math.sin(angle + 0.55));
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

export function spark(ctx, cx, cy, r, color, points = 4, rotation = 0, inner = 0.3) {
  if (r <= 0) return;
  const pts = [];
  for (let i = 0; i < points * 2; i++) {
    const a = rotation + (i * Math.PI) / points;
    const rr = i % 2 === 0 ? r : r * inner;
    pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
  }
  polygon(ctx, pts, color);
}

export function drawStar(ctx, cx, cy, r, color, rotation = 0) {
  spark(ctx, cx, cy, r, color, 5, rotation + Math.PI / 2, 0.45);
}

/** 运动模糊用的水平速度线（确定性）。 */
export function speedLines(ctx, x, y, w, h, shift, color, count = 18, seed = 7, alpha = 0.5, horizontal = true) {
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.strokeStyle = color;
  let s = seed >>> 0;
  const rand = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  for (let i = 0; i < count; i++) {
    const p = rand();
    const q = rand();
    const len = (horizontal ? w : h) * (0.12 + rand() * 0.3);
    ctx.lineWidth = 1.5 + rand() * 3.5;
    ctx.globalAlpha = alpha * (0.25 + rand() * 0.6);
    if (horizontal) {
      const yy = y + p * h;
      const xx = x + (((q * w + shift * (0.4 + rand())) % (w + len)) + (w + len)) % (w + len) - len;
      ctx.beginPath();
      ctx.moveTo(xx, yy);
      ctx.lineTo(xx + len, yy);
      ctx.stroke();
    } else {
      const xx = x + p * w;
      const yy = y + (((q * h + shift * (0.4 + rand())) % (h + len)) + (h + len)) % (h + len) - len;
      ctx.beginPath();
      ctx.moveTo(xx, yy);
      ctx.lineTo(xx, yy + len);
      ctx.stroke();
    }
  }
  ctx.restore();
}

/** 对画面做整体缩放 / 位移，统一保存恢复。 */
export function withTransform(ctx, { x = 0, y = 0, scale = 1, rotate = 0, alpha = 1 }, fn) {
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.translate(x, y);
  if (rotate) ctx.rotate(rotate);
  if (scale !== 1) ctx.scale(scale, scale);
  fn();
  ctx.restore();
}
