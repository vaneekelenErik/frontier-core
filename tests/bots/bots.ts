import {
  canPlaceWithoutBlocking,
  canStructureSitOnTerrain,
  FrontierSimEngine,
  getTerrain,
  Mulberry32,
  type ContentPack,
  type GridCoord,
  type SimSnapshot,
  type StructureDef
} from "../../sim/index.js";

export interface BotRunResult {
  botName: string;
  seed: number;
  won: boolean;
  finalWave: number;
  totalLeaks: number;
  finalCredits: number;
}

export type BotFn = (engine: FrontierSimEngine, rng: Mulberry32) => void;

const MAX_MATCH_TICKS = 60 * 60 * 4; // 4 minutes simulated cap

function getLegalCells(
  engine: FrontierSimEngine,
  def: StructureDef,
  checkBfs = true
): GridCoord[] {
  const map = engine.getMap();
  const snap = engine.snapshot();
  const power = engine.getPowerTelemetry();
  const occupied = new Set(snap.structures.map((s) => `${s.cellX},${s.cellY}`));
  const blocked = new Set<number>();
  for (const s of snap.structures) {
    const t = getTerrain(map, s.cellX, s.cellY);
    if (t === "FLOOR" || t === "GEYSER") {
      blocked.add(s.cellY * map.width + s.cellX);
    }
  }
  const enemyCells = snap.enemies
    .filter((e) => e.domain === "GROUND")
    .map((e) => ({
      x: Math.max(0, Math.min(map.width - 1, Math.floor(e.x))),
      y: Math.max(0, Math.min(map.height - 1, Math.floor(e.y)))
    }));

  const out: GridCoord[] = [];
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      if (power.poweredCells[y]?.[x] !== true) continue;
      if (occupied.has(`${x},${y}`)) continue;
      const t = getTerrain(map, x, y);
      if (!canStructureSitOnTerrain(def, t)) continue;
      if (checkBfs && (t === "FLOOR" || t === "GEYSER")) {
        let adjBlocked = 0;
        for (const [dx, dy] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1]
        ] as const) {
          const nt = getTerrain(map, x + dx, y + dy);
          if (nt === "MESA" || nt === "RIM" || blocked.has((y + dy) * map.width + (x + dx))) {
            adjBlocked++;
          }
        }
        if (adjBlocked >= 2 && !canPlaceWithoutBlocking(map, blocked, x, y, enemyCells)) continue;
      }
      out.push({ x, y });
    }
  }
  return out;
}

function scoreCell(
  map: ReturnType<FrontierSimEngine["getMap"]>,
  activeSet: ReadonlySet<string>,
  trails: ReturnType<FrontierSimEngine["getFlowTelemetry"]>["trails"],
  x: number,
  y: number,
  range: number,
  preferRim = false
): number {
  let score = 0;
  for (const tr of trails) {
    const weight = activeSet.has(tr.riftId) ? 2.0 : 0.7;
    for (const pt of tr.points) {
      const d = Math.hypot(pt.x - x, pt.y - y);
      if (d <= range) score += weight;
    }
  }
  const terrain = getTerrain(map, x, y);
  if (terrain === "RIM") {
    score *= 1.35;
    if (preferRim) score += 4;
  }
  const distCore = Math.hypot(x - 15.5, y - 9.5);
  score += Math.max(0, 6 - distCore) * 1.6;
  return score;
}

function rankCells(
  engine: FrontierSimEngine,
  cells: GridCoord[],
  range: number,
  preferRim = false
): GridCoord[] {
  const map = engine.getMap();
  const snap = engine.snapshot();
  const trails = engine.getFlowTelemetry().trails;
  const activeSet = new Set(snap.rifts.filter((r) => r.awake).map((r) => r.id));
  if (activeSet.size === 0) activeSet.add("rift_west");
  return cells
    .map((c) => ({ c, s: scoreCell(map, activeSet, trails, c.x, c.y, range, preferRim) }))
    .sort((a, b) => b.s - a.s)
    .map((entry) => entry.c);
}

export function runBotMatch(
  content: ContentPack,
  botName: string,
  botFn: BotFn,
  seed: number,
  mapId?: string
): BotRunResult {
  const engine = new FrontierSimEngine(content, { seed, mapId });
  const rng = new Mulberry32((seed ^ 0x9e3779b9) >>> 0);

  let guard = 0;
  while (guard < MAX_MATCH_TICKS) {
    const snap = engine.snapshot();
    if (snap.phase === "VICTORY" || snap.phase === "DEFEAT") {
      return {
        botName,
        seed,
        won: snap.phase === "VICTORY",
        finalWave: snap.wave,
        totalLeaks: engine.getTotalLeaks(),
        finalCredits: snap.credits
      };
    }

    if (snap.phase === "DRAFT") {
      const perk =
        snap.pendingDraftOptions[rng.nextInt(snap.pendingDraftOptions.length)];
      if (perk) {
        engine.enqueue({ tick: snap.tick, type: "PICK_TECH_PERK", perkId: perk });
        engine.step();
      }
      guard++;
      continue;
    }

    if (snap.phase === "PREP") {
      botFn(engine, rng);
      engine.enqueue({ tick: engine.snapshot().tick, type: "START_WAVE" });
      engine.step();
      guard++;
      continue;
    }

    engine.advance(360);
    guard += 360;
    const mid = engine.snapshot();
    if (mid.phase === "COMBAT" && mid.credits >= 85) {
      botFn(engine, rng);
    }
  }

  const end = engine.snapshot();
  return {
    botName,
    seed,
    won: end.phase === "VICTORY",
    finalWave: end.wave,
    totalLeaks: engine.getTotalLeaks(),
    finalCredits: end.credits
  };
}

export const randomValidBot: BotFn = (engine, rng) => {
  const content = engine.getContent();
  const tier1 = content.structures.filter((s) => s.tier === 1 && s.id !== "extractor_rig");
  for (let i = 0; i < 6; i++) {
    const snap = engine.snapshot();
    const affordable = tier1.filter((s) => s.cost <= snap.credits);
    if (affordable.length === 0) break;
    const chosen = affordable[rng.nextInt(affordable.length)];
    if (!chosen) break;
    const cells = getLegalCells(engine, chosen, false);
    if (cells.length === 0) continue;
    const cell = cells[rng.nextInt(cells.length)];
    if (!cell) continue;
    engine.enqueue({
      tick: snap.tick,
      type: "PLACE_STRUCTURE",
      cellX: cell.x,
      cellY: cell.y,
      structureId: chosen.id
    });
    engine.step();
  }
};

export function makeSingleStructureSpamBot(structureId: string): BotFn {
  return (engine, rng) => {
    const content = engine.getContent();
    const def = content.structures.find((s) => s.id === structureId);
    const pylonDef = content.structures.find((s) => s.id === "relay_pylon");
    if (!def || !pylonDef) return;

    for (let i = 0; i < 10; i++) {
      const snap = engine.snapshot();
      const pylonCount = snap.structures.filter((s) => s.structureId === "relay_pylon").length;
      if (pylonCount < 2 && snap.credits >= pylonDef.cost && i === 0) {
        const pCells = getLegalCells(engine, pylonDef, false);
        if (pCells.length > 0) {
          const pc = pCells[rng.nextInt(pCells.length)];
          if (pc) {
            engine.enqueue({
              tick: snap.tick,
              type: "PLACE_STRUCTURE",
              cellX: pc.x,
              cellY: pc.y,
              structureId: "relay_pylon"
            });
            engine.step();
            continue;
          }
        }
      }

      if (snap.credits < def.cost) break;
      const cells = getLegalCells(engine, def, false);
      if (cells.length === 0) break;
      const ranked = rankCells(engine, cells, def.range ?? 3.0, false);
      let placed = false;
      for (let k = 0; k < Math.min(5, ranked.length); k++) {
        const pick = ranked[k];
        if (!pick) continue;
        engine.enqueue({
          tick: engine.snapshot().tick,
          type: "PLACE_STRUCTURE",
          cellX: pick.x,
          cellY: pick.y,
          structureId
        });
        const ev = engine.step();
        if (ev.some((e) => e.type === "STRUCTURE_PLACED")) {
          placed = true;
          break;
        }
      }
      if (!placed) break;
    }
  };
}

export const pylonChokepointFuseBot: BotFn = (engine, rng) => {
  const content = engine.getContent();
  const byId = new Map(content.structures.map((s) => [s.id, s]));

  const placeBest = (structureId: string, preferRim = true): boolean => {
    const def = byId.get(structureId);
    const snap = engine.snapshot();
    if (!def || snap.credits < def.cost) return false;
    const cells = getLegalCells(engine, def, false);
    if (cells.length === 0) return false;
    const ranked = rankCells(engine, cells, def.range ?? 4.0, preferRim);
    const topSlice = Math.min(3, ranked.length);
    const startIdx = rng.nextInt(topSlice);
    for (let k = 0; k < Math.min(6, ranked.length); k++) {
      const pick = ranked[(startIdx + k) % ranked.length];
      if (!pick) continue;
      engine.enqueue({
        tick: engine.snapshot().tick,
        type: "PLACE_STRUCTURE",
        cellX: pick.x,
        cellY: pick.y,
        structureId
      });
      const ev = engine.step();
      if (ev.some((e) => e.type === "STRUCTURE_PLACED")) return true;
    }
    return false;
  };

  const tryFuse = (idA: string, idB: string): boolean => {
    const snap = engine.snapshot();
    const map = engine.getMap();
    const trails = engine.getFlowTelemetry().trails;
    const activeSet = new Set(snap.rifts.filter((r) => r.awake).map((r) => r.id));
    if (activeSet.size === 0) activeSet.add("rift_west");
    const listA = snap.structures.filter(
      (s) => s.structureId === idA && s.powered && s.gridComponentId === 1 && !s.fusingIntoId
    );
    const listB = snap.structures.filter(
      (s) => s.structureId === idB && s.powered && s.gridComponentId === 1 && !s.fusingIntoId
    );
    for (const a of listA) {
      for (const b of listB) {
        if (a.entityId === b.entityId) continue;
        const sa = scoreCell(map, activeSet, trails, a.cellX, a.cellY, 5);
        const sb = scoreCell(map, activeSet, trails, b.cellX, b.cellY, 5);
        const src = sa <= sb ? a : b;
        const dst = sa <= sb ? b : a;
        const recipe = engine.findFusionRecipe(src.structureId, dst.structureId);
        if (!recipe) continue;
        const resDef = byId.get(recipe.resultId);
        if (!resDef) continue;
        if (!canStructureSitOnTerrain(resDef, getTerrain(map, dst.cellX, dst.cellY))) {
          continue;
        }
        engine.enqueue({
          tick: snap.tick,
          type: "FUSE_STRUCTURES",
          sourceEntityId: src.entityId,
          targetEntityId: dst.entityId
        });
        const ev = engine.step();
        if (ev.some((e) => e.type === "FUSION_STARTED")) {
          engine.advance(65);
          return true;
        }
      }
    }
    return false;
  };

  const count = (snap: SimSnapshot, id: string) =>
    snap.structures.filter((s) => s.structureId === id).length;

  for (let iter = 0; iter < 12; iter++) {
    const snap = engine.snapshot();
    if (snap.phase === "VICTORY" || snap.phase === "DEFEAT" || snap.phase === "DRAFT") break;

    const pulses = count(snap, "pulse_turret");
    const mortars = count(snap, "seismic_mortar");
    const cryos = count(snap, "cryo_grav_emitter");
    const pods = count(snap, "vanguard_drop_pod");
    const pylons = count(snap, "relay_pylon");
    const teslas = count(snap, "tesla_substation");
    const vulcans = count(snap, "vulcan_shredder");
    const howitzers = count(snap, "tectonic_howitzer");
    const prisms = count(snap, "prism_rail_spire");
    const flaks = count(snap, "flak_salvo_battery");
    const goliaths = count(snap, "goliath_siege_mech");
    const aegises = count(snap, "aegis_shield_bunker");

    // 1. Strategic fusions once paired
    if (teslas === 0 && pylons >= 2 && tryFuse("relay_pylon", "relay_pylon")) continue;
    if (prisms < 2 && pulses >= 1 && cryos >= 1 && tryFuse("pulse_turret", "cryo_grav_emitter")) continue;
    if (flaks < 1 && pulses >= 1 && mortars >= 1 && tryFuse("pulse_turret", "seismic_mortar")) continue;
    if (howitzers < 1 && mortars >= 2 && tryFuse("seismic_mortar", "seismic_mortar")) continue;
    if (vulcans < 2 && pulses >= 2 && tryFuse("pulse_turret", "pulse_turret")) continue;
    if (goliaths < 1 && pods >= 1 && mortars >= 1 && tryFuse("vanguard_drop_pod", "seismic_mortar")) continue;
    if (aegises < 1 && pods >= 1 && cryos >= 1 && tryFuse("vanguard_drop_pod", "cryo_grav_emitter")) continue;

    // 2. Balanced build order covering every enemy trait
    if (pulses + vulcans + prisms + flaks === 0 && placeBest("pulse_turret")) continue;
    if (mortars + howitzers === 0 && snap.wave >= 1 && placeBest("seismic_mortar")) continue;
    if (cryos === 0 && prisms === 0 && snap.wave >= 2 && placeBest("cryo_grav_emitter")) continue;
    if (pods + goliaths + aegises === 0 && snap.wave >= 3 && placeBest("vanguard_drop_pod", false)) continue;
    if (pylons < 2 && teslas === 0 && snap.wave >= 3 && placeBest("relay_pylon", true)) continue;
    if (cryos < 1 && prisms < 2 && snap.wave >= 4 && placeBest("cryo_grav_emitter")) continue;
    if (mortars < 2 && howitzers < 1 && snap.wave >= 4 && placeBest("seismic_mortar")) continue;
    if (pulses < 2 && snap.credits >= 60 && placeBest("pulse_turret")) continue;
    if (snap.credits >= 85 && placeBest("seismic_mortar")) continue;
    if (snap.credits >= 75 && placeBest("cryo_grav_emitter")) continue;
    if (snap.credits >= 70 && placeBest("vanguard_drop_pod", false)) continue;
    if (snap.credits >= 60 && placeBest("pulse_turret")) continue;
    break;
  }
};
