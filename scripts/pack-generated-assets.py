#!/usr/bin/env python3
"""
Extract, de-fringe, auto-crop, and pack Nano Banana 3 generated art sheets
from assets_raw/ into production WebP atlases under public/assets/:
  - sector1_basin.webp       (painted 32x20 canyon basin, 1536x960)
  - terrain_props.webp       (core, rift, geyser, tech_pod @ 128x128)
  - structures_bases.webp    (all 13 T1+T2 bases @ 128x128)
  - structures_barrels.webp  (6 East-facing rotatable gun heads @ 128x128)
  - units_enemies.webp       (9 units x 4-frame animated strips @ 96x96)
  - asset-pack.json          (exact frame rects + 4-tuple [cx, cy, rx, ry] pivots)
  - game_manifest.json       (SHA-256 atlas_hashes for cache-busted loading)

Pure Python + Pillow (zero numpy). Also writes /tmp/fc_contact_sheet.png.
"""
from __future__ import annotations

import collections
import hashlib
import json
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "assets_raw"
OUT = ROOT / "public" / "assets"
CONTENT_PATH = ROOT / "data" / "content.json"
CONTACT_PATH = Path("/tmp/fc_contact_sheet.png")


def sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def is_bg_pixel(r: int, g: int, b: int, thresh: int = 224, sat_max: int = 26) -> bool:
    return r >= thresh and g >= thresh and b >= thresh and (max(r, g, b) - min(r, g, b)) <= sat_max


def extract_sprite_rgba(
    sheet: Image.Image,
    cols: int,
    rows: int,
    col: int,
    row: int,
    inset: int = 6,
    thresh: int = 224,
    clear_enclosed_white: bool = False,
) -> Image.Image:
    sw, sh = sheet.size
    x0 = int(round(col * sw / cols)) + inset
    y0 = int(round(row * sh / rows)) + inset
    x1 = int(round((col + 1) * sw / cols)) - inset
    y1 = int(round((row + 1) * sh / rows)) - inset
    cell = sheet.crop((x0, y0, x1, y1)).convert("RGBA")
    cw, ch = cell.size
    px = cell.load()

    # Edge-seeded BFS flood-fill removing background pixels cleanly without touching interior whites
    visited = [[False] * cw for _ in range(ch)]
    q: collections.deque[tuple[int, int]] = collections.deque()

    def try_seed(x: int, y: int) -> None:
        if not visited[y][x]:
            r, g, b, _ = px[x, y]
            if is_bg_pixel(r, g, b, thresh=thresh, sat_max=30):
                visited[y][x] = True
                q.append((x, y))

    for x in range(cw):
        try_seed(x, 0)
        try_seed(x, ch - 1)
    for y in range(ch):
        try_seed(0, y)
        try_seed(cw - 1, y)

    while q:
        x, y = q.popleft()
        px[x, y] = (0, 0, 0, 0)
        for nx, ny in ((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)):
            if 0 <= nx < cw and 0 <= ny < ch and not visited[ny][nx]:
                r, g, b, _ = px[nx, ny]
                if is_bg_pixel(r, g, b, thresh=thresh, sat_max=28):
                    visited[ny][nx] = True
                    q.append((nx, ny))

    # Optional cleanup for pure-white background trapped inside leg/strut loops
    if clear_enclosed_white:
        for y in range(ch):
            for x in range(cw):
                r, g, b, a = px[x, y]
                if a > 0 and r >= 242 and g >= 242 and b >= 242 and (max(r, g, b) - min(r, g, b)) <= 12:
                    px[x, y] = (0, 0, 0, 0)

    # 1px de-fringe halo cleanup pass on boundary pixels adjacent to transparency
    fringe_updates: list[tuple[int, int, tuple[int, int, int, int]]] = []
    for y in range(1, ch - 1):
        for x in range(1, cw - 1):
            r, g, b, a = px[x, y]
            if a == 0:
                continue
            has_trans = (
                px[x - 1, y][3] == 0
                or px[x + 1, y][3] == 0
                or px[x, y - 1][3] == 0
                or px[x, y + 1][3] == 0
            )
            if not has_trans:
                continue
            lum = (r + g + b) // 3
            sat = max(r, g, b) - min(r, g, b)
            if lum >= 200 and sat <= 28:
                if lum >= 232:
                    fringe_updates.append((x, y, (0, 0, 0, 0)))
                else:
                    scale = max(0.0, min(1.0, (232 - lum) / 36.0))
                    new_a = int(a * scale)
                    fringe_updates.append((x, y, (int(r * 0.72), int(g * 0.72), int(b * 0.72), new_a)))

    for x, y, val in fringe_updates:
        px[x, y] = val

    # Remove tiny isolated dust specks along edges via bounding box crop
    bbox = cell.getbbox()
    if bbox is None:
        return Image.new("RGBA", (1, 1), (0, 0, 0, 0))
    return cell.crop(bbox)


def fit_into_slot(sprite: Image.Image, slot_size: int, fill_ratio: float = 0.90) -> Image.Image:
    out = Image.new("RGBA", (slot_size, slot_size), (0, 0, 0, 0))
    sw, sh = sprite.size
    if sw <= 1 and sh <= 1:
        return out
    max_dim = max(1, int(round(slot_size * fill_ratio)))
    scale = min(max_dim / sw, max_dim / sh)
    nw = max(1, int(round(sw * scale)))
    nh = max(1, int(round(sh * scale)))
    resized = sprite.resize((nw, nh), Image.Resampling.LANCZOS)
    ox = (slot_size - nw) // 2
    oy = (slot_size - nh) // 2
    out.alpha_composite(resized, (ox, oy))
    return out


def fit_strip_row_consistent(sprites: list[Image.Image], slot_size: int, fill_ratio: float = 0.88) -> list[Image.Image]:
    """Scale all 4 animation frames by a shared factor so unit size never pops across frames."""
    max_w = max(s.size[0] for s in sprites)
    max_h = max(s.size[1] for s in sprites)
    max_dim = max(1, int(round(slot_size * fill_ratio)))
    scale = min(max_dim / max(1, max_w), max_dim / max(1, max_h))
    outs: list[Image.Image] = []
    for sp in sprites:
        out = Image.new("RGBA", (slot_size, slot_size), (0, 0, 0, 0))
        nw = max(1, int(round(sp.size[0] * scale)))
        nh = max(1, int(round(sp.size[1] * scale)))
        resized = sp.resize((nw, nh), Image.Resampling.LANCZOS)
        # Bottom-align slightly for grounded walk cycles
        ox = (slot_size - nw) // 2
        oy = (slot_size - nh) // 2 + int(round((max_h - sp.size[1]) * scale * 0.35))
        oy = max(0, min(slot_size - nh, oy))
        out.alpha_composite(resized, (ox, oy))
        outs.append(out)
    return outs


def pack_basin(raw_name: str, out_name: str) -> str:
    src = Image.open(RAW / raw_name).convert("RGB")
    sw, sh = src.size
    # Guide was 1778x1000 with centered 1600x1000 (32:20) basin
    crop_w = int(round(sh * 32 / 20))
    x0 = (sw - crop_w) // 2
    cropped = src.crop((x0, 0, x0 + crop_w, sh))
    final = cropped.resize((1536, 960), Image.Resampling.LANCZOS)
    out_path = OUT / out_name
    final.save(out_path, "WEBP", quality=90, method=6)
    print(f"Packed {out_path.name} ({final.size[0]}x{final.size[1]}, {out_path.stat().st_size // 1024} KB)")
    return sha256_file(out_path)


def pack_terrain_props() -> tuple[dict, str]:
    sheet = Image.open(RAW / "terrain_features.jpg")
    mapping = [
        ("core", 0, 0, 0.94),
        ("rift", 1, 0, 0.94),
        ("geyser", 0, 1, 0.92),
        ("tech_pod", 1, 1, 0.88),
    ]
    slot = 160
    atlas = Image.new("RGBA", (slot * len(mapping), slot), (0, 0, 0, 0))
    frames = {}
    for idx, (name, col, row, fill) in enumerate(mapping):
        sp = extract_sprite_rgba(sheet, 2, 2, col, row, inset=8, thresh=226)
        fitted = fit_into_slot(sp, slot, fill)
        atlas.alpha_composite(fitted, (idx * slot, 0))
        frames[name] = {
            "x": idx * slot,
            "y": 0,
            "w": slot,
            "h": slot,
            "pivot": [0.5, 0.5, 1.0, 1.0],
        }
    out_path = OUT / "terrain_props.webp"
    atlas.save(out_path, "WEBP", quality=92, method=6)
    print(f"Packed {out_path.name} ({atlas.size[0]}x{atlas.size[1]}, {out_path.stat().st_size // 1024} KB)")
    return frames, sha256_file(out_path)


def pack_structures_bases() -> tuple[dict, str]:
    t1 = Image.open(RAW / "t1_structures.jpg")
    t2 = Image.open(RAW / "t2_fusions.jpg")
    sources = [
        ("relay_pylon", t1, 3, 2, 0, 0, 0.92),
        ("pulse_turret", t1, 3, 2, 1, 0, 0.90),
        ("seismic_mortar", t1, 3, 2, 2, 0, 0.90),
        ("cryo_grav_emitter", t1, 3, 2, 0, 1, 0.92),
        ("vanguard_drop_pod", t1, 3, 2, 1, 1, 0.90),
        ("extractor_rig", t1, 3, 2, 2, 1, 0.92),
        ("tesla_substation", t2, 4, 2, 0, 0, 0.94),
        ("vulcan_shredder", t2, 4, 2, 1, 0, 0.92),
        ("tectonic_howitzer", t2, 4, 2, 2, 0, 0.92),
        ("prism_rail_spire", t2, 4, 2, 3, 0, 0.92),
        ("flak_salvo_battery", t2, 4, 2, 0, 1, 0.92),
        ("goliath_siege_mech", t2, 4, 2, 1, 1, 0.92),
        ("aegis_shield_bunker", t2, 4, 2, 2, 1, 0.92),
    ]
    slot = 128
    atlas = Image.new("RGBA", (slot * len(sources), slot), (0, 0, 0, 0))
    frames = {}
    for idx, (sid, sheet, cols, rows, c, r, fill) in enumerate(sources):
        sp = extract_sprite_rgba(
            sheet, cols, rows, c, r, inset=8, thresh=226,
            clear_enclosed_white=sid in ("relay_pylon", "extractor_rig", "flak_salvo_battery")
        )
        fitted = fit_into_slot(sp, slot, fill)
        atlas.alpha_composite(fitted, (idx * slot, 0))
        frames[sid] = {
            "x": idx * slot,
            "y": 0,
            "w": slot,
            "h": slot,
            "pivot": [0.5, 0.5, 0.96, 0.96],
        }
    out_path = OUT / "structures_bases.webp"
    atlas.save(out_path, "WEBP", quality=92, method=6)
    print(f"Packed {out_path.name} ({atlas.size[0]}x{atlas.size[1]}, {out_path.stat().st_size // 1024} KB)")
    return frames, sha256_file(out_path)


def pack_turret_barrels() -> tuple[dict, str]:
    sheet = Image.open(RAW / "turret_barrels.jpg")
    # Pivot [pivX, pivY, wFrac, hFrac] tuned to each gun head's breech ring center
    specs = [
        ("pulse_turret", 0, 0, [0.34, 0.50, 0.88, 0.88]),
        ("vulcan_shredder", 1, 0, [0.36, 0.50, 0.98, 0.98]),
        ("seismic_mortar", 2, 0, [0.36, 0.50, 0.92, 0.92]),
        ("tectonic_howitzer", 0, 1, [0.34, 0.50, 1.06, 1.06]),
        ("prism_rail_spire", 1, 1, [0.36, 0.50, 1.00, 1.00]),
        ("flak_salvo_battery", 2, 1, [0.36, 0.50, 0.96, 0.96]),
    ]
    slot = 128
    atlas = Image.new("RGBA", (slot * len(specs), slot), (0, 0, 0, 0))
    frames = {}
    for idx, (sid, c, r, pivot) in enumerate(specs):
        sp = extract_sprite_rgba(sheet, 3, 2, c, r, inset=8, thresh=226)
        fitted = fit_into_slot(sp, slot, 0.92)
        atlas.alpha_composite(fitted, (idx * slot, 0))
        frames[sid] = {
            "x": idx * slot,
            "y": 0,
            "w": slot,
            "h": slot,
            "pivot": pivot,
        }
    out_path = OUT / "structures_barrels.webp"
    atlas.save(out_path, "WEBP", quality=92, method=6)
    print(f"Packed {out_path.name} ({atlas.size[0]}x{atlas.size[1]}, {out_path.stat().st_size // 1024} KB)")
    return frames, sha256_file(out_path)


def pack_units_atlas() -> tuple[dict, str]:
    colony = Image.open(RAW / "colony_units.jpg")
    en_a = Image.open(RAW / "enemies_a.jpg")
    en_b = Image.open(RAW / "enemies_b.jpg")
    rows_spec = [
        ("skitterling", en_a, 0),
        ("carapace_crusher", en_a, 1),
        ("grid_leaper", en_a, 2),
        ("sand_stalker", en_b, 0),
        ("shrike_manta", en_b, 1),
        ("hive_matriarch", en_b, 2),
        ("trooper", colony, 0),
        ("warden", colony, 1),
        ("goliath", colony, 2),
    ]
    slot = 96
    frame_count = 4
    atlas = Image.new("RGBA", (slot * frame_count, slot * len(rows_spec)), (0, 0, 0, 0))
    unit_frames = {}

    for r_idx, (uid, sheet, src_row) in enumerate(rows_spec):
        raw_frames = [
            extract_sprite_rgba(sheet, 4, 3, c, src_row, inset=4, thresh=226, clear_enclosed_white=True)
            for c in range(frame_count)
        ]
        fitted_frames = fit_strip_row_consistent(raw_frames, slot, 0.90)
        entry_frames = []
        for f_idx, img_f in enumerate(fitted_frames):
            atlas.alpha_composite(img_f, (f_idx * slot, r_idx * slot))
            entry_frames.append({
                "x": f_idx * slot,
                "y": r_idx * slot,
                "w": slot,
                "h": slot,
                "pivot": [0.5, 0.5, 1.0, 1.0],
            })
        unit_frames[uid] = {"frameCount": frame_count, "frames": entry_frames}

    out_path = OUT / "units_enemies.webp"
    atlas.save(out_path, "WEBP", quality=92, method=6)
    print(f"Packed {out_path.name} ({atlas.size[0]}x{atlas.size[1]}, {out_path.stat().st_size // 1024} KB)")
    return unit_frames, sha256_file(out_path)


def build_contact_sheet(pack: dict) -> None:
    """Render every packed sprite onto a dark rust-basalt backdrop for visual halo audit."""
    bg = Image.new("RGBA", (1280, 900), (88, 56, 40, 255))
    d = ImageDraw.Draw(bg)

    terrain_img = Image.open(OUT / "terrain_props.webp").convert("RGBA")
    bases_img = Image.open(OUT / "structures_bases.webp").convert("RGBA")
    barrels_img = Image.open(OUT / "structures_barrels.webp").convert("RGBA")
    units_img = Image.open(OUT / "units_enemies.webp").convert("RGBA")

    y = 16
    x = 16
    for name, f in pack["terrainFrames"].items():
        crop = terrain_img.crop((f["x"], f["y"], f["x"] + f["w"], f["y"] + f["h"])).resize((96, 96))
        bg.alpha_composite(crop, (x, y))
        d.text((x + 4, y + 98), name, fill=(255, 240, 220, 255))
        x += 120

    y += 128
    x = 16
    for idx, (name, f) in enumerate(pack["baseFrames"].items()):
        crop = bases_img.crop((f["x"], f["y"], f["x"] + f["w"], f["y"] + f["h"])).resize((88, 88))
        bg.alpha_composite(crop, (x, y))
        if name in pack["barrelFrames"]:
            bf = pack["barrelFrames"][name]
            bcrop = barrels_img.crop((bf["x"], bf["y"], bf["x"] + bf["w"], bf["y"] + bf["h"])).resize((76, 76))
            bg.alpha_composite(bcrop, (x + 6, y - 6))
        d.text((x, y + 90), name[:13], fill=(255, 240, 220, 255))
        x += 96
        if x > 1160:
            x = 16
            y += 116

    y += 124
    x = 16
    for uid, entry in pack["unitFrames"].items():
        for fi, f in enumerate(entry["frames"][:2]):
            crop = units_img.crop((f["x"], f["y"], f["x"] + f["w"], f["y"] + f["h"])).resize((76, 76))
            bg.alpha_composite(crop, (x + fi * 74, y))
        d.text((x + 4, y + 78), uid, fill=(255, 240, 220, 255))
        x += 168
        if x > 1080:
            x = 16
            y += 104

    bg.convert("RGB").save(CONTACT_PATH)
    print(f"Wrote visual audit contact sheet: {CONTACT_PATH}")


def pack_ground(raw_name: str, out_name: str) -> str:
    src = Image.open(RAW / raw_name).convert("RGB")
    sw, sh = src.size
    # Crop 16:9 ground cleanly to exact 32:20 (1.6:1) aspect ratio
    crop_w = min(sw, int(round(sh * 32 / 20)))
    x0 = (sw - crop_w) // 2
    cropped = src.crop((x0, 0, x0 + crop_w, sh))
    final = cropped.resize((1536, 960), Image.Resampling.LANCZOS)
    out_path = OUT / out_name
    final.save(out_path, "WEBP", quality=88, method=6)
    print(f"Packed {out_path.name} ({final.size[0]}x{final.size[1]}, {out_path.stat().st_size // 1024} KB)")
    return sha256_file(out_path)


def fit_rect_slot(sprite: Image.Image, w: int, h: int, fill_ratio: float = 0.94) -> Image.Image:
    out = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    sw, sh = sprite.size
    if sw <= 1 and sh <= 1:
        return out
    max_w = max(1, int(round(w * fill_ratio)))
    max_h = max(1, int(round(h * fill_ratio)))
    scale = min(max_w / sw, max_h / sh)
    nw = max(1, int(round(sw * scale)))
    nh = max(1, int(round(sh * scale)))
    resized = sprite.resize((nw, nh), Image.Resampling.LANCZOS)
    ox = (w - nw) // 2
    oy = (h - nh) // 2
    out.alpha_composite(resized, (ox, oy))
    return out


def pack_biome_layers(raw_name: str, out_name: str, thresh: int = 230) -> tuple[dict, str]:
    sheet = Image.open(RAW / raw_name)
    # (name, col, row, slot_w, slot_h, fill_ratio)
    specs = [
        ("mesa_2x2", 0, 0, 256, 256, 0.96),
        ("ridge_h", 1, 0, 256, 144, 0.96),
        ("ridge_v", 2, 0, 144, 256, 0.96),
        ("pillar_1x1", 0, 1, 144, 144, 0.94),
        ("rim_pad", 1, 1, 144, 144, 0.94),
        ("floor_decal", 2, 1, 144, 144, 0.94),
    ]
    total_w = sum(s[3] for s in specs)
    max_h = max(s[4] for s in specs)
    atlas = Image.new("RGBA", (total_w, max_h), (0, 0, 0, 0))
    frames = {}
    cur_x = 0
    for name, col, row, sw, sh, fill in specs:
        sp = extract_sprite_rgba(sheet, 3, 2, col, row, inset=8, thresh=thresh)
        fitted = fit_rect_slot(sp, sw, sh, fill)
        atlas.alpha_composite(fitted, (cur_x, 0))
        frames[name] = {
            "x": cur_x,
            "y": 0,
            "w": sw,
            "h": sh,
            "pivot": [0.5, 0.5, 1.0, 1.0],
        }
        cur_x += sw
    out_path = OUT / out_name
    atlas.save(out_path, "WEBP", quality=92, method=6)
    print(f"Packed {out_path.name} ({atlas.size[0]}x{atlas.size[1]}, {out_path.stat().st_size // 1024} KB)")
    return frames, sha256_file(out_path)


def build_layers_contact_sheet(pack: dict) -> None:
    """Render all 3 biome modular layer packs onto contrasting grounds to verify zero white halos."""
    bg = Image.new("RGBA", (1180, 660), (42, 34, 38, 255))
    d = ImageDraw.Draw(bg)
    y = 14
    for biome, atlas_name in pack["atlases"]["biomeLayers"].items():
        img = Image.open(OUT / atlas_name).convert("RGBA")
        # Contrasting backdrop per biome
        row_col = (98, 62, 44, 255) if biome == "rust_basalt" else (64, 98, 128, 255) if biome == "cryo_moon" else (34, 28, 52, 255)
        d.rectangle([10, y, 1170, y + 196], fill=row_col)
        d.text((16, y + 4), biome, fill=(255, 240, 220, 255))
        x = 16
        for name, f in pack["biomeLayerFrames"][biome].items():
            crop = img.crop((f["x"], f["y"], f["x"] + f["w"], f["y"] + f["h"]))
            scale = min(150 / f["w"], 150 / f["h"])
            tw = max(1, int(round(f["w"] * scale)))
            th = max(1, int(round(f["h"] * scale)))
            crop = crop.resize((tw, th), Image.Resampling.LANCZOS)
            bg.alpha_composite(crop, (x, y + 24 + (150 - th) // 2))
            d.text((x + 4, y + 178), name, fill=(255, 240, 220, 255))
            x += max(168, tw + 24)
        y += 212
    path = Path("/tmp/fc_layers_contact_sheet.png")
    bg.convert("RGB").save(path)
    print(f"Wrote layers audit contact sheet: {path}")


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    ground_rust_hash = pack_ground("ground_rust.jpg", "ground_rust.webp")
    ground_cryo_hash = pack_ground("ground_cryo.jpg", "ground_cryo.webp")
    ground_spore_hash = pack_ground("ground_spore.jpg", "ground_spore.webp")

    rust_layer_frames, layers_rust_hash = pack_biome_layers("layers_rust.jpg", "layers_rust.webp", thresh=228)
    cryo_layer_frames, layers_cryo_hash = pack_biome_layers("layers_cryo.jpg", "layers_cryo.webp", thresh=236)
    spore_layer_frames, layers_spore_hash = pack_biome_layers("layers_spore.jpg", "layers_spore.webp", thresh=230)

    terrain_frames, terrain_hash = pack_terrain_props()
    base_frames, base_hash = pack_structures_bases()
    barrel_frames, barrel_hash = pack_turret_barrels()
    unit_frames, unit_hash = pack_units_atlas()

    asset_pack = {
        "schemaVersion": "1.3.0",
        "atlases": {
            "grounds": {
                "rust_basalt": "ground_rust.webp",
                "cryo_moon": "ground_cryo.webp",
                "spore_abyss": "ground_spore.webp",
            },
            "biomeLayers": {
                "rust_basalt": "layers_rust.webp",
                "cryo_moon": "layers_cryo.webp",
                "spore_abyss": "layers_spore.webp",
            },
            "terrain": "terrain_props.webp",
            "bases": "structures_bases.webp",
            "barrels": "structures_barrels.webp",
            "units": "units_enemies.webp",
        },
        "biomeLayerFrames": {
            "rust_basalt": rust_layer_frames,
            "cryo_moon": cryo_layer_frames,
            "spore_abyss": spore_layer_frames,
        },
        "terrainFrames": terrain_frames,
        "baseFrames": base_frames,
        "barrelFrames": barrel_frames,
        "unitFrames": unit_frames,
    }
    (OUT / "asset-pack.json").write_text(json.dumps(asset_pack, indent=2) + "\n", encoding="utf-8")

    manifest = {
        "version": "1.3.0",
        "assetPack": "asset-pack.json",
        "atlas_hashes": {
            "ground_rust.webp": ground_rust_hash,
            "ground_cryo.webp": ground_cryo_hash,
            "ground_spore.webp": ground_spore_hash,
            "layers_rust.webp": layers_rust_hash,
            "layers_cryo.webp": layers_cryo_hash,
            "layers_spore.webp": layers_spore_hash,
            "terrain_props.webp": terrain_hash,
            "structures_bases.webp": base_hash,
            "structures_barrels.webp": barrel_hash,
            "units_enemies.webp": unit_hash,
        },
    }
    (OUT / "game_manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    build_contact_sheet(asset_pack)
    build_layers_contact_sheet(asset_pack)
    print("DONE packing all 10 Nano Banana 3 WebP atlases (3 grounds + 3 layer packs + 4 sprite sheets).")


if __name__ == "__main__":
    main()
