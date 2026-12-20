#!/usr/bin/env python3
"""
Generate crisp 2.5D sci-fi WebP sprite atlases for FRONTIER CORE using Pillow.
Outputs into public/assets/:
  - terrain_props.webp
  - structures_bases.webp
  - structures_barrels.webp
  - units_enemies.webp
  - asset-pack.json (exact rects + 4-tuple [cx, cy, rx, ry] pivots)
  - game_manifest.json (SHA-256 atlas_hashes for cache-busted loading)
"""
from __future__ import annotations

import hashlib
import json
import math
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public" / "assets"
CONTENT_PATH = ROOT / "data" / "content.json"


def sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def make_canvas(w: int, h: int) -> tuple[Image.Image, ImageDraw.ImageDraw]:
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    return img, ImageDraw.Draw(img)


def draw_octagonal_pedestal(d: ImageDraw.ImageDraw, ox: int, oy: int, s: int, body: tuple, rim: tuple, core: tuple) -> None:
    pad = int(s * 0.12)
    x0, y0, x1, y1 = ox + pad, oy + pad, ox + s - pad, oy + s - pad
    cut = int(s * 0.16)
    # Shadow / skirt for 2.5D depth
    pts_shadow = [
        (x0 + cut, y0 + 5), (x1 - cut, y0 + 5), (x1, y0 + cut + 5), (x1, y1 - cut + 5),
        (x1 - cut, y1 + 5), (x0 + cut, y1 + 5), (x0, y1 - cut + 5), (x0, y0 + cut + 5)
    ]
    d.polygon(pts_shadow, fill=(10, 14, 20, 220))
    pts = [
        (x0 + cut, y0), (x1 - cut, y0), (x1, y0 + cut), (x1, y1 - cut),
        (x1 - cut, y1), (x0 + cut, y1), (x0, y1 - cut), (x0, y0 + cut)
    ]
    d.polygon(pts, fill=body, outline=rim, width=3)
    # Inner bearing ring
    cx, cy = ox + s // 2, oy + s // 2
    r = int(s * 0.24)
    d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=(18, 26, 36, 255), outline=rim, width=2)
    r2 = int(s * 0.11)
    d.ellipse((cx - r2, cy - r2, cx + r2, cy + r2), fill=core)
    # Corner rivets
    for rx, ry in [(x0 + cut, y0 + cut // 2 + 2), (x1 - cut, y0 + cut // 2 + 2), (x0 + cut, y1 - cut // 2 - 2), (x1 - cut, y1 - cut // 2 - 2)]:
        d.ellipse((rx - 2, ry - 2, rx + 2, ry + 2), fill=(210, 228, 238, 210))


def build_terrain_atlas() -> tuple[dict, str]:
    size = 96
    names = ["mesa", "rim", "geyser", "tech_pod", "rift", "core"]
    w = size * len(names)
    img, d = make_canvas(w, size)
    frames = {}

    for i, name in enumerate(names):
        ox = i * size
        if name == "mesa":
            d.rectangle((ox + 2, 2, ox + size - 2, size - 2), fill=(44, 28, 22, 255), outline=(22, 13, 10, 255), width=3)
            d.polygon([(ox + 8, 8), (ox + size - 10, 6), (ox + size - 8, size - 18), (ox + 12, size - 16)], fill=(69, 45, 35, 255), outline=(104, 70, 52, 255), width=2)
            d.polygon([(ox + 18, 16), (ox + size - 20, 14), (ox + size - 22, size - 32), (ox + 22, size - 28)], fill=(86, 56, 42, 255))
        elif name == "rim":
            d.rectangle((ox + 3, 3, ox + size - 3, size - 3), fill=(116, 78, 56, 255), outline=(218, 164, 118, 255), width=3)
            d.rectangle((ox + 11, 11, ox + size - 11, size - 11), fill=(138, 96, 68, 255), outline=(245, 206, 160, 180), width=2)
            d.line((ox + 18, 20, ox + size - 18, 20), fill=(255, 228, 196, 150), width=2)
        elif name == "geyser":
            cx, cy = ox + size // 2, size // 2
            d.ellipse((cx - 38, cy - 38, cx + 38, cy + 38), fill=(120, 74, 34, 210), outline=(255, 209, 102, 255), width=3)
            d.ellipse((cx - 22, cy - 22, cx + 22, cy + 22), fill=(255, 196, 76, 240))
            d.ellipse((cx - 10, cy - 10, cx + 10, cy + 10), fill=(255, 244, 190, 255))
        elif name == "tech_pod":
            d.rectangle((ox + 18, 18, ox + size - 18, size - 18), fill=(26, 44, 58, 255), outline=(104, 240, 255, 255), width=3)
            d.ellipse((ox + 30, 30, ox + size - 30, size - 30), fill=(56, 224, 255, 220))
            d.rectangle((ox + 42, 42, ox + size - 42, size - 42), fill=(230, 250, 255, 255))
        elif name == "rift":
            cx, cy = ox + size // 2, size // 2
            d.ellipse((cx - 42, cy - 42, cx + 42, cy + 42), fill=(150, 34, 58, 210), outline=(255, 92, 118, 255), width=3)
            d.ellipse((cx - 28, cy - 28, cx + 28, cy + 28), fill=(52, 12, 24, 255), outline=(255, 148, 122, 220), width=2)
            d.ellipse((cx - 14, cy - 14, cx + 14, cy + 14), fill=(18, 4, 10, 255))
        elif name == "core":
            cx, cy = ox + size // 2, size // 2
            d.ellipse((cx - 44, cy - 44, cx + 44, cy + 44), fill=(24, 38, 54, 255), outline=(56, 224, 255, 255), width=4)
            for k in range(8):
                ang = k * math.pi / 4
                x2 = cx + math.cos(ang) * 40
                y2 = cy + math.sin(ang) * 40
                d.line((cx, cy, x2, y2), fill=(90, 180, 210, 180), width=3)
            d.ellipse((cx - 24, cy - 24, cx + 24, cy + 24), fill=(18, 58, 78, 255), outline=(122, 240, 255, 255), width=3)
            d.ellipse((cx - 13, cy - 13, cx + 13, cy + 13), fill=(104, 242, 255, 255))

        frames[name] = {
            "x": ox,
            "y": 0,
            "w": size,
            "h": size,
            "pivot": [0.5, 0.5, 1.0, 1.0]
        }

    path = OUT / "terrain_props.webp"
    img.save(path, "WEBP", quality=92)
    return frames, sha256_file(path)


def build_structures_atlases(structure_ids: list[str]) -> tuple[dict, str, dict, str]:
    size = 96
    palette = {
        "relay_pylon": ((30, 48, 66, 255), (56, 224, 255, 255), (120, 246, 255, 255)),
        "tesla_substation": ((36, 56, 82, 255), (110, 248, 255, 255), (220, 255, 255, 255)),
        "pulse_turret": ((38, 46, 58, 255), (120, 196, 255, 255), (190, 232, 255, 255)),
        "vulcan_shredder": ((44, 52, 68, 255), (72, 164, 255, 255), (255, 214, 102, 255)),
        "seismic_mortar": ((54, 42, 34, 255), (255, 174, 77, 255), (255, 224, 160, 255)),
        "tectonic_howitzer": ((66, 40, 30, 255), (255, 127, 42, 255), (255, 200, 120, 255)),
        "cryo_grav_emitter": ((28, 52, 54, 255), (105, 232, 210, 255), (186, 255, 246, 255)),
        "prism_rail_spire": ((46, 36, 66, 255), (194, 146, 255, 255), (236, 206, 255, 255)),
        "flak_salvo_battery": ((60, 42, 38, 255), (255, 140, 102, 255), (255, 222, 190, 255)),
        "vanguard_drop_pod": ((34, 54, 40, 255), (120, 223, 143, 255), (198, 255, 212, 255)),
        "goliath_siege_mech": ((58, 50, 32, 255), (242, 201, 76, 255), (255, 238, 170, 255)),
        "aegis_shield_bunker": ((28, 50, 62, 255), (94, 226, 255, 255), (210, 250, 255, 255)),
        "extractor_rig": ((62, 50, 28, 255), (255, 209, 102, 255), (255, 242, 180, 255)),
    }

    # Bases atlas
    b_img, bd = make_canvas(size * len(structure_ids), size)
    base_frames = {}
    for i, sid in enumerate(structure_ids):
        ox = i * size
        body, rim, core = palette.get(sid, ((40, 48, 58, 255), (120, 210, 240, 255), (210, 245, 255, 255)))
        draw_octagonal_pedestal(bd, ox, 0, size, body, rim, core)
        base_frames[sid] = {
            "x": ox,
            "y": 0,
            "w": size,
            "h": size,
            "pivot": [0.5, 0.5, 0.78, 0.78]
        }
    base_path = OUT / "structures_bases.webp"
    b_img.save(base_path, "WEBP", quality=92)

    # Barrels atlas (rotatable top weapons pointing +X east)
    barrel_ids = [
        "pulse_turret",
        "vulcan_shredder",
        "seismic_mortar",
        "tectonic_howitzer",
        "prism_rail_spire",
        "flak_salvo_battery",
    ]
    br_img, brd = make_canvas(size * len(barrel_ids), size)
    barrel_frames = {}
    for i, sid in enumerate(barrel_ids):
        ox = i * size
        cy = size // 2
        cx = ox + 32
        _, rim, core = palette[sid]
        if sid == "pulse_turret":
            brd.rounded_rectangle((cx - 14, cy - 12, cx + 14, cy + 12), radius=5, fill=(66, 82, 98, 255), outline=rim, width=2)
            brd.rectangle((cx + 10, cy - 5, cx + 46, cy + 5), fill=(190, 216, 232, 255), outline=(36, 48, 60, 255), width=2)
        elif sid == "vulcan_shredder":
            brd.rounded_rectangle((cx - 18, cy - 16, cx + 16, cy + 16), radius=6, fill=(52, 66, 86, 255), outline=rim, width=2)
            brd.rectangle((cx + 10, cy - 11, cx + 52, cy - 3), fill=(210, 226, 240, 255), outline=(30, 42, 56, 255), width=2)
            brd.rectangle((cx + 10, cy + 3, cx + 52, cy + 11), fill=(210, 226, 240, 255), outline=(30, 42, 56, 255), width=2)
        elif sid == "seismic_mortar":
            brd.ellipse((cx - 18, cy - 18, cx + 18, cy + 18), fill=(82, 60, 46, 255), outline=rim, width=3)
            brd.rectangle((cx + 4, cy - 11, cx + 42, cy + 11), fill=(138, 108, 86, 255), outline=rim, width=2)
            brd.ellipse((cx + 36, cy - 10, cx + 46, cy + 10), fill=(36, 24, 18, 255))
        elif sid == "tectonic_howitzer":
            brd.rounded_rectangle((cx - 20, cy - 20, cx + 18, cy + 20), radius=7, fill=(92, 56, 38, 255), outline=rim, width=3)
            brd.rectangle((cx + 8, cy - 14, cx + 54, cy + 14), fill=(176, 118, 76, 255), outline=(42, 26, 18, 255), width=2)
            brd.rectangle((cx + 44, cy - 16, cx + 58, cy + 16), fill=core, outline=rim, width=2)
        elif sid == "prism_rail_spire":
            brd.polygon([(cx - 16, cy - 14), (cx + 16, cy - 10), (cx + 16, cy + 10), (cx - 16, cy + 14)], fill=(68, 52, 98, 255), outline=rim, width=2)
            brd.rectangle((cx + 10, cy - 9, cx + 56, cy - 3), fill=(210, 178, 255, 255))
            brd.rectangle((cx + 10, cy + 3, cx + 56, cy + 9), fill=(210, 178, 255, 255))
            brd.line((cx + 10, cy, cx + 54, cy), fill=(246, 232, 255, 255), width=2)
        elif sid == "flak_salvo_battery":
            brd.rounded_rectangle((cx - 16, cy - 17, cx + 18, cy + 17), radius=5, fill=(96, 62, 52, 255), outline=rim, width=2)
            for ry in (-11, 0, 11):
                brd.rectangle((cx + 8, cy + ry - 4, cx + 44, cy + ry + 4), fill=(224, 154, 120, 255), outline=(48, 28, 20, 255), width=2)
        barrel_frames[sid] = {
            "x": ox,
            "y": 0,
            "w": size,
            "h": size,
            "pivot": [0.33, 0.5, 0.88, 0.88]
        }

    br_path = OUT / "structures_barrels.webp"
    br_img.save(br_path, "WEBP", quality=92)
    return base_frames, sha256_file(base_path), barrel_frames, sha256_file(br_path)


def build_units_atlas(enemy_ids: list[str]) -> tuple[dict, str]:
    size = 64
    frame_count = 4
    unit_ids = list(enemy_ids) + ["trooper", "warden", "goliath"]
    colors = {
        "skitterling": ((230, 88, 78, 255), (255, 190, 170, 255)),
        "carapace_crusher": ((156, 84, 62, 255), (235, 190, 150, 255)),
        "grid_leaper": ((255, 159, 28, 255), (255, 236, 170, 255)),
        "sand_stalker": ((172, 126, 206, 255), (232, 206, 255, 255)),
        "shrike_manta": ((255, 102, 178, 255), (255, 210, 232, 255)),
        "hive_matriarch": ((210, 48, 104, 255), (255, 190, 210, 255)),
        "trooper": ((112, 224, 140, 255), (220, 255, 230, 255)),
        "warden": ((94, 226, 255, 255), (220, 250, 255, 255)),
        "goliath": ((242, 201, 76, 255), (255, 240, 190, 255)),
    }
    img, d = make_canvas(size * frame_count, size * len(unit_ids))
    unit_frames = {}

    for row, uid in enumerate(unit_ids):
        main_c, hi_c = colors.get(uid, ((200, 90, 90, 255), (255, 210, 210, 255)))
        frames = []
        for f in range(frame_count):
            ox = f * size
            oy = row * size
            bob = int(math.sin(f * math.pi / 2) * 3)
            cx, cy = ox + size // 2, oy + size // 2 + bob

            if uid == "shrike_manta":
                wing = 10 + (6 if f % 2 == 0 else -4)
                d.polygon([(cx - 22, cy), (cx + 18, cy), (cx - 4, cy - wing - 8)], fill=main_c, outline=hi_c, width=2)
                d.polygon([(cx - 22, cy), (cx + 18, cy), (cx - 4, cy + wing + 8)], fill=main_c, outline=hi_c, width=2)
                d.ellipse((cx + 8, cy - 5, cx + 22, cy + 5), fill=hi_c)
            elif uid == "hive_matriarch":
                d.ellipse((cx - 26, cy - 22, cx + 24, cy + 22), fill=main_c, outline=hi_c, width=3)
                d.ellipse((cx - 10, cy - 10, cx + 12, cy + 10), fill=(90, 18, 42, 255), outline=hi_c, width=2)
                for leg in (-14, -4, 6, 16):
                    swing = 3 if (f + leg) % 2 == 0 else -3
                    d.line((cx + leg, cy + 18, cx + leg + swing, cy + 28), fill=hi_c, width=3)
            elif uid in ("trooper", "warden", "goliath"):
                r = 20 if uid == "goliath" else 13
                d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=main_c, outline=hi_c, width=2)
                d.rectangle((cx + 2, cy - 4, cx + r + 8, cy + 4), fill=hi_c)
            else:
                r = 19 if uid == "carapace_crusher" else 14
                d.ellipse((cx - r, cy - r + 2, cx + r - 2, cy + r - 2), fill=main_c, outline=hi_c, width=2)
                # Right-facing eye/mandible
                d.ellipse((cx + r - 10, cy - 5, cx + r - 2, cy + 3), fill=(255, 250, 220, 255))
                leg_off = 3 if f % 2 == 0 else -3
                d.line((cx - 8, cy + r - 4, cx - 12 + leg_off, cy + r + 4), fill=hi_c, width=2)
                d.line((cx + 2, cy + r - 4, cx + 4 - leg_off, cy + r + 4), fill=hi_c, width=2)

            frames.append({
                "x": ox,
                "y": oy,
                "w": size,
                "h": size,
                "pivot": [0.5, 0.5, 1.0, 1.0]
            })
        unit_frames[uid] = {"frameCount": frame_count, "frames": frames}

    path = OUT / "units_enemies.webp"
    img.save(path, "WEBP", quality=92)
    return unit_frames, sha256_file(path)


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    content = json.loads(CONTENT_PATH.read_text(encoding="utf-8"))
    structure_ids = [s["id"] for s in content["structures"]]
    enemy_ids = [e["id"] for e in content["enemies"]]

    terrain_frames, terrain_hash = build_terrain_atlas()
    base_frames, base_hash, barrel_frames, barrel_hash = build_structures_atlases(structure_ids)
    unit_frames, unit_hash = build_units_atlas(enemy_ids)

    asset_pack = {
        "schemaVersion": "1.0.0",
        "atlases": {
            "terrain": "terrain_props.webp",
            "bases": "structures_bases.webp",
            "barrels": "structures_barrels.webp",
            "units": "units_enemies.webp",
        },
        "terrainFrames": terrain_frames,
        "baseFrames": base_frames,
        "barrelFrames": barrel_frames,
        "unitFrames": unit_frames,
    }
    (OUT / "asset-pack.json").write_text(json.dumps(asset_pack, indent=2) + "\n", encoding="utf-8")

    manifest = {
        "version": "1.0.0",
        "assetPack": "asset-pack.json",
        "atlas_hashes": {
            "terrain_props.webp": terrain_hash,
            "structures_bases.webp": base_hash,
            "structures_barrels.webp": barrel_hash,
            "units_enemies.webp": unit_hash,
        },
    }
    (OUT / "game_manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"Packed 4 WebP atlases + asset-pack.json + game_manifest.json into {OUT}")


if __name__ == "__main__":
    main()
