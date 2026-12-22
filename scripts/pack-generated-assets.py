#!/usr/bin/env python3
"""
Extract, de-fringe, auto-crop, and pack Nano Banana 3 generated art sheets
from assets_raw/ into production WebP atlases under public/assets/:
  - world_rust.webp          (bespoke painted 32x20 rust badlands, 1536x960)
  - world_cryo.webp          (bespoke painted 32x20 cryo moon, 1536x960)
  - world_spore.webp         (bespoke painted 32x20 spore abyss, 1536x960)
  - hero_landmarks.webp      (6 unique storytelling props @ 160x160)
  - terrain_props.webp       (core, rift, geyser, tech_pod @ 160x160)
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
    """Render every packed sprite (including hero landmarks) onto a dark rust-basalt backdrop for visual halo audit."""
    bg = Image.new("RGBA", (1280, 980), (62, 42, 34, 255))
    d = ImageDraw.Draw(bg)

    terrain_img = Image.open(OUT / "terrain_props.webp").convert("RGBA")
    landmarks_img = Image.open(OUT / "hero_landmarks.webp").convert("RGBA")
    bases_img = Image.open(OUT / "structures_bases.webp").convert("RGBA")
    barrels_img = Image.open(OUT / "structures_barrels.webp").convert("RGBA")
    units_img = Image.open(OUT / "units_enemies.webp").convert("RGBA")

    y = 16
    x = 16
    for name, f in pack["terrainFrames"].items():
        crop = terrain_img.crop((f["x"], f["y"], f["x"] + f["w"], f["y"] + f["h"])).resize((92, 92))
        bg.alpha_composite(crop, (x, y))
        d.text((x + 4, y + 94), name, fill=(255, 240, 220, 255))
        x += 110

    x += 18
    for name, f in pack["landmarkFrames"].items():
        crop = landmarks_img.crop((f["x"], f["y"], f["x"] + f["w"], f["y"] + f["h"])).resize((104, 104))
        bg.alpha_composite(crop, (x, y - 6))
        d.text((x + 4, y + 98), name, fill=(195, 240, 255, 255))
        x += 126

    y += 136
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

    y += 128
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


def pack_hero_landmarks() -> tuple[dict, str]:
    sheet = Image.open(RAW / "hero_landmarks_v4.jpg")
    specs = [
        ("cargo_wreck", 0, 0, 0.94),
        ("antenna_mast", 1, 0, 0.94),
        ("frozen_rover", 2, 0, 0.94),
        ("crystal_cluster", 0, 1, 0.94),
        ("fungal_tree", 1, 1, 0.94),
        ("xeno_ribs", 2, 1, 0.94),
    ]
    slot = 160
    atlas = Image.new("RGBA", (slot * len(specs), slot), (0, 0, 0, 0))
    frames = {}
    for idx, (name, col, row, fill) in enumerate(specs):
        # Edge-seeded flood fill preserves bright snow/crystal highlights inside each landmark
        sp = extract_sprite_rgba(sheet, 3, 2, col, row, inset=8, thresh=230, clear_enclosed_white=False)
        fitted = fit_into_slot(sp, slot, fill)
        atlas.alpha_composite(fitted, (idx * slot, 0))
        frames[name] = {
            "x": idx * slot,
            "y": 0,
            "w": slot,
            "h": slot,
            "pivot": [0.5, 0.5, 1.0, 1.0],
        }
    out_path = OUT / "hero_landmarks.webp"
    atlas.save(out_path, "WEBP", quality=92, method=6)
    print(f"Packed {out_path.name} ({atlas.size[0]}x{atlas.size[1]}, {out_path.stat().st_size // 1024} KB)")
    return frames, sha256_file(out_path)


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    # Remove obsolete v1.3.0 tiled ground/layer atlases
    for obsolete in (
        "ground_rust.webp",
        "ground_cryo.webp",
        "ground_spore.webp",
        "layers_rust.webp",
        "layers_cryo.webp",
        "layers_spore.webp",
    ):
        p = OUT / obsolete
        if p.exists():
            p.unlink()
            print(f"Removed obsolete atlas {obsolete}")

    world_rust_hash = pack_basin("world_rust_v4.jpg", "world_rust.webp")
    world_cryo_hash = pack_basin("world_cryo_v4.jpg", "world_cryo.webp")
    world_spore_hash = pack_basin("world_spore_v4.jpg", "world_spore.webp")
    landmark_frames, landmark_hash = pack_hero_landmarks()

    terrain_frames, terrain_hash = pack_terrain_props()
    base_frames, base_hash = pack_structures_bases()
    barrel_frames, barrel_hash = pack_turret_barrels()
    unit_frames, unit_hash = pack_units_atlas()

    asset_pack = {
        "schemaVersion": "1.4.0",
        "atlases": {
            "worlds": {
                "rust_basalt": "world_rust.webp",
                "cryo_moon": "world_cryo.webp",
                "spore_abyss": "world_spore.webp",
            },
            "landmarks": "hero_landmarks.webp",
            "terrain": "terrain_props.webp",
            "bases": "structures_bases.webp",
            "barrels": "structures_barrels.webp",
            "units": "units_enemies.webp",
        },
        "landmarkFrames": landmark_frames,
        "terrainFrames": terrain_frames,
        "baseFrames": base_frames,
        "barrelFrames": barrel_frames,
        "unitFrames": unit_frames,
    }
    (OUT / "asset-pack.json").write_text(json.dumps(asset_pack, indent=2) + "\n", encoding="utf-8")

    manifest = {
        "version": "1.4.0",
        "assetPack": "asset-pack.json",
        "atlas_hashes": {
            "world_rust.webp": world_rust_hash,
            "world_cryo.webp": world_cryo_hash,
            "world_spore.webp": world_spore_hash,
            "hero_landmarks.webp": landmark_hash,
            "terrain_props.webp": terrain_hash,
            "structures_bases.webp": base_hash,
            "structures_barrels.webp": barrel_hash,
            "units_enemies.webp": unit_hash,
        },
    }
    (OUT / "game_manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    build_contact_sheet(asset_pack)
    print("DONE packing all 8 Nano Banana 3 WebP atlases (3 bespoke worlds + landmarks + 4 sprite sheets).")


if __name__ == "__main__":
    main()
