import type { SimSnapshot } from "./types.js";

/**
 * Deterministic 32-bit PRNG (Mulberry32).
 * Pure ES2022, zero platform/DOM/Math.random dependencies.
 */
export class Mulberry32 {
  private state: number;

  constructor(seed: number) {
    this.state = seed >>> 0;
  }

  getState(): number {
    return this.state >>> 0;
  }

  setState(state: number): void {
    this.state = state >>> 0;
  }

  nextUint32(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) >>> 0;
  }

  nextFloat(): number {
    return this.nextUint32() / 4294967296;
  }

  nextInt(maxExclusive: number): number {
    if (maxExclusive <= 1) return 0;
    return this.nextUint32() % maxExclusive;
  }
}

const FNV_OFFSET_64 = 0xcbf29ce484222325n;
const FNV_PRIME_64 = 0x100000001b3n;
const FNV_MASK_64 = 0xffffffffffffffffn;

export function fnv1a64Hex(input: string): string {
  let hash = FNV_OFFSET_64;
  for (let i = 0; i < input.length; i++) {
    hash ^= BigInt(input.charCodeAt(i) & 0xff);
    hash = (hash * FNV_PRIME_64) & FNV_MASK_64;
    const high = input.charCodeAt(i) >>> 8;
    if (high !== 0) {
      hash ^= BigInt(high & 0xff);
      hash = (hash * FNV_PRIME_64) & FNV_MASK_64;
    }
  }
  return hash.toString(16).padStart(16, "0");
}

function q(value: number): number {
  const scaled = Math.round(value * 1000);
  return scaled === 0 ? 0 : scaled;
}

function qn(value: number | null): string {
  return value === null ? "null" : String(q(value));
}

export function hashSimSnapshot(snap: SimSnapshot): string {
  const parts: string[] = [
    String(snap.tick),
    String(snap.seed),
    String(snap.simRngState),
    snap.mapId,
    snap.phase,
    String(snap.wave),
    String(snap.credits),
    String(snap.coreLives),
    snap.activePerks.join(","),
    snap.pendingDraftOptions.join(","),
    String(q(snap.overdriveCharge)),
    String(snap.overdriveActiveTicks),
    snap.blizzardActive ? "1" : "0"
  ];

  const rifts = [...snap.rifts].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const r of rifts) {
    parts.push(`R:${r.id}:${r.awake ? 1 : 0}:${r.wakeWave}:${r.triggeredEarly ? 1 : 0}`);
  }

  const structures = [...snap.structures].sort((a, b) => a.entityId - b.entityId);
  for (const s of structures) {
    parts.push(
      `S:${s.entityId}:${s.structureId}:${s.cellX},${s.cellY}:${q(s.hp)}/${q(s.maxHp)}:${s.powered ? 1 : 0}:${s.priority}:${s.gridComponentId}:${s.fusingIntoId ?? ""}:${s.fusionCompleteTick ?? -1}:${qn(s.rallyX)}:${qn(s.rallyY)}`
    );
  }

  const enemies = [...snap.enemies].sort((a, b) => a.entityId - b.entityId);
  for (const e of enemies) {
    parts.push(
      `E:${e.entityId}:${e.enemyId}:${q(e.x)},${q(e.y)}:${q(e.hp)}:${q(e.effectiveArmor)}:${e.revealed ? 1 : 0}:${q(e.slowFactor)}`
    );
  }

  return fnv1a64Hex(parts.join("|"));
}
