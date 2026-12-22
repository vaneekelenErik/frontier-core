import {
  canPlaceWithoutBlocking,
  canStructureSitOnTerrain,
  computeFlowField,
  computePowerGrid,
  getCoreCenter,
  getTerrain,
  isWalkableTerrain,
  traceMigrationTrails,
  type FlowFieldResult,
  type MigrationTrail,
  type PowerGridResult
} from "./grid.js";
import { hashSimSnapshot, Mulberry32 } from "./prng.js";
import type {
  BalanceConstants,
  Command,
  ContentPack,
  EnemyDef,
  EnemySnapshot,
  FusionRecipe,
  GridCoord,
  MapDef,
  RejectReason,
  RiftSnapshot,
  RunSave,
  SimEvent,
  SimSnapshot,
  StructureDef,
  StructureSnapshot,
  TargetPriority
} from "./types.js";
import { computeWaveEnemyHp } from "./validator.js";

type SimEventPayload<T = SimEvent> = T extends SimEvent ? Omit<T, "tick" | "seq"> : never;

export interface EconomyAudit {
  startingCredits: number;
  bounties: number;
  stipends: number;
  extractorIncome: number;
  techPodIncome: number;
  spent: number;
  refunds: number;
}

export interface FlowTelemetry {
  dist: number[][];
  trails: MigrationTrail[];
}

export interface SquadUnitState {
  id: number;
  parentEntityId: number;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  attackCooldown: number;
  respawnTimer: number;
  engagedEnemyId: number | null;
  engagedEnemyIds: number[];
}

export interface StructureEntity {
  entityId: number;
  structureId: string;
  cellX: number;
  cellY: number;
  hp: number;
  maxHp: number;
  shieldHp: number;
  maxShieldHp: number;
  investedCredits: number;
  powered: boolean;
  gridComponentId: number;
  priority: TargetPriority;
  fireCooldown: number;
  spinUpStacks: number;
  targetEnemyId: number | null;
  empDisabledTimer: number;
  fusingIntoId: string | null;
  fusionCompleteTick: number | null;
  rallyX: number | null;
  rallyY: number | null;
  extractorTimer: number;
  units: SquadUnitState[];
}

export interface EnemyEntity {
  entityId: number;
  enemyId: string;
  riftId: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  hp: number;
  maxHp: number;
  armor: number;
  armorShred: number;
  bounty: number;
  revealed: boolean;
  revealTimer: number;
  slowFactor: number;
  slowTimer: number;
  stunTimer: number;
  attackCooldown: number;
  empTriggered: boolean[];
  snapTargetX: number | null;
  snapTargetY: number | null;
  laneOffset: number;
  engagedUnitId: number | null;
  duelSlot: number;
}

interface ScheduledSpawn {
  spawnTick: number;
  riftId: string;
  enemyId: string;
  hpOverride?: number;
  xOverride?: number;
  yOverride?: number;
}

interface RiftRuntime {
  id: string;
  x: number;
  y: number;
  wakeWave: number;
  awake: boolean;
  triggeredEarly: boolean;
}

export interface EngineOptions {
  seed?: number;
  mapId?: string;
  startingCreditsOverride?: number;
}

export interface CombatEffectTelemetry {
  tick: number;
  kind: "SHOT" | "BEAM" | "SPLASH" | "CRYO" | "TESLA" | "EMP" | "FUSION" | "ARC";
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  radius?: number;
  colorHint?: string;
}

export class FrontierSimEngine {
  private readonly content: ContentPack;
  private readonly constants: BalanceConstants;
  private readonly map: MapDef;
  private readonly structuresById = new Map<string, StructureDef>();
  private readonly enemiesById = new Map<string, EnemyDef>();
  private readonly recipesByKey = new Map<string, FusionRecipe>();
  private readonly coreCenter: { x: number; y: number };
  private readonly fixedDt: number;
  private readonly seed: number;
  private readonly rng: Mulberry32;

  private currentTick = 0;
  private eventSeq = 0;
  private nextEntityId = 1;
  private nextUnitId = 1;

  private phase: SimSnapshot["phase"] = "PREP";
  private wave = 1;
  private credits = 0;
  private coreLives = 20;
  private maxCoreLives = 20;

  private readonly activePerks: string[] = [];
  private readonly pendingDraftOptions: string[] = [];
  private readonly claimedTechPods = new Set<string>();
  private readonly rifts = new Map<string, RiftRuntime>();
  private readonly structures = new Map<number, StructureEntity>();
  private readonly enemies = new Map<number, EnemyEntity>();
  private readonly commandQueue: Command[] = [];
  private readonly commandLog: Command[] = [];
  private readonly scheduledSpawns: ScheduledSpawn[] = [];
  private readonly recentEffects: CombatEffectTelemetry[] = [];

  private powerGrid: PowerGridResult;
  private flowField: FlowFieldResult;
  private migrationTrails: MigrationTrail[];
  private blockedCellSet = new Set<number>();

  private economy: EconomyAudit;
  private totalLeaks = 0;
  private arcLightningTimer = 0;
  private overdriveCharge = 0;
  private overdriveActiveTicks = 0;
  private blizzardActive = false;

  constructor(content: ContentPack, options: EngineOptions = {}) {
    this.content = content;
    this.constants = content.constants;
    this.fixedDt = 1 / this.constants.fixedHz;

    const targetMapId = options.mapId ?? content.maps[0]?.id;
    const foundMap = content.maps.find((m) => m.id === targetMapId);
    if (!foundMap) {
      throw new Error(`Unknown mapId: ${String(targetMapId)}`);
    }
    this.map = foundMap;
    this.coreCenter = getCoreCenter(this.map);

    for (const s of content.structures) {
      this.structuresById.set(s.id, s);
    }
    for (const e of content.enemies) {
      this.enemiesById.set(e.id, e);
    }
    for (const f of content.fusions) {
      const key = [f.inputA, f.inputB].sort().join("+");
      this.recipesByKey.set(key, f);
    }

    this.seed = (options.seed ?? 1337) >>> 0;
    this.rng = new Mulberry32(this.seed);

    this.credits = options.startingCreditsOverride ?? this.map.startingCredits;
    this.coreLives = this.map.coreLives;
    this.maxCoreLives = this.map.coreLives;

    this.economy = {
      startingCredits: this.credits,
      bounties: 0,
      stipends: 0,
      extractorIncome: 0,
      techPodIncome: 0,
      spent: 0,
      refunds: 0
    };

    for (const r of this.map.rifts) {
      this.rifts.set(r.id, {
        id: r.id,
        x: r.x,
        y: r.y,
        wakeWave: r.wakeWave,
        awake: r.wakeWave <= 1,
        triggeredEarly: false
      });
    }

    this.powerGrid = computePowerGrid(this.map, this.constants, []);
    this.blockedCellSet = new Set<number>();
    this.flowField = computeFlowField(this.map, this.blockedCellSet);
    this.migrationTrails = traceMigrationTrails(this.map, this.flowField);
  }

  getMap(): MapDef {
    return this.map;
  }

  getContent(): ContentPack {
    return this.content;
  }

  getEconomyAudit(): EconomyAudit {
    return { ...this.economy };
  }

  getTotalLeaks(): number {
    return this.totalLeaks;
  }

  getFlowTelemetry(): FlowTelemetry {
    return {
      dist: this.flowField.dist,
      trails: this.migrationTrails
    };
  }

  getPowerTelemetry(): PowerGridResult {
    return this.powerGrid;
  }

  getSquadUnits(): ReadonlyArray<SquadUnitState> {
    const list: SquadUnitState[] = [];
    const sorted = this.getSortedStructures();
    for (const s of sorted) {
      for (const u of s.units) {
        if (u.hp > 0) list.push(u);
      }
    }
    return list;
  }

  consumeEffects(): CombatEffectTelemetry[] {
    if (this.recentEffects.length === 0) return [];
    const out = this.recentEffects.slice();
    this.recentEffects.length = 0;
    return out;
  }

  findFusionRecipe(structureAId: string, structureBId: string): FusionRecipe | null {
    const key = [structureAId, structureBId].sort().join("+");
    return this.recipesByKey.get(key) ?? null;
  }

  enqueue(cmd: Command): void {
    this.commandQueue.push(cmd);
  }

  advance(ticks: number): SimEvent[] {
    const all: SimEvent[] = [];
    for (let i = 0; i < ticks; i++) {
      const ev = this.step();
      for (let j = 0; j < ev.length; j++) {
        const item = ev[j];
        if (item) all.push(item);
      }
      if (this.phase === "VICTORY" || this.phase === "DEFEAT") break;
    }
    return all;
  }

  snapshot(): Readonly<SimSnapshot> {
    const structures: StructureSnapshot[] = this.getSortedStructures().map((s) => ({
      entityId: s.entityId,
      structureId: s.structureId,
      cellX: s.cellX,
      cellY: s.cellY,
      hp: s.hp,
      maxHp: s.maxHp,
      powered: s.powered,
      priority: s.priority,
      gridComponentId: s.gridComponentId,
      fusingIntoId: s.fusingIntoId,
      fusionCompleteTick: s.fusionCompleteTick,
      rallyX: s.rallyX,
      rallyY: s.rallyY
    }));

    const enemies: EnemySnapshot[] = this.getSortedEnemies().map((e) => {
      const def = this.enemiesById.get(e.enemyId);
      return {
        entityId: e.entityId,
        enemyId: e.enemyId,
        domain: def?.domain ?? "GROUND",
        x: e.x,
        y: e.y,
        hp: e.hp,
        maxHp: e.maxHp,
        effectiveArmor: Math.max(0, e.armor - e.armorShred),
        revealed: e.revealed,
        slowFactor: e.slowFactor,
        riftId: e.riftId
      };
    });

    const rifts: RiftSnapshot[] = [...this.rifts.values()]
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map((r) => ({
        id: r.id,
        x: r.x,
        y: r.y,
        awake: r.awake,
        wakeWave: r.wakeWave,
        triggeredEarly: r.triggeredEarly
      }));

    return {
      tick: this.currentTick,
      seed: this.seed,
      simRngState: this.rng.getState(),
      mapId: this.map.id,
      phase: this.phase,
      wave: this.wave,
      totalWaves: this.map.waves.length,
      credits: this.credits,
      coreLives: this.coreLives,
      maxCoreLives: this.maxCoreLives,
      structures,
      enemies,
      rifts,
      activePerks: [...this.activePerks],
      pendingDraftOptions: [...this.pendingDraftOptions],
      overdriveCharge: this.overdriveCharge,
      overdriveActiveTicks: this.overdriveActiveTicks,
      blizzardActive: this.blizzardActive
    };
  }

  stateHash(): string {
    return hashSimSnapshot(this.snapshot());
  }

  serializeRunSave(): RunSave {
    return {
      saveVersion: 1,
      mapId: this.map.id,
      seed: this.seed,
      tick: this.currentTick,
      simRngState: this.rng.getState(),
      commandLog: this.commandLog.map((c) => ({ ...c })),
      stateHash: this.stateHash()
    };
  }

  static fromRunSave(
    content: ContentPack,
    save: RunSave,
    options: Omit<EngineOptions, "seed" | "mapId"> = {}
  ): FrontierSimEngine {
    const engine = new FrontierSimEngine(content, {
      ...options,
      seed: save.seed,
      mapId: save.mapId
    });
    for (const cmd of save.commandLog) {
      engine.enqueue({ ...cmd });
    }
    engine.advance(save.tick);
    const actualHash = engine.stateHash();
    if (actualHash !== save.stateHash) {
      throw new Error(
        `RunSave hash mismatch at tick ${save.tick}: expected ${save.stateHash}, got ${actualHash}`
      );
    }
    return engine;
  }

  step(): readonly SimEvent[] {
    const events: SimEvent[] = [];
    const emit = (ev: SimEventPayload): void => {
      events.push({
        ...ev,
        tick: this.currentTick,
        seq: this.eventSeq++
      } as SimEvent);
    };

    if (this.phase === "VICTORY" || this.phase === "DEFEAT") {
      this.commandQueue.length = 0;
      this.currentTick++;
      return events;
    }

    // ------------------------------------------------------------------
    // Phase 1: Drain Commands (tick <= currentTick)
    // ------------------------------------------------------------------
    this.drainCommands(emit);

    // ------------------------------------------------------------------
    // Phase 2: Fusions, EMP Recovery, Extractors & Wave Spawner
    // ------------------------------------------------------------------
    const stagedSpawns: ScheduledSpawn[] = [];
    let powerDirty = false;

    const sortedStructsPhase2 = this.getSortedStructures();
    for (const s of sortedStructsPhase2) {
      if (s.fusingIntoId !== null && s.fusionCompleteTick !== null && this.currentTick >= s.fusionCompleteTick) {
        const resultDef = this.structuresById.get(s.fusingIntoId);
        s.fusingIntoId = null;
        s.fusionCompleteTick = null;
        if (resultDef) {
          s.structureId = resultDef.id;
          s.maxHp = resultDef.maxHp;
          s.hp = resultDef.maxHp;
          s.maxShieldHp = resultDef.shieldHp ?? 0;
          s.shieldHp = resultDef.shieldHp ?? 0;
          s.fireCooldown = 0;
          s.spinUpStacks = 0;
          s.units = this.createSquadUnits(s, resultDef);
          powerDirty = true;
          emit({
            type: "FUSION_COMPLETED",
            entityId: s.entityId,
            structureId: resultDef.id,
            cellX: s.cellX,
            cellY: s.cellY
          });
          this.recentEffects.push({
            tick: this.currentTick,
            kind: "FUSION",
            fromX: s.cellX + 0.5,
            fromY: s.cellY + 0.5,
            toX: s.cellX + 0.5,
            toY: s.cellY + 0.5,
            radius: 2.2
          });
          // Perk: combat_weld_drones stuns nearby enemies
          if (this.hasPerk("COMBAT_WELD_DRONES")) {
            const dur = this.getPerkMagnitude("COMBAT_WELD_DRONES", 2.5);
            for (const e of this.getSortedEnemies()) {
              if (Math.hypot(e.x - (s.cellX + 0.5), e.y - (s.cellY + 0.5)) <= 3.0) {
                e.stunTimer = Math.max(e.stunTimer, dur);
              }
            }
          }
        }
      }

      if (s.empDisabledTimer > 0) {
        const recoverMult = this.hasPerk("CAPACITOR_RESERVES") ? 1.25 : 1.0;
        s.empDisabledTimer = Math.max(0, s.empDisabledTimer - this.fixedDt * recoverMult);
        if (s.empDisabledTimer === 0) {
          powerDirty = true;
        }
      }

      // Extractor combat credit trickle
      if (this.phase === "COMBAT" && s.powered) {
        const def = this.structuresById.get(s.structureId);
        if (def?.combatCreditIntervalSec && def.combatCreditAmount) {
          s.extractorTimer += this.fixedDt;
          if (s.extractorTimer >= def.combatCreditIntervalSec) {
            s.extractorTimer -= def.combatCreditIntervalSec;
            const bonusMult = this.hasPerk("OVERCLOCKED_EXTRACTORS")
              ? 1 + this.getPerkMagnitude("OVERCLOCKED_EXTRACTORS", 0.5)
              : 1.0;
            const amount = Math.round(def.combatCreditAmount * bonusMult);
            this.credits += amount;
            this.economy.extractorIncome += amount;
          }
        }
      }
    }

    if (powerDirty) {
      this.recomputePowerGrid(emit);
    }

    // Core Overdrive passive charge & active duration countdown
    if (this.overdriveActiveTicks > 0) {
      this.overdriveActiveTicks -= 1;
    } else if (this.phase === "COMBAT") {
      this.overdriveCharge = Math.min(100, this.overdriveCharge + 1.6 * this.fixedDt);
    }

    // Sector II (cryo_moon): deterministic blizzard cycle (18s calm, 6s blizzard)
    if (this.map.biome === "cryo_moon" && this.phase === "COMBAT") {
      const cycleTicks = 24 * this.constants.fixedHz;
      const blizzardStart = 18 * this.constants.fixedHz;
      this.blizzardActive = (this.currentTick % cycleTicks) >= blizzardStart;
    } else {
      this.blizzardActive = false;
    }

    // Drain due scheduled spawns
    for (let i = this.scheduledSpawns.length - 1; i >= 0; i--) {
      const sp = this.scheduledSpawns[i];
      if (sp && sp.spawnTick <= this.currentTick) {
        stagedSpawns.push(sp);
        this.scheduledSpawns.splice(i, 1);
      }
    }
    stagedSpawns.sort((a, b) => a.spawnTick - b.spawnTick || (a.riftId < b.riftId ? -1 : a.riftId > b.riftId ? 1 : 0));

    // ------------------------------------------------------------------
    // Phase 3: Movement, Squad Blockers & Boss EMP Roar
    // ------------------------------------------------------------------
    const stagedEnemyDamage = new Map<number, number>();
    const stagedStructureDamage = new Map<number, number>();
    const stagedLeaks: Array<{ entityId: number; lifeDamage: number }> = [];

    const addEnemyDmg = (id: number, dmg: number) => {
      if (dmg <= 0) return;
      stagedEnemyDamage.set(id, (stagedEnemyDamage.get(id) ?? 0) + dmg);
    };
    const addStructDmg = (id: number, dmg: number) => {
      if (dmg <= 0) return;
      stagedStructureDamage.set(id, (stagedStructureDamage.get(id) ?? 0) + dmg);
    };

    const sortedEnemies = this.getSortedEnemies();
    const sortedStructures = this.getSortedStructures();

    // Update squad units (respawn + dynamic intercept + duel positioning)
    const activeBlockers: Array<{
      unit: SquadUnitState;
      cap: number;
      parentDef: StructureDef | undefined;
    }> = [];
    const unitById = new Map<number, SquadUnitState>();

    for (const s of sortedStructures) {
      const def = this.structuresById.get(s.structureId);
      if (!def || s.units.length === 0) continue;
      const rallyX = s.rallyX ?? s.cellX + 0.5;
      const rallyY = s.rallyY ?? s.cellY + 0.5;
      const moveSpeed = def.moveSpeed ?? 2.2;
      const isGoliath = def.id === "goliath_siege_mech";
      const cap = isGoliath ? 3 : 2;
      const interceptLeash = isGoliath ? 2.8 : 2.1;
      const respawnSpeedMult = this.hasPerk("RAPID_DROP_BAYS") ? 1 / (1 - 0.35) : 1.0;

      for (let i = 0; i < s.units.length; i++) {
        const u = s.units[i];
        if (!u) continue;
        if (u.hp <= 0) {
          for (const eid of u.engagedEnemyIds) {
            const en = this.enemies.get(eid);
            if (en && en.engagedUnitId === u.id) en.engagedUnitId = null;
          }
          u.engagedEnemyIds.length = 0;
          u.engagedEnemyId = null;
          if (s.powered) {
            u.respawnTimer -= this.fixedDt * respawnSpeedMult;
            if (u.respawnTimer <= 0) {
              u.hp = u.maxHp;
              u.x = s.cellX + 0.5;
              u.y = s.cellY + 0.5;
              u.respawnTimer = 0;
            }
          }
          continue;
        }
        u.attackCooldown = Math.max(0, u.attackCooldown - this.fixedDt);

        // Prune dead or out-of-leash engaged enemies
        const kept: number[] = [];
        for (const eid of u.engagedEnemyIds) {
          const en = this.enemies.get(eid);
          const eDef = en ? this.enemiesById.get(en.enemyId) : undefined;
          if (!en || en.hp <= 0 || eDef?.domain !== "GROUND") {
            if (en && en.engagedUnitId === u.id) en.engagedUnitId = null;
            continue;
          }
          const dUnit = Math.hypot(en.x - u.x, en.y - u.y);
          const dRally = Math.hypot(en.x - rallyX, en.y - rallyY);
          if (dUnit > 1.35 || dRally > interceptLeash + 0.75) {
            if (en.engagedUnitId === u.id) en.engagedUnitId = null;
            continue;
          }
          en.duelSlot = kept.length;
          en.engagedUnitId = u.id;
          kept.push(eid);
        }
        u.engagedEnemyIds = kept;

        // Intercept closest unengaged ground enemies within leash up to block capacity
        while (u.engagedEnemyIds.length < cap) {
          let bestEnemy: EnemyEntity | null = null;
          let bestDist = 2.4;
          for (const en of sortedEnemies) {
            if (en.hp <= 0 || en.engagedUnitId !== null) continue;
            const eDef = this.enemiesById.get(en.enemyId);
            if (!eDef || eDef.domain !== "GROUND") continue;
            if (Math.hypot(en.x - rallyX, en.y - rallyY) > interceptLeash) continue;
            const dUnit = Math.hypot(en.x - u.x, en.y - u.y);
            if (dUnit < bestDist) {
              bestDist = dUnit;
              bestEnemy = en;
            }
          }
          if (!bestEnemy) break;
          bestEnemy.engagedUnitId = u.id;
          bestEnemy.duelSlot = u.engagedEnemyIds.length;
          bestEnemy.revealed = true;
          bestEnemy.revealTimer = Math.max(bestEnemy.revealTimer, 1.5);
          u.engagedEnemyIds.push(bestEnemy.entityId);
        }

        u.engagedEnemyId = u.engagedEnemyIds[0] ?? null;

        // Move toward primary engaged enemy or back to formation around rally point
        let goalX: number;
        let goalY: number;
        if (u.engagedEnemyIds.length > 0) {
          const pe = this.enemies.get(u.engagedEnemyIds[0]!);
          if (pe) {
            const dx = u.x - pe.x;
            const dy = u.y - pe.y;
            const d = Math.hypot(dx, dy) || 1;
            let rawX = pe.x + (dx / d) * 0.36;
            let rawY = pe.y + (dy / d) * 0.36;
            // Clamp to intercept leash around rally point
            const rx = rawX - rallyX;
            const ry = rawY - rallyY;
            const rd = Math.hypot(rx, ry);
            if (rd > interceptLeash) {
              rawX = rallyX + (rx / rd) * interceptLeash;
              rawY = rallyY + (ry / rd) * interceptLeash;
            }
            goalX = rawX;
            goalY = rawY;
          } else {
            goalX = rallyX;
            goalY = rallyY;
          }
        } else {
          const angle = (i / Math.max(1, s.units.length)) * Math.PI * 2;
          const offsetR = s.units.length > 1 ? 0.42 : 0;
          goalX = rallyX + Math.cos(angle) * offsetR;
          goalY = rallyY + Math.sin(angle) * offsetR;
        }

        const dist = Math.hypot(goalX - u.x, goalY - u.y);
        if (dist > 0.05) {
          const step = Math.min(dist, moveSpeed * this.fixedDt);
          const nx = u.x + ((goalX - u.x) / dist) * step;
          const ny = u.y + ((goalY - u.y) / dist) * step;
          if (this.isWalkablePoint(nx, ny)) {
            u.x = nx;
            u.y = ny;
          } else if (this.isWalkablePoint(nx, u.y)) {
            u.x = nx;
          } else if (this.isWalkablePoint(u.x, ny)) {
            u.y = ny;
          }
        }

        unitById.set(u.id, u);
        activeBlockers.push({ unit: u, cap, parentDef: def });
      }
    }

    // Regenerate Aegis shield domes slowly when powered
    if (this.phase === "COMBAT") {
      for (const s of sortedStructures) {
        if (s.powered && s.maxShieldHp > 0 && s.shieldHp < s.maxShieldHp) {
          s.shieldHp = Math.min(s.maxShieldHp, s.shieldHp + 8 * this.fixedDt);
        }
      }
    }

    // Enemy movement, duel surround positioning, flank bypass & valley dispersion
    let empDirty = false;
    for (const e of sortedEnemies) {
      const def = this.enemiesById.get(e.enemyId);
      if (!def) continue;

      // Status timers
      if (e.slowTimer > 0) {
        e.slowTimer = Math.max(0, e.slowTimer - this.fixedDt);
        if (e.slowTimer === 0) e.slowFactor = 0;
      }
      if (e.revealTimer > 0) {
        e.revealTimer = Math.max(0, e.revealTimer - this.fixedDt);
        if (e.revealTimer === 0 && def.traits.includes("BURROWED")) {
          e.revealed = false;
        }
      }
      if (e.stunTimer > 0) {
        e.stunTimer = Math.max(0, e.stunTimer - this.fixedDt);
        continue;
      }
      e.attackCooldown = Math.max(0, e.attackCooldown - this.fixedDt);

      // Boss EMP Roar check
      if (def.traits.includes("EMP_ROAR") && def.empRoarThresholds) {
        const ratio = e.hp / e.maxHp;
        for (let i = 0; i < def.empRoarThresholds.length; i++) {
          const thr = def.empRoarThresholds[i];
          if (thr !== undefined && !e.empTriggered[i] && ratio <= thr) {
            e.empTriggered[i] = true;
            const disableSec = def.empDisableDurationSec ?? 3.5;
            for (const s of sortedStructures) {
              // Flicker ONLY un-upgraded Tier-1 relay_pylon (Tesla Substation resists EMP!)
              if (s.structureId === "relay_pylon") {
                const d = Math.hypot(s.cellX + 0.5 - e.x, s.cellY + 0.5 - e.y);
                if (d <= 7.0) {
                  s.empDisabledTimer = Math.max(s.empDisabledTimer, disableSec);
                  empDirty = true;
                }
              }
            }
            this.recentEffects.push({
              tick: this.currentTick,
              kind: "EMP",
              fromX: e.x,
              fromY: e.y,
              toX: e.x,
              toY: e.y,
              radius: 7.0
            });
            const spawnId = def.empSpawnEnemyId;
            const spawnCount = def.empSpawnCount ?? 0;
            if (spawnId && spawnCount > 0) {
              const sDef = this.enemiesById.get(spawnId);
              if (sDef) {
                const hp = computeWaveEnemyHp(sDef, this.wave, this.constants);
                for (let k = 0; k < spawnCount; k++) {
                  const angle = (k / spawnCount) * Math.PI * 2;
                  stagedSpawns.push({
                    spawnTick: this.currentTick,
                    riftId: e.riftId,
                    enemyId: spawnId,
                    hpOverride: hp,
                    xOverride: e.x + Math.cos(angle) * 0.4,
                    yOverride: e.y + Math.sin(angle) * 0.4
                  });
                }
              }
            }
          }
        }
      }

      const speedMult = Math.max(0.25, 1 - e.slowFactor);
      const speed = def.speed * speedMult;

      // Case A: Engaged in melee duel with a squad unit (surround slots)
      if (def.domain === "GROUND" && e.engagedUnitId !== null) {
        const u = unitById.get(e.engagedUnitId);
        if (u && u.hp > 0) {
          e.revealed = true;
          e.revealTimer = Math.max(e.revealTimer, 1.5);
          const baseAng = Math.atan2(e.y - u.y, e.x - u.x);
          const slotOffset = e.duelSlot === 1 ? 1.15 : e.duelSlot === 2 ? -1.15 : 0;
          const slotAng = baseAng + slotOffset * (e.duelSlot === 0 ? 0 : 0.35);
          const slotX = u.x + Math.cos(slotAng) * 0.42;
          const slotY = u.y + Math.sin(slotAng) * 0.42;
          const sd = Math.hypot(slotX - e.x, slotY - e.y);
          if (sd > 0.04) {
            const st = Math.min(sd, speed * this.fixedDt);
            const nx = e.x + ((slotX - e.x) / sd) * st;
            const ny = e.y + ((slotY - e.y) / sd) * st;
            if (this.isWalkablePoint(nx, ny)) {
              e.x = nx;
              e.y = ny;
            }
          }
          if (Math.hypot(u.x - e.x, u.y - e.y) <= 0.68 && e.attackCooldown <= 0 && def.attackRate > 0) {
            e.attackCooldown = 1 / def.attackRate;
            const parent = this.structures.get(u.parentEntityId);
            const parentDef = parent ? this.structuresById.get(parent.structureId) : undefined;
            const uArmor = parentDef?.unitArmor ?? 0;
            const dmg = Math.max(1, def.attackDamage - uArmor);
            u.hp = Math.max(0, u.hp - dmg);
          }
          continue;
        } else {
          e.engagedUnitId = null;
        }
      }

      // Pylon-Hunter prioritizes exposed floor relay_pylon / extractor_rig within 5.5 cells
      if (def.traits.includes("PYLON_HUNTER")) {
        let bestTarget: StructureEntity | null = null;
        let bestDist = 5.5;
        for (const s of sortedStructures) {
          if (s.structureId !== "relay_pylon" && s.structureId !== "extractor_rig") continue;
          if (getTerrain(this.map, s.cellX, s.cellY) !== "FLOOR" && s.structureId !== "extractor_rig") {
            continue;
          }
          const d = Math.hypot(s.cellX + 0.5 - e.x, s.cellY + 0.5 - e.y);
          if (d < bestDist) {
            bestDist = d;
            bestTarget = s;
          }
        }
        if (bestTarget) {
          if (bestDist <= 1.05) {
            if (e.attackCooldown <= 0 && def.attackRate > 0) {
              e.attackCooldown = 1 / def.attackRate;
              addStructDmg(bestTarget.entityId, def.attackDamage);
            }
            continue;
          } else {
            const tx = bestTarget.cellX + 0.5;
            const ty = bestTarget.cellY + 0.5;
            const nx = (tx - e.x) / bestDist;
            const ny = (ty - e.y) / bestDist;
            const stepDist = Math.min(bestDist, speed * this.fixedDt);
            e.x += nx * stepDist;
            e.y += ny * stepDist;
            e.vx = nx;
            e.vy = ny;
            e.snapTargetX = null;
            e.snapTargetY = null;
            continue;
          }
        }
      }

      if (def.domain === "AIR") {
        const dx = this.coreCenter.x - e.x;
        const dy = this.coreCenter.y - e.y;
        const d = Math.hypot(dx, dy);
        if (d <= 0.85) {
          stagedLeaks.push({ entityId: e.entityId, lifeDamage: def.lifeDamage });
          continue;
        }
        const stepDist = Math.min(d, speed * this.fixedDt);
        e.vx = dx / d;
        e.vy = dy / d;
        e.x += e.vx * stepDist;
        e.y += e.vy * stepDist;
        continue;
      }

      // Case B: Unengaged ground flow-field movement with laneOffset dispersion
      let curDirX = 0;
      let curDirY = 0;
      let remaining = speed * this.fixedDt;
      for (let sub = 0; sub < 3 && remaining > 1e-6; sub++) {
        const cx = Math.max(0, Math.min(this.map.width - 1, Math.floor(e.x)));
        const cy = Math.max(0, Math.min(this.map.height - 1, Math.floor(e.y)));
        const cellDist = this.flowField.dist[cy]?.[cx] ?? -1;
        if (cellDist === 0 || getTerrain(this.map, cx, cy) === "CORE") {
          stagedLeaks.push({ entityId: e.entityId, lifeDamage: def.lifeDamage });
          break;
        }

        const dirX = this.flowField.dirX[cy]?.[cx] ?? 0;
        const dirY = this.flowField.dirY[cy]?.[cx] ?? 0;
        curDirX = dirX;
        curDirY = dirY;
        if (dirX === 0 && dirY === 0) {
          const fdx = this.coreCenter.x - e.x;
          const fdy = this.coreCenter.y - e.y;
          const fd = Math.hypot(fdx, fdy);
          if (fd <= 0.85) {
            stagedLeaks.push({ entityId: e.entityId, lifeDamage: def.lifeDamage });
            break;
          }
          e.vx = fdx / fd;
          e.vy = fdy / fd;
          curDirX = e.vx;
          curDirY = e.vy;
          const st = Math.min(remaining, fd);
          e.x += e.vx * st;
          e.y += e.vy * st;
          remaining -= st;
          continue;
        }

        // Apply lateral laneOffset if the shifted point stays walkable (snag-free in narrow throats)
        const perpX = -dirY;
        const perpY = dirX;
        const centerTX = cx + 0.5 + dirX;
        const centerTY = cy + 0.5 + dirY;
        const shiftedTX = centerTX + perpX * e.laneOffset;
        const shiftedTY = centerTY + perpY * e.laneOffset;
        const useShift = this.isWalkablePoint(shiftedTX, shiftedTY);
        const targetX = useShift ? shiftedTX : centerTX;
        const targetY = useShift ? shiftedTY : centerTY;

        const tx = targetX - e.x;
        const ty = targetY - e.y;
        const td = Math.hypot(tx, ty);
        if (td <= 1e-6) break;

        if (remaining >= td) {
          e.x = targetX;
          e.y = targetY;
          e.vx = dirX;
          e.vy = dirY;
          remaining -= td;
        } else {
          e.vx = tx / td;
          e.vy = ty / td;
          e.x += e.vx * remaining;
          e.y += e.vy * remaining;
          remaining = 0;
        }
      }

      // Purely perpendicular lateral flank bypass around full-capacity blockers + forward-safe separation
      let steerX = 0;
      let steerY = 0;
      const fLen = Math.hypot(curDirX, curDirY);
      for (const b of activeBlockers) {
        if (b.unit.engagedEnemyIds.length < b.cap) continue;
        const dx = e.x - b.unit.x;
        const dy = e.y - b.unit.y;
        const d = Math.hypot(dx, dy);
        if (d < 1.1 && d > 0.01) {
          const push = (1.1 - d) * 1.45 * speed * this.fixedDt;
          const perpX = fLen > 0.1 ? -curDirY / fLen : -dy / d;
          const perpY = fLen > 0.1 ? curDirX / fLen : dx / d;
          const sideDot = dx * perpX + dy * perpY;
          const sideSign =
            Math.abs(sideDot) > 0.02 ? Math.sign(sideDot) : e.entityId % 2 === 0 ? 1 : -1;
          steerX += perpX * sideSign * push;
          steerY += perpY * sideSign * push;
        }
      }

      let sepX = 0;
      let sepY = 0;
      for (const other of sortedEnemies) {
        if (other.entityId === e.entityId || other.engagedUnitId !== null) continue;
        const oDef = this.enemiesById.get(other.enemyId);
        if (!oDef || oDef.domain !== "GROUND") continue;
        const dx = e.x - other.x;
        const dy = e.y - other.y;
        const d = Math.hypot(dx, dy);
        if (d < 0.48 && d > 0.005) {
          const w = (0.48 - d) * 0.9 * this.fixedDt;
          sepX += (dx / d) * w;
          sepY += (dy / d) * w;
        }
      }
      if (fLen > 0.1) {
        const fx = curDirX / fLen;
        const fy = curDirY / fLen;
        const backDot = sepX * fx + sepY * fy;
        if (backDot < 0) {
          sepX -= backDot * fx;
          sepY -= backDot * fy;
        }
      }
      const sepLen = Math.hypot(sepX, sepY);
      const sepCap = 0.45 * speed * this.fixedDt;
      if (sepLen > sepCap && sepLen > 1e-6) {
        sepX = (sepX / sepLen) * sepCap;
        sepY = (sepY / sepLen) * sepCap;
      }
      steerX += sepX;
      steerY += sepY;

      if (Math.abs(steerX) > 1e-5 || Math.abs(steerY) > 1e-5) {
        if (this.isWalkablePoint(e.x + steerX, e.y + steerY)) {
          e.x += steerX;
          e.y += steerY;
        } else if (this.isWalkablePoint(e.x + steerX, e.y)) {
          e.x += steerX;
        } else if (this.isWalkablePoint(e.x, e.y + steerY)) {
          e.y += steerY;
        }
      }
    }

    if (empDirty) {
      this.recomputePowerGrid(emit);
    }

    // ------------------------------------------------------------------
    // Phase 4: 12 Hz Targeting & Passive Auras (Stealth Reveal, Tesla Boost, Arc Conduit)
    // ------------------------------------------------------------------
    const shouldRetarget = this.currentTick % this.constants.targetingStepTicks === 0;

    // Stealth reveal auras
    for (const s of sortedStructures) {
      if (!s.powered || s.fusingIntoId !== null) continue;
      const def = this.structuresById.get(s.structureId);
      if (!def?.revealsStealth) continue;
      const rad = this.getEffectiveRange(s, def);
      for (const e of sortedEnemies) {
        if (e.revealed) continue;
        if (Math.hypot(e.x - (s.cellX + 0.5), e.y - (s.cellY + 0.5)) <= rad) {
          e.revealed = true;
          e.revealTimer = Math.max(e.revealTimer, 1.0);
        }
      }
    }

    // Arc-Conduit Grid perk: lightning along connected power links
    if (this.phase === "COMBAT" && this.hasPerk("ARC_CONDUIT_GRID")) {
      this.arcLightningTimer += this.fixedDt;
      if (this.arcLightningTimer >= 1.25) {
        this.arcLightningTimer = 0;
        const arcDmg = this.getPerkMagnitude("ARC_CONDUIT_GRID", 12);
        for (const [src, dst] of this.powerGrid.links) {
          for (const e of sortedEnemies) {
            if (!e.revealed) continue;
            const d = pointToSegmentDistance(e.x, e.y, src.x, src.y, dst.x, dst.y);
            if (d <= 0.65) {
              addEnemyDmg(e.entityId, arcDmg);
              this.recentEffects.push({
                tick: this.currentTick,
                kind: "ARC",
                fromX: src.x,
                fromY: src.y,
                toX: dst.x,
                toY: dst.y
              });
            }
          }
        }
      }
    }

    // Tesla aura fire rate multiplier map
    const teslaBoosted = new Set<number>();
    for (const s of sortedStructures) {
      if (!s.powered || s.fusingIntoId !== null) continue;
      const def = this.structuresById.get(s.structureId);
      if (!def?.auraFireRateBonus || !def.powerRadius) continue;
      for (const other of sortedStructures) {
        if (other.entityId === s.entityId) continue;
        const d = Math.hypot(other.cellX - s.cellX, other.cellY - s.cellY);
        if (d <= def.powerRadius) {
          teslaBoosted.add(other.entityId);
        }
      }
    }

    // ------------------------------------------------------------------
    // Phase 5: Combat Resolution & Damage Staging
    // ------------------------------------------------------------------
    for (const s of sortedStructures) {
      if (!s.powered || s.fusingIntoId !== null || s.empDisabledTimer > 0) continue;
      const def = this.structuresById.get(s.structureId);
      if (!def) continue;

      // Squad unit attacks
      if (s.units.length > 0 && def.damage && def.fireRate) {
        const range = def.range ?? 2.0;
        const rateMult =
          (teslaBoosted.has(s.entityId) ? 1.2 : 1.0) *
          (this.overdriveActiveTicks > 0 ? 1.35 : 1.0) *
          this.getCryoThermalMultiplier(s);
        for (const u of s.units) {
          if (u.hp <= 0 || u.attackCooldown > 0) continue;
          const target = this.pickTargetFromPoint(
            u.x,
            u.y,
            range,
            0,
            def.targetDomains ?? ["GROUND"],
            s.priority,
            sortedEnemies,
            u.engagedEnemyId
          );
          if (!target) continue;
          u.attackCooldown = 1 / (def.fireRate * rateMult);
          const dmg = this.computeFlatArmorDamage(def.damage, target, 0);
          addEnemyDmg(target.entityId, dmg);
          this.recentEffects.push({
            tick: this.currentTick,
            kind: "SHOT",
            fromX: u.x,
            fromY: u.y,
            toX: target.x,
            toY: target.y
          });
          if (def.splashRadius) {
            for (const other of sortedEnemies) {
              if (other.entityId === target.entityId) continue;
              if (Math.hypot(other.x - target.x, other.y - target.y) <= def.splashRadius) {
                addEnemyDmg(other.entityId, this.computeFlatArmorDamage(def.damage * 0.7, other, 0));
              }
            }
          }
          if (def.slowFactor) {
            target.slowFactor = Math.max(target.slowFactor, def.slowFactor);
            target.slowTimer = Math.max(target.slowTimer, 1.5);
          }
          emit({
            type: "DAMAGE_DEALT",
            sourceId: s.entityId,
            targetId: target.entityId,
            amount: dmg,
            isSplash: false
          });
        }
        continue;
      }

      // Turret / Substation weapons
      if (!def.damage || !def.fireRate || !def.range) continue;
      const sx = s.cellX + 0.5;
      const sy = s.cellY + 0.5;
      const range = this.getEffectiveRange(s, def);
      const minRange = def.minRange ?? 0;
      const domains = def.targetDomains ?? ["GROUND"];

      const currentTargetValid =
        s.targetEnemyId !== null &&
        this.isEnemyEligible(this.enemies.get(s.targetEnemyId), sx, sy, range, minRange, domains);

      if (shouldRetarget || !currentTargetValid) {
        const next = this.pickTargetFromPoint(
          sx,
          sy,
          range,
          minRange,
          domains,
          s.priority,
          sortedEnemies,
          null
        );
        s.targetEnemyId = next ? next.entityId : null;
      }

      s.fireCooldown = Math.max(0, s.fireCooldown - this.fixedDt);
      if (s.targetEnemyId === null) {
        s.spinUpStacks = Math.max(0, s.spinUpStacks - this.fixedDt * 2);
        continue;
      }
      if (s.fireCooldown > 0) continue;

      const target = this.enemies.get(s.targetEnemyId);
      if (!target) continue;

      const teslaMult = teslaBoosted.has(s.entityId) ? 1.2 : 1.0;
      const overdriveMult = this.overdriveActiveTicks > 0 ? 1.35 : 1.0;
      const thermalMult = this.getCryoThermalMultiplier(s);
      const spinMult = def.spinUpMaxBonus
        ? 1 + Math.min(def.spinUpMaxBonus, s.spinUpStacks * 0.05)
        : 1.0;
      s.fireCooldown = 1 / (def.fireRate * teslaMult * spinMult * overdriveMult * thermalMult);
      if (def.spinUpMaxBonus) {
        s.spinUpStacks = Math.min(6, s.spinUpStacks + 1);
      }

      const projectiles = def.projectileCount ?? 1;
      const pierceRatio = def.armorPierceRatio ?? 0;

      if (def.pierceLine) {
        // Prism Rail-Spire: zero-whiff line pierce with hitPerpWidth > triggerPerpWidth
        const dx = target.x - sx;
        const dy = target.y - sy;
        const len = Math.hypot(dx, dy) || 1;
        const endX = sx + (dx / len) * range;
        const endY = sy + (dy / len) * range;
        const hitWidth = def.hitPerpWidth ?? 0.52;
        for (const e of sortedEnemies) {
          const eDef = this.enemiesById.get(e.enemyId);
          if (!eDef || !domains.includes(eDef.domain)) continue;
          const d = pointToSegmentDistance(e.x, e.y, sx, sy, endX, endY);
          if (d <= hitWidth) {
            e.revealed = true;
            e.revealTimer = Math.max(e.revealTimer, 2.0);
            const dmg = this.computeFlatArmorDamage(def.damage, e, pierceRatio);
            addEnemyDmg(e.entityId, dmg);
            emit({
              type: "DAMAGE_DEALT",
              sourceId: s.entityId,
              targetId: e.entityId,
              amount: dmg,
              isSplash: false
            });
          }
        }
        this.recentEffects.push({
          tick: this.currentTick,
          kind: "BEAM",
          fromX: sx,
          fromY: sy,
          toX: endX,
          toY: endY
        });
      } else if (def.splashRadius) {
        // Artillery / Flak Salvo cluster splash
        const splashDmgBase = def.damage * projectiles;
        const impactX = target.x;
        const impactY = target.y;
        for (const e of sortedEnemies) {
          const eDef = this.enemiesById.get(e.enemyId);
          if (!eDef || !domains.includes(eDef.domain)) continue;
          const d = Math.hypot(e.x - impactX, e.y - impactY);
          if (d <= def.splashRadius) {
            if (def.armorShatter) {
              e.armorShred = Math.min(e.armor, e.armorShred + def.armorShatter);
            }
            if (def.knockback && eDef.domain === "GROUND") {
              e.x += (e.x - impactX) * 0.08 * def.knockback;
              e.y += (e.y - impactY) * 0.08 * def.knockback;
            }
            const falloff = e.entityId === target.entityId ? 1.0 : 0.75;
            const dmg = this.computeFlatArmorDamage(splashDmgBase * falloff, e, pierceRatio);
            addEnemyDmg(e.entityId, dmg);
            emit({
              type: "DAMAGE_DEALT",
              sourceId: s.entityId,
              targetId: e.entityId,
              amount: dmg,
              isSplash: e.entityId !== target.entityId
            });
          }
        }
        this.recentEffects.push({
          tick: this.currentTick,
          kind: "SPLASH",
          fromX: sx,
          fromY: sy,
          toX: impactX,
          toY: impactY,
          radius: def.splashRadius
        });
      } else if (def.slowFactor) {
        // Cryo-Grav Emitter: AoE pulse slow + pull + reveal
        for (const e of sortedEnemies) {
          const eDef = this.enemiesById.get(e.enemyId);
          if (!eDef || !domains.includes(eDef.domain)) continue;
          const d = Math.hypot(e.x - sx, e.y - sy);
          if (d <= range) {
            e.slowFactor = Math.max(e.slowFactor, def.slowFactor);
            e.slowTimer = Math.max(e.slowTimer, def.slowDurationSec ?? 2.0);
            if (def.revealsStealth) {
              e.revealed = true;
              e.revealTimer = Math.max(e.revealTimer, 2.0);
            }
            if (def.pullStrength && d > 0.4) {
              const pull = Math.min(0.18 * def.pullStrength, d - 0.35);
              e.x -= ((e.x - sx) / d) * pull;
              e.y -= ((e.y - sy) / d) * pull;
            }
            const dmg = this.computeFlatArmorDamage(def.damage, e, pierceRatio);
            addEnemyDmg(e.entityId, dmg);
          }
        }
        this.recentEffects.push({
          tick: this.currentTick,
          kind: "CRYO",
          fromX: sx,
          fromY: sy,
          toX: sx,
          toY: sy,
          radius: range
        });
      } else {
        // Direct rapid kinetic or Tesla shock
        const dmg = this.computeFlatArmorDamage(def.damage * projectiles, target, pierceRatio);
        addEnemyDmg(target.entityId, dmg);
        emit({
          type: "DAMAGE_DEALT",
          sourceId: s.entityId,
          targetId: target.entityId,
          amount: dmg,
          isSplash: false
        });
        this.recentEffects.push({
          tick: this.currentTick,
          kind: def.id === "tesla_substation" ? "TESLA" : "SHOT",
          fromX: sx,
          fromY: sy,
          toX: target.x,
          toY: target.y
        });
      }
    }

    // ------------------------------------------------------------------
    // Phase 6: Deferred world.sync()
    // ------------------------------------------------------------------
    // 6a. Commit spawns
    for (const sp of stagedSpawns) {
      const def = this.enemiesById.get(sp.enemyId);
      const rift = this.rifts.get(sp.riftId);
      if (!def || !rift) continue;
      const eid = this.nextEntityId++;
      const hp = sp.hpOverride ?? computeWaveEnemyHp(def, this.wave, this.constants);
      const jitterX = (this.rng.nextFloat() - 0.5) * 0.25;
      const jitterY = (this.rng.nextFloat() - 0.5) * 0.25;
      const x = sp.xOverride ?? rift.x + 0.5 + jitterX;
      const y = sp.yOverride ?? rift.y + 0.5 + jitterY;
      const laneOffset = (this.rng.nextFloat() * 2 - 1) * 0.28;
      this.enemies.set(eid, {
        entityId: eid,
        enemyId: def.id,
        riftId: rift.id,
        x,
        y,
        vx: 1,
        vy: 0,
        hp,
        maxHp: hp,
        armor: def.armor,
        armorShred: 0,
        bounty: def.bounty,
        revealed: !def.traits.includes("BURROWED"),
        revealTimer: 0,
        slowFactor: 0,
        slowTimer: 0,
        stunTimer: 0,
        attackCooldown: 0,
        empTriggered: [],
        snapTargetX: null,
        snapTargetY: null,
        laneOffset,
        engagedUnitId: null,
        duelSlot: 0
      });
      emit({
        type: "ENEMY_SPAWNED",
        entityId: eid,
        enemyId: def.id,
        riftId: rift.id
      });
    }

    // 6b. Commit enemy damage (single bounty award when prevHp > 0 && nextHp <= 0)
    const enemyDmgIds = [...stagedEnemyDamage.keys()].sort((a, b) => a - b);
    for (const eid of enemyDmgIds) {
      const e = this.enemies.get(eid);
      if (!e) continue;
      const dmg = stagedEnemyDamage.get(eid) ?? 0;
      const prevHp = e.hp;
      const nextHp = prevHp - dmg;
      e.hp = Math.max(0, nextHp);
      if (prevHp > 0 && nextHp <= 0) {
        this.credits += e.bounty;
        this.economy.bounties += e.bounty;
        emit({
          type: "ENEMY_KILLED",
          entityId: e.entityId,
          bounty: e.bounty,
          x: e.x,
          y: e.y
        });
        this.enemies.delete(e.entityId);
      }
    }

    // 6c. Commit structure damage (respecting Aegis shield dome & Brownout armor)
    const structDmgIds = [...stagedStructureDamage.keys()].sort((a, b) => a - b);
    let structureDestroyed = false;
    for (const sid of structDmgIds) {
      const s = this.structures.get(sid);
      if (!s) continue;
      let rawDmg = stagedStructureDamage.get(sid) ?? 0;

      // Brownout penalty: unpowered structures take amplified damage (1 / brownoutArmorMultiplier)
      if (!s.powered) {
        const armorMult = this.hasPerk("CAPACITOR_RESERVES")
          ? this.getPerkMagnitude("CAPACITOR_RESERVES", 0.8)
          : this.constants.brownoutArmorMultiplier;
        rawDmg = rawDmg / Math.max(0.1, armorMult);
      }

      // Check covering Aegis shield dome
      for (const other of this.getSortedStructures()) {
        if (!other.powered || other.shieldHp <= 0) continue;
        const oDef = this.structuresById.get(other.structureId);
        if (!oDef?.shieldDomeRadius) continue;
        const d = Math.hypot(other.cellX - s.cellX, other.cellY - s.cellY);
        if (d <= oDef.shieldDomeRadius) {
          const absorbed = Math.min(other.shieldHp, rawDmg);
          other.shieldHp -= absorbed;
          rawDmg -= absorbed;
          if (rawDmg <= 0) break;
        }
      }

      if (rawDmg <= 0) continue;
      s.hp -= rawDmg;
      if (s.hp <= 0) {
        const sDef = this.structuresById.get(s.structureId);
        if (sDef?.id === "extractor_rig" && this.hasPerk("OVERCLOCKED_EXTRACTORS")) {
          // Overclocked Extractors detonate on destruction
          for (const e of this.getSortedEnemies()) {
            if (Math.hypot(e.x - (s.cellX + 0.5), e.y - (s.cellY + 0.5)) <= 2.5) {
              e.hp -= 65;
              if (e.hp <= 0) {
                this.credits += e.bounty;
                this.economy.bounties += e.bounty;
                emit({
                  type: "ENEMY_KILLED",
                  entityId: e.entityId,
                  bounty: e.bounty,
                  x: e.x,
                  y: e.y
                });
                this.enemies.delete(e.entityId);
              }
            }
          }
        }
        emit({
          type: "STRUCTURE_DESTROYED",
          entityId: s.entityId,
          cellX: s.cellX,
          cellY: s.cellY
        });
        this.structures.delete(s.entityId);
        structureDestroyed = true;
      }
    }

    if (structureDestroyed) {
      this.recomputePowerGrid(emit);
      this.recomputeFlowField();
    }

    // 6d. Commit leaks
    for (const leak of stagedLeaks) {
      if (!this.enemies.has(leak.entityId)) continue;
      this.enemies.delete(leak.entityId);
      this.coreLives = Math.max(0, this.coreLives - leak.lifeDamage);
      this.totalLeaks += leak.lifeDamage;
      emit({
        type: "ENEMY_LEAKED",
        entityId: leak.entityId,
        lifeDamage: leak.lifeDamage
      });
    }

    // 6e. Evaluate Defeat / Wave Clear / Draft / Victory
    if (this.coreLives <= 0) {
      this.phase = "DEFEAT";
      emit({
        type: "MATCH_ENDED",
        outcome: "DEFEAT",
        starsEarned: 0
      });
    } else if (
      this.phase === "COMBAT" &&
      this.scheduledSpawns.length === 0 &&
      this.enemies.size === 0
    ) {
      const waveDef = this.map.waves.find((w) => w.wave === this.wave);
      let stipend = waveDef?.stipendCredits ?? 0;

      // Powered Extractor Rig wave bonus
      const extractorMult = this.hasPerk("OVERCLOCKED_EXTRACTORS")
        ? 1 + this.getPerkMagnitude("OVERCLOCKED_EXTRACTORS", 0.5)
        : 1.0;
      for (const s of this.getSortedStructures()) {
        if (!s.powered) continue;
        const sDef = this.structuresById.get(s.structureId);
        if (sDef?.waveBonusCredits) {
          const bonus = Math.round(sDef.waveBonusCredits * extractorMult);
          this.credits += bonus;
          this.economy.extractorIncome += bonus;
        }
      }

      this.credits += stipend;
      this.economy.stipends += stipend;
      emit({
        type: "WAVE_CLEARED",
        wave: this.wave,
        stipendCredits: stipend
      });

      if (this.wave >= this.map.waves.length) {
        this.phase = "VICTORY";
        const ratio = this.coreLives / this.maxCoreLives;
        const stars: 1 | 2 | 3 = ratio >= 0.9 ? 3 : ratio >= 0.5 ? 2 : 1;
        emit({
          type: "MATCH_ENDED",
          outcome: "VICTORY",
          starsEarned: stars
        });
      } else {
        const clearedWave = this.wave;
        this.wave += 1;
        this.wakeRiftsForWave(this.wave, emit);

        if (this.map.techDraftWaves.includes(clearedWave)) {
          this.populateDraftOptions();
          this.phase = this.pendingDraftOptions.length > 0 ? "DRAFT" : "PREP";
        } else {
          this.phase = "PREP";
        }
      }
    }

    // ------------------------------------------------------------------
    // Phase 7: Tick Advance & Flush
    // ------------------------------------------------------------------
    if (this.recentEffects.length > 512) {
      this.recentEffects.splice(0, this.recentEffects.length - 256);
    }
    this.currentTick++;
    return events;
  }

  private drainCommands(emit: (ev: SimEventPayload) => void): void {
    const remaining: Command[] = [];
    const due: Command[] = [];
    for (const cmd of this.commandQueue) {
      if (cmd.tick <= this.currentTick) {
        due.push(cmd);
      } else {
        remaining.push(cmd);
      }
    }
    this.commandQueue.length = 0;
    this.commandQueue.push(...remaining);

    for (const cmd of due) {
      this.commandLog.push({ ...cmd });
      this.executeCommand(cmd, emit);
    }
  }

  private executeCommand(
    cmd: Command,
    emit: (ev: SimEventPayload) => void
  ): void {
    const reject = (reason: RejectReason) => {
      emit({
        type: "COMMAND_REJECTED",
        commandType: cmd.type,
        reason
      });
    };

    switch (cmd.type) {
      case "PLACE_STRUCTURE": {
        const def = this.structuresById.get(cmd.structureId);
        if (!def || def.tier !== 1) return reject("INVALID_ID");
        if (
          cmd.cellX < 0 ||
          cmd.cellX >= this.map.width ||
          cmd.cellY < 0 ||
          cmd.cellY >= this.map.height
        ) {
          return reject("INVALID_TERRAIN");
        }
        const terrain = getTerrain(this.map, cmd.cellX, cmd.cellY);
        if (!canStructureSitOnTerrain(def, terrain)) {
          return reject("INVALID_TERRAIN");
        }
        if (this.getStructureAt(cmd.cellX, cmd.cellY) !== null) {
          return reject("CELL_OCCUPIED");
        }
        if (this.powerGrid.poweredCells[cmd.cellY]?.[cmd.cellX] !== true) {
          return reject("UNPOWERED_TILE");
        }
        if (this.credits < def.cost) {
          return reject("INSUFFICIENT_CREDITS");
        }

        // BFS anti-blocking guard for canyon-floor structures
        if (terrain === "FLOOR" || terrain === "GEYSER") {
          const enemyCells = this.getLiveGroundEnemyCells();
          if (
            !canPlaceWithoutBlocking(
              this.map,
              this.getBlockedFloorCells(),
              cmd.cellX,
              cmd.cellY,
              enemyCells
            )
          ) {
            return reject("BLOCKS_PATH");
          }
        }

        this.credits -= def.cost;
        this.economy.spent += def.cost;
        const eid = this.nextEntityId++;
        const entity: StructureEntity = {
          entityId: eid,
          structureId: def.id,
          cellX: cmd.cellX,
          cellY: cmd.cellY,
          hp: def.maxHp,
          maxHp: def.maxHp,
          shieldHp: def.shieldHp ?? 0,
          maxShieldHp: def.shieldHp ?? 0,
          investedCredits: def.cost,
          powered: true,
          gridComponentId: 1,
          priority: "FIRST",
          fireCooldown: 0,
          spinUpStacks: 0,
          targetEnemyId: null,
          empDisabledTimer: 0,
          fusingIntoId: null,
          fusionCompleteTick: null,
          rallyX: def.squadCount ? cmd.cellX + 0.5 : null,
          rallyY: def.squadCount ? cmd.cellY + 0.5 : null,
          extractorTimer: 0,
          units: []
        };
        entity.units = this.createSquadUnits(entity, def);
        this.structures.set(eid, entity);

        this.recomputePowerGrid(emit);
        this.recomputeFlowField();

        // Check Ancient Tech Pod claim when newly powered
        for (const pod of this.map.techPods) {
          if (this.claimedTechPods.has(pod.id)) continue;
          if (this.powerGrid.poweredCells[pod.y]?.[pod.x] === true) {
            this.claimedTechPods.add(pod.id);
            this.credits += pod.creditBonus;
            this.economy.techPodIncome += pod.creditBonus;
          }
        }

        // Extractor Rig seismic drilling wakes linked dormant Rift early!
        if (def.id === "extractor_rig") {
          const geyser = this.map.geysers.find(
            (g) => g.x === cmd.cellX && g.y === cmd.cellY
          );
          if (geyser) {
            const rift = this.rifts.get(geyser.linkedRiftId);
            if (rift && !rift.awake) {
              rift.wakeWave = Math.max(
                this.wave,
                rift.wakeWave - geyser.earlyWakeDeltaWaves
              );
              if (rift.wakeWave <= this.wave) {
                rift.awake = true;
                rift.triggeredEarly = true;
                emit({
                  type: "RIFT_AWAKENED",
                  riftId: rift.id,
                  wave: this.wave,
                  early: true
                });
              }
            }
          }
        }

        emit({
          type: "STRUCTURE_PLACED",
          entityId: eid,
          structureId: def.id,
          cellX: cmd.cellX,
          cellY: cmd.cellY
        });
        return;
      }

      case "FUSE_STRUCTURES": {
        const src = this.structures.get(cmd.sourceEntityId);
        const dst = this.structures.get(cmd.targetEntityId);
        if (!src || !dst || src.entityId === dst.entityId) {
          return reject("INVALID_ID");
        }
        if (src.fusingIntoId !== null || dst.fusingIntoId !== null) {
          return reject("COOLDOWN");
        }
        if (
          !src.powered ||
          !dst.powered ||
          src.gridComponentId !== 1 ||
          dst.gridComponentId !== 1
        ) {
          return reject("NOT_CONNECTED_GRID");
        }
        const recipe = this.findFusionRecipe(src.structureId, dst.structureId);
        if (!recipe) {
          return reject("INVALID_FUSION");
        }
        const resultDef = this.structuresById.get(recipe.resultId);
        if (!resultDef) {
          return reject("INVALID_ID");
        }
        const dstTerrain = getTerrain(this.map, dst.cellX, dst.cellY);
        if (!canStructureSitOnTerrain(resultDef, dstTerrain)) {
          return reject("INVALID_TERRAIN");
        }

        // Zero merge fee: combine invested credits onto target tile, remove source
        dst.investedCredits += src.investedCredits;
        dst.fusingIntoId = resultDef.id;
        const mergeTicks = Math.max(
          1,
          Math.round(this.constants.fusionDurationSec * this.constants.fixedHz)
        );
        dst.fusionCompleteTick = this.currentTick + mergeTicks;

        this.structures.delete(src.entityId);
        this.recomputePowerGrid(emit);
        this.recomputeFlowField();

        emit({
          type: "FUSION_STARTED",
          sourceEntityId: src.entityId,
          targetEntityId: dst.entityId,
          resultStructureId: resultDef.id,
          completeTick: dst.fusionCompleteTick
        });
        return;
      }

      case "SELL_STRUCTURE": {
        const s = this.structures.get(cmd.entityId);
        if (!s) return reject("INVALID_ID");
        const ratio =
          this.phase === "PREP"
            ? this.constants.sellRefundPrepRatio
            : this.constants.sellRefundCombatRatio;
        const refund = Math.round(s.investedCredits * ratio);
        this.credits += refund;
        this.economy.refunds += refund;
        this.structures.delete(s.entityId);
        this.recomputePowerGrid(emit);
        this.recomputeFlowField();
        emit({
          type: "STRUCTURE_SOLD",
          entityId: s.entityId,
          refundCredits: refund
        });
        return;
      }

      case "SET_PRIORITY": {
        const s = this.structures.get(cmd.entityId);
        if (!s) return reject("INVALID_ID");
        s.priority = cmd.priority;
        return;
      }

      case "RALLY_UNIT": {
        const s = this.structures.get(cmd.entityId);
        if (!s) return reject("INVALID_ID");
        const def = this.structuresById.get(s.structureId);
        if (!def?.squadCount) return reject("INVALID_ID");
        const clampedX = Math.max(0.5, Math.min(this.map.width - 0.5, cmd.worldX));
        const clampedY = Math.max(0.5, Math.min(this.map.height - 0.5, cmd.worldY));
        if (def.rallyAnywhere) {
          s.rallyX = clampedX;
          s.rallyY = clampedY;
        } else {
          // Local squad tether around drop pod
          const maxTether = 3.5;
          const dx = clampedX - (s.cellX + 0.5);
          const dy = clampedY - (s.cellY + 0.5);
          const d = Math.hypot(dx, dy);
          if (d > maxTether) {
            s.rallyX = s.cellX + 0.5 + (dx / d) * maxTether;
            s.rallyY = s.cellY + 0.5 + (dy / d) * maxTether;
          } else {
            s.rallyX = clampedX;
            s.rallyY = clampedY;
          }
        }
        return;
      }

      case "TRIGGER_RIFT_EARLY": {
        const rift = this.rifts.get(cmd.riftId);
        if (!rift) return reject("INVALID_ID");
        if (this.phase !== "PREP" && this.phase !== "COMBAT") return reject("COOLDOWN");
        if (!rift.awake) {
          rift.awake = true;
          rift.triggeredEarly = true;
          rift.wakeWave = this.wave;
          emit({
            type: "RIFT_AWAKENED",
            riftId: rift.id,
            wave: this.wave,
            early: true
          });
        }
        const waveDef = this.map.waves.find((w) => w.wave === this.wave);
        if (waveDef && this.phase === "PREP") {
          const bonus = Math.round(
            waveDef.stipendCredits * this.constants.thumperBonusCreditRatio
          );
          this.credits += bonus;
          this.economy.stipends += bonus;
          this.overdriveCharge = Math.min(100, this.overdriveCharge + 25);
          this.startWaveInternal(emit);
        }
        return;
      }

      case "CAST_OVERDRIVE": {
        if (this.overdriveCharge < 100) return reject("COOLDOWN");
        this.overdriveCharge = 0;
        const durationSec = 6;
        this.overdriveActiveTicks = durationSec * this.constants.fixedHz;
        let clearedEmp = false;
        for (const s of this.getSortedStructures()) {
          if (s.empDisabledTimer > 0) {
            s.empDisabledTimer = 0;
            clearedEmp = true;
          }
        }
        if (clearedEmp) {
          this.recomputePowerGrid(emit);
        }
        this.recentEffects.push({
          tick: this.currentTick,
          kind: "FUSION",
          fromX: this.coreCenter.x,
          fromY: this.coreCenter.y,
          toX: this.coreCenter.x,
          toY: this.coreCenter.y,
          radius: 16.0
        });
        emit({ type: "OVERDRIVE_ACTIVATED", durationSec });
        return;
      }

      case "PICK_TECH_PERK": {
        if (this.phase !== "DRAFT") return reject("COOLDOWN");
        if (!this.pendingDraftOptions.includes(cmd.perkId)) {
          return reject("INVALID_ID");
        }
        this.activePerks.push(cmd.perkId);
        this.pendingDraftOptions.length = 0;
        this.phase = "PREP";
        emit({ type: "TECH_PERK_PICKED", perkId: cmd.perkId });
        return;
      }

      case "START_WAVE": {
        if (this.phase !== "PREP") return reject("COOLDOWN");
        this.startWaveInternal(emit);
        return;
      }
    }
  }

  private startWaveInternal(emit: (ev: SimEventPayload) => void): void {
    const waveDef = this.map.waves.find((w) => w.wave === this.wave);
    if (!waveDef) return;
    this.phase = "COMBAT";
    this.wakeRiftsForWave(this.wave, emit);

    for (const group of waveDef.groups) {
      const rift = this.rifts.get(group.riftId);
      if (rift && !rift.awake) {
        rift.awake = true;
        emit({
          type: "RIFT_AWAKENED",
          riftId: rift.id,
          wave: this.wave,
          early: false
        });
      }
      for (let i = 0; i < group.count; i++) {
        const delaySec = group.startDelaySec + i * group.spawnIntervalSec;
        this.scheduledSpawns.push({
          spawnTick: this.currentTick + Math.round(delaySec * this.constants.fixedHz),
          riftId: group.riftId,
          enemyId: group.enemyId
        });
      }
    }

    emit({ type: "WAVE_STARTED", wave: this.wave });
  }

  private wakeRiftsForWave(
    wave: number,
    emit: (ev: SimEventPayload) => void
  ): void {
    for (const rift of this.rifts.values()) {
      if (!rift.awake && rift.wakeWave <= wave) {
        rift.awake = true;
        emit({
          type: "RIFT_AWAKENED",
          riftId: rift.id,
          wave,
          early: false
        });
      }
    }
  }

  private populateDraftOptions(): void {
    this.pendingDraftOptions.length = 0;
    const eligible = this.content.techPerks.filter(
      (p) => !this.activePerks.includes(p.id)
    );
    const pool = [...eligible];
    for (let i = 0; i < 3 && pool.length > 0; i++) {
      const idx = this.rng.nextInt(pool.length);
      const picked = pool.splice(idx, 1)[0];
      if (picked) this.pendingDraftOptions.push(picked.id);
    }
  }

  private createSquadUnits(
    parent: StructureEntity,
    def: StructureDef
  ): SquadUnitState[] {
    const count = def.squadCount ?? 0;
    if (count <= 0) return [];
    const maxHp = def.unitHp ?? 80;
    const units: SquadUnitState[] = [];
    for (let i = 0; i < count; i++) {
      const angle = (i / Math.max(1, count)) * Math.PI * 2;
      const r = count > 1 ? 0.35 : 0;
      units.push({
        id: this.nextUnitId++,
        parentEntityId: parent.entityId,
        x: parent.cellX + 0.5 + Math.cos(angle) * r,
        y: parent.cellY + 0.5 + Math.sin(angle) * r,
        hp: maxHp,
        maxHp,
        attackCooldown: 0,
        respawnTimer: 0,
        engagedEnemyId: null,
        engagedEnemyIds: []
      });
    }
    return units;
  }

  private recomputePowerGrid(
    emit?: (ev: SimEventPayload) => void
  ): void {
    const inputs = this.getSortedStructures().map((s) => {
      const def = this.structuresById.get(s.structureId);
      return {
        entityId: s.entityId,
        cellX: s.cellX,
        cellY: s.cellY,
        powerRadius: def?.powerRadius ?? 0,
        activeSource: s.empDisabledTimer <= 0 && s.fusingIntoId === null
      };
    });

    this.powerGrid = computePowerGrid(this.map, this.constants, inputs);
    let poweredCount = 0;
    let brownoutCount = 0;
    for (const s of this.getSortedStructures()) {
      const isPowered =
        s.empDisabledTimer <= 0 && this.powerGrid.poweredStructureIds.has(s.entityId);
      s.powered = isPowered;
      s.gridComponentId = this.powerGrid.gridComponentByEntity.get(s.entityId) ?? 0;
      if (isPowered) poweredCount++;
      else brownoutCount++;
    }

    if (emit) {
      emit({
        type: "POWER_GRID_UPDATED",
        poweredCount,
        brownoutCount
      });
    }
  }

  private recomputeFlowField(): void {
    this.blockedCellSet = this.getBlockedFloorCells();
    this.flowField = computeFlowField(this.map, this.blockedCellSet);
    this.migrationTrails = traceMigrationTrails(this.map, this.flowField);
  }

  private isWalkablePoint(x: number, y: number): boolean {
    const cx = Math.floor(x);
    const cy = Math.floor(y);
    if (cx < 0 || cx >= this.map.width || cy < 0 || cy >= this.map.height) return false;
    if (!isWalkableTerrain(getTerrain(this.map, cx, cy))) return false;
    return !this.blockedCellSet.has(cy * this.map.width + cx);
  }

  private getBlockedFloorCells(): Set<number> {
    const blocked = new Set<number>();
    for (const s of this.structures.values()) {
      const terrain = getTerrain(this.map, s.cellX, s.cellY);
      if (terrain === "FLOOR" || terrain === "GEYSER") {
        blocked.add(s.cellY * this.map.width + s.cellX);
      }
    }
    return blocked;
  }

  private getLiveGroundEnemyCells(): GridCoord[] {
    const cells: GridCoord[] = [];
    for (const e of this.enemies.values()) {
      const def = this.enemiesById.get(e.enemyId);
      if (def?.domain !== "GROUND") continue;
      cells.push({
        x: Math.max(0, Math.min(this.map.width - 1, Math.floor(e.x))),
        y: Math.max(0, Math.min(this.map.height - 1, Math.floor(e.y)))
      });
    }
    return cells;
  }

  private getStructureAt(x: number, y: number): StructureEntity | null {
    for (const s of this.structures.values()) {
      if (s.cellX === x && s.cellY === y) return s;
    }
    return null;
  }

  private getSortedStructures(): StructureEntity[] {
    return [...this.structures.values()].sort((a, b) => a.entityId - b.entityId);
  }

  private getSortedEnemies(): EnemyEntity[] {
    return [...this.enemies.values()].sort((a, b) => a.entityId - b.entityId);
  }

  private getEffectiveRange(s: StructureEntity, def: StructureDef): number {
    const base = def.range ?? 0;
    if (
      def.isCombat &&
      getTerrain(this.map, s.cellX, s.cellY) === "RIM" &&
      this.hasPerk("HIGH_GROUND_OPTICS")
    ) {
      return base * (1 + this.getPerkMagnitude("HIGH_GROUND_OPTICS", 0.2));
    }
    return base;
  }

  private computeFlatArmorDamage(
    rawDamage: number,
    target: EnemyEntity,
    armorPierceRatio: number
  ): number {
    const effectiveArmor =
      Math.max(0, target.armor - target.armorShred) * (1 - armorPierceRatio);
    return Math.max(1, rawDamage - effectiveArmor);
  }

  private getCryoThermalMultiplier(s: StructureEntity): number {
    if (!this.blizzardActive || this.map.biome !== "cryo_moon") return 1.0;
    const sx = s.cellX + 0.5;
    const sy = s.cellY + 0.5;
    if (Math.hypot(sx - this.coreCenter.x, sy - this.coreCenter.y) <= 3.8) return 1.0;
    for (const other of this.structures.values()) {
      if (!other.powered || other.empDisabledTimer > 0) continue;
      if (other.structureId !== "relay_pylon" && other.structureId !== "tesla_substation") continue;
      if (Math.hypot(sx - (other.cellX + 0.5), sy - (other.cellY + 0.5)) <= 3.8) {
        return 1.0;
      }
    }
    return 0.75;
  }

  private isEnemyEligible(
    e: EnemyEntity | undefined,
    sx: number,
    sy: number,
    range: number,
    minRange: number,
    domains: ReadonlyArray<"GROUND" | "AIR">
  ): boolean {
    if (!e || e.hp <= 0 || !e.revealed) return false;
    // Sector III (spore_abyss): Dark Spore-Fog cloaks enemies outside power grid unless actively revealed
    if (this.map.biome === "spore_abyss" && e.revealTimer <= 0) {
      const cx = Math.max(0, Math.min(this.map.width - 1, Math.floor(e.x)));
      const cy = Math.max(0, Math.min(this.map.height - 1, Math.floor(e.y)));
      if (this.powerGrid.poweredCells[cy]?.[cx] !== true) {
        return false;
      }
    }
    const def = this.enemiesById.get(e.enemyId);
    if (!def || !domains.includes(def.domain)) return false;
    const d = Math.hypot(e.x - sx, e.y - sy);
    return d <= range && d >= minRange;
  }

  private pickTargetFromPoint(
    sx: number,
    sy: number,
    range: number,
    minRange: number,
    domains: ReadonlyArray<"GROUND" | "AIR">,
    priority: TargetPriority,
    sortedEnemies: ReadonlyArray<EnemyEntity>,
    preferredId: number | null
  ): EnemyEntity | null {
    if (preferredId !== null) {
      const pref = this.enemies.get(preferredId);
      if (this.isEnemyEligible(pref, sx, sy, range, minRange, domains)) {
        return pref ?? null;
      }
    }

    let best: EnemyEntity | null = null;
    let bestScore = -Infinity;

    for (const e of sortedEnemies) {
      if (!this.isEnemyEligible(e, sx, sy, range, minRange, domains)) continue;
      const distToTower = Math.hypot(e.x - sx, e.y - sy);
      const cx = Math.max(0, Math.min(this.map.width - 1, Math.floor(e.x)));
      const cy = Math.max(0, Math.min(this.map.height - 1, Math.floor(e.y)));
      const def = this.enemiesById.get(e.enemyId);
      const distToCore =
        def?.domain === "AIR"
          ? Math.hypot(e.x - this.coreCenter.x, e.y - this.coreCenter.y)
          : Math.max(0, this.flowField.dist[cy]?.[cx] ?? 999);

      let score = 0;
      switch (priority) {
        case "FIRST":
          score = -distToCore;
          break;
        case "LAST":
          score = distToCore;
          break;
        case "STRONGEST":
          score = e.hp;
          break;
        case "CLOSEST":
          score = -distToTower;
          break;
      }

      if (score > bestScore + 1e-6) {
        bestScore = score;
        best = e;
      }
    }

    return best;
  }

  private hasPerk(effectType: ContentPack["techPerks"][number]["effectType"]): boolean {
    for (const pid of this.activePerks) {
      const perk = this.content.techPerks.find((p) => p.id === pid);
      if (perk?.effectType === effectType) return true;
    }
    return false;
  }

  private getPerkMagnitude(
    effectType: ContentPack["techPerks"][number]["effectType"],
    fallback: number
  ): number {
    for (const pid of this.activePerks) {
      const perk = this.content.techPerks.find((p) => p.id === pid);
      if (perk?.effectType === effectType) return perk.magnitude;
    }
    return fallback;
  }
}

function pointToSegmentDistance(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const vx = bx - ax;
  const vy = by - ay;
  const lenSq = vx * vx + vy * vy;
  if (lenSq <= 1e-9) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / lenSq));
  return Math.hypot(px - (ax + vx * t), py - (ay + vy * t));
}
