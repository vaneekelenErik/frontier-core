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

interface ScenarioConfig {
  label: string;
  mapId: string;
  expectedBiome: string;
  width: number;
  height: number;
  screenshotPath: string;
  fuseCells: [{ x: number; y: number }, { x: number; y: number }];
  extraPlacements: Array<{ x: number; y: number; structureId: string }>;
  checkModals?: boolean;
}

const SCENARIOS: ScenarioConfig[] = [
  {
    label: "sector1-desktop",
    mapId: "rust_basalt_badlands",
    expectedBiome: "rust_basalt",
    width: 1280,
    height: 720,
    screenshotPath: "/tmp/fc_v14_sector1.png",
    fuseCells: [
      { x: 12, y: 9 },
      { x: 13, y: 9 }
    ],
    extraPlacements: [
      { x: 14, y: 6, structureId: "seismic_mortar" },
      { x: 12, y: 11, structureId: "vanguard_drop_pod" }
    ],
    checkModals: true
  },
  {
    label: "sector2-cryo",
    mapId: "shattered_cryo_moon",
    expectedBiome: "cryo_moon",
    width: 1280,
    height: 720,
    screenshotPath: "/tmp/fc_v14_sector2.png",
    fuseCells: [
      { x: 12, y: 6 },
      { x: 13, y: 6 }
    ],
    extraPlacements: [
      { x: 18, y: 6, structureId: "cryo_grav_emitter" },
      { x: 14, y: 6, structureId: "vanguard_drop_pod" }
    ]
  },
  {
    label: "sector3-spore",
    mapId: "spore_crater_abyss",
    expectedBiome: "spore_abyss",
    width: 1280,
    height: 720,
    screenshotPath: "/tmp/fc_v14_sector3.png",
    fuseCells: [
      { x: 14, y: 8 },
      { x: 17, y: 8 }
    ],
    extraPlacements: [
      { x: 14, y: 6, structureId: "relay_pylon" },
      { x: 13, y: 6, structureId: "vanguard_drop_pod" }
    ]
  },
  {
    label: "mobile-landscape",
    mapId: "rust_basalt_badlands",
    expectedBiome: "rust_basalt",
    width: 844,
    height: 390,
    screenshotPath: "/tmp/fc_v14_mobile.png",
    fuseCells: [
      { x: 12, y: 9 },
      { x: 13, y: 9 }
    ],
    extraPlacements: []
  }
];

async function verifyScenario(baseUrl: string, cfg: ScenarioConfig): Promise<void> {
  const browser = await chromium.launch({
    headless: true,
    executablePath: "/usr/bin/google-chrome",
    args: ["--no-sandbox", "--disable-dev-shm-usage"]
  });

  try {
    const page = await browser.newPage({ viewport: { width: cfg.width, height: cfg.height } });
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => {
      pageErrors.push(err.message);
    });

    const targetUrl = `${baseUrl}/?sector=${cfg.mapId}`;
    await page.goto(targetUrl, { waitUntil: "domcontentloaded" });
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
    if (!before || !before.ready) throw new Error(`[${cfg.label}] debug hook not ready`);
    if (before.activeBiome !== cfg.expectedBiome) {
      throw new Error(
        `[${cfg.label}] expected biome=${cfg.expectedBiome}, got ${before.activeBiome}`
      );
    }

    // Verify Sectors, Codex modals, and VIEW camera toggle cleanly on desktop Sector I
    if (cfg.checkModals) {
      await page.click("#btn-cam");
      const labelAfter1 = await page.textContent("#btn-cam");
      if (labelAfter1?.trim() !== "MAP") {
        throw new Error(`[${cfg.label}] expected #btn-cam='MAP' in overview, got '${labelAfter1}'`);
      }
      await page.click("#btn-cam");
      const labelAfter2 = await page.textContent("#btn-cam");
      if (labelAfter2?.trim() !== "VIEW") {
        throw new Error(`[${cfg.label}] expected #btn-cam='VIEW' in tactical, got '${labelAfter2}'`);
      }

      await page.click("#btn-sectors");
      await page.waitForSelector("#sectors-modal:not(.hidden)", { timeout: 5_000 });
      const sectorCardCount = await page.locator("#sectors-grid .sector-card").count();
      if (sectorCardCount !== 3) {
        throw new Error(`[${cfg.label}] expected 3 sector cards, got ${sectorCardCount}`);
      }
      await page.click("#sectors-close");
      await page.waitForSelector("#sectors-modal", { state: "hidden", timeout: 5_000 });

      await page.click("#btn-codex");
      await page.waitForSelector("#codex-modal:not(.hidden)", { timeout: 5_000 });
      const fusionCount = await page.locator("#codex-body .codex-item").count();
      if (fusionCount !== 7) {
        throw new Error(`[${cfg.label}] expected 7 fusion codex items, got ${fusionCount}`);
      }
      await page.click("#tab-enemies");
      const enemyCodexCount = await page.locator("#codex-body .codex-item").count();
      if (enemyCodexCount !== 6) {
        throw new Error(`[${cfg.label}] expected 6 enemy codex items, got ${enemyCodexCount}`);
      }
      await page.click("#codex-close");
      await page.waitForSelector("#codex-modal", { state: "hidden", timeout: 5_000 });
    }

    // Place 2 Pulse Turrets, fuse them, add extra showcase structures, start Wave 1 at 3x
    await page.click("#btn-speed-3");
    await page.evaluate((cells) => {
      const dbg = window.__TD_DEBUG__!;
      dbg.enqueueCommand({
        tick: dbg.tick,
        type: "PLACE_STRUCTURE",
        cellX: cells[0].x,
        cellY: cells[0].y,
        structureId: "pulse_turret"
      });
      dbg.enqueueCommand({
        tick: dbg.tick,
        type: "PLACE_STRUCTURE",
        cellX: cells[1].x,
        cellY: cells[1].y,
        structureId: "pulse_turret"
      });
    }, cfg.fuseCells);

    await page.waitForFunction(
      () => (window.__TD_DEBUG__?.structureCount ?? 0) >= 2,
      null,
      { timeout: 8_000 }
    );

    const mid = await page.evaluate(() => ({ ...window.__TD_DEBUG__ }));
    await page.evaluate((extras) => {
      const dbg = window.__TD_DEBUG__!;
      dbg.enqueueCommand({
        tick: dbg.tick,
        type: "FUSE_STRUCTURES",
        sourceEntityId: 1,
        targetEntityId: 2
      });
      for (const ex of extras) {
        dbg.enqueueCommand({
          tick: dbg.tick,
          type: "PLACE_STRUCTURE",
          cellX: ex.x,
          cellY: ex.y,
          structureId: ex.structureId
        });
      }
      dbg.enqueueCommand({ tick: dbg.tick, type: "START_WAVE" });
    }, cfg.extraPlacements);

    await page.waitForFunction(
      (startTick: number) =>
        (window.__TD_DEBUG__?.tick ?? 0) >= startTick + 90 &&
        window.__TD_DEBUG__?.phase === "COMBAT",
      mid.tick ?? 0,
      { timeout: 12_000 }
    );

    // Wait briefly until enemies emerge along the canyon trail
    await page
      .waitForFunction(() => (window.__TD_DEBUG__?.enemyCount ?? 0) >= 2, null, {
        timeout: 10_000
      })
      .catch(() => {});

    const after = await page.evaluate(() => ({ ...window.__TD_DEBUG__ }));

    // Dismiss onboarding callout? Keep screenshots representative; dismiss only on mobile if overlapping? Actually check with screenshot!
    await page.screenshot({ path: cfg.screenshotPath });

    // Verify HUD elements & viewport bounds
    const uiCheck = await page.evaluate(() => {
      const top = document.getElementById("top-bar")?.getBoundingClientRect();
      const dock = document.getElementById("build-dock")?.getBoundingClientRect();
      const odBtn = document.getElementById("btn-overdrive")?.getBoundingClientRect();
      const thumbCount = document.querySelectorAll("#build-dock img.build-thumb").length;
      const radarCount = document.querySelectorAll("#radar-chips .radar-chip").length;
      return {
        vw: window.innerWidth,
        vh: window.innerHeight,
        topRight: top?.right ?? 0,
        dockBottom: dock?.bottom ?? 0,
        dockRight: dock?.right ?? 0,
        odExists: Boolean(odBtn && odBtn.width > 0),
        thumbCount,
        radarCount
      };
    });

    const expectedStructCount = 1 + cfg.extraPlacements.length;

    if (consoleErrors.length > 0) {
      throw new Error(`[${cfg.label}] console errors: ${consoleErrors.join(" | ")}`);
    }
    if (pageErrors.length > 0) {
      throw new Error(`[${cfg.label}] page errors: ${pageErrors.join(" | ")}`);
    }
    if ((after.tick ?? 0) <= (before.tick ?? 0)) {
      throw new Error(`[${cfg.label}] tick did not advance`);
    }
    if (after.stateHash === before.stateHash) {
      throw new Error(`[${cfg.label}] stateHash did not change`);
    }
    if (after.structureCount !== expectedStructCount) {
      throw new Error(
        `[${cfg.label}] expected ${expectedStructCount} structures, got ${after.structureCount}`
      );
    }
    if ((after.credits ?? Infinity) >= (before.credits ?? 0)) {
      throw new Error(`[${cfg.label}] credits did not decrease after placements`);
    }
    if (uiCheck.dockBottom > uiCheck.vh + 2) {
      throw new Error(`[${cfg.label}] build dock clipped past viewport bottom`);
    }
    if (!uiCheck.odExists) {
      throw new Error(`[${cfg.label}] Core Overdrive button missing`);
    }
    if (requireAssetPack && uiCheck.thumbCount < 5) {
      throw new Error(`[${cfg.label}] expected >=5 build dock thumbnails, got ${uiCheck.thumbCount}`);
    }
    if (uiCheck.radarCount < 1) {
      throw new Error(`[${cfg.label}] expected >=1 wave radar chip, got ${uiCheck.radarCount}`);
    }

    console.log(
      `PASS [${cfg.label}] ${cfg.width}x${cfg.height} | biome=${after.activeBiome} | tick ${before.tick}->${after.tick} | credits ${before.credits}->${after.credits} | structs=${after.structureCount} | enemies=${after.enemyCount} | thumbs=${uiCheck.thumbCount} | radar=${uiCheck.radarCount} | spriteMode=${after.spriteMode} | hash=${after.stateHash}`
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
    for (const cfg of SCENARIOS) {
      await verifyScenario(server.url, cfg);
    }
    console.log("PLAYWRIGHT MULTI-SECTOR E2E VERIFICATION PASSED.");
  } finally {
    await server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
