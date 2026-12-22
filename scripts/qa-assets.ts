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
    worlds?: Record<string, string>;
    landmarks: string;
    terrain: string;
    bases: string;
    barrels: string;
    units: string;
  };
  landmarkFrames?: Record<string, { x: number; y: number; w: number; h: number; pivot: unknown }>;
  terrainFrames: Record<string, { x: number; y: number; w: number; h: number; pivot: unknown }>;
  baseFrames: Record<string, { x: number; y: number; w: number; h: number; pivot: unknown }>;
  barrelFrames: Record<string, { x: number; y: number; w: number; h: number; pivot: unknown }>;
  unitFrames: Record<string, { frameCount: number; frames: Array<{ pivot: unknown }> }>;
};

const REQUIRED_LANDMARK_KEYS = [
  "cargo_wreck",
  "antenna_mast",
  "frozen_rover",
  "crystal_cluster",
  "fungal_tree",
  "xeno_ribs",
];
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
for (const reqKey of REQUIRED_LANDMARK_KEYS) {
  if (!pack.landmarkFrames?.[reqKey]) {
    errors.push(`Missing landmark frame '${reqKey}'`);
  }
}
for (const [k, v] of Object.entries(pack.landmarkFrames ?? {})) checkPivot(`landmark:${k}`, v.pivot);
for (const [k, v] of Object.entries(pack.terrainFrames)) checkPivot(`terrain:${k}`, v.pivot);
for (const [k, v] of Object.entries(pack.baseFrames)) checkPivot(`base:${k}`, v.pivot);
for (const [k, v] of Object.entries(pack.barrelFrames)) checkPivot(`barrel:${k}`, v.pivot);
for (const [k, v] of Object.entries(pack.unitFrames)) {
  v.frames.forEach((f, idx) => checkPivot(`unit:${k}[${idx}]`, f.pivot));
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
  const worldFile = pack.atlases.worlds?.[m.biome];
  if (!worldFile || !manifest.atlas_hashes[worldFile]) {
    errors.push(`Missing SHA-256 hash for map biome world: ${m.biome}`);
  }
}
if (!pack.atlases.landmarks || !manifest.atlas_hashes[pack.atlases.landmarks]) {
  errors.push("Missing SHA-256 hash for landmarks atlas");
}

if (errors.length > 0) {
  console.error("qa:assets FAILED:");
  for (const err of errors) console.error(`  - ${err}`);
  process.exit(1);
}

console.log(
  `qa:assets PASS | ${Object.keys(manifest.atlas_hashes).length} WebP atlases SHA-256 verified | worlds=${Object.keys(pack.atlases.worlds ?? {}).join(",")} | ${Object.keys(pack.landmarkFrames ?? {}).length} landmarks | ${Object.keys(pack.baseFrames).length} structure bases | ${Object.keys(pack.barrelFrames).length} barrels | ${Object.keys(pack.unitFrames).length} unit strips (4-tuple pivots intact)`
);
