import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { FrontierSimEngine, type ContentPack } from "../../sim/index.js";

const content: ContentPack = JSON.parse(
  readFileSync(resolve(process.cwd(), "data/content.json"), "utf8")
) as ContentPack;

const TIER1_IDS = content.structures.filter((s) => s.tier === 1).map((s) => s.id);

describe("Locked Property-Based Invariants (invariants.prop)", () => {
  it("enforces zero-whiff line weapon geometry (triggerPerpWidth < hitPerpWidth)", () => {
    for (const s of content.structures) {
      if (s.pierceLine) {
        expect(s.triggerPerpWidth).toBeDefined();
        expect(s.hitPerpWidth).toBeDefined();
        expect(s.triggerPerpWidth!).toBeLessThan(s.hitPerpWidth!);
      }
    }
  });

  it("maintains credits conservation, BFS reachability, and zero NaN/Infinity across 200+ fuzz runs", () => {
    const actionArb = fc.oneof(
      fc.record({
        kind: fc.constant("PLACE" as const),
        x: fc.integer({ min: 0, max: 31 }),
        y: fc.integer({ min: 0, max: 19 }),
        structureIdx: fc.integer({ min: 0, max: TIER1_IDS.length - 1 })
      }),
      fc.record({
        kind: fc.constant("FUSE" as const),
        aIdx: fc.integer({ min: 0, max: 12 }),
        bIdx: fc.integer({ min: 0, max: 12 })
      }),
      fc.record({
        kind: fc.constant("SELL" as const),
        idx: fc.integer({ min: 0, max: 12 })
      }),
      fc.record({
        kind: fc.constant("START" as const)
      }),
      fc.record({
        kind: fc.constant("PERK" as const),
        idx: fc.integer({ min: 0, max: 2 })
      }),
      fc.record({
        kind: fc.constant("STEP" as const),
        ticks: fc.integer({ min: 1, max: 45 })
      })
    );

    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 0x7fffffff }),
        fc.array(actionArb, { minLength: 10, maxLength: 35 }),
        (seed, actions) => {
          const engine = new FrontierSimEngine(content, { seed });

          for (const action of actions) {
            const snap = engine.snapshot();
            if (snap.phase === "VICTORY" || snap.phase === "DEFEAT") break;

            switch (action.kind) {
              case "PLACE": {
                const sid = TIER1_IDS[action.structureIdx] ?? "pulse_turret";
                engine.enqueue({
                  tick: snap.tick,
                  type: "PLACE_STRUCTURE",
                  cellX: action.x,
                  cellY: action.y,
                  structureId: sid
                });
                engine.step();
                break;
              }
              case "FUSE": {
                if (snap.structures.length >= 2) {
                  const a = snap.structures[action.aIdx % snap.structures.length];
                  const b = snap.structures[action.bIdx % snap.structures.length];
                  if (a && b) {
                    engine.enqueue({
                      tick: snap.tick,
                      type: "FUSE_STRUCTURES",
                      sourceEntityId: a.entityId,
                      targetEntityId: b.entityId
                    });
                    engine.step();
                  }
                }
                break;
              }
              case "SELL": {
                if (snap.structures.length > 0) {
                  const target = snap.structures[action.idx % snap.structures.length];
                  if (target) {
                    engine.enqueue({
                      tick: snap.tick,
                      type: "SELL_STRUCTURE",
                      entityId: target.entityId
                    });
                    engine.step();
                  }
                }
                break;
              }
              case "START": {
                engine.enqueue({ tick: snap.tick, type: "START_WAVE" });
                engine.step();
                break;
              }
              case "PERK": {
                if (snap.phase === "DRAFT" && snap.pendingDraftOptions.length > 0) {
                  const p = snap.pendingDraftOptions[action.idx % snap.pendingDraftOptions.length];
                  if (p) {
                    engine.enqueue({ tick: snap.tick, type: "PICK_TECH_PERK", perkId: p });
                    engine.step();
                  }
                }
                break;
              }
              case "STEP": {
                engine.advance(action.ticks);
                break;
              }
            }

            const post = engine.snapshot();
            // Non-negative resources & lives
            expect(post.credits).toBeGreaterThanOrEqual(0);
            expect(post.coreLives).toBeGreaterThanOrEqual(0);
            expect(Number.isFinite(post.credits)).toBe(true);
            expect(Number.isFinite(post.coreLives)).toBe(true);

            // Exact credit conservation
            const audit = engine.getEconomyAudit();
            const earned =
              audit.startingCredits +
              audit.bounties +
              audit.stipends +
              audit.extractorIncome +
              audit.techPodIncome;
            const accounted = post.credits + audit.spent - audit.refunds;
            expect(accounted).toBe(earned);

            // Zero NaN/Infinity on structures & enemies
            for (const s of post.structures) {
              expect(Number.isFinite(s.hp)).toBe(true);
              expect(Number.isFinite(s.maxHp)).toBe(true);
            }
            for (const e of post.enemies) {
              expect(Number.isFinite(e.x)).toBe(true);
              expect(Number.isFinite(e.y)).toBe(true);
              expect(Number.isFinite(e.hp)).toBe(true);
              expect(Number.isFinite(e.effectiveArmor)).toBe(true);
            }

            // BFS reachability invariant: every Rift & live ground enemy remains reachable
            const dist = engine.getFlowTelemetry().dist;
            for (const r of post.rifts) {
              expect(dist[r.y]?.[r.x] ?? -1).toBeGreaterThanOrEqual(0);
            }
            for (const e of post.enemies) {
              if (e.domain !== "GROUND") continue;
              const cx = Math.max(0, Math.min(31, Math.floor(e.x)));
              const cy = Math.max(0, Math.min(19, Math.floor(e.y)));
              expect(dist[cy]?.[cx] ?? -1).toBeGreaterThanOrEqual(0);
            }
          }
        }
      ),
      { numRuns: 220 }
    );
  });
});
