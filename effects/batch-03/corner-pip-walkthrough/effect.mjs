import {
  FONT_MONO,
  FONT_SANS,
  drawDotGrid,
  fillCircle,
  fillEllipse,
  fillRoundRect,
  hexAlpha,
  line,
  linearGradient,
  pill,
  polygon,
  radialGradient,
  roundRectPath,
  strokeCircle,
  strokeRoundRect,
  text,
} from '../../shared/draw.mjs';
import { clamp, ease, hashString, lerp, pickText, ramp, tween } from '../../shared/math.mjs';

// 原创虚构讲解角色「苏禾」：自然微表情、视线追踪操作区、结果出现时欣喜反应
function drawPresenterScene(ctx, x, y, w, h, t, opts) {
  const { lookX = 0, lookY = 0, excited = 0, speaking = 1, sweater = '#3b7a6c', accent = '#34d399' } = opts;

  ctx.save();
  roundRectPath(ctx, x, y, w, h, w < 300 ? 28 : 0);
  ctx.clip();

  // 柔和暖暗室内背景
  ctx.fillStyle = linearGradient(ctx, x, y, x + w, y + h, [
    [0, '#182230'],
    [0.55, '#1e2b3c'],
    [1, '#121822'],
  ]);
  ctx.fillRect(x, y, w, h);

  // 背景氛围光点
  const glow = radialGradient(ctx, x + w * 0.78, y + h * 0.25, w * 0.05, w * 0.55, [
    [0, hexAlpha(accent, 0.34)],
    [1, 'rgba(0,0,0,0)'],
  ]);
  ctx.fillStyle = glow;
  ctx.fillRect(x, y, w, h);

  // 居中缩放角色
  const s = Math.min(w / 260, h / 290);
  const cx = x + w * 0.5;
  const cy = y + h * 0.57;
  const breathe = Math.sin(t * 2.8) * 2.2;
  const nod = excited * Math.sin(t * 7.5) * 4;
  const blink = Math.abs(Math.sin(t * 1.3 + 0.2)) > 0.985 ? 0.14 : 1;

  ctx.save();
  ctx.translate(cx, cy + nod);
  ctx.scale(s, s);

  // 针织毛衣肩颈
  fillRoundRect(ctx, -98, 72 + breathe, 196, 150, 56, sweater);
  // 挂在颈部的原创头戴耳机（强辨识度，绝不雷同）
  strokeCircle(ctx, 0, 74 + breathe, 44, '#1e293b', 10);
  fillRoundRect(ctx, -50, 82 + breathe, 20, 34, 9, '#cbd5e1');
  fillRoundRect(ctx, 30, 82 + breathe, 20, 34, 9, '#cbd5e1');

  // 脖颈
  fillRoundRect(ctx, -18, 42 + breathe, 36, 42, 12, '#efc7a9');

  // 深褐齐耳短发后层
  fillEllipse(ctx, 0, -14 + breathe, 78, 84, '#241e26');
  fillRoundRect(ctx, -74, -8 + breathe, 148, 78, 30, '#241e26');

  // 脸型
  fillEllipse(ctx, 0, -4 + breathe, 60, 72, '#f6d5bc');

  // 腮红（结果满意时略增强）
  fillEllipse(ctx, -34, 14 + breathe, 12, 7, `rgba(244,114,182,${0.16 + excited * 0.16})`);
  fillEllipse(ctx, 34, 14 + breathe, 12, 7, `rgba(244,114,182,${0.16 + excited * 0.16})`);

  // 刘海
  polygon(
    ctx,
    [
      [-64, -20 + breathe],
      [-48, -78 + breathe],
      [6, -86 + breathe],
      [56, -70 + breathe],
      [64, -14 + breathe],
      [34, -44 + breathe],
      [-6, -34 + breathe],
      [-38, -46 + breathe],
    ],
    '#241e26',
  );

  // 眉毛（高兴时扬起）
  const browLift = -excited * 5.5;
  line(ctx, -34, -24 + browLift + breathe, -12, -26 + browLift + breathe, '#241e26', 3.6);
  line(ctx, 12, -26 + browLift + breathe, 34, -24 + browLift + breathe, '#241e26', 3.6);

  // 眼白与会随主画面光标追踪的瞳孔！
  fillEllipse(ctx, -23, -6 + breathe, 10, 9.5 * blink, '#ffffff');
  fillEllipse(ctx, 23, -6 + breathe, 10, 9.5 * blink, '#ffffff');
  const px = clamp(lookX, -4.5, 4.5);
  const py = clamp(lookY, -3.5, 3.5);
  fillEllipse(ctx, -23 + px, -6 + py + breathe, 5.5, 6 * blink, '#18181b');
  fillEllipse(ctx, 23 + px, -6 + py + breathe, 5.5, 6 * blink, '#18181b');
  if (blink > 0.5) {
    fillCircle(ctx, -21 + px, -8 + py + breathe, 1.8, '#ffffff');
    fillCircle(ctx, 25 + px, -8 + py + breathe, 1.8, '#ffffff');
  }

  // 轻盈细框眼镜
  strokeRoundRect(ctx, -40, -19 + breathe, 34, 24, 9, '#e2e8f0', 2.4);
  strokeRoundRect(ctx, 6, -19 + breathe, 34, 24, 9, '#e2e8f0', 2.4);
  line(ctx, -6, -8 + breathe, 6, -8 + breathe, '#e2e8f0', 2.2);

  // 嘴型：说话动效 → 结果出炉后变成清晰微笑
  if (excited > 0.45) {
    ctx.beginPath();
    ctx.arc(0, 24 + breathe, 15, 0.15 * Math.PI, 0.85 * Math.PI);
    ctx.strokeStyle = '#9f3b49';
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    ctx.stroke();
  } else {
    const mh = 3 + speaking * Math.abs(Math.sin(t * 9.2)) * 6.5;
    fillEllipse(ctx, 0, 32 + breathe, 11, mh, '#9f3b49');
  }

  // 满意时抬手比出 OK/点赞手势（在小窗内依然清晰有活力）
  if (excited > 0.15) {
    const hy = lerp(128, 66, excited) + breathe;
    fillRoundRect(ctx, 42, hy, 28, 32, 11, '#f6d5bc');
    fillRoundRect(ctx, 50, hy - 18, 11, 22, 5, '#f6d5bc');
  }

  ctx.restore();
  ctx.restore();
}

// 绘制清晰高对比操作指针
function drawCursor(ctx, x, y, clicking = false) {
  ctx.save();
  ctx.translate(x, y);
  const s = clicking ? 0.88 : 1;
  ctx.scale(s, s);
  if (clicking) {
    strokeCircle(ctx, 4, 4, 22, 'rgba(56,189,248,0.85)', 3.5);
  }
  polygon(
    ctx,
    [
      [0, 0],
      [0, 34],
      [9, 26],
      [16, 40],
      [22, 37],
      [15, 23],
      [27, 23],
    ],
    '#ffffff',
    '#0f172a',
    2.6,
  );
  ctx.restore();
}

export function draw(ctx, t, width, height, params) {
  const hook = pickText(params, '开场提示', '看我把资产直接拖进工作流');
  const assetName = pickText(params, '操作对象', '主角设定图');
  const targetNode = pickText(params, '目标节点', '镜头一致锁');
  const outputLabel = pickText(params, '生成结果', '三镜人物零漂移');

  const seed = hashString(`${assetName}|${targetNode}`);
  const isAlt = seed % 2 === 1;
  const accent = isAlt ? '#a78bfa' : '#38bdf8';
  const accent2 = isAlt ? '#fbbf24' : '#34d399';
  const sweater = isAlt ? '#5b4b8a' : '#3b7a6c';

  // 关键节拍：
  // 0..1.3s 全屏讲解
  // 1.3..2.25s 平滑缩进左下角小窗，主画面展示暗色节点工作流
  // 2.35..3.65s 光标拖拽操作对象接入目标节点
  // 3.65..4.15s 点击运行按钮 + 连线光脉冲传导
  // 4.45..6.8s 右下输出区呈现完整动态结果，左下小窗人物自然反应
  const shrinkP = tween(t, 1.25, 2.2, ease.inOutCubic);
  const uiAlpha = tween(t, 1.3, 2.15, ease.outCubic);
  const dragP = tween(t, 2.45, 3.6, ease.inOutCubic);
  const clickPulse = 1 - clamp(Math.abs(t - 3.92) / 0.16, 0, 1);
  const wirePulse = tween(t, 3.95, 4.65, ease.inOutCubic);
  const resultPop = tween(t, 4.55, 5.25, ease.outBack);
  const resultFocus = tween(t, 5.2, 5.8, ease.outCubic);

  // 1. 底层暗色原创节点画布 UI（严格避让左下角画中画区域 x:34..240, y:824..1048）
  ctx.fillStyle = '#0c1018';
  ctx.fillRect(0, 0, width, height);

  if (uiAlpha > 0.01) {
    ctx.save();
    ctx.globalAlpha = uiAlpha;

    drawDotGrid(ctx, width, height, 32, 'rgba(148,163,184,0.14)', 1.5, 16, 16);

    // 顶部应用工具栏
    fillRoundRect(ctx, 28, 72, width - 56, 74, 18, '#131a27');
    strokeRoundRect(ctx, 28, 72, width - 56, 74, 18, 'rgba(255,255,255,0.09)', 1.5);
    fillCircle(ctx, 60, 109, 9, accent);
    text(ctx, 'NODE FLOW STUDIO', 82, 109, {
      size: 19,
      weight: 800,
      family: FONT_MONO,
      color: '#e2e8f0',
      baseline: 'middle',
    });
    pill(ctx, t >= 4.55 ? 'DONE · 已完成' : t >= 3.9 ? 'RUNNING...' : 'LIVE DEMO', width - 44, 109, {
      size: 16,
      weight: 800,
      family: FONT_MONO,
      bg: t >= 4.55 ? hexAlpha(accent2, 0.22) : hexAlpha(accent, 0.2),
      fg: t >= 4.55 ? accent2 : accent,
      align: 'right',
      padX: 14,
      padY: 6,
    });

    // 节点 1（左上输入素材库卡片区）
    const srcX = 44;
    const srcY = 192;
    const srcW = 248;
    const srcH = 224;
    fillRoundRect(ctx, srcX, srcY, srcW, srcH, 20, '#141c2b');
    strokeRoundRect(ctx, srcX, srcY, srcW, srcH, 20, 'rgba(255,255,255,0.14)', 1.5);
    text(ctx, 'INPUT · 输入素材', srcX + 18, srcY + 34, {
      size: 15,
      weight: 700,
      family: FONT_MONO,
      color: 'rgba(226,232,240,0.58)',
    });
    // 槽位虚框（拖走后留下虚线底）
    ctx.save();
    ctx.setLineDash([6, 6]);
    strokeRoundRect(ctx, srcX + 18, srcY + 54, srcW - 36, 148, 14, 'rgba(255,255,255,0.2)', 1.5);
    ctx.restore();

    // 节点 2（中右处理节点，完全在左下角小窗安全区之上和右侧！）
    const nodeX = 368;
    const nodeY = 232;
    const nodeW = 308;
    const nodeH = 266;
    const nodeLit = dragP > 0.85;
    fillRoundRect(ctx, nodeX, nodeY, nodeW, nodeH, 22, '#151e2e');
    strokeRoundRect(
      ctx,
      nodeX,
      nodeY,
      nodeW,
      nodeH,
      22,
      nodeLit ? accent : 'rgba(255,255,255,0.15)',
      nodeLit ? 3 : 1.5,
    );
    text(ctx, 'WORKFLOW NODE', nodeX + 20, nodeY + 36, {
      size: 15,
      weight: 700,
      family: FONT_MONO,
      color: accent,
    });
    text(ctx, targetNode, nodeX + 20, nodeY + 76, {
      size: 30,
      weight: 900,
      color: '#f8fafc',
      maxWidth: nodeW - 40,
    });

    // 节点内接收槽
    const dropX = nodeX + 20;
    const dropY = nodeY + 102;
    const dropW = nodeW - 40;
    const dropH = 84;
    fillRoundRect(ctx, dropX, dropY, dropW, dropH, 14, nodeLit ? hexAlpha(accent, 0.16) : '#0d131f');
    strokeRoundRect(ctx, dropX, dropY, dropW, dropH, 14, nodeLit ? accent : 'rgba(255,255,255,0.16)', 2);
    if (dragP < 0.92) {
      text(ctx, '拖入素材槽位', dropX + dropW / 2, dropY + dropH / 2, {
        size: 19,
        weight: 600,
        color: 'rgba(148,163,184,0.6)',
        align: 'center',
        baseline: 'middle',
      });
    } else {
      fillCircle(ctx, dropX + 30, dropY + dropH / 2, 11, accent2);
      text(ctx, `已接入：${assetName}`, dropX + 52, dropY + dropH / 2, {
        size: 20,
        weight: 800,
        color: '#f8fafc',
        baseline: 'middle',
        maxWidth: dropW - 64,
      });
    }

    // 节点内“运行生成”按钮
    const btnX = nodeX + 20;
    const btnY = nodeY + 202;
    const btnW = nodeW - 40;
    const btnH = 46;
    const btnScale = 1 - clickPulse * 0.05;
    ctx.save();
    ctx.translate(btnX + btnW / 2, btnY + btnH / 2);
    ctx.scale(btnScale, btnScale);
    fillRoundRect(ctx, -btnW / 2, -btnH / 2, btnW, btnH, 12, t >= 3.9 ? accent2 : accent);
    text(ctx, t >= 4.55 ? '已完成输出' : t >= 3.9 ? '正在执行连线...' : '点击运行节点', 0, 1, {
      size: 20,
      weight: 900,
      color: '#0b1019',
      align: 'center',
      baseline: 'middle',
    });
    ctx.restore();

    // 贝塞尔连线：从节点 2 底部接到下方偏右的结果视口（严格避开左下角 x<260, y>800）
    const outX = 278;
    const outY = 588;
    const outW = 398;
    const outH = 446;

    const p0x = nodeX + nodeW * 0.5;
    const p0y = nodeY + nodeH;
    const p3x = outX + outW * 0.55;
    const p3y = outY;

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(p0x, p0y);
    ctx.bezierCurveTo(p0x, p0y + 48, p3x, p3y - 48, p3x, p3y);
    ctx.strokeStyle = wirePulse > 0.02 ? accent2 : 'rgba(148,163,184,0.32)';
    ctx.lineWidth = wirePulse > 0.02 ? 5 : 3;
    ctx.stroke();

    // 连线流动光点
    if (wirePulse > 0.01 && wirePulse < 0.99) {
      const u = wirePulse;
      const omt = 1 - u;
      const bx = omt * omt * omt * p0x + 3 * omt * omt * u * p0x + 3 * omt * u * u * p3x + u * u * u * p3x;
      const by =
        omt * omt * omt * p0y +
        3 * omt * omt * u * (p0y + 48) +
        3 * omt * u * u * (p3y - 48) +
        u * u * u * p3y;
      fillCircle(ctx, bx, by, 14, hexAlpha(accent2, 0.35));
      fillCircle(ctx, bx, by, 7, '#ffffff');
    }
    ctx.restore();

    // 结果输出视口（位于右侧主区 x:278..676, y:588..1034，与左下角小窗零碰撞！）
    const outGlow = resultFocus * 0.35;
    fillRoundRect(ctx, outX, outY, outW, outH, 24, '#131b29');
    strokeRoundRect(
      ctx,
      outX,
      outY,
      outW,
      outH,
      24,
      resultPop > 0.1 ? accent2 : 'rgba(255,255,255,0.14)',
      resultPop > 0.1 ? 3 + outGlow * 2 : 1.5,
    );
    text(ctx, 'OUTPUT PREVIEW · 实时结果', outX + 22, outY + 36, {
      size: 16,
      weight: 700,
      family: FONT_MONO,
      color: resultPop > 0.1 ? accent2 : 'rgba(148,163,184,0.65)',
    });

    if (resultPop <= 0.05) {
      fillRoundRect(ctx, outX + 22, outY + 62, outW - 44, 286, 16, '#0b1018');
      text(ctx, '等待节点运行...', outX + outW / 2, outY + 205, {
        size: 24,
        weight: 700,
        color: 'rgba(148,163,184,0.45)',
        align: 'center',
        baseline: 'middle',
      });
    } else {
      // 原创动态迷你预览成果（非静态框：含三格连贯成片/质检通过动画）
      const pvX = outX + 22;
      const pvY = outY + 62;
      const pvW = outW - 44;
      const pvH = 276;
      ctx.save();
      ctx.globalAlpha = clamp(resultPop, 0, 1);
      fillRoundRect(ctx, pvX, pvY, pvW, pvH, 16, '#0d1522');

      // 三张并排连贯成果卡随时间轻微发光扫描
      const cardGap = 12;
      const cw = (pvW - 32 - cardGap * 2) / 3;
      for (let i = 0; i < 3; i++) {
        const cx = pvX + 16 + i * (cw + cardGap);
        const cy = pvY + 22;
        const ch = pvH - 44;
        const active = Math.floor((t - 4.5) * 2.2) % 3 === i;
        fillRoundRect(ctx, cx, cy, cw, ch, 12, isAlt ? '#1f1b33' : '#132634');
        strokeRoundRect(ctx, cx, cy, cw, ch, 12, active ? accent2 : hexAlpha(accent, 0.45), active ? 2.5 : 1.5);
        // 卡片内小主体保持一致特征
        fillCircle(ctx, cx + cw / 2, cy + ch * 0.36, 20, hexAlpha(accent, 0.9));
        fillRoundRect(ctx, cx + cw * 0.22, cy + ch * 0.56, cw * 0.56, ch * 0.24, 8, hexAlpha(accent2, 0.72));
        text(ctx, `0${i + 1}`, cx + cw / 2, cy + ch - 14, {
          size: 14,
          weight: 800,
          family: FONT_MONO,
          color: '#e2e8f0',
          align: 'center',
        });
      }

      // 底部绿色成果结论条
      fillRoundRect(ctx, outX + 22, outY + 356, outW - 44, 64, 14, hexAlpha(accent2, 0.18));
      strokeRoundRect(ctx, outX + 22, outY + 356, outW - 44, 64, 14, accent2, 2);
      text(ctx, `✓ ${outputLabel}`, outX + outW / 2, outY + 388, {
        size: 25,
        weight: 900,
        color: '#f8fafc',
        align: 'center',
        baseline: 'middle',
        maxWidth: outW - 76,
      });
      ctx.restore();
    }

    // 正在被拖拽的输入素材卡片（从左侧槽位平滑飞入目标节点槽位）
    if (dragP < 0.95) {
      const cardX = lerp(srcX + 22, dropX + 12, dragP);
      const cardY = lerp(srcY + 60, dropY + 8, dragP) - Math.sin(dragP * Math.PI) * 38;
      const cardW = lerp(srcW - 44, dropW - 24, dragP);
      const cardH = lerp(132, 68, dragP);
      fillRoundRect(ctx, cardX, cardY, cardW, cardH, 14, '#1d293e');
      strokeRoundRect(ctx, cardX, cardY, cardW, cardH, 14, accent, 2.5);
      fillCircle(ctx, cardX + 34, cardY + cardH / 2, 16, hexAlpha(accent, 0.85));
      text(ctx, assetName, cardX + 62, cardY + cardH / 2, {
        size: 22,
        weight: 800,
        color: '#ffffff',
        baseline: 'middle',
        maxWidth: cardW - 76,
      });
    }

    // 光标轨迹：先移到素材卡 -> 拖入目标节点 -> 下移点击运行按钮 -> 停在结果区旁
    let curX = srcX + 140;
    let curY = srcY + 132;
    if (t < 2.45) {
      const p = tween(t, 2.0, 2.45, ease.outCubic);
      curX = lerp(320, srcX + 140, p);
      curY = lerp(520, srcY + 132, p);
    } else if (t < 3.6) {
      curX = lerp(srcX + 140, dropX + 130, dragP);
      curY = lerp(srcY + 132, dropY + 42, dragP) - Math.sin(dragP * Math.PI) * 38;
    } else if (t < 4.1) {
      const p = tween(t, 3.6, 3.9, ease.outCubic);
      curX = lerp(dropX + 130, btnX + btnW * 0.54, p);
      curY = lerp(dropY + 42, btnY + btnH * 0.55, p);
    } else {
      const p = tween(t, 4.1, 4.8, ease.outCubic);
      curX = lerp(btnX + btnW * 0.54, outX + outW * 0.72, p);
      curY = lerp(btnY + btnH * 0.55, outY + 290, p);
    }
    if (t >= 2.05) {
      drawCursor(ctx, curX, curY, clickPulse > 0.2);
    }

    // 左下角安全区标注（淡虚框，展示画中画停靠区刻意避开操作元素）
    text(ctx, 'SAFE PiP CORNER', 40, 804, {
      size: 13,
      weight: 700,
      family: FONT_MONO,
      color: 'rgba(148,163,184,0.48)',
    });

    ctx.restore();
  }

  // 2. 讲解者画面：从全屏平滑缩进左下角固定圆角画中画（x=36, y=818, w=214, h=222）
  const pipX = lerp(0, 36, shrinkP);
  const pipY = lerp(0, 818, shrinkP);
  const pipW = lerp(width, 214, shrinkP);
  const pipH = lerp(height, 222, shrinkP);

  // 小窗柔和外投影
  if (shrinkP > 0.2) {
    ctx.save();
    ctx.globalAlpha = shrinkP * 0.55;
    fillRoundRect(ctx, pipX + 6, pipY + 10, pipW, pipH, 28, '#000000');
    ctx.restore();
  }

  // 小窗内人物持续实时注视光标/结果区并做自然反应
  const lookX = shrinkP > 0.5 ? lerp(1.5, 4.2, tween(t, 2.3, 4.5, ease.inOutSine)) : 0;
  const lookY = shrinkP > 0.5 ? lerp(-3.0, -1.2, tween(t, 2.5, 4.8, ease.inOutSine)) : 0;
  const excited = tween(t, 4.65, 5.2, ease.outCubic);

  drawPresenterScene(ctx, pipX, pipY, pipW, pipH, t, {
    lookX,
    lookY,
    excited,
    speaking: t < 5.8 ? 1 : 0.25,
    sweater,
    accent: accent2,
  });

  if (shrinkP > 0.15) {
    strokeRoundRect(ctx, pipX, pipY, pipW, pipH, 28, '#f8fafc', 4);
    strokeRoundRect(ctx, pipX + 5, pipY + 5, pipW - 10, pipH - 10, 23, hexAlpha(accent2, 0.7), 1.8);
    // 左下小窗内微型 LIVE 点
    fillCircle(ctx, pipX + 24, pipY + 24, 5.5, accent2);
  }

  // 3. 底部同步字幕条（全片稳定可读，不与小窗重叠）
  const subY = height - 182;
  fillRoundRect(ctx, 36, subY, width - 72, 126, 22, 'rgba(9,13,20,0.92)');
  strokeRoundRect(ctx, 36, subY, width - 72, 126, 22, hexAlpha(t >= 4.55 ? accent2 : accent, 0.55), 2);

  const stepTag =
    t < 1.3
      ? '01 · 全屏引出操作'
      : t < 2.3
        ? '02 · 缩进左下圆角小窗'
        : t < 4.55
          ? '03 · 连贯拖拽并执行'
          : '04 · 同步反应验结果';
  text(ctx, stepTag, 64, subY + 34, {
    size: 17,
    weight: 700,
    family: FONT_MONO,
    color: t >= 4.55 ? accent2 : accent,
  });

  const caption =
    t < 2.25
      ? hook
      : t < 3.8
        ? `把「${assetName}」直接拖进「${targetNode}」`
        : t < 4.55
          ? '点击运行，保持主画面不断镜'
          : `结果出来：${outputLabel}`;
  text(ctx, caption, width / 2, subY + 84, {
    size: 31,
    weight: 900,
    color: '#fde047',
    strokeColor: '#090d14',
    strokeWidth: 5,
    align: 'center',
    baseline: 'middle',
    maxWidth: width - 116,
  });
}
