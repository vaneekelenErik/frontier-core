import type { MetaSave, RunSave } from "../sim/types.js";

const RUN_SAVE_KEY = "frontier_core_run_v1";
const META_SAVE_KEY = "frontier_core_meta_v1";

export interface DebugFlags {
  testMode: boolean;
  unlockAll: boolean;
  forceTutorial: boolean;
}

export function readDebugFlags(): DebugFlags {
  const params = new URLSearchParams(window.location.search);
  return {
    testMode: params.get("test") === "1",
    unlockAll: params.get("unlock") === "all",
    forceTutorial: params.get("tutorial") === "1"
  };
}

export function loadRunSave(): RunSave | null {
  try {
    const raw = window.localStorage.getItem(RUN_SAVE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as RunSave;
    if (parsed.saveVersion !== 1 || !parsed.mapId) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveRunSave(save: RunSave): void {
  try {
    window.localStorage.setItem(RUN_SAVE_KEY, JSON.stringify(save));
  } catch {
    // Ignore storage quota errors in sandboxed contexts
  }
}

export function clearRunSave(): void {
  try {
    window.localStorage.removeItem(RUN_SAVE_KEY);
  } catch {
    // Ignore
  }
}

export function loadMetaSave(): MetaSave {
  const fallback: MetaSave = {
    saveVersion: 1,
    starsByMap: {},
    unlockedPerks: [],
    seenEnemyIds: [],
    tutorialStatus: "PENDING"
  };
  try {
    const raw = window.localStorage.getItem(META_SAVE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<MetaSave>;
    return {
      saveVersion: 1,
      starsByMap: parsed.starsByMap ?? {},
      unlockedPerks: parsed.unlockedPerks ?? [],
      seenEnemyIds: parsed.seenEnemyIds ?? [],
      tutorialStatus: parsed.tutorialStatus ?? "PENDING"
    };
  } catch {
    return fallback;
  }
}

export function saveMetaSave(meta: MetaSave): void {
  try {
    window.localStorage.setItem(META_SAVE_KEY, JSON.stringify(meta));
  } catch {
    // Ignore
  }
}
