import {
  clamp,
  ease,
  ramp,
  bell,
  lerp,
  pickText,
  hasAny,
  mod,
  parseSeconds,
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
  drawDiagonalHatch,
  drawVignette,
} from '../../shared/draw.mjs';

/**
 * 短帧快切接骤慢释放
 * 0–1.84s：五个起势镜头按 0.28 → 0.32 → 0.36 → 0.40 → 0.48 秒递增短切蓄势。
 * 1.84–5.0s：动作顶点硬切高光慢镜，同一镜头拉长 3.16 秒，缓慢滞空并释放。
 */
export const DURATION = 5.0;

const DEFAULT_PARAMS = {
  起势短镜组: '托球 → 蹬地 → 盯球 → 举臂 → 腾空',
  高光释放镜: '扣杀滞空',
  序列帧率: '30fps',
};

const FAST_ENDS = [0.28, 0.60, 0.96, 1.36, 1.84];
const SLOW_START = 1.84;
const SLOW_DUR = DURATION - SLOW_START;

function makeTheme(params) {
  const shotsRaw = pickText(params, '起势短镜组', DEFAULT_PARAMS.起势短镜组);
  const highlight = pickText(params, '高光释放镜', DEFAULT_PARAMS.高光释放镜);
  const fps = pickText(params, '序列帧率', DEFAULT_PARAMS.序列帧率);
  const sport = hasAny(`${shotsRaw} ${highlight}`, ['羽毛', '劈杀', '羽球'])
    ? 'badminton'
    : hasAny(`${shotsRaw} ${highlight}`, ['篮球', '扣篮', '上篮', '灌篮'])
      ? 'basketball'
      : 'volleyball';
  const names = shotsRaw
    .split(/[→>＞\-–—]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  while (names.length < 5) names.push(DEFAULT_PARAMS.起势短镜组.split(' → ')[names.length]);

  const palette =
    sport === 'badminton'
      ? {
          bg0: '#123B4B',
          bg1: '#0A1E2C',
          floor: '#1C5B66',
          wood: '#2B7E86',
          ink: '#08151C',
          cream: '#F5F2E4',
          accent: '#FFD95A',
          hot: '#48D7FF',
          jersey: '#F4F0E2',
          jerseyNum: '#123B4B',
        }
      : sport === 'basketball'
        ? {
            bg0: '#3A1B16',
            bg1: '#150A0A',
            floor: '#8A4526',
            wood: '#A55A32',
            ink: '#150B0A',
            cream: '#FFF1DC',
            accent: '#FFB347',
            hot: '#FF5A36',
            jersey: '#FFE9CC',
            jerseyNum: '#3A1B16',
          }
        : {
            bg0: '#0F3840',
            bg1: '#07181E',
            floor: '#14555B',
            wood: '#1E7777',
            ink: '#0A1014',
            cream: '#FFF3DD',
            accent: '#D5FF4C',
            hot: '#FF6A3D',
            jersey: '#FFF0D8',
            jerseyNum: '#0F3840',
          };

  return { sport, shotsRaw, highlight, fps, names: names.slice(0, 5), palette };
}

/* ----------------------------- 球 / 鞋 / 人 ----------------------------- */

function drawBall(ctx, type, x, y, r, rotation = 0, glow = null) {
  ctx.save();
  ctx.translate(x, y);
  if (glow) {
    ctx.save();
    ctx.globalAlpha = glow;
    fillCircle(ctx, 0, 0, r * 2.1, 'rgba(255,240,200,0.5)');
    ctx.restore();
  }
  ctx.rotate(rotation);
  if (type === 'badminton') {
    // 羽毛球：球头朝下，羽毛向上张开
    polygon(ctx, [[-r * 0.55, -r * 0.9], [r * 0.55, -r * 0.9], [r * 1.25, -r * 3.0], [-r * 1.25, -r * 3.0]], '#F6F1E2');
    for (let i = -2; i <= 2; i++) {
      line(ctx, i * r * 0.24 - r * 0.3, -r * 2.9, i * r * 0.22, -r * 1.0, 'rgba(150,140,120,0.55)', 2.5);
    }
    line(ctx, -r * 1.2, -r * 2.25, r * 1.2, -r * 2.25, 'rgba(60,60,60,0.35)', 3);
    fillCircle(ctx, 0, -r * 0.45, r * 0.62, '#FFE7B0');
    fillCircle(ctx, -r * 0.18, -r * 0.62, r * 0.22, 'rgba(255,255,255,0.7)');
    strokeCircle(ctx, 0, -r * 0.45, r * 0.62, 'rgba(130,90,40,0.4)', 3);
  } else if (type === 'basketball') {
    fillCircle(ctx, 0, 0, r, '#F27A2C');
    fillCircle(ctx, -r * 0.3, -r * 0.3, r * 0.55, 'rgba(255,205,140,0.55)');
    ctx.strokeStyle = '#3A1B0E';
    ctx.lineWidth = Math.max(3, r * 0.09);
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.moveTo(-r, 0);
    ctx.lineTo(r, 0);
    ctx.moveTo(0, -r);
    ctx.lineTo(0, r);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(-r * 1.05, 0, r * 0.96, -0.78, 0.78);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(r * 1.05, 0, r * 0.96, Math.PI - 0.78, Math.PI + 0.78);
    ctx.stroke();
  } else {
    // 排球：米白球面 + 蓝色弧线分片
    fillCircle(ctx, 0, 0, r, '#FBF2DE');
    fillCircle(ctx, -r * 0.28, -r * 0.3, r * 0.62, 'rgba(255,255,255,0.6)');
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.clip();
    ctx.strokeStyle = '#1C7C8C';
    ctx.lineWidth = Math.max(3, r * 0.085);
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.arc(r * (0.7 + i * 0.55), -r * 0.9, r * 1.5, 0.25, 2.15);
      ctx.stroke();
    }
    ctx.strokeStyle = '#FFC247';
    ctx.lineWidth = Math.max(2.5, r * 0.06);
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.arc(-r * (0.7 + i * 0.55), r * 0.9, r * 1.5, Math.PI + 0.25, Math.PI + 2.15);
      ctx.stroke();
    }
    ctx.restore();
    strokeCircle(ctx, 0, 0, r, 'rgba(20,50,60,0.42)', 3);
  }
  ctx.restore();
}

function limb(ctx, pts, width, color) {
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.stroke();
  ctx.restore();
}

/**
 * 侧面扣杀手势。原点在髋部，脚朝右，面朝右上。
 * armCock：0 = 手臂举过头顶，1 = 自然向上蓄力；负值略微后引。
 */
function drawSpiker(ctx, theme, opts = {}) {
  const { x = 0, y = 0, scale = 1, rot = 0, armCock = 0, legSpread = 0, alpha = 1 } = opts;
  const P = theme.palette;
  const ink = P.ink;
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.scale(scale, scale);

  // 双腿向后收、脚尖绷直，形成明确的滞空弓形
  const legBack = [
    [-10, 6],
    [-66 - legSpread * 14, 66 + legSpread * 6],
    [-132 - legSpread * 26, 142 + legSpread * 18],
  ];
  const legFront = [
    [8, 6],
    [70 + legSpread * 14, 58 + legSpread * 6],
    [32 + legSpread * 20, 168 + legSpread * 14],
  ];
  limb(ctx, legBack, 56, ink);
  limb(ctx, legFront, 58, ink);
  // 球鞋（脚尖绷直朝下）
  ctx.save();
  ctx.translate(legBack[2][0], legBack[2][1]);
  ctx.rotate(0.55);
  fillRoundRect(ctx, -50, -8, 88, 34, 16, ink);
  fillRoundRect(ctx, -30, 18, 58, 10, 5, hexAlpha(P.cream, 0.75));
  ctx.restore();
  ctx.save();
  ctx.translate(legFront[2][0], legFront[2][1]);
  ctx.rotate(0.3);
  fillRoundRect(ctx, -40, -8, 94, 36, 17, ink);
  fillRoundRect(ctx, -18, 20, 60, 10, 5, hexAlpha(P.cream, 0.75));
  ctx.restore();

  // 躯干（略向后仰）
  const shoulder = { x: -12, y: -182 };
  ctx.save();
  ctx.translate(2, -6);
  ctx.rotate(-0.12);
  // 球衣
  ctx.beginPath();
  ctx.moveTo(-54, 10);
  ctx.quadraticCurveTo(-36, -120, -62, -182);
  ctx.lineTo(44, -176);
  ctx.quadraticCurveTo(62, -104, 48, 6);
  ctx.closePath();
  ctx.fillStyle = ink;
  ctx.fill();
  // 球衣上的浅色侧条与号码
  fillRoundRect(ctx, -14, -160, 16, 150, 8, hexAlpha(P.cream, 0.92));
  text(ctx, theme.sport === 'basketball' ? '23' : '7', 18, -86, {
    size: 58,
    weight: 800,
    family: FONT_MONO,
    color: P.cream,
    align: 'center',
    baseline: 'middle',
  });
  ctx.restore();

  // 头与发髻
  const head = { x: -30, y: -252 };
  fillCircle(ctx, head.x, head.y, 46, ink);
  fillCircle(ctx, head.x - 42, head.y - 28, 20, ink);
  // 侧脸高光与耳线
  fillCircle(ctx, head.x + 26, head.y - 2, 6, hexAlpha(P.cream, 0.7));

  // 非扣球手臂：向前下方摆
  const offSh = { x: shoulder.x + 16, y: shoulder.y + 24 };
  limb(ctx, [offSh, { x: offSh.x + 66, y: offSh.y + 46 }, { x: offSh.x + 112, y: offSh.y + 14 }], 38, ink);

  // 扣球手臂：上臂 + 前臂，armCock 越大手臂越向后引
  const sh = { x: shoulder.x + 6, y: shoulder.y - 6 };
  const a1 = -1.0 + armCock * 0.18;
  const a2 = -1.2 - armCock * 1.0;
  const elbow = { x: sh.x + Math.cos(a1) * 112, y: sh.y + Math.sin(a1) * 112 };
  const hand = { x: elbow.x + Math.cos(a2) * 122, y: elbow.y + Math.sin(a2) * 122 };
  limb(ctx, [sh, elbow, hand], 42, ink);
  // 手掌张开
  ctx.save();
  ctx.translate(hand.x, hand.y);
  ctx.rotate(a2);
  fillRoundRect(ctx, -6, -26, 58, 52, 22, ink);
  for (let i = 0; i < 4; i++) {
    ctx.save();
    ctx.translate(44, -18 + i * 12);
    ctx.rotate((i - 1.5) * 0.1);
    fillRoundRect(ctx, 0, -5, 26, 10, 5, ink);
    ctx.restore();
  }
  ctx.restore();

  ctx.restore();
  return { elbow, hand };
}

/* ----------------------------- 五个起势短镜 ----------------------------- */

function fastBackdrop(ctx, theme, idx, p) {
  const P = theme.palette;
  const hues = [
    [P.bg0, P.bg1],
    ['#1E4B4C', '#0A1A1E'],
    ['#143944', '#081319'],
    ['#1A3E50', '#0A151D'],
    ['#1D3D3F', '#080F12'],
  ];
  const [a, b] = hues[idx % hues.length];
  ctx.fillStyle = linearGradient(ctx, 0, 0, 720, 1280, [
    [0, a],
    [1, b],
  ]);
  ctx.fillRect(0, 0, 720, 1280);
  // 光束色块：每镜不同方向，打破同款
  ctx.save();
  ctx.globalAlpha = 0.18;
  ctx.fillStyle = idx % 2 ? P.hot : P.accent;
  ctx.beginPath();
  ctx.moveTo(idx % 2 ? 720 : 0, 0);
  ctx.lineTo(idx % 2 ? 260 : 460, 0);
  ctx.lineTo(idx % 2 ? 520 : 200, 1280);
  ctx.lineTo(idx % 2 ? 720 : 0, 1280);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  // 场地地板：第 2、5 镜明显，其余作为底边压条
  ctx.fillStyle = linearGradient(ctx, 0, 1010, 0, 1280, [
    [0, P.floor],
    [1, '#051012'],
  ]);
  ctx.fillRect(0, 1010, 720, 270);
  line(ctx, 0, 1010, 720, 1010, hexAlpha(P.cream, 0.28), 4);
  // 斜向速度条
  if (idx === 0 || idx === 3) {
    ctx.save();
    ctx.globalAlpha = 0.14;
    drawDiagonalHatch(ctx, 0, 0, 720, 1280, 34, P.accent, 5, idx === 0 ? -1.05 : 0.9);
    ctx.restore();
  }
}

function drawFastShot(ctx, idx, local, dur, theme) {
  const P = theme.palette;
  const p = clamp(local / dur);
  const e = ease.outCubic(p);
  fastBackdrop(ctx, theme, idx, p);

  if (idx === 0) {
    // 01 托球：大手掌自下向上送球
    ctx.save();
    ctx.translate(360, 1280);
    // 前臂
    fillRoundRect(ctx, -128, -470, 256, 520, 70, P.ink);
    fillRoundRect(ctx, -106, -470, 44, 480, 22, hexAlpha(P.cream, 0.12));
    // 袖口
    fillRoundRect(ctx, -148, -400, 296, 150, 44, P.hot);
    fillRoundRect(ctx, -148, -400, 296, 24, 12, hexAlpha('#FFFFFF', 0.22));
    // 手掌
    fillRoundRect(ctx, -150, -760, 300, 340, 110, P.ink);
    // 五指
    for (let i = 0; i < 4; i++) {
      const fx = -130 + i * 68;
      const len = [210, 250, 240, 195][i];
      fillRoundRect(ctx, fx, -760 - len + 60, 58, len, 29, P.ink);
      fillRoundRect(ctx, fx + 10, -760 - len + 80, 16, len - 100, 8, hexAlpha(P.cream, 0.14));
    }
    // 拇指
    ctx.save();
    ctx.translate(-150, -560);
    ctx.rotate(0.9);
    fillRoundRect(ctx, -30, -160, 64, 180, 32, P.ink);
    ctx.restore();
    ctx.restore();

    // 球从指尖弹起
    const by = lerp(700, 320, ease.inQuad(p));
    ctx.save();
    ctx.globalAlpha = 0.55;
    for (let i = 1; i <= 4; i++) fillCircle(ctx, 360, by + i * 62, 44 - i * 8, hexAlpha(P.cream, 0.14));
    ctx.restore();
    drawBall(ctx, theme.sport, 360, by, 54, p * 2.2, 0.22);
    // 向上速度线
    speedLines(ctx, 40, 0, 640, 1280, p * 700, P.cream, 14, 5, 0.22, false);
  } else if (idx === 1) {
    // 02 蹬地：球鞋侧视踩住场线，发力瞬间尘屑飞起
    const push = ease.inCubic(clamp(p / 0.78));
    // 地面线与透视
    line(ctx, 0, 1010, 720, 1010, hexAlpha(P.cream, 0.88), 7);
    ctx.save();
    ctx.globalAlpha = 0.45;
    line(ctx, 110, 1086, 630, 1086, hexAlpha(P.cream, 0.35), 4);
    line(ctx, 180, 1154, 560, 1154, hexAlpha(P.cream, 0.25), 4);
    ctx.restore();
    // 鞋底投影
    fillEllipse(ctx, 440 + push * 30, 1016, 236, 22, 'rgba(0,0,0,0.42)');
    ctx.save();
    ctx.translate(push * 38, 0);
    // 小腿从鞋口向右上方延伸
    ctx.save();
    ctx.translate(404, 822);
    ctx.rotate(0.3);
    fillRoundRect(ctx, -62, -330, 128, 370, 52, P.ink);
    fillRoundRect(ctx, -40, -310, 22, 300, 11, hexAlpha(P.cream, 0.14));
    // 球袜
    fillRoundRect(ctx, -64, -218, 132, 86, 24, P.hot);
    fillRoundRect(ctx, -64, -218, 132, 18, 9, hexAlpha('#FFFFFF', 0.22));
    line(ctx, -64, -172, 68, -172, hexAlpha('#FFFFFF', 0.3), 5);
    ctx.restore();
    // 运动鞋侧视：脚跟在左、鞋尖朝右，鞋底贴住场线
    ctx.save();
    ctx.translate(0, 988);
    ctx.beginPath();
    ctx.moveTo(224, 0);
    ctx.quadraticCurveTo(206, -58, 258, -86);
    ctx.quadraticCurveTo(308, -106, 366, -78);
    ctx.quadraticCurveTo(420, -58, 492, -50);
    ctx.quadraticCurveTo(574, -42, 610, -12);
    ctx.quadraticCurveTo(620, 0, 594, 2);
    ctx.lineTo(236, 2);
    ctx.closePath();
    ctx.fillStyle = '#F2E4CC';
    ctx.fill();
    // 鞋头防撞与后跟包片
    fillRoundRect(ctx, 566, -32, 46, 34, 14, P.accent);
    fillRoundRect(ctx, 218, -74, 44, 76, 18, P.hot);
    // 鞋侧条纹
    ctx.beginPath();
    ctx.moveTo(324, -36);
    ctx.quadraticCurveTo(408, -76, 486, -34);
    ctx.quadraticCurveTo(420, -54, 344, -18);
    ctx.closePath();
    ctx.fillStyle = P.hot;
    ctx.fill();
    // 鞋带
    for (let i = 0; i < 3; i++) line(ctx, 352 + i * 30, -80, 378 + i * 30, -60, P.ink, 6);
    // 鞋底
    fillRoundRect(ctx, 214, -6, 398, 24, 12, P.ink);
    fillRoundRect(ctx, 236, 8, 350, 7, 3.5, hexAlpha(P.cream, 0.85));
    ctx.restore();
    ctx.restore();

    // 发力冲击环与尘屑：从后跟向左后方散开
    if (p > 0.34) {
      const q = clamp((p - 0.34) / 0.66);
      ctx.save();
      ctx.globalAlpha = (1 - q) * 0.88;
      strokeEllipse(ctx, 250, 1004, 92 + q * 175, 18 + q * 40, P.accent, 6);
      for (let i = 0; i < 7; i++) {
        const a = Math.PI * 0.72 + (i / 6) * Math.PI * 0.62;
        const r1 = 98 + q * 110;
        const r2 = r1 + 28 + q * 40;
        line(ctx, 236 + Math.cos(a) * r1, 996 + Math.sin(a) * r1 * 0.45, 236 + Math.cos(a) * r2, 996 + Math.sin(a) * r2 * 0.45, P.cream, 5);
      }
      for (let i = 0; i < 5; i++) {
        fillCircle(ctx, 168 - q * 100 - i * 20, 982 - q * (16 + i * 12), 8 - i, hexAlpha(P.cream, 0.7));
      }
      ctx.restore();
    }
    speedLines(ctx, 0, 900, 720, 240, p * 620, P.cream, 10, 19, 0.22, true);
  } else if (idx === 2) {
    // 03 盯球：侧脸仰起，视线锁住右上方的球
    // 聚光
    ctx.fillStyle = radialGradient(ctx, 520, 320, 20, 520, [
      [0, 'rgba(255,235,180,0.35)'],
      [0.5, 'rgba(255,200,120,0.1)'],
      [1, 'rgba(255,200,120,0)'],
    ]);
    ctx.fillRect(0, 0, 720, 1280);

    // 球在右上
    drawBall(ctx, theme.sport, 560 - p * 10, 260 + p * 14, 44, 0.3 + p * 0.8, 0.25);
    // 虚线视线
    ctx.save();
    ctx.setLineDash([8, 12]);
    ctx.lineDashOffset = -p * 80;
    line(ctx, 372, 762, 520, 320, hexAlpha(P.accent, 0.75), 3.5);
    ctx.restore();

    // 仰头的人：头部整体后仰，视线升向右上
    ctx.save();
    ctx.translate(280 + p * 10, 905);
    ctx.rotate(-0.4 - p * 0.06);
    // 脖颈与肩
    fillRoundRect(ctx, -66, 96, 128, 220, 36, P.ink);
    ctx.beginPath();
    ctx.moveTo(-250, 370);
    ctx.quadraticCurveTo(-160, 236, 40, 236);
    ctx.quadraticCurveTo(210, 236, 290, 370);
    ctx.closePath();
    ctx.fillStyle = P.ink;
    ctx.fill();
    // 球衣领口
    fillRoundRect(ctx, -104, 252, 244, 60, 30, P.hot);
    // 头发与发髻
    fillCircle(ctx, -58, -40, 166, P.ink);
    fillCircle(ctx, -182, -136, 60, P.ink);
    fillRoundRect(ctx, -204, -90, 108, 200, 50, P.ink);
    // 面部轮廓（额头-鼻尖-唇-下巴）
    ctx.beginPath();
    ctx.moveTo(46, -204);
    ctx.bezierCurveTo(126, -206, 180, -158, 180, -88);
    ctx.lineTo(214, -40);
    ctx.quadraticCurveTo(206, -18, 178, -16);
    ctx.quadraticCurveTo(190, 8, 178, 28);
    ctx.quadraticCurveTo(188, 54, 166, 70);
    ctx.bezierCurveTo(174, 134, 118, 168, 48, 164);
    ctx.lineTo(-70, 152);
    ctx.lineTo(-70, -190);
    ctx.closePath();
    ctx.fillStyle = P.ink;
    ctx.fill();
    // 耳朵与轮廓光
    strokeEllipse(ctx, -34, -28, 30, 42, hexAlpha(P.cream, 0.45), 4, 0.18);
    line(ctx, 56, -188, 148, -140, hexAlpha(P.cream, 0.32), 4);
    // 眉线与眼睛（视线锁定右上）
    line(ctx, 104, -112, 154, -118, P.cream, 6);
    fillCircle(ctx, 124, -82, 13, P.cream);
    fillCircle(ctx, 130, -84, 6, P.ink);
    // 颧骨与唇侧微光
    fillEllipse(ctx, 138, 12, 24, 8, hexAlpha(P.cream, 0.22));
    line(ctx, 156, 52, 176, 52, hexAlpha(P.cream, 0.3), 4);
    ctx.restore();
  } else if (idx === 3) {
    // 04 举臂：仰角下手臂向上拉满，球在指尖上方
    ctx.fillStyle = radialGradient(ctx, 430, 360, 20, 520, [
      [0, 'rgba(255,236,180,0.4)'],
      [1, 'rgba(255,200,120,0)'],
    ]);
    ctx.fillRect(0, 0, 720, 1280);

    // 球衣肩部（左下大色块）
    fillCircle(ctx, 120, 1310, 360, P.ink);
    fillCircle(ctx, 120, 1310, 330, P.jersey);
    text(ctx, theme.sport === 'basketball' ? '23' : '7', 180, 1130, {
      size: 190,
      weight: 800,
      family: FONT_MONO,
      color: P.jerseyNum,
      align: 'center',
      baseline: 'middle',
    });
    // 袖口
    ctx.save();
    ctx.translate(260, 960);
    ctx.rotate(-0.5);
    fillRoundRect(ctx, -130, -60, 260, 120, 44, P.hot);
    ctx.restore();

    // 手臂：上臂 → 肘 → 前臂 → 手掌伸向球的最高点
    const lift = ease.outCubic(p);
    const hand = { x: lerp(430, 404, lift), y: lerp(560, 384, lift) };
    const elbow = { x: 300, y: 700 };
    const sh = { x: 190, y: 930 };
    limb(ctx, [sh, elbow, hand], 118, P.ink);
    // 手臂高光边
    line(ctx, sh.x + 26, sh.y - 26, elbow.x + 20, elbow.y - 32, hexAlpha(P.cream, 0.16), 20);
    line(ctx, elbow.x + 20, elbow.y - 32, hand.x + 12, hand.y + 40, hexAlpha(P.cream, 0.16), 16);
    // 手掌
    ctx.save();
    ctx.translate(hand.x, hand.y);
    ctx.rotate(-0.34);
    fillRoundRect(ctx, -50, -46, 100, 112, 42, P.ink);
    for (let i = 0; i < 4; i++) {
      ctx.save();
      ctx.translate(-36 + i * 24, -40);
      ctx.rotate(0.1 + (i - 1.5) * 0.1);
      fillRoundRect(ctx, -10, -76, 20, 100, 10, P.ink);
      ctx.restore();
    }
    ctx.restore();

    // 球在指尖上方，蓄势待发
    const ballY = lerp(310, 236, lift);
    drawBall(ctx, theme.sport, 410, ballY, 48, 0.2 + p * 1.2, 0.3);
    // 指尖脉冲环
    if (p > 0.55) {
      const q = (p - 0.55) / 0.45;
      ctx.save();
      ctx.globalAlpha = (1 - q) * 0.8;
      strokeCircle(ctx, 410, ballY + 30, 60 + q * 70, P.accent, 4);
      ctx.restore();
    }
  } else {
    // 05 腾空：全身斜向跃起，球在前上方
    // 速度斜线
    speedLines(ctx, 0, 0, 720, 1280, p * 420, P.cream, 20, 41, 0.22, true);
    // 地面投影，和脚之间留出离地距离
    fillEllipse(ctx, 250, 1018, lerp(140, 90, e), 18, 'rgba(0,0,0,0.4)');
    ctx.save();
    ctx.translate(0, lerp(60, -14, ease.outCubic(p)));
    drawSpiker(ctx, theme, {
      x: lerp(250, 300, e),
      y: lerp(830, 800, e),
      scale: 0.92,
      rot: -0.3 - p * 0.08,
      armCock: 0.16,
      legSpread: 0.6,
    });
    ctx.restore();
    drawBall(ctx, theme.sport, 552 + p * 14, 342 - p * 20, 52, p * 1.4, 0.28);
    // 地面留下的弹跳弧
    ctx.save();
    ctx.globalAlpha = 0.5;
    strokeEllipse(ctx, 250, 1030, 150, 30, P.accent, 4);
    ctx.restore();
  }

  // 短镜边框与小切点闪动
  if (local < 0.045 && idx > 0) {
    ctx.fillStyle = hexAlpha('#FFF6E4', 0.2 * (1 - local / 0.045));
    ctx.fillRect(0, 0, 720, 1280);
  }
  drawVignette(ctx, 720, 1280, 0.42, '#020607');
}

/* ----------------------------- 高光慢镜 ----------------------------- */

function drawSlowMo(ctx, local, theme) {
  const P = theme.palette;
  const u = clamp(local / SLOW_DUR);
  // 进入慢镜的一下极短亮度脉冲
  const pulse = 1 - ramp(local, 0, 0.22, ease.outCubic);

  // 背景：深色 + 顶部暖光
  ctx.fillStyle = linearGradient(ctx, 0, 0, 0, 1280, [
    [0, '#123B40'],
    [0.42, '#0B262B'],
    [0.8, '#071418'],
    [1, '#050D10'],
  ]);
  ctx.fillRect(0, 0, 720, 1280);

  // 缓慢旋转的光束
  const glowX = 500;
  const glowY = 320;
  ctx.save();
  ctx.translate(glowX, glowY);
  ctx.rotate(local * 0.09);
  for (let i = 0; i < 18; i++) {
    const a = (i / 18) * Math.PI * 2;
    const w = 0.04 + (i % 3) * 0.018;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(a - w) * 1400, Math.sin(a - w) * 1400);
    ctx.lineTo(Math.cos(a + w) * 1400, Math.sin(a + w) * 1400);
    ctx.closePath();
    ctx.fillStyle = i % 2 ? hexAlpha(P.accent, 0.055) : hexAlpha('#FFFFFF', 0.04);
    ctx.fill();
  }
  ctx.restore();

  // 大光晕
  ctx.fillStyle = radialGradient(ctx, glowX, glowY, 10, 620, [
    [0, 'rgba(255,244,210,0.42)'],
    [0.35, hexAlpha(P.accent, 0.16)],
    [1, 'rgba(0,0,0,0)'],
  ]);
  ctx.fillRect(0, 0, 720, 1280);

  // 场所：远处看台色带 + 球场地面
  ctx.save();
  ctx.globalAlpha = 0.55;
  for (let i = 0; i < 5; i++) {
    fillRoundRect(ctx, -20, 860 + i * 36, 760, 14, 7, hexAlpha(P.soft || '#1B5A60', 0.18 + i * 0.02));
  }
  ctx.restore();
  ctx.fillStyle = linearGradient(ctx, 0, 1010, 0, 1280, [
    [0, P.floor],
    [1, '#041013'],
  ]);
  ctx.beginPath();
  ctx.moveTo(0, 1010);
  ctx.lineTo(720, 1010);
  ctx.lineTo(720, 1280);
  ctx.lineTo(0, 1280);
  ctx.closePath();
  ctx.fill();
  line(ctx, 0, 1010, 720, 1010, hexAlpha(P.cream, 0.24), 3);
  // 场地弧线
  strokeEllipse(ctx, 300, 1082, 300, 58, hexAlpha(P.cream, 0.16), 3);

  // 慢速扩散的同心环
  for (let i = 0; i < 4; i++) {
    const ph = mod(u * 1.15 + i / 4, 1);
    ctx.save();
    ctx.globalAlpha = (1 - ph) * 0.36;
    strokeCircle(ctx, 492, 222, 110 + ph * 310, i % 2 ? P.accent : P.cream, 2.5);
    ctx.restore();
  }

  // 镜头缓推 1.0 → 1.075
  const zoom = 1 + ease.outCubic(u) * 0.075;
  ctx.save();
  ctx.translate(360, 560);
  ctx.scale(zoom, zoom);
  ctx.translate(-360, -560);

  // 飘浮微粒（慢速上升）
  for (let i = 0; i < 22; i++) {
    const px = 60 + ((i * 197) % 600);
    const baseY = 180 + ((i * 313) % 820);
    const py = baseY - u * (40 + (i % 5) * 14) + Math.sin(i * 1.7) * 14;
    ctx.save();
    ctx.globalAlpha = 0.16 + (i % 4) * 0.06;
    fillCircle(ctx, px + Math.sin(u * 3 + i) * 10, py, 2 + (i % 3) * 1.4, P.cream);
    ctx.restore();
  }

  // 运动员：极慢上升 24px，扣球手臂缓慢后引蓄力，双脚离地
  const athleteY = 770 - ease.outCubic(u) * 24;
  const athleteX = 320 + ease.outCubic(u) * 6;
  const armCock = 0.04 + ease.inOutSine(u) * 0.28;
  // 地面投影（离地感）
  fillEllipse(ctx, 344, 1018, 140 - u * 18, 18, 'rgba(0,0,0,0.42)');
  // 背后的柔和轮廓光
  ctx.save();
  const gx = athleteX + 50;
  const gy = athleteY - 210;
  ctx.fillStyle = radialGradient(ctx, gx, gy, 20, 330, [
    [0, hexAlpha(P.accent, 0.24)],
    [0.6, hexAlpha(P.accent, 0.08)],
    [1, 'rgba(0,0,0,0)'],
  ]);
  ctx.fillRect(gx - 360, gy - 360, 720, 720);
  ctx.restore();
  const rig = drawSpiker(ctx, theme, {
    x: athleteX,
    y: athleteY,
    scale: 1.18,
    rot: -0.12 - u * 0.03,
    armCock,
    legSpread: 0.75 + u * 0.22,
  });

  // 球：悬停在手掌右上方，极慢漂移 + 自转
  const ballX = 492 + u * 14;
  const ballY = 214 - u * 16 + Math.sin(u * 2.2) * 3;
  drawBall(ctx, theme.sport, ballX, ballY, 50, u * 0.75, 0.35);

  // 球周围缓慢流动的弧形拖尾
  ctx.save();
  ctx.globalAlpha = 0.45;
  ctx.strokeStyle = P.accent;
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(ballX, ballY, 96, -0.9 + u * 0.5, 0.2 + u * 0.5);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(ballX, ballY, 122, 2.1 + u * 0.4, 2.7 + u * 0.4);
  ctx.stroke();
  ctx.restore();
  // 顶点小星芒
  const twinkle = 0.65 + 0.35 * Math.sin(local * 2.4);
  spark(ctx, ballX + 62, ballY - 60, 22 * twinkle, P.accent, 4, 0.5 + u * 0.3, 0.24);
  spark(ctx, 200, 300, 12 * twinkle, hexAlpha(P.cream, 0.7), 4, 0.2, 0.28);

  ctx.restore();

  // 进入时的亮度脉冲
  if (pulse > 0.01) {
    ctx.fillStyle = hexAlpha('#FFF6E4', 0.34 * pulse);
    ctx.fillRect(0, 0, 720, 1280);
  }
  drawVignette(ctx, 720, 1280, 0.5, '#010506');
}

/* ----------------------------- 节奏条与标签 ----------------------------- */

function drawChrome(ctx, t, theme) {
  const P = theme.palette;
  const inSlow = t >= SLOW_START;
  const fastIdx = inSlow ? 4 : FAST_ENDS.findIndex((end) => t < end);
  const idx = fastIdx < 0 ? 4 : fastIdx;
  const localSlow = clamp((t - SLOW_START) / SLOW_DUR);

  // 顶部标签
  ctx.save();
  ctx.globalAlpha = 0.94;
  if (inSlow) {
    pill(ctx, '高光释放 · 慢放 35%', 34, 60, {
      size: 21,
      family: FONT_SANS,
      weight: 800,
      bg: P.accent,
      fg: '#0C1B1C',
      padX: 18,
      padY: 11,
    });
    text(ctx, '动作顶点切入，拉长到 3.16 秒', 292, 61, {
      size: 19,
      weight: 600,
      color: hexAlpha(P.cream, 0.86),
      baseline: 'middle',
      maxWidth: 390,
      minSize: 14,
    });
  } else {
    pill(ctx, `起势快切 0${idx + 1}/05`, 34, 60, {
      size: 20,
      family: FONT_MONO,
      weight: 700,
      bg: 'rgba(6,14,16,0.66)',
      fg: P.cream,
      padX: 16,
      padY: 10,
    });
    text(ctx, theme.names[idx], 246, 61, {
      size: 23,
      weight: 700,
      color: P.accent,
      baseline: 'middle',
      maxWidth: 240,
      minSize: 16,
    });
    text(ctx, `${theme.fps} · 递增短切`, 688, 61, {
      size: 18,
      weight: 600,
      color: hexAlpha(P.cream, 0.7),
      baseline: 'middle',
      align: 'right',
    });
  }
  ctx.restore();

  // 底部节奏条：五段递增短块 + 一段拉长的慢镜块
  const x0 = 46;
  const x1 = 674;
  const totalW = x1 - x0;
  const y = 1206;
  const h = 14;
  const total = DURATION;
  ctx.save();
  fillRoundRect(ctx, 28, 1166, 664, 84, 22, 'rgba(5,12,14,0.72)');
  strokeRoundRect(ctx, 28, 1166, 664, 84, 22, hexAlpha(P.cream, 0.12), 1.5);

  let cursor = x0;
  for (let i = 0; i < FAST_ENDS.length; i++) {
    const prev = i === 0 ? 0 : FAST_ENDS[i - 1];
    const dur = FAST_ENDS[i] - prev;
    const w = (dur / total) * totalW;
    const seen = t >= prev;
    const active = t >= prev && t < FAST_ENDS[i];
    const color = active ? P.accent : seen ? P.hot : hexAlpha(P.cream, 0.2);
    fillRoundRect(ctx, cursor, y, Math.max(4, w - 5), h, 5, color);
    cursor += w;
  }
  const slowW = (SLOW_DUR / total) * totalW;
  const slowActive = inSlow;
  fillRoundRect(ctx, cursor, y, slowW - 2, h, 7, slowActive ? P.accent : hexAlpha(P.cream, 0.2));
  if (slowActive) {
    const fillW = Math.max(14, (slowW - 2) * localSlow);
    fillRoundRect(ctx, cursor, y, fillW, h, 7, hexAlpha('#FFFFFF', 0.38));
  }
  // 播放头
  const playX = x0 + (clamp(t / total) * totalW);
  line(ctx, playX, y - 12, playX, y + h + 12, P.cream, 3.5);
  fillCircle(ctx, playX, y - 12, 6, P.cream);

  // 节奏条下方文字
  text(ctx, '快切蓄势', x0, 1178, {
    size: 17,
    weight: 700,
    color: hexAlpha(P.cream, 0.55),
    baseline: 'middle',
  });
  text(ctx, '递增截短镜头', x0 + 92, 1178, {
    size: 17,
    weight: 600,
    color: hexAlpha(P.cream, 0.38),
    baseline: 'middle',
  });
  text(ctx, '骤慢释放 3.16s', x1, 1178, {
    size: 18,
    weight: 800,
    color: slowActive ? P.accent : hexAlpha(P.cream, 0.45),
    baseline: 'middle',
    align: 'right',
  });
  ctx.restore();

  // 短镜序号大字（起势段左上）
  if (!inSlow) {
    ctx.save();
    ctx.globalAlpha = 0.16;
    text(ctx, `0${idx + 1}`, 670, 1120, {
      size: 250,
      weight: 800,
      family: FONT_MONO,
      color: P.cream,
      align: 'right',
      baseline: 'alphabetic',
    });
    ctx.restore();
  }
}

function strokeEllipse(ctx, cx, cy, rx, ry, stroke, lineWidth = 1, rotation = 0) {
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(cx, cy, Math.max(0.1, rx), Math.max(0.1, ry), rotation, 0, Math.PI * 2);
  ctx.strokeStyle = stroke;
  ctx.lineWidth = lineWidth;
  ctx.stroke();
  ctx.restore();
}

export function draw(ctx, t, width, height, params) {
  const theme = makeTheme(params || {});
  const time = clamp(Number(t) || 0, 0, DURATION);
  const sx = width / 720;
  const sy = height / 1280;

  ctx.save();
  ctx.fillStyle = '#061012';
  ctx.fillRect(0, 0, width, height);
  ctx.scale(sx, sy);
  ctx.beginPath();
  ctx.rect(0, 0, 720, 1280);
  ctx.clip();

  if (time < SLOW_START) {
    let idx = 0;
    for (let i = 0; i < FAST_ENDS.length; i++) {
      if (time < FAST_ENDS[i]) {
        idx = i;
        break;
      }
    }
    const start = idx === 0 ? 0 : FAST_ENDS[idx - 1];
    drawFastShot(ctx, idx, time - start, FAST_ENDS[idx] - start, theme);
  } else {
    drawSlowMo(ctx, time - SLOW_START, theme);
  }

  drawChrome(ctx, time, theme);
  ctx.restore();
}
