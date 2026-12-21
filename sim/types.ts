export type TerrainType =
  | "FLOOR"
  | "RIM"
  | "MESA"
  | "CORE"
  | "RIFT"
  | "GEYSER"
  | "TECH_POD";

export type PlacementDomain = "FLOOR" | "RIM" | "GEYSER";

export type TargetDomain = "GROUND" | "AIR";

export type TargetPriority = "FIRST" | "LAST" | "STRONGEST" | "CLOSEST";

export type EnemyTrait =
  | "SWARM"
  | "ARMORED"
  | "PYLON_HUNTER"
  | "BURROWED"
  | "FLYER"
  | "BOSS"
  | "EMP_ROAR";

export type StructureRole =
  | "POWER"
  | "POWER_SUPPORT"
  | "SWARM_DPS"
  | "ARTILLERY"
  | "CONTROL"
  | "BLOCKER"
  | "ECONOMY"
  | "HYBRID";

export interface GridCoord {
  x: number;
  y: number;
}

export interface BalanceConstants {
  fixedHz: number;
  maxSubsteps: number;
  targetingStepTicks: number;
  sellRefundPrepRatio: number;
  sellRefundCombatRatio: number;
  refDpsPer100Credits: number;
  corePowerRadius: number;
  brownoutArmorMultiplier: number;
  fusionDurationSec: number;
  thumperEarlyTriggerSec: number;
  thumperBonusCreditRatio: number;
  waveHpGrowthRate: number;
  waveHpLinearFloor: number;
  armorEhpDivisor: number;
  closureRatioMin: number;
  closureRatioMax: number;
  fusionEfficiencyMin: number;
  fusionEfficiencyMax: number;
}

export interface StructureDef {
  id: string;
  name: string;
  tier: 1 | 2;
  role: StructureRole;
  cost: number;
  placement: PlacementDomain[];
  maxHp: number;
  isCombat: boolean;
  powerRadius?: number;
  targetDomains?: TargetDomain[];
  damage?: number;
  fireRate?: number;
  range?: number;
  minRange?: number;
  splashRadius?: number;
  projectileCount?: number;
  slowFactor?: number;
  slowDurationSec?: number;
  pullStrength?: number;
  revealsStealth?: boolean;
  armorShatter?: number;
  armorPierceRatio?: number;
  pierceLine?: boolean;
  triggerPerpWidth?: number;
  hitPerpWidth?: number;
  knockback?: number;
  spinUpMaxBonus?: number;
  auraFireRateBonus?: number;
  squadCount?: number;
  unitHp?: number;
  unitArmor?: number;
  moveSpeed?: number;
  rallyAnywhere?: boolean;
  respawnSec?: number;
  shieldDomeRadius?: number;
  shieldHp?: number;
  waveBonusCredits?: number;
  combatCreditIntervalSec?: number;
  combatCreditAmount?: number;
}

export interface FusionRecipe {
  id: string;
  inputA: string;
  inputB: string;
  resultId: string;
}

export interface EnemyDef {
  id: string;
  name: string;
  domain: TargetDomain;
  speed: number;
  baseHp: number;
  armor: number;
  bounty: number;
  lifeDamage: number;
  attackDamage: number;
  attackRate: number;
  traits: EnemyTrait[];
  empRoarThresholds?: number[];
  empDisableDurationSec?: number;
  empSpawnEnemyId?: string;
  empSpawnCount?: number;
}

export interface TechPerkDef {
  id: string;
  name: string;
  description: string;
  effectType:
    | "ARC_CONDUIT_GRID"
    | "COMBAT_WELD_DRONES"
    | "OVERCLOCKED_EXTRACTORS"
    | "HIGH_GROUND_OPTICS"
    | "RAPID_DROP_BAYS"
    | "CAPACITOR_RESERVES";
  magnitude: number;
  draftWaves: number[];
}

export interface RiftDef {
  id: string;
  name: string;
  x: number;
  y: number;
  wakeWave: number;
}

export interface GeyserDef {
  id: string;
  x: number;
  y: number;
  linkedRiftId: string;
  earlyWakeDeltaWaves: number;
}

export interface TechPodDef {
  id: string;
  x: number;
  y: number;
  creditBonus: number;
}

export interface WaveGroupDef {
  riftId: string;
  enemyId: string;
  count: number;
  spawnIntervalSec: number;
  startDelaySec: number;
}

export interface WaveDef {
  wave: number;
  stipendCredits: number;
  groups: WaveGroupDef[];
}

export interface MapDef {
  id: string;
  name: string;
  biome: string;
  width: number;
  height: number;
  grid: string[];
  coreCells: GridCoord[];
  rifts: RiftDef[];
  geysers: GeyserDef[];
  techPods: TechPodDef[];
  startingCredits: number;
  coreLives: number;
  towerCoverageFraction: number;
  techDraftWaves: number[];
  waves: WaveDef[];
}

export interface ContentPack {
  schemaVersion: string;
  constants: BalanceConstants;
  structures: StructureDef[];
  fusions: FusionRecipe[];
  enemies: EnemyDef[];
  techPerks: TechPerkDef[];
  maps: MapDef[];
}

export type RejectReason =
  | "INSUFFICIENT_CREDITS"
  | "UNPOWERED_TILE"
  | "INVALID_TERRAIN"
  | "CELL_OCCUPIED"
  | "BLOCKS_PATH"
  | "INVALID_FUSION"
  | "NOT_CONNECTED_GRID"
  | "INVALID_ID"
  | "COOLDOWN";

export type Command =
  | {
      tick: number;
      type: "PLACE_STRUCTURE";
      cellX: number;
      cellY: number;
      structureId: string;
    }
  | {
      tick: number;
      type: "FUSE_STRUCTURES";
      sourceEntityId: number;
      targetEntityId: number;
    }
  | {
      tick: number;
      type: "RALLY_UNIT";
      entityId: number;
      worldX: number;
      worldY: number;
    }
  | { tick: number; type: "SELL_STRUCTURE"; entityId: number }
  | {
      tick: number;
      type: "SET_PRIORITY";
      entityId: number;
      priority: TargetPriority;
    }
  | { tick: number; type: "TRIGGER_RIFT_EARLY"; riftId: string }
  | { tick: number; type: "PICK_TECH_PERK"; perkId: string }
  | { tick: number; type: "CAST_OVERDRIVE" }
  | { tick: number; type: "START_WAVE" };

export type SimEvent =
  | {
      tick: number;
      seq: number;
      type: "STRUCTURE_PLACED";
      entityId: number;
      structureId: string;
      cellX: number;
      cellY: number;
    }
  | {
      tick: number;
      seq: number;
      type: "FUSION_STARTED";
      sourceEntityId: number;
      targetEntityId: number;
      resultStructureId: string;
      completeTick: number;
    }
  | {
      tick: number;
      seq: number;
      type: "FUSION_COMPLETED";
      entityId: number;
      structureId: string;
      cellX: number;
      cellY: number;
    }
  | {
      tick: number;
      seq: number;
      type: "STRUCTURE_SOLD";
      entityId: number;
      refundCredits: number;
    }
  | {
      tick: number;
      seq: number;
      type: "STRUCTURE_DESTROYED";
      entityId: number;
      cellX: number;
      cellY: number;
    }
  | {
      tick: number;
      seq: number;
      type: "POWER_GRID_UPDATED";
      poweredCount: number;
      brownoutCount: number;
    }
  | {
      tick: number;
      seq: number;
      type: "COMMAND_REJECTED";
      commandType: Command["type"];
      reason: RejectReason;
    }
  | {
      tick: number;
      seq: number;
      type: "ENEMY_SPAWNED";
      entityId: number;
      enemyId: string;
      riftId: string;
    }
  | {
      tick: number;
      seq: number;
      type: "DAMAGE_DEALT";
      sourceId: number;
      targetId: number;
      amount: number;
      isSplash: boolean;
    }
  | {
      tick: number;
      seq: number;
      type: "ENEMY_KILLED";
      entityId: number;
      bounty: number;
      x: number;
      y: number;
    }
  | {
      tick: number;
      seq: number;
      type: "ENEMY_LEAKED";
      entityId: number;
      lifeDamage: number;
    }
  | {
      tick: number;
      seq: number;
      type: "RIFT_AWAKENED";
      riftId: string;
      wave: number;
      early: boolean;
    }
  | { tick: number; seq: number; type: "WAVE_STARTED"; wave: number }
  | {
      tick: number;
      seq: number;
      type: "WAVE_CLEARED";
      wave: number;
      stipendCredits: number;
    }
  | { tick: number; seq: number; type: "TECH_PERK_PICKED"; perkId: string }
  | {
      tick: number;
      seq: number;
      type: "OVERDRIVE_ACTIVATED";
      durationSec: number;
    }
  | {
      tick: number;
      seq: number;
      type: "MATCH_ENDED";
      outcome: "VICTORY" | "DEFEAT";
      starsEarned: 0 | 1 | 2 | 3;
    };

export interface StructureSnapshot {
  entityId: number;
  structureId: string;
  cellX: number;
  cellY: number;
  hp: number;
  maxHp: number;
  powered: boolean;
  priority: TargetPriority;
  gridComponentId: number;
  fusingIntoId: string | null;
  fusionCompleteTick: number | null;
  rallyX: number | null;
  rallyY: number | null;
}

export interface EnemySnapshot {
  entityId: number;
  enemyId: string;
  domain: TargetDomain;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  effectiveArmor: number;
  revealed: boolean;
  slowFactor: number;
  riftId: string;
}

export interface RiftSnapshot {
  id: string;
  x: number;
  y: number;
  awake: boolean;
  wakeWave: number;
  triggeredEarly: boolean;
}

export interface SimSnapshot {
  tick: number;
  seed: number;
  simRngState: number;
  mapId: string;
  phase: "PREP" | "COMBAT" | "DRAFT" | "VICTORY" | "DEFEAT";
  wave: number;
  totalWaves: number;
  credits: number;
  coreLives: number;
  maxCoreLives: number;
  structures: StructureSnapshot[];
  enemies: EnemySnapshot[];
  rifts: RiftSnapshot[];
  activePerks: string[];
  pendingDraftOptions: string[];
  overdriveCharge: number;
  overdriveActiveTicks: number;
  blizzardActive: boolean;
}

export interface RunSave {
  saveVersion: 1;
  mapId: string;
  seed: number;
  tick: number;
  simRngState: number;
  commandLog: Command[];
  stateHash: string;
}

export interface MetaSave {
  saveVersion: 1;
  starsByMap: Record<string, number>;
  unlockedPerks: string[];
  seenEnemyIds: string[];
  tutorialStatus: "PENDING" | "COMPLETED" | "SKIPPED";
}
