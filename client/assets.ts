import type { LoadedAssetPack, SpriteRect } from "./renderer.js";

interface GameManifest {
  version: string;
  assetPack: string;
  atlas_hashes: Record<string, string>;
}

interface AssetPackJson {
  schemaVersion: string;
  atlases: {
    basin?: string;
    terrain: string;
    bases: string;
    barrels: string;
    units: string;
  };
  terrainFrames: Record<string, SpriteRect>;
  baseFrames: Record<string, SpriteRect>;
  barrelFrames: Record<string, SpriteRect>;
  unitFrames: Record<string, { frames: SpriteRect[]; frameCount: number }>;
}

async function fetchBitmap(url: string): Promise<ImageBitmap> {
  const resp = await fetch(url);
  if (!resp.ok) {
    throw new Error(`Failed to fetch atlas ${url}: HTTP ${resp.status}`);
  }
  const blob = await resp.blob();
  return createImageBitmap(blob);
}

export async function loadAssetPack(): Promise<LoadedAssetPack | null> {
  try {
    const manifestResp = await fetch("./assets/game_manifest.json", { cache: "no-cache" });
    if (!manifestResp.ok) return null;
    const manifest = (await manifestResp.json()) as GameManifest;

    const packResp = await fetch(`./assets/${manifest.assetPack}`, { cache: "no-cache" });
    if (!packResp.ok) return null;
    const pack = (await packResp.json()) as AssetPackJson;

    const urlFor = (filename: string) => {
      const hash = manifest.atlas_hashes[filename];
      return hash ? `./assets/${filename}?v=${hash.slice(0, 16)}` : `./assets/${filename}`;
    };

    const [basin, terrain, bases, barrels, units] = await Promise.all([
      pack.atlases.basin ? fetchBitmap(urlFor(pack.atlases.basin)) : Promise.resolve(null),
      fetchBitmap(urlFor(pack.atlases.terrain)),
      fetchBitmap(urlFor(pack.atlases.bases)),
      fetchBitmap(urlFor(pack.atlases.barrels)),
      fetchBitmap(urlFor(pack.atlases.units))
    ]);

    return {
      basin,
      terrain,
      bases,
      barrels,
      units,
      terrainFrames: pack.terrainFrames,
      baseFrames: pack.baseFrames,
      barrelFrames: pack.barrelFrames,
      unitFrames: pack.unitFrames
    };
  } catch {
    return null;
  }
}
