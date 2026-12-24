import {
  clamp,
  ease,
  ramp,
  tween,
  bell,
  lerp,
  pickText,
  hasAny,
  mod,
  seededRandom,
  TAU,
} from '../../shared/math.mjs';
import {
  FONT_SANS,
  FONT_MONO,
  FONT_SERIF,
  fillRoundRect,
  strokeRoundRect,
  fillCircle,
  strokeCircle,
  fillEllipse,
  line,
  polyline,
  polygon,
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
 * 形状匹配转场
 * 0–1.18s   俯拍圆形杯口缓慢推近。
 * 1.18–1.64 杯口圆形加速放大，铺满全屏。
 * 1.64–2.78 同圆心同尺寸切到黑胶唱片外缘，唱片自转，中心标签圆收紧。
 * 2.78–3.32 唱片中心标签圆放大铺满全屏。
 * 3.32–3.88 从同圆心夜空拉出圆形车窗，车厢内壁从四周合拢。
 * 3.88–5.6  车窗停稳，窗外夜景缓慢流动。
 */
export const DURATION = 5.6;

const DEFAULT_PARAMS = {
  第一镜主体: '俯拍咖啡杯的圆形杯口',
  第二镜主体: '黑胶唱片的外缘',
  第三镜主体: '午夜列车的圆形车窗',
  转场节奏: '缓慢推近，圆形放大到满屏',
};

const T_A_IN = 1.18;
const T_B = 1.64;
const T_B_OUT = 2.78;
const T_C = 3.32;
const T_C_SETTLE = 3.88;

// 所有场景共用同一个圆心，保证形状匹配严格同位
const CX = 360;
const CY = 560;
const R_START = 200;
const R_A = 234;
const R_FULL = 840;
const R_LABEL_START = 198;
const R_LABEL = 238;
const R_WINDOW = 256;

function makeTheme(params) {
  const s1 = pickText(params, '第一镜主体', DEFAULT_PARAMS.第一镜主体);
  const s2 = pickText(params, '第二镜主体', DEFAULT_PARAMS.第二镜主体);
  const s3 = pickText(params, '第三镜主体', DEFAULT_PARAMS.第三镜主体);
  const pace = pickText(params, '转场节奏', DEFAULT_PARAMS.转场节奏);
  const citrus = hasAny(`${s1} ${s3}`, ['橙', '柠檬', '柑橘', '柚子', '水果']);
  const lens = hasAny(`${s2} ${s3}`, ['镜头', '光圈', '相机', '镜片']);
  const moon = hasAny(s3, ['月']);

  const labels = citrus || lens || moon
    ? [
        citrus ? '橙子果肉' : lens ? '镜头外圈' : '圆形主体',
        lens ? '镜头光圈' : citrus ? '切片圆心' : '唱片外缘',
        moon ? '圆月' : citrus ? '橙瓣圆盘' : '圆形车窗',
      ]
    : ['咖啡杯口', '唱片外缘', '圆形车窗'];

  return { citrus, lens, moon, labels, s1, s2, s3, pace };
}

/* ----------------------------- 环形与弧线工具 ----------------------------- */

function fillRing(ctx, cx, cy, rOuter, rInner, fill) {
  ctx.beginPath();
  ctx.arc(cx, cy, rOuter, 0, TAU, false);
  ctx.arc(cx, cy, rInner, TAU, 0, true);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

function drawArc(ctx, cx, cy, r, a0, a1, color, width, cap = 'round') {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = cap;
  ctx.beginPath();
  ctx.arc(cx, cy, r, a0, a1);
  ctx.stroke();
  ctx.restore();
}

function drawSector(ctx, cx, cy, r, a0, a1, fill) {
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.arc(cx, cy, r, a0, a1);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

function drawRingWedges(ctx, cx, cy, r, a0, a1, width, color) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.arc(cx, cy, r, a0, a1);
  ctx.stroke();
  ctx.restore();
}

/* ----------------------------- 场景 A：俯拍圆形杯口 / 橙子 ----------------------------- */

function drawCupScene(ctx, t, r, theme) {
  const cx = CX;
  const cy = CY;
  // 背景桌面
  if (theme.citrus) {
    // 薄荷绿砧板 + 浅木条
    ctx.fillStyle = linearGradient(ctx, 0, 0, 720, 1280, [
      [0, '#BFD9C8'],
      [0.55, '#9FC7B3'],
      [1, '#7FAF9B'],
    ]);
    ctx.fillRect(0, 0, 720, 1280);
    // 砧板木纹
    ctx.save();
    ctx.globalAlpha = 0.18;
    for (let i = 0; i < 9; i++) {
      const y = 70 + i * 140;
      ctx.strokeStyle = i % 2 ? '#E7F5EC' : '#4E826C';
      ctx.lineWidth = i % 2 ? 3 : 4;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.bezierCurveTo(220, y - 14, 500, y + 18, 720, y - 6);
      ctx.stroke();
    }
    ctx.restore();
    // 木砧板圆角
    ctx.save();
    ctx.globalAlpha = 0.9;
    fillRoundRect(ctx, 36, 300, 648, 810, 70, '#E3C193');
    fillRoundRect(ctx, 36, 300, 648, 810, 70, 'rgba(255,255,255,0.08)');
    strokeRoundRect(ctx, 36, 300, 648, 810, 70, hexAlpha('#8A6A42', 0.35), 3);
    ctx.restore();
    // 桌布条纹角落
    ctx.save();
    ctx.globalAlpha = 0.5;
    for (let i = 0; i < 7; i++) {
      fillRoundRect(ctx, 0, 0, 720, 14, 0, i % 2 ? '#F6F1E6' : '#E07A52');
    }
    ctx.restore();
    // 砧板上的小叶片
    ctx.save();
    ctx.translate(140, 1010);
    ctx.rotate(-0.6);
    fillEllipse(ctx, 0, 0, 52, 20, '#2F7D62');
    line(ctx, -40, 0, 42, 0, '#1D5A45', 3);
    ctx.restore();
  } else {
    ctx.fillStyle = linearGradient(ctx, 0, 0, 720, 1280, [
      [0, '#E3BE95'],
      [0.55, '#CFA173'],
      [1, '#AE7C50'],
    ]);
    ctx.fillRect(0, 0, 720, 1280);
    // 木纹
    ctx.save();
    ctx.globalAlpha = 0.22;
    for (let i = 0; i < 12; i++) {
      const y = 44 + i * 110;
      ctx.strokeStyle = i % 2 ? '#FCE3C2' : '#6F4425';
      ctx.lineWidth = i % 2 ? 2 : 3.5;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.bezierCurveTo(180, y - 16, 480, y + 18, 720, y - 4);
      ctx.stroke();
    }
    ctx.restore();
    // 亚麻餐巾一角（右上）
    ctx.save();
    ctx.translate(720, 0);
    ctx.rotate(0.1);
    fillRoundRect(ctx, -230, -80, 300, 300, 24, '#F3E9D8');
    for (let i = 0; i < 3; i++) line(ctx, -210, i * 26 + 10, 40, i * 26 + 10, hexAlpha('#C9B494', 0.6), 4);
    ctx.restore();
    // 小勺（右下）
    ctx.save();
    ctx.translate(600, 1040);
    ctx.rotate(-0.62);
    fillRoundRect(ctx, -96, -11, 190, 22, 11, '#C9C4BA');
    fillEllipse(ctx, 112, 0, 40, 28, '#D9D4C9');
    fillEllipse(ctx, 108, -4, 26, 15, 'rgba(255,255,255,0.4)');
    ctx.restore();
  }

  // 投影
  fillCircle(ctx, cx + 12, cy + 24, r + 58, 'rgba(60,32,12,0.24)');
  // 碟子 / 砧板内圈
  fillCircle(ctx, cx, cy, r + 52, theme.citrus ? '#F4EBD8' : '#F5EDE0');
  strokeCircle(ctx, cx, cy, r + 52, theme.citrus ? 'rgba(140,110,70,0.25)' : 'rgba(140,110,70,0.28)', 3);
  fillCircle(ctx, cx, cy, r + 30, theme.citrus ? '#EBDDC5' : '#EDE2D0');
  strokeCircle(ctx, cx, cy, r + 30, 'rgba(120,90,55,0.22)', 2.5);

  if (theme.citrus) {
    // 圆形橙子横切面
    fillCircle(ctx, cx, cy, r, '#F29623');
    fillCircle(ctx, cx, cy, r - 7, '#FFB13C');
    fillCircle(ctx, cx, cy, r - 16, '#FFF2D2');
    // 果肉圆
    fillCircle(ctx, cx, cy, r - 26, '#FFA536');
    // 旋转缓慢
    const rot = t * 0.06;
    const n = 10;
    for (let i = 0; i < n; i++) {
      const a0 = rot + (i / n) * TAU + 0.045;
      const a1 = rot + ((i + 1) / n) * TAU - 0.045;
      drawSector(ctx, cx, cy, r - 31, a0, a1, i % 2 ? '#FFB347' : '#FFA332');
      // 果粒高光
      const am = (a0 + a1) / 2;
      drawArc(ctx, cx + Math.cos(am) * 12, cy + Math.sin(am) * 12, (r - 31) * 0.72, am - 0.1, am + 0.1, 'rgba(255,235,200,0.5)', 4);
      // 白色橘络
      line(ctx, cx + Math.cos(am) * 10, cy + Math.sin(am) * 10, cx + Math.cos(am) * (r - 30), cy + Math.sin(am) * (r - 30), 'rgba(255,244,220,0.85)', 3);
    }
    fillCircle(ctx, cx, cy, 13, '#FFF2D2');
    // 高光
    drawArc(ctx, cx, cy, r - 11, -2.4, -1.4, 'rgba(255,255,255,0.5)', 6);
    // 小水珠
    fillCircle(ctx, cx - r * 0.4, cy - r * 0.42, 6, 'rgba(255,255,255,0.6)');
  } else {
    // 杯耳（右侧）
    ctx.save();
    ctx.strokeStyle = '#F4EBDD';
    ctx.lineWidth = 30;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(cx + r + 12, cy, r * 0.5, -1.05, 1.05);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(150,115,80,0.25)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(cx + r + 12, cy, r * 0.5, -1.0, 1.0);
    ctx.stroke();
    ctx.restore();
    // 杯沿
    fillCircle(ctx, cx, cy, r, '#F8F1E6');
    fillCircle(ctx, cx, cy, r - 4, '#E8D9C3');
    fillCircle(ctx, cx, cy, r - 16, '#F7EFE1');
    // 咖啡液面
    fillCircle(ctx, cx, cy, r - 22, '#3B2214');
    // 拉花 / 油脂旋涡
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r - 24, 0, TAU);
    ctx.clip();
    ctx.translate(cx, cy);
    ctx.rotate(t * 0.1);
    // 外圈 crema
    fillCircle(ctx, 0, 0, r - 24, '#4A2B19');
    fillCircle(ctx, 0, 0, r - 40, '#5C3620');
    // 奶泡螺旋
    ctx.strokeStyle = '#E7C79F';
    ctx.lineWidth = 13;
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let a = 0; a <= TAU * 2.6; a += 0.12) {
      const rr = 10 + (a / (TAU * 2.6)) * (r - 74);
      const px = Math.cos(a) * rr;
      const py = Math.sin(a) * rr * 0.92;
      if (a === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
    ctx.strokeStyle = '#F3DDBC';
    ctx.lineWidth = 5;
    ctx.beginPath();
    for (let a = 0.6; a <= TAU * 2.3; a += 0.12) {
      const rr = 16 + ((a - 0.6) / (TAU * 2.3)) * (r - 96);
      const px = Math.cos(a + 0.2) * rr;
      const py = Math.sin(a + 0.2) * rr * 0.92;
      if (a === 0.6) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
    // 中心小滴
    fillCircle(ctx, 0, 0, 16, '#E7C79F');
    ctx.restore();
    // 杯口高光与阴影
    drawArc(ctx, cx, cy, r - 8, -2.5, -1.2, 'rgba(255,255,255,0.75)', 6);
    drawArc(ctx, cx, cy, r - 8, 0.6, 1.7, 'rgba(120,79,48,0.28)', 5);
  }

  // 热气（只在杯口场景）
  if (!theme.citrus) {
    for (let i = 0; i < 2; i++) {
      const ph = mod(t * 0.35 + i * 0.5, 1);
      ctx.save();
      ctx.globalAlpha = Math.sin(ph * Math.PI) * 0.35;
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      const sx = cx - 50 + i * 100;
      ctx.moveTo(sx, cy - 80 - ph * 60);
      ctx.bezierCurveTo(sx + 24, cy - 120 - ph * 60, sx - 24, cy - 160 - ph * 60, sx + 8, cy - 200 - ph * 60);
      ctx.stroke();
      ctx.restore();
    }
  }
}

/* ----------------------------- 场景 B：黑胶唱片 / 相机镜头 ----------------------------- */

function drawVinylScene(ctx, t, rLabel, theme) {
  const cx = CX;
  const cy = CY;
  const local = t - T_B;
  const spin = local * 1.05;

  if (theme.lens) {
    // 全屏镜头正面：同心镜筒纹理 + 可旋转的光圈叶片
    ctx.fillStyle = radialGradient(ctx, cx, cy, 100, 900, [
      [0, '#1B2632'],
      [0.55, '#141C26'],
      [1, '#090D13'],
    ]);
    ctx.fillRect(0, 0, 720, 1280);
    // 镜筒同心环
    for (let i = 0; i < 26; i++) {
      const rr = 150 + i * 30;
      strokeCircle(ctx, cx, cy, rr, i % 3 === 0 ? 'rgba(160,190,220,0.1)' : 'rgba(160,190,220,0.05)', i % 3 === 0 ? 4 : 2.5);
    }
    // 镜筒刻度与文字
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(spin * 0.15);
    for (let i = 0; i < 48; i++) {
      const a = (i / 48) * TAU;
      const r1 = 330;
      const r2 = i % 4 === 0 ? 356 : 346;
      line(ctx, Math.cos(a) * r1, Math.sin(a) * r1, Math.cos(a) * r2, Math.sin(a) * r2, 'rgba(190,214,240,0.4)', i % 4 === 0 ? 4 : 2.5);
    }
    ctx.restore();
    // 外圈品牌文字（不旋转，保持可读）
    text(ctx, 'APERTURE', cx - 240, 208, {
      size: 28,
      weight: 700,
      family: FONT_MONO,
      color: 'rgba(190,214,240,0.55)',
      baseline: 'middle',
    });
    text(ctx, '50mm · F1.8', cx + 240, 946, {
      size: 28,
      weight: 700,
      family: FONT_MONO,
      color: 'rgba(190,214,240,0.55)',
      baseline: 'middle',
      align: 'right',
    });

    // 光圈叶片：9 片从外环伸向中心开口，整体随 spin 缓慢转动
    const bladeOuter = 430;
    const blades = 9;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(spin * 0.55);
    for (let i = 0; i < blades; i++) {
      const a0 = (i / blades) * TAU;
      const a1 = ((i + 1.15) / blades) * TAU;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a0) * bladeOuter, Math.sin(a0) * bladeOuter);
      ctx.lineTo(Math.cos(a1) * bladeOuter, Math.sin(a1) * bladeOuter);
      ctx.lineTo(Math.cos(a1 - 0.55) * rLabel * 0.92, Math.sin(a1 - 0.55) * rLabel * 0.92);
      ctx.lineTo(Math.cos(a0 - 0.1) * rLabel * 0.9, Math.sin(a0 - 0.1) * rLabel * 0.9);
      ctx.closePath();
      const shade = i % 2 ? '#2A3747' : '#222D3B';
      ctx.fillStyle = shade;
      ctx.fill();
      ctx.strokeStyle = 'rgba(150,184,220,0.28)';
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }
    ctx.restore();
    // 中心玻璃开口（与 rLabel 同圆匹配）
    fillCircle(ctx, cx, cy, rLabel, '#0A1620');
    const g = radialGradient(ctx, cx - rLabel * 0.25, cy - rLabel * 0.25, 4, rLabel * 1.1, [
      [0, 'rgba(140,205,255,0.5)'],
      [0.45, 'rgba(70,130,190,0.24)'],
      [0.8, '#0B1824'],
      [1, '#060D14'],
    ]);
    fillCircle(ctx, cx, cy, rLabel - 4, g);
    strokeCircle(ctx, cx, cy, rLabel, 'rgba(170,214,255,0.55)', 4);
    // 镜片高光
    drawArc(ctx, cx, cy, rLabel * 0.72, -2.6, -1.5, 'rgba(220,240,255,0.35)', 8);
    drawArc(ctx, cx, cy, rLabel * 0.55, 0.5, 1.2, 'rgba(220,240,255,0.16)', 5);
    // 小反光点
    fillCircle(ctx, cx - rLabel * 0.38, cy - rLabel * 0.42, 9, 'rgba(255,255,255,0.5)');
    return;
  }

  // 黑胶唱片
  ctx.fillStyle = '#111216';
  ctx.fillRect(0, 0, 720, 1280);
  // 唱片外缘满屏（半径很大，圆心一致）
  fillCircle(ctx, cx, cy, R_FULL + 40, '#17181C');
  // 唱片纹路
  for (let i = 0; i < 38; i++) {
    const rr = 268 + i * 15;
    strokeCircle(ctx, cx, cy, rr, i % 5 === 0 ? 'rgba(255,255,255,0.085)' : 'rgba(255,255,255,0.04)', i % 5 === 0 ? 3 : 1.8);
  }
  // 旋转反光带
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(spin * 0.9);
  for (let k = 0; k < 2; k++) {
    const base = k === 0 ? 0 : Math.PI;
    for (let j = 0; j < 9; j++) {
      const rr = 286 + j * 62;
      drawArc(ctx, 0, 0, rr, base - 0.34, base + 0.34, `rgba(255,255,255,${0.075 - j * 0.005})`, 18);
      drawArc(ctx, 0, 0, rr, base + Math.PI - 0.26, base + Math.PI + 0.26, `rgba(255,255,255,${0.05 - j * 0.003})`, 14);
    }
  }
  ctx.restore();

  // 中心标签（与 rLabel 同圆）
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(spin);
  fillCircle(ctx, 0, 0, rLabel + 8, '#0C0D10');
  fillCircle(ctx, 0, 0, rLabel, '#E8673C');
  fillCircle(ctx, 0, 0, rLabel - 12, '#F2874E');
  // 标签装饰
  drawArc(ctx, 0, 0, rLabel - 26, 0.3, 1.5, 'rgba(20,18,20,0.75)', 8);
  drawArc(ctx, 0, 0, rLabel - 26, Math.PI + 0.3, Math.PI + 1.5, 'rgba(20,18,20,0.75)', 8);
  drawArc(ctx, 0, 0, rLabel - 46, 0, TAU, 'rgba(20,18,20,0.28)', 3);
  // 文字随标签旋转
  text(ctx, 'SIDE A', 0, -rLabel * 0.38, {
    size: rLabel * 0.17,
    weight: 800,
    family: FONT_MONO,
    color: '#1C1412',
    align: 'center',
    baseline: 'middle',
  });
  text(ctx, '33⅓ RPM', 0, rLabel * 0.34, {
    size: rLabel * 0.13,
    weight: 700,
    family: FONT_MONO,
    color: 'rgba(28,20,18,0.78)',
    align: 'center',
    baseline: 'middle',
  });
  // 小星芒
  spark(ctx, rLabel * 0.34, -rLabel * 0.18, rLabel * 0.12, '#1C1412', 4, 0.3, 0.28);
  // 中心孔
  fillCircle(ctx, 0, 0, 15, '#0C0D10');
  strokeCircle(ctx, 0, 0, 15, 'rgba(255,255,255,0.25)', 3);
  ctx.restore();

  // 标签外沿高光
  drawArc(ctx, cx, cy, rLabel, -2.4, -1.5, 'rgba(255,255,255,0.4)', 5);
}

/* ----------------------------- 场景 C：圆形车窗 / 圆月 ----------------------------- */

function drawNightOutside(ctx, t, theme, rWin) {
  const cx = CX;
  const cy = CY;
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, Math.min(rWin, R_FULL + 200), 0, TAU);
  ctx.clip();
  // 夜空底色
  if (theme.moon) {
    ctx.fillStyle = linearGradient(ctx, 0, cy - rWin, 0, cy + rWin, [
      [0, '#11122E'],
      [0.55, '#2A2358'],
      [1, '#3B2F63'],
    ]);
  } else {
    ctx.fillStyle = linearGradient(ctx, 0, cy - rWin, 0, cy + rWin, [
      [0, '#07162B'],
      [0.55, '#12324E'],
      [1, '#1E4A62'],
    ]);
  }
  ctx.fillRect(0, 0, 720, 1280);

  // 星空（确定性分布）
  const rand = seededRandom(202412);
  for (let i = 0; i < 90; i++) {
    const x = rand() * 720;
    const y = 60 + rand() * 900;
    const rr = 0.6 + rand() * 2.2;
    const tw = 0.45 + 0.55 * Math.sin(t * (0.8 + rand() * 1.8) + i);
    fillCircle(ctx, x, y, rr, `rgba(255,248,230,${0.25 + tw * 0.55})`);
  }

  // 月亮
  if (theme.moon) {
    const mx = 452;
    const my = 428;
    const mr = 148;
    // 柔和月晕（无硬边）
    ctx.fillStyle = radialGradient(ctx, mx, my, mr * 0.8, mr + 110, [
      [0, 'rgba(245,228,180,0.34)'],
      [0.55, 'rgba(245,228,180,0.12)'],
      [1, 'rgba(245,228,180,0)'],
    ]);
    ctx.fillRect(mx - mr - 120, my - mr - 120, (mr + 120) * 2, (mr + 120) * 2);
    fillCircle(ctx, mx, my, mr, '#F7E7BD');
    fillCircle(ctx, mx + 46, my - 28, mr * 0.9, 'rgba(42,35,88,0.3)');
    // 环形山
    fillCircle(ctx, mx - 48, my - 36, 26, 'rgba(190,168,120,0.55)');
    fillCircle(ctx, mx + 36, my + 42, 35, 'rgba(190,168,120,0.45)');
    fillCircle(ctx, mx - 18, my + 70, 17, 'rgba(190,168,120,0.5)');
    fillCircle(ctx, mx + 60, my - 58, 13, 'rgba(190,168,120,0.5)');
    fillCircle(ctx, mx - 78, my + 20, 10, 'rgba(190,168,120,0.45)');
    fillCircle(ctx, mx + 10, my - 12, 9, 'rgba(190,168,120,0.4)');
  } else {
    // 小弯月
    const mx = 500;
    const my = 420;
    ctx.fillStyle = radialGradient(ctx, mx, my, 46, 170, [
      [0, 'rgba(246,236,200,0.3)'],
      [0.55, 'rgba(246,236,200,0.1)'],
      [1, 'rgba(246,236,200,0)'],
    ]);
    ctx.fillRect(mx - 180, my - 180, 360, 360);
    fillCircle(ctx, mx, my, 64, '#F8ECC4');
    fillCircle(ctx, mx + 26, my - 16, 58, '#0E2740');
  }
  // 薄云
  for (let i = 0; i < 3; i++) {
    const px = mod(120 + i * 280 + t * (10 + i * 4), 900) - 80;
    const py = 440 + i * 70;
    ctx.save();
    ctx.globalAlpha = 0.14;
    fillEllipse(ctx, px, py, 170, 22, '#FFFFFF');
    ctx.restore();
  }

  // 远景山丘（视差移动）
  for (let layer = 0; layer < 2; layer++) {
    const speed = layer === 0 ? 14 : 34;
    const baseY = 650 + layer * 56;
    const color = layer === 0 ? '#0B2638' : '#071A27';
    ctx.beginPath();
    ctx.moveTo(-40, 1280);
    ctx.lineTo(-40, baseY);
    for (let x = -80; x <= 800; x += 40) {
      const wx = x - mod(t * speed, 120);
      const h = Math.sin((x + layer * 90) * 0.011) * 34 + Math.sin((x + layer * 40) * 0.027) * 18;
      ctx.lineTo(wx, baseY - h);
    }
    ctx.lineTo(800, 1280);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  }
  // 远岸灯火（缓慢左移）
  const lights = [90, 150, 240, 310, 420, 480, 600, 660];
  for (let i = 0; i < lights.length; i++) {
    const lx = mod(lights[i] - t * 26, 800) - 40;
    const ly = 700 + (i % 3) * 12;
    fillCircle(ctx, lx, ly, 4, i % 2 ? 'rgba(255,214,140,0.9)' : 'rgba(255,170,120,0.85)');
    ctx.save();
    ctx.globalAlpha = 0.18;
    fillCircle(ctx, lx, ly, 12, '#FFD08A');
    ctx.restore();
  }
  // 路灯光带 / 掠过的车灯线
  for (let i = 0; i < 3; i++) {
    const px = mod(t * (120 + i * 40) + i * 260, 900) - 90;
    const py = 742 + i * 26;
    ctx.save();
    ctx.globalAlpha = 0.34 - i * 0.07;
    fillRoundRect(ctx, px, py, 150, 5, 2.5, '#FFD9A0');
    ctx.restore();
  }

  // 玻璃反光与雾气
  ctx.save();
  ctx.globalAlpha = 0.13;
  polygon(
    ctx,
    [
      [cx - rWin, cy - rWin * 0.7],
      [cx - rWin * 0.5, cy - rWin],
      [cx + rWin * 0.2, cy - rWin],
      [cx - rWin * 0.7, cy + rWin * 0.2],
    ],
    '#FFFFFF',
  );
  ctx.restore();
  // 窗沿雾气
  const fog = radialGradient(ctx, cx, cy + rWin * 0.55, rWin * 0.4, rWin * 1.1, [
    [0, 'rgba(190,225,235,0)'],
    [1, 'rgba(190,225,235,0.26)'],
  ]);
  fillCircle(ctx, cx, cy, rWin, fog);
  ctx.restore();
}

function appendCirclePath(ctx, cx, cy, r) {
  ctx.moveTo(cx + r, cy);
  ctx.arc(cx, cy, r, 0, TAU, false);
  ctx.closePath();
}

function drawWindowScene(ctx, t, rWin, theme) {
  const cx = CX;
  const cy = CY;
  // 窗外夜景（先画并被圆形裁切）
  drawNightOutside(ctx, t, theme, rWin);

  // 车厢内壁：整屏减去圆形窗洞
  if (rWin < 900) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, 720, 1280);
    appendCirclePath(ctx, cx, cy, Math.max(1, rWin));
    if (theme.moon) {
      ctx.fillStyle = linearGradient(ctx, 0, 0, 720, 1280, [
        [0, '#231F47'],
        [0.55, '#1A1836'],
        [1, '#0E0D22'],
      ]);
    } else {
      ctx.fillStyle = linearGradient(ctx, 0, 0, 720, 1280, [
        [0, '#1B2A3A'],
        [0.55, '#14222F'],
        [1, '#0C161F'],
      ]);
    }
    ctx.fill('evenodd');
    ctx.restore();

    // 内壁细节：面板竖缝、暖色阅读灯、座椅靠背
    ctx.save();
    ctx.globalAlpha = 0.5;
    for (let i = 0; i < 2; i++) {
      const vx = 110 + i * 500;
      line(ctx, vx, 70, vx, 1120, theme.moon ? 'rgba(200,190,240,0.16)' : 'rgba(180,205,220,0.14)', 3);
    }
    ctx.restore();
    // 座椅靠背（底部）
    const seatTop = 1010;
    ctx.save();
    fillRoundRect(ctx, -40, seatTop, 420, 360, 90, theme.moon ? '#191631' : '#101C27');
    strokeRoundRect(ctx, -40, seatTop, 420, 360, 90, theme.moon ? 'rgba(200,190,240,0.18)' : 'rgba(180,205,220,0.16)', 3);
    fillRoundRect(ctx, 430, seatTop + 34, 360, 360, 90, theme.moon ? '#17142C' : '#0E1923');
    strokeRoundRect(ctx, 430, seatTop + 34, 360, 360, 90, theme.moon ? 'rgba(200,190,240,0.14)' : 'rgba(180,205,220,0.12)', 3);
    // 缝线
    for (let i = 0; i < 3; i++) {
      line(ctx, 30 + i * 110, seatTop + 36, 30 + i * 110, 1280, 'rgba(255,255,255,0.06)', 3);
    }
    ctx.restore();
    // 小桌灯暖光（左下）
    ctx.save();
    const lampX = 108;
    const lampY = 926;
    ctx.globalAlpha = 0.35;
    fillCircle(ctx, lampX, lampY, 120, theme.moon ? '#9BA8FF' : '#FFB45C');
    ctx.restore();
    fillRoundRect(ctx, lampX - 46, lampY - 12, 92, 18, 9, theme.moon ? '#D9D3F2' : '#E9D7B4');
    fillRoundRect(ctx, lampX - 6, lampY + 6, 12, 72, 6, '#7A6850');
    fillRoundRect(ctx, lampX - 34, lampY + 74, 68, 12, 6, '#7A6850');
    // 阅读灯柔光
    ctx.save();
    ctx.globalAlpha = 0.16;
    fillCircle(ctx, lampX, lampY + 12, 52, theme.moon ? '#C9D0FF' : '#FFE0A8');
    ctx.restore();

    // 窗框：外圈金属框 + 内圈高光 + 铆钉
    const frameColor = theme.moon ? '#BFC8E8' : '#D2A66B';
    const frameDark = theme.moon ? '#6C76A0' : '#7C5A32';
    fillRing(ctx, cx, cy, rWin + 34, rWin, frameDark);
    fillRing(ctx, cx, cy, rWin + 28, rWin, frameColor);
    strokeCircle(ctx, cx, cy, rWin + 34, 'rgba(0,0,0,0.4)', 4);
    strokeCircle(ctx, cx, cy, rWin, 'rgba(255,255,255,0.35)', 3);
    // 窗口高光弧
    drawArc(ctx, cx, cy, rWin + 15, -2.6, -1.5, 'rgba(255,255,255,0.5)', 5);
    // 铆钉
    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * TAU + 0.11;
      const rx = cx + Math.cos(a) * (rWin + 17);
      const ry = cy + Math.sin(a) * (rWin + 17);
      fillCircle(ctx, rx, ry, 4.5, frameDark);
      fillCircle(ctx, rx - 1, ry - 1, 2, hexAlpha('#FFFFFF', 0.5));
    }
    // 窗台小高光
    ctx.save();
    ctx.globalAlpha = 0.5;
    fillRoundRect(ctx, cx - rWin * 0.62, cy + rWin + 50, rWin * 1.24, 12, 6, frameColor);
    ctx.restore();
  }
}

/* ----------------------------- 顶部章节提示 ----------------------------- */

function drawChrome(ctx, t, theme) {
  const inA = t < T_B;
  const inB = t >= T_B && t < T_C;
  const idx = inA ? 0 : inB ? 1 : 2;
  const fade = 1 - ramp(t, 4.8, 0.6, ease.inCubic);
  if (fade <= 0.01) return;
  ctx.save();
  ctx.globalAlpha = 0.82 * fade;
  const light = idx === 0 && !theme.citrus ? true : idx === 2 || inB;
  const bg = light ? 'rgba(10,14,20,0.6)' : 'rgba(10,14,20,0.55)';
  const fg = '#FFF8EC';
  pill(ctx, `形状匹配 · 0${idx + 1} ${theme.labels[idx]}`, 34, 58, {
    size: 19,
    family: FONT_SANS,
    weight: 700,
    bg,
    fg,
    padX: 15,
    padY: 9,
  });
  for (let i = 0; i < 3; i++) {
    const active = i === idx;
    const c = active ? '#FFF8EC' : 'rgba(255,248,236,0.32)';
    fillRoundRect(ctx, 606 + i * 22, 55, active ? 16 : 8, 7, 4, c);
  }
  ctx.restore();
}

export function draw(ctx, t, width, height, params) {
  const theme = makeTheme(params || {});
  const time = clamp(Number(t) || 0, 0, DURATION);
  const sx = width / 720;
  const sy = height / 1280;

  ctx.save();
  ctx.fillStyle = '#0B0D12';
  ctx.fillRect(0, 0, width, height);
  ctx.scale(sx, sy);
  ctx.beginPath();
  ctx.rect(0, 0, 720, 1280);
  ctx.clip();

  if (time < T_B) {
    // 场景 A：圆形杯口逐步放大；超过屏幕后自然铺满
    let r;
    if (time < T_A_IN) {
      r = lerp(R_START, R_A, ease.inOutSine(clamp(time / T_A_IN)));
    } else {
      const p = clamp((time - T_A_IN) / (T_B - T_A_IN));
      r = lerp(R_A, R_FULL, ease.inCubic(p));
    }
    drawCupScene(ctx, time, r, theme);
    if (time >= T_A_IN) {
      // 圆放大时的轻微中心亮度聚拢
      const p = clamp((time - T_A_IN) / (T_B - T_A_IN));
      const g = radialGradient(ctx, CX, CY, r * 0.55, r * 0.98, [
        [0, 'rgba(0,0,0,0)'],
        [0.7, 'rgba(0,0,0,0)'],
        [1, `rgba(0,0,0,${0.38 * p})`],
      ]);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 720, 1280);
    }
  } else if (time < T_C) {
    // 场景 B：唱片 / 镜头；中心标签圆按节奏放大铺满
    let rLabel;
    if (time < T_B_OUT) {
      rLabel = lerp(R_LABEL_START, R_LABEL, ease.outCubic(clamp((time - T_B) / 0.5)));
    } else {
      const p = clamp((time - T_B_OUT) / (T_C - T_B_OUT));
      rLabel = lerp(R_LABEL, R_FULL, ease.inCubic(p));
    }
    drawVinylScene(ctx, time, rLabel, theme);
  } else {
    // 场景 C：从同圆心夜空拉出圆形车窗
    let rWin;
    if (time < T_C_SETTLE) {
      const p = clamp((time - T_C) / (T_C_SETTLE - T_C));
      rWin = lerp(R_FULL, R_WINDOW, ease.outCubic(p));
    } else {
      // 停稳后极缓地推近 4px，保持呼吸
      rWin = lerp(R_WINDOW, R_WINDOW + 4, clamp((time - T_C_SETTLE) / (DURATION - T_C_SETTLE)));
    }
    drawWindowScene(ctx, time, rWin, theme);
  }

  drawChrome(ctx, time, theme);
  // 整体暗角（场景 C 更轻）
  drawVignette(ctx, 720, 1280, time >= T_C ? 0.32 : 0.38, '#02050A');
  ctx.restore();
}
