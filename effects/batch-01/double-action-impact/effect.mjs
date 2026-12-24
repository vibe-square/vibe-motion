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
  strokeEllipse,
  line,
  linearGradient,
  radialGradient,
  measure,
  text,
  hexAlpha,
  pill,
  spark,
  drawDotGrid,
  drawVignette,
  roundRectPath,
} from '../../shared/draw.mjs';

/**
 * 跨镜头动作重叠（同素材对照）
 * 0–2.2s 版本 A：中景在接触当帧切到特写，特写从接触后 0.24s 才开始，落点被藏掉。
 * 2.2–6.0s 版本 B：中景完整演过接触并多留约 4 帧，特写回退 0.24s 重演接触与后续反应。
 */
export const DURATION = 6.0;

const DEFAULT_PARAMS = {
  景别一素材: '中景：手持印章向下压向纸箱',
  景别二素材: '特写：印面压上纸箱，回形针弹起',
  接触落点: '印章压到纸箱的一瞬',
  震动小物: '回形针',
};

const IMPACT_Y = 900;
const SHOT_MEDIUM_SCALE = 1;
const CLOSE_SCALE = 1.72;

const A_CUT = 1.15;
const A_END = 2.2;
const B_START = 2.2;
const B_CONTACT = 3.35;
const B_CUT = 3.47;
const B_REPLAY = 3.71; // 特写重演接触：比切点晚 0.24 秒
const B_REPLAY_OFFSET = B_REPLAY - B_CUT; // 切点时特写处于接触前 0.24 秒

function makeTheme(params) {
  const shot1 = pickText(params, '景别一素材', DEFAULT_PARAMS.景别一素材);
  const shot2 = pickText(params, '景别二素材', DEFAULT_PARAMS.景别二素材);
  const contact = pickText(params, '接触落点', DEFAULT_PARAMS.接触落点);
  const item = pickText(params, '震动小物', DEFAULT_PARAMS.震动小物);

  const cup = hasAny(`${shot1} ${shot2} ${contact}`, ['杯', '咖啡', '木桌', '落桌']);
  const beans = hasAny(item, ['豆', '咖啡豆']);
  const surface = cup || !hasAny(`${shot1} ${shot2} ${contact}`, ['纸箱', '印章', '印面']);

  const shotLabel = (value, fallback) => {
    const head = String(value).split(/[：:]/)[0].trim();
    if (head && head.length <= 5 && !/[，,]/.test(head)) return head;
    return shortName(fallback, 5);
  };

  return {
    shot1,
    shot2,
    contact,
    item,
    label1: shotLabel(shot1, '中景'),
    label2: shotLabel(shot2, '特写'),
    cup,
    beans,
    box: !cup && !surface,
    particleType: beans ? 'bean' : hasAny(item, ['回形针', '夹子']) ? 'paperclip' : 'scrap',
    palette: cup
      ? {
          wallA: '#1D2535',
          wallB: '#0C1119',
          tableA: '#6B4630',
          tableB: '#2E1D14',
          sleeve: '#2B66E8',
          accent: '#FFB347',
          object: '#F1E4CC',
          objectDark: '#C8B08E',
          wood: '#C58A55',
          rubber: '#2B66E8',
          label: '对照 B · 剪后',
        }
      : {
          wallA: '#132E29',
          wallB: '#08120F',
          tableA: '#3B2B20',
          tableB: '#17100C',
          sleeve: '#FF6A46',
          accent: '#D7FF5A',
          object: '#E8C59A',
          objectDark: '#B78351',
          wood: '#C58750',
          rubber: '#FF6A46',
          label: '对照 B · 剪后',
        },
  };
}

/* ----------------------------- 场景绘制 ----------------------------- */

function drawTable(ctx, theme, t) {
  // 墙面
  ctx.fillStyle = linearGradient(ctx, 0, 0, 0, 1280, [
    [0, theme.palette.wallA],
    [0.55, theme.palette.wallB],
    [1, '#060B0A'],
  ]);
  ctx.fillRect(0, 0, 720, 1280);
  ctx.fillStyle = radialGradient(ctx, 360, 330, 40, 520, [
    [0, hexAlpha(theme.palette.accent, 0.16)],
    [0.55, hexAlpha(theme.palette.accent, 0.05)],
    [1, 'rgba(0,0,0,0)'],
  ]);
  ctx.fillRect(0, 0, 720, 920);
  drawDotGrid(ctx, 720, 900, 42, hexAlpha(theme.palette.accent, 0.055), 1.5, 18, 14);

  // 背景拱形光框，让中景有摄影棚空间感
  ctx.save();
  ctx.strokeStyle = hexAlpha(theme.palette.accent, 0.14);
  ctx.lineWidth = 3;
  roundRectPath(ctx, 118, 86, 484, 760, 242);
  ctx.stroke();
  ctx.strokeStyle = hexAlpha('#FFFFFF', 0.07);
  ctx.lineWidth = 2;
  roundRectPath(ctx, 152, 122, 416, 724, 208);
  ctx.stroke();
  ctx.restore();

  // 桌面
  ctx.fillStyle = linearGradient(ctx, 0, 870, 0, 1280, [
    [0, theme.palette.tableA],
    [0.45, theme.palette.tableB],
    [1, '#0B0806'],
  ]);
  ctx.beginPath();
  ctx.moveTo(0, 870);
  ctx.lineTo(720, 870);
  ctx.lineTo(720, 1280);
  ctx.lineTo(0, 1280);
  ctx.closePath();
  ctx.fill();
  // 桌面高光与木纹
  ctx.fillStyle = hexAlpha('#FFFFFF', 0.12);
  ctx.fillRect(0, 870, 720, 3);
  ctx.save();
  ctx.globalAlpha = 0.14;
  for (let i = 0; i < 9; i++) {
    const yy = 902 + i * 44;
    ctx.strokeStyle = i % 2 ? '#FFD3A4' : '#000000';
    ctx.lineWidth = i % 2 ? 2 : 3;
    ctx.beginPath();
    ctx.moveTo(0, yy);
    ctx.bezierCurveTo(220, yy - 10 + Math.sin(i) * 8, 480, yy + 12, 720, yy - 4);
    ctx.stroke();
  }
  ctx.restore();
}

function drawBox(ctx, theme, dent) {
  // 桌面上的纸箱：顶面、正面、胶带与易碎标。
  const topL = 150;
  const topR = 570;
  const yTop = 900 + dent * 0.5;
  const yFront = 932 + dent;
  const yBottom = 1132;

  fillEllipse(ctx, 360, yBottom + 8, 268, 34, 'rgba(0,0,0,0.45)');

  // 顶面
  ctx.beginPath();
  ctx.moveTo(topL + 20, yTop);
  ctx.lineTo(topR - 20, yTop);
  ctx.lineTo(topR + 18, yFront);
  ctx.lineTo(topL - 18, yFront);
  ctx.closePath();
  ctx.fillStyle = linearGradient(ctx, 0, yTop, 0, yFront, [
    [0, '#E0B27B'],
    [1, '#C18D5C'],
  ]);
  ctx.fill();
  ctx.strokeStyle = hexAlpha('#FFE2BE', 0.35);
  ctx.lineWidth = 2;
  ctx.stroke();

  // 正面
  ctx.fillStyle = linearGradient(ctx, 130, yFront, 590, yBottom, [
    [0, '#BC8553'],
    [0.5, '#A97345'],
    [1, '#7C5230'],
  ]);
  ctx.beginPath();
  ctx.moveTo(topL - 18, yFront);
  ctx.lineTo(topR + 18, yFront);
  ctx.lineTo(topR + 18, yBottom);
  ctx.lineTo(topL - 18, yBottom);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = hexAlpha('#321D10', 0.4);
  ctx.lineWidth = 3;
  ctx.stroke();

  // 折痕与胶带
  line(ctx, topL - 18, yFront + 1, topR + 18, yFront + 1, hexAlpha('#FFE2BE', 0.32), 3);
  fillRoundRect(ctx, 338, yTop, 44, yBottom - yTop - 2, 2, hexAlpha('#F4E2BE', 0.28));
  fillRoundRect(ctx, 344, yTop, 8, yBottom - yTop - 2, 4, hexAlpha('#FFF6E4', 0.28));
  // 压在顶面边缘的封箱带褶皱
  line(ctx, 322, yFront - 10, 360, yFront - 2, hexAlpha('#7A4E2A', 0.4), 3);

  // 易碎贴纸
  ctx.save();
  ctx.translate(472, yFront + 104);
  ctx.rotate(-0.06);
  fillRoundRect(ctx, -58, -34, 116, 68, 10, hexAlpha('#F8EDDA', 0.86));
  text(ctx, '易碎', 0, -4, { size: 26, weight: 800, color: '#8A3B27', align: 'center', baseline: 'middle' });
  text(ctx, 'HANDLE WITH CARE', 0, 20, {
    size: 8,
    weight: 700,
    family: FONT_MONO,
    color: '#8A3B27',
    align: 'center',
    baseline: 'middle',
  });
  ctx.restore();
  // 左侧小箭头标
  ctx.save();
  ctx.globalAlpha = 0.55;
  ctx.strokeStyle = '#3A2314';
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  for (let i = 0; i < 2; i++) {
    const x = 212 + i * 24;
    ctx.beginPath();
    ctx.moveTo(x, yFront + 72);
    ctx.lineTo(x, yFront + 122);
    ctx.moveTo(x - 10, yFront + 110);
    ctx.lineTo(x, yFront + 122);
    ctx.lineTo(x + 10, yFront + 110);
    ctx.stroke();
  }
  ctx.restore();
}

function drawTableProps(ctx, theme) {
  // 杯子版：桌面木板与小杯垫
  ctx.save();
  ctx.globalAlpha = 0.28;
  for (let i = 0; i < 4; i++) {
    line(ctx, 0, 962 + i * 58, 720, 954 + i * 58, i % 2 ? '#FFD3A4' : '#0A0604', i % 2 ? 2 : 3);
  }
  ctx.restore();
  fillEllipse(ctx, 360, 912, 150, 30, 'rgba(0,0,0,0.32)');
  strokeEllipse(ctx, 360, 908, 142, 25, hexAlpha('#F3D6AE', 0.28), 3);
  // 桌角的小勺
  ctx.save();
  ctx.translate(602, 984);
  ctx.rotate(-0.25);
  fillRoundRect(ctx, -78, -6, 156, 12, 6, hexAlpha('#E9D7B9', 0.58));
  fillEllipse(ctx, 86, 0, 26, 17, hexAlpha('#E9D7B9', 0.68));
  ctx.restore();
}

function drawPaperclip(ctx, x, y, rot, color, scale = 1) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.scale(scale, scale);
  strokeRoundRect(ctx, -23, -11, 46, 22, 11, color, 5);
  strokeRoundRect(ctx, -11, -6, 28, 12, 6, color, 4);
  line(ctx, -2, -8, 17, -8, hexAlpha('#FFFFFF', 0.6), 2);
  ctx.restore();
}

function drawBean(ctx, x, y, rot, scale = 1) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.scale(scale, scale);
  fillEllipse(ctx, 0, 0, 17, 11, '#713F24');
  fillEllipse(ctx, -4, -3, 9, 4, hexAlpha('#C98753', 0.55));
  ctx.strokeStyle = '#2F180C';
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.moveTo(-10, 2);
  ctx.quadraticCurveTo(0, -5, 11, 1);
  ctx.stroke();
  ctx.restore();
}

function drawScrap(ctx, x, y, rot, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  fillRoundRect(ctx, -13, -7, 26, 14, 3, color);
  ctx.restore();
}

function makeParticles(theme) {
  if (theme.particleType === 'bean') {
    return [
      { x: 176, y: 916, vy: -560, vx: -190, rot: 0.4, spin: -7 },
      { x: 238, y: 922, vy: -640, vx: -110, rot: 1.2, spin: 8 },
      { x: 296, y: 916, vy: -470, vx: -40, rot: 0.1, spin: -5 },
      { x: 424, y: 918, vy: -520, vx: 60, rot: 0.9, spin: 6 },
      { x: 484, y: 922, vy: -660, vx: 130, rot: 2.0, spin: -9 },
      { x: 548, y: 916, vy: -500, vx: 200, rot: 0.5, spin: 7 },
      { x: 366, y: 930, vy: -600, vx: 4, rot: 1.5, spin: -6 },
    ];
  }
  if (theme.particleType === 'scrap') {
    return [0, 1, 2, 4, 5].map((i, k) => ({
      x: 184 + i * 86,
      y: 900,
      vy: -460 - (k % 3) * 90,
      vx: (k - 2) * 92,
      rot: k * 0.4,
      spin: (k % 2 ? 1 : -1) * (5 + k),
    }));
  }
  return [
    { x: 206, y: 901, vy: -560, vx: -190, rot: 0.25, spin: -6 },
    { x: 282, y: 900, vy: -690, vx: -80, rot: -0.45, spin: 8 },
    { x: 436, y: 900, vy: -640, vx: 40, rot: 0.7, spin: -8 },
    { x: 512, y: 901, vy: -540, vx: 150, rot: -0.2, spin: 6 },
    { x: 562, y: 902, vy: -430, vx: 230, rot: 0.5, spin: -5 },
  ];
}

function particleAt(p, ct, surfaceY) {
  if (ct <= 0) return { x: p.x, y: surfaceY, rot: p.rot, landed: true };
  const g = 1320;
  const tLand = (-2 * p.vy) / g;
  if (ct >= tLand) {
    const settleT = ct - tLand;
    const bounce = Math.max(0, Math.exp(-settleT * 18) * Math.sin(settleT * 34)) * 14;
    return {
      x: p.x + p.vx * tLand,
      y: surfaceY - bounce,
      rot: p.rot + p.spin * tLand + (bounce > 0.3 ? settleT * p.spin * 0.25 : 0),
      landed: true,
    };
  }
  const y = surfaceY + p.vy * ct + 0.5 * g * ct * ct;
  return { x: p.x + p.vx * ct, y, rot: p.rot + p.spin * ct, landed: false };
}

function drawParticles(ctx, theme, ct, surfaceY) {
  const list = makeParticles(theme);
  for (const p of list) {
    const pos = particleAt(p, ct, surfaceY);
    if (theme.particleType === 'bean') drawBean(ctx, pos.x, pos.y, pos.rot, 1.08);
    else if (theme.particleType === 'scrap') drawScrap(ctx, pos.x, pos.y, pos.rot, '#F4E7CE');
    else drawPaperclip(ctx, pos.x, pos.y, pos.rot, '#F2E5CC', 0.95);
  }
}

function drawHeldObject(ctx, theme, baseY, dent) {
  const P = theme.palette;
  const skin = '#EBCBA9';
  const skinShade = '#C49A74';
  const skinDark = '#9D7455';

  if (theme.cup) {
    // 拿杯子的手：袖口从上方伸入，杯身在后，手指扣在杯前。
    // 袖子
    fillRoundRect(ctx, 246, baseY - 720, 142, 390, 42, P.sleeve);
    fillRoundRect(ctx, 246, baseY - 720, 30, 390, 16, hexAlpha('#FFFFFF', 0.16));
    fillRoundRect(ctx, 246, baseY - 360, 142, 42, 16, hexAlpha('#000000', 0.22));
    // 手掌在后
    fillRoundRect(ctx, 254, baseY - 384, 142, 172, 52, skin);
    // 杯身
    ctx.beginPath();
    ctx.moveTo(280, baseY - 204);
    ctx.lineTo(440, baseY - 204);
    ctx.lineTo(426, baseY - 8);
    ctx.quadraticCurveTo(424, baseY, 414, baseY);
    ctx.lineTo(306, baseY);
    ctx.quadraticCurveTo(296, baseY, 294, baseY - 8);
    ctx.closePath();
    ctx.fillStyle = linearGradient(ctx, 280, baseY - 204, 440, baseY, [
      [0, '#FBF0DD'],
      [0.55, P.object],
      [1, P.objectDark],
    ]);
    ctx.fill();
    ctx.strokeStyle = hexAlpha('#3D2A1C', 0.35);
    ctx.lineWidth = 3;
    ctx.stroke();
    // 杯套
    ctx.fillStyle = P.sleeve;
    ctx.beginPath();
    ctx.moveTo(290, baseY - 150);
    ctx.lineTo(430, baseY - 150);
    ctx.lineTo(424, baseY - 72);
    ctx.lineTo(296, baseY - 72);
    ctx.closePath();
    ctx.fill();
    // 杯口与咖啡
    fillEllipse(ctx, 360, baseY - 204, 80, 19, '#EAD4B4');
    fillEllipse(ctx, 360, baseY - 202, 68, 14, '#4A2D1B');
    fillEllipse(ctx, 344, baseY - 206, 24, 5, hexAlpha('#A6774F', 0.65));
    // 杯把
    ctx.save();
    ctx.strokeStyle = '#EFE0C8';
    ctx.lineWidth = 16;
    ctx.beginPath();
    ctx.arc(444, baseY - 124, 38, -Math.PI * 0.5, Math.PI * 0.46);
    ctx.stroke();
    ctx.restore();
    // 杯身装饰线
    fillRoundRect(ctx, 306, baseY - 186, 108, 6, 3, hexAlpha(P.sleeve, 0.55));
    // 手指握在杯前
    for (let i = 0; i < 4; i++) {
      const yy = baseY - 256 + i * 42;
      fillRoundRect(ctx, 300, yy, 152, 33, 16.5, skin);
      strokeRoundRect(ctx, 300, yy, 152, 33, 16.5, hexAlpha(skinDark, 0.42), 2.5);
      fillRoundRect(ctx, 330, yy + 4, 90, 7, 3.5, hexAlpha('#FFFFFF', 0.22));
    }
    // 拇指
    ctx.save();
    ctx.translate(286, baseY - 254);
    ctx.rotate(0.2);
    fillRoundRect(ctx, -22, -10, 44, 136, 22, skin);
    strokeRoundRect(ctx, -22, -10, 44, 136, 22, hexAlpha(skinDark, 0.4), 2.5);
    ctx.restore();
    return;
  }

  // 印章版
  // 袖子
  fillRoundRect(ctx, 286, baseY - 740, 148, 400, 44, P.sleeve);
  fillRoundRect(ctx, 286, baseY - 740, 30, 400, 16, hexAlpha('#FFFFFF', 0.17));
  fillRoundRect(ctx, 286, baseY - 374, 148, 42, 16, hexAlpha('#000000', 0.24));
  // 手掌
  fillRoundRect(ctx, 290, baseY - 392, 140, 162, 54, skin);
  // 印章木柄
  fillRoundRect(ctx, 336, baseY - 208, 48, 130, 16, P.wood);
  fillRoundRect(ctx, 344, baseY - 204, 14, 116, 7, hexAlpha('#FFF3DF', 0.35));
  // 手柄顶球
  fillRoundRect(ctx, 296, baseY - 264, 128, 76, 38, P.wood);
  fillRoundRect(ctx, 308, baseY - 256, 46, 20, 10, hexAlpha('#FFFFFF', 0.36));
  // 手指扣住手柄
  for (let i = 0; i < 3; i++) {
    const yy = baseY - 264 + i * 31;
    fillRoundRect(ctx, 288, yy, 142, 27, 13.5, skin);
    strokeRoundRect(ctx, 288, yy, 142, 27, 13.5, hexAlpha(skinDark, 0.42), 2.5);
    fillRoundRect(ctx, 314, yy + 4, 86, 6, 3, hexAlpha('#FFFFFF', 0.2));
  }
  // 木托
  fillRoundRect(ctx, 270, baseY - 92, 180, 54, 10, P.wood);
  fillRoundRect(ctx, 270, baseY - 92, 180, 14, 7, hexAlpha('#FFE9CA', 0.34));
  fillRoundRect(ctx, 286, baseY - 54, 148, 8, 4, hexAlpha('#3A2112', 0.22));
  // 橡胶印面
  fillRoundRect(ctx, 258, baseY - 44, 204, 44, 8, P.rubber);
  fillRoundRect(ctx, 258, baseY - 44, 204, 9, 4, hexAlpha('#FFFFFF', 0.22));
  ctx.save();
  ctx.fillStyle = hexAlpha('#000000', 0.24);
  for (let x = 274; x < 454; x += 18) {
    fillRoundRect(ctx, x, baseY - 16, 8, 12, 3, hexAlpha('#000000', 0.22));
  }
  ctx.restore();
}

function drawImpact(ctx, theme, ct, surfaceY) {
  if (ct < 0 || ct > 0.42) return;
  const a = 1 - clamp(ct / 0.42);
  const burst = ease.outCubic(clamp(ct / 0.18));
  ctx.save();
  ctx.globalAlpha = a;
  if (theme.cup) {
    // 桌面涟漪
    strokeEllipse(ctx, 360, surfaceY + 6, 110 + burst * 160, 24 + burst * 34, hexAlpha('#FFE8C2', 0.7), 4);
    strokeEllipse(ctx, 360, surfaceY + 6, 60 + burst * 90, 14 + burst * 20, hexAlpha('#FFE8C2', 0.45), 3);
  } else {
    // 纸箱面上的冲击环与短线
    strokeEllipse(ctx, 360, surfaceY - 4, 96 + burst * 150, 24 + burst * 38, hexAlpha('#FFF0D8', 0.7), 5);
    for (let i = 0; i < 12; i++) {
      const ang = (i / 12) * Math.PI * 2 + 0.16;
      const r1 = 96 + burst * 128;
      const r2 = r1 + 24 + (1 - a) * 28;
      line(
        ctx,
        360 + Math.cos(ang) * r1,
        surfaceY + Math.sin(ang) * r1 * 0.25,
        360 + Math.cos(ang) * r2,
        surfaceY + Math.sin(ang) * r2 * 0.25,
        '#FFF0D8',
        4,
      );
    }
  }
  spark(ctx, 360, surfaceY - 12, 38 * (0.6 + burst * 0.7), theme.palette.accent, 4, 0.4, 0.26);
  ctx.restore();
}

/**
 * 渲染单个镜头。ct 为相对接触点的物理时间：负数是接触前，正数是接触后。
 */
function renderShot(ctx, theme, opts) {
  const { shot, ct, t, closeup = false, shake = { x: 0, y: 0 }, dust = 0 } = opts;
  const P = theme.palette;
  const surfaceY = IMPACT_Y;
  let lift;
  let dent = 0;

  if (!closeup) {
    if (ct < 0) {
      const p = clamp((ct + 0.8) / 0.8);
      lift = 330 * (1 - ease.inQuad(p));
    } else {
      lift = 0;
      if (theme.box) dent = 15 * ramp(ct, 0, 0.045, ease.outCubic) * (1 - ramp(ct, 0.16, 0.12, ease.inOutCubic));
    }
  } else {
    if (ct < 0) {
      const p = clamp((ct + 0.24) / 0.24);
      lift = 255 * (1 - ease.inQuad(p));
    } else if (ct < 0.2) {
      lift = 0;
    } else if (ct < 0.55) {
      lift = 245 * ease.outCubic((ct - 0.2) / 0.35);
    } else {
      lift = 245 + 560 * ease.inCubic(clamp((ct - 0.55) / 0.85));
    }
    if (theme.box) dent = 16 * ramp(ct, 0, 0.04, ease.outCubic) * (1 - ramp(ct, 0.16, 0.12, ease.inOutCubic));
  }

  const baseY = surfaceY - lift + dent;

  // 摄像机：中景 1x；特写 1.72x，焦点落在接触区。
  const scale = closeup ? CLOSE_SCALE : SHOT_MEDIUM_SCALE;
  ctx.save();
  if (closeup) {
    ctx.translate(360 - 360 * scale + shake.x, 780 - surfaceY * scale + shake.y);
    ctx.scale(scale, scale);
  } else {
    ctx.translate(shake.x, shake.y);
    // 中景轻微推近，保持画面有生命。
    ctx.translate(360, 900);
    ctx.scale(1 + 0.02 * ramp(t, 0, DURATION, ease.linear), 1 + 0.02 * ramp(t, 0, DURATION, ease.linear));
    ctx.translate(-360, -900);
  }

  drawTable(ctx, theme, t);

  if (theme.box) {
    drawBox(ctx, theme, dent);
  } else {
    drawTableProps(ctx, theme);
    // 杯子落在桌面上之前，先画桌面阴影
    fillEllipse(ctx, 360, 906, 92 + lift * 0.04, 20 + lift * 0.02, 'rgba(0,0,0,0.28)');
  }

  // 接触点的涟漪 / 冲击环在道具后、物体前画一部分
  drawImpact(ctx, theme, ct, surfaceY + dent);

  // 震动小物：接触瞬间弹起，随后落回。
  if (theme.box || theme.cup) {
    drawParticles(ctx, theme, ct, surfaceY + (theme.box ? dent : 6));
  }

  drawHeldObject(ctx, theme, baseY, dent);

  // 接触闪光（只在接触后极短时间）
  if (ct >= 0 && ct < 0.16) {
    const a = 1 - ct / 0.16;
    ctx.save();
    ctx.globalAlpha = a * 0.28;
    fillCircle(ctx, 360, surfaceY, 180, P.accent);
    ctx.restore();
  }

  ctx.restore();
  return { dust };
}

/* ----------------------------- 界面与时间线 ----------------------------- */

function drawHeader(ctx, version, shotLabel, localT, t) {
  const isB = version === 'B';
  const accent = isB ? '#D7FF5A' : '#FF8A5B';
  const ink = '#0E1414';
  const cream = '#F6EEDC';
  ctx.save();
  ctx.globalAlpha = ramp(t, 0, 0.16, ease.outCubic);

  // 左上角版本标签
  pill(ctx, isB ? '对照 B · 剪后' : '对照 A · 剪前', 34, 62, {
    size: 22,
    family: FONT_SANS,
    weight: 800,
    bg: accent,
    fg: ink,
    padX: 18,
    padY: 11,
  });
  text(ctx, isB ? '回退重演落点' : '接触当帧切走', 250, 62, {
    size: 21,
    weight: 600,
    color: hexAlpha(cream, 0.82),
    baseline: 'middle',
    maxWidth: 240,
    minSize: 15,
  });

  // 右上角景别
  pill(ctx, shotLabel, 686, 62, {
    size: 21,
    family: FONT_SANS,
    weight: 700,
    bg: 'rgba(8,14,13,0.72)',
    fg: cream,
    padX: 16,
    padY: 10,
    align: 'right',
    stroke: hexAlpha(cream, 0.2),
  });
  ctx.restore();
}

function drawFooter(ctx, theme, t, version) {
  const cream = '#F6EEDC';
  const accent = '#D7FF5A';
  const isB = version === 'B';
  ctx.save();
  ctx.globalAlpha = ramp(t, 0.04, 0.2, ease.outCubic);
  fillRoundRect(ctx, 34, 1152, 652, 100, 24, 'rgba(6,11,10,0.84)');
  strokeRoundRect(ctx, 34, 1152, 652, 100, 24, 'rgba(246,238,220,0.12)', 1.5);

  // 接触点说明
  text(ctx, '接触点', 56, 1180, {
    size: 17,
    weight: 700,
    family: FONT_MONO,
    color: hexAlpha(cream, 0.46),
    baseline: 'middle',
  });
  text(ctx, theme.contact, 126, 1180, {
    size: 20,
    weight: 600,
    color: hexAlpha(cream, 0.9),
    baseline: 'middle',
    maxWidth: 530,
    minSize: 14,
  });

  // 迷你时间线：两条素材带。A 不重叠，B 在接触点重叠并重演。
  const x0 = 58;
  const x1 = 662;
  const w = x1 - x0;
  const y = 1216;
  const h = 12;
  if (!isB) {
    const cut = x0 + w * 0.54;
    fillRoundRect(ctx, x0, y, cut - x0 - 3, h, 6, hexAlpha(cream, 0.78));
    fillRoundRect(ctx, cut + 3, y, x1 - cut - 3, h, 6, '#FF8A5B');
    line(ctx, cut, y - 8, cut, y + h + 8, '#FF8A5B', 4);
    fillCircle(ctx, cut, y + h / 2, 7, '#0E1414');
    text(ctx, '切点 = 接触', cut + 14, y + h / 2, {
      size: 16,
      weight: 700,
      color: '#FFB699',
      baseline: 'middle',
    });
  } else {
    const c1 = x0 + w * 0.3; // 中景接触
    const c2 = x0 + w * 0.49; // 特写重演接触
    const split = x0 + w * 0.44; // 切点
    // 中景带
    fillRoundRect(ctx, x0, y - 3, c1 - x0 + 42, h + 6, 6, hexAlpha(cream, 0.86));
    // 特写带从切点开始，覆盖重演接触
    fillRoundRect(ctx, split, y - 3, x1 - split, h + 6, 6, '#FF8A5B');
    // 重叠区间
    fillRoundRect(ctx, split, y - 3, c1 + 42 - split, h + 6, 6, accent);
    // 两次接触标记
    line(ctx, c1, y - 9, c1, y + h + 9, '#F6EEDC', 3.5);
    line(ctx, c2, y - 9, c2, y + h + 9, '#0E1414', 3.5);
    fillCircle(ctx, c1, y + h / 2, 8, accent);
    fillCircle(ctx, c2, y + h / 2, 8, cream);
    line(ctx, split, y - 10, split, y + h + 10, hexAlpha('#F6EEDC', 0.6), 2);
    text(ctx, '接触 ×2', c2 + 16, y + h / 2, {
      size: 16,
      weight: 700,
      color: accent,
      baseline: 'middle',
    });
  }
  ctx.restore();
}

export function draw(ctx, t, width, height, params) {
  const theme = makeTheme(params || {});
  const time = clamp(Number(t) || 0, 0, DURATION);
  const sx = width / 720;
  const sy = height / 1280;

  ctx.save();
  ctx.fillStyle = '#070D0C';
  ctx.fillRect(0, 0, width, height);
  ctx.scale(sx, sy);
  ctx.beginPath();
  ctx.rect(0, 0, 720, 1280);
  ctx.clip();

  if (time < A_END) {
    if (time < A_CUT) {
      // 版本 A · 中景：在接触当帧切走，画面停在刚接触前。
      const ct = Math.min(0, time - A_CUT);
      renderShot(ctx, theme, { shot: 'medium', ct, t: time, closeup: false });
      drawHeader(ctx, 'A', theme.label1, time, time);
    } else {
      // 版本 A · 特写：从接触后 0.24s 才开始，看不到压缩与弹起。
      const local = time - A_CUT;
      const ct = 1.07 + local;
      renderShot(ctx, theme, { shot: 'close', ct, t: time, closeup: true });
      drawHeader(ctx, 'A', theme.label2, time, time);
    }
    drawFooter(ctx, theme, time, 'A');
  } else {
    if (time < B_CUT) {
      // 版本 B · 中景：完整演到接触，并在落点多留约 4 帧。
      const ct = time - B_CONTACT;
      const shakeAmp = ct >= 0 ? 3.2 * Math.exp(-ct * 26) : 0;
      renderShot(ctx, theme, {
        shot: 'medium',
        ct,
        t: time,
        closeup: false,
        shake: { x: Math.sin(ct * 90) * shakeAmp, y: Math.cos(ct * 74) * shakeAmp },
      });
      drawHeader(ctx, 'B', theme.label1, time, time);
    } else {
      // 版本 B · 特写：切点比首次接触晚 0.12s，但入点回退到接触前 0.24s，重演一次落点。
      const ct = time - B_REPLAY;
      const shakeAmp = ct >= 0 ? 8 * Math.exp(-ct * 20) : 0;
      renderShot(ctx, theme, {
        shot: 'close',
        ct,
        t: time,
        closeup: true,
        shake: { x: Math.sin(ct * 96 + 0.4) * shakeAmp, y: Math.cos(ct * 72) * shakeAmp },
      });
      drawHeader(ctx, 'B', theme.label2, time, time);
    }
    drawFooter(ctx, theme, time, 'B');
  }

  drawVignette(ctx, 720, 1280, 0.46, '#020605');
  ctx.restore();
}
