import type {
  BalanceConstants,
  GridCoord,
  MapDef,
  StructureDef,
  TerrainType
} from "./types.js";

export interface PowerNodeInput {
  entityId: number;
  cellX: number;
  cellY: number;
  powerRadius: number;
  activeSource: boolean;
}

export interface PowerSourceInfo {
  entityId: number | null; // null for Colony Core
  x: number;
  y: number;
  radius: number;
  isCore: boolean;
}

export interface PowerGridResult {
  poweredCells: boolean[][];
  poweredStructureIds: Set<number>;
  gridComponentByEntity: Map<number, number>;
  sources: PowerSourceInfo[];
  links: Array<[PowerSourceInfo, PowerSourceInfo]>;
}

export interface FlowFieldResult {
  dist: number[][];
  dirX: number[][];
  dirY: number[][];
}

export interface MigrationTrail {
  riftId: string;
  points: GridCoord[];
}

const CHAR_TO_TERRAIN: Record<string, TerrainType> = {
  ".": "FLOOR",
  "#": "MESA",
  R: "RIM",
  C: "CORE",
  S: "RIFT",
  G: "GEYSER",
  T: "TECH_POD"
};

export function getTerrain(map: MapDef, x: number, y: number): TerrainType {
  if (x < 0 || x >= map.width || y < 0 || y >= map.height) return "MESA";
  const ch = map.grid[y]?.[x];
  if (ch === undefined) return "MESA";
  return CHAR_TO_TERRAIN[ch] ?? "MESA";
}

export function isWalkableTerrain(terrain: TerrainType): boolean {
  return (
    terrain === "FLOOR" ||
    terrain === "CORE" ||
    terrain === "RIFT" ||
    terrain === "GEYSER" ||
    terrain === "TECH_POD"
  );
}

export function getCoreCenter(map: MapDef): { x: number; y: number } {
  if (map.coreCells.length === 0) {
    return { x: map.width / 2, y: map.height / 2 };
  }
  let sumX = 0;
  let sumY = 0;
  for (const c of map.coreCells) {
    sumX += c.x + 0.5;
    sumY += c.y + 0.5;
  }
  return {
    x: sumX / map.coreCells.length,
    y: sumY / map.coreCells.length
  };
}

export function cellInPowerRadius(
  cellX: number,
  cellY: number,
  sourceX: number,
  sourceY: number,
  radius: number
): boolean {
  const dx = cellX + 0.5 - sourceX;
  const dy = cellY + 0.5 - sourceY;
  return dx * dx + dy * dy <= radius * radius + 1e-6;
}

export function computePowerGrid(
  map: MapDef,
  constants: BalanceConstants,
  structures: PowerNodeInput[]
): PowerGridResult {
  const poweredCells: boolean[][] = Array.from({ length: map.height }, () =>
    Array.from({ length: map.width }, () => false)
  );
  const sorted = [...structures].sort((a, b) => a.entityId - b.entityId);
  const coreCenter = getCoreCenter(map);

  const coreSource: PowerSourceInfo = {
    entityId: null,
    x: coreCenter.x,
    y: coreCenter.y,
    radius: constants.corePowerRadius,
    isCore: true
  };

  const sources: PowerSourceInfo[] = [coreSource];
  const poweredStructureIds = new Set<number>();
  const gridComponentByEntity = new Map<number, number>();
  const visitedRelays = new Set<number>();
  const queue: PowerSourceInfo[] = [coreSource];
  const links: Array<[PowerSourceInfo, PowerSourceInfo]> = [];

  const relays = sorted.filter((s) => s.powerRadius > 0 && s.activeSource);

  let head = 0;
  while (head < queue.length) {
    const src = queue[head++];
    if (!src) continue;

    // Mark covered tiles
    for (let y = 0; y < map.height; y++) {
      const row = poweredCells[y];
      if (!row) continue;
      for (let x = 0; x < map.width; x++) {
        if (!row[x] && cellInPowerRadius(x, y, src.x, src.y, src.radius)) {
          row[x] = true;
        }
      }
    }

    // Chain to any active relay whose center lies inside src.radius
    for (const relay of relays) {
      if (visitedRelays.has(relay.entityId)) continue;
      if (cellInPowerRadius(relay.cellX, relay.cellY, src.x, src.y, src.radius)) {
        visitedRelays.add(relay.entityId);
        const relaySource: PowerSourceInfo = {
          entityId: relay.entityId,
          x: relay.cellX + 0.5,
          y: relay.cellY + 0.5,
          radius: relay.powerRadius,
          isCore: false
        };
        sources.push(relaySource);
        links.push([src, relaySource]);
        queue.push(relaySource);
      }
    }
  }

  for (const s of sorted) {
    const covered = poweredCells[s.cellY]?.[s.cellX] === true;
    const isConnectedRelay = visitedRelays.has(s.entityId);
    if (covered || isConnectedRelay) {
      poweredStructureIds.add(s.entityId);
      gridComponentByEntity.set(s.entityId, 1);
    } else {
      gridComponentByEntity.set(s.entityId, 0);
    }
  }

  return {
    poweredCells,
    poweredStructureIds,
    gridComponentByEntity,
    sources,
    links
  };
}

export function computeFlowField(
  map: MapDef,
  blockedCells: ReadonlySet<number>
): FlowFieldResult {
  const width = map.width;
  const height = map.height;
  const dist: number[][] = Array.from({ length: height }, () =>
    Array.from({ length: width }, () => -1)
  );
  const dirX: number[][] = Array.from({ length: height }, () =>
    Array.from({ length: width }, () => 0)
  );
  const dirY: number[][] = Array.from({ length: height }, () =>
    Array.from({ length: width }, () => 0)
  );

  const queue: Array<[number, number]> = [];
  for (const core of map.coreCells) {
    const row = dist[core.y];
    if (row && core.x >= 0 && core.x < width) {
      row[core.x] = 0;
      queue.push([core.x, core.y]);
    }
  }

  const dirs: ReadonlyArray<[number, number]> = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1]
  ];

  let head = 0;
  while (head < queue.length) {
    const curr = queue[head++];
    if (!curr) continue;
    const [cx, cy] = curr;
    const currDist = dist[cy]?.[cx] ?? -1;

    for (const [dx, dy] of dirs) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
      const dRow = dist[ny];
      if (!dRow || dRow[nx] !== -1) continue;
      const key = ny * width + nx;
      if (blockedCells.has(key)) continue;
      if (!isWalkableTerrain(getTerrain(map, nx, ny))) continue;
      dRow[nx] = currDist + 1;
      queue.push([nx, ny]);
    }
  }

  for (let y = 0; y < height; y++) {
    const dRow = dist[y];
    const xRow = dirX[y];
    const yRow = dirY[y];
    if (!dRow || !xRow || !yRow) continue;

    for (let x = 0; x < width; x++) {
      const here = dRow[x] ?? -1;
      if (here <= 0) continue;
      let bestDist = here;
      let bx = 0;
      let by = 0;
      for (const [dx, dy] of dirs) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
        const nd = dist[ny]?.[nx] ?? -1;
        if (nd >= 0 && nd < bestDist) {
          bestDist = nd;
          bx = dx;
          by = dy;
        }
      }
      xRow[x] = bx;
      yRow[x] = by;
    }
  }

  return { dist, dirX, dirY };
}

export function canPlaceWithoutBlocking(
  map: MapDef,
  blockedCells: ReadonlySet<number>,
  candidateX: number,
  candidateY: number,
  liveGroundEnemyCells: ReadonlyArray<GridCoord>
): boolean {
  for (const ec of liveGroundEnemyCells) {
    if (ec.x === candidateX && ec.y === candidateY) {
      return false;
    }
  }

  const nextBlocked = new Set<number>(blockedCells);
  nextBlocked.add(candidateY * map.width + candidateX);
  const flow = computeFlowField(map, nextBlocked);

  for (const rift of map.rifts) {
    if ((flow.dist[rift.y]?.[rift.x] ?? -1) < 0) {
      return false;
    }
  }

  for (const ec of liveGroundEnemyCells) {
    if ((flow.dist[ec.y]?.[ec.x] ?? -1) < 0) {
      return false;
    }
  }

  return true;
}

export function traceMigrationTrails(
  map: MapDef,
  flow: FlowFieldResult
): MigrationTrail[] {
  const trails: MigrationTrail[] = [];
  const maxSteps = map.width * map.height;

  for (const rift of map.rifts) {
    const points: GridCoord[] = [{ x: rift.x, y: rift.y }];
    let cx = rift.x;
    let cy = rift.y;
    const seen = new Set<number>([cy * map.width + cx]);

    for (let i = 0; i < maxSteps; i++) {
      const d = flow.dist[cy]?.[cx] ?? -1;
      if (d <= 0) break;
      const dx = flow.dirX[cy]?.[cx] ?? 0;
      const dy = flow.dirY[cy]?.[cx] ?? 0;
      if (dx === 0 && dy === 0) break;
      const nx = cx + dx;
      const ny = cy + dy;
      const key = ny * map.width + nx;
      if (seen.has(key)) break;
      seen.add(key);
      points.push({ x: nx, y: ny });
      cx = nx;
      cy = ny;
    }

    trails.push({ riftId: rift.id, points });
  }

  return trails;
}

export function canStructureSitOnTerrain(
  def: StructureDef,
  terrain: TerrainType
): boolean {
  if (terrain === "FLOOR") return def.placement.includes("FLOOR");
  if (terrain === "RIM") return def.placement.includes("RIM");
  if (terrain === "GEYSER") return def.placement.includes("GEYSER");
  return false;
}
