import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import type { ContentPack } from "../sim/types.js";
import { validateContentPack } from "../sim/validator.js";

const root = process.cwd();
const schemaPath = resolve(root, "data/content.schema.json");
const contentPath = resolve(root, "data/content.json");

const schema = JSON.parse(readFileSync(schemaPath, "utf8")) as object;
const content = JSON.parse(readFileSync(contentPath, "utf8")) as ContentPack;

const ajv = new Ajv2020({ allErrors: true, strict: true });
addFormats(ajv);
const validateSchema = ajv.compile(schema);
const schemaOk = validateSchema(content);

if (!schemaOk) {
  console.error("Schema validation FAILED:");
  for (const err of validateSchema.errors ?? []) {
    console.error(`  - ${err.instancePath || "/"} ${err.message}`);
  }
  process.exit(1);
}
console.log("Schema validation: PASS (JSON Schema Draft 2020-12)");

const report = validateContentPack(content);

console.log("\n=== Fusion Efficiency Table ===");
console.log("Fusion                     | Cost      | Combat | InDPS  | OutDPS | Ratio  | Status");
console.log("---------------------------|-----------|--------|--------|--------|--------|-------");
for (const f of report.fusions) {
  const ratioStr = f.efficiencyRatio === null ? "   n/a" : f.efficiencyRatio.toFixed(3).padStart(6);
  const status = f.passed ? "PASS" : "FAIL";
  console.log(
    `${f.resultId.padEnd(26)} | ${String(f.inputCostSum).padStart(3)}->${String(f.resultCost).padStart(3)}  | ${String(f.isCombat).padEnd(6)} | ${f.inputDpsSum.toFixed(2).padStart(6)} | ${f.resultDps.toFixed(2).padStart(6)} | ${ratioStr} | ${status}`
  );
}

for (const map of report.maps) {
  console.log(`\n=== Map: ${map.mapId} ===`);
  console.log(
    `Geysers reachable: ${map.geysersReachable ? "PASS" : "FAIL"} | Tech Pods reachable: ${map.techPodsReachable ? "PASS" : "FAIL"}`
  );
  console.log("Rift             | Pos     | Wake | BFS Dist | Reachable");
  console.log("-----------------|---------|------|----------|----------");
  for (const r of map.rifts) {
    console.log(
      `${r.riftId.padEnd(16)} | (${String(r.x).padStart(2)},${String(r.y).padStart(2)}) | W${String(r.wakeWave).padEnd(3)} | ${String(r.bfsDistance ?? "N/A").padStart(8)} | ${r.reachable ? "PASS" : "FAIL"}`
    );
  }

  console.log("\nWave | Active Rifts                                     | G(w)   | EHP(w)   | Exp(s) | R_w   | Status");
  console.log("-----|--------------------------------------------------|--------|----------|--------|-------|-------");
  for (const w of map.waves) {
    console.log(
      `W${String(w.wave).padStart(2, "0")}  | ${w.activeRifts.join(", ").padEnd(48)} | ${String(w.cumulativeCredits).padStart(6)} | ${w.totalWaveEhp.toFixed(1).padStart(8)} | ${w.meanExposureSec.toFixed(2).padStart(6)} | ${w.closureRatio.toFixed(3)} | ${w.passed ? "PASS" : "FAIL"}`
    );
  }
}

if (!report.ok) {
  console.error("\nSemantic/Geometry/Closure validation FAILED:");
  for (const err of report.errors) {
    console.error(`  - ${err}`);
  }
  process.exit(1);
}

console.log("\nALL DATA VALIDATION CHECKS PASSED.");
