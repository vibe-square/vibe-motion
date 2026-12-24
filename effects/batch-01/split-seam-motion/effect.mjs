import {
  clamp,
  ease,
  ramp,
  tween,
  bell,
  lerp,
  hasAny,
  shortName,
  pickText,
} from '../../shared/math.mjs';
import {
  FONT_SANS,
  FONT_MONO,
  fillRoundRect,
  fillCircle,
  strokeCircle,
  fillEllipse,
  line,
  polyline,
  polygon,
  linearGradient,
  text,
  pill,
  hexAlpha,
  spark,
  drawDiagonalHatch,
  drawVignette,
  withTransform,
} from '../../shared/draw.mjs';

/**
 * 中缝动作对位分屏
 * 0–2.4s 第一组：左右运动轴线贴齐中缝，同时上挥 / 下压，在顶点同步硬切。
 * 2.4–4.62s 第二组：右屏伸腿越过中缝触发左屏球弹起，左屏球员跃起。
 * 4.62–5.8s 收束：保留越缝轨迹并停顿。
 */
export const DURATION = 5.8;

const DEFAULT_PARAMS = {
  左屏素材: '网球正手上挥',
  右屏素材: '棒球挥棒上挥',
  同步依据: '肩线贴齐中缝，拍头同时扫向右上',
  跨缝动作: '右屏滑铲伸腿，把左屏足球挑过中缝',
  跨缝结果: '足球弹起，左屏球员跃起躲开',
};

const CUT_1 = 2.4;
const SWING_START = 0.62;
const SWING_END = 2.12;
const LEG_START = 2.98;
const CONTACT = 3.56;
const OUTCOME = 4.62;

function quad(p0, p1, p2, u) {
  const v = 1 - u;
  return {
    x: v * v * p0.x + 2 * v * u * p1.x + u * u * p2.x,
    y: v * v * p0.y + 2 * v * u * p1.y + u * u * p2.y,
  };
}

function cubic(p0, p1, p2, p3, u) {
  const v = 1 - u;
  return {
    x: v * v * v * p0.x + 3 * v * v * u * p1.x + 3 * v * u * u * p2.x + u * u * u * p3.x,
    y: v * v * v * p0.y + 3 * v * v * u * p1.y + 3 * v * u * u * p2.y + u * u * u * p3.y,
  };
}

function limb(ctx, points, width, color) {
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0], points[i][1]);
  ctx.stroke();
  ctx.restore();
}

function makeTheme(params) {
  const left = pickText(params, '左屏素材', DEFAULT_PARAMS.左屏素材);
  const right = pickText(params, '右屏素材', DEFAULT_PARAMS.右屏素材);
  const syncText = pickText(params, '同步依据', DEFAULT_PARAMS.同步依据);
  const crossText = pickText(params, '跨缝动作', DEFAULT_PARAMS.跨缝动作);
  const resultText = pickText(params, '跨缝结果', DEFAULT_PARAMS.跨缝结果);

  const badminton = hasAny(left, ['羽毛', '扣杀']);
  const pingpong = hasAny(right, ['乒乓', '拉弧圈']);
  const basketball = hasAny(`${crossText} ${resultText}`, ['篮球']);
  const downward = hasAny(syncText, ['下', '压', '扣']);

  const upPalette = {
    left: ['#FF5C45', '#FFB05A'],
    right: ['#0C6276', '#61C6A8'],
    seam: '#FFF4DF',
    ink: '#141923',
    accent: '#FFE27A',
  };
  const downPalette = {
    left: ['#2E4AD6', '#8A7BFF'],
    right: ['#D7463F', '#FF9B63'],
    seam: '#FFF1D6',
    ink: '#171622',
    accent: '#D4FF58',
  };
  const palette = downward ? downPalette : upPalette;

  return {
    left,
    right,
    syncText,
    crossText,
    resultText,
    badminton,
    pingpong,
    basketball,
    downward,
    palette,
  };
}

function drawPanelBackdrop(ctx, side, t, theme, scene) {
  const { palette, downward } = theme;
  const w = 360;
  const h = 1280;
  const x0 = side === 0 ? 0 : 360;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x0, 0, w, h);
  ctx.clip();

  if (scene === 0) {
    const [c0, c1] = side === 0 ? palette.left : palette.right;
    ctx.fillStyle = linearGradient(ctx, x0, 0, x0 + w, h, [
      [0, c0],
      [0.62, c1],
      [1, downward ? '#131927' : '#1A2630'],
    ]);
    ctx.fillRect(x0, 0, w, h);

    // 大块弧形色面，让两侧像不同的实拍场地，而不是同款底图。
    ctx.save();
    ctx.globalAlpha = 0.16;
    fillCircle(ctx, side === 0 ? 80 : 640, 320, 290, '#ffffff');
    fillCircle(ctx, side === 0 ? 320 : 400, 1050, 360, '#0A1020');
    ctx.restore();

    // 场地线：左为透视球场，右为扇形外野。
    ctx.save();
    ctx.strokeStyle = hexAlpha(palette.seam, 0.45);
    ctx.lineWidth = 4;
    if (side === 0) {
      ctx.beginPath();
      ctx.moveTo(18, 1140);
      ctx.lineTo(310, 780);
      ctx.moveTo(342, 1140);
      ctx.lineTo(336, 780);
      ctx.moveTo(46, 1040);
      ctx.lineTo(342, 1040);
      ctx.moveTo(110, 920);
      ctx.lineTo(334, 920);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(330, 860, 130, Math.PI * 0.52, Math.PI * 1.18);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.moveTo(360, 1140);
      ctx.lineTo(700, 760);
      ctx.moveTo(360, 830);
      ctx.lineTo(700, 1100);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(360, 1130, 230, Math.PI * 1.14, Math.PI * 1.86);
      ctx.stroke();
      fillRoundRect(ctx, 610, 860, 64, 64, 8, hexAlpha(palette.seam, 0.35));
    }
    ctx.restore();
    ctx.save();
    ctx.globalAlpha = 0.12;
    drawDiagonalHatch(ctx, x0, 0, 102, 1280, 22, palette.ink, 5, side === 0 ? -0.36 : 0.36);
    ctx.restore();
  } else {
    // 第二组：左带球 / 右滑铲，换成球场与跑道质感。
    if (!theme.basketball) {
      ctx.fillStyle = linearGradient(ctx, x0, 420, x0 + w, h, [
        [0, side === 0 ? '#0A5A4D' : '#D64735'],
        [0.55, side === 0 ? '#128363' : '#EE7A45'],
        [1, '#13251F'],
      ]);
    } else {
      ctx.fillStyle = linearGradient(ctx, x0, 420, x0 + w, h, [
        [0, side === 0 ? '#173C72' : '#D84C35'],
        [0.55, side === 0 ? '#2A68B8' : '#F49B52'],
        [1, '#111A26'],
      ]);
    }
    ctx.fillRect(x0, 0, w, h);

    ctx.save();
    ctx.globalAlpha = 0.18;
    fillCircle(ctx, side === 0 ? 70 : 650, 250, 260, '#ffffff');
    fillCircle(ctx, side === 0 ? 80 : 640, 1040, 260, '#07131A');
    ctx.restore();

    ctx.save();
    ctx.strokeStyle = hexAlpha('#FFF6E4', 0.4);
    ctx.lineWidth = 4;
    if (side === 0) {
      ctx.strokeRect(24, 560, 312, 610);
      ctx.beginPath();
      ctx.arc(360, 860, 150, Math.PI * 0.5, Math.PI * 1.5);
      ctx.stroke();
    } else {
      for (let i = 0; i < 4; i++) {
        const yy = 600 + i * 170;
        ctx.beginPath();
        ctx.moveTo(360, yy + 80);
        ctx.lineTo(720, yy);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  ctx.restore();
}

function drawSwingFigure(ctx, cfg) {
  const { side, theme, sw, t } = cfg;
  const ink = theme.palette.ink;
  const cream = theme.palette.seam;
  const down = theme.downward;
  const isLeft = side === 0;
  const bx = isLeft ? 274 : 446;
  const hip = { x: bx, y: 858 };
  const shoulder = { x: isLeft ? 320 : 400, y: 678 };
  const head = { x: isLeft ? 332 : 388, y: 608 };
  const bob = Math.sin(t * 2.2 + side) * 2.2 * (1 - sw);

  // 影子
  fillEllipse(ctx, bx, 1086, 118, 22, 'rgba(8,12,20,0.28)');

  const hx = isLeft ? -1 : 1;
  const feet = isLeft
    ? [
        [hip.x - 30, hip.y],
        [hip.x - 78, hip.y + 102],
        [hip.x - 112, hip.y + 210],
      ]
    : [
        [hip.x + 30, hip.y],
        [hip.x + 80, hip.y + 102],
        [hip.x + 118, hip.y + 210],
      ];
  const feet2 = isLeft
    ? [
        [hip.x + 24, hip.y],
        [hip.x + 62, hip.y + 108],
        [hip.x + 88, hip.y + 204],
      ]
    : [
        [hip.x - 24, hip.y],
        [hip.x - 68, hip.y + 108],
        [hip.x - 98, hip.y + 204],
      ];
  limb(ctx, feet.map(([x, y]) => [x, y + bob]), 44, ink);
  limb(ctx, feet2.map(([x, y]) => [x, y + bob]), 44, ink);
  // 鞋的浅色边，增强剪影层次。
  const shoe = isLeft ? feet[2] : feet[2];
  fillRoundRect(ctx, shoe[0] - 46, shoe[1] + bob - 8, 86, 26, 13, ink);
  fillRoundRect(ctx, shoe[0] - 26, shoe[1] + bob - 2, 50, 9, 5, hexAlpha(cream, 0.8));

  // 躯干
  limb(ctx, [[hip.x, hip.y + bob], [shoulder.x, shoulder.y + bob]], 92, ink);
  fillCircle(ctx, head.x, head.y + bob, 43, ink);
  fillCircle(ctx, head.x + (isLeft ? 17 : -17), head.y + bob - 8, 9, hexAlpha(cream, 0.7));

  // 非持械手：平衡用，随挥动略摆。
  const offShoulder = { x: isLeft ? shoulder.x - 44 : shoulder.x + 44, y: shoulder.y + 18 + bob };
  const offHand = {
    x: offShoulder.x + hx * (58 - sw * 22),
    y: offShoulder.y + 62 + sw * 62,
  };
  limb(ctx, [[offShoulder.x, offShoulder.y], [offHand.x, offHand.y]], 32, ink);

  // 挥动主手路径。
  const p0 = down
    ? { x: isLeft ? 188 : 612, y: 420 }
    : { x: isLeft ? 186 : 614, y: 806 };
  const p1 = down
    ? { x: isLeft ? 104 : 694, y: 636 }
    : { x: isLeft ? 122 : 682, y: 536 };
  const p2 = down
    ? { x: isLeft ? 342 : 398, y: 772 }
    : { x: isLeft ? 334 : 404, y: 414 };
  const hand = quad(p0, p1, p2, sw);
  const sh = { x: shoulder.x + (isLeft ? -8 : 8), y: shoulder.y + bob - 6 };
  const ctrl = {
    x: (sh.x + hand.x) / 2 + hx * 64,
    y: (sh.y + hand.y) / 2 + 28,
  };
  const elbow = quad(sh, ctrl, hand, 0.56);
  limb(ctx, [[sh.x, sh.y], [elbow.x, elbow.y], [hand.x, hand.y]], 34, ink);
  fillCircle(ctx, hand.x, hand.y, 22, ink);

  // 器械：跟手臂方向一致。
  const dir = Math.atan2(hand.y - elbow.y, hand.x - elbow.x);
  const ux = Math.cos(dir);
  const uy = Math.sin(dir);
  const nx = -uy;
  const ny = ux;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (isLeft) {
    // 网球拍 / 羽毛球拍
    const isBad = theme.badminton;
    const headDist = isBad ? 126 : 142;
    const hrx = isBad ? 36 : 43;
    const hry = isBad ? 54 : 59;
    const cx = hand.x + ux * headDist;
    const cy = hand.y + uy * headDist;
    ctx.strokeStyle = ink;
    ctx.lineWidth = 15;
    ctx.beginPath();
    ctx.moveTo(hand.x - ux * 12, hand.y - uy * 12);
    ctx.lineTo(hand.x + ux * (headDist - hry + 8), hand.y + uy * (headDist - hry + 8));
    ctx.stroke();
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(dir);
    ctx.strokeStyle = cream;
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.ellipse(0, 0, hrx, hry, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = hexAlpha(cream, 0.75);
    ctx.lineWidth = 2.5;
    for (let i = -2; i <= 2; i++) {
      const off = (i / 3) * hrx;
      const yy = Math.sqrt(Math.max(0, 1 - (off / hrx) * (off / hrx))) * hry;
      ctx.beginPath();
      ctx.moveTo(off, -yy);
      ctx.lineTo(off, yy);
      ctx.stroke();
    }
    for (let j = -2; j <= 2; j++) {
      const off = (j / 3) * hry;
      const xx = Math.sqrt(Math.max(0, 1 - (off / hry) * (off / hry))) * hrx;
      ctx.beginPath();
      ctx.moveTo(-xx, off);
      ctx.lineTo(xx, off);
      ctx.stroke();
    }
    ctx.restore();
    if (isBad) {
      // 拍头旁的小羽毛球，补足球拍种类差异。
      const sx = hand.x + ux * 42 - 80;
      const sy = hand.y + uy * 42 - 70;
      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate(-0.6);
      fillEllipse(ctx, 0, 0, 11, 11, cream);
      polygon(ctx, [[6, -7], [46, -19], [46, 19], [6, 7]], hexAlpha(cream, 0.88));
      ctx.restore();
    }
  } else if (theme.pingpong) {
    // 乒乓球拍：圆拍面 + 短柄
    ctx.strokeStyle = ink;
    ctx.lineWidth = 15;
    ctx.beginPath();
    ctx.moveTo(hand.x - ux * 8, hand.y - uy * 8);
    ctx.lineTo(hand.x + ux * 44, hand.y + uy * 44);
    ctx.stroke();
    const cx = hand.x + ux * 86;
    const cy = hand.y + uy * 86;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(dir);
    ctx.fillStyle = cream;
    ctx.beginPath();
    ctx.ellipse(0, 0, 62, 55, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = ink;
    ctx.beginPath();
    ctx.ellipse(0, 0, 52, 45, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  } else {
    // 棒球棒：由细到粗的球棒。
    ctx.save();
    ctx.translate(hand.x, hand.y);
    ctx.rotate(dir);
    ctx.fillStyle = cream;
    ctx.beginPath();
    ctx.moveTo(-22, -8);
    ctx.lineTo(150, -20);
    ctx.quadraticCurveTo(196, -21, 196, 0);
    ctx.quadraticCurveTo(196, 21, 150, 20);
    ctx.lineTo(-22, 8);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = hexAlpha(ink, 0.25);
    ctx.fillRect(40, -17, 10, 34);
    ctx.restore();
  }
  ctx.restore();
}

function drawTennisScene(ctx, t, theme) {
  const bounce = Math.sin(t * 3.1) * 1.5;
  const ready = 1 - ramp(t, SWING_START, 0.28, ease.outCubic);
  const sw = ramp(t, SWING_START, SWING_END - SWING_START, ease.inOutCubic);
  const trailP = ramp(t, SWING_START, SWING_END - 0.2 - SWING_START, ease.inOutCubic);
  const peak = ramp(t, SWING_END - 0.22, 0.22, ease.outCubic);

  // 中线两边的场景分别裁剪，保证 50/50 分屏干净。
  drawPanelBackdrop(ctx, 0, t, theme, 0);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, 360, 1280);
  ctx.clip();
  ctx.translate(0, bounce * ready);
  drawSwingFigure(ctx, { side: 0, theme, sw, t });
  ctx.restore();

  drawPanelBackdrop(ctx, 1, t, theme, 0);
  ctx.save();
  ctx.beginPath();
  ctx.rect(360, 0, 360, 1280);
  ctx.clip();
  ctx.translate(0, bounce * ready);
  drawSwingFigure(ctx, { side: 1, theme, sw, t });
  ctx.restore();

  // 两条大弧线共用中缝顶点，随挥动被“画”出来。
  const down = theme.downward;
  const seamPoint = { x: 360, y: down ? 826 : 304 };
  const ctrlLeft = { x: down ? 350 : 60, y: down ? 1060 : 130 };
  const ctrlRight = { x: down ? 370 : 660, y: down ? 1060 : 130 };
  const startLeft = { x: 18, y: down ? 336 : 978 };
  const startRight = { x: 702, y: down ? 336 : 978 };

  const drawArc = (start, ctrl, end, progress, side) => {
    if (progress <= 0) return;
    ctx.save();
    const steps = 34;
    const pts = [];
    for (let i = 0; i <= steps; i++) {
      const u = (i / steps) * progress;
      const p = quad(start, ctrl, end, u);
      pts.push([p.x, p.y]);
    }
    // 外发光与实线
    polyline(ctx, pts, hexAlpha(theme.palette.seam, 0.2), 18);
    polyline(ctx, pts, hexAlpha(theme.palette.seam, 0.95), 5);
    ctx.setLineDash([16, 14]);
    ctx.lineDashOffset = -t * 55 * side;
    polyline(ctx, pts, hexAlpha(theme.palette.ink, 0.35), 3);
    const last = pts[pts.length - 1];
    drawArrowHead(ctx, pts[Math.max(0, pts.length - 2)], last, hexAlpha(theme.palette.seam, 0.95), 20);
    ctx.restore();
  };
  drawArc(startLeft, ctrlLeft, seamPoint, trailP, 1);
  drawArc(startRight, ctrlRight, seamPoint, trailP, -1);

  if (trailP > 0.94) {
    const a = clamp((trailP - 0.94) / 0.06);
    const ringR = 18 + ease.outCubic(a) * 78;
    ctx.save();
    ctx.globalAlpha = (1 - a * 0.5) * 0.9;
    strokeCircle(ctx, seamPoint.x, seamPoint.y, ringR, theme.palette.seam, 5);
    strokeCircle(ctx, seamPoint.x, seamPoint.y, ringR * 0.62, hexAlpha(theme.palette.seam, 0.65), 2.5);
    spark(ctx, seamPoint.x, seamPoint.y, 26 + peak * 22, theme.palette.accent, 4, Math.PI / 4, 0.26);
    ctx.restore();
  }

  // 中缝与“起拍”提示。
  drawSeam(ctx, t, theme, peak);
  drawTopLabels(ctx, theme, 0, t);

  // 同步方向小标记。
  const cueAlpha = ramp(t, 0.18, 0.25) * (1 - ramp(t, CUT_1 - 0.1, 0.1));
  if (cueAlpha > 0) {
    ctx.save();
    ctx.globalAlpha = cueAlpha;
    pill(ctx, 'SYNC CUT', 360, 168, {
      size: 18,
      bg: hexAlpha('#0C1018', 0.78),
      fg: theme.palette.seam,
      align: 'center',
      padX: 15,
      padY: 8,
      alpha: 0.92,
    });
    ctx.restore();
  }
}

function drawArrowHead(ctx, prev, tip, color, size) {
  const angle = Math.atan2(tip.y - prev.y, tip.x - prev.x);
  ctx.save();
  ctx.translate(tip.x, tip.y);
  ctx.rotate(angle);
  polygon(ctx, [[6, 0], [-size, -size * 0.55], [-size * 0.72, 0], [-size, size * 0.55]], color);
  ctx.restore();
}

function drawBall(ctx, x, y, r, type, rotation = 0) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotation);
  if (type === 'basketball') {
    fillCircle(ctx, 0, 0, r, '#F2782D');
    fillCircle(ctx, -r * 0.28, -r * 0.32, r * 0.52, hexAlpha('#FFD09A', 0.55));
    ctx.strokeStyle = '#3A1B0E';
    ctx.lineWidth = Math.max(2.5, r * 0.09);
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
    fillCircle(ctx, 0, 0, r, '#FBF4E6');
    fillCircle(ctx, -r * 0.25, -r * 0.3, r * 0.62, 'rgba(255,255,255,0.65)');
    // 五边形球块
    const pts = [];
    for (let i = 0; i < 5; i++) {
      const a = -Math.PI / 2 + (i * Math.PI * 2) / 5;
      pts.push([Math.cos(a) * r * 0.38, Math.sin(a) * r * 0.38]);
    }
    polygon(ctx, pts, '#18202B');
    ctx.strokeStyle = '#18202B';
    ctx.lineWidth = Math.max(2.5, r * 0.08);
    for (let i = 0; i < 5; i++) {
      const a = -Math.PI / 2 + (i * Math.PI * 2) / 5 + Math.PI / 5;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * r * 0.28, Math.sin(a) * r * 0.28);
      ctx.lineTo(Math.cos(a) * r * 0.92, Math.sin(a) * r * 0.92);
      ctx.stroke();
    }
    strokeCircle(ctx, 0, 0, r, 'rgba(24,32,43,0.55)', 2.5);
  }
  ctx.restore();
}

function drawRunner(ctx, x, y, scale, ink, jumpOffset, pose, t) {
  ctx.save();
  ctx.translate(x, y + jumpOffset);
  ctx.scale(scale, scale);
  // 影子单独在外部绘制，这里只画人物
  const hip = { x: 0, y: 0 };
  const shoulder = { x: 26, y: -168 };
  const head = { x: 42, y: -242 };
  const stride = pose === 'jump' ? 0 : Math.sin(t * 9.2) * 34;
  const legA = [
    [hip.x - 8, hip.y],
    [hip.x - 42 - stride, hip.y + 88],
    [hip.x - 54 - stride * 0.7, hip.y + 178],
  ];
  const legB = [
    [hip.x + 10, hip.y],
    [hip.x + 56 + stride, hip.y + 78],
    [hip.x + 86 + stride * 0.5, hip.y + 168],
  ];
  if (pose === 'jump') {
    legA[1] = [-70, 44];
    legA[2] = [-42, 120];
    legB[1] = [58, 26];
    legB[2] = [82, 102];
  }
  limb(ctx, legA, 42, ink);
  limb(ctx, legB, 42, ink);
  fillRoundRect(ctx, legA[2][0] - 44, legA[2][1] - 10, 78, 26, 13, ink);
  fillRoundRect(ctx, legB[2][0] - 12, legB[2][1] - 10, 78, 26, 13, ink);
  limb(ctx, [[hip.x, hip.y], [shoulder.x, shoulder.y]], 88, ink);
  fillCircle(ctx, head.x, head.y, 42, ink);
  // 摆臂
  const armSwing = pose === 'jump' ? -0.4 : Math.sin(t * 9.2 + Math.PI) * 0.7;
  limb(
    ctx,
    [
      [shoulder.x - 18, shoulder.y + 16],
      [shoulder.x - 56 - armSwing * 30, shoulder.y + 88],
      [shoulder.x - 30 - armSwing * 54, shoulder.y + 154],
    ],
    30,
    ink,
  );
  ctx.restore();
}

function drawCrossScene(ctx, t, theme) {
  const ball = theme.basketball ? 'basketball' : 'football';
  const ink = '#101722';
  const cream = theme.palette.seam;
  const seamPulse = bell(t, CONTACT, 0.16);

  // 背景
  drawPanelBackdrop(ctx, 0, t, theme, 1);
  drawPanelBackdrop(ctx, 1, t, theme, 1);

  // 左屏：带球逼近中缝。
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, 360, 1280);
  ctx.clip();
  const runX = lerp(156, 252, ramp(t, CUT_1, 1.12, ease.outCubic));
  const jumpT = clamp((t - CONTACT - 0.02) / 0.98);
  const air = Math.sin(Math.PI * clamp(jumpT * 1.05)) * 134;
  const airborne = t > CONTACT + 0.02 && jumpT < 1;
  fillEllipse(ctx, runX + 8, 1088, lerp(96, 58, airborne ? air / 134 : 0), 18, 'rgba(5,10,16,0.3)');
  drawRunner(ctx, runX, 858, 1, ink, -air, airborne ? 'jump' : 'run', t + 0.5);
  // 跃起时手臂上抬，像在躲球。
  if (airborne) {
    limb(
      ctx,
      [
        [runX + 8, 706 - air],
        [runX - 28, 630 - air],
        [runX - 62, 584 - air],
      ],
      30,
      ink,
    );
  }

  // 球的位置：带球时弹跳，触球后飞出。
  let ballX;
  let ballY;
  let spin;
  let ballR = 34;
  if (t < CONTACT) {
    const drift = ramp(t, CUT_1, 1.1, ease.outCubic);
    ballX = lerp(192, 300, drift);
    ballY = 1000 - Math.abs(Math.sin((t - CUT_1) * 8.4)) * 74 * (1 - 0.55 * drift);
    spin = t * 5.2;
  } else {
    const u = ramp(t, CONTACT, OUTCOME + 0.05 - CONTACT, ease.outCubic);
    const p = cubic(
      { x: 300, y: 966 },
      { x: 250, y: 704 },
      { x: 74, y: 520 },
      { x: 112, y: 334 },
      u,
    );
    ballX = p.x;
    ballY = p.y;
    spin = t * 9;
  }
  if (t < CONTACT) {
    // 带球 / 运球的小手与球一起在左屏内
    const handY = ballY - 56;
    limb(ctx, [[runX + 28, 720], [runX + 96, 820], [ballX + 36, handY]], 28, ink);
    drawBall(ctx, ballX, ballY, ballR, ball, spin);
  }
  ctx.restore();

  // 右屏：滑铲 / 跨步，身体与支撑腿在中缝右侧。
  ctx.save();
  ctx.beginPath();
  ctx.rect(360, 0, 360, 1280);
  ctx.clip();
  const slide = ramp(t, CUT_1, 0.82, ease.outCubic);
  const bodyX = lerp(660, 522, slide);
  const bodyY = lerp(862, 966, slide);
  fillEllipse(ctx, lerp(620, 506, slide), 1088, 118, 20, 'rgba(5,10,16,0.3)');
  const torsoLean = -0.34;
  const hipR = { x: bodyX, y: bodyY };
  const shR = {
    x: bodyX - Math.cos(torsoLean) * 148,
    y: bodyY - Math.sin(torsoLean) * 148 - 6,
  };
  const headR = { x: shR.x - 58, y: shR.y - 26 };
  // 支撑腿（靠右）
  limb(
    ctx,
    [
      [hipR.x + 8, hipR.y],
      [hipR.x + 62, hipR.y + 58],
      [hipR.x + 112, hipR.y + 114],
    ],
    44,
    ink,
  );
  fillRoundRect(ctx, hipR.x + 70, hipR.y + 92, 78, 26, 13, ink);
  limb(ctx, [[hipR.x, hipR.y], [shR.x, shR.y]], 88, ink);
  fillCircle(ctx, headR.x, headR.y, 42, ink);
  fillCircle(ctx, headR.x - 14, headR.y - 8, 9, hexAlpha(cream, 0.65));
  // 后撑手臂
  limb(
    ctx,
    [
      [shR.x + 10, shR.y + 20],
      [shR.x + 64, shR.y + 90],
      [shR.x + 84, shR.y + 156],
    ],
    30,
    ink,
  );
  ctx.restore();

  // 越缝动作：从右屏髋部伸出的腿跨过中缝，画在分屏之上。
  const legP = ramp(t, LEG_START, CONTACT - LEG_START, ease.outCubic);
  const bodyX2 = lerp(660, 522, ramp(t, CUT_1, 0.82, ease.outCubic));
  const bodyY2 = lerp(862, 966, ramp(t, CUT_1, 0.82, ease.outCubic));
  if (legP > 0) {
    const hip = { x: bodyX2 - 2, y: bodyY2 + 6 };
    const knee = {
      x: lerp(hip.x - 32, 430, legP),
      y: lerp(hip.y + 34, 962, legP),
    };
    const foot = {
      x: lerp(hip.x - 36, 274, legP),
      y: lerp(hip.y + 84, 938, legP) - Math.sin(legP * Math.PI) * 24,
    };
    limb(ctx, [[hip.x, hip.y], [knee.x, knee.y], [foot.x, foot.y]], 50, ink);
    ctx.save();
    ctx.translate(foot.x, foot.y);
    ctx.rotate(-0.12 + (1 - legP) * 0.35);
    fillRoundRect(ctx, -58, -16, 92, 32, 16, ink);
    fillRoundRect(ctx, -40, -10, 58, 9, 5, hexAlpha(cream, 0.8));
    ctx.restore();
  }

  // 球在空中越过中缝（触球后不再受左右裁剪）。
  if (t >= CONTACT) {
    const u = ramp(t, CONTACT, OUTCOME + 0.05 - CONTACT, ease.outCubic);
    const p = cubic(
      { x: 300, y: 966 },
      { x: 250, y: 704 },
      { x: 74, y: 520 },
      { x: 112, y: 334 },
      u,
    );
    const fadeTrail = 1 - ramp(t, OUTCOME, 0.6, ease.outCubic) * 0.3;
    ctx.save();
    ctx.globalAlpha = 0.32 * fadeTrail;
    for (let i = 1; i <= 5; i++) {
      const uu = clamp(u - i * 0.06);
      const q = cubic(
        { x: 300, y: 966 },
        { x: 278, y: 700 },
        { x: 160, y: 490 },
        { x: 204, y: 330 },
        uu,
      );
      fillCircle(ctx, q.x, q.y, 20 - i * 2.6, cream);
    }
    ctx.restore();
    // 球的柔光
    ctx.save();
    ctx.globalAlpha = 0.2 * fadeTrail;
    fillCircle(ctx, p.x, p.y, 66, theme.palette.accent);
    ctx.restore();
    drawBall(ctx, p.x, p.y, ballR, ball, t * 9);
  }

  // 触球冲击
  if (seamPulse > 0.02) {
    const cx = 292;
    const cy = 952;
    ctx.save();
    ctx.globalAlpha = seamPulse;
    strokeCircle(ctx, cx, cy, 24 + (1 - seamPulse) * 78, cream, 4);
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + 0.2;
      const r1 = 42 + (1 - seamPulse) * 22;
      const r2 = r1 + 36 + (1 - seamPulse) * 46;
      line(ctx, cx + Math.cos(a) * r1, cy + Math.sin(a) * r1, cx + Math.cos(a) * r2, cy + Math.sin(a) * r2, cream, 4);
    }
    spark(ctx, cx, cy, 42, theme.palette.accent, 4, Math.PI / 4, 0.28);
    ctx.restore();
  }

  // 收束：从右脚经触球点到空中的球，画一条跨越中缝的连续线。
  if (t > OUTCOME - 0.08) {
    const p = ramp(t, OUTCOME - 0.08, 0.55, ease.outCubic);
    const curve = [
      { x: 292, y: 946 },
      { x: 246, y: 700 },
      { x: 76, y: 520 },
      { x: 112, y: 334 },
    ];
    ctx.save();
    const pts = [];
    const steps = 36;
    for (let i = 0; i <= steps; i++) {
      const u = (i / steps) * p;
      const q = cubic(curve[0], curve[1], curve[2], curve[3], u);
      pts.push([q.x, q.y]);
    }
    polyline(ctx, pts, hexAlpha(cream, 0.16), 20);
    polyline(ctx, pts, hexAlpha(cream, 0.9), 5);
    ctx.setLineDash([6, 12]);
    ctx.lineDashOffset = -t * 30;
    polyline(ctx, pts, hexAlpha(theme.palette.accent, 0.95), 3);
    const last = pts[pts.length - 1];
    fillCircle(ctx, last[0], last[1], 7, theme.palette.accent);
    ctx.restore();
  }

  drawSeam(ctx, t, theme, seamPulse);
  drawTopLabels(ctx, theme, 1, t);
}

function drawSeam(ctx, t, theme, pulse = 0) {
  const drawP = ramp(t, 0, 0.36, ease.outCubic);
  ctx.save();
  const h = 1280 * drawP;
  ctx.fillStyle = theme.palette.seam;
  ctx.fillRect(357.5, 0, 5, h);
  ctx.fillStyle = hexAlpha(theme.palette.ink, 0.25);
  ctx.fillRect(362, 0, 2, h);
  if (pulse > 0.01) {
    ctx.globalAlpha = pulse * 0.9;
    ctx.fillStyle = hexAlpha(theme.palette.accent, 0.85);
    ctx.fillRect(352, 0, 16, h);
  }
  ctx.restore();
}

function drawTopLabels(ctx, theme, beat, t) {
  const fade = ramp(t, beat === 0 ? 0.05 : CUT_1 + 0.02, 0.18, ease.outCubic);
  if (fade <= 0) return;
  const bg = hexAlpha('#0C111B', 0.78);
  ctx.save();
  ctx.globalAlpha = fade;
  const leftLabel =
    beat === 0
      ? `A · ${shortName(theme.left, 10)}`
      : `A · ${theme.basketball ? '运球逼近' : '带球逼近'}`;
  const rightLabel =
    beat === 0
      ? `B · ${shortName(theme.right, 10)}`
      : `B · ${theme.basketball ? '跨步越缝' : '滑铲越缝'}`;
  pill(ctx, leftLabel, 30, 64, {
    size: 20,
    family: FONT_SANS,
    bg,
    fg: theme.palette.seam,
    padX: 16,
    padY: 10,
  });
  pill(ctx, rightLabel, 690, 64, {
    size: 20,
    family: FONT_SANS,
    bg,
    fg: theme.palette.seam,
    padX: 16,
    padY: 10,
    align: 'right',
  });
  ctx.restore();
}

function drawFooter(ctx, t, theme) {
  const beat = t < CUT_1 ? 0 : t < OUTCOME ? 1 : 2;
  const label = ['01 对位', '02 跨缝', '03 合看'][beat];
  const caption = [theme.syncText, theme.crossText, theme.resultText][beat];
  const fade = ramp(t, 0.08, 0.22, ease.outCubic);
  ctx.save();
  ctx.globalAlpha = fade;
  fillRoundRect(ctx, 34, 1150, 652, 92, 24, hexAlpha('#080D16', 0.82));
  fillRoundRect(ctx, 34, 1150, 652, 92, 24, 'rgba(8,13,22,0)');
  pill(ctx, label, 56, 1196, {
    size: 18,
    family: FONT_MONO,
    bg: beat === 1 ? theme.palette.accent : hexAlpha(theme.palette.seam, 0.16),
    fg: beat === 1 ? theme.palette.ink : theme.palette.seam,
    padX: 13,
    padY: 8,
  });
  text(ctx, caption, 166, 1197, {
    size: 22,
    weight: 600,
    family: FONT_SANS,
    color: theme.palette.seam,
    baseline: 'middle',
    maxWidth: 500,
    minSize: 15,
  });
  ctx.restore();
}

export function draw(ctx, t, width, height, params) {
  const theme = makeTheme(params || {});
  const D = DURATION;
  const time = clamp(Number(t) || 0, 0, D);
  const sx = width / 720;
  const sy = height / 1280;
  ctx.save();
  ctx.fillStyle = '#080C14';
  ctx.fillRect(0, 0, width, height);
  ctx.scale(sx, sy);
  ctx.beginPath();
  ctx.rect(0, 0, 720, 1280);
  ctx.clip();

  // 极轻的整帧呼吸，避免完全静止的质感，同时不影响分屏边界对齐。
  if (time < CUT_1) {
    drawTennisScene(ctx, time, theme);
  } else if (time < OUTCOME + 0.02) {
    drawCrossScene(ctx, time, theme);
  } else {
    withTransform(
      ctx,
      { x: 360, y: 640, scale: 1 + ramp(time, OUTCOME + 0.02, D - OUTCOME - 0.02, ease.outCubic) * 0.018 },
      () => {
        ctx.translate(-360, -640);
        drawCrossScene(ctx, time, theme);
      },
    );
  }

  drawVignette(ctx, 720, 1280, 0.34, '#02050B');
  drawFooter(ctx, time, theme);
  ctx.restore();
}
