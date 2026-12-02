# -*- coding: utf-8 -*-
"""生成 Microsoft Edge 加载项商店需要的图片素材。

产物（store/ 目录）：
  logo-300.png       扩展徽标 300x300（1:1，商店要求最小 128）
  tile-440x280.png   小型促销磁贴 440x280
  tile-1400x560.png  大型促销磁贴 1400x560

截图不在这里生成（由 tools/gen-store-shots.cjs 用真实浏览器渲染）。
用法：python tools/make-store-assets.py
"""
import os
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "store")
os.makedirs(OUT, exist_ok=True)

TOP = (88, 101, 242)      # #5865F2 Discord 蓝
BOTTOM = (139, 92, 246)   # #8B5CF6 紫
FONT_BD = r"C:\Windows\Fonts\msyhbd.ttc"
FONT_RG = r"C:\Windows\Fonts\msyh.ttc"
SS = 4


def gradient(size, top=TOP, bottom=BOTTOM):
    img = Image.new("RGB", size)
    px = img.load()
    w, h = size
    for y in range(h):
        t = y / max(1, h - 1)
        r = round(top[0] + (bottom[0] - top[0]) * t)
        g = round(top[1] + (bottom[1] - top[1]) * t)
        b = round(top[2] + (bottom[2] - top[2]) * t)
        for x in range(w):
            px[x, y] = (r, g, b)
    return img


def rounded_mask(size, radius):
    m = Image.new("L", size, 0)
    ImageDraw.Draw(m).rounded_rectangle([0, 0, size[0] - 1, size[1] - 1], radius=radius, fill=255)
    return m


def draw_glyph(img, box, text="译", color=(255, 255, 255, 255), font_path=FONT_BD, ratio=0.62):
    """把字画进 box=(x, y, w, h) 居中，高度约 h*ratio。"""
    draw = ImageDraw.Draw(img)
    bx, by, bw, bh = box
    target = bh * ratio
    fs = max(10, round(target))
    font = ImageFont.truetype(font_path, fs)
    while fs > 10:
        b = draw.textbbox((0, 0), text, font=font)
        if (b[3] - b[1]) <= target:
            break
        fs -= 2
        font = ImageFont.truetype(font_path, fs)
    b = draw.textbbox((0, 0), text, font=font)
    w, h = b[2] - b[0], b[3] - b[1]
    draw.text((bx + (bw - w) / 2 - b[0], by + (bh - h) / 2 - b[1]), text, font=font, fill=color)


def logo(size=300):
    big = size * SS
    img = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    img.paste(gradient((big, big)), (0, 0), rounded_mask((big, big), round(big * 0.22)))
    draw_glyph(img, (0, 0, big, big), ratio=0.62)
    return img.resize((size, size), Image.LANCZOS)


def tile(w, h, title, subtitle):
    big = (w * SS, h * SS)
    base = gradient(big, (70, 82, 214), (124, 78, 232))
    img = Image.new("RGBA", big, (0, 0, 0, 0))
    img.paste(base, (0, 0))

    # 左侧圆角图标块
    pad = round(big[1] * 0.14)
    side = big[1] - pad * 2
    icon = Image.new("RGBA", (side, side), (0, 0, 0, 0))
    icon.paste(
        gradient((side, side), (255, 255, 255), (232, 236, 255)),
        (0, 0),
        rounded_mask((side, side), round(side * 0.24)),
    )
    draw_glyph(icon, (0, 0, side, side), color=(88, 101, 242, 255), ratio=0.6)
    img.alpha_composite(icon, (pad, pad))

    draw = ImageDraw.Draw(img)
    text_x = pad * 2 + side
    text_w = big[0] - text_x - pad

    fs1 = round(big[1] * 0.155)
    f1 = ImageFont.truetype(FONT_BD, fs1)
    while fs1 > 12:
        b = draw.textbbox((0, 0), title, font=f1)
        if b[2] - b[0] <= text_w:
            break
        fs1 -= 2
        f1 = ImageFont.truetype(FONT_BD, fs1)

    fs2 = round(big[1] * 0.088)
    f2 = ImageFont.truetype(FONT_RG, fs2)
    while fs2 > 10:
        b = draw.textbbox((0, 0), subtitle, font=f2)
        if b[2] - b[0] <= text_w:
            break
        fs2 -= 1
        f2 = ImageFont.truetype(FONT_RG, fs2)

    b1 = draw.textbbox((0, 0), title, font=f1)
    b2 = draw.textbbox((0, 0), subtitle, font=f2)
    h1, h2 = b1[3] - b1[1], b2[3] - b2[1]
    gap = round(big[1] * 0.05)
    total = h1 + gap + h2
    y = (big[1] - total) / 2
    draw.text((text_x - b1[0], y - b1[1]), title, font=f1, fill=(255, 255, 255, 255))
    draw.text(
        (text_x - b2[0], y + h1 + gap - b2[1]),
        subtitle,
        font=f2,
        fill=(226, 231, 255, 255),
    )
    return img.resize((w, h), Image.LANCZOS)


logo(300).save(os.path.join(OUT, "logo-300.png"))
print("saved store/logo-300.png 300x300")

tile(440, 280, "网页消息翻译", "Discord · Telegram · Fluxer").save(os.path.join(OUT, "tile-440x280.png"))
print("saved store/tile-440x280.png 440x280")

tile(1400, 560, "Discord / Telegram / Fluxer 网页翻译", "外语消息自动翻译成中文，支持多种翻译源").save(
    os.path.join(OUT, "tile-1400x560.png")
)
print("saved store/tile-1400x560.png 1400x560")
