import {
  clamp,
  ease,
  ramp,
  tween,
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
  polygon,
  linearGradient,
  radialGradient,
  measure,
  fitSize,
  text,
  wrapLines,
  hexAlpha,
  pill,
  spark,
  drawDotGrid,
  drawVignette,
  roundRectPath,
} from '../../shared/draw.mjs';

/**
 * 抽象概念同屏对照
 * 0–1.15s   只提问，画面中央一个问号。
 * 1.15–2.15 单独亮出两句话里的共同词。
 * 2.15–3.45 例句 A 入卡，读到区分线索时给后半句加下划线。
 * 3.45–4.65 例句 B 入卡，两句同屏保留，同样标注区分线索。
 * 4.65–6.2  解释最后出现，两句字卡保持到结尾。
 */
export const DURATION = 6.2;

const DEFAULT_PARAMS = {
  口播: '讲解 AI 对话中“上下文”的口播',
  问题: '跟 AI 聊天，什么叫上下文？',
  例句一: '把苹果切成片。',
  例句二: '我在看苹果发布会。',
  解释: '一句话里，一个词前后的内容就是它的上下文。',
};

const T_QUESTION = 0;
const T_SHARED = 1.15;
const T_EX1 = 2.15;
const T_EX2 = 3.45;
const T_EXPLAIN = 4.65;
const CUE_A = 2.78;
const CUE_B = 4.06;

const STRIP_RE = /[，。！？、；：,.!?;:""''「」『』“”‘’（）()\s]/g;

function stripPunct(s) {
  return String(s || '').replace(STRIP_RE, '');
}

/** 找两句话里最长的公共连续词（至少 2 个字）。 */
function longestCommonSubstring(a, b) {
  const x = Array.from(stripPunct(a));
  const y = Array.from(stripPunct(b));
  let best = '';
  let dp = new Array(y.length + 1).fill(0);
  for (let i = 1; i <= x.length; i++) {
    const next = new Array(y.length + 1).fill(0);
    for (let j = 1; j <= y.length; j++) {
      if (x[i - 1] === y[j - 1]) {
        next[j] = dp[j - 1] + 1;
        if (next[j] > best.length) best = x.slice(i - next[j], i).join('');
      }
    }
    dp = next;
  }
  return best;
}

function makeTheme(params) {
  const talk = pickText(params, '口播', DEFAULT_PARAMS.口播);
  const question = pickText(params, '问题', DEFAULT_PARAMS.问题);
  const ex1 = pickText(params, '例句一', DEFAULT_PARAMS.例句一);
  const ex2 = pickText(params, '例句二', DEFAULT_PARAMS.例句二);
  const explain = pickText(params, '解释', DEFAULT_PARAMS.解释);

  let shared = longestCommonSubstring(ex1, ex2);
  if (shared.length < 2) {
    const quoted = /[“"「]([^”"」]{2,6})[”"」]/.exec(question);
    shared = quoted ? quoted[1] : Array.from(stripPunct(ex1)).slice(0, 2).join('');
  }

  const idx = ex1.indexOf(shared);
  const before = idx >= 0 ? ex1.slice(0, idx) : '';
  const after = idx >= 0 ? ex1.slice(idx + shared.length) : ex1;
  const idx2 = ex2.indexOf(shared);
  const before2 = idx2 >= 0 ? ex2.slice(0, idx2) : '';
  const after2 = idx2 >= 0 ? ex2.slice(idx2 + shared.length) : ex2;

  const sceneA = hasAny(`${ex1} ${after}`, ['粥', '熬', '煮', '汤', '杯', '饮品'])
    ? 'bowl'
    : hasAny(`${ex1} ${after}`, ['切', '片', '水果', '苹果', '橙', '梨', '瓜'])
      ? 'fruit'
      : 'blocks';
  const sceneB = hasAny(`${ex2} ${after2}`, ['车', '驾驶', '路'])
    ? 'car'
    : hasAny(`${ex2} ${after2}`, ['发布', '看', '舞台', '演', '直播', '展'])
      ? 'stage'
      : 'blocks';

  const tagA = sceneA === 'bowl' ? '粮食' : sceneA === 'fruit' ? '水果' : '字面义';
  const tagB = sceneB === 'car' ? '汽车' : sceneB === 'stage' ? '发布会' : '另一义';

  let keyword = ['前后的内容', '落在哪句话里', '跟着那句话走', '口径'].find((k) => explain.includes(k)) || '';

  // 换一组例句（非“苹果”例句）时换成冷调蓝绿板式，A/B 两组色对调，视觉差异更明显
  const coolBoard = shared !== '苹果';
  const palette = coolBoard
    ? {
        board: '#E7F0EE',
        card: '#FFFFFF',
        ink: '#121B22',
        muted: '#5E7378',
        line: '#D3E2DF',
        accentA: '#14776B',
        softA: '#D3EFE8',
        accentB: '#D9542B',
        softB: '#FBE2D5',
        sun: '#FFD45C',
        dark: '#12202A',
        cream: '#F5F1E6',
      }
    : {
        board: '#F3EEE3',
        card: '#FFFDF8',
        ink: '#171A20',
        muted: '#7D7466',
        line: '#E3DBCB',
        accentA: '#E8502A',
        softA: '#FBE2D6',
        accentB: '#14776B',
        softB: '#D8EEE8',
        sun: '#F6C84C',
        dark: '#14171D',
        cream: '#F7F1E5',
      };

  return {
    talk,
    question,
    ex1,
    ex2,
    explain,
    shared,
    before,
    after,
    before2,
    after2,
    sceneA,
    sceneB,
    tagA,
    tagB,
    keyword,
    palette,
  };
}

/* ----------------------------- 小场景插画 ----------------------------- */

function drawSceneFruit(ctx, cx, cy, p, t) {
  const r = 54;
  // 盘子
  fillEllipse(ctx, cx, cy + 62, 82, 16, 'rgba(0,0,0,0.1)');
  fillEllipse(ctx, cx, cy + 52, 78, 22, '#F1E7D2');
  strokeEllipse(ctx, cx, cy + 52, 78, 22, '#D9C9A9', 2.5);
  // 半个苹果（剖面）
  ctx.save();
  ctx.translate(cx - 18 - p * 8, cy + 4);
  ctx.rotate(-0.12);
  fillCircle(ctx, 0, 0, r, '#E14B32');
  fillCircle(ctx, 4, 2, r * 0.82, '#FFF2D4');
  fillEllipse(ctx, 0, 2, r * 0.2, r * 0.3, '#F4D79E');
  fillEllipse(ctx, -10, -6, 5, 9, '#5A3520', 0.4);
  fillEllipse(ctx, 10, -6, 5, 9, '#5A3520', -0.4);
  line(ctx, 0, -r * 0.98, 6, -r * 1.22, '#6B4226', 6);
  ctx.restore();
  // 被切下的两片，随 cue 进度分开
  for (let i = 0; i < 2; i++) {
    const off = 26 + p * (22 + i * 22);
    const sx = cx + off + i * 6;
    const sy = cy + 22 + i * 16 - Math.sin(p * Math.PI) * 8 * (i + 1) * 0.4;
    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(0.55 + i * 0.18 + p * 0.2);
    ctx.beginPath();
    ctx.ellipse(0, 0, 34 - i * 5, 15 - i * 2, 0, Math.PI, Math.PI * 2);
    ctx.closePath();
    ctx.fillStyle = '#E14B32';
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(0, -3, 28 - i * 5, 11 - i * 2, 0, Math.PI, Math.PI * 2);
    ctx.closePath();
    ctx.fillStyle = '#FFF2D4';
    ctx.fill();
    ctx.restore();
  }
  // 小刀
  ctx.save();
  ctx.translate(cx + 12, cy - 6);
  ctx.rotate(0.65);
  fillRoundRect(ctx, -6, -58, 12, 68, 4, '#C9D2DB');
  polygon(ctx, [[0, -58], [22, -44], [0, -30]], '#E6EDF3');
  fillRoundRect(ctx, -8, 10, 16, 44, 8, '#3C4652');
  ctx.restore();
}

function drawSceneBowl(ctx, cx, cy, p, t) {
  // 蒸汽
  for (let i = 0; i < 3; i++) {
    const ph = (t * 0.6 + i * 0.4) % 1;
    ctx.save();
    ctx.globalAlpha = (1 - ph) * 0.8;
    ctx.strokeStyle = '#C19B68';
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    const sx = cx - 32 + i * 32;
    const sy = cy - 34 - ph * 46;
    ctx.moveTo(sx, sy);
    ctx.quadraticCurveTo(sx + 12, sy - 12, sx, sy - 24);
    ctx.stroke();
    ctx.restore();
  }
  // 碗身
  ctx.beginPath();
  ctx.moveTo(cx - 74, cy + 4);
  ctx.quadraticCurveTo(cx - 66, cy + 62, cx, cy + 66);
  ctx.quadraticCurveTo(cx + 66, cy + 62, cx + 74, cy + 4);
  ctx.closePath();
  ctx.fillStyle = '#2B7C74';
  ctx.fill();
  // 碗口
  fillEllipse(ctx, cx, cy + 4, 76, 22, '#F4E8D0');
  fillEllipse(ctx, cx, cy + 6, 66, 16, '#E8B85C');
  for (let i = 0; i < 9; i++) {
    fillCircle(ctx, cx - 46 + ((i * 23 + p * 10) % 96), cy + 2 + Math.sin(i * 1.8) * 8, 4.5, '#F7E4AE');
  }
  // 勺柄
  ctx.save();
  ctx.translate(cx + 44, cy + 2);
  ctx.rotate(0.55 - p * 0.12);
  fillRoundRect(ctx, -7, -80, 14, 90, 7, '#C58B4C');
  ctx.restore();
  // 小碗底托
  fillRoundRect(ctx, cx - 34, cy + 62, 68, 12, 6, '#1C5B55');
}

function drawSceneStage(ctx, cx, cy, p, t) {
  // 舞台幕布 + 大屏
  fillRoundRect(ctx, cx - 84, cy - 58, 168, 118, 16, '#1D2430');
  fillRoundRect(ctx, cx - 72, cy - 46, 144, 84, 10, '#2F87A0');
  ctx.save();
  ctx.globalAlpha = 0.25;
  fillCircle(ctx, cx, cy - 4, 42, '#FFFFFF');
  ctx.restore();
  polygon(ctx, [[cx - 16, cy - 30], [cx - 16, cy + 18], [cx + 24, cy - 6]], '#FFF6E2');
  // 舞台灯光
  for (let i = 0; i < 2; i++) {
    const dir = i === 0 ? -1 : 1;
    ctx.save();
    ctx.globalAlpha = 0.2 + 0.08 * Math.sin(t * 2 + i);
    polygon(
      ctx,
      [
        [cx + dir * 60, cy - 60],
        [cx + dir * 14, cy - 52],
        [cx + dir * 96, cy + 66],
        [cx + dir * 128, cy + 50],
      ],
      '#F6C84C',
    );
    ctx.restore();
  }
  // 小底座与人物剪影（舞台演讲）
  fillRoundRect(ctx, cx - 96, cy + 58, 192, 16, 8, '#171A20');
  fillCircle(ctx, cx - 48 + p * 12, cy + 40, 10, '#171A20');
  fillRoundRect(ctx, cx - 58 + p * 12, cy + 48, 20, 22, 6, '#171A20');
}

function drawSceneCar(ctx, cx, cy, p, t) {
  // 道路
  fillRoundRect(ctx, cx - 96, cy + 46, 192, 12, 6, '#C5BBA9');
  for (let i = 0; i < 4; i++) {
    fillRoundRect(ctx, cx - 90 + ((i * 54 + p * 24) % 192), cy + 50, 28, 4, 2, '#FFFDF8');
  }
  // 车身
  fillRoundRect(ctx, cx - 74, cy + 2, 148, 44, 18, '#1C6172');
  ctx.beginPath();
  ctx.moveTo(cx - 44, cy + 6);
  ctx.quadraticCurveTo(cx - 28, cy - 36, cx + 16, cy - 36);
  ctx.quadraticCurveTo(cx + 42, cy - 34, cx + 54, cy + 6);
  ctx.closePath();
  ctx.fillStyle = '#1C6172';
  ctx.fill();
  polygon(ctx, [[cx - 26, cy - 30], [cx + 12, cy - 30], [cx + 34, cy - 2], [cx - 34, cy - 2]], '#D9F0F1');
  // 车窗分隔
  line(ctx, cx + 2, cy - 32, cx + 2, cy - 2, '#1C6172', 4);
  // 车轮
  fillCircle(ctx, cx - 40, cy + 46, 17, '#171A20');
  fillCircle(ctx, cx - 40, cy + 46, 7, '#D9D2C4');
  fillCircle(ctx, cx + 44, cy + 46, 17, '#171A20');
  fillCircle(ctx, cx + 44, cy + 46, 7, '#D9D2C4');
  // 车灯
  fillRoundRect(ctx, cx + 58, cy + 12, 12, 9, 4, '#F6C84C');
}

function drawSceneBlocks(ctx, cx, cy, p, t, colorA, colorB) {
  fillRoundRect(ctx, cx - 66, cy - 44, 52, 84, 12, colorA);
  fillRoundRect(ctx, cx + 12, cy - 28, 54, 68, 12, colorB);
  line(ctx, cx - 6, cy - 4, cx + 6, cy - 4, '#171A20', 4);
}

/* ----------------------------- 顶部步骤点 ----------------------------- */

function stepIndex(t) {
  if (t < T_SHARED) return 0;
  if (t < T_EX1) return 1;
  if (t < T_EX2) return 2;
  if (t < T_EXPLAIN) return 3;
  return 4;
}

function drawSteps(ctx, t, theme) {
  const P = theme.palette;
  const active = stepIndex(t);
  const labels = ['提问', '共同词', '例句 A', '例句 B', '解释'];
  ctx.save();
  for (let i = 0; i < 5; i++) {
    const on = i === active;
    const done = i < active;
    const x = 660 - (4 - i) * 62;
    fillRoundRect(ctx, x, 48, on ? 50 : 20, 8, 4, on ? P.accentA : done ? P.ink : 'rgba(23,26,32,0.18)');
  }
  text(ctx, `0${active + 1} · ${labels[active]}`, 688, 86, {
    size: 18,
    weight: 700,
    family: FONT_MONO,
    color: P.muted,
    align: 'right',
    baseline: 'middle',
  });
  ctx.restore();
}

/* ----------------------------- 各阶段 ----------------------------- */

function drawQuestionPhase(ctx, t, theme) {
  const P = theme.palette;
  ctx.fillStyle = linearGradient(ctx, 0, 0, 0, 1280, [
    [0, '#15181F'],
    [0.6, '#1B2029'],
    [1, '#12151B'],
  ]);
  ctx.fillRect(0, 0, 720, 1280);
  drawDotGrid(ctx, 720, 1280, 46, 'rgba(247,241,229,0.06)', 1.4, 12, 10);

  const pop = ramp(t, 0, 0.34, ease.outCubic);
  const qPulse = 0.5 + 0.5 * Math.sin(t * 5.4);

  // 中央问答图形：一个带问号的对话气泡
  ctx.save();
  ctx.translate(360, 470);
  ctx.scale(0.86 + pop * 0.14, 0.86 + pop * 0.14);
  ctx.globalAlpha = pop;
  // 外圈波纹
  strokeCircle(ctx, 0, 0, 186 + qPulse * 14, hexAlpha(P.accentA, 0.24), 3);
  strokeCircle(ctx, 0, 0, 152, hexAlpha(P.cream, 0.14), 2);
  // 气泡
  fillRoundRect(ctx, -132, -112, 264, 204, 54, P.sun);
  polygon(ctx, [[-50, 86], [-78, 148], [-4, 92]], P.sun);
  text(ctx, '？', 0, -12, {
    size: 136,
    weight: 800,
    color: P.dark,
    align: 'center',
    baseline: 'middle',
  });
  // 两侧小对话点
  fillCircle(ctx, -210, -80, 9, hexAlpha(P.accentB, 0.9));
  fillCircle(ctx, 214, 70, 7, hexAlpha(P.accentA, 0.9));
  fillCircle(ctx, 192, -128, 5, hexAlpha(P.sun, 0.8));
  ctx.restore();

  // 问题文字：两行，自动缩放
  const size = 64;
  const lines = wrapLines(ctx, theme.question, 620, size, 800);
  const startY = 730 - (lines.length - 1) * 42;
  lines.forEach((ln, i) => {
    const up = ramp(t, 0.06 + i * 0.07, 0.3, ease.outCubic);
    text(ctx, ln, 360, startY + i * 86 + (1 - up) * 26, {
      size,
      weight: 800,
      color: P.cream,
      align: 'center',
      baseline: 'middle',
      alpha: up,
      maxWidth: 640,
    });
  });

  pill(ctx, `0${'1'} · 只提问`, 360, 1148, {
    size: 20,
    family: FONT_SANS,
    weight: 700,
    bg: 'rgba(247,241,229,0.1)',
    fg: 'rgba(247,241,229,0.72)',
    align: 'center',
    padX: 18,
    padY: 11,
  });
  drawVignette(ctx, 720, 1280, 0.44, '#030507');
}

function drawSharedPhase(ctx, t, theme) {
  const P = theme.palette;
  const local = t - T_SHARED;
  ctx.fillStyle = linearGradient(ctx, 0, 0, 0, 1280, [
    [0, '#15181F'],
    [0.6, '#1B2029'],
    [1, '#12151B'],
  ]);
  ctx.fillRect(0, 0, 720, 1280);
  drawDotGrid(ctx, 720, 1280, 46, 'rgba(247,241,229,0.06)', 1.4, 12, 10);
  drawSteps(ctx, t, theme);

  // 顶部问题缩成小标题
  text(ctx, theme.question, 40, 72, {
    size: 27,
    weight: 700,
    color: 'rgba(247,241,229,0.8)',
    baseline: 'middle',
    maxWidth: 520,
    minSize: 18,
  });

  const pop = ramp(local, 0, 0.26, ease.outBack);
  const wordSize = Math.min(200, 560 / Math.max(1, Array.from(theme.shared).length) / 1.02);
  // 大词居中，像被拎出来的词块
  ctx.save();
  ctx.translate(360, 520);
  ctx.scale(0.8 + pop * 0.2, 0.8 + pop * 0.2);
  ctx.globalAlpha = clamp(pop * 1.4);
  // 色块底
  const ws = measure(ctx, theme.shared, wordSize, 800);
  fillRoundRect(ctx, -ws / 2 - 40, -wordSize * 0.78, ws + 80, wordSize * 1.42, 40, 'rgba(246,200,76,0.16)');
  strokeRoundRect(ctx, -ws / 2 - 40, -wordSize * 0.78, ws + 80, wordSize * 1.42, 40, hexAlpha(P.sun, 0.6), 3);
  text(ctx, theme.shared, 0, 0, {
    size: wordSize,
    weight: 800,
    color: P.sun,
    align: 'center',
    baseline: 'middle',
  });
  // 引号装饰
  text(ctx, '“', -ws / 2 - 76, -wordSize * 0.36, {
    size: 100,
    weight: 800,
    color: hexAlpha(P.cream, 0.35),
    align: 'center',
    baseline: 'middle',
  });
  text(ctx, '”', ws / 2 + 76, wordSize * 0.24, {
    size: 100,
    weight: 800,
    color: hexAlpha(P.cream, 0.35),
    align: 'center',
    baseline: 'middle',
  });
  ctx.restore();

  // 提示：两句话里都有它
  const hintP = ramp(local, 0.25, 0.35, ease.outCubic);
  ctx.save();
  ctx.globalAlpha = hintP;
  text(ctx, '两句话里，出现了同一个词', 360, 808, {
    size: 34,
    weight: 700,
    color: P.cream,
    align: 'center',
    baseline: 'middle',
  });
  text(ctx, '它到底在指什么？', 360, 864, {
    size: 26,
    weight: 600,
    color: 'rgba(247,241,229,0.6)',
    align: 'center',
    baseline: 'middle',
  });
  // 两条虚线分别指向未来上下两张卡片
  ctx.setLineDash([8, 10]);
  line(ctx, 360, 700, 360, 760, hexAlpha(P.sun, 0.5), 3);
  ctx.setLineDash([]);
  ctx.restore();
  drawVignette(ctx, 720, 1280, 0.42, '#030507');
}

/* ----------------------------- 对照板 ----------------------------- */

function drawBoardBg(ctx, t, theme) {
  const P = theme.palette;
  ctx.fillStyle = P.board;
  ctx.fillRect(0, 0, 720, 1280);
  drawDotGrid(ctx, 720, 1280, 46, 'rgba(23,26,32,0.055)', 1.4, 10, 10);
  // 顶部标题栏
  pill(ctx, '提问', 40, 56, {
    size: 19,
    family: FONT_SANS,
    weight: 800,
    bg: P.ink,
    fg: P.cream,
    padX: 15,
    padY: 9,
  });
  text(ctx, theme.question, 128, 57, {
    size: 27,
    weight: 800,
    color: P.ink,
    baseline: 'middle',
    maxWidth: 430,
    minSize: 18,
  });
  // 右上进度点由 drawSteps 统一绘制，这里只保留标题栏底线
  line(ctx, 36, 104, 684, 104, 'rgba(23,26,32,0.1)', 2);
}

function drawSharedToken(ctx, txt, x, y, size, opts = {}) {
  const { color = '#E8502A', soft = '#FBE2D6', alpha = 1, pulse = 0, align = 'left' } = opts;
  const w = measure(ctx, txt, size, 800);
  const left = align === 'center' ? x - w / 2 : x;
  ctx.save();
  ctx.globalAlpha *= alpha;
  fillRoundRect(ctx, left - 8, y - size * 0.56, w + 16, size * 1.12, 14, soft);
  if (pulse > 0.01) {
    strokeRoundRect(ctx, left - 8, y - size * 0.56, w + 16, size * 1.12, 14, hexAlpha(color, 0.85 * pulse), 4);
  }
  text(ctx, txt, left, y + 3, {
    size,
    weight: 800,
    color,
    align: 'left',
    baseline: 'middle',
  });
  ctx.restore();
  return { left, w };
}

function drawExampleCard(ctx, t, theme, cfg) {
  const P = theme.palette;
  const {
    x,
    y,
    w,
    h,
    label,
    tag,
    before,
    shared,
    after,
    color,
    soft,
    appearAt,
    cueAt,
    scene,
    sceneP,
    isLast,
  } = cfg;
  const appear = ramp(t, appearAt, 0.32, ease.outCubic);
  if (appear <= 0.001) return null;
  const cueP = ramp(t, cueAt, 0.3, ease.outCubic);
  const underlineP = ramp(t, cueAt, 0.34, ease.outCubic);
  const pulse = bell(t, T_EXPLAIN + 0.06 + (isLast ? 0.12 : 0), 0.22);

  ctx.save();
  ctx.globalAlpha = appear;
  ctx.translate(0, (1 - appear) * 34);

  // 卡片阴影 + 底板
  fillRoundRect(ctx, x + 6, y + 10, w, h, 30, 'rgba(23,26,32,0.07)');
  fillRoundRect(ctx, x, y, w, h, 30, P.card);
  strokeRoundRect(ctx, x, y, w, h, 30, cueP > 0 ? hexAlpha(color, 0.45 + 0.4 * cueP) : P.line, 2.5);
  // 左侧色条
  fillRoundRect(ctx, x, y + 34, 8, h - 68, 4, color);

  // 标题行
  pill(ctx, label, x + 38, y + 46, {
    size: 19,
    family: FONT_MONO,
    weight: 800,
    bg: color,
    fg: '#FFFFFF',
    padX: 14,
    padY: 8,
  });
  pill(ctx, tag, x + w - 34, y + 46, {
    size: 19,
    family: FONT_SANS,
    weight: 800,
    bg: soft,
    fg: color,
    align: 'right',
    padX: 15,
    padY: 8,
  });

  // 句子：第一行“前半 + 共同词”，第二行“区分线索”
  const textX = x + 44;
  const maxTextW = w - 44 - 210;
  const line1W = measure(ctx, before, 48, 800) + measure(ctx, shared, 48, 800);
  const line2W = measure(ctx, after, 48, 800);
  let size = 50;
  if (line1W > maxTextW) size = Math.min(size, (size * maxTextW) / line1W);
  if (line2W > maxTextW) size = Math.min(size, (size * maxTextW) / line2W);
  size = Math.max(26, size);

  const line1Y = y + h * 0.42;
  const line2Y = y + h * 0.63;

  // 第一行
  let cursor = textX;
  if (before) {
    const wb = text(ctx, before, cursor, line1Y, {
      size,
      weight: 800,
      color: P.ink,
      baseline: 'middle',
    });
    cursor += wb;
  }
  const token = drawSharedToken(ctx, shared, cursor, line1Y, size, {
    color,
    soft,
    pulse: Math.max(pulse, 0.25 * ramp(t, appearAt, 0.3)),
  });

  // 第二行：区分线索 + 下划线
  const afterSize = size;
  text(ctx, after, textX, line2Y, {
    size: afterSize,
    weight: 800,
    color: cueP > 0 ? color : P.ink,
    baseline: 'middle',
  });
  const aw = measure(ctx, after, afterSize, 800);
  if (underlineP > 0) {
    // 手绘感的高亮下划线：先画粗底线，再画一条细线
    const uw = Math.min(aw, maxTextW) * underlineP;
    fillRoundRect(ctx, textX - 4, line2Y + afterSize * 0.46, uw + 8, 14, 7, hexAlpha(soft, 0.95));
    fillRoundRect(ctx, textX - 2, line2Y + afterSize * 0.5, uw + 4, 5, 2.5, color);
    // 右侧小圆点标记
    if (underlineP > 0.7) {
      const q = (underlineP - 0.7) / 0.3;
      fillCircle(ctx, textX + aw + 22, line2Y - 2, 8 * q, color);
    }
  }

  // 右侧插画框
  const ix = x + w - 188;
  const iy = y + h * 0.34;
  const iw = 158;
  const ih = h * 0.58;
  fillRoundRect(ctx, ix, iy, iw, ih, 24, hexAlpha(soft, 0.7));
  ctx.save();
  ctx.beginPath();
  roundRectPath(ctx, ix, iy, iw, ih, 24);
  ctx.clip();
  const cx = ix + iw / 2;
  const cy = iy + ih / 2 + 6;
  if (scene === 'fruit') drawSceneFruit(ctx, cx, cy, sceneP, t);
  else if (scene === 'bowl') drawSceneBowl(ctx, cx, cy, sceneP, t);
  else if (scene === 'stage') drawSceneStage(ctx, cx, cy, sceneP, t);
  else if (scene === 'car') drawSceneCar(ctx, cx, cy, sceneP, t);
  else drawSceneBlocks(ctx, cx, cy, sceneP, t, P.accentA, P.accentB);
  ctx.restore();

  // 关键词替换小演示：读到时在插画框角上闪一下
  if (cueP > 0.02) {
    ctx.save();
    ctx.globalAlpha = 0.35 * cueP * (0.6 + 0.4 * Math.sin(t * 6));
    fillCircle(ctx, ix + 20, iy + 20, 8, color);
    ctx.restore();
  }
  ctx.restore();

  return { token, textX, line1Y, afterSize, aw };
}

function drawExplanation(ctx, t, theme) {
  const P = theme.palette;
  const a = ramp(t, T_EXPLAIN, 0.36, ease.outCubic);
  if (a <= 0.001) return;
  const x = 34;
  const y = 894;
  const w = 652;
  const h = 326;
  ctx.save();
  ctx.globalAlpha = a;
  ctx.translate(0, (1 - a) * 34);

  fillRoundRect(ctx, x, y, w, h, 32, P.dark);
  // 顶部珊瑚色细条
  fillRoundRect(ctx, x + 34, y + 34, 6, 34, 3, P.accentA);
  text(ctx, '解释 · 同屏对照', x + 52, y + 52, {
    size: 22,
    weight: 800,
    color: P.sun,
    baseline: 'middle',
  });
  text(ctx, '听完解释前，先看两句差在哪', x + w - 34, y + 52, {
    size: 18,
    weight: 600,
    color: 'rgba(247,241,229,0.55)',
    align: 'right',
    baseline: 'middle',
  });

  // 解释正文，关键词用黄色突出
  const exSize = 38;
  const maxW = w - 76;
  const lines = [];
  if (theme.keyword && theme.explain.includes(theme.keyword)) {
    const [pre, post] = theme.explain.split(theme.keyword);
    const fullLines = wrapLines(ctx, theme.explain, maxW, exSize, 700);
    // 按整段折行后逐行重画，并在行内定位关键词高亮
    let consumed = 0;
    for (const ln of fullLines) {
      const start = consumed;
      consumed += ln.length;
      const kwStart = theme.explain.indexOf(theme.keyword);
      const kwEnd = kwStart + theme.keyword.length;
      if (kwEnd > start && kwStart < consumed) {
        // 当前行包含关键词：拆成前后两段绘制
        const localStart = Math.max(0, kwStart - start);
        const localEnd = Math.min(ln.length, kwEnd - start);
        const a1 = ln.slice(0, localStart);
        const a2 = ln.slice(localStart, localEnd);
        const a3 = ln.slice(localEnd);
        let cx = x + 38;
        const yy = y + 108 + lines.length * 58;
        if (a1) cx += text(ctx, a1, cx, yy, { size: exSize, weight: 700, color: P.cream, baseline: 'middle' });
        if (a2) {
          cx += text(ctx, a2, cx, yy, { size: exSize, weight: 800, color: P.sun, baseline: 'middle' });
          const w2 = measure(ctx, a2, exSize, 800);
          fillRoundRect(ctx, cx - w2 - 2, yy + exSize * 0.56, w2, 5, 2.5, P.accentA);
        }
        if (a3) text(ctx, a3, cx, yy, { size: exSize, weight: 700, color: P.cream, baseline: 'middle' });
      } else {
        const yy = y + 108 + lines.length * 58;
        text(ctx, ln, x + 38, yy, { size: exSize, weight: 700, color: P.cream, baseline: 'middle' });
      }
      lines.push(ln);
    }
  } else {
    const fullLines = wrapLines(ctx, theme.explain, maxW, exSize, 700);
    fullLines.forEach((ln, i) => {
      text(ctx, ln, x + 38, y + 108 + i * 58, { size: exSize, weight: 700, color: P.cream, baseline: 'middle' });
      lines.push(ln);
    });
  }

  // 底部结构图：前面的内容 + [共同词] + 后面的内容 = 不同意思
  const dy = y + h - 58;
  const chipH = 52;
  const chipY = dy - chipH / 2;
  // 前块
  fillRoundRect(ctx, x + 38, chipY, 152, chipH, 14, 'rgba(247,241,229,0.1)');
  text(ctx, '前面的内容', x + 38 + 76, dy + 1, {
    size: 22,
    weight: 700,
    color: 'rgba(247,241,229,0.8)',
    align: 'center',
    baseline: 'middle',
  });
  text(ctx, '+', x + 208, dy + 1, { size: 26, weight: 800, color: 'rgba(247,241,229,0.45)', align: 'center', baseline: 'middle' });
  // 中块：共同词
  const midW = Math.max(84, measure(ctx, theme.shared, 28, 800) + 36);
  fillRoundRect(ctx, x + 228, chipY, midW, chipH, 14, P.sun);
  text(ctx, theme.shared, x + 228 + midW / 2, dy + 1, {
    size: 28,
    weight: 800,
    color: P.dark,
    align: 'center',
    baseline: 'middle',
  });
  text(ctx, '+', x + 244 + midW, dy + 1, { size: 26, weight: 800, color: 'rgba(247,241,229,0.45)', align: 'center', baseline: 'middle' });
  // 后块
  const postX = x + 264 + midW;
  const postW = x + w - 38 - postX;
  fillRoundRect(ctx, postX, chipY, postW, chipH, 14, 'rgba(247,241,229,0.1)');
  text(ctx, '后面的内容', postX + postW / 2, dy + 1, {
    size: 22,
    weight: 700,
    color: 'rgba(247,241,229,0.8)',
    align: 'center',
    baseline: 'middle',
  });
  // 换一个搭配 → 换成另一种意思 的小注
  ctx.restore();
}

function drawBoard(ctx, t, theme) {
  drawBoardBg(ctx, t, theme);
  drawSteps(ctx, t, theme);

  const ex2Appear = ramp(t, T_EX2, 0.32, ease.outCubic);
  // 两张卡在解释出现后略微上收，给底部腾出空间
  const shift = ex2Appear * 0 + ramp(t, T_EXPLAIN, 0.36, ease.outCubic) * 0;
  // 固定布局：A 158–488，B 508–838，解释 894–1220
  const cardA = drawExampleCard(ctx, t, theme, {
    x: 34,
    y: 130,
    w: 652,
    h: 344,
    label: '例句 A',
    tag: theme.tagA,
    before: theme.before,
    shared: theme.shared,
    after: theme.after,
    color: theme.palette.accentA,
    soft: theme.palette.softA,
    appearAt: T_EX1,
    cueAt: CUE_A,
    scene: theme.sceneA,
    sceneP: ramp(t, CUE_A, 0.55, ease.outCubic),
    isLast: false,
  });

  const cardB = drawExampleCard(ctx, t, theme, {
    x: 34,
    y: 492,
    w: 652,
    h: 344,
    label: '例句 B',
    tag: theme.tagB,
    before: theme.before2,
    shared: theme.shared,
    after: theme.after2,
    color: theme.palette.accentB,
    soft: theme.palette.softB,
    appearAt: T_EX2,
    cueAt: CUE_B,
    scene: theme.sceneB,
    sceneP: ramp(t, CUE_B, 0.55, ease.outCubic),
    isLast: true,
  });

  // 两卡之间的对比提示：等例句 B 出现后，用连线把两个共同词接起来
  if (cardA && cardB && ex2Appear > 0.5) {
    const xA = cardA.token.left + cardA.token.w + 24;
    const xB = cardB.token.left + cardB.token.w + 24;
    const p = ramp(t, T_EX2 + 0.28, 0.42, ease.outCubic);
    const midY = (130 + 344 + 492) / 2; // 卡片间隙中心
    const yA = 130 + 344 - 34;
    const yB = 492 + 34;
    ctx.save();
    ctx.globalAlpha = p;
    // 左侧竖括号：把两处共同词标成同一个
    ctx.strokeStyle = theme.palette.sun;
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(60 - 10, 130 + 344 * 0.42 + 16);
    ctx.lineTo(60 - 22, 130 + 344 * 0.42 + 16);
    ctx.lineTo(60 - 22, 492 + 344 * 0.42 - 16);
    ctx.lineTo(60 - 10, 492 + 344 * 0.42 - 16);
    ctx.stroke();
    ctx.restore();
  }

  // 第四阶段底部：解释未出现时的等待提示
  if (t < T_EXPLAIN) {
    const hint = t < T_EX2 ? '同一个词，换一句话会变吗？' : '两句都出现了“' + theme.shared + '”，意思一样吗？';
    const ha = ramp(t, T_EX1 + 0.3, 0.3, ease.outCubic) * (1 - ramp(t, T_EXPLAIN - 0.12, 0.12));
    ctx.save();
    ctx.globalAlpha = ha;
    fillRoundRect(ctx, 34, 1046, 652, 104, 26, 'rgba(23,26,32,0.06)');
    text(ctx, hint, 360, 1098, {
      size: 30,
      weight: 700,
      color: '#5F594D',
      align: 'center',
      baseline: 'middle',
      maxWidth: 590,
      minSize: 22,
    });
    ctx.restore();
  }

  drawExplanation(ctx, t, theme);
  // 进入对照板时的轻闪
  const sinceBoard = t - T_EX1;
  if (sinceBoard >= 0 && sinceBoard < 0.1) {
    ctx.fillStyle = `rgba(255,252,244,${0.28 * (1 - sinceBoard / 0.1)})`;
    ctx.fillRect(0, 0, 720, 1280);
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
  ctx.fillStyle = '#14171D';
  ctx.fillRect(0, 0, width, height);
  ctx.scale(sx, sy);
  ctx.beginPath();
  ctx.rect(0, 0, 720, 1280);
  ctx.clip();

  if (time < T_SHARED) {
    // 问题页：后 0.12s 轻轻缩小，给下一拍让位
    const out = ramp(time, T_SHARED - 0.12, 0.12, ease.inCubic);
    if (out > 0) {
      ctx.save();
      ctx.translate(360, 640);
      ctx.scale(1 - out * 0.08, 1 - out * 0.08);
      ctx.translate(-360, -640);
      drawQuestionPhase(ctx, time, theme);
      ctx.restore();
    } else {
      drawQuestionPhase(ctx, time, theme);
    }
  } else if (time < T_EX1) {
    drawSharedPhase(ctx, time, theme);
  } else {
    drawBoard(ctx, time, theme);
  }
  ctx.restore();
}
