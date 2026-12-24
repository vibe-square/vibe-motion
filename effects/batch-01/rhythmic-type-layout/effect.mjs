import {
  clamp,
  ease,
  ramp,
  bell,
  lerp,
  pickText,
  parseSeconds,
} from '../../shared/math.mjs';
import {
  FONT_SANS,
  FONT_MONO,
  FONT_SERIF,
  fillRoundRect,
  strokeRoundRect,
  fillCircle,
  strokeCircle,
  line,
  polyline,
  polygon,
  linearGradient,
  measure,
  text,
  hexAlpha,
  pill,
  spark,
  drawDotGrid,
  drawVignette,
} from '../../shared/draw.mjs';

/**
 * 节拍分组排版
 * 每拍 = 60 / BPM 秒。
 * 第 0–1 拍：短句一整组跳入，主字落地。
 * 第 1 拍：重音色块压到重音词背后。
 * 第 2 拍：硬切下一句（同理 2–3 拍、4–5 拍）。
 * 第 6 拍起：三句按半拍依次落到最终海报并停稳。
 */
export const DURATION = 5.4;

const DEFAULT_PARAMS = {
  排版主题: '每一拍，都有重音',
  短句一: '快，不是少做',
  短句二: '准，要落在点上',
  短句三: '停，让重点回响',
  重音词: '少做｜落在点上｜回响',
  节拍速度: '100 BPM',
};

const ACCENTS = ['#E7FF52', '#FF6A3D', '#7AD7FF'];
const INK = '#0E1116';
const CREAM = '#F3EDE0';

function parseBpm(raw) {
  const m = /(\d+(?:\.\d+)?)/.exec(String(raw || ''));
  const n = m ? Number(m[1]) : 100;
  if (!Number.isFinite(n) || n <= 0) return 100;
  return clamp(n, 48, 180);
}

function makeTheme(params) {
  const topic = pickText(params, '排版主题', DEFAULT_PARAMS.排版主题);
  const raws = [
    pickText(params, '短句一', DEFAULT_PARAMS.短句一),
    pickText(params, '短句二', DEFAULT_PARAMS.短句二),
    pickText(params, '短句三', DEFAULT_PARAMS.短句三),
  ];
  const keys = pickText(params, '重音词', DEFAULT_PARAMS.重音词)
    .split(/[｜|]/)
    .map((s) => s.trim());
  const bpm = parseBpm(pickText(params, '节拍速度', DEFAULT_PARAMS.节拍速度));
  const beat = 60 / bpm;

  const phrases = raws.map((raw, i) => {
    const clean = raw.replace(/[。.\s]+$/g, '').trim();
    const ci = clean.search(/[，,]/);
    const head = ci >= 0 ? clean.slice(0, ci).trim() : Array.from(clean).slice(0, 1).join('');
    const body = ci >= 0 ? clean.slice(ci + 1).trim() : Array.from(clean).slice(1).join('');
    const keyWanted = keys[i] || '';
    const ki = keyWanted ? body.indexOf(keyWanted) : -1;
    const pre = ki >= 0 ? body.slice(0, ki) : body;
    const key = ki >= 0 ? keyWanted : '';
    const post = ki >= 0 ? body.slice(ki + keyWanted.length) : '';
    return { raw: clean, head, body, pre, key, post, accent: ACCENTS[i] };
  });

  return {
    topic,
    bpm,
    beat,
    phrases,
    beatLabel: `${bpm} BPM · 每拍 ${beat.toFixed(2)} 秒`,
    activeBeats: 9,
    posterStart: 6 * beat,
    totalBeats: 9,
  };
}

function mixHex(a, b, u) {
  const pa = hexToRgb(a);
  const pb = hexToRgb(b);
  const t = clamp(u, 0, 1);
  return `rgb(${Math.round(lerp(pa[0], pb[0], t))}, ${Math.round(lerp(pa[1], pb[1], t))}, ${Math.round(lerp(pa[2], pb[2], t))})`;
}

function hexToRgb(c) {
  const h = String(c).replace('#', '');
  const full = h.length === 3 ? h.split('').map((ch) => ch + ch).join('') : h;
  return [parseInt(full.slice(0, 2), 16) || 0, parseInt(full.slice(2, 4), 16) || 0, parseInt(full.slice(4, 6), 16) || 0];
}

/* ----------------------------- 共用底纹与拍轨 ----------------------------- */

function drawBackground(ctx, t, theme, accent) {
  ctx.fillStyle = linearGradient(ctx, 0, 0, 0, 1280, [
    [0, '#111419'],
    [0.6, '#0D1015'],
    [1, '#090B0F'],
  ]);
  ctx.fillRect(0, 0, 720, 1280);
  // 竖向拍格：8 栏细线，提醒画面在网格里
  ctx.save();
  for (let i = 1; i < 8; i++) {
    const x = i * 90;
    line(ctx, x, 140, x, 1140, 'rgba(243,237,224,0.045)', 1.5);
  }
  // 右上斜切色块
  ctx.globalAlpha = 0.1;
  polygon(ctx, [[720, 140], [720, 470], [420, 140]], accent);
  ctx.restore();
  drawDotGrid(ctx, 720, 1280, 54, 'rgba(243,237,224,0.045)', 1.3, 14, 16);
}

function drawHeader(ctx, t, theme, accent) {
  ctx.save();
  pill(ctx, '节奏排版', 40, 62, {
    size: 20,
    family: FONT_SANS,
    weight: 800,
    bg: accent,
    fg: INK,
    padX: 16,
    padY: 10,
  });
  text(ctx, theme.beatLabel, 176, 63, {
    size: 19,
    weight: 700,
    family: FONT_MONO,
    color: 'rgba(243,237,224,0.72)',
    baseline: 'middle',
  });
  // 拍点闪动
  const beatIdx = Math.floor((t + 0.0001) / theme.beat);
  const phase = t - beatIdx * theme.beat;
  const pulse = Math.exp(-phase * 12);
  fillCircle(ctx, 668, 62, 7 + pulse * 4, accent);
  ctx.restore();
  // 主题行
  line(ctx, 40, 108, 128, 108, accent, 3.5);
  text(ctx, theme.topic, 144, 109, {
    size: 27,
    weight: 700,
    family: FONT_SANS,
    color: 'rgba(243,237,224,0.88)',
    baseline: 'middle',
    maxWidth: 470,
    minSize: 18,
  });
  text(ctx, `0${Math.min(3, Math.max(1, Math.floor(t / (2 * theme.beat)) + 1))} / 03`, 680, 109, {
    size: 19,
    weight: 700,
    family: FONT_MONO,
    color: 'rgba(243,237,224,0.42)',
    align: 'right',
    baseline: 'middle',
  });
}

function drawBeatRail(ctx, t, theme, accent) {
  const totalBeats = theme.totalBeats;
  const x0 = 44;
  const x1 = 676;
  const gap = 9;
  const w = (x1 - x0 - gap * (totalBeats - 1)) / totalBeats;
  const y = 1182;
  const h = 22;
  const pos = t / theme.beat;
  ctx.save();
  for (let i = 0; i < totalBeats; i++) {
    const x = x0 + i * (w + gap);
    const start = i;
    const passed = pos >= start + 1;
    const active = pos >= start && pos < start + 1;
    const beatPhase = clamp(pos - start, 0, 1);
    // 每句的第二拍为重音拍
    const isHit = i % 2 === 1 && i < 6;
    const color = active
      ? isHit
        ? ACCENTS[Math.floor(i / 2)]
        : 'rgba(243,237,224,0.9)'
      : passed
        ? 'rgba(243,237,224,0.3)'
        : 'rgba(243,237,224,0.12)';
    fillRoundRect(ctx, x, y, w, h, 8, color);
    if (active) {
      // 拍内进度条
      fillRoundRect(ctx, x, y + h + 8, w * beatPhase, 5, 2.5, color);
    } else if (passed) {
      fillRoundRect(ctx, x, y + h + 8, w, 5, 2.5, 'rgba(243,237,224,0.18)');
    }
    // 重音拍小标记
    if (isHit) {
      fillCircle(ctx, x + w / 2, y - 16, 3.5, active ? ACCENTS[Math.floor(i / 2)] : 'rgba(243,237,224,0.3)');
      text(ctx, '重音', x + w / 2, y - 30, {
        size: 12,
        weight: 700,
        family: FONT_SANS,
        color: active ? ACCENTS[Math.floor(i / 2)] : 'rgba(243,237,224,0.34)',
        align: 'center',
        baseline: 'middle',
      });
    }
  }
  // 底部小注
  text(ctx, '每 2 拍一句，第 2 拍压重音，句与句之间硬切', 44, 1250, {
    size: 18,
    weight: 600,
    color: 'rgba(243,237,224,0.5)',
    baseline: 'middle',
  });
  text(ctx, `${theme.bpm} BPM · ${theme.totalBeats} 拍`, 676, 1250, {
    size: 17,
    weight: 700,
    family: FONT_MONO,
    color: hexAlpha(accent, 0.85),
    align: 'right',
    baseline: 'middle',
  });
  ctx.restore();
}

/* ----------------------------- 单句舞台 ----------------------------- */

function drawPhraseStage(ctx, t, theme, idx) {
  const ph = theme.phrases[idx];
  const B = theme.beat;
  const start = idx * 2 * B;
  const local = t - start;
  const accent = ph.accent;

  // 整句硬切入场时的轻微冲击缩放
  const punch = 1 + 0.028 * bell(local, B, 0.16) + 0.02 * (1 - ramp(local, 0, 0.16, ease.outCubic));

  // 背景大序号
  ctx.save();
  ctx.translate(690, 1130);
  ctx.scale(punch, punch);
  ctx.translate(-690, -1130);
  ctx.globalAlpha = 0.075;
  text(ctx, `0${idx + 1}`, 0, 0, {
    size: 400,
    weight: 800,
    family: FONT_MONO,
    color: CREAM,
    align: 'right',
    baseline: 'alphabetic',
  });
  ctx.restore();
  // 重音拍时序号短暂变亮
  const bgPulse = bell(local, B, 0.18);
  if (bgPulse > 0.02) {
    ctx.save();
    ctx.globalAlpha = 0.16 * bgPulse;
    text(ctx, `0${idx + 1}`, 690, 1130, {
      size: 400,
      weight: 800,
      family: FONT_MONO,
      color: accent,
      align: 'right',
      baseline: 'alphabetic',
    });
    ctx.restore();
  }

  // 主字（逗号前）大字号
  const headEnter = ramp(local, 0, 0.3, ease.outCubic);
  const headPop = 1.22 - 0.22 * ease.outBack(clamp(local / 0.32), 1.4);
  const headSize = 252;
  ctx.save();
  ctx.translate(70, 612);
  ctx.scale(headPop * punch, headPop * punch);
  // 偏移色块投影
  ctx.globalAlpha = headEnter * 0.9;
  text(ctx, ph.head, 10, 12, {
    size: headSize,
    weight: 800,
    family: FONT_SANS,
    color: accent,
    baseline: 'alphabetic',
  });
  text(ctx, ph.head, 0, 0, {
    size: headSize,
    weight: 800,
    family: FONT_SANS,
    color: CREAM,
    baseline: 'alphabetic',
  });
  // 逗号小方块
  fillRoundRect(ctx, 236, -42, 26, 26, 6, accent);
  ctx.restore();

  // 主字右上方的句子序号与小线
  const seqEnter = ramp(local, 0.08, 0.26, ease.outCubic);
  ctx.save();
  ctx.globalAlpha = seqEnter;
  line(ctx, 64, 282, 64 + 96 * seqEnter, 282, accent, 4);
  text(ctx, `第 ${idx + 1} 句`, 64, 258, {
    size: 22,
    weight: 700,
    family: FONT_SANS,
    color: 'rgba(243,237,224,0.72)',
    baseline: 'middle',
  });
  text(ctx, `${B.toFixed(2)}s / 句`, 680, 258, {
    size: 18,
    weight: 700,
    family: FONT_MONO,
    color: 'rgba(243,237,224,0.42)',
    align: 'right',
    baseline: 'middle',
  });
  ctx.restore();

  // 后半句：逐词升起入场；第 2 拍（重音拍）把色块压到重音词背后，与前字留出明确间距
  const baseSize = 112;
  const maxW = 588;
  const gap = 6;
  const keyPadX = 14;
  const keyOuterGap = 16;
  const parts = [
    { txt: ph.pre, key: false },
    { txt: ph.key, key: true },
    { txt: ph.post, key: false },
  ].filter((p) => p.txt);
  const extraForKey = (i) => {
    const p = parts[i];
    if (!p.key) return 0;
    const leftExtra = i > 0 ? keyOuterGap + keyPadX : keyPadX;
    const rightExtra = i < parts.length - 1 ? keyPadX + keyOuterGap : keyPadX;
    return leftExtra + rightExtra;
  };
  // 计算统一字号（把高亮底块的左右内边距与前字间距一并计入宽度，避免压字或越界）
  let natural = 0;
  for (let i = 0; i < parts.length; i++) {
    natural += measure(ctx, parts[i].txt, baseSize, 800) + extraForKey(i) + (i < parts.length - 1 ? gap : 0);
  }
  const size = natural > maxW ? Math.max(44, (baseSize * (maxW - 44)) / Math.max(1, natural - 44) - 0.5) : baseSize;
  const widths = parts.map((p) => measure(ctx, p.txt, size, 800));
  const startX = 64;
  const baseY = 858;

  const hitLocal = local - B;
  const hitCubic = ramp(local, B, 0.22, ease.outCubic);

  ctx.save();
  ctx.translate(360, baseY);
  ctx.scale(punch, punch);
  ctx.translate(-360, -baseY);

  let cursor = startX;
  let keyCenterX = startX;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    const w = widths[i];
    const enter = ramp(local, 0.05 + i * 0.045, 0.28, ease.outCubic);
    const dy = (1 - enter) * 74;
    const drawX = part.key ? cursor + (i > 0 ? keyOuterGap + keyPadX : keyPadX) : cursor;
    if (part.key) keyCenterX = drawX + w / 2;

    ctx.save();
    ctx.globalAlpha = 1;
    ctx.translate(0, dy);
    if (part.key && hitLocal >= 0) {
      // 重音色块：从左向右压满，左缘与前字留出 keyOuterGap 净空
      const bh = size * 1.1;
      const bw = (w + keyPadX * 2) * hitCubic;
      fillRoundRect(ctx, drawX - keyPadX, baseY - bh * 0.52, bw, bh, 16, accent);
      if (hitLocal < 0.24) {
        const q = hitLocal / 0.24;
        spark(ctx, drawX + w + keyPadX + 18, baseY - bh * 0.5, 24 * (1 - q * 0.4), accent, 4, 0.3, 0.28);
      }
    }
    const isKey = part.key && hitLocal >= 0;
    if (isKey) {
      text(ctx, part.txt, drawX, baseY + 3, {
        size,
        weight: 800,
        color: CREAM,
        baseline: 'middle',
        alpha: 1 - clamp(hitCubic * 1.2),
      });
      text(ctx, part.txt, drawX, baseY + 3, {
        size,
        weight: 800,
        color: INK,
        baseline: 'middle',
        alpha: clamp(hitCubic * 1.5),
      });
    } else {
      text(ctx, part.txt, drawX, baseY + 3, {
        size,
        weight: 800,
        color: CREAM,
        baseline: 'middle',
      });
    }
    ctx.restore();
    cursor = drawX + w + (part.key ? keyPadX + (i < parts.length - 1 ? keyOuterGap : 0) : 0) + gap;
  }
  ctx.restore();

  // 句子下方细线与拍点说明（为右下角 01/03 留足水平净空，绝不贴边或撞字）
  const ruleEnter = ramp(local, 0.12, 0.32, ease.outCubic);
  ctx.save();
  ctx.globalAlpha = ruleEnter * 0.94;
  line(ctx, 64, 958, 64 + 590 * ruleEnter, 958, 'rgba(243,237,224,0.25)', 2);
  if (ph.key) {
    const markerP = ramp(local, B, 0.2, ease.outCubic);
    const labelText = `重音拍 · ${ph.key}`;
    const labelW = measure(ctx, labelText, 21, 700, FONT_SANS);
    const dotX = clamp(keyCenterX, 76, 636);
    // 右侧 01/03 占约 570..654，把重音标签右缘限制在 540 以内，留出 >=30px 安全间距
    const labelCx = clamp(dotX, 64 + labelW / 2, 540 - labelW / 2);
    ctx.globalAlpha = markerP;
    fillCircle(ctx, dotX, 988, 6 * markerP, accent);
    if (Math.abs(dotX - labelCx) > 12) {
      line(ctx, dotX, 994, labelCx, 1008, hexAlpha(accent, 0.45), 2);
    }
    text(ctx, labelText, labelCx, 1024, {
      size: 21,
      weight: 700,
      fontFamily: FONT_SANS,
      family: FONT_SANS,
      color: accent,
      align: 'center',
      baseline: 'middle',
    });
  }
  text(ctx, `0${idx + 1} / 03`, 654, 1024, {
    size: 19,
    weight: 700,
    family: FONT_MONO,
    color: 'rgba(243,237,224,0.45)',
    align: 'right',
    baseline: 'middle',
  });
  ctx.restore();

  // 入场时左侧短横条
  const barP = ramp(local, 0, 0.22, ease.outCubic);
  if (barP > 0) {
    ctx.save();
    ctx.globalAlpha = 0.9;
    fillRoundRect(ctx, 40, 560, 8, 240 * barP, 4, accent);
    ctx.restore();
  }
}

/* ----------------------------- 收束海报 ----------------------------- */

function drawPoster(ctx, t, theme) {
  const start = theme.posterStart;
  const B = theme.beat;
  const local = t - start;
  if (local < 0) return;
  const phaseIn = ramp(local, 0, 0.2, ease.outCubic);

  // 背景竖线更明显一点点
  ctx.save();
  ctx.globalAlpha = 0.1 * phaseIn;
  fillRoundRect(ctx, 40, 300, 640, 540, 40, 'rgba(243,237,224,0.6)');
  ctx.restore();

  // 三句堆叠海报
  const rows = theme.phrases;
  const rowH = 148;
  const baseTop = 360;
  // 根据文案长度自适应字号
  const maxW = 520;
  const rowSize = 72;

  rows.forEach((ph, i) => {
    const rowStart = i * 0.5 * B;
    const lp = t - start - rowStart;
    const appear = ramp(lp, 0, 0.26, ease.outCubic);
    if (appear <= 0.001) return;
    const cy = baseTop + i * rowH;
    const slide = (1 - appear) * 46;
    const acc = ph.accent;

    ctx.save();
    ctx.globalAlpha = appear;
    ctx.translate(-slide, 0);

    // 行号
    fillRoundRect(ctx, 44, cy - 30, 56, 60, 14, 'rgba(243,237,224,0.1)');
    text(ctx, `0${i + 1}`, 72, cy + 2, {
      size: 24,
      weight: 800,
      family: FONT_MONO,
      color: acc,
      align: 'center',
      baseline: 'middle',
    });

    // 一行文本：主字 + 后半句（重音词压色块，底块左缘与前字留出明确净空）
    const parts = [
      { txt: `${ph.head}，`, key: false },
      { txt: ph.pre, key: false },
      { txt: ph.key, key: true },
      { txt: ph.post, key: false },
    ].filter((p) => p.txt);
    const gap = 3;
    const keyPadX = 11;
    const keyOuterGap = 14;
    const extraWidth = (idxPart) => {
      if (!parts[idxPart].key) return 0;
      const left = idxPart > 0 ? keyOuterGap + keyPadX : keyPadX;
      const right = idxPart < parts.length - 1 ? keyPadX + keyOuterGap : keyPadX;
      return left + right;
    };
    let textNatural = 0;
    let fixedExtras = 0;
    for (let k = 0; k < parts.length; k++) {
      textNatural += measure(ctx, parts[k].txt, rowSize, 800);
      fixedExtras += extraWidth(k) + (k < parts.length - 1 ? gap : 0);
    }
    const availForText = Math.max(120, maxW - fixedExtras);
    const size = textNatural > availForText ? Math.max(36, (rowSize * availForText) / textNatural - 0.5) : rowSize;
    const widths = parts.map((p) => measure(ctx, p.txt, size, 800));
    let cursor = 122;
    // 每行入场后再压色块，错开一点点
    const hit = ramp(lp, 0.08, 0.22, ease.outCubic);
    for (let k = 0; k < parts.length; k++) {
      const part = parts[k];
      const w = widths[k];
      if (part.key) {
        const textX = cursor + (k > 0 ? keyOuterGap + keyPadX : keyPadX);
        fillRoundRect(ctx, textX - keyPadX, cy - size * 0.62, (w + keyPadX * 2) * hit, size * 1.24, 14, acc);
        text(ctx, part.txt, textX, cy + 3, {
          size,
          weight: 800,
          color: CREAM,
          baseline: 'middle',
          alpha: 1 - clamp(hit * 1.3),
        });
        text(ctx, part.txt, textX, cy + 3, {
          size,
          weight: 800,
          color: INK,
          baseline: 'middle',
          alpha: clamp(hit * 1.6),
        });
        cursor = textX + w + keyPadX + (k < parts.length - 1 ? keyOuterGap : 0) + gap;
      } else {
        text(ctx, part.txt, cursor, cy + 3, {
          size,
          weight: 800,
          color: k === 0 ? acc : CREAM,
          baseline: 'middle',
        });
        cursor += w + gap;
      }
    }
    // 行底细线
    ctx.globalAlpha = appear * 0.5;
    line(ctx, 122, cy + 58, 640, cy + 58, 'rgba(243,237,224,0.2)', 2);
    ctx.restore();
  });

  // 底部总结条
  const totalWait = (rows.length - 1) * 0.5 * B + 0.28;
  const sumP = ramp(local, totalWait, 0.3, ease.outCubic);
  if (sumP > 0.01) {
    ctx.save();
    ctx.globalAlpha = sumP;
    const y = 892;
    fillRoundRect(ctx, 44, y, 632, 84, 22, '#F3EDE0');
    // 三个色点
    for (let i = 0; i < 3; i++) fillCircle(ctx, 84 + i * 30, y + 42, 9, ACCENTS[i]);
    text(ctx, '三句落定：一句一拍，重音压色', 190, y + 43, {
      size: 26,
      weight: 800,
      fontFamily: FONT_SANS,
      family: FONT_SANS,
      color: INK,
      baseline: 'middle',
      maxWidth: 470,
      minSize: 18,
    });
    ctx.restore();
  }
}

export function draw(ctx, t, width, height, params) {
  const theme = makeTheme(params || {});
  const time = clamp(Number(t) || 0, 0, DURATION);
  const sx = width / 720;
  const sy = height / 1280;
  const B = theme.beat;
  const activeEnd = theme.totalBeats * B;

  const phraseIdx = time < theme.posterStart ? Math.min(2, Math.floor(time / (2 * B))) : -1;
  const accent = phraseIdx >= 0 ? theme.phrases[phraseIdx].accent : ACCENTS[0];

  ctx.save();
  ctx.fillStyle = '#0B0D11';
  ctx.fillRect(0, 0, width, height);
  ctx.scale(sx, sy);
  ctx.beginPath();
  ctx.rect(0, 0, 720, 1280);
  ctx.clip();

  drawBackground(ctx, time, theme, accent);
  drawHeader(ctx, time, theme, accent);

  if (phraseIdx >= 0) {
    drawPhraseStage(ctx, time, theme, phraseIdx);
  } else {
    drawPoster(ctx, time, theme);
  }

  // 每个拍点极短的边角脉冲
  const beatIdx = Math.floor((time + 0.0001) / B);
  if (beatIdx >= 0 && beatIdx <= theme.totalBeats) {
    const since = time - beatIdx * B;
    if (since < 0.1) {
      const a = 1 - since / 0.1;
      const col = phraseIdx >= 0 ? accent : ACCENTS[Math.min(2, Math.max(0, Math.floor(beatIdx / 2) - 0))] || CREAM;
      ctx.save();
      ctx.globalAlpha = 0.85 * a;
      const len = 36;
      const m = 22;
      ctx.strokeStyle = phraseIdx >= 0 ? accent : CREAM;
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      // 四角取景线
      for (const [cx, cy, dx, dy] of [
        [m, m, 1, 1],
        [720 - m, m, -1, 1],
        [m, 1280 - m, 1, -1],
        [720 - m, 1280 - m, -1, -1],
      ]) {
        ctx.beginPath();
        ctx.moveTo(cx + dx * len, cy);
        ctx.lineTo(cx, cy);
        ctx.lineTo(cx, cy + dy * len);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  drawBeatRail(ctx, time, theme, accent);
  // 极轻暗角
  drawVignette(ctx, 720, 1280, 0.36, '#020305');
  ctx.restore();
}
