import type { CaseRecord } from '../data/types.ts';

export const POSTER_W = 720;
export const POSTER_H = 1024;

const SANS =
  '"PingFang SC","Hiragino Sans GB","Noto Sans SC","Source Han Sans SC","Microsoft YaHei",sans-serif';
const MONO = 'ui-monospace,"SF Mono",Menlo,Consolas,"Liberation Mono",monospace';

type Ctx = CanvasRenderingContext2D;

interface PaintContext {
  ctx: Ctx;
  w: number;
  h: number;
  record: CaseRecord;
  total: number;
}

const COVER_LABELS: Record<string, string> = {
  'split-seam-motion': '中缝对位',
  'kinetic-type-interact': '字手互动',
  'double-action-impact': '跨镜重演',
  'whip-silhouette-release': '快切留白',
  'progressive-cuts-slowmo': '快切慢放',
  'point-first': '重点前置',
  'question-contrast': '提问对照',
};

export function coverLabel(record: CaseRecord): string {
  return COVER_LABELS[record.id] ?? record.shortTitle.slice(0, 6);
}

/* ------------------------------- 基础绘制工具 ------------------------------- */

function fillRound(ctx: Ctx, x: number, y: number, w: number, h: number, r: number, fill?: string, stroke?: string, lw = 3) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lw;
    ctx.stroke();
  }
}

function txt(
  ctx: Ctx,
  str: string,
  x: number,
  y: number,
  opts: {
    size: number;
    color: string;
    weight?: number;
    mono?: boolean;
    align?: CanvasTextAlign;
    baseline?: CanvasTextBaseline;
    maxWidth?: number;
  },
) {
  let size = opts.size;
  const font = opts.mono ? MONO : SANS;
  const weight = opts.weight ?? (opts.mono ? 500 : 700);
  ctx.font = `${weight} ${size}px ${font}`;
  if (opts.maxWidth) {
    while (ctx.measureText(str).width > opts.maxWidth && size > 11) {
      size -= 2;
      ctx.font = `${weight} ${size}px ${font}`;
    }
  }
  ctx.fillStyle = opts.color;
  ctx.textAlign = opts.align ?? 'left';
  ctx.textBaseline = opts.baseline ?? 'alphabetic';
  ctx.fillText(str, x, y);
}

function clipRect(ctx: Ctx, x: number, y: number, w: number, h: number, draw: () => void) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  draw();
  ctx.restore();
}

function makeRng(seed: number) {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function grain(ctx: Ctx, w: number, h: number, seed: number, alpha = 0.07) {
  const rnd = makeRng(seed);
  ctx.save();
  for (let i = 0; i < 2600; i++) {
    const x = rnd() * w;
    const y = rnd() * h;
    const light = rnd() > 0.5;
    ctx.fillStyle = light ? `rgba(255,255,255,${alpha * rnd()})` : `rgba(0,0,0,${alpha * 1.4 * rnd()})`;
    ctx.fillRect(x, y, 1 + rnd() * 2, 1 + rnd() * 2);
  }
  ctx.restore();
}

function topChrome(p: PaintContext, ink: string, tagInk: string) {
  const { ctx, w, record, total } = p;
  txt(ctx, `${String(record.order).padStart(2, '0')} / ${String(total).padStart(2, '0')}`, 44, 74, {
    size: 22,
    color: ink,
    mono: true,
  });
  txt(ctx, 'VIBE MOTION', 44, 102, { size: 13, color: ink, mono: true });
  const label = record.status;
  ctx.font = `500 20px ${SANS}`;
  const tw = ctx.measureText(label).width;
  const pillW = tw + 34;
  fillRound(ctx, w - 44 - pillW, 48, pillW, 40, 20, 'rgba(0,0,0,0)', tagInk, 2);
  txt(ctx, label, w - 44 - pillW / 2, 74, { size: 20, color: tagInk, align: 'center', weight: 500 });
}

function footer(p: PaintContext, title: string, mono: string, color: string, subColor: string) {
  const { ctx, w, h } = p;
  ctx.fillStyle = color;
  ctx.globalAlpha = 0.28;
  ctx.fillRect(44, h - 148, w - 88, 1.5);
  ctx.globalAlpha = 1;
  txt(ctx, title, 44, h - 88, { size: 34, color, weight: 800, maxWidth: w - 88 });
  txt(ctx, mono, 44, h - 52, { size: 17, color: subColor, mono: true });
}

/* --------------------------------- 01 中缝对位 --------------------------------- */

function paintSplitSeam(p: PaintContext) {
  const { ctx, w, h } = p;
  const g1 = ctx.createLinearGradient(0, 0, w / 2, h);
  g1.addColorStop(0, '#183a7a');
  g1.addColorStop(1, '#0d2350');
  ctx.fillStyle = g1;
  ctx.fillRect(0, 0, w / 2, h);
  const g2 = ctx.createLinearGradient(w / 2, 0, w, h);
  g2.addColorStop(0, '#ff6a3d');
  g2.addColorStop(1, '#d43c22');
  ctx.fillStyle = g2;
  ctx.fillRect(w / 2, 0, w / 2, h);

  // 两侧的取景网格
  ctx.strokeStyle = 'rgba(255,255,255,.14)';
  ctx.lineWidth = 1.5;
  for (let y = 140; y < h - 150; y += 64) {
    ctx.beginPath();
    ctx.moveTo(44, y);
    ctx.lineTo(w / 2 - 22, y);
    ctx.moveTo(w / 2 + 22, y);
    ctx.lineTo(w - 44, y);
    ctx.stroke();
  }

  // 一条连续的运动线：从左下起，到中缝接上，再延续到右下
  const path = new Path2D();
  path.moveTo(74, 818);
  path.quadraticCurveTo(170, 300, w / 2, 424);
  path.quadraticCurveTo(w / 2 + 172, 528, w - 74, 856);
  ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(255,255,255,.22)';
  ctx.lineWidth = 44;
  ctx.stroke(path);
  const strokeGrad = ctx.createLinearGradient(70, 0, w - 70, 0);
  strokeGrad.addColorStop(0, '#fff8e8');
  strokeGrad.addColorStop(0.5, '#ffe14a');
  strokeGrad.addColorStop(1, '#fff8e8');
  ctx.strokeStyle = strokeGrad;
  ctx.lineWidth = 24;
  ctx.stroke(path);

  // 中缝
  ctx.fillStyle = '#fdfbf4';
  ctx.fillRect(w / 2 - 3, 120, 6, h - 270);
  ctx.fillStyle = 'rgba(15,14,20,.35)';
  for (let y = 170; y < h - 170; y += 58) {
    ctx.fillRect(w / 2 - 12, y, 24, 2);
  }

  // 动作落点：中缝上的球
  ctx.beginPath();
  ctx.arc(w / 2, 424, 42, 0, Math.PI * 2);
  ctx.fillStyle = '#fff8e8';
  ctx.fill();
  ctx.lineWidth = 8;
  ctx.strokeStyle = '#101828';
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(w / 2, 424, 15, 0, Math.PI * 2);
  ctx.fillStyle = '#101828';
  ctx.fill();

  // 大字“对位”被中缝一分为二
  const drawWord = (color: string, x: number, align: CanvasTextAlign) => {
    txt(ctx, '对位', x, 668, { size: 196, color, weight: 900, align });
  };
  clipRect(ctx, 0, 480, w / 2, 260, () => drawWord('#fff8e8', w / 2 + 20, 'center'));
  clipRect(ctx, w / 2, 480, w / 2, 260, () => drawWord('#101828', w / 2 - 20, 'center'));

  // 左右屏标记
  txt(ctx, '左屏', 44, 442, { size: 20, color: 'rgba(255,248,232,.8)', mono: true });
  txt(ctx, '右屏', w - 44, 442, { size: 20, color: 'rgba(16,24,40,.8)', mono: true, align: 'right' });

  topChrome(p, '#fff8e8', 'rgba(255,248,232,.9)');
  footer(p, '中缝动作对位分屏', 'SPLIT SEAM · ALIGN ON THE SEAM', '#fff8e8', 'rgba(255,248,232,.7)');
  grain(ctx, w, h, 11);
}

/* --------------------------------- 02 字手互动 --------------------------------- */

function paintKineticType(p: PaintContext) {
  const { ctx, w, h } = p;
  ctx.fillStyle = '#090c11';
  ctx.fillRect(0, 0, w, h);
  const glow = ctx.createRadialGradient(w / 2, 560, 40, w / 2, 560, 520);
  glow.addColorStop(0, 'rgba(212,255,79,.16)');
  glow.addColorStop(1, 'rgba(212,255,79,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);

  // 背景水印大字“字”
  txt(ctx, '字', w / 2, 760, { size: 600, color: 'rgba(212,255,79,.10)', weight: 900, align: 'center' });

  const lime = '#d4ff4f';
  const amber = '#ffb84a';

  // 第一行：原地换态
  fillRound(ctx, 96, 196, 528, 122, 26, lime);
  txt(ctx, '换风格', 136, 276, { size: 68, color: '#0b0e12', weight: 900 });
  for (let i = 0; i < 3; i++) {
    ctx.beginPath();
    ctx.arc(508 + i * 34, 257, 13, 0, Math.PI * 2);
    ctx.fillStyle = ['#0b0e12', amber, '#fff'][i];
    ctx.fill();
  }

  // 第二行：按键点亮
  fillRound(ctx, 96, 348, 528, 122, 26, 'rgba(9,12,17,.7)', lime, 4);
  txt(ctx, '点一下', 136, 428, { size: 68, color: lime, weight: 900 });
  for (let i = 0; i < 4; i++) {
    const lit = i < 2;
    fillRound(ctx, 424 + i * 44, 390, 36, 44, 8, lit ? lime : 'rgba(212,255,79,.12)', lit ? lime : 'rgba(212,255,79,.5)', 2);
  }

  // 第三行：划掉收进废纸篓
  fillRound(ctx, 96, 500, 528, 122, 26, 'rgba(9,12,17,.7)', 'rgba(240,240,240,.45)', 2);
  txt(ctx, '全删掉', 136, 580, { size: 68, color: '#f2f2f2', weight: 900 });
  ctx.strokeStyle = amber;
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(132, 556);
  ctx.lineTo(356, 556);
  ctx.stroke();

  // 纸团落进废纸篓
  ctx.setLineDash([8, 10]);
  ctx.strokeStyle = 'rgba(255,184,74,.75)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(392, 600);
  ctx.quadraticCurveTo(520, 660, 566, 724);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.arc(408, 612, 25, 0, Math.PI * 2);
  ctx.fillStyle = '#f3ede0';
  ctx.fill();
  ctx.strokeStyle = '#9a8f78';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(398, 606);
  ctx.lineTo(418, 614);
  ctx.moveTo(410, 598);
  ctx.lineTo(400, 620);
  ctx.stroke();
  // 废纸篓
  ctx.strokeStyle = amber;
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(524, 730);
  ctx.lineTo(544, 824);
  ctx.lineTo(620, 824);
  ctx.lineTo(640, 730);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(512, 730);
  ctx.lineTo(652, 730);
  ctx.stroke();
  for (let i = 0; i < 3; i++) {
    ctx.beginPath();
    ctx.moveTo(556 + i * 26, 752);
    ctx.lineTo(552 + i * 26, 804);
    ctx.strokeStyle = 'rgba(255,184,74,.5)';
    ctx.lineWidth = 3;
    ctx.stroke();
  }

  topChrome(p, 'rgba(240,240,240,.82)', 'rgba(212,255,79,.9)');
  footer(p, '字与手和界面互动', 'TYPE × HAND × INTERFACE', '#f2f2f2', 'rgba(242,242,242,.6)');
  grain(ctx, w, h, 22);
}

/* --------------------------------- 03 跨镜重演 --------------------------------- */

function paintDoubleAction(p: PaintContext) {
  const { ctx, w, h } = p;
  ctx.fillStyle = '#13131a';
  ctx.fillRect(0, 0, w, h);
  // 斜向色带
  ctx.fillStyle = 'rgba(255,122,26,.16)';
  ctx.beginPath();
  ctx.moveTo(0, 720);
  ctx.lineTo(w, 300);
  ctx.lineTo(w, 470);
  ctx.lineTo(0, 890);
  ctx.closePath();
  ctx.fill();

  const orange = '#ff7a1a';
  const yellow = '#ffd45a';

  // 后景：镜头二（回退重演）
  ctx.save();
  ctx.translate(340, 186);
  ctx.rotate(0.045);
  fillRound(ctx, 0, 0, 320, 250, 22, 'rgba(30,30,40,.75)', 'rgba(240,240,240,.55)', 3);
  ctx.setLineDash([10, 8]);
  ctx.strokeStyle = 'rgba(240,240,240,.35)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(22, 216);
  ctx.lineTo(298, 216);
  ctx.stroke();
  ctx.setLineDash([]);
  // 回退箭头
  ctx.strokeStyle = 'rgba(255,122,26,.9)';
  ctx.lineWidth = 5;
  for (let i = 0; i < 2; i++) {
    ctx.beginPath();
    ctx.moveTo(46 + i * 26, 178);
    ctx.lineTo(70 + i * 26, 196);
    ctx.lineTo(46 + i * 26, 214);
    ctx.stroke();
  }
  // 第二帧的淡色落点
  ctx.beginPath();
  ctx.arc(214, 146, 56, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(255,122,26,.55)';
  ctx.lineWidth = 8;
  ctx.stroke();
  txt(ctx, '镜头二 · 回退重演', 24, 44, { size: 20, color: 'rgba(240,240,240,.7)' });
  ctx.restore();

  // 前景：镜头一（完整演到接触落点）
  ctx.save();
  ctx.translate(92, 316);
  ctx.rotate(-0.025);
  fillRound(ctx, 0, 0, 452, 340, 24, '#1d1d28', orange, 4);
  // 星形接触落点
  const cx = 236;
  const cy = 150;
  ctx.beginPath();
  for (let i = 0; i < 24; i++) {
    const r = i % 2 === 0 ? 104 : 54;
    const a = (i / 24) * Math.PI * 2 - Math.PI / 2;
    const px = cx + Math.cos(a) * r;
    const py = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fillStyle = yellow;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(cx, cy, 34, 0, Math.PI * 2);
  ctx.fillStyle = '#fff8e8';
  ctx.fill();
  // 动作线
  ctx.strokeStyle = '#f4f1ea';
  ctx.lineWidth = 20;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(40, 300);
  ctx.lineTo(196, 206);
  ctx.stroke();
  txt(ctx, '镜头一 · 演到落点', 24, 44, { size: 20, color: 'rgba(240,240,240,.72)' });
  ctx.restore();

  // 大字 ×2
  txt(ctx, '×2', 662, 216, { size: 156, color: orange, weight: 900, align: 'right' });
  txt(ctx, '接触瞬间', 664, 268, { size: 30, color: '#f4f1ea', weight: 700, align: 'right' });
  txt(ctx, '重演', 664, 306, { size: 30, color: yellow, weight: 800, align: 'right' });

  // 由镜头一到镜头二的接力箭头
  ctx.strokeStyle = 'rgba(255,212,90,.8)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(544, 430);
  ctx.quadraticCurveTo(640, 390, 640, 452);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(626, 440);
  ctx.lineTo(640, 454);
  ctx.lineTo(658, 442);
  ctx.stroke();

  topChrome(p, 'rgba(244,241,234,.82)', 'rgba(255,122,26,.95)');
  footer(p, '跨镜头动作重叠', 'ACTION OVERLAP · SHOW IT TWICE', '#f4f1ea', 'rgba(244,241,234,.6)');
  grain(ctx, w, h, 33);
}

/* --------------------------------- 04 快切留白 --------------------------------- */

function paintWhipSilhouette(p: PaintContext) {
  const { ctx, w, h } = p;
  // 左：深靛蓝快移区；右：暖白留白区
  ctx.fillStyle = '#17143f';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#f5f0e4';
  ctx.fillRect(478, 0, w - 478, h - 190);

  // 左区速度线
  const rnd = makeRng(44);
  const colors = ['#6de4ff', '#ff7a59', '#ffe066', '#f5f0e4'];
  for (let i = 0; i < 30; i++) {
    const y = 150 + rnd() * 680;
    const x = -40 + rnd() * 360;
    const len = 90 + rnd() * 310;
    const th = 5 + rnd() * 18;
    ctx.globalAlpha = 0.35 + rnd() * 0.5;
    fillRound(ctx, x, y, len, th, th / 2, colors[Math.floor(rnd() * colors.length)]);
  }
  ctx.globalAlpha = 1;
  // 横向拖影
  for (let i = 0; i < 5; i++) {
    ctx.fillStyle = 'rgba(245,240,228,.16)';
    ctx.fillRect(0, 200 + i * 138, 478, 3);
  }

  // 左区大字“快切”
  txt(ctx, '快切', 46, 300, { size: 138, color: '#f5f0e4', weight: 900 });
  txt(ctx, '同向加速', 50, 352, { size: 26, color: 'rgba(245,240,228,.62)', mono: true });

  // 右区留白：大字“留白”竖排 + 平稳的留白构图
  txt(ctx, '留', 600, 420, { size: 168, color: '#16151c', weight: 900, align: 'center' });
  txt(ctx, '白', 600, 610, { size: 168, color: '#16151c', weight: 900, align: 'center' });
  // 平静的地平线与对称吊桥
  ctx.strokeStyle = 'rgba(22,21,28,.7)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(500, 760);
  ctx.lineTo(w - 30, 760);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(520, 760);
  ctx.quadraticCurveTo(600, 708, 680, 760);
  ctx.stroke();
  for (let i = 0; i < 5; i++) {
    const x = 540 + i * 30;
    ctx.beginPath();
    ctx.moveTo(x, 760);
    ctx.lineTo(x, 730 - Math.sin((i / 4) * Math.PI) * 14);
    ctx.strokeStyle = 'rgba(22,21,28,.55)';
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  // 掠过边缘的暗色剪影（跨在明暗交界）
  const bird = (x: number, y: number, s: number, color: string) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(s, s);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(-60, -8);
    ctx.quadraticCurveTo(-24, -40, 0, -10);
    ctx.quadraticCurveTo(26, -42, 62, -14);
    ctx.quadraticCurveTo(28, -22, 4, 8);
    ctx.quadraticCurveTo(0, 22, -4, 8);
    ctx.quadraticCurveTo(-28, -20, -60, -8);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  };
  bird(488, 520, 1.45, '#0d0c12');
  bird(560, 196, 0.55, '#16151c');
  bird(636, 150, 0.42, '#16151c');
  bird(688, 208, 0.5, '#16151c');

  // 底部深色信息条（让页脚文字清晰）
  ctx.fillStyle = '#0f0e14';
  ctx.fillRect(0, h - 190, w, 190);
  topChrome(p, 'rgba(245,240,228,.85)', 'rgba(245,240,228,.9)');
  footer(p, '同向快切接留白释放', 'WHIP CUTS → NEGATIVE SPACE', '#f5f0e4', 'rgba(245,240,228,.6)');
  grain(ctx, w, h, 44);
}

/* --------------------------------- 05 快切慢放 --------------------------------- */

function paintProgressiveSlowmo(p: PaintContext) {
  const { ctx, w, h } = p;
  ctx.fillStyle = '#120d0e';
  ctx.fillRect(0, 0, w, h);
  const red = '#ff3b2f';
  const yellow = '#ffd166';
  const cream = '#fff0d0';

  // 上方：越来越密的短帧
  const frames = [
    { x: 46, y: 168, w: 82, h: 112 },
    { x: 144, y: 158, w: 74, h: 122 },
    { x: 232, y: 170, w: 64, h: 110 },
    { x: 308, y: 162, w: 54, h: 118 },
    { x: 374, y: 172, w: 44, h: 108 },
    { x: 430, y: 166, w: 34, h: 114 },
  ];
  frames.forEach((f, i) => {
    fillRound(ctx, f.x, f.y, f.w, f.h, 8, i === frames.length - 1 ? red : 'rgba(255,59,47,.14)', red, 4);
    ctx.fillStyle = 'rgba(255,241,208,.7)';
    const cx = f.x + f.w / 2;
    const cy = f.y + f.h / 2;
    ctx.beginPath();
    ctx.arc(cx, cy, Math.min(f.w, f.h) * 0.16, 0, Math.PI * 2);
    ctx.fill();
  });
  // 越来越密的刻度
  for (let i = 0; i < 14; i++) {
    const x = 48 + (i * i) * 0.34 + i * 22;
    if (x > 470) break;
    ctx.fillStyle = i > 9 ? yellow : 'rgba(255,209,102,.5)';
    ctx.fillRect(x, 304, 2.5, 12 + i * 1.4);
  }
  txt(ctx, '快切蓄势', 48, 348, { size: 26, color: 'rgba(255,240,208,.78)', weight: 700 });
  // 箭头指向慢放帧
  txt(ctx, '→', 494, 246, { size: 78, color: yellow, weight: 500 });

  // 下方：骤慢释放的大帧
  fillRound(ctx, 60, 392, 600, 420, 30, red);
  // 同心慢放环
  for (let i = 0; i < 4; i++) {
    ctx.beginPath();
    ctx.arc(360, 602, 170 - i * 34, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(255,240,208,${0.34 - i * 0.06})`;
    ctx.lineWidth = 4;
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(360, 602, 116, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,240,208,.14)';
  ctx.fill();
  txt(ctx, '慢', 360, 668, { size: 196, color: cream, weight: 900, align: 'center' });
  txt(ctx, '骤慢释放', 92, 786, { size: 26, color: 'rgba(255,240,208,.92)', weight: 800 });
  txt(ctx, '12f → SLOW', 628, 786, { size: 22, color: 'rgba(255,240,208,.82)', mono: true, align: 'right' });

  // 小节奏条：紧 → 松
  ctx.fillStyle = yellow;
  for (let i = 0; i < 8; i++) {
    ctx.fillRect(60 + i * 22, 854, 14, 6);
  }
  ctx.fillStyle = 'rgba(255,209,102,.55)';
  ctx.fillRect(240, 854, 420, 6);

  topChrome(p, 'rgba(255,240,208,.85)', 'rgba(255,209,102,.95)');
  footer(p, '短帧快切接骤慢释放', 'FAST CUTS → SUDDEN SLOW-MO', '#fff0d0', 'rgba(255,240,208,.62)');
  grain(ctx, w, h, 55);
}

/* --------------------------------- 06 重点前置 --------------------------------- */

function paintPointFirst(p: PaintContext) {
  const { ctx, w, h } = p;
  ctx.fillStyle = '#f0e9d8';
  ctx.fillRect(0, 0, w, h);
  const ink = '#141318';
  const cobalt = '#2249d6';

  // 被划掉的寒暄
  txt(ctx, '寒暄', 52, 226, { size: 66, color: 'rgba(20,19,24,.42)', weight: 800 });
  ctx.strokeStyle = '#d3452f';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(46, 202);
  ctx.lineTo(196, 202);
  ctx.stroke();
  txt(ctx, '跳过', 214, 218, { size: 22, color: '#d3452f', mono: true });

  // 观点气泡
  fillRound(ctx, 52, 262, 616, 226, 34, ink);
  ctx.beginPath();
  ctx.moveTo(116, 488);
  ctx.lineTo(96, 548);
  ctx.lineTo(168, 488);
  ctx.closePath();
  ctx.fillStyle = ink;
  ctx.fill();
  txt(ctx, '先说观点', 92, 358, { size: 92, color: '#fff8e8', weight: 900 });
  txt(ctx, '“AI 写的纪要，我先核对待办。”', 94, 438, { size: 30, color: 'rgba(255,248,232,.86)', weight: 500, maxWidth: 540 });

  // 箭头与操作画面
  ctx.strokeStyle = cobalt;
  ctx.lineWidth = 10;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(150, 566);
  ctx.quadraticCurveTo(160, 610, 210, 624);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(206, 598);
  ctx.lineTo(226, 628);
  ctx.lineTo(190, 642);
  ctx.stroke();

  fillRound(ctx, 104, 644, 512, 192, 18, '#fffdf7', ink, 4);
  ctx.fillStyle = ink;
  ctx.fillRect(104, 644, 512, 40);
  for (let i = 0; i < 3; i++) {
    ctx.beginPath();
    ctx.arc(130 + i * 22, 664, 6, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,248,232,.7)';
    ctx.fill();
  }
  // 列表行：一条高亮待办
  fillRound(ctx, 128, 714, 464, 42, 8, 'rgba(34,73,214,.14)');
  ctx.fillStyle = cobalt;
  ctx.fillRect(128, 714, 5, 42);
  ctx.beginPath();
  ctx.arc(160, 735, 10, 0, Math.PI * 2);
  ctx.strokeStyle = cobalt;
  ctx.lineWidth = 3;
  ctx.stroke();
  txt(ctx, '核对第一条待办', 184, 744, { size: 26, color: ink, weight: 700 });
  ctx.fillStyle = 'rgba(20,19,24,.25)';
  ctx.fillRect(184, 776, 340, 8);
  ctx.fillRect(184, 798, 240, 8);
  txt(ctx, '→ 切到操作画面', 520, 868, { size: 22, color: cobalt, weight: 700, align: 'right' });

  topChrome(p, 'rgba(20,19,24,.78)', 'rgba(20,19,24,.85)');
  footer(p, '开头更快说到重点', 'POINT FIRST · THEN THE PROOF', ink, 'rgba(20,19,24,.62)');
  grain(ctx, w, h, 66, 0.05);
}

/* --------------------------------- 07 提问对照 --------------------------------- */

function paintQuestionContrast(p: PaintContext) {
  const { ctx, w, h } = p;
  ctx.fillStyle = '#c8b8f2';
  ctx.fillRect(0, 0, w / 2, h);
  ctx.fillStyle = '#b9e4c8';
  ctx.fillRect(w / 2, 0, w / 2, h);
  const ink = '#141318';
  const cobalt = '#2249d6';

  // 背景大字问号
  txt(ctx, '?', w / 2, 760, { size: 620, color: 'rgba(20,19,24,.08)', weight: 900, align: 'center' });

  const card = (
    x: number,
    y: number,
    rot: number,
    fill: string,
    tag: string,
    caption: [string, string],
    icon: 'fruit' | 'company',
  ) => {
    ctx.save();
    ctx.translate(x + 135, y + 195);
    ctx.rotate(rot);
    fillRound(ctx, -135, -195, 270, 390, 24, fill, ink, 4);
    txt(ctx, tag, -108, -152, { size: 22, color: 'rgba(20,19,24,.6)', mono: true });
    txt(ctx, '苹果', -108, -78, { size: 64, color: ink, weight: 900 });
    if (icon === 'fruit') {
      ctx.beginPath();
      ctx.arc(8, 34, 48, 0, Math.PI * 2);
      ctx.fillStyle = '#ff6b6b';
      ctx.fill();
      ctx.strokeStyle = ink;
      ctx.lineWidth = 4;
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(30, -26, 20, 9, -0.5, 0, Math.PI * 2);
      ctx.fillStyle = '#2e8b57';
      ctx.fill();
      ctx.strokeStyle = ink;
      ctx.lineWidth = 3;
      ctx.stroke();
    } else {
      fillRound(ctx, -62, -18, 120, 92, 10, '#f7f4ff', ink, 4);
      for (let r = 0; r < 2; r++) {
        for (let c = 0; c < 3; c++) {
          ctx.fillStyle = r === 0 && c === 0 ? '#ff6b6b' : 'rgba(34,73,214,.35)';
          ctx.fillRect(-46 + c * 34, -2 + r * 30, 26, 22);
        }
      }
      fillRound(ctx, 58, -138, 56, 56, 14, ink);
    }
    txt(ctx, caption[0], -108, 150, { size: 30, color: ink, weight: 700, maxWidth: 230 });
    ctx.fillStyle = cobalt;
    ctx.fillRect(-108, 162, 108, 5);
    txt(ctx, caption[1], -108, 190, { size: 22, color: 'rgba(20,19,24,.62)', mono: true });
    ctx.restore();
  };

  card(36, 318, -0.055, '#f7f4ff', '例 A', ['把苹果', '切成片'], 'fruit');
  card(380, 340, 0.055, '#fffdf7', '例 B', ['我在看苹果', '发布会'], 'company');

  // 中间的问号圆牌
  ctx.beginPath();
  ctx.arc(w / 2, 300, 58, 0, Math.PI * 2);
  ctx.fillStyle = ink;
  ctx.fill();
  txt(ctx, '?', w / 2, 322, { size: 78, color: '#fff8e8', weight: 900, align: 'center' });

  txt(ctx, '同一个词，两个意思', 52, 300, { size: 26, color: ink, weight: 800 });

  topChrome(p, 'rgba(20,19,24,.78)', 'rgba(20,19,24,.85)');
  footer(p, '抽象概念先提问再对照', 'QUESTION × CONTRAST', ink, 'rgba(20,19,24,.62)');
  grain(ctx, w, h, 77, 0.05);
}

/* --------------------------------- 通用后备海报 --------------------------------- */

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function paintGeneric(p: PaintContext) {
  const { ctx, w, h, record } = p;
  const seed = hashString(record.id);
  const hue = seed % 360;
  ctx.fillStyle = '#0f0e14';
  ctx.fillRect(0, 0, w, h);
  const glow = ctx.createRadialGradient(w / 2, 460, 40, w / 2, 460, 560);
  glow.addColorStop(0, `hsla(${hue}, 80%, 62%, .34)`);
  glow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);
  for (let i = 0; i < 6; i++) {
    ctx.beginPath();
    ctx.arc(w / 2, 460, 90 + i * 52, 0, Math.PI * 2);
    ctx.strokeStyle = `hsla(${(hue + i * 24) % 360}, 80%, 70%, ${0.5 - i * 0.07})`;
    ctx.lineWidth = 3;
    ctx.stroke();
  }
  const lines = record.shortTitle.match(/.{1,7}/g) ?? [record.shortTitle];
  lines.slice(0, 3).forEach((line, i) => {
    txt(ctx, line, 48, 560 + i * 78, { size: 68, color: '#f4f1ea', weight: 900, maxWidth: w - 96 });
  });
  topChrome(p, 'rgba(244,241,234,.82)', `hsla(${hue}, 80%, 72%, .95)`);
  footer(p, record.shortTitle, `CASE ${String(record.order).padStart(2, '0')} · ${record.status}`, '#f4f1ea', 'rgba(244,241,234,.6)');
  grain(ctx, w, h, seed % 9999);
}

const PAINTERS: Record<string, (p: PaintContext) => void> = {
  'split-seam-motion': paintSplitSeam,
  'kinetic-type-interact': paintKineticType,
  'double-action-impact': paintDoubleAction,
  'whip-silhouette-release': paintWhipSilhouette,
  'progressive-cuts-slowmo': paintProgressiveSlowmo,
  'point-first': paintPointFirst,
  'question-contrast': paintQuestionContrast,
};

/* --------------------------------- 对外接口 --------------------------------- */

const canvasCache = new Map<string, HTMLCanvasElement>();
const dataUrlCache = new Map<string, string>();

/** 生成（并缓存）720×1024 的案例海报画布；Canvas 2D 不可用时返回一张纯色画布。 */
export function getPosterCanvas(record: CaseRecord, total = 7): HTMLCanvasElement {
  const key = `${record.id}:${total}`;
  const cached = canvasCache.get(key);
  if (cached) return cached;
  const canvas = document.createElement('canvas');
  canvas.width = POSTER_W;
  canvas.height = POSTER_H;
  try {
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const paint = PAINTERS[record.id] ?? paintGeneric;
      paint({ ctx, w: POSTER_W, h: POSTER_H, record, total });
    }
  } catch {
    // 绘制失败时保持空白画布，不影响查找与详情
  }
  canvasCache.set(key, canvas);
  return canvas;
}

export function getPosterDataUrl(record: CaseRecord, total = 7): string {
  const key = `${record.id}:${total}`;
  const cached = dataUrlCache.get(key);
  if (cached) return cached;
  let url = '';
  try {
    url = getPosterCanvas(record, total).toDataURL('image/png');
  } catch {
    url = '';
  }
  dataUrlCache.set(key, url);
  return url;
}
