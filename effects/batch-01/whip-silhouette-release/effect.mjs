import {
  clamp,
  ease,
  ramp,
  bell,
  lerp,
  pickText,
  hasAny,
  shortName,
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
  polygon,
  linearGradient,
  radialGradient,
  text,
  hexAlpha,
  pill,
  spark,
  speedLines,
  drawVignette,
  drawDiagonalHatch,
} from '../../shared/draw.mjs';

/**
 * 同向快切接留白释放
 * 0–1.6s   四段同向（向右）高速横移短镜连切，速度逐镜递增。
 * 1.6–2.2s 过渡镜：石柱退向右下，亮白天空从左上展开，黑鸟剪影先入画。
 * 2.2–2.8s 纯亮天空 + 群鸟剪影，拥挤感清零。
 * 2.8–5.0s 沿同一片天空下摇，对称吊桥从下方升起并稳住。
 */
export const DURATION = 5.0;

const DEFAULT_PARAMS = {
  快移素材组: '海边帆船 → 红白电车 → 拱廊石柱 → 沙漠热气球',
  衔接过渡镜: '石柱仰摇，左上亮空露出飞鸟剪影',
  留白桥接镜: '纯亮天空与黑色群鸟',
  平稳收束镜: '对称吊桥从天空下方升起',
};

const FAST_END = 1.6;
const TRANS_END = 2.2;
const BRIDGE_END = 2.8;

const FAST_SHOTS = [
  { start: 0.0, end: 0.36, label: '海边帆船', colors: ['#0E5A78', '#2BA3A0', '#F2C14E'], fg: '#F7F1DF' },
  { start: 0.36, end: 0.72, label: '红白电车', colors: ['#B53A34', '#F2A65A', '#2A3B4C'], fg: '#FFF6E6' },
  { start: 0.72, end: 1.12, label: '拱廊石柱', colors: ['#C48A52', '#E9BE86', '#6C4224'], fg: '#FFE8C9' },
  { start: 1.12, end: 1.6, label: '沙漠热气球', colors: ['#D9713F', '#F3C868', '#7C3E2C'], fg: '#FFF1D0' },
];

function makeTheme(params) {
  const group = pickText(params, '快移素材组', DEFAULT_PARAMS.快移素材组);
  const trans = pickText(params, '衔接过渡镜', DEFAULT_PARAMS.衔接过渡镜);
  const bridge = pickText(params, '留白桥接镜', DEFAULT_PARAMS.留白桥接镜);
  const settle = pickText(params, '平稳收束镜', DEFAULT_PARAMS.平稳收束镜);
  const sunset = hasAny(`${group} ${settle}`, ['日落', '黄昏', '橘', '橙', '拱桥']);
  const sea = hasAny(`${group} ${trans}`, ['海', '蓝', '水', '冰川', '帆']);
  // 换一组素材描述后，海边/晨雾/栈桥等关键词会切换到冷色晨雾调与蓝色桥体
  const cool = hasAny(`${group} ${trans} ${bridge} ${settle}`, ['缆车', '栈桥', '滑翔', '晨雾', '海鸟', '木栈']);
  const coolColors = [
    ['#0B3E63', '#2A7FB8', '#F2F8FB'],
    ['#1F6FA8', '#F0B457', '#152638'],
    ['#A9865E', '#DDBB8E', '#6B4E31'],
    ['#25628E', '#8FCBE6', '#173F5C'],
  ];
  const fastShots = FAST_SHOTS.map((shot, i) => ({
    ...shot,
    colors: cool ? coolColors[i] : shot.colors,
  }));
  const labels = group
    .split(/[→>＞\-–—]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  while (labels.length < 4) labels.push(DEFAULT_PARAMS.快移素材组.split(' → ')[labels.length]);
  return {
    group,
    trans,
    bridge,
    settle,
    labels: labels.slice(0, 4),
    fastShots,
    cool,
    sunrise: sunset,
    sea,
    accent: cool ? '#2B8AB3' : sunset ? '#FF8A3D' : '#E2582E',
    sky: cool ? '#F1F8FB' : sunset ? '#FFF4E0' : '#F8F3E9',
    bird: '#1B1B1A',
  };
}

/* ----------------------------- 快切短镜 ----------------------------- */

function drawFastShot(ctx, shot, idx, local, dur, t) {
  const p = clamp(local / dur);
  const accel = p * p;
  const shift = accel * 520 + p * 120;
  const [c0, c1, c2] = shot.colors;

  if (idx === 0) {
    // 海边帆船：斜向浪带 + 白帆船从左向右掠过
    ctx.fillStyle = linearGradient(ctx, 0, 0, 0, 1280, [
      [0, c0],
      [0.45, c1],
      [0.62, '#147A8A'],
      [1, '#0A3C52'],
    ]);
    ctx.fillRect(0, 0, 720, 1280);
    ctx.fillStyle = radialGradient(ctx, 560, 240, 20, 420, [
      [0, 'rgba(255,236,180,0.75)'],
      [0.55, 'rgba(255,220,150,0.22)'],
      [1, 'rgba(255,220,150,0)'],
    ]);
    ctx.fillRect(0, 0, 720, 1280);
    fillCircle(ctx, 560, 240, 56, '#FFE9A8');
    // 浪带
    for (let i = 0; i < 6; i++) {
      const yy = 500 + i * 120;
      ctx.save();
      ctx.globalAlpha = 0.22 + i * 0.05;
      ctx.fillStyle = i % 2 ? '#9BE7E0' : '#08374C';
      ctx.beginPath();
      ctx.moveTo(-200, yy);
      ctx.bezierCurveTo(100, yy - 60, 320, yy + 50, 920, yy - 20);
      ctx.lineTo(920, yy + 62);
      ctx.bezierCurveTo(320, yy + 110, 100, yy + 10, -200, yy + 70);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    // 船体位置随加速向右飞过
    const bx = -260 + accel * 1040 + p * 140;
    const by = 610 + Math.sin(p * 5) * 10;
    ctx.save();
    ctx.translate(bx, by);
    ctx.rotate(0.06 + p * 0.05);
    polygon(ctx, [[-260, 0], [260, 0], [190, 74], [-180, 74]], c2);
    polygon(ctx, [[-150, 0], [230, 0], [170, 58], [-120, 58]], '#F7F1DF');
    line(ctx, 0, 0, 0, -360, '#F7F1DF', 10);
    polygon(ctx, [[12, -350], [230, -40], [12, -40]], '#FFF8E8');
    polygon(ctx, [[-14, -290], [-176, -40], [-14, -40]], '#F4DEC5');
    polyline(ctx, [[12, -350], [230, -40]], '#E8C9A0', 4);
    fillRoundRect(ctx, 180, 30, 54, 34, 8, c2);
    ctx.restore();
    // 前景棕榈
    ctx.save();
    ctx.translate(-40, 1220);
    ctx.rotate(-0.5);
    fillRoundRect(ctx, -20, -420, 40, 520, 20, '#0B2C36');
    for (let i = 0; i < 5; i++) {
      ctx.save();
      ctx.translate(0, -410);
      ctx.rotate(-1.1 + i * 0.48);
      fillEllipse(ctx, 130, 0, 150, 26, '#0B2C36');
      ctx.restore();
    }
    ctx.restore();
  } else if (idx === 1) {
    // 红白电车横穿
    ctx.fillStyle = linearGradient(ctx, 0, 0, 0, 1280, [
      [0, c2],
      [0.5, '#3D5566'],
      [1, '#17222C'],
    ]);
    ctx.fillRect(0, 0, 720, 1280);
    // 背景建筑色块
    ctx.save();
    ctx.globalAlpha = 0.55;
    for (let i = 0; i < 6; i++) {
      const x = ((i * 210 - shift * 0.35) % 1260 + 1260) % 1260 - 220;
      const hh = 260 + (i % 3) * 130;
      fillRoundRect(ctx, x, 720 - hh, 190, hh, 10, i % 2 ? c1 : '#E9D8B8');
      for (let wy = 0; wy < 3; wy++) fillRoundRect(ctx, x + 30, 720 - hh + 40 + wy * 66, 130, 22, 4, hexAlpha('#17222C', 0.35));
    }
    ctx.restore();
    fillRoundRect(ctx, 0, 720, 720, 560, 0, '#1A222B');
    // 地面轨道
    for (let i = 0; i < 3; i++) line(ctx, 0, 780 + i * 68, 720, 780 + i * 68, hexAlpha('#E8D9B8', 0.25), 6);
    // 电车车身
    const tx = -760 + accel * 1560 + p * 260;
    const ty = 330;
    ctx.save();
    ctx.translate(tx, ty);
    fillRoundRect(ctx, 0, 0, 920, 420, 40, '#F2E5CE');
    fillRoundRect(ctx, 0, 236, 920, 80, 4, c0);
    fillRoundRect(ctx, 0, 330, 920, 44, 4, '#2A2D35');
    fillRoundRect(ctx, 0, 388, 920, 32, 16, '#161A20');
    for (let i = 0; i < 5; i++) fillRoundRect(ctx, 44 + i * 172, 66, 132, 148, 18, '#28425A');
    for (let i = 0; i < 5; i++) fillRoundRect(ctx, 50 + i * 172, 72, 44, 136, 14, hexAlpha('#BFE7F5', 0.28));
    fillRoundRect(ctx, 846, 100, 46, 70, 10, '#FFE08A');
    fillCircle(ctx, 120, 420, 44, '#0E1115');
    fillCircle(ctx, 120, 420, 18, '#8E9BA8');
    fillCircle(ctx, 790, 420, 44, '#0E1115');
    fillCircle(ctx, 790, 420, 18, '#8E9BA8');
    text(ctx, 'ELECTRIC', 56, 278, {
      size: 34,
      weight: 800,
      family: FONT_MONO,
      color: '#F2E5CE',
      baseline: 'middle',
    });
    ctx.restore();
  } else if (idx === 2) {
    // 拱廊石柱：连续拱门随平移滑过
    ctx.fillStyle = linearGradient(ctx, 0, 0, 0, 1280, [
      [0, '#F5D9B0'],
      [0.4, c1],
      [1, c2],
    ]);
    ctx.fillRect(0, 0, 720, 1280);
    // 拱廊内透出的暖光
    ctx.fillStyle = radialGradient(ctx, 380, 770, 20, 520, [
      [0, 'rgba(255,244,214,0.95)'],
      [0.6, 'rgba(255,220,160,0.35)'],
      [1, 'rgba(255,220,160,0)'],
    ]);
    ctx.fillRect(0, 0, 720, 1280);
    const period = 300;
    const baseShift = accel * 640 + p * 180;
    for (let k = -2; k < 6; k++) {
      const x = ((k * period - baseShift) % (period * 6) + period * 6) % (period * 6) - 260;
      // 拱门内部暗侧
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(x + 70, 1280);
      ctx.lineTo(x + 70, 520);
      ctx.arc(x + 168, 520, 98, Math.PI, 0);
      ctx.lineTo(x + 266, 1280);
      ctx.closePath();
      ctx.fillStyle = hexAlpha('#4A2A14', 0.38);
      ctx.fill();
      ctx.restore();
      // 石柱
      fillRoundRect(ctx, x - 18, 470, 88, 820, 10, c2);
      fillRoundRect(ctx, x - 4, 470, 26, 820, 10, hexAlpha('#F9D7A2', 0.28));
      fillRoundRect(ctx, x - 34, 520, 120, 46, 8, '#8A5A33');
      fillRoundRect(ctx, x - 34, 470, 120, 26, 8, '#A46C3E');
      fillRoundRect(ctx, x - 34, 850, 120, 30, 8, '#7C4F2B');
    }
    // 顶部阴影与透视压暗
    ctx.fillStyle = linearGradient(ctx, 0, 0, 0, 420, [
      [0, 'rgba(36,19,8,0.75)'],
      [1, 'rgba(36,19,8,0)'],
    ]);
    ctx.fillRect(0, 0, 720, 420);
  } else {
    // 沙漠热气球
    ctx.fillStyle = linearGradient(ctx, 0, 0, 0, 1280, [
      [0, '#FCE0A0'],
      [0.38, c1],
      [0.62, '#E79A52'],
      [1, c0],
    ]);
    ctx.fillRect(0, 0, 720, 1280);
    fillCircle(ctx, 540, 330, 74, '#FFF3C8');
    // 沙丘
    for (let i = 0; i < 4; i++) {
      ctx.save();
      ctx.globalAlpha = 0.5 - i * 0.08;
      ctx.fillStyle = i % 2 ? c2 : '#B95B32';
      ctx.beginPath();
      ctx.moveTo(-300, 1280);
      ctx.quadraticCurveTo(120 + ((i * 200 - shift * 0.25) % 300), 700 + i * 110, 1000, 900 + i * 60);
      ctx.lineTo(1000, 1280);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    // 两个热气球同向飞过
    for (let b = 0; b < 2; b++) {
      const bx = -240 + accel * (760 + b * 320) + p * 160 - b * 320;
      const by = 420 + b * 280;
      drawBalloon(ctx, bx, by, 0.9 - b * 0.32, b === 0 ? '#F7E6C4' : '#7A2F22', '#E8523D');
    }
  }

  // 横向速度线，从右向左掠过增强向右的高速感
  speedLines(ctx, -40, 0, 800, 1280, -(accel * 900 + p * 220), '#FFF5E4', 26, 11 + idx * 7, 0.28 + p * 0.14, true);
  // 第二层更细的暗线
  speedLines(ctx, -40, 0, 800, 1280, -(accel * 1500 + p * 300), '#0C141A', 14, 31 + idx * 5, 0.14, true);

  // 边缘暗角
  drawVignette(ctx, 720, 1280, 0.36, '#050B10');
}

function drawBalloon(ctx, x, y, scale, body, stripe) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  fillEllipse(ctx, 0, 280, 130, 20, 'rgba(0,0,0,0.2)');
  // 球囊
  ctx.beginPath();
  ctx.moveTo(-150, 20);
  ctx.bezierCurveTo(-160, -150, 160, -150, 150, 20);
  ctx.bezierCurveTo(146, 110, 84, 150, 70, 196);
  ctx.lineTo(-70, 196);
  ctx.bezierCurveTo(-84, 150, -146, 110, -150, 20);
  ctx.closePath();
  ctx.fillStyle = body;
  ctx.fill();
  // 彩色条带
  ctx.save();
  ctx.clip();
  fillRoundRect(ctx, -54, -170, 42, 400, 20, stripe);
  fillRoundRect(ctx, 16, -170, 42, 400, 20, stripe);
  fillRoundRect(ctx, -160, -170, 34, 400, 17, hexAlpha(stripe, 0.55));
  fillRoundRect(ctx, 130, -170, 40, 400, 20, hexAlpha(stripe, 0.55));
  ctx.restore();
  ctx.strokeStyle = hexAlpha('#3D1C12', 0.25);
  ctx.lineWidth = 4;
  ctx.stroke();
  // 吊绳与吊篮
  line(ctx, -52, 196, -36, 252, '#4A2A1A', 5);
  line(ctx, 52, 196, 36, 252, '#4A2A1A', 5);
  fillRoundRect(ctx, -46, 250, 92, 58, 12, '#6B4227');
  fillRoundRect(ctx, -46, 250, 92, 16, 8, '#A77041');
  ctx.restore();
}

/* ----------------------------- 过渡镜 ----------------------------- */

function drawBird(ctx, x, y, scale, flap, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(-0.15);
  ctx.scale(scale, scale);
  const wing = 0.55 + flap * 0.45;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(-46, -8 * wing);
  ctx.quadraticCurveTo(-24, -20 * wing, 0, 2);
  ctx.quadraticCurveTo(22, -22 * wing, 48, -10 * wing);
  ctx.quadraticCurveTo(24, -7 * wing, 2, 16);
  ctx.quadraticCurveTo(-22, -4 * wing, -46, -8 * wing);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawTransitionShot(ctx, local, dur, theme) {
  const p = clamp(local / dur);
  const e = ease.inOutCubic(p);
  // 暖色石柱仰摇：柱子向右下退出，左上亮白天空展开
  ctx.fillStyle = linearGradient(ctx, 0, 0, 720, 1280, [
    [0, '#FBF5E6'],
    [0.35, '#F8EDD3'],
    [0.7, '#D9A465'],
    [1, '#8E5A2C'],
  ]);
  ctx.fillRect(0, 0, 720, 1280);

  // 亮白天空从左上角扩大：一个斜向亮面
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(lerp(420, 900, e), 0);
  ctx.lineTo(lerp(120, 520, e), lerp(620, 1280, e));
  ctx.lineTo(0, lerp(820, 1280, e));
  ctx.closePath();
  ctx.fillStyle = linearGradient(ctx, 0, 0, 600, 900, [
    [0, '#FFFDF6'],
    [0.7, '#FFF8E8'],
    [1, '#F2E2BC'],
  ]);
  ctx.fill();
  ctx.restore();

  // 石柱群向右下退
  ctx.save();
  ctx.translate(lerp(40, 240, e), lerp(60, 470, e));
  ctx.rotate(lerp(0.05, 0.34, e));
  for (let i = 0; i < 4; i++) {
    const x = 60 + i * 150;
    const top = 250 + (i % 2) * 120;
    fillRoundRect(ctx, x, top, 110, 1200, 16, i % 2 ? '#B4763D' : '#9B5E2E');
    fillRoundRect(ctx, x + 14, top, 28, 1200, 14, hexAlpha('#F7D59E', 0.28));
    fillRoundRect(ctx, x - 16, top, 142, 46, 10, '#7A4520');
    fillRoundRect(ctx, x - 8, top + 46, 126, 18, 6, hexAlpha('#4C2912', 0.35));
    // 柱头横纹
    for (let k = 0; k < 6; k++) {
      line(ctx, x + 16, top + 110 + k * 118, x + 94, top + 110 + k * 118, hexAlpha('#3E210D', 0.16), 3);
    }
  }
  // 顶部石梁
  fillRoundRect(ctx, 0, 130, 760, 190, 20, '#A86A37');
  fillRoundRect(ctx, 0, 130, 760, 34, 16, hexAlpha('#FFE3B3', 0.3));
  ctx.restore();

  // 亮空里的黑鸟从右侧切向左侧，先入画
  const birdIn = ramp(p, 0.08, 0.5, ease.outCubic);
  for (let i = 0; i < 4; i++) {
    const bx = lerp(760, 190, birdIn) - i * 86 - e * 120;
    const by = lerp(420, 220, birdIn) + i * 48 - e * 40;
    const sc = 0.62 - i * 0.07;
    drawBird(ctx, bx, by, sc, Math.sin(p * 22 + i * 1.4), theme.bird);
  }
  drawVignette(ctx, 720, 1280, 0.2, '#3B1D0B');
}

/* ----------------------------- 留白群鸟 ----------------------------- */

function drawBridgeSky(ctx, local, dur, theme) {
  // 纯亮天空 + 群鸟剪影
  const p = clamp(local / dur);
  ctx.fillStyle = linearGradient(ctx, 0, 0, 0, 1280, [
    [0, '#FFFAF0'],
    [0.7, theme.sky],
    [1, '#EFE3CE'],
  ]);
  ctx.fillRect(0, 0, 720, 1280);
  // 极浅的云气
  ctx.save();
  ctx.globalAlpha = 0.5;
  fillEllipse(ctx, 180 + p * 40, 360, 260, 70, '#FFFFFF');
  fillEllipse(ctx, 560 - p * 30, 880, 300, 90, '#FFFFFF');
  ctx.restore();
  const flock = [
    [210, 360, 1.25, 0.0],
    [320, 300, 0.95, 0.8],
    [430, 410, 1.05, 1.5],
    [540, 320, 0.8, 2.2],
    [280, 520, 0.7, 0.4],
    [470, 560, 0.85, 1.1],
    [150, 500, 0.62, 1.9],
    [610, 470, 0.66, 2.8],
    [380, 220, 0.55, 0.7],
    [500, 660, 0.5, 2.0],
    [230, 650, 0.52, 1.3],
    [590, 250, 0.45, 0.3],
  ];
  for (const [x, y, sc, ph] of flock) {
    const driftX = x + p * 90 * (0.5 - (x / 720));
    const driftY = y - p * 26;
    drawBird(ctx, driftX, driftY, sc, Math.sin(local * 12 + ph), theme.bird);
  }
}

/* ----------------------------- 平稳收束：对称吊桥 ----------------------------- */

function drawBridge(ctx, local, dur, theme) {
  const p = clamp(local / dur);
  const pan = 1 - ease.outCubic(clamp(p / 0.55));
  // pan=1 时视角还在天空，pan=0 时桥完整入画
  const yOff = pan * -690;
  const zoom = 1 + pan * 0.08;

  ctx.fillStyle = linearGradient(ctx, 0, 0, 0, 1280, [
    [0, '#FFFAF0'],
    [0.55, theme.sky],
    [0.78, '#F3E3CB'],
    [1, '#D9C3A6'],
  ]);
  ctx.fillRect(0, 0, 720, 1280);

  // 薄雾
  ctx.save();
  ctx.globalAlpha = 0.6;
  fillEllipse(ctx, 140, 980, 320, 90, '#FFF7EC');
  fillEllipse(ctx, 610, 1030, 360, 80, '#FFF7EC');
  ctx.restore();

  ctx.save();
  ctx.translate(360, 640);
  ctx.scale(zoom, zoom);
  ctx.translate(-360, -640 + yOff);

  // 水面远山
  ctx.save();
  ctx.globalAlpha = 0.55;
  polygon(ctx, [[0, 1010], [120, 940], [240, 990], [370, 920], [520, 985], [630, 930], [720, 970], [720, 1280], [0, 1280]], '#E7D1B2');
  ctx.fillStyle = linearGradient(ctx, 0, 1000, 0, 1280, [
    [0, '#EAD6BB'],
    [1, '#CDB08C'],
  ]);
  ctx.fillRect(0, 1010, 720, 300);
  // 水面横向反光
  for (let i = 0; i < 12; i++) {
    const yy = 1035 + i * 20;
    const w = 180 + (i % 3) * 90;
    fillRoundRect(ctx, 360 - w / 2 + (i % 2 ? 30 : -22), yy, w, 4, 2, hexAlpha('#FFF8EC', 0.45));
  }
  ctx.restore();

  // 桥体：两座桥塔 + 对称主缆 + 吊索 + 桥面
  const bridgeColor = theme.accent;
  const dark = '#9C3A1C';
  const towerX1 = 196;
  const towerX2 = 524;
  const deckY = 906;

  // 主缆（两条抛物线从两端到塔顶到跨中）
  const drawCable = (x1, x2, yTop, yLow, color, width) => {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x1, yTop);
    ctx.quadraticCurveTo((x1 + x2) / 2, yLow, x2, yTop);
    ctx.stroke();
    ctx.restore();
  };
  const towerTop = 598;
  // 外侧缆
  drawCable(40, towerX1, 760, 800, bridgeColor, 6);
  drawCable(720, towerX2, 760, 800, bridgeColor, 6);
  // 主跨缆
  drawCable(towerX1, 360, towerTop, 818, bridgeColor, 7);
  drawCable(360, towerX2, towerTop, 818, bridgeColor, 7);

  // 吊索（竖线）
  for (let i = 0; i < 13; i++) {
    const u = (i + 0.5) / 13;
    const x = lerp(towerX1, towerX2, u);
    const a = (u - 0.5) * 2;
    const cableY = 818 + (towerTop - 818) * a * a;
    line(ctx, x, cableY, x, deckY - 6, hexAlpha(dark, 0.55), 2.2);
  }
  // 外侧吊索
  for (const dir of [-1, 1]) {
    for (let i = 0; i < 5; i++) {
      const u = (i + 0.5) / 5;
      const tx = dir < 0 ? towerX1 : towerX2;
      const ox = dir < 0 ? 40 : 680;
      const x = lerp(tx, ox, u);
      const cableY = 770 + (800 - 770) * Math.sin(u * Math.PI);
      line(ctx, x, cableY, x, deckY - 6, hexAlpha(dark, 0.5), 2);
    }
  }

  // 桥塔
  for (const tx of [towerX1, towerX2]) {
    fillRoundRect(ctx, tx - 20, towerTop, 40, deckY - towerTop + 120, 8, bridgeColor);
    fillRoundRect(ctx, tx - 16, towerTop + 54, 12, deckY - towerTop + 40, 6, hexAlpha('#FFD3B8', 0.45));
    fillRoundRect(ctx, tx - 30, towerTop - 6, 60, 22, 8, dark);
    // 横梁
    fillRoundRect(ctx, tx - 22, towerTop + 120, 44, 16, 6, dark);
    fillRoundRect(ctx, tx - 22, towerTop + 210, 44, 14, 6, dark);
  }
  // 桥面
  fillRoundRect(ctx, 20, deckY - 14, 680, 26, 13, bridgeColor);
  fillRoundRect(ctx, 20, deckY - 14, 680, 8, 4, hexAlpha('#FFE3CE', 0.55));
  fillRoundRect(ctx, 54, deckY + 8, 612, 10, 5, hexAlpha(dark, 0.5));
  // 桥面上极小的竖杆节奏
  for (let i = 0; i < 18; i++) {
    const x = 70 + i * 34;
    fillRoundRect(ctx, x, deckY - 26, 4, 18, 2, hexAlpha(dark, 0.7));
  }
  // 倒影
  ctx.save();
  ctx.globalAlpha = 0.14;
  fillRoundRect(ctx, 20, deckY + 28, 680, 18, 9, bridgeColor);
  fillRoundRect(ctx, towerX1 - 15, deckY + 30, 30, 120, 8, bridgeColor);
  fillRoundRect(ctx, towerX2 - 15, deckY + 30, 30, 120, 8, bridgeColor);
  ctx.restore();

  // 天空里的鸟群继续沿上方轻移
  const birds = [
    [250, 380, 0.6], [470, 330, 0.52], [350, 470, 0.42], [570, 430, 0.48], [130, 460, 0.4],
  ];
  for (let i = 0; i < birds.length; i++) {
    const [x, y, sc] = birds[i];
    drawBird(ctx, x + p * 55 * (i % 2 ? 1 : -0.6), y - p * 18, sc, Math.sin(local * 10 + i), theme.bird);
  }

  ctx.restore();

  // 轻微亮角
  const glow = radialGradient(ctx, 360, 420, 80, 620, [
    [0, 'rgba(255,255,255,0.55)'],
    [1, 'rgba(255,255,255,0)'],
  ]);
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 720, 1280);
}

/* ----------------------------- 顶部章节提示 ----------------------------- */

function drawChapter(ctx, t, theme) {
  let label = '';
  let idx = 0;
  if (t < FAST_END) {
    const shot = FAST_SHOTS.find((s) => t >= s.start && t < s.end) || FAST_SHOTS[3];
    idx = FAST_SHOTS.indexOf(shot);
    label = `同向快切 0${idx + 1}/04 · ${shortName(theme.labels[idx], 8)}`;
  } else if (t < TRANS_END) {
    label = '边缘剪影 · 过渡';
  } else if (t < BRIDGE_END) {
    label = '亮色留白 · 群鸟';
  } else {
    label = '平稳收束 · 留白';
  }
  const darkText = t >= TRANS_END + 0.25;
  const fade = t > BRIDGE_END + 1.4 ? 1 - ramp(t, BRIDGE_END + 1.4, 0.5) : 1;
  if (fade <= 0.01) return;
  ctx.save();
  ctx.globalAlpha = 0.88 * fade;
  const fg = darkText ? '#2A2620' : '#FFF9EE';
  const bg = darkText ? 'rgba(255,250,240,0.7)' : 'rgba(8,14,20,0.55)';
  pill(ctx, label, 34, 58, {
    size: 19,
    family: FONT_MONO,
    weight: 700,
    bg,
    fg,
    padX: 15,
    padY: 9,
  });
  // 右上角 4 个阶段点
  for (let i = 0; i < 4; i++) {
    const active = i === (t < FAST_END ? 0 : t < TRANS_END ? 1 : t < BRIDGE_END ? 2 : 3);
    const c = active ? (darkText ? theme.accent : '#FFF9EE') : darkText ? 'rgba(42,38,32,0.24)' : 'rgba(255,249,238,0.32)';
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
  ctx.fillStyle = '#0B1118';
  ctx.fillRect(0, 0, width, height);
  ctx.scale(sx, sy);
  ctx.beginPath();
  ctx.rect(0, 0, 720, 1280);
  ctx.clip();

  if (time < FAST_END) {
    // 当前短镜（按主题配色绘制）
    let shot = theme.fastShots[0];
    for (const s of theme.fastShots) if (time >= s.start && time < s.end) shot = s;
    const idx = theme.fastShots.indexOf(shot);
    drawFastShot(ctx, shot, idx, time - shot.start, shot.end - shot.start, time);
    // 轻量切镜闪动：每镜开头极短白闪，帮助分清 4 个镜
    const sinceCut = time - shot.start;
    if (sinceCut < 0.06 && idx > 0) {
      ctx.fillStyle = hexAlpha('#FFF7E8', 0.22 * (1 - sinceCut / 0.06));
      ctx.fillRect(0, 0, 720, 1280);
    }
  } else if (time < TRANS_END) {
    drawTransitionShot(ctx, time - FAST_END, TRANS_END - FAST_END, theme);
  } else if (time < BRIDGE_END) {
    drawBridgeSky(ctx, time - TRANS_END, BRIDGE_END - TRANS_END, theme);
  } else {
    drawBridge(ctx, time - BRIDGE_END, DURATION - BRIDGE_END, theme);
  }

  drawChapter(ctx, time, theme);
  ctx.restore();
}
