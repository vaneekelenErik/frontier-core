import type { LoadedAssetPack, SpriteRect } from "./renderer.js";

interface GameManifest {
  version: string;
  assetPack: string;
  atlas_hashes: Record<string, string>;
}

interface AssetPackJson {
  schemaVersion: string;
  atlases: {
    worlds?: Record<string, string>;
    landmarks: string;
    terrain: string;
    bases: string;
    barrels: string;
    units: string;
  };
  landmarkFrames: Record<string, SpriteRect>;
  terrainFrames: Record<string, SpriteRect>;
  baseFrames: Record<string, SpriteRect>;
  barrelFrames: Record<string, SpriteRect>;
  unitFrames: Record<string, { frames: SpriteRect[]; frameCount: number }>;
}

export interface AssetManager {
  pack: LoadedAssetPack;
  activeBiome: string;
  switchBiome: (biome: string) => Promise<void>;
  getStructureIcon: (structureId: string) => string | null;
  getEnemyIcon: (enemyId: string) => string | null;
}

async function fetchBitmap(url: string): Promise<ImageBitmap> {
  const resp = await fetch(url);
  if (!resp.ok) {
    throw new Error(`Failed to fetch atlas ${url}: HTTP ${resp.status}`);
  }
  const blob = await resp.blob();
  return createImageBitmap(blob);
}

function renderIconDataUrl(
  baseImg: ImageBitmap,
  baseRect: SpriteRect | undefined,
  barrelImg?: ImageBitmap,
  barrelRect?: SpriteRect | undefined
): string | null {
  if (!baseRect) return null;
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(baseImg, baseRect.x, baseRect.y, baseRect.w, baseRect.h, 4, 6, 56, 56);
  if (barrelImg && barrelRect) {
    const [pivX, pivY, wF, hF] = barrelRect.pivot;
    const dw = 52 * wF;
    const dh = 52 * hF;
    ctx.save();
    ctx.translate(32, 30);
    ctx.rotate(-0.35);
    ctx.drawImage(
      barrelImg,
      barrelRect.x,
      barrelRect.y,
      barrelRect.w,
      barrelRect.h,
      -dw * pivX,
      -dh * pivY,
      dw,
      dh
    );
    ctx.restore();
  }
  return c.toDataURL("image/png");
}

export async function loadAssetManager(initialBiome: string): Promise<AssetManager | null> {
  try {
    const manifestResp = await fetch("./assets/game_manifest.json", { cache: "no-cache" });
    if (!manifestResp.ok) return null;
    const manifest = (await manifestResp.json()) as GameManifest;

    const packResp = await fetch(`./assets/${manifest.assetPack}`, { cache: "no-cache" });
    if (!packResp.ok) return null;
    const packJson = (await packResp.json()) as AssetPackJson;

    const urlFor = (filename: string) => {
      const hash = manifest.atlas_hashes[filename];
      return hash ? `./assets/${filename}?v=${hash.slice(0, 16)}` : `./assets/${filename}`;
    };

    const worldFileFor = (biome: string): string | undefined => packJson.atlases.worlds?.[biome];

    const initialWorldFile = worldFileFor(initialBiome);
    const [world, landmarks, terrain, bases, barrels, units] = await Promise.all([
      initialWorldFile ? fetchBitmap(urlFor(initialWorldFile)) : Promise.resolve(null),
      fetchBitmap(urlFor(packJson.atlases.landmarks)),
      fetchBitmap(urlFor(packJson.atlases.terrain)),
      fetchBitmap(urlFor(packJson.atlases.bases)),
      fetchBitmap(urlFor(packJson.atlases.barrels)),
      fetchBitmap(urlFor(packJson.atlases.units))
    ]);

    const loadedPack: LoadedAssetPack = {
      world,
      landmarks,
      terrain,
      bases,
      barrels,
      units,
      landmarkFrames: packJson.landmarkFrames,
      terrainFrames: packJson.terrainFrames,
      baseFrames: packJson.baseFrames,
      barrelFrames: packJson.barrelFrames,
      unitFrames: packJson.unitFrames
    };

    const structureIcons = new Map<string, string>();
    const enemyIcons = new Map<string, string>();

    const mgr: AssetManager = {
      pack: loadedPack,
      activeBiome: initialBiome,
      async switchBiome(biome: string): Promise<void> {
        if (mgr.activeBiome === biome && loadedPack.world) return;
        const wFile = worldFileFor(biome);
        if (!wFile) return;
        const nextWorld = await fetchBitmap(urlFor(wFile));
        const prevWorld = loadedPack.world;
        loadedPack.world = nextWorld;
        mgr.activeBiome = biome;
        // Release previous biome GPU memory explicitly
        prevWorld?.close();
      },
      getStructureIcon(structureId: string): string | null {
        const cached = structureIcons.get(structureId);
        if (cached) return cached;
        const url = renderIconDataUrl(
          loadedPack.bases,
          loadedPack.baseFrames[structureId],
          loadedPack.barrels,
          loadedPack.barrelFrames[structureId]
        );
        if (url) structureIcons.set(structureId, url);
        return url;
      },
      getEnemyIcon(enemyId: string): string | null {
        const cached = enemyIcons.get(enemyId);
        if (cached) return cached;
        const rect = loadedPack.unitFrames[enemyId]?.frames[0];
        if (!rect) return null;
        const url = renderIconDataUrl(loadedPack.units, rect);
        if (url) enemyIcons.set(enemyId, url);
        return url;
      }
    };

    return mgr;
  } catch {
    return null;
  }
}
