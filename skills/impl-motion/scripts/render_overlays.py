#!/usr/bin/env python3
"""
高清晰中文排版与圆角蒙版叠加层渲染器（零外部服务依赖，2x 超采样抗锯齿）。
从 JSON 规范文件读取渲染任务，生成透明 RGBA PNG 叠层与圆角 alpha 蒙版供 FFmpeg 合成。
"""

import json
import math
import os
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

FONT_CANDIDATES_BOLD = [
    ("/System/Library/Fonts/Hiragino Sans GB.ttc", 2),
    ("/System/Library/Fonts/Hiragino Sans GB.ttc", 1),
    ("/System/Library/Fonts/STHeiti Medium.ttc", 0),
    ("/System/Library/Fonts/PingFang.ttc", 2),
    ("/System/Library/Fonts/Hiragino Sans GB.ttc", 0),
    ("/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc", 0),
    ("/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc", 0),
    ("C:/Windows/Fonts/msyhbd.ttc", 0),
]

FONT_CANDIDATES_REGULAR = [
    ("/System/Library/Fonts/Hiragino Sans GB.ttc", 0),
    ("/System/Library/Fonts/STHeiti Light.ttc", 0),
    ("/System/Library/Fonts/PingFang.ttc", 0),
    ("/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc", 0),
    ("/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc", 0),
    ("C:/Windows/Fonts/msyh.ttc", 0),
]

FONT_CANDIDATES_MONO = [
    ("/System/Library/Fonts/Menlo.ttc", 1),
    ("/System/Library/Fonts/Menlo.ttc", 0),
    ("/System/Library/Fonts/SFNSMono.ttf", 0),
    ("/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf", 0),
    ("C:/Windows/Fonts/consolab.ttf", 0),
]


def load_font(candidates, size):
    for path, index in candidates:
        if os.path.exists(path):
            try:
                return ImageFont.truetype(path, size=max(8, int(round(size))), index=index)
            except Exception:
                try:
                    return ImageFont.truetype(path, size=max(8, int(round(size))))
                except Exception:
                    continue
    return ImageFont.load_default()


def hex_rgba(hex_str, alpha=255):
    s = hex_str.strip().lstrip("#")
    if len(s) == 3:
        s = "".join(c * 2 for c in s)
    r = int(s[0:2], 16)
    g = int(s[2:4], 16)
    b = int(s[4:6], 16)
    if len(s) == 8:
        a = int(s[6:8], 16)
    else:
        a = int(round(alpha * 255)) if isinstance(alpha, float) and alpha <= 1.0 else int(alpha)
    return (r, g, b, max(0, min(255, a)))


def fit_font(draw, text, candidates, max_size, min_size, max_width):
    size = max_size
    while size >= min_size:
        f = load_font(candidates, size)
        bbox = draw.textbbox((0, 0), text, font=f)
        if bbox[2] - bbox[0] <= max_width:
            return f
        size -= 2
    return load_font(candidates, min_size)


def wrap_text(draw, text, font, max_width, max_lines=3):
    raw_lines = str(text or "").splitlines() or [""]
    out = []
    for raw in raw_lines:
        cur = ""
        for ch in raw:
            test = cur + ch
            bbox = draw.textbbox((0, 0), test, font=font)
            if bbox[2] - bbox[0] <= max_width or not cur:
                cur = test
            else:
                out.append(cur)
                cur = ch
                if len(out) >= max_lines:
                    break
        if len(out) >= max_lines:
            break
        if cur:
            out.append(cur)
    if len(out) > max_lines:
        out = out[:max_lines]
    # 避免中文 1–2 字孤字换行：若可均衡拆分或按标点断开则重排两行
    if len(out) == 2 and len(out[1]) <= 2 and len(out[0]) >= 6 and len(raw_lines) == 1:
        full = raw_lines[0]
        punct_chars = "，,；;、：:·— "
        best_split = None
        for idx in range(max(3, len(full) // 3), len(full) - 2):
            if full[idx] in punct_chars:
                left = full[: idx + 1].rstrip()
                right = full[idx + 1 :].lstrip()
                if len(right) >= 3:
                    lb = draw.textbbox((0, 0), left, font=font)
                    rb = draw.textbbox((0, 0), right, font=font)
                    if lb[2] - lb[0] <= max_width and rb[2] - rb[0] <= max_width:
                        best_split = (left, right)
        if best_split is None:
            mid = (len(full) + 1) // 2
            left, right = full[:mid], full[mid:]
            lb = draw.textbbox((0, 0), left, font=font)
            rb = draw.textbbox((0, 0), right, font=font)
            if lb[2] - lb[0] <= max_width and rb[2] - rb[0] <= max_width and len(right) >= 3:
                best_split = (left, right)
        if best_split is not None:
            out = [best_split[0], best_split[1]]

    if len(out) == max_lines and len("".join(out)) < len("".join(raw_lines)):
        last = out[-1]
        if len(last) > 1:
            out[-1] = last[:-1] + "…"
    return out or [""]


def draw_pill(draw, x, y, label, bg, fg, font, pad_x=16, pad_y=8, align="left", border=None):
    bbox = draw.textbbox((0, 0), label, font=font)
    tw = bbox[2] - bbox[0]
    th = bbox[3] - bbox[1]
    pw = tw + pad_x * 2
    ph = th + pad_y * 2
    rx = x if align == "left" else (x - pw / 2 if align == "center" else x - pw)
    ry = y
    draw.rounded_rectangle(
        [rx, ry, rx + pw, ry + ph],
        radius=ph / 2,
        fill=bg,
        outline=border,
        width=2 if border else 0,
    )
    tx = rx + pad_x - bbox[0]
    ty = ry + pad_y - bbox[1]
    draw.text((tx, ty), label, font=font, fill=fg)
    return (rx, ry, pw, ph)


def draw_text_aligned(draw, x, y, label, font, fill, align="left", max_width=None):
    text_str = str(label or "")
    if max_width is not None:
        bbox = draw.textbbox((0, 0), text_str, font=font)
        if bbox[2] - bbox[0] > max_width:
            while len(text_str) > 2:
                text_str = text_str[:-1]
                bb = draw.textbbox((0, 0), text_str + "…", font=font)
                if bb[2] - bb[0] <= max_width:
                    text_str = text_str + "…"
                    break
    bbox = draw.textbbox((0, 0), text_str, font=font)
    tw = bbox[2] - bbox[0]
    tx = x - bbox[0]
    if align == "center":
        tx = x - tw / 2 - bbox[0]
    elif align == "right":
        tx = x - tw - bbox[0]
    ty = y - bbox[1]
    draw.text((tx, ty), text_str, font=font, fill=fill)
    return (tw, bbox[3] - bbox[1])


def render_rounded_mask(width, height, radius, out_path):
    scale = 2
    img = Image.new("L", (width * scale, height * scale), 0)
    d = ImageDraw.Draw(img)
    d.rounded_rectangle(
        [0, 0, width * scale - 1, height * scale - 1],
        radius=radius * scale,
        fill=255,
    )
    img = img.resize((width, height), Image.Resampling.LANCZOS)
    img.save(out_path, "PNG")


def render_diagonal_dual_compare(spec):
    w, h = spec["width"], spec["height"]
    out_dir = Path(spec["outDir"])
    layout = spec["layout"]
    v = spec["variables"]

    label_a = v.get("版本A", "版本 A")
    label_b = v.get("版本B", "版本 B")
    sync_action = v.get("同步动作", "同步动作对比")
    key_diff = v.get("关键差异", "同起点双窗对比")
    accent_a = hex_rgba(spec.get("accentA", "#fb7185"))
    accent_b = hex_rgba(spec.get("accentB", "#34d399"))
    gold = hex_rgba("#fde047")

    # 1. 圆角窗口蒙版
    render_rounded_mask(
        layout["winW"],
        layout["winH"],
        layout["radius"],
        out_dir / "mask_win.png",
    )

    # 2. 三个阶段的高清透明 HUD 叠加层（enter / sync / freeze）
    s = 2  # 2x 超采样
    for phase in ("enter", "sync", "freeze"):
        img = Image.new("RGBA", (w * s, h * s), (0, 0, 0, 0))
        d = ImageDraw.Draw(img)

        f_pill = load_font(FONT_CANDIDATES_BOLD, 18 * s)
        f_mono = load_font(FONT_CANDIDATES_MONO, 17 * s)
        f_mono_cn = load_font(FONT_CANDIDATES_BOLD, 17 * s)

        # 顶部安全区：左侧标签 + 右侧状态 + 主标题
        pad_x = layout["padX"] * s
        top_y = layout["headerY"] * s
        draw_pill(
            d,
            pad_x,
            top_y,
            "斜对角 16:9 完整画幅对比",
            bg=(255, 255, 255, 28),
            fg=(248, 250, 252, 255),
            font=f_pill,
            pad_x=16 * s,
            pad_y=7 * s,
            border=(255, 255, 255, 45),
        )

        status_text = (
            "SYNC FREEZE · 同时定格"
            if phase == "freeze"
            else ("SYNC · 同起点播放" if phase == "sync" else "SYNC · 窗口就位")
        )
        status_color = gold if phase == "freeze" else accent_b
        draw_text_aligned(
            d,
            (w - layout["padX"]) * s,
            top_y + 8 * s,
            status_text,
            font=f_mono_cn,
            fill=status_color,
            align="right",
            max_width=280 * s,
        )

        title_str = f"同起点动作：{sync_action}"
        f_title = fit_font(d, title_str, FONT_CANDIDATES_BOLD, 32 * s, 20 * s, (w - layout["padX"] * 2) * s)
        draw_text_aligned(
            d,
            pad_x,
            layout["titleY"] * s,
            title_str,
            font=f_title,
            fill=(255, 255, 255, 255),
            max_width=(w - layout["padX"] * 2) * s,
        )

        # 窗口 A & B 外框（sync 和 freeze 阶段稳固描边）
        if phase in ("sync", "freeze"):
            ax, ay = layout["winAX"] * s, layout["winAY"] * s
            bx, by = layout["winBX"] * s, layout["winBY"] * s
            ww, wh = layout["winW"] * s, layout["winH"] * s
            rad = layout["radius"] * s
            d.rounded_rectangle([ax, ay, ax + ww, ay + wh], radius=rad, outline=accent_a, width=4 * s)
            d.rounded_rectangle([bx, by, bx + ww, by + wh], radius=rad, outline=accent_b, width=4 * s)

        # 右上角标签 A 与左下角标签 B（放在斜对角空出的负空间）
        tag_a = layout["tagA"]
        tag_b = layout["tagB"]
        f_badge = load_font(FONT_CANDIDATES_BOLD, 15 * s)

        draw_pill(
            d,
            tag_a["x"] * s,
            tag_a["y"] * s,
            "对照 A",
            bg=hex_rgba("#fb7185", 0.24),
            fg=accent_a,
            font=f_badge,
            pad_x=12 * s,
            pad_y=5 * s,
        )
        f_lbl_a = fit_font(d, label_a, FONT_CANDIDATES_BOLD, 34 * s, 19 * s, tag_a["maxW"] * s)
        draw_text_aligned(
            d,
            tag_a["x"] * s,
            (tag_a["y"] + 46) * s,
            label_a,
            font=f_lbl_a,
            fill=(255, 255, 255, 255),
            max_width=tag_a["maxW"] * s,
        )
        sub_a = v.get("版本A说明", "左上 16:9 完整画面")
        f_sub = load_font(FONT_CANDIDATES_REGULAR, 16 * s)
        draw_text_aligned(
            d,
            tag_a["x"] * s,
            (tag_a["y"] + 94) * s,
            sub_a,
            font=f_sub,
            fill=hex_rgba("#fda4af", 0.92),
            max_width=tag_a["maxW"] * s,
        )

        draw_pill(
            d,
            tag_b["x"] * s,
            tag_b["y"] * s,
            "对比 B",
            bg=hex_rgba("#34d399", 0.24),
            fg=accent_b,
            font=f_badge,
            pad_x=12 * s,
            pad_y=5 * s,
        )
        f_lbl_b = fit_font(d, label_b, FONT_CANDIDATES_BOLD, 34 * s, 19 * s, tag_b["maxW"] * s)
        draw_text_aligned(
            d,
            tag_b["x"] * s,
            (tag_b["y"] + 46) * s,
            label_b,
            font=f_lbl_b,
            fill=(255, 255, 255, 255),
            max_width=tag_b["maxW"] * s,
        )
        sub_b = v.get("版本B说明", "右下 16:9 完整画面")
        draw_text_aligned(
            d,
            tag_b["x"] * s,
            (tag_b["y"] + 94) * s,
            sub_b,
            font=f_sub,
            fill=hex_rgba("#6ee7b7", 0.92),
            max_width=tag_b["maxW"] * s,
        )

        # 中央同步轨容器（仅竖屏显示完整中央同步条；横屏放到顶部/底部紧凑区域）
        if layout.get("syncBar"):
            sb = layout["syncBar"]
            sx, sy, sw, sh = sb["x"] * s, sb["y"] * s, sb["w"] * s, sb["h"] * s
            d.rounded_rectangle(
                [sx, sy, sx + sw, sy + sh],
                radius=18 * s,
                fill=(15, 23, 42, 224),
                outline=(255, 255, 255, 34),
                width=2 * s,
            )
            f_bar = load_font(FONT_CANDIDATES_BOLD, 18 * s)
            bar_label = "两窗峰值动作同时定格" if phase == "freeze" else "同一动作起点同步播放"
            draw_text_aligned(d, (sb["x"] + 24) * s, (sb["y"] + 18) * s, bar_label, font=f_bar, fill=(226, 232, 240, 255))
            dur_txt = f'{spec["syncDuration"]:.1f}s / {spec["syncDuration"]:.1f}s' if phase == "freeze" else f'SYNC {spec["syncDuration"]:.1f}s'
            draw_text_aligned(
                d,
                (sb["x"] + sb["w"] - 24) * s,
                (sb["y"] + 18) * s,
                dur_txt,
                font=f_mono,
                fill=gold if phase == "freeze" else accent_b,
                align="right",
            )
            tx, ty, tw, th = sb["trackX"] * s, sb["trackY"] * s, sb["trackW"] * s, sb["trackH"] * s
            d.rounded_rectangle([tx, ty, tx + tw, ty + th], radius=th / 2, fill=(255, 255, 255, 36))
            if phase == "freeze":
                d.rounded_rectangle([tx, ty, tx + tw, ty + th], radius=th / 2, fill=gold)

        # 同时定格阶段：优先按明确提供或实看确认的关注区画框；缺位置时用整窗强调，绝不盲圈中心
        if phase == "freeze":
            focus = spec.get("focus") or {"mode": "window", "boxes": None}
            focus_mode = focus.get("mode", "window")
            boxes = focus.get("boxes") or {}
            win_w = layout["winW"]
            win_h = layout["winH"]
            rad = layout["radius"] * s

            for role_key, wx, wy, col, tag in (
                ("clipA", layout["winAX"], layout["winAY"], accent_a, "A 对照"),
                ("clipB", layout["winBX"], layout["winBY"], accent_b, "B 对比"),
            ):
                box = boxes.get(role_key) if focus_mode == "box" and isinstance(boxes, dict) else None
                if isinstance(box, dict):
                    bx_rel = float(box.get("x", 0.0))
                    by_rel = float(box.get("y", 0.0))
                    bw_rel = float(box.get("w", 0.25))
                    bh_rel = float(box.get("h", 0.35))
                    fx = (wx + win_w * bx_rel) * s
                    fy = (wy + win_h * by_rel) * s
                    fw = max(24 * s, win_w * bw_rel * s)
                    fh = max(24 * s, win_h * bh_rel * s)

                    # 外描边衬底 + 主色关注区框（清晰醒目且精确落在确认区域）
                    d.rounded_rectangle(
                        [fx - 2 * s, fy - 2 * s, fx + fw + 2 * s, fy + fh + 2 * s],
                        radius=14 * s,
                        outline=(8, 12, 22, 210),
                        width=7 * s,
                    )
                    d.rounded_rectangle([fx, fy, fx + fw, fy + fh], radius=12 * s, outline=col, width=4 * s)

                    # 标签自动避让窗口上/左右边界，不遮主体、不撞外侧版本标签
                    pill_y = fy - 32 * s if fy - 36 * s >= wy * s + 6 * s else min(fy + fh + 6 * s, (wy + win_h) * s - 32 * s)
                    pill_x = max((wx + 48) * s, min((wx + win_w - 48) * s, fx + fw / 2))
                    draw_pill(
                        d,
                        pill_x,
                        pill_y,
                        tag,
                        bg=col,
                        fg=(11, 16, 25, 255),
                        font=f_badge,
                        pad_x=10 * s,
                        pad_y=4 * s,
                        align="center",
                    )
                else:
                    # 缺关注区位置时的整窗强调：双层高亮外框 + 四角取景角标 + 窗内定格角标（绝不盲圈中心）
                    wx_s, wy_s, ww_s, wh_s = wx * s, wy * s, win_w * s, win_h * s
                    d.rounded_rectangle(
                        [wx_s - 4 * s, wy_s - 4 * s, wx_s + ww_s + 4 * s, wy_s + wh_s + 4 * s],
                        radius=rad + 4 * s,
                        outline=(col[0], col[1], col[2], 96),
                        width=8 * s,
                    )
                    d.rounded_rectangle([wx_s, wy_s, wx_s + ww_s, wy_s + wh_s], radius=rad, outline=gold, width=4 * s)
                    # 四角 L 形高亮角标（靠近窗口内侧，强调完整 16:9 画面）
                    clen = 22 * s
                    inset = 10 * s
                    cw = 4 * s
                    x0, y0, x1, y1 = wx_s + inset, wy_s + inset, wx_s + ww_s - inset, wy_s + wh_s - inset
                    for (px, py, dx, dy) in (
                        (x0, y0, clen, clen),
                        (x1, y0, -clen, clen),
                        (x0, y1, clen, -clen),
                        (x1, y1, -clen, -clen),
                    ):
                        d.line([(px, py), (px + dx, py)], fill=col, width=cw)
                        d.line([(px, py), (px, py + dy)], fill=col, width=cw)
                    draw_pill(
                        d,
                        wx_s + 16 * s,
                        wy_s + 14 * s,
                        f"{tag} · 整窗定格",
                        bg=(11, 16, 25, 224),
                        fg=col,
                        font=f_badge,
                        pad_x=11 * s,
                        pad_y=5 * s,
                        border=col,
                    )

        # 底部总结条
        foot = layout["footer"]
        fx, fy, fw, fh = foot["x"] * s, foot["y"] * s, foot["w"] * s, foot["h"] * s
        d.rounded_rectangle(
            [fx, fy, fx + fw, fy + fh],
            radius=20 * s,
            fill=(12, 17, 27, 236),
            outline=hex_rgba("#fde047" if phase == "freeze" else "#34d399", 0.6),
            width=2 * s,
        )
        foot_sub = "同时定格 · 肉眼核验差距" if phase == "freeze" else "保留完整 16:9 画幅 · 不裁主体"
        draw_text_aligned(
            d,
            (foot["x"] + 26) * s,
            (foot["y"] + 20) * s,
            foot_sub,
            font=f_mono_cn,
            fill=gold if phase == "freeze" else accent_b,
        )
        f_diff = fit_font(d, key_diff, FONT_CANDIDATES_BOLD, 30 * s, 18 * s, (foot["w"] - 48) * s)
        draw_text_aligned(
            d,
            (foot["x"] + foot["w"] / 2) * s,
            (foot["y"] + foot["h"] * 0.56) * s,
            key_diff,
            font=f_diff,
            fill=(255, 255, 255, 255),
            align="center",
            max_width=(foot["w"] - 48) * s,
        )

        img = img.resize((w, h), Image.Resampling.LANCZOS)
        img.save(out_dir / f"hud_{phase}.png", "PNG")


def draw_status_icon(draw, cx, cy, r, mode, fg, bg=None):
    """矢量绘制状态图标（active=播放三角, checked=对勾, pending=空心圆），避免缺字方块。"""
    if bg is not None:
        draw.ellipse([cx - r, cy - r, cx + r, cy + r], fill=bg)
    if mode == "active":
        # 居中右指三角形
        pts = [
            (cx - r * 0.32, cy - r * 0.45),
            (cx + r * 0.52, cy),
            (cx - r * 0.32, cy + r * 0.45),
        ]
        draw.polygon(pts, fill=fg)
    elif mode == "checked":
        # 居中矢量对勾
        pts = [
            (cx - r * 0.44, cy + r * 0.02),
            (cx - r * 0.12, cy + r * 0.36),
            (cx + r * 0.46, cy - r * 0.34),
        ]
        draw.line(pts, fill=fg, width=max(3, int(round(r * 0.28))), joint="curve")
    else:
        draw.ellipse([cx - r * 0.72, cy - r * 0.72, cx + r * 0.72, cy + r * 0.72], outline=fg, width=max(2, int(round(r * 0.18))))


def render_prompt_bar_live_verify(spec):
    w, h = spec["width"], spec["height"]
    out_dir = Path(spec["outDir"])
    phrases = spec["phrases"]
    tag = spec.get("tag", "片中镜头指令 · 逐句核验")
    verdict = spec.get("verdict", "按画面时序逐句核验完成")
    phases = spec["phases"]
    s = 2

    accent_active = hex_rgba("#4ade80")
    accent_done = hex_rgba("#38bdf8")

    for idx, ph in enumerate(phases):
        img = Image.new("RGBA", (w * s, h * s), (0, 0, 0, 0))
        d = ImageDraw.Draw(img)

        pad = 24 * s
        bar_y = 32 * s
        bar_w = w * s - pad * 2
        row_h = 56 * s if w < h else 54 * s
        bar_h = (52 + len(phrases) * (row_h // s + 10) + 18) * s if w < h else 132 * s

        # 顶部高对比核验指令条
        d.rounded_rectangle(
            [pad, bar_y, pad + bar_w, bar_y + bar_h],
            radius=20 * s,
            fill=(10, 15, 26, 232),
            outline=(74, 222, 128, 175),
            width=3 * s,
        )

        f_tag = load_font(FONT_CANDIDATES_BOLD, 17 * s)
        draw_pill(
            d,
            pad + 18 * s,
            bar_y + 14 * s,
            tag,
            bg=(74, 222, 128, 36),
            fg=accent_active,
            font=f_tag,
            pad_x=12 * s,
            pad_y=5 * s,
        )

        active_idx = ph.get("activeIndex", -1)
        checked_count = ph.get("checkedCount", 0)
        done_all = ph.get("showVerdict", False)
        status_str = f"已核验 {checked_count}/{len(phrases)}"
        draw_text_aligned(
            d,
            pad + bar_w - 20 * s,
            bar_y + 20 * s,
            status_str,
            font=f_tag,
            fill=accent_active if done_all else (203, 213, 225, 255),
            align="right",
        )

        # 绘制各条短语卡片（全部使用矢量状态图标，绝不出现缺字方块）
        if w < h:
            # 竖屏纵向平铺，手机端一眼看清
            cur_y = bar_y + 56 * s
            for p_i, phrase in enumerate(phrases):
                is_checked = p_i < checked_count
                is_active = p_i == active_idx
                if is_active:
                    bg = accent_active
                    fg = (7, 19, 26, 255)
                    border = (255, 255, 255, 220)
                    icon_mode, icon_bg, icon_fg = "active", (7, 19, 26, 230), (74, 222, 128, 255)
                elif is_checked:
                    bg = (16, 42, 60, 235)
                    fg = (224, 242, 254, 255)
                    border = accent_done
                    icon_mode, icon_bg, icon_fg = "checked", accent_done, (7, 19, 26, 255)
                else:
                    bg = (30, 41, 59, 210)
                    fg = (203, 213, 225, 255)
                    border = (148, 163, 184, 70)
                    icon_mode, icon_bg, icon_fg = "pending", None, (148, 163, 184, 200)

                rx0 = pad + 16 * s
                d.rounded_rectangle(
                    [rx0, cur_y, pad + bar_w - 16 * s, cur_y + row_h],
                    radius=14 * s,
                    fill=bg,
                    outline=border,
                    width=2 * s,
                )
                draw_status_icon(d, rx0 + 26 * s, cur_y + row_h / 2, 13 * s, icon_mode, icon_fg, icon_bg)
                label = f"{p_i + 1}. {phrase}"
                f_ph = fit_font(d, label, FONT_CANDIDATES_BOLD, 24 * s, 16 * s, bar_w - 92 * s)
                draw_text_aligned(
                    d,
                    rx0 + 50 * s,
                    cur_y + 14 * s,
                    label,
                    font=f_ph,
                    fill=fg,
                    max_width=bar_w - 92 * s,
                )
                cur_y += row_h + 10 * s
        else:
            # 横屏横向三列平铺
            gap = 12 * s
            inner_w = bar_w - 32 * s
            col_w = (inner_w - gap * (len(phrases) - 1)) / max(1, len(phrases))
            cy = bar_y + 58 * s
            for p_i, phrase in enumerate(phrases):
                cx = pad + 16 * s + p_i * (col_w + gap)
                is_checked = p_i < checked_count
                is_active = p_i == active_idx
                if is_active:
                    bg, fg, border = accent_active, (7, 19, 26, 255), (255, 255, 255, 220)
                    icon_mode, icon_bg, icon_fg = "active", (7, 19, 26, 230), (74, 222, 128, 255)
                elif is_checked:
                    bg, fg, border = (16, 42, 60, 235), (224, 242, 254, 255), accent_done
                    icon_mode, icon_bg, icon_fg = "checked", accent_done, (7, 19, 26, 255)
                else:
                    bg, fg, border = (30, 41, 59, 210), (203, 213, 225, 255), (148, 163, 184, 70)
                    icon_mode, icon_bg, icon_fg = "pending", None, (148, 163, 184, 200)
                d.rounded_rectangle([cx, cy, cx + col_w, cy + row_h], radius=14 * s, fill=bg, outline=border, width=2 * s)
                draw_status_icon(d, cx + 22 * s, cy + row_h / 2, 11 * s, icon_mode, icon_fg, icon_bg)
                label = f"{p_i + 1}. {phrase}"
                f_ph = fit_font(d, label, FONT_CANDIDATES_BOLD, 22 * s, 14 * s, col_w - 56 * s)
                draw_text_aligned(d, cx + 42 * s, cy + 14 * s, label, font=f_ph, fill=fg, max_width=col_w - 56 * s)

        # 底部收束结论条
        if done_all:
            fh = 112 * s
            fy = h * s - fh - 44 * s
            d.rounded_rectangle(
                [pad, fy, pad + bar_w, fy + fh],
                radius=20 * s,
                fill=(10, 15, 26, 236),
                outline=accent_active,
                width=3 * s,
            )
            draw_text_aligned(d, pad + 26 * s, fy + 18 * s, "核验收束", font=f_tag, fill=accent_active)
            f_v = fit_font(d, verdict, FONT_CANDIDATES_BOLD, 28 * s, 18 * s, bar_w - 52 * s)
            draw_text_aligned(
                d,
                w * s / 2,
                fy + 58 * s,
                verdict,
                font=f_v,
                fill=(255, 255, 255, 255),
                align="center",
                max_width=bar_w - 52 * s,
            )

        img = img.resize((w, h), Image.Resampling.LANCZOS)
        img.save(out_dir / f"phase_{idx:02d}.png", "PNG")


def render_split_seam_motion(spec):
    w, h = spec["width"], spec["height"]
    out_dir = Path(spec["outDir"])
    beats = spec["beats"]
    label_a = spec.get("labelA", "画面 A")
    label_b = spec.get("labelB", "画面 B")
    title = spec.get("title", "中缝动作对位分屏")
    s = 2

    for idx, beat in enumerate(beats):
        img = Image.new("RGBA", (w * s, h * s), (0, 0, 0, 0))
        d = ImageDraw.Draw(img)

        mid_x = w * s // 2
        highlight = idx >= 1
        seam_col = (56, 189, 248, 255) if highlight else (255, 255, 255, 190)
        d.rectangle([mid_x - 3 * s, 0, mid_x + 3 * s, h * s], fill=seam_col)

        f_pill = load_font(FONT_CANDIDATES_BOLD, 18 * s)
        draw_pill(d, 24 * s, 32 * s, label_a, (10, 15, 26, 210), (248, 250, 252, 255), f_pill, 14 * s, 6 * s)
        draw_pill(
            d,
            (w - 24) * s,
            32 * s,
            label_b,
            (10, 15, 26, 210),
            (56, 189, 248, 255),
            f_pill,
            14 * s,
            6 * s,
            align="right",
        )

        # 底部节拍提示卡
        pad = 24 * s
        card_h = 116 * s
        card_y = h * s - card_h - 36 * s
        d.rounded_rectangle(
            [pad, card_y, w * s - pad, card_y + card_h],
            radius=18 * s,
            fill=(10, 15, 26, 224),
            outline=seam_col,
            width=2 * s,
        )
        draw_text_aligned(d, pad + 22 * s, card_y + 16 * s, f"{title} · 节拍 {idx + 1}/{len(beats)}", font=f_pill, fill=(56, 189, 248, 255))
        f_act = fit_font(d, beat["action"], FONT_CANDIDATES_BOLD, 24 * s, 16 * s, w * s - pad * 2 - 44 * s)
        draw_text_aligned(d, pad + 22 * s, card_y + 58 * s, beat["action"], font=f_act, fill=(255, 255, 255, 255), max_width=w * s - pad * 2 - 44 * s)

        img = img.resize((w, h), Image.Resampling.LANCZOS)
        img.save(out_dir / f"beat_{idx:02d}.png", "PNG")


def render_corner_pip_walkthrough(spec):
    w, h = spec["width"], spec["height"]
    out_dir = Path(spec["outDir"])
    pip = spec["pip"]
    beats = spec["beats"]
    title = spec.get("title", "左下角画中画演示")
    s = 2

    render_rounded_mask(pip["w"], pip["h"], pip["radius"], out_dir / "mask_pip.png")

    for idx, beat in enumerate(beats):
        img = Image.new("RGBA", (w * s, h * s), (0, 0, 0, 0))
        d = ImageDraw.Draw(img)
        f_pill = load_font(FONT_CANDIDATES_BOLD, 17 * s)

        # 顶部安全区标题条（避开左下角 PiP）
        pad = 24 * s
        top_h = 104 * s
        d.rounded_rectangle(
            [pad, 28 * s, w * s - pad, 28 * s + top_h],
            radius=18 * s,
            fill=(10, 15, 26, 220),
            outline=(56, 189, 248, 160),
            width=2 * s,
        )
        draw_text_aligned(
            d,
            pad + 20 * s,
            42 * s,
            f"{title} · {idx + 1}/{len(beats)}",
            font=f_pill,
            fill=(56, 189, 248, 255),
        )
        f_act = fit_font(d, beat["action"], FONT_CANDIDATES_BOLD, 23 * s, 15 * s, w * s - pad * 2 - 40 * s)
        draw_text_aligned(d, pad + 20 * s, 82 * s, beat["action"], font=f_act, fill=(255, 255, 255, 255), max_width=w * s - pad * 2 - 40 * s)

        # PiP 出现后绘制圆角描边与“讲解”角标
        if idx >= 1:
            px, py, pw, ph = pip["x"] * s, pip["y"] * s, pip["w"] * s, pip["h"] * s
            d.rounded_rectangle([px, py, px + pw, py + ph], radius=pip["radius"] * s, outline=(56, 189, 248, 230), width=4 * s)
            draw_pill(d, px + 10 * s, py - 24 * s, "实景讲解", (56, 189, 248, 235), (8, 15, 26, 255), load_font(FONT_CANDIDATES_BOLD, 14 * s), 10 * s, 4 * s)

        img = img.resize((w, h), Image.Resampling.LANCZOS)
        img.save(out_dir / f"beat_{idx:02d}.png", "PNG")


def render_beat_sequence(spec):
    """通用节拍驱动叠层渲染器：支持无 caseId 的新风格 motion.json 及所有时间轴类案例。"""
    w, h = spec["width"], spec["height"]
    out_dir = Path(spec["outDir"])
    beats = spec["beats"]
    title = spec.get("title", "定制节奏剪辑")
    intent = spec.get("intent", "")
    accent = hex_rgba(spec.get("accent", "#38bdf8"))
    s = 2

    for idx, beat in enumerate(beats):
        img = Image.new("RGBA", (w * s, h * s), (0, 0, 0, 0))
        d = ImageDraw.Draw(img)

        # 可选局部聚焦聚光灯（用于 local-focus-spotlight 或自定义 spotlight 节拍）
        spot = beat.get("spotlight")
        if isinstance(spot, dict):
            sx = int(spot.get("x", 0.15) * w * s)
            sy = int(spot.get("y", 0.28) * h * s)
            sw = int(spot.get("w", 0.70) * w * s)
            sh = int(spot.get("h", 0.34) * h * s)
            dim = Image.new("RGBA", (w * s, h * s), (5, 8, 15, 168))
            dim_draw = ImageDraw.Draw(dim)
            dim_draw.rounded_rectangle([sx, sy, sx + sw, sy + sh], radius=18 * s, fill=(0, 0, 0, 0))
            img = Image.alpha_composite(img, dim)
            d = ImageDraw.Draw(img)
            d.rounded_rectangle([sx, sy, sx + sw, sy + sh], radius=18 * s, outline=accent, width=4 * s)

        pad = 24 * s
        top_y = 28 * s

        # 顶部轻量进度与标题栏
        f_small = load_font(FONT_CANDIDATES_BOLD, 16 * s)
        f_mono = load_font(FONT_CANDIDATES_MONO, 16 * s)
        draw_pill(
            d,
            pad,
            top_y,
            title[:20] + ("…" if len(title) > 20 else ""),
            bg=(10, 15, 26, 212),
            fg=(248, 250, 252, 255),
            font=f_small,
            pad_x=14 * s,
            pad_y=7 * s,
            border=(255, 255, 255, 50),
        )
        draw_pill(
            d,
            w * s - pad,
            top_y,
            f"BEAT {idx + 1:02d}/{len(beats):02d} · {beat['at']:.1f}s",
            bg=(10, 15, 26, 212),
            fg=accent,
            font=f_mono,
            pad_x=14 * s,
            pad_y=7 * s,
            align="right",
            border=accent,
        )

        # 顶部章节分段进度条
        rail_y = top_y + 48 * s
        rail_w = w * s - pad * 2
        gap = 8 * s
        seg_w = (rail_w - gap * (len(beats) - 1)) / max(1, len(beats))
        for b_i in range(len(beats)):
            rx = pad + b_i * (seg_w + gap)
            col = accent if b_i <= idx else (255, 255, 255, 65)
            d.rounded_rectangle([rx, rail_y, rx + seg_w, rail_y + 6 * s], radius=3 * s, fill=col)

        # 底部节拍卡片（优先微调字号单行排版，其次均衡换行，杜绝单字孤行与截断）
        action_text = str(beat.get("caption") or beat.get("action") or "").strip()
        body_max_w = w * s - pad * 2 - 48 * s
        base_size = 25 * s if w < h else 24 * s
        min_single_size = 20 * s
        f_body = load_font(FONT_CANDIDATES_BOLD, base_size)
        raw_bb = d.textbbox((0, 0), action_text, font=f_body)
        if raw_bb[2] - raw_bb[0] <= body_max_w:
            lines = [action_text]
        else:
            # 若轻度缩小字号可整行干净容纳，避免 1–2 字掉到第二行
            fitted_single = False
            for try_size in range(base_size - 2 * s, min_single_size - 1, -2 * s):
                f_try = load_font(FONT_CANDIDATES_BOLD, try_size)
                bb_try = d.textbbox((0, 0), action_text, font=f_try)
                if bb_try[2] - bb_try[0] <= body_max_w:
                    f_body = f_try
                    lines = [action_text]
                    fitted_single = True
                    break
            if not fitted_single:
                lines = wrap_text(d, action_text, f_body, body_max_w, max_lines=2)

        show_intent = idx == len(beats) - 1 and intent and len(str(intent).strip()) <= 36
        card_h = (58 + len(lines) * 34 + (28 if show_intent else 0)) * s
        card_y = h * s - card_h - 36 * s

        d.rounded_rectangle(
            [pad, card_y, w * s - pad, card_y + card_h],
            radius=20 * s,
            fill=(10, 15, 26, 228),
            outline=accent if idx == len(beats) - 1 else (255, 255, 255, 55),
            width=2 * s,
        )
        tag_label = beat.get("tag") or (f"阶段 {idx + 1}" + (" · 慢放释放" if beat.get("speed", 1) < 0.9 else ""))
        draw_text_aligned(d, pad + 24 * s, card_y + 16 * s, tag_label, font=f_small, fill=accent)

        line_y = card_y + 48 * s
        for line in lines:
            draw_text_aligned(d, pad + 24 * s, line_y, line, font=f_body, fill=(255, 255, 255, 255))
            line_y += 34 * s

        if show_intent:
            f_intent = fit_font(d, str(intent).strip(), FONT_CANDIDATES_REGULAR, 17 * s, 14 * s, body_max_w)
            draw_text_aligned(
                d,
                pad + 24 * s,
                line_y + 4 * s,
                str(intent).strip(),
                font=f_intent,
                fill=(148, 163, 184, 255),
                max_width=body_max_w,
            )

        img = img.resize((w, h), Image.Resampling.LANCZOS)
        img.save(out_dir / f"beat_{idx:02d}.png", "PNG")


def main():
    if len(sys.argv) != 2:
        sys.stderr.write("Usage: render_overlays.py <spec.json>\n")
        sys.exit(2)
    spec_path = Path(sys.argv[1])
    spec = json.loads(spec_path.read_text(encoding="utf-8"))
    out_dir = Path(spec["outDir"])
    out_dir.mkdir(parents=True, exist_ok=True)

    engine = spec["engine"]
    if engine == "diagonal-dual-compare":
        render_diagonal_dual_compare(spec)
    elif engine == "prompt-bar-live-verify":
        render_prompt_bar_live_verify(spec)
    elif engine == "split-seam-motion":
        render_split_seam_motion(spec)
    elif engine == "corner-pip-walkthrough":
        render_corner_pip_walkthrough(spec)
    elif engine == "beat-sequence":
        render_beat_sequence(spec)
    else:
        raise ValueError(f"Unsupported overlay engine: {engine}")


if __name__ == "__main__":
    main()
