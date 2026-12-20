import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { FrontierSimEngine, Mulberry32, type Command, type ContentPack } from "../../sim/index.js";

const content: ContentPack = JSON.parse(
  readFileSync(resolve(process.cwd(), "data/content.json"), "utf8")
) as ContentPack;

function buildSampleCommandLog(): Command[] {
  return [
    { tick: 0, type: "PLACE_STRUCTURE", cellX: 12, cellY: 9, structureId: "pulse_turret" },
    { tick: 0, type: "PLACE_STRUCTURE", cellX: 11, cellY: 10, structureId: "relay_pylon" },
    { tick: 1, type: "PLACE_STRUCTURE", cellX: 12, cellY: 11, structureId: "pulse_turret" },
    { tick: 2, type: "START_WAVE" },
    { tick: 120, type: "FUSE_STRUCTURES", sourceEntityId: 1, targetEntityId: 3 },
    { tick: 600, type: "PLACE_STRUCTURE", cellX: 13, cellY: 9, structureId: "vanguard_drop_pod" },
    { tick: 900, type: "RALLY_UNIT", entityId: 4, worldX: 11.5, worldY: 11.5 }
  ];
}

describe("Locked Determinism, Parity & Core Rules (replay-hashes)", () => {
  it("produces bit-identical stateHash across repeated 3,600-tick runs", () => {
    const cmds = buildSampleCommandLog();
    const run = () => {
      const engine = new FrontierSimEngine(content, { seed: 424242 });
      for (const c of cmds) engine.enqueue({ ...c });
      engine.advance(3600);
      return engine.stateHash();
    };

    const hashA = run();
    const hashB = run();
    expect(hashA).toMatch(/^[0-9a-f]{16}$/);
    expect(hashA).toBe(hashB);
  });

  it("maintains bit-identical 1x single-step vs 3x batch parity under heavy fxRng noise", () => {
    const cmds = buildSampleCommandLog();
    const engine1x = new FrontierSimEngine(content, { seed: 99123 });
    const engine3x = new FrontierSimEngine(content, { seed: 99123 });
    for (const c of cmds) {
      engine1x.enqueue({ ...c });
      engine3x.enqueue({ ...c });
    }

    const fxRng = new Mulberry32(777);
    let cosmeticSink = 0;
    for (let t = 0; t < 3600; t++) {
      engine1x.step();
      cosmeticSink += fxRng.nextFloat() * fxRng.nextInt(100);
    }
    expect(cosmeticSink).toBeGreaterThanOrEqual(0);

    for (let t = 0; t < 3600; t += 3) {
      engine3x.advance(3);
    }

    expect(engine1x.stateHash()).toBe(engine3x.stateHash());
  });

  it("round-trips RunSave mid-match and produces identical final stateHash", () => {
    const cmds = buildSampleCommandLog();
    const refEngine = new FrontierSimEngine(content, { seed: 314159 });
    for (const c of cmds) refEngine.enqueue({ ...c });
    refEngine.advance(1200);
    const save = refEngine.serializeRunSave();
    refEngine.advance(2400);
    const expectedHash = refEngine.stateHash();

    const restored = FrontierSimEngine.fromRunSave(content, save);
    expect(restored.stateHash()).toBe(save.stateHash);
    // Re-enqueue commands scheduled after save.tick
    for (const c of cmds) {
      if (c.tick >= save.tick) restored.enqueue({ ...c });
    }
    restored.advance(2400);
    expect(restored.stateHash()).toBe(expectedHash);
  });

  it("rejects maze wall-off placements with BLOCKS_PATH and preserves credits", () => {
    const engine = new FrontierSimEngine(content, {
      seed: 1001,
      startingCreditsOverride: 5000
    });
    // Expand power relays northward to cover the north canyon throat at (10,3) Geyser + (11,3) Floor
    engine.enqueue({ tick: 0, type: "PLACE_STRUCTURE", cellX: 16, cellY: 6, structureId: "relay_pylon" });
    engine.step();
    engine.enqueue({ tick: 1, type: "PLACE_STRUCTURE", cellX: 14, cellY: 4, structureId: "relay_pylon" });
    engine.step();
    // Place extractor on (10,3) Geyser, leaving only (11,3) open for rift_north
    engine.enqueue({ tick: 2, type: "PLACE_STRUCTURE", cellX: 10, cellY: 3, structureId: "extractor_rig" });
    const ev1 = engine.step();
    expect(ev1.some((e) => e.type === "STRUCTURE_PLACED")).toBe(true);

    const creditsBefore = engine.snapshot().credits;
    const distBefore = JSON.stringify(engine.getFlowTelemetry().dist);

    // Attempt to seal the last remaining cell (11,3) separating rift_north from the Core
    engine.enqueue({ tick: 3, type: "PLACE_STRUCTURE", cellX: 11, cellY: 3, structureId: "vanguard_drop_pod" });
    const ev2 = engine.step();
    expect(
      ev2.some((e) => e.type === "COMMAND_REJECTED" && e.reason === "BLOCKS_PATH")
    ).toBe(true);
    expect(engine.snapshot().credits).toBe(creditsBefore);
    expect(JSON.stringify(engine.getFlowTelemetry().dist)).toBe(distBefore);
  });

  it("puts downstream structures into Brownout (not destroyed) on Pylon loss and restores power on rebuild", () => {
    const engine = new FrontierSimEngine(content, {
      seed: 2002,
      startingCreditsOverride: 5000
    });
    // Core center is (16,10) with radius 5.0; place a pylon at (11,10) (dist=5.0 -> inside core radius)
    engine.enqueue({ tick: 0, type: "PLACE_STRUCTURE", cellX: 11, cellY: 10, structureId: "relay_pylon" });
    const e1 = engine.step();
    const pylonEv = e1.find((e) => e.type === "STRUCTURE_PLACED");
    expect(pylonEv).toBeDefined();
    const pylonId = pylonEv && pylonEv.type === "STRUCTURE_PLACED" ? pylonEv.entityId : -1;

    // Place a turret at (8,10) powered only by pylon at (11,10)
    engine.enqueue({ tick: 1, type: "PLACE_STRUCTURE", cellX: 8, cellY: 10, structureId: "pulse_turret" });
    const e2 = engine.step();
    const turretEv = e2.find((e) => e.type === "STRUCTURE_PLACED");
    expect(turretEv).toBeDefined();
    const turretId = turretEv && turretEv.type === "STRUCTURE_PLACED" ? turretEv.entityId : -1;

    expect(engine.snapshot().structures.find((s) => s.entityId === turretId)?.powered).toBe(true);

    // Remove the relay pylon -> turret drops into Brownout rather than being destroyed
    engine.enqueue({ tick: 2, type: "SELL_STRUCTURE", entityId: pylonId });
    engine.step();
    const duringBrownout = engine.snapshot().structures.find((s) => s.entityId === turretId);
    expect(duringBrownout).toBeDefined();
    expect(duringBrownout?.powered).toBe(false);

    // Rebuild pylon -> power restored
    engine.enqueue({ tick: 3, type: "PLACE_STRUCTURE", cellX: 11, cellY: 10, structureId: "relay_pylon" });
    engine.step();
    expect(engine.snapshot().structures.find((s) => s.entityId === turretId)?.powered).toBe(true);
  });

  it("completes zero-fee drag-to-fuse into vulcan_shredder", () => {
    const engine = new FrontierSimEngine(content, {
      seed: 3003,
      startingCreditsOverride: 500
    });
    engine.enqueue({ tick: 0, type: "PLACE_STRUCTURE", cellX: 12, cellY: 9, structureId: "pulse_turret" });
    engine.enqueue({ tick: 0, type: "PLACE_STRUCTURE", cellX: 13, cellY: 9, structureId: "pulse_turret" });
    const ev = engine.step();
    const placed = ev.filter((e) => e.type === "STRUCTURE_PLACED");
    expect(placed.length).toBe(2);
    const idA = placed[0] && placed[0].type === "STRUCTURE_PLACED" ? placed[0].entityId : -1;
    const idB = placed[1] && placed[1].type === "STRUCTURE_PLACED" ? placed[1].entityId : -1;

    const creditsBeforeFuse = engine.snapshot().credits;
    engine.enqueue({ tick: 1, type: "FUSE_STRUCTURES", sourceEntityId: idA, targetEntityId: idB });
    const fuseStartEv = engine.step();
    expect(fuseStartEv.some((e) => e.type === "FUSION_STARTED")).toBe(true);
    expect(engine.snapshot().credits).toBe(creditsBeforeFuse); // zero merge fee

    const finishEv = engine.advance(90);
    expect(finishEv.some((e) => e.type === "FUSION_COMPLETED")).toBe(true);
    const fused = engine.snapshot().structures.find((s) => s.entityId === idB);
    expect(fused?.structureId).toBe("vulcan_shredder");
    expect(engine.snapshot().structures.length).toBe(1);
  });
});
