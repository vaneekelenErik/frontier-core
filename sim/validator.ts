import type {
  BalanceConstants,
  ContentPack,
  EnemyDef,
  MapDef,
  StructureDef
} from "./types.js";

export interface FusionReportEntry {
  id: string;
  inputA: string;
  inputB: string;
  resultId: string;
  inputCostSum: number;
  resultCost: number;
  isCombat: boolean;
  inputDpsSum: number;
  resultDps: number;
  efficiencyRatio: number | null;
  passed: boolean;
}

export interface RiftReachabilityEntry {
  riftId: string;
  x: number;
  y: number;
  wakeWave: number;
  bfsDistance: number | null;
  reachable: boolean;
}

export interface WaveClosureEntry {
  wave: number;
  activeRifts: string[];
  cumulativeCredits: number;
  totalWaveEhp: number;
  meanExposureSec: number;
  closureRatio: number;
  passed: boolean;
}

export interface MapValidationReport {
  mapId: string;
  rifts: RiftReachabilityEntry[];
  geysersReachable: boolean;
  techPodsReachable: boolean;
  waves: WaveClosureEntry[];
}

export interface ValidationReport {
  ok: boolean;
  errors: string[];
  fusions: FusionReportEntry[];
  maps: MapValidationReport[];
}

const WALKABLE_CHARS = new Set([".", "C", "S", "G", "T"]);

export function computeStructureDps(def: StructureDef): number {
  const damage = def.damage ?? 0;
  const fireRate = def.fireRate ?? 0;
  const projectiles = def.projectileCount ?? 1;
  const squad = def.squadCount ?? 1;
  return damage * fireRate * projectiles * squad;
}

export function computeWaveEnemyHp(
  enemy: EnemyDef,
  wave: number,
  constants: BalanceConstants
): number {
  return Math.round(
    enemy.baseHp * Math.pow(constants.waveHpGrowthRate, wave - 1) +
      constants.waveHpLinearFloor * (wave - 1)
  );
}

export function computeWaveEnemyEhp(
  enemy: EnemyDef,
  wave: number,
  constants: BalanceConstants
): number {
  const hp = computeWaveEnemyHp(enemy, wave, constants);
  return hp * (1 + enemy.armor / constants.armorEhpDivisor);
}

export function computeBfsDistances(map: MapDef): number[][] {
  const dist: number[][] = Array.from({ length: map.height }, () =>
    Array.from({ length: map.width }, () => -1)
  );
  const queue: Array<[number, number]> = [];

  for (const core of map.coreCells) {
    const row = dist[core.y];
    if (row && core.x >= 0 && core.x < map.width) {
      row[core.x] = 0;
      queue.push([core.x, core.y]);
    }
  }

  let head = 0;
  const dirs: ReadonlyArray<[number, number]> = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1]
  ];

  while (head < queue.length) {
    const current = queue[head++];
    if (!current) continue;
    const [cx, cy] = current;
    const currentDist = dist[cy]?.[cx] ?? -1;

    for (const [dx, dy] of dirs) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || nx >= map.width || ny < 0 || ny >= map.height) continue;
      const gridRow = map.grid[ny];
      const distRow = dist[ny];
      if (!gridRow || !distRow || distRow[nx] !== -1) continue;
      const ch = gridRow[nx];
      if (ch === undefined || !WALKABLE_CHARS.has(ch)) continue;
      distRow[nx] = currentDist + 1;
      queue.push([nx, ny]);
    }
  }

  return dist;
}

export function validateContentPack(pack: ContentPack): ValidationReport {
  const errors: string[] = [];
  const constants = pack.constants;

  const structuresById = new Map<string, StructureDef>();
  for (const s of pack.structures) {
    if (structuresById.has(s.id)) {
      errors.push(`Duplicate structure id: ${s.id}`);
    }
    structuresById.set(s.id, s);
  }

  const enemiesById = new Map<string, EnemyDef>();
  for (const e of pack.enemies) {
    if (enemiesById.has(e.id)) {
      errors.push(`Duplicate enemy id: ${e.id}`);
    }
    enemiesById.set(e.id, e);
  }

  for (const e of pack.enemies) {
    if (e.empSpawnEnemyId && !enemiesById.has(e.empSpawnEnemyId)) {
      errors.push(
        `Enemy ${e.id} references unknown empSpawnEnemyId: ${e.empSpawnEnemyId}`
      );
    }
  }

  const seenPerks = new Set<string>();
  for (const p of pack.techPerks) {
    if (seenPerks.has(p.id)) {
      errors.push(`Duplicate techPerk id: ${p.id}`);
    }
    seenPerks.add(p.id);
  }

  // Fusion validation
  const fusionReports: FusionReportEntry[] = [];
  const seenRecipeKeys = new Set<string>();
  const seenFusionIds = new Set<string>();

  for (const f of pack.fusions) {
    if (seenFusionIds.has(f.id)) {
      errors.push(`Duplicate fusion id: ${f.id}`);
    }
    seenFusionIds.add(f.id);

    const a = structuresById.get(f.inputA);
    const b = structuresById.get(f.inputB);
    const res = structuresById.get(f.resultId);
    if (!a) errors.push(`Fusion ${f.id}: unknown inputA ${f.inputA}`);
    if (!b) errors.push(`Fusion ${f.id}: unknown inputB ${f.inputB}`);
    if (!res) errors.push(`Fusion ${f.id}: unknown resultId ${f.resultId}`);
    if (!a || !b || !res) continue;

    const unorderedKey = [f.inputA, f.inputB].sort().join("+");
    if (seenRecipeKeys.has(unorderedKey)) {
      errors.push(`Duplicate unordered fusion recipe: ${unorderedKey}`);
    }
    seenRecipeKeys.add(unorderedKey);

    const inputCostSum = a.cost + b.cost;
    let passed = true;
    if (res.cost !== inputCostSum) {
      errors.push(
        `Fusion ${f.id}: result cost ${res.cost} != input sum ${inputCostSum}`
      );
      passed = false;
    }

    const inputDpsSum = computeStructureDps(a) + computeStructureDps(b);
    const resultDps = computeStructureDps(res);
    let efficiencyRatio: number | null = null;

    if (res.isCombat) {
      if (inputDpsSum <= 0) {
        errors.push(`Fusion ${f.id}: combat fusion has zero input DPS sum`);
        passed = false;
      } else {
        efficiencyRatio = resultDps / inputDpsSum;
        if (
          efficiencyRatio < constants.fusionEfficiencyMin - 1e-9 ||
          efficiencyRatio > constants.fusionEfficiencyMax + 1e-9
        ) {
          errors.push(
            `Fusion ${f.id}: DPS efficiency ${efficiencyRatio.toFixed(3)} outside [${constants.fusionEfficiencyMin}, ${constants.fusionEfficiencyMax}]`
          );
          passed = false;
        }
      }
    }

    fusionReports.push({
      id: f.id,
      inputA: f.inputA,
      inputB: f.inputB,
      resultId: f.resultId,
      inputCostSum,
      resultCost: res.cost,
      isCombat: res.isCombat,
      inputDpsSum,
      resultDps,
      efficiencyRatio,
      passed
    });
  }

  // Map validation
  const mapReports: MapValidationReport[] = [];
  const seenMapIds = new Set<string>();

  for (const map of pack.maps) {
    if (seenMapIds.has(map.id)) {
      errors.push(`Duplicate map id: ${map.id}`);
    }
    seenMapIds.add(map.id);

    if (map.grid.length !== map.height) {
      errors.push(`Map ${map.id}: grid height ${map.grid.length} != ${map.height}`);
    }
    for (let y = 0; y < map.grid.length; y++) {
      const row = map.grid[y];
      if (!row || row.length !== map.width) {
        errors.push(`Map ${map.id}: row ${y} length != ${map.width}`);
      }
    }

    const assertTile = (x: number, y: number, expected: string, label: string) => {
      const ch = map.grid[y]?.[x];
      if (ch !== expected) {
        errors.push(
          `Map ${map.id}: ${label} at (${x},${y}) expected '${expected}', got '${ch ?? "OOB"}'`
        );
      }
    };

    for (const c of map.coreCells) assertTile(c.x, c.y, "C", "coreCell");
    const riftsById = new Map<string, MapDef["rifts"][number]>();
    for (const r of map.rifts) {
      if (riftsById.has(r.id)) {
        errors.push(`Map ${map.id}: duplicate rift id ${r.id}`);
      }
      riftsById.set(r.id, r);
      assertTile(r.x, r.y, "S", `rift ${r.id}`);
    }
    for (const g of map.geysers) {
      assertTile(g.x, g.y, "G", `geyser ${g.id}`);
      if (!riftsById.has(g.linkedRiftId)) {
        errors.push(
          `Map ${map.id}: geyser ${g.id} references unknown linkedRiftId ${g.linkedRiftId}`
        );
      }
    }
    for (const t of map.techPods) {
      assertTile(t.x, t.y, "T", `techPod ${t.id}`);
    }

    // Verify grid characters don't leave unreferenced S/G/T/C markers
    const coreSet = new Set(map.coreCells.map((c) => `${c.x},${c.y}`));
    const riftSet = new Set(map.rifts.map((r) => `${r.x},${r.y}`));
    const geyserSet = new Set(map.geysers.map((g) => `${g.x},${g.y}`));
    const podSet = new Set(map.techPods.map((t) => `${t.x},${t.y}`));
    for (let y = 0; y < map.height; y++) {
      const row = map.grid[y] ?? "";
      for (let x = 0; x < map.width; x++) {
        const ch = row[x];
        const key = `${x},${y}`;
        if (ch === "C" && !coreSet.has(key)) {
          errors.push(`Map ${map.id}: unreferenced 'C' tile at (${x},${y})`);
        } else if (ch === "S" && !riftSet.has(key)) {
          errors.push(`Map ${map.id}: unreferenced 'S' tile at (${x},${y})`);
        } else if (ch === "G" && !geyserSet.has(key)) {
          errors.push(`Map ${map.id}: unreferenced 'G' tile at (${x},${y})`);
        } else if (ch === "T" && !podSet.has(key)) {
          errors.push(`Map ${map.id}: unreferenced 'T' tile at (${x},${y})`);
        }
      }
    }

    // BFS reachability from Core
    const dist = computeBfsDistances(map);
    const riftReports: RiftReachabilityEntry[] = [];
    for (const r of map.rifts) {
      const d = dist[r.y]?.[r.x] ?? -1;
      const reachable = d >= 0;
      if (!reachable) {
        errors.push(`Map ${map.id}: rift ${r.id} at (${r.x},${r.y}) is unreachable from Core`);
      }
      riftReports.push({
        riftId: r.id,
        x: r.x,
        y: r.y,
        wakeWave: r.wakeWave,
        bfsDistance: reachable ? d : null,
        reachable
      });
    }

    let geysersReachable = true;
    for (const g of map.geysers) {
      const d = dist[g.y]?.[g.x] ?? -1;
      if (d < 0) {
        geysersReachable = false;
        errors.push(`Map ${map.id}: geyser ${g.id} at (${g.x},${g.y}) is unreachable from Core`);
      }
    }

    let techPodsReachable = true;
    for (const t of map.techPods) {
      const d = dist[t.y]?.[t.x] ?? -1;
      if (d < 0) {
        techPodsReachable = false;
        errors.push(`Map ${map.id}: techPod ${t.id} at (${t.x},${t.y}) is unreachable from Core`);
      }
    }

    // Core center for AIR euclidean distance
    let coreX = 0;
    let coreY = 0;
    for (const c of map.coreCells) {
      coreX += c.x;
      coreY += c.y;
    }
    if (map.coreCells.length > 0) {
      coreX /= map.coreCells.length;
      coreY /= map.coreCells.length;
    }

    // Wave validation & economy-vs-EHP closure
    const waveReports: WaveClosureEntry[] = [];
    let cumulativeCredits = map.startingCredits;
    const sortedWaves = [...map.waves].sort((a, b) => a.wave - b.wave);

    for (let i = 0; i < sortedWaves.length; i++) {
      const w = sortedWaves[i];
      if (!w) continue;
      if (w.wave !== i + 1) {
        errors.push(`Map ${map.id}: expected wave number ${i + 1}, got ${w.wave}`);
      }

      let totalWaveEhp = 0;
      let weightedExposureSum = 0;
      let waveBountyTotal = 0;
      const activeRiftSet = new Set<string>();

      for (const group of w.groups) {
        const rift = riftsById.get(group.riftId);
        const enemy = enemiesById.get(group.enemyId);
        if (!rift) {
          errors.push(`Map ${map.id} wave ${w.wave}: unknown riftId ${group.riftId}`);
          continue;
        }
        if (!enemy) {
          errors.push(`Map ${map.id} wave ${w.wave}: unknown enemyId ${group.enemyId}`);
          continue;
        }
        activeRiftSet.add(group.riftId);

        const groupEhp = group.count * computeWaveEnemyEhp(enemy, w.wave, constants);
        const pathDist =
          enemy.domain === "AIR"
            ? Math.hypot(rift.x - coreX, rift.y - coreY)
            : Math.max(1, dist[rift.y]?.[rift.x] ?? 1);
        const exposureSec = (pathDist * map.towerCoverageFraction) / enemy.speed;

        totalWaveEhp += groupEhp;
        weightedExposureSum += groupEhp * exposureSec;
        waveBountyTotal += group.count * enemy.bounty;
      }

      const meanExposureSec = totalWaveEhp > 0 ? weightedExposureSum / totalWaveEhp : 0;
      const closureRatio =
        totalWaveEhp > 0
          ? (cumulativeCredits * (constants.refDpsPer100Credits / 100) * meanExposureSec) /
            totalWaveEhp
          : 0;

      const passed =
        closureRatio >= constants.closureRatioMin - 1e-9 &&
        closureRatio <= constants.closureRatioMax + 1e-9;

      if (!passed) {
        errors.push(
          `Map ${map.id} wave ${w.wave}: closure ratio R_w=${closureRatio.toFixed(3)} outside [${constants.closureRatioMin}, ${constants.closureRatioMax}] (G=${cumulativeCredits}, EHP=${totalWaveEhp.toFixed(1)}, exp=${meanExposureSec.toFixed(2)}s)`
        );
      }

      waveReports.push({
        wave: w.wave,
        activeRifts: [...activeRiftSet],
        cumulativeCredits,
        totalWaveEhp,
        meanExposureSec,
        closureRatio,
        passed
      });

      cumulativeCredits += waveBountyTotal + w.stipendCredits;
    }

    mapReports.push({
      mapId: map.id,
      rifts: riftReports,
      geysersReachable,
      techPodsReachable,
      waves: waveReports
    });
  }

  return {
    ok: errors.length === 0,
    errors,
    fusions: fusionReports,
    maps: mapReports
  };
}
