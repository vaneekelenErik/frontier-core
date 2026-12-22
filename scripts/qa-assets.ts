import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { ContentPack } from "../sim/types.js";

const root = process.cwd();
const assetsDir = resolve(root, "public/assets");
const content = JSON.parse(readFileSync(resolve(root, "data/content.json"), "utf8")) as ContentPack;
const manifest = JSON.parse(readFileSync(resolve(assetsDir, "game_manifest.json"), "utf8")) as {
  version: string;
  assetPack: string;
  atlas_hashes: Record<string, string>;
};
const pack = JSON.parse(readFileSync(resolve(assetsDir, manifest.assetPack), "utf8")) as {
  atlases: {
    grounds?: Record<string, string>;
    biomeLayers?: Record<string, string>;
    terrain: string;
    bases: string;
    barrels: string;
    units: string;
  };
  biomeLayerFrames?: Record<string, Record<string, { x: number; y: number; w: number; h: number; pivot: unknown }>>;
  terrainFrames: Record<string, { x: number; y: number; w: number; h: number; pivot: unknown }>;
  baseFrames: Record<string, { x: number; y: number; w: number; h: number; pivot: unknown }>;
  barrelFrames: Record<string, { x: number; y: number; w: number; h: number; pivot: unknown }>;
  unitFrames: Record<string, { frameCount: number; frames: Array<{ pivot: unknown }> }>;
};

const REQUIRED_LAYER_KEYS = ["mesa_2x2", "ridge_h", "ridge_v", "pillar_1x1", "rim_pad", "floor_decal"];
const errors: string[] = [];

// 1. Verify SHA-256 bytes match disk for every atlas
for (const [file, expectedHash] of Object.entries(manifest.atlas_hashes)) {
  const fullPath = resolve(assetsDir, file);
  if (!existsSync(fullPath)) {
    errors.push(`Missing atlas file: ${file}`);
    continue;
  }
  const actualHash = createHash("sha256").update(readFileSync(fullPath)).digest("hex");
  if (actualHash !== expectedHash) {
    errors.push(`SHA-256 mismatch for ${file}: expected ${expectedHash}, got ${actualHash}`);
  }
}

// 2. Verify 4-tuple [cx, cy, rx, ry] pivot arity on every sprite entry
const checkPivot = (label: string, pivot: unknown) => {
  if (!Array.isArray(pivot) || pivot.length !== 4 || !pivot.every((n) => typeof n === "number" && Number.isFinite(n))) {
    errors.push(`Invalid 4-tuple pivot on ${label}: ${JSON.stringify(pivot)}`);
  }
};
for (const [k, v] of Object.entries(pack.terrainFrames)) checkPivot(`terrain:${k}`, v.pivot);
for (const [k, v] of Object.entries(pack.baseFrames)) checkPivot(`base:${k}`, v.pivot);
for (const [k, v] of Object.entries(pack.barrelFrames)) checkPivot(`barrel:${k}`, v.pivot);
for (const [k, v] of Object.entries(pack.unitFrames)) {
  v.frames.forEach((f, idx) => checkPivot(`unit:${k}[${idx}]`, f.pivot));
}
for (const [biome, frames] of Object.entries(pack.biomeLayerFrames ?? {})) {
  for (const reqKey of REQUIRED_LAYER_KEYS) {
    if (!frames[reqKey]) errors.push(`Missing layer frame '${reqKey}' for biome '${biome}'`);
  }
  for (const [k, v] of Object.entries(frames)) checkPivot(`layer:${biome}:${k}`, v.pivot);
}

// 3. Verify every structureId, enemyId, and map biome in content.json exists in asset-pack.json
for (const s of content.structures) {
  if (!pack.baseFrames[s.id]) {
    errors.push(`Missing base sprite for structureId: ${s.id}`);
  }
}
for (const e of content.enemies) {
  if (!pack.unitFrames[e.id]) {
    errors.push(`Missing unit strip for enemyId: ${e.id}`);
  }
}
for (const m of content.maps) {
  const groundFile = pack.atlases.grounds?.[m.biome];
  const layerFile = pack.atlases.biomeLayers?.[m.biome];
  if (!groundFile || !manifest.atlas_hashes[groundFile]) {
    errors.push(`Missing SHA-256 hash for map biome ground: ${m.biome}`);
  }
  if (!layerFile || !manifest.atlas_hashes[layerFile]) {
    errors.push(`Missing SHA-256 hash for map biome layer sheet: ${m.biome}`);
  }
  if (!pack.biomeLayerFrames?.[m.biome]) {
    errors.push(`Missing biomeLayerFrames entry for biome: ${m.biome}`);
  }
}

if (errors.length > 0) {
  console.error("qa:assets FAILED:");
  for (const err of errors) console.error(`  - ${err}`);
  process.exit(1);
}

console.log(
  `qa:assets PASS | ${Object.keys(manifest.atlas_hashes).length} WebP atlases SHA-256 verified | biomes=${Object.keys(pack.atlases.grounds ?? {}).join(",")} | ${Object.keys(pack.baseFrames).length} structure bases | ${Object.keys(pack.barrelFrames).length} barrels | ${Object.keys(pack.unitFrames).length} unit strips (4-tuple pivots intact)`
);
