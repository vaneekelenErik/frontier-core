#!/usr/bin/env python3
"""
Generate pixel-locked alignment guides for Nano Banana 3 (generate_image)
from data/content.json for all 3 planetary sectors + sprite sheet grids.
"""
from __future__ import annotations

import json
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
CONTENT = ROOT / "data" / "content.json"
OUT = Path("/tmp/fc_guides")


def build_basin_guide(map_data: dict, out_name: str, palette: dict) -> None:
    w, h = 1778, 1000
    cell = 50
    ox = (w - map_data["width"] * cell) // 2  # 89
    oy = 0

    img = Image.new("RGB", (w, h), palette["outer"])
    d = ImageDraw.Draw(img)

    colors = {
        "#": palette["mesa"],
        ".": palette["floor"],
        "R": palette["rim"],
        "C": palette["pad"],
        "S": palette["floor"],
        "G": palette["floor"],
        "T": palette["floor"],
    }

    grid = map_data["grid"]
    for gy, row in enumerate(grid):
        for gx, ch in enumerate(row):
            x0 = ox + gx * cell
            y0 = oy + gy * cell
            x1 = x0 + cell
            y1 = y0 + cell
            c = colors.get(ch, palette["mesa"])
            d.rectangle((x0, y0, x1, y1), fill=c)
            if ch == "#":
                d.rectangle((x0 + 2, y0 + 2, x1 - 2, y1 - 8), fill=palette["mesa_top"])
            elif ch == "R":
                d.rectangle((x0 + 2, y0 + 2, x1 - 2, y1 - 2), fill=palette["rim"], outline=palette["rim_edge"], width=2)
            elif ch == ".":
                d.rectangle((x0, y0, x1, y1), outline=palette["grid"], width=1)

    cx0 = ox + 15 * cell
    cy0 = oy + 9 * cell
    d.ellipse((cx0 + 6, cy0 + 6, cx0 + cell * 2 - 6, cy0 + cell * 2 - 6), fill=palette["pad"], outline=palette["pad_edge"], width=3)

    img.save(OUT / out_name)
    print(f"Wrote {OUT / out_name} ({w}x{h})")


def build_grid_guide(name: str, w: int, h: int, cols: int, rows: int) -> None:
    img = Image.new("RGB", (w, h), (255, 255, 255))
    d = ImageDraw.Draw(img)
    cw = w / cols
    ch = h / rows
    for c in range(1, cols):
        x = int(round(c * cw))
        d.line((x, 0, x, h), fill=(232, 232, 232), width=2)
    for r in range(1, rows):
        y = int(round(r * ch))
        d.line((0, y, w, y), fill=(232, 232, 232), width=2)
    d.rectangle((0, 0, w - 1, h - 1), outline=(232, 232, 232), width=2)
    out_path = OUT / name
    img.save(out_path)
    print(f"Wrote {out_path} ({w}x{h}, {cols}x{rows})")


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    content = json.loads(CONTENT.read_text(encoding="utf-8"))

    rust_pal = {
        "outer": (35, 23, 19), "mesa": (46, 30, 24), "mesa_top": (58, 38, 30),
        "floor": (125, 82, 58), "grid": (112, 72, 50),
        "rim": (178, 126, 90), "rim_edge": (214, 166, 128),
        "pad": (72, 86, 98), "pad_edge": (104, 148, 168),
    }
    cryo_pal = {
        "outer": (22, 34, 48), "mesa": (30, 48, 68), "mesa_top": (48, 72, 96),
        "floor": (118, 146, 172), "grid": (102, 128, 152),
        "rim": (162, 188, 210), "rim_edge": (216, 236, 248),
        "pad": (74, 92, 110), "pad_edge": (124, 196, 232),
    }
    spore_pal = {
        "outer": (16, 14, 28), "mesa": (24, 20, 40), "mesa_top": (38, 30, 62),
        "floor": (58, 52, 82), "grid": (48, 42, 68),
        "rim": (96, 86, 128), "rim_edge": (116, 212, 224),
        "pad": (46, 56, 76), "pad_edge": (92, 224, 220),
    }

    build_basin_guide(content["maps"][0], "basin_guide_16x9.png", rust_pal)
    if len(content["maps"]) > 1:
        build_basin_guide(content["maps"][1], "cryo_basin_guide_16x9.png", cryo_pal)
    if len(content["maps"]) > 2:
        build_basin_guide(content["maps"][2], "spore_basin_guide_16x9.png", spore_pal)

    build_grid_guide("guide_2x2.png", 1024, 1024, 2, 2)
    build_grid_guide("guide_3x2.png", 1024, 1024, 3, 2)
    build_grid_guide("guide_4x2.png", 1600, 900, 4, 2)
    build_grid_guide("guide_4x3.png", 1600, 900, 4, 3)


if __name__ == "__main__":
    main()
