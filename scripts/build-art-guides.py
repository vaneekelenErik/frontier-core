#!/usr/bin/env python3
"""
Generate smooth, organic, ZERO-grid-line alignment guides for Nano Banana 3
(generate_image) from the current wide-open maps in data/content.json.
"""
from __future__ import annotations

import json
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
CONTENT = ROOT / "data" / "content.json"
OUT = Path("/tmp/fc_guides")


def build_basin_guide(map_data: dict, out_name: str, palette: dict) -> None:
    w, h = 1778, 1000
    cell = 50
    ox = (w - map_data["width"] * cell) // 2  # 89
    oy = 0
    grid = map_data["grid"]

    # Base flat open floor (ZERO grid lines!)
    img = Image.new("RGB", (w, h), palette["floor"])
    d = ImageDraw.Draw(img)

    # Outer bleed strips use matching perimeter cliff base color
    d.rectangle((0, 0, ox, h), fill=palette["outer"])
    d.rectangle((ox + map_data["width"] * cell, 0, w, h), fill=palette["outer"])

    # Build seamless fused binary masks for contiguous mesa islands (ZERO bubble-wrap grid bumps!)
    mesa_mask = Image.new("L", (w, h), 0)
    mm = ImageDraw.Draw(mesa_mask)
    gw = map_data["width"]
    gh = map_data["height"]
    for gy, row in enumerate(grid):
        for gx, ch in enumerate(row):
            if ch != "#":
                continue
            x0 = ox + gx * cell
            y0 = oy + gy * cell
            x1 = x0 + cell
            y1 = y0 + cell
            # Extend edge walls seamlessly into the 16:9 side bleed strips
            if gx == 0:
                x0 = 0
            if gx == gw - 1:
                x1 = w
            mm.rectangle((x0, y0, x1, y1), fill=255)

    def smooth_mask(mask: Image.Image, blur_r: float, lo: int = 112, hi: int = 144) -> Image.Image:
        b = mask.filter(ImageFilter.GaussianBlur(radius=blur_r))
        span = max(1, hi - lo)
        return b.point(lambda v: 0 if v <= lo else (255 if v >= hi else int((v - lo) * 255 / span)))

    # Smooth exterior cliff silhouette (internal cell seams are 100% fused solid!)
    cliff_alpha = smooth_mask(mesa_mask, blur_r=10.5, lo=108, hi=148)
    # Slightly inset elevated plateau top mask (also smoothly rounded, shifted up-left for 2.5D bevel!)
    top_eroded = mesa_mask.filter(ImageFilter.MinFilter(19))
    top_alpha = smooth_mask(top_eroded, blur_r=9.0, lo=110, hi=146)
    # Soft cast drop shadow shifted bottom-right
    shadow_src = Image.new("L", (w, h), 0)
    shadow_src.paste(cliff_alpha, (10, 14))
    shadow_alpha = shadow_src.filter(ImageFilter.GaussianBlur(radius=11)).point(lambda v: int(v * 0.36))

    base_rgba = img.convert("RGBA")
    shadow_fill = Image.new("RGBA", (w, h), (0, 0, 0, 255))
    shadow_fill.putalpha(shadow_alpha)
    base_rgba.alpha_composite(shadow_fill)

    cliff_fill = Image.new("RGBA", (w, h), (*palette["mesa"], 255))
    cliff_fill.putalpha(cliff_alpha)
    base_rgba.alpha_composite(cliff_fill)

    # Shift plateau top slightly up-left to communicate warm top-left sunlight & cliff wall height
    top_shifted = Image.new("L", (w, h), 0)
    top_shifted.paste(top_alpha, (-2, -7))
    top_fill = Image.new("RGBA", (w, h), (*palette["mesa_top"], 255))
    top_fill.putalpha(top_shifted)
    base_rgba.alpha_composite(top_fill)
    d = ImageDraw.Draw(base_rgba)

    # Clean chamfered elevated terrace ledges on RIM cells (no grid strokes)
    for gy, row in enumerate(grid):
        for gx, ch in enumerate(row):
            if ch != "R":
                continue
            x0 = ox + gx * cell
            y0 = oy + gy * cell
            x1 = x0 + cell
            y1 = y0 + cell
            d.rounded_rectangle((x0 + 2, y0 + 5, x1 - 2, y1 + 3), radius=11, fill=(0, 0, 0, 68))
            d.rounded_rectangle((x0 + 3, y0 + 2, x1 - 3, y1 - 2), radius=11, fill=(*palette["rim"], 255))
            d.rounded_rectangle((x0 + 8, y0 + 7, x1 - 8, y1 - 8), radius=7, fill=(*palette["rim_edge"], 255))

    # Central octagonal landing crater pad for the 2x2 Colony Drop-Core
    if map_data.get("coreCells"):
        min_x = min(c["x"] for c in map_data["coreCells"])
        min_y = min(c["y"] for c in map_data["coreCells"])
        cx = ox + (min_x + 1) * cell
        cy = oy + (min_y + 1) * cell
        r = int(cell * 1.15)
        pts = [
            (cx - r * 0.42, cy - r),
            (cx + r * 0.42, cy - r),
            (cx + r, cy - r * 0.42),
            (cx + r, cy + r * 0.42),
            (cx + r * 0.42, cy + r),
            (cx - r * 0.42, cy + r),
            (cx - r, cy + r * 0.42),
            (cx - r, cy - r * 0.42),
        ]
        d.polygon(pts, fill=(*palette["pad"], 255), outline=(*palette["pad_edge"], 255))

    base_rgba.convert("RGB").save(OUT / out_name)
    print(f"Wrote organic guide {OUT / out_name} ({w}x{h})")


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    content = json.loads(CONTENT.read_text(encoding="utf-8"))

    rust_pal = {
        "outer": (78, 46, 32),
        "mesa": (92, 54, 36),
        "mesa_top": (128, 78, 52),
        "floor": (196, 136, 90),
        "rim": (152, 98, 66),
        "rim_edge": (218, 168, 122),
        "pad": (98, 110, 122),
        "pad_edge": (132, 184, 206),
    }
    cryo_pal = {
        "outer": (56, 86, 116),
        "mesa": (76, 114, 148),
        "mesa_top": (208, 228, 244),
        "floor": (166, 204, 224),
        "rim": (108, 144, 174),
        "rim_edge": (222, 242, 252),
        "pad": (98, 116, 134),
        "pad_edge": (136, 214, 242),
    }
    spore_pal = {
        "outer": (28, 24, 46),
        "mesa": (44, 36, 68),
        "mesa_top": (76, 64, 108),
        "floor": (64, 60, 92),
        "rim": (84, 72, 118),
        "rim_edge": (132, 202, 218),
        "pad": (66, 76, 96),
        "pad_edge": (118, 228, 222),
    }

    build_basin_guide(content["maps"][0], "basin_guide_16x9.png", rust_pal)
    if len(content["maps"]) > 1:
        build_basin_guide(content["maps"][1], "cryo_basin_guide_16x9.png", cryo_pal)
    if len(content["maps"]) > 2:
        build_basin_guide(content["maps"][2], "spore_basin_guide_16x9.png", spore_pal)


if __name__ == "__main__":
    main()
