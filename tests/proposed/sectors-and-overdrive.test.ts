import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { FrontierSimEngine, type ContentPack } from "../../sim/index.js";
import {
  makeSingleStructureSpamBot,
  pylonChokepointFuseBot,
  randomValidBot,
  runBotMatch
} from "../bots/bots.js";

const content: ContentPack = JSON.parse(
  readFileSync(resolve(process.cwd(), "data/content.json"), "utf8")
) as ContentPack;

describe("Sectors II & III, Biome Mechanics & Core Overdrive (proposed)", () => {
  it("runs deterministic RunSave round-trips on Shattered Cryo-Moon and Spore-Crater Abyss", () => {
    for (const mapId of ["shattered_cryo_moon", "spore_crater_abyss"]) {
      const e = new FrontierSimEngine(content, { seed: 55123, mapId });
      e.enqueue({ tick: 0, type: "PLACE_STRUCTURE", cellX: 12, cellY: 9, structureId: "pulse_turret" });
      e.enqueue({ tick: 1, type: "START_WAVE" });
      e.advance(600);
      const save = e.serializeRunSave();
      const restored = FrontierSimEngine.fromRunSave(content, save);
      expect(restored.stateHash()).toBe(save.stateHash);
      e.advance(900);
      restored.advance(900);
      expect(restored.stateHash()).toBe(e.stateHash());
    }
  });

  it("cycles deterministic blizzards on Shattered Cryo-Moon (and never on Sector I)", () => {
    const s1 = new FrontierSimEngine(content, { seed: 77, mapId: "rust_basalt_badlands" });
    s1.enqueue({ tick: 0, type: "PLACE_STRUCTURE", cellX: 12, cellY: 9, structureId: "pulse_turret" });
    s1.enqueue({ tick: 0, type: "START_WAVE" });
    s1.advance(1200);
    expect(s1.snapshot().blizzardActive).toBe(false);

    const cryo = new FrontierSimEngine(content, { seed: 77, mapId: "shattered_cryo_moon", startingCreditsOverride: 2000 });
    // Keep one vanguard pod stalling/fighting slowly OR just launch waves 1-3 via early triggers
    cryo.enqueue({ tick: 0, type: "PLACE_STRUCTURE", cellX: 13, cellY: 9, structureId: "vanguard_drop_pod" });
    cryo.enqueue({ tick: 0, type: "START_WAVE" });
    cryo.advance(100);
    expect(cryo.snapshot().blizzardActive).toBe(false);
    // Keep wave combat running through tick 1150
    for (let i = 0; i < 20; i++) {
      const sn = cryo.snapshot();
      if (sn.phase === "PREP") cryo.enqueue({ tick: sn.tick, type: "START_WAVE" });
      if (sn.phase === "DRAFT" && sn.pendingDraftOptions[0]) {
        cryo.enqueue({ tick: sn.tick, type: "PICK_TECH_PERK", perkId: sn.pendingDraftOptions[0] });
      }
      cryo.advance(55);
      if (cryo.snapshot().tick >= 1120 && cryo.snapshot().phase === "COMBAT") break;
    }
    expect(cryo.snapshot().phase).toBe("COMBAT");
    expect(cryo.snapshot().blizzardActive).toBe(true);
    // Advance into calm window [1440..]
    const remainingToCalm = 1450 - cryo.snapshot().tick;
    cryo.advance(Math.max(1, remainingToCalm));
    expect(cryo.snapshot().blizzardActive).toBe(false);
  });

  it("charges and activates Core Overdrive cleanly", () => {
    const e = new FrontierSimEngine(content, { seed: 99, mapId: "rust_basalt_badlands", startingCreditsOverride: 2000 });
    // Rejected before 100% charge
    e.enqueue({ tick: 0, type: "CAST_OVERDRIVE" });
    const rej = e.step();
    expect(rej.some((ev) => ev.type === "COMMAND_REJECTED" && ev.reason === "COOLDOWN")).toBe(true);

    // Build defense so match stays alive across multiple waves
    e.enqueue({ tick: 1, type: "PLACE_STRUCTURE", cellX: 12, cellY: 9, structureId: "pulse_turret" });
    e.enqueue({ tick: 1, type: "PLACE_STRUCTURE", cellX: 13, cellY: 9, structureId: "seismic_mortar" });
    e.enqueue({ tick: 1, type: "PLACE_STRUCTURE", cellX: 12, cellY: 11, structureId: "pulse_turret" });
    e.enqueue({ tick: 2, type: "TRIGGER_RIFT_EARLY", riftId: "rift_north" });
    e.step();
    e.step();
    expect(e.snapshot().overdriveCharge).toBeGreaterThanOrEqual(25);

    // Trigger next waves early / advance combat until overdrive reaches 100
    for (let i = 0; i < 60 && e.snapshot().overdriveCharge < 100; i++) {
      const sn = e.snapshot();
      if (sn.phase === "DRAFT" && sn.pendingDraftOptions[0]) {
        e.enqueue({ tick: sn.tick, type: "PICK_TECH_PERK", perkId: sn.pendingDraftOptions[0] });
      } else if (sn.phase === "PREP") {
        const nextDormant = sn.rifts.find((r) => !r.awake);
        if (nextDormant) {
          e.enqueue({ tick: sn.tick, type: "TRIGGER_RIFT_EARLY", riftId: nextDormant.id });
        } else {
          e.enqueue({ tick: sn.tick, type: "START_WAVE" });
        }
      }
      e.advance(60);
    }
    expect(e.snapshot().overdriveCharge).toBeCloseTo(100, 1);

    e.enqueue({ tick: e.snapshot().tick, type: "CAST_OVERDRIVE" });
    const act = e.step();
    expect(act.some((ev) => ev.type === "OVERDRIVE_ACTIVATED")).toBe(true);
    expect(e.snapshot().overdriveCharge).toBe(0);
    expect(e.snapshot().overdriveActiveTicks).toBeGreaterThan(300);
  });

  it("keeps Sector II and Sector III solvable yet challenging across bot sweeps", () => {
    const seeds = Array.from({ length: 8 }, (_, i) => 2000 + i * 41);
    for (const mapId of ["shattered_cryo_moon", "spore_crater_abyss"]) {
      const randWin =
        seeds.filter((s) => runBotMatch(content, "rand", randomValidBot, s, mapId).won).length /
        seeds.length;
      const smartWin =
        seeds.filter((s) => runBotMatch(content, "smart", pylonChokepointFuseBot, s, mapId).won)
          .length / seeds.length;
      const cryoSpamWin =
        seeds.filter(
          (s) =>
            runBotMatch(
              content,
              "spam_cryo",
              makeSingleStructureSpamBot("cryo_grav_emitter"),
              s,
              mapId
            ).won
        ).length / seeds.length;
      console.log(
        `[${mapId}] Random=${(randWin * 100).toFixed(0)}% | Smart=${(smartWin * 100).toFixed(0)}% | CryoSpam=${(cryoSpamWin * 100).toFixed(0)}%`
      );
      expect(randWin).toBeLessThan(0.85);
      expect(smartWin).toBeGreaterThanOrEqual(0.5);
      expect(cryoSpamWin).toBeLessThan(0.75);
    }
  }, 60_000);
});
