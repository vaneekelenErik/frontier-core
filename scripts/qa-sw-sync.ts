import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { CLIENT_CACHE_NAME } from "../client/version.js";

const root = process.cwd();
const swPath = resolve(root, "public/sw.js");
const swCode = readFileSync(swPath, "utf8");

const match = swCode.match(/const\s+CACHE_NAME\s*=\s*"([^"]+)"/);
if (!match) {
  console.error("qa:sw FAILED: CACHE_NAME declaration not found in public/sw.js");
  process.exit(1);
}
const swCacheName = match[1];
if (swCacheName !== CLIENT_CACHE_NAME) {
  console.error(
    `qa:sw FAILED: CACHE_NAME mismatch (sw.js=${swCacheName}, client/version.ts=${CLIENT_CACHE_NAME})`
  );
  process.exit(1);
}

const requiredPublicFiles = [
  "index.html",
  "public/manifest.webmanifest",
  "public/assets/game_manifest.json",
  "public/assets/asset-pack.json"
];
for (const rel of requiredPublicFiles) {
  if (!existsSync(resolve(root, rel))) {
    console.error(`qa:sw FAILED: missing precached file ${rel}`);
    process.exit(1);
  }
}

console.log(`qa:sw PASS | CACHE_NAME=${swCacheName} matches client/version.ts | all core shell files present`);
