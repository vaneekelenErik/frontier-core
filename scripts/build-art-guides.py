#!/usr/bin/env python3
"""
Generate pixel-locked alignment guides for Nano Banana 3 (generate_image)
from data/content.json so the painted basin and sprite sheets align cleanly.
"""
from __future__ import annotations

import json
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
CONTENT = ROOT / "data" / "content.json"
OUT = Path("/tmp/fc_guides")


def build_basin_guide(map_data: dict) -> None:
    # Exact 16:9 canvas with centered 32:20 (1600x1000) playable basin + 89px basalt margins
    w, h = 1778, 1000
    cell = 50
    ox = (w - map_data["width"] * cell) // 2  # 89
    oy = 0

    img = Image.new("RGB", (w, h), (35, 23, 19))
    d = ImageDraw.Draw(img)

    colors = {
        "#": (46, 30, 24),   # MESA
        ".": (125, 82, 58),  # FLOOR
        "R": (169, 118, 84), # RIM
        "C": (86, 100, 112), # CORE pad
        "S": (125, 82, 58),  # RIFT clearing (prop drawn as sprite)
        "G": (125, 82, 58),  # GEYSER clearing
        "T": (125, 82, 58),  # TECH_POD clearing
    }

    grid = map_data["grid"]
    for gy, row in enumerate(grid):
        for gx, ch in enumerate(row):
            x0 = ox + gx * cell
            y0 = oy + gy * cell
            x1 = x0 + cell
            y1 = y0 + cell
            c = colors.get(ch, (46, 30, 24))
            d.rectangle((x0, y0, x1, y1), fill=c)
            if ch == "#":
                # Subtle raised basalt bevel
                d.rectangle((x0 + 2, y0 + 2, x1 - 2, y1 - 8), fill=(58, 38, 30))
            elif ch == "R":
                # Flat high-ground rim perch with crisp light lip
                d.rectangle((x0 + 2, y0 + 2, x1 - 2, y1 - 2), fill=(178, 126, 90), outline=(214, 166, 128), width=2)
            elif ch == ".":
                d.rectangle((x0, y0, x1, y1), outline=(112, 72, 50), width=1)

    # Mark central 2x2 drop-core landing pad subtly
    cx0 = ox + 15 * cell
    cy0 = oy + 9 * cell
    d.ellipse((cx0 + 6, cy0 + 6, cx0 + cell * 2 - 6, cy0 + cell * 2 - 6), fill=(72, 86, 98), outline=(104, 148, 168), width=3)

    img.save(OUT / "basin_guide_16x9.png")
    print(f"Wrote {OUT / 'basin_guide_16x9.png'} ({w}x{h})")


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
    # Outer subtle border
    d.rectangle((0, 0, w - 1, h - 1), outline=(232, 232, 232), width=2)
    out_path = OUT / name
    img.save(out_path)
    print(f"Wrote {out_path} ({w}x{h}, {cols}x{rows})")


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    content = json.loads(CONTENT.read_text(encoding="utf-8"))
    build_basin_guide(content["maps"][0])
    build_grid_guide("guide_2x2.png", 1024, 1024, 2, 2)
    build_grid_guide("guide_3x2.png", 1024, 1024, 3, 2)
    build_grid_guide("guide_4x2.png", 1600, 900, 4, 2)
    build_grid_guide("guide_4x3.png", 1600, 900, 4, 3)


if __name__ == "__main__":
    main()
