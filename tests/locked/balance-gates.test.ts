import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { ContentPack } from "../../sim/index.js";
import {
  makeSingleStructureSpamBot,
  pylonChokepointFuseBot,
  randomValidBot,
  runBotMatch,
  type BotFn
} from "../bots/bots.js";

const content: ContentPack = JSON.parse(
  readFileSync(resolve(process.cwd(), "data/content.json"), "utf8")
) as ContentPack;

const SEEDS = Array.from({ length: 20 }, (_, i) => 1000 + i * 37);

function evaluateBot(name: string, bot: BotFn) {
  const results = SEEDS.map((seed) => runBotMatch(content, name, bot, seed));
  const wins = results.filter((r) => r.won).length;
  const winRate = wins / results.length;
  const avgWave = results.reduce((a, r) => a + r.finalWave, 0) / results.length;
  const avgLeaks = results.reduce((a, r) => a + r.totalLeaks, 0) / results.length;
  const avgFloat = results.reduce((a, r) => a + r.finalCredits, 0) / results.length;
  console.log(
    `${name.padEnd(28)} | ${String(results.length).padStart(5)} | ${(winRate * 100).toFixed(1).padStart(5)}% | ${avgWave.toFixed(1).padStart(7)} | ${avgLeaks.toFixed(1).padStart(8)} | ${avgFloat.toFixed(0).padStart(8)}`
  );
  return { name, winRate, avgWave, avgLeaks, avgFloat };
}

describe("Locked Headless Bot Balance Gates (Sector I — Rust-Basalt Badlands)", () => {
  it("satisfies Random < 85%, Smart >= 55%, and every SingleStructureSpam < 75%", () => {
    console.log("\nBot                          | Seeds |   Win% | AvgWave | AvgLeaks | AvgFloat");
    console.log("-----------------------------|-------|--------|---------|----------|---------");

    const randomRes = evaluateBot("RandomValidBot", randomValidBot);
    const smartRes = evaluateBot("PylonChokepointFuseBot", pylonChokepointFuseBot);
    const pulseSpam = evaluateBot(
      "Spam:pulse_turret",
      makeSingleStructureSpamBot("pulse_turret")
    );
    const mortarSpam = evaluateBot(
      "Spam:seismic_mortar",
      makeSingleStructureSpamBot("seismic_mortar")
    );
    const cryoSpam = evaluateBot(
      "Spam:cryo_grav_emitter",
      makeSingleStructureSpamBot("cryo_grav_emitter")
    );
    const vanguardSpam = evaluateBot(
      "Spam:vanguard_drop_pod",
      makeSingleStructureSpamBot("vanguard_drop_pod")
    );

    expect(randomRes.winRate).toBeLessThan(0.85);
    expect(smartRes.winRate).toBeGreaterThanOrEqual(0.55);
    expect(pulseSpam.winRate).toBeLessThan(0.75);
    expect(mortarSpam.winRate).toBeLessThan(0.75);
    expect(cryoSpam.winRate).toBeLessThan(0.75);
    expect(vanguardSpam.winRate).toBeLessThan(0.75);
  }, 60_000);
});
