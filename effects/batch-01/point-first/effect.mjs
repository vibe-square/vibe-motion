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
  text,
  hexAlpha,
  pill,
  spark,
  drawDotGrid,
  drawVignette,
  roundRectPath,
} from '../../shared/draw.mjs';

/**
 * 开头更快说到重点
 * 0–0.95s   剪前：先寒暄，画面停在正脸却迟迟不给信息。
 * 0.95–2.05 剪后：第一句直接给观点，大字标出要做什么。
 * 2.05–3.35 只把画面切到待办/数据界面，口播不断，点开第一条。
 * 3.35–5.05 回到原文/数据页，依次指向人名、日期（或数字）。
 * 5.05–5.8  核对完成并留白收尾。
 */
export const DURATION = 5.8;

const DEFAULT_PARAMS = {
  口播: '讲解如何核对 AI 会议纪要的口播',
  观点: 'AI 写的会议纪要，我先核对待办',
  录屏: '点开待办并回到原文核对',
  动作: '点开第一条待办，回到原文依次指向人名和日期',
};

const CUT_VIEW = 2.05;
const CUT_DOC = 3.35;
const HL_START = 3.78;
const HL_GAP = 0.42;
const DONE_AT = 5.02;

function makeTheme(params) {
  const talk = pickText(params, '口播', DEFAULT_PARAMS.口播);
  let view = pickText(params, '观点', DEFAULT_PARAMS.观点);
  const record = pickText(params, '录屏', DEFAULT_PARAMS.录屏);
  const action = pickText(params, '动作', DEFAULT_PARAMS.动作);

  const report = hasAny(`${talk} ${view} ${record} ${action}`, ['周报', '数字', '数据', '报表']);
  const three = /[三3]/.test(action);

  const cleaned = view.replace(/[。.!！\s]+$/g, '').trim();
  const cutIdx = cleaned.search(/[，,]/);
  const part1 = cutIdx >= 0 ? cleaned.slice(0, cutIdx).trim() : '';
  const part2 = cutIdx >= 0 ? cleaned.slice(cutIdx + 1).trim() : cleaned;
  const topic = part1 || cleaned.replace(/^(请|把)?/, '').slice(0, 10);

  const focusIdx = part2.indexOf('先');
  const focusWord = focusIdx >= 0 ? part2.slice(focusIdx + 1).replace(/[。.!！]/g, '') : '';
  const lead = focusIdx > 0 ? part2.slice(0, focusIdx) : '';

  const filler = `大家好，今天聊聊${topic}`;

  const tokens = report
    ? three
      ? ['12 单', '+18%', '-4%']
      : ['+18%', '-4%']
    : three
      ? ['小林', '周五', '初稿']
      : ['小林', '周五'];

  const rows = report
    ? ['本周新增 12 单', '转化率 +18%', '退货率 -4%']
    : ['确认小林周五交初稿', '给设计稿留两天评审', '下周一前同步进度'];

  const docLine = report
    ? { prefix: '本周新增 ', tokens: ['12 单'], mid1: '，转化率 ', tokens2: ['+18%'], mid2: '，退货率 ', tokens3: ['-4%'] }
    : { prefix: '', tokens: ['小林', '周五'], suffix: '交初稿。' };

  return {
    talk,
    view: cleaned,
    record,
    action,
    report,
    three,
    part1,
    part2,
    lead,
    focusWord,
    filler,
    tokens,
    rows,
    docLine,
    uiTitle: report ? '周报 · 数据页' : '会议纪要 · 待办',
    docTitle: report ? '回到数据页核对三处数字' : '回到原文核对人名和日期',
    stepOne: report ? '点开第一条，看本周数字' : '点开第一条待办',
    stepTwo: report ? '回到数据页，依次核对三处数字' : '回到原文，依次核对人名和日期',
    palette: {
      ink: '#161A1F',
      cream: '#F2EDE2',
      paper: '#FAF7F0',
      line: '#E1DACB',
      accent: '#E8502A',
      accentSoft: '#FBE3D8',
      mint: '#1E7A6B',
      mintSoft: '#D8EEE8',
      sun: '#F5C451',
      dark: '#11191D',
    },
  };
}

/* ----------------------------- 主持人正脸 ----------------------------- */

function drawMouth(ctx, cx, cy, open, smile) {
  ctx.save();
  ctx.translate(cx, cy);
  fillRoundRect(ctx, -26, -6 - open * 14, 52, 14 + open * 26, 10, '#5A2D26');
  fillRoundRect(ctx, -18, 0 + open * 6, 36, 6 + open * 8, 5, '#C96A62');
  if (open < 0.2) {
    ctx.strokeStyle = '#5A2D26';
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-22, 2);
    ctx.quadraticCurveTo(0, 2 + smile * 12, 22, 2);
    ctx.stroke();
  }
  ctx.restore();
}

function drawPresenter(ctx, cx, cy, scale, t, opts = {}) {
  const { speaking = 1, shirt = '#2A7F74', skin = '#F1CDA9', hair = '#22262E', glasses = false } = opts;
  const open = speaking * (0.5 + 0.5 * Math.abs(Math.sin(t * 11.3))) * (0.55 + 0.45 * Math.sin(t * 5.1) ** 2);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);
  // 肩膀与上衣
  ctx.beginPath();
  ctx.moveTo(-260, 430);
  ctx.quadraticCurveTo(-250, 170, -110, 128);
  ctx.lineTo(110, 128);
  ctx.quadraticCurveTo(250, 170, 260, 430);
  ctx.closePath();
  ctx.fillStyle = shirt;
  ctx.fill();
  // 领口
  ctx.beginPath();
  ctx.moveTo(-76, 128);
  ctx.lineTo(0, 224);
  ctx.lineTo(76, 128);
  ctx.closePath();
  ctx.fillStyle = '#F7F1E4';
  ctx.fill();
  polygonPath(ctx, [[-18, 170], [18, 170], [24, 300], [0, 330], [-24, 300]], '#1E635B');
  // 脖子
  fillRoundRect(ctx, -54, 30, 108, 126, 36, '#E2B58D');
  // 耳朵
  fillEllipse(ctx, -122, -66, 26, 40, skin);
  fillEllipse(ctx, 122, -66, 26, 40, skin);
  // 头
  fillEllipse(ctx, 0, -80, 118, 142, skin);
  // 头发
  ctx.beginPath();
  ctx.moveTo(-124, -94);
  ctx.quadraticCurveTo(-132, -250, 0, -246);
  ctx.quadraticCurveTo(136, -250, 122, -92);
  ctx.quadraticCurveTo(86, -156, 36, -158);
  ctx.quadraticCurveTo(-22, -196, -82, -150);
  ctx.quadraticCurveTo(-108, -136, -124, -94);
  ctx.closePath();
  ctx.fillStyle = hair;
  ctx.fill();
  // 眉毛
  fillRoundRect(ctx, -80, -118, 54, 12, 6, hair);
  fillRoundRect(ctx, 26, -118, 54, 12, 6, hair);
  // 眼睛（自然眨眼）
  const blink = 0.16 + 0.84 * Math.min(1, Math.abs(Math.sin(t * 1.4 + 0.6)) * 4 + 0.25);
  fillEllipse(ctx, -52, -82, 17, 11 * blink, '#1C2028');
  fillEllipse(ctx, 52, -82, 17, 11 * blink, '#1C2028');
  fillCircle(ctx, -46, -85, 4, '#FFFFFF');
  fillCircle(ctx, 58, -85, 4, '#FFFFFF');
  if (glasses) {
    strokeRoundRect(ctx, -88, -104, 72, 46, 18, '#22262E', 6);
    strokeRoundRect(ctx, 16, -104, 72, 46, 18, '#22262E', 6);
    line(ctx, -16, -84, 16, -84, '#22262E', 6);
  }
  // 腮红与鼻
  ctx.save();
  ctx.globalAlpha = 0.25;
  fillEllipse(ctx, -84, -40, 26, 15, '#E58B7B');
  fillEllipse(ctx, 84, -40, 26, 15, '#E58B7B');
  ctx.restore();
  line(ctx, 0, -60, -8, -22, '#D3A37C', 5);
  // 嘴
  drawMouth(ctx, 0, 22, open, 0.7);
  ctx.restore();
}

function polygonPath(ctx, pts, fill) {
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

/* ----------------------------- 剪前：寒暄绕圈 ----------------------------- */

function drawBefore(ctx, t, theme) {
  const P = theme.palette;
  ctx.fillStyle = linearGradient(ctx, 0, 0, 0, 1280, [
    [0, '#20262C'],
    [1, '#12161A'],
  ]);
  ctx.fillRect(0, 0, 720, 1280);
  drawDotGrid(ctx, 720, 1280, 46, 'rgba(255,255,255,0.05)', 1.3, 10, 12);

  // 顶部剪前标签
  pill(ctx, '剪前 · 先寒暄', 40, 64, {
    size: 21,
    family: FONT_SANS,
    weight: 800,
    bg: '#3B444D',
    fg: '#E9E3D6',
    padX: 18,
    padY: 11,
  });
  text(ctx, '说了半句还没给重点', 688, 65, {
    size: 20,
    weight: 600,
    color: 'rgba(233,227,214,0.55)',
    align: 'right',
    baseline: 'middle',
  });

  // 正脸画框
  ctx.save();
  ctx.translate(110, 210);
  roundRectPath(ctx, 0, 0, 500, 560, 40);
  ctx.clip();
  ctx.fillStyle = linearGradient(ctx, 0, 0, 500, 560, [
    [0, '#3A4D59'],
    [1, '#1C272F'],
  ]);
  ctx.fillRect(0, 0, 500, 560);
  ctx.save();
  ctx.globalAlpha = 0.42;
  fillCircle(ctx, 380, 120, 170, '#6C8FA3');
  ctx.restore();
  drawPresenter(ctx, 250, 350, 0.98, t, { speaking: 0.8, shirt: '#5F7280', skin: '#D9B594', hair: '#1A1E24' });
  ctx.restore();
  strokeRoundRect(ctx, 110, 210, 500, 560, 40, 'rgba(255,255,255,0.14)', 2);

  // 口播声波（空洞的寒暄）
  for (let i = 0; i < 22; i++) {
    const h = 10 + Math.abs(Math.sin(t * 8 + i * 0.7)) * 32;
    fillRoundRect(ctx, 142 + i * 20, 830 - h / 2, 9, h, 4.5, 'rgba(233,227,214,0.32)');
  }

  // 三段寒暄逐句出现
  const lines = [theme.filler, '先跟大家问个好', '这个功能其实挺常用的'];
  const starts = [0.04, 0.34, 0.62];
  const active = t < starts[1] ? 0 : t < starts[2] ? 1 : 2;
  const since = t - starts[active];
  const pop = 1 + 0.06 * Math.exp(-since * 14);
  ctx.save();
  ctx.translate(360, 1010);
  ctx.scale(pop, pop);
  text(ctx, lines[active], 0, 0, {
    size: 44,
    weight: 700,
    color: '#F5EFE3',
    align: 'center',
    baseline: 'middle',
    maxWidth: 630,
    minSize: 28,
  });
  ctx.restore();
  for (let i = 0; i < 3; i++) {
    const on = i <= active;
    fillRoundRect(ctx, 252 + i * 76, 1084, 62, 8, 4, on ? '#E9A17C' : 'rgba(233,227,214,0.2)');
  }
  text(ctx, '时间过去了，观众还不知道要做什么', 360, 1150, {
    size: 23,
    weight: 600,
    color: 'rgba(233,227,214,0.5)',
    align: 'center',
    baseline: 'middle',
  });
  drawVignette(ctx, 720, 1280, 0.42, '#05080A');
}

/* ----------------------------- 剪后：观点先行（正脸） ----------------------------- */

function drawCutBadge(ctx, t, theme) {
  const P = theme.palette;
  const a = ramp(t, 0, 0.16, ease.outCubic);
  ctx.save();
  ctx.globalAlpha = a;
  pill(ctx, '剪后 · 观点先行', 40, 64, {
    size: 21,
    family: FONT_SANS,
    weight: 800,
    bg: P.accent,
    fg: '#FFF8EF',
    padX: 18,
    padY: 11,
  });
  text(ctx, '第一句就说清要做什么', 688, 65, {
    size: 20,
    weight: 600,
    color: 'rgba(245,239,227,0.78)',
    align: 'right',
    baseline: 'middle',
  });
  ctx.restore();
}

function drawAfterOpening(ctx, t, theme) {
  const P = theme.palette;
  const local = t - 0.95;
  if (local < 0) return;
  // 深青色摄影棚底
  ctx.fillStyle = linearGradient(ctx, 0, 0, 0, 1280, [
    [0, '#143B3B'],
    [0.5, '#0E2A2C'],
    [1, '#091B1D'],
  ]);
  ctx.fillRect(0, 0, 720, 1280);
  // 背景大圆弧 & 光斑
  ctx.save();
  ctx.globalAlpha = 0.16;
  fillCircle(ctx, 580, 250, 300, '#38B5A0');
  fillCircle(ctx, 90, 720, 260, '#E8502A');
  ctx.restore();
  ctx.save();
  strokeCircle(ctx, 360, 470, 300, 'rgba(255,255,255,0.09)', 2.5);
  strokeCircle(ctx, 360, 470, 356, 'rgba(255,255,255,0.05)', 2);
  ctx.restore();

  // 主持人
  const enter = ramp(local, 0, 0.35, ease.outCubic);
  drawPresenter(ctx, 360, 480 + (1 - enter) * 26, 1.06 + ramp(local, 0, 1.1, ease.outCubic) * 0.04, t, {
    speaking: 1,
    shirt: '#1F7A6F',
    skin: '#F2CFAB',
    hair: '#22262E',
    glasses: true,
  });

  // 底部渐变遮字幕
  ctx.fillStyle = linearGradient(ctx, 0, 760, 0, 1280, [
    [0, 'rgba(7,20,22,0)'],
    [0.4, 'rgba(7,20,22,0.82)'],
    [1, 'rgba(7,20,22,0.96)'],
  ]);
  ctx.fillRect(0, 760, 720, 520);

  drawCutBadge(ctx, t, theme);

  // 大字观点：两行，重点词高亮
  const pop = 1 + 0.05 * Math.exp(-local * 16);
  ctx.save();
  ctx.translate(360, 900);
  ctx.scale(pop, pop);
  ctx.translate(-360, -900);
  if (theme.part1) {
    text(ctx, theme.part1, 360, 842, {
      size: 54,
      weight: 700,
      color: '#F5EFE3',
      align: 'center',
      baseline: 'middle',
      maxWidth: 640,
      minSize: 34,
    });
    // 第二行：前半 + 高亮重点
    const lineY = 948;
    const size = 68;
    const left = theme.lead ? `${theme.lead}` : '';
    const right = theme.focusWord || theme.part2;
    ctx.save();
    ctx.font = `800 ${size}px ${FONT_SANS}`;
    const wRight = ctx.measureText(right).width;
    const wLeft = left ? ctx.measureText(left).width : 0;
    const gap = left ? 14 : 0;
    const total = wLeft + gap + wRight;
    const x0 = 360 - Math.min(total, 650) / 2;
    // 高亮底块
    const hlX = x0 + wLeft + gap;
    fillRoundRect(ctx, hlX - 12, lineY - 52, Math.min(wRight, 640) + 24, 100, 20, P.sun);
    if (left) {
      text(ctx, left, x0, lineY, {
        size,
        weight: 800,
        color: '#F5EFE3',
        align: 'left',
        baseline: 'middle',
        maxWidth: 250,
      });
    }
    text(ctx, right, hlX, lineY + 2, {
      size,
      weight: 800,
      color: P.ink,
      align: 'left',
      baseline: 'middle',
      maxWidth: 640,
    });
    ctx.restore();
  } else {
    fillRoundRect(ctx, 60, 880, 600, 104, 22, P.sun);
    text(ctx, theme.part2, 360, 932, {
      size: 64,
      weight: 800,
      color: P.ink,
      align: 'center',
      baseline: 'middle',
      maxWidth: 560,
    });
  }
  ctx.restore();

  // 提示：下一拍画面切到操作
  const nextHint = ramp(local, 0.7, 0.25, ease.outCubic);
  ctx.save();
  ctx.globalAlpha = nextHint;
  pill(ctx, theme.report ? '下一拍：画面切到数据页，口播继续' : '下一拍：画面切到待办，口播继续', 360, 1128, {
    size: 22,
    family: FONT_SANS,
    weight: 600,
    bg: 'rgba(255,255,255,0.13)',
    fg: 'rgba(245,239,227,0.9)',
    align: 'center',
    padX: 22,
    padY: 12,
  });
  ctx.restore();

  // 进入闪动
  if (local < 0.08) {
    ctx.fillStyle = `rgba(255,248,236,${0.35 * (1 - local / 0.08)})`;
    ctx.fillRect(0, 0, 720, 1280);
  }
  drawVignette(ctx, 720, 1280, 0.4, '#030A0B');
}

/* ----------------------------- 剪后：操作画面（待办 / 数据） ----------------------------- */

function drawCursor(ctx, x, y, press, alpha = 1) {
  if (alpha <= 0) return;
  ctx.save();
  ctx.globalAlpha *= alpha;
  // 点击波纹
  if (press > 0.01) {
    const r = 14 + (1 - press) * 34;
    strokeCircle(ctx, x, y, r, hexAlpha('#E8502A', 0.8 * press), 4);
    fillCircle(ctx, x, y, 10 + press * 6, hexAlpha('#E8502A', 0.25 * press));
  }
  // 指针箭头
  ctx.translate(x, y);
  ctx.rotate(-0.12);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(0, 46);
  ctx.lineTo(13, 34);
  ctx.lineTo(26, 58);
  ctx.lineTo(36, 52);
  ctx.lineTo(23, 29);
  ctx.lineTo(42, 27);
  ctx.closePath();
  ctx.fillStyle = '#161A1F';
  ctx.fill();
  ctx.strokeStyle = '#FFFDF8';
  ctx.lineWidth = 4;
  ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.restore();
}

function drawVoiceBar(ctx, t, theme, x, y, w, label) {
  const P = theme.palette;
  ctx.save();
  fillRoundRect(ctx, x, y, w, 62, 31, '#161A1F');
  // 小波形
  const bx = x + 24;
  for (let i = 0; i < 6; i++) {
    const h = 10 + Math.abs(Math.sin(t * 9 + i * 0.9)) * 26;
    fillRoundRect(ctx, bx + i * 8, y + 31 - h / 2, 4.5, h, 2.2, '#F5C451');
  }
  text(ctx, label, bx + 66, y + 32, {
    size: 22,
    weight: 700,
    color: '#F5EFE3',
    baseline: 'middle',
    maxWidth: w - 96,
    minSize: 15,
  });
  ctx.restore();
}

function drawAppChrome(ctx, theme, t, step, localStep) {
  const P = theme.palette;
  ctx.fillStyle = P.cream;
  ctx.fillRect(0, 0, 720, 1280);
  drawDotGrid(ctx, 720, 1280, 44, 'rgba(22,26,31,0.05)', 1.4, 10, 12);

  // 顶部标签
  pill(ctx, '剪后 · 观点先行', 34, 62, {
    size: 20,
    family: FONT_SANS,
    weight: 800,
    bg: P.accent,
    fg: '#FFF8EF',
    padX: 17,
    padY: 10,
  });
  pill(ctx, step === 1 ? '画面切走，口播不断' : '画面回到原文', 686, 62, {
    size: 19,
    family: FONT_SANS,
    weight: 700,
    bg: P.mintSoft,
    fg: P.mint,
    align: 'right',
    padX: 15,
    padY: 9,
  });

  // 应用窗口
  const wx = 34;
  const wy = 112;
  const ww = 652;
  const wh = 900;
  fillRoundRect(ctx, wx, wy, ww, wh, 34, P.paper);
  strokeRoundRect(ctx, wx, wy, ww, wh, 34, P.line, 2.5);
  // 窗口标题栏
  fillRoundRect(ctx, wx, wy, ww, 86, 34, '#FFFFFF');
  fillRoundRect(ctx, wx, wy + 52, ww, 34, 0, '#FFFFFF');
  line(ctx, wx, wy + 86, wx + ww, wy + 86, P.line, 2);
  fillCircle(ctx, wx + 38, wy + 43, 8, P.accent);
  fillCircle(ctx, wx + 64, wy + 43, 8, P.sun);
  fillCircle(ctx, wx + 90, wy + 43, 8, '#9DC8BF');
  text(ctx, theme.uiTitle, wx + 124, wy + 44, {
    size: 27,
    weight: 800,
    color: P.ink,
    baseline: 'middle',
  });
  pill(ctx, '已同步', wx + ww - 26, wy + 43, {
    size: 17,
    family: FONT_SANS,
    weight: 700,
    bg: P.mintSoft,
    fg: P.mint,
    align: 'right',
    padX: 13,
    padY: 7,
  });

  // 步骤提示行
  const stepLabel = step === 1 ? theme.stepOne : theme.stepTwo;
  fillRoundRect(ctx, wx + 30, wy + 118, 6, 34, 3, P.accent);
  text(ctx, stepLabel, wx + 50, wy + 136, {
    size: 28,
    weight: 800,
    color: P.ink,
    baseline: 'middle',
    maxWidth: ww - 90,
    minSize: 20,
  });

  if (step === 1) {
    // 待办 / 数据列表
    const clickAt = 0.24;
    const clicked = localStep >= clickAt;
    for (let i = 0; i < 3; i++) {
      const appear = ramp(localStep, 0.02 + i * 0.07, 0.22, ease.outCubic);
      const ry = wy + 190 + i * 148 + (1 - appear) * 26;
      const selected = i === 0 && clicked;
      const pressed = i === 0 && bell(localStep, clickAt, 0.06);
      const scale = 1 - pressed * 0.02;
      ctx.save();
      ctx.globalAlpha = appear;
      ctx.translate(wx + ww / 2, ry + 62);
      ctx.scale(scale, scale);
      ctx.translate(-(wx + ww / 2), -(ry + 62));
      fillRoundRect(ctx, wx + 30, ry, ww - 60, 124, 24, selected ? P.accentSoft : '#FFFFFF');
      strokeRoundRect(ctx, wx + 30, ry, ww - 60, 124, 24, selected ? P.accent : P.line, selected ? 3.5 : 2);
      // 序号圆
      fillCircle(ctx, wx + 86, ry + 62, 26, selected ? P.accent : '#EEE8DB');
      text(ctx, `0${i + 1}`, wx + 86, ry + 64, {
        size: 22,
        weight: 800,
        family: FONT_MONO,
        color: selected ? '#FFFFFF' : '#7C7466',
        align: 'center',
        baseline: 'middle',
      });
      text(ctx, theme.rows[i], wx + 132, ry + 62, {
        size: 31,
        weight: 700,
        color: P.ink,
        baseline: 'middle',
        maxWidth: ww - 230,
        minSize: 22,
      });
      // 右箭头
      const ax = wx + ww - 70;
      const ay = ry + 62;
      polyline(ctx, [[ax - 7, ay - 11], [ax + 5, ay], [ax - 7, ay + 11]], selected ? P.accent : '#B5AC9B', 4);
      // 选中后的小对勾
      if (selected) {
        const ck = ramp(localStep, clickAt, 0.2, ease.outCubic);
        fillCircle(ctx, ax - 44, ay, 15 * ck, P.accent);
        polyline(ctx, [[ax - 51, ay], [ax - 46, ay + 5], [ax - 37, ay - 5]], '#FFFFFF', 4);
      }
      ctx.restore();
    }
    // 展开的详情预览：第一条被点开后出现
    if (clicked) {
      const ex = ramp(localStep, clickAt + 0.04, 0.26, ease.outCubic);
      const boxY = wy + 190 + 3 * 148 - 8;
      fillRoundRect(ctx, wx + 30, boxY + (1 - ex) * 18, ww - 60, 92, 22, '#FFFFFF');
      strokeRoundRect(ctx, wx + 30, boxY + (1 - ex) * 18, ww - 60, 92, 22, P.mint, 2.5);
      fillRoundRect(ctx, wx + 54, boxY + 20 + (1 - ex) * 18, 46, 46, 14, P.mint);
      polyline(ctx, [[wx + 66, boxY + 44 + (1 - ex) * 18], [wx + 75, boxY + 53 + (1 - ex) * 18], [wx + 90, boxY + 35 + (1 - ex) * 18]], '#FFFFFF', 5);
      text(ctx, theme.report ? '已定位到周报中的数字，准备回数据页核对' : '已定位到原文中的“小林周五交初稿”，准备回原文核对', wx + 116, boxY + 44 + (1 - ex) * 18, {
        size: 21,
        weight: 600,
        color: '#3D5A54',
        baseline: 'middle',
        maxWidth: ww - 170,
        minSize: 15,
      });
    }
    // 光标：点击第一条
    const curEnter = ramp(localStep, 0, 0.2, ease.outCubic);
    const curX = lerp(620, wx + ww - 150, tween2(localStep, 0.02, 0.16)) + 60;
    const curY = lerp(980, wy + 190 + 62, tween2(localStep, 0.02, 0.16)) + 16;
    const curOut = 1 - ramp(localStep, clickAt + 0.12, 0.18, ease.inCubic);
    drawCursor(ctx, curX, curY, bell(localStep, clickAt + 0.01, 0.08), curEnter * curOut);
  } else {
    // 原文 / 数据页核对
    const doc = theme.docLine;
    const cardY = wy + 190;
    fillRoundRect(ctx, wx + 30, cardY, ww - 60, 560, 26, '#FFFFFF');
    strokeRoundRect(ctx, wx + 30, cardY, ww - 60, 560, 26, P.line, 2);

    // 文档顶部小标签
    pill(ctx, theme.report ? '原始数据摘录' : '会议原文摘录', wx + 58, cardY + 46, {
      size: 18,
      family: FONT_SANS,
      weight: 700,
      bg: '#F1ECE0',
      fg: '#776F60',
      padX: 14,
      padY: 8,
    });

    if (theme.report) {
      // 数据版：三段数字依次核对
      const items = [
        { label: '本周新增', value: '12 单', unit: '' },
        { label: '转化率', value: '+18%', unit: '环比' },
        { label: '退货率', value: '-4%', unit: '环比' },
      ];
      const tokenCount = theme.three ? 3 : 2;
      for (let i = 0; i < tokenCount; i++) {
        const yy = cardY + 132 + i * 140;
        const on = ramp(t, HL_START + i * HL_GAP, 0.24, ease.outCubic);
        const active = t >= HL_START + i * HL_GAP && t < HL_START + (i + 1) * HL_GAP + 0.04;
        fillRoundRect(ctx, wx + 58, yy, ww - 116, 108, 20, on > 0 ? hexAlpha(P.mintSoft, 0.85 * on) : '#F8F5EE');
        if (on > 0) strokeRoundRect(ctx, wx + 58, yy, ww - 116, 108, 20, active ? P.mint : hexAlpha(P.mint, 0.4), active ? 3.5 : 2);
        text(ctx, items[i].label, wx + 86, yy + 54, {
          size: 27,
          weight: 700,
          color: '#5E584D',
          baseline: 'middle',
        });
        text(ctx, items[i].value, wx + ww - 86, yy + 54, {
          size: 50,
          weight: 800,
          family: FONT_MONO,
          color: on > 0 ? P.mint : P.ink,
          align: 'right',
          baseline: 'middle',
        });
        if (on > 0) {
          // 手绘下划线
          const uw = 190 * on;
          fillRoundRect(ctx, wx + ww - 86 - uw, yy + 88, uw, 6, 3, P.accent);
        }
      }
    } else {
      // 会议原文：两行正文 + 加粗的一句
      fillRoundRect(ctx, wx + 62, cardY + 98, ww - 180, 20, 10, '#EDE7DB');
      fillRoundRect(ctx, wx + 62, cardY + 136, ww - 240, 20, 10, '#EDE7DB');
      fillRoundRect(ctx, wx + 62, cardY + 174, ww - 150, 20, 10, '#EDE7DB');

      // 关键句
      fillRoundRect(ctx, wx + 50, cardY + 236, ww - 100, 252, 24, '#F8F4EA');
      strokeRoundRect(ctx, wx + 50, cardY + 236, ww - 100, 252, 24, '#E8E0CE', 2);
      // 依次核对“小林”与“周五”（或三个词）
      const tokens = theme.tokens;
      // 简化：一行显示所有词，逐词高亮
      // 自动缩到卡片内，避免长句贴边或溢出
      const suffix = tokens.length > 2 ? '。' : '交初稿。';
      const gap = 14;
      const maxLineW = ww - 170;
      const naturalW = (size) => {
        ctx.save();
        ctx.font = `800 ${size}px ${FONT_SANS}`;
        const w = tokens.reduce((sum, tk) => sum + ctx.measureText(tk).width, 0) + ctx.measureText(suffix).width + gap * (tokens.length - 1);
        ctx.restore();
        return w;
      };
      const lineSize = naturalW(74) > maxLineW ? Math.max(40, Math.floor((74 * maxLineW) / naturalW(74))) : 74;
      ctx.save();
      ctx.font = `800 ${lineSize}px ${FONT_SANS}`;
      const widths = tokens.map((tk) => ctx.measureText(tk).width);
      const wSuffix = ctx.measureText(suffix).width;
      const total = widths.reduce((a, b) => a + b, 0) + gap * (tokens.length - 1) + wSuffix;
      let xCur = wx + ww / 2 - total / 2;
      const baseY = cardY + 362;
      for (let i = 0; i < tokens.length; i++) {
        const tk = tokens[i];
        const hlStart = HL_START + i * HL_GAP;
        const on = ramp(t, hlStart, 0.22, ease.outCubic);
        const active = t >= hlStart && t < hlStart + HL_GAP + 0.04;
        const isLast = i === tokens.length - 1;
        if (on > 0) {
          fillRoundRect(ctx, xCur - 8, baseY - lineSize * 0.58, widths[i] + 16, lineSize * 1.16, 16, isLast ? hexAlpha(P.sun, 0.9 * on) : hexAlpha(P.accentSoft, on));
          if (isLast) strokeRoundRect(ctx, xCur - 8, baseY - lineSize * 0.58, widths[i] + 16, lineSize * 1.16, 16, P.accent, active ? 4 : 2.5);
        }
        text(ctx, tk, xCur, baseY + 4, {
          size: lineSize,
          weight: 800,
          color: P.ink,
          align: 'left',
          baseline: 'middle',
        });
        xCur += widths[i] + gap;
      }
      text(ctx, suffix, xCur, baseY + 4, {
        size: lineSize,
        weight: 800,
        color: P.ink,
        align: 'left',
        baseline: 'middle',
      });
      ctx.restore();

      // 顺序提示 1 → 2（或 1 → 2 → 3）
      for (let i = 0; i < tokens.length; i++) {
        const on = ramp(t, HL_START + i * HL_GAP, 0.22, ease.outCubic);
        const px = wx + 100 + i * 70;
        const py = cardY + 438;
        fillCircle(ctx, px, py, 19, on > 0 ? (i === tokens.length - 1 ? P.sun : P.accent) : '#E5DED0');
        text(ctx, `${i + 1}`, px, py + 2, {
          size: 20,
          weight: 800,
          family: FONT_MONO,
          color: on > 0 ? (i === tokens.length - 1 ? P.ink : '#FFFFFF') : '#A69D8C',
          align: 'center',
          baseline: 'middle',
        });
        if (i < tokens.length - 1) line(ctx, px + 26, py, px + 44, py, '#CFC6B5', 3);
      }
    }

    // 核对完成的徽章
    const done = ramp(t, DONE_AT, 0.22, ease.outCubic);
    if (done > 0) {
      const badgeY = wy + 790;
      fillRoundRect(ctx, wx + 30, badgeY + (1 - done) * 16, ww - 60, 86, 24, P.ink);
      fillCircle(ctx, wx + 80, badgeY + 43 + (1 - done) * 16, 20, P.mint);
      polyline(ctx, [[wx + 70, badgeY + 43 + (1 - done) * 16], [wx + 78, badgeY + 51 + (1 - done) * 16], [wx + 91, badgeY + 35 + (1 - done) * 16]], '#FFFFFF', 5);
      text(ctx, theme.report ? '三处数字已核对完成' : '人名与日期已核对完成', wx + 118, badgeY + 44 + (1 - done) * 16, {
        size: 28,
        weight: 700,
        color: '#F5EFE3',
        baseline: 'middle',
      });
    }

    // 光标：移动指向每个核对词（会议模式用近似坐标；数据模式按行）
    if (!theme.report) {
      const n = theme.tokens.length;
      const first = HL_START - 0.16;
      const span = (n - 1) * HL_GAP;
      const pos = clamp((t - first) / Math.max(0.01, span + 0.22), 0, 1);
      const seg = pos * (n - 1);
      const idx = Math.min(n - 1, Math.floor(seg));
      const frac = seg - idx;
      const startX = idx === 0 ? 600 : wx + 150 + (idx - 1) * 170;
      const targetX = wx + 150 + idx * 170;
      const cx = lerp(600, wx + 170 + (n - 1) * 170 * 0.98, tween2(t, first, first + span + 0.2)) + Math.sin(t * 2) * 2;
      const cy = cardY + 356 + Math.sin(t * 1.6) * 6;
      const alpha = ramp(t, first, 0.16, ease.outCubic);
      drawCursor(ctx, cx, cy, bell(t, HL_START + idx * HL_GAP + 0.02, 0.07), alpha);
    } else {
      const first = HL_START - 0.2;
      const n = theme.tokens.length;
      const cx = wx + ww - 150;
      const seg = clamp((t - first) / 0.3, 0, n - 1);
      const cy0 = cardY + 186;
      const cy = cy0 + seg * 140;
      drawCursor(ctx, cx, cy, bell(t, HL_START + Math.round(seg) * HL_GAP + 0.01, 0.07), ramp(t, first, 0.16, ease.outCubic));
    }
  }

  // 底部的连续口播条
  drawVoiceBar(ctx, t, theme, 34, 1048, 652, theme.report ? '口播不断：核对本周新增、转化率和退货率' : '口播不断：看第一条待办，回到原文核对名字和日期');

  // 底部收尾句
  const tail = ramp(t, DONE_AT + 0.1, 0.3, ease.outCubic);
  if (tail > 0) {
    ctx.save();
    ctx.globalAlpha = tail;
    text(ctx, '观点先说，画面跟着话走', 360, 1152, {
      size: 30,
      weight: 800,
      color: P.ink,
      align: 'center',
      baseline: 'middle',
    });
    text(ctx, '没有多余寒暄，每一切都落在信息上', 360, 1194, {
      size: 22,
      weight: 600,
      color: '#7B7365',
      align: 'center',
      baseline: 'middle',
    });
    ctx.restore();
  }
}

function tween2(v, a, b) {
  if (b <= a) return v >= b ? 1 : 0;
  return clamp((v - a) / (b - a));
}

export function draw(ctx, t, width, height, params) {
  const theme = makeTheme(params || {});
  const time = clamp(Number(t) || 0, 0, DURATION);
  const sx = width / 720;
  const sy = height / 1280;

  ctx.save();
  ctx.fillStyle = '#10161A';
  ctx.fillRect(0, 0, width, height);
  ctx.scale(sx, sy);
  ctx.beginPath();
  ctx.rect(0, 0, 720, 1280);
  ctx.clip();

  if (time < 0.95) {
    drawBefore(ctx, time, theme);
  } else if (time < CUT_VIEW) {
    drawAfterOpening(ctx, time, theme);
  } else if (time < CUT_DOC) {
    drawAppChrome(ctx, theme, time, 1, time - CUT_VIEW);
  } else {
    drawAppChrome(ctx, theme, time, 2, time - CUT_DOC);
    // 进入文档页时的极短闪动
    const sinceCut = time - CUT_DOC;
    if (sinceCut < 0.09) {
      ctx.fillStyle = `rgba(255,252,244,${0.3 * (1 - sinceCut / 0.09)})`;
      ctx.fillRect(0, 0, 720, 1280);
    }
  }
  ctx.restore();
}
