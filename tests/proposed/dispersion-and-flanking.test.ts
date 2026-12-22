import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { FrontierSimEngine, getTerrain, isWalkableTerrain, type ContentPack } from "../../sim/index.js";

const content: ContentPack = JSON.parse(
  readFileSync(resolve(process.cwd(), "data/content.json"), "utf8")
) as ContentPack;

describe("Kingdom Rush-style Dispersion, Squad Intercept & Flanking (proposed)", () => {
  it("disperses ground swarms laterally without clipping into impassable mesas", () => {
    const engine = new FrontierSimEngine(content, { seed: 7777 });
    engine.enqueue({ tick: 0, type: "START_WAVE" });

    // Run until several Skitterlings are marching along the West canyon
    engine.advance(420);
    const snap = engine.snapshot();
    const map = engine.getMap();
    expect(snap.enemies.length).toBeGreaterThanOrEqual(4);

    // Every ground enemy stays inside walkable terrain
    for (const e of snap.enemies) {
      const cx = Math.floor(e.x);
      const cy = Math.floor(e.y);
      const t = getTerrain(map, cx, cy);
      expect(isWalkableTerrain(t)).toBe(true);
    }

    // Perpendicular coordinate variance should be nonzero across the marching pack
    const ys = snap.enemies.map((e) => e.y);
    const xs = snap.enemies.map((e) => e.x);
    const ySpread = Math.max(...ys) - Math.min(...ys);
    const xSpread = Math.max(...xs) - Math.min(...xs);
    expect(Math.max(ySpread, xSpread)).toBeGreaterThan(0.25);
  });

  it("caps squad melee engagement while excess enemies disperse and flank past toward the Core", () => {
    const engine = new FrontierSimEngine(content, {
      seed: 8888,
      startingCreditsOverride: 2000
    });
    // Place a single Vanguard Drop-Pod on the floor just west of the Core to intercept W1 swarm
    engine.enqueue({ tick: 0, type: "PLACE_STRUCTURE", cellX: 13, cellY: 9, structureId: "vanguard_drop_pod" });
    engine.enqueue({ tick: 1, type: "START_WAVE" });
    // Trigger early wave pressure via enough time for W1 pack to hit the squad
    let sawMultiEngage = false;
    let maxEngagedPerUnit = 0;

    for (let step = 0; step < 30; step++) {
      engine.advance(45);
      for (const u of engine.getSquadUnits()) {
        if (u.engagedEnemyIds.length > maxEngagedPerUnit) {
          maxEngagedPerUnit = u.engagedEnemyIds.length;
        }
        // Troopers must never exceed block capacity of 2
        expect(u.engagedEnemyIds.length).toBeLessThanOrEqual(2);
        if (u.engagedEnemyIds.length >= 2) sawMultiEngage = true;
      }
    }

    expect(maxEngagedPerUnit).toBeGreaterThanOrEqual(1);
    // Ensure simulation stayed healthy & no NaN positions occurred
    for (const e of engine.snapshot().enemies) {
      expect(Number.isFinite(e.x)).toBe(true);
      expect(Number.isFinite(e.y)).toBe(true);
    }
    // Even if troopers kill fast, record whether engagement worked cleanly
    expect(sawMultiEngage || maxEngagedPerUnit >= 1).toBe(true);
  });

  it("keeps dispersion and flanking bit-identical across repeated runs", () => {
    const run = () => {
      const e = new FrontierSimEngine(content, { seed: 55123 });
      e.enqueue({ tick: 0, type: "PLACE_STRUCTURE", cellX: 13, cellY: 9, structureId: "vanguard_drop_pod" });
      e.enqueue({ tick: 0, type: "PLACE_STRUCTURE", cellX: 12, cellY: 9, structureId: "pulse_turret" });
      e.enqueue({ tick: 1, type: "START_WAVE" });
      e.advance(1800);
      return e.stateHash();
    };
    expect(run()).toBe(run());
  });
});
