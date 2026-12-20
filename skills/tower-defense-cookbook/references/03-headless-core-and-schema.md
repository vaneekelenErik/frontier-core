# Course 3: Engine-Agnostic Headless Core, Saves & JSON Schema

Implement `sim/` as pure deterministic logic in your chosen Course 0 language (TypeScript, Vanilla ESM, Typed GDScript, Dart, or Rust) with **zero imports** from rendering, audio, DOM, or platform SDKs.

## 1. Canonical Simulation Seam
```ts
export const FIXED_DT = 1 / 60;          // 60 Hz deterministic simulation step
export const MAX_SUBSTEPS = 8;           // Spiral-of-death & 3x speed batch cap
export const TARGETING_STEP_TICKS = 5;   // 12 Hz targeting (10-15 Hz budget)

export type TargetPriority = "FIRST" | "LAST" | "STRONGEST" | "CLOSEST";

export type Command =

| { tick: number; type: "PLACE_TOWER"; cellX: number; cellY: number; towerId: string }
| { tick: number; type: "UPGRADE_TOWER"; entityId: number; branchId?: "T2" | "T3A" | "T3B" }
| { tick: number; type: "SET_PRIORITY"; entityId: number; priority: TargetPriority }
| { tick: number; type: "SET_AIM_OR_RALLY"; entityId: number; worldX: number; worldY: number }
| { tick: number; type: "SELL_TOWER"; entityId: number }
| { tick: number; type: "TOGGLE_GATE"; gateId: string }
| { tick: number; type: "FOCUS_TARGET"; enemyId: number }
| { tick: number; type: "CAST_ABILITY"; abilityId: string; worldX: number; worldY: number }
| { tick: number; type: "START_WAVE" };

export type SimEvent =

| { tick: number; seq: number; type: "TOWER_PLACED"; entityId: number; towerId: string; cellX: number; cellY: number }
| { tick: number; seq: number; type: "COMMAND_REJECTED"; reason: "INSUFFICIENT_GOLD" | "BLOCKED_CELL" | "BLOCKS_PATH" | "COOLDOWN" | "INVALID_ID" }
| { tick: number; seq: number; type: "GATE_TOGGLED"; gateId: string; activeBranch: string }
| { tick: number; seq: number; type: "TOWER_FIRED"; towerId: number; targetId: number; tier: string }
| { tick: number; seq: number; type: "DAMAGE_DEALT"; sourceId: number; targetId: number; amount: number; isSplash: boolean }
| { tick: number; seq: number; type: "ENEMY_KILLED"; entityId: number; bounty: number; x: number; y: number }
| { tick: number; seq: number; type: "ENEMY_LEAKED"; entityId: number; lifeDamage: number }
| { tick: number; seq: number; type: "WAVE_CLEARED"; waveIndex: number; stipendGold: number }
| { tick: number; seq: number; type: "MATCH_ENDED"; outcome: "VICTORY" | "DEFEAT"; starsEarned: 0 | 1 | 2 | 3 };

export interface SimEngine {
  enqueue(cmd: Command): void;
  step(): readonly SimEvent[];        // Advances exactly 1 fixed tick (1/60 s)
  advance(ticks: number): SimEvent[]; // Fast headless batch execution (<1 ms / 150 units)
  snapshot(): Readonly<SimSnapshot>;  // Read-only state for client lerp & QA hooks
  stateHash(): string;                // Canonical FNV-1a 64-bit hex digest
}
```

## 2. Sacred Dual-RNG Split & Spatial Grid Throughput
- **`simRng` vs. `fxRng` (Non-Negotiable):** `World` owns `simRng` (SplitMix64 or Mulberry32) serialized inside `SimSnapshot`. Cosmetic code (muzzle sparks, scorch variation, debris, camera shake, audio pitch) MUST use a separate client-owned `fxRng`. If any visual effect touches `simRng`, `1x` vs `3x` speed parity, Daily Op seeds, and command-log replays break immediately.
- **Spatial Hash Grid + Pre-Warmed Pools:** Index active enemies in a spatial hash grid for O(1) neighborhood splash/aura/targeting lookups and recycle projectiles from a pre-allocated pool (~0.6 ms/step at 150+ active enemies with zero mid-wave GC spikes).

## 3. Strict 7-Phase Tick Order & Zero-Whiff Combat Rules
Execute every `step()` in this exact deterministic sequence:
1. **Drain Commands (`tick === currentTick`):**
   - Validate gold, build-pad/cell state, and BFS reachability (mazing) or pre-validated gate reroute (`TOGGLE_GATE` diverts only enemies not yet past the gate node).
   - Compute sell refund as `1.00` if `waveState === "PREP"`, else `economy.midWaveRefundRatio` (e.g., `0.65-0.70`).
2. **Wave Spawner:** Push due spawns from active wave schedule into `stagedSpawns`.
3. **Movement:**
   - *Fixed-lane / Gate lanes:* Advance normalized progress along polyline segments.
   - *Mazing flow-field:* Sample flow-field unit vector with **cell-center snap on 90-degree turns** so fast units never clip corners or oscillate.
   - Stage `LEAK` when reaching goal.
4. **Targeting (10-15 Hz) & Deterministic Support Links:**
   - Player `FOCUS_TARGET` command always overrides stale turret lock-ons immediately (for in-range eligible towers).
   - Re-evaluate autonomous targets every `TARGETING_STEP_TICKS` (or when current target dies/cloaks/exits range), breaking ties by ascending `entityId`.
   - For passive ally-link towers (e.g., shield wings/conduits), select deterministically (e.g., top-N highest-value unlinked combat allies, preferring non-utility towers, tie-broken by ascending `entityId`).
5. **Combat Precision & Zero-Whiff Guards:**
   - **Fixed-Aim Line Weapons (Railguns / Beams):** Enforce `triggerPerpWidth < hitPerpWidth` (e.g., `0.45 < 0.52` cell units) so an enemy crossing the trigger threshold cannot slip out of the damage corridor during windup.
   - **Ballistic Mortars / Artillery:** Compute predictive lead along the target's **road-tangent vector** clamped to valid path geometry.
   - **Thermal / Beam Ramps:** Maintain a humane heat floor (e.g., `>= 35%`) or gentle thermal vent on target swap so target death does not reset DPS to zero.
   - Stage all `DAMAGE` and `RETURN_PROJECTILE` records—never splice entity arrays mid-loop.
6. **Deferred `world.sync()`:** Commit spawns, sum staged damage per target (awarding kill bounty and Recon/support assist XP **at most once** when `prevHp > 0 && nextHp <= 0`), recycle projectiles, deduct leaked lives, grant wave stipends, and evaluate win/loss in ascending `entityId` order.
7. **Tick Advance & Flush:** Increment `currentTick` and return ordered `SimEvent[]`.

## 4. Pathfinding & Anti-Blocking Invariant
- **Mazing Flow Fields:** Run reverse BFS / Dijkstra from all goal cells (`cost = 0`) across walkable cells to build the vector field whenever tower topology changes.
- **Mandatory BFS Maze Guard:** On `PLACE_TOWER(cx, cy)`, reject if cell is spawn, goal, obstacle, occupied, or holds a ground enemy; provisionally block `(cx, cy)`, run BFS from goals, and emit `COMMAND_REJECTED("BLOCKS_PATH")` unless 100% of spawns and occupied ground-enemy cells remain reachable.

## 5. Offline-First Saves, Share Codes & Additive Cloud Merge
- **`RunSave` vs. `MetaSave`:** Store active match state (`RunSave`: seed, `simRng` state, tick, command log / snapshot) separately from permanent profile state (`MetaSave`: stars per map, unlocked perks/doctrines, seen enemy codex IDs, tutorial `completed | skipped`).
- **Offline-First + Checksummed Share Codes:** Keep local/native storage as the immediate anonymous source of truth (100% playable offline without login). Support compact version-prefixed base64 + CRC/hash share strings (e.g., `TD1S-...` for cross-device save transfer and `TD1M-...` for shareable daily seeds or custom maps).
- **Additive Cloud Sync (Optional):** If adding accounts later, merge local and cloud profiles additively (`Math.max` per map's stars, set-union of unlocks/codex entries)—never overwrite richer local progress with an empty new-account payload.

## 6. Two-Stage JSON Content Validation (`data/content.json`)
1. **Schema Check** (JSON Schema draft 2020-12 / Zod / Serde): Validates `schemaVersion`, `economy`, `towers`, `enemies`, `waves`, `maps`, `abilities`, and `armoryPerks`.
2. **Semantic Cross-Reference & Geometry Validator (`validate:data` CLI):** Fails loud at build/CI time if:
   - Any wave `enemyId`, tower `upgradesTo`, or perk dependency is missing or cyclic.
   - Any `assetKey` mismatches `game_manifest.json` (strict case-sensitive match prevents Linux/iOS/Vercel 404s).
   - Any map or Blast Gate branch fails baseline spawn-to-goal reachability or pad bounds.
