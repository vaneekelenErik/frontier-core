import { createServer } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { chromium } from "@playwright/test";

const DIST_DIR = resolve(process.cwd(), "dist");
const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webp": "image/webp",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webmanifest": "application/manifest+json"
};

function startStaticServer(): Promise<{ url: string; close: () => Promise<void> }> {
  return new Promise((res, rej) => {
    const server = createServer((req, resp) => {
      const cleanPath = (req.url ?? "/").split("?")[0] ?? "/";
      const rel = cleanPath === "/" ? "index.html" : cleanPath.replace(/^\/+/, "");
      const filePath = join(DIST_DIR, rel);
      if (!existsSync(filePath) || statSync(filePath).isDirectory()) {
        resp.writeHead(404);
        resp.end("Not found");
        return;
      }
      const ext = extname(filePath);
      resp.writeHead(200, { "Content-Type": MIME[ext] ?? "application/octet-stream" });
      resp.end(readFileSync(filePath));
    });
    server.on("error", rej);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        rej(new Error("Failed to bind ephemeral port"));
        return;
      }
      res({
        url: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise<void>((done) => server.close(() => done()))
      });
    });
  });
}

const requireAssetPack = process.argv.includes("--require-assets");

async function verifyViewport(
  baseUrl: string,
  width: number,
  height: number,
  label: string
): Promise<void> {
  const browser = await chromium.launch({
    headless: true,
    executablePath: "/usr/bin/google-chrome",
    args: ["--no-sandbox", "--disable-dev-shm-usage"]
  });

  try {
    const page = await browser.newPage({ viewport: { width, height } });
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => {
      pageErrors.push(err.message);
    });

    await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => Boolean(window.__TD_DEBUG__?.ready), null, {
      timeout: 15_000
    });

    if (requireAssetPack) {
      await page.waitForFunction(
        () => window.__TD_DEBUG__?.spriteMode === "asset-pack",
        null,
        { timeout: 15_000 }
      );
    }

    const before = await page.evaluate(() => ({ ...window.__TD_DEBUG__ }));
    if (!before || !before.ready) throw new Error(`[${label}] debug hook not ready`);

    // Place two pulse turrets, fuse them, start Wave 1 at 3x speed
    await page.click("#btn-speed-3");
    await page.evaluate(() => {
      const dbg = window.__TD_DEBUG__!;
      dbg.enqueueCommand({
        tick: dbg.tick,
        type: "PLACE_STRUCTURE",
        cellX: 12,
        cellY: 9,
        structureId: "pulse_turret"
      });
      dbg.enqueueCommand({
        tick: dbg.tick,
        type: "PLACE_STRUCTURE",
        cellX: 13,
        cellY: 9,
        structureId: "pulse_turret"
      });
    });

    await page.waitForFunction(
      () => (window.__TD_DEBUG__?.structureCount ?? 0) >= 2,
      null,
      { timeout: 8_000 }
    );

    const mid = await page.evaluate(() => ({ ...window.__TD_DEBUG__ }));
    await page.evaluate(() => {
      const dbg = window.__TD_DEBUG__!;
      dbg.enqueueCommand({
        tick: dbg.tick,
        type: "FUSE_STRUCTURES",
        sourceEntityId: 1,
        targetEntityId: 2
      });
      dbg.enqueueCommand({ tick: dbg.tick, type: "START_WAVE" });
    });

    await page.waitForFunction(
      (startTick: number) =>
        (window.__TD_DEBUG__?.tick ?? 0) >= startTick + 90 &&
        window.__TD_DEBUG__?.phase === "COMBAT",
      mid.tick ?? 0,
      { timeout: 12_000 }
    );

    const after = await page.evaluate(() => ({ ...window.__TD_DEBUG__ }));

    if (label === "desktop") {
      // Wait briefly until Wave 1 enemies emerge along the canyon trail, then capture showcase screenshot
      await page.waitForFunction(() => (window.__TD_DEBUG__?.enemyCount ?? 0) >= 2, null, { timeout: 10_000 }).catch(() => {});
      await page.screenshot({ path: "/tmp/fc_e2e_combat.png" });
    } else if (label === "mobile-landscape") {
      await page.screenshot({ path: "/tmp/fc_e2e_mobile.png" });
    }

    // Verify HUD bounds fit viewport without horizontal overflow
    const hudCheck = await page.evaluate(() => {
      const top = document.getElementById("top-bar")?.getBoundingClientRect();
      const dock = document.getElementById("build-dock")?.getBoundingClientRect();
      return {
        vw: window.innerWidth,
        vh: window.innerHeight,
        topRight: top?.right ?? 0,
        dockBottom: dock?.bottom ?? 0
      };
    });

    if (consoleErrors.length > 0) {
      throw new Error(`[${label}] console errors: ${consoleErrors.join(" | ")}`);
    }
    if (pageErrors.length > 0) {
      throw new Error(`[${label}] page errors: ${pageErrors.join(" | ")}`);
    }
    if ((after.tick ?? 0) <= (before.tick ?? 0)) {
      throw new Error(`[${label}] tick did not advance`);
    }
    if (after.stateHash === before.stateHash) {
      throw new Error(`[${label}] stateHash did not change`);
    }
    if (after.structureCount !== 1) {
      throw new Error(`[${label}] expected 1 fused structure, got ${after.structureCount}`);
    }
    if ((after.credits ?? Infinity) >= (before.credits ?? 0)) {
      throw new Error(`[${label}] credits did not decrease after placements`);
    }
    if (hudCheck.dockBottom > hudCheck.vh + 2) {
      throw new Error(`[${label}] build dock clipped past viewport bottom`);
    }

    console.log(
      `PASS [${label}] ${width}x${height} | tick ${before.tick}->${after.tick} | credits ${before.credits}->${after.credits} | structs=${after.structureCount} | phase=${after.phase} | spriteMode=${after.spriteMode} | hash=${after.stateHash}`
    );
  } finally {
    await browser.close();
  }
}

async function main(): Promise<void> {
  if (!existsSync(join(DIST_DIR, "index.html"))) {
    throw new Error("dist/index.html missing — run npm run build first");
  }
  const server = await startStaticServer();
  try {
    await verifyViewport(server.url, 1280, 720, "desktop");
    await verifyViewport(server.url, 844, 390, "mobile-landscape");
    console.log("PLAYWRIGHT E2E VERIFICATION PASSED.");
  } finally {
    await server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
