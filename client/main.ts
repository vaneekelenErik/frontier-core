import contentJson from "../data/content.json";
import {
  FrontierSimEngine,
  type Command,
  type ContentPack,
  type SimEvent,
  type SimSnapshot,
  type StructureDef,
  type TargetPriority
} from "../sim/index.js";
import { loadAssetPack } from "./assets.js";
import { ProceduralAudio } from "./audio.js";
import { BasinCamera } from "./camera.js";
import { FxRng } from "./fxRng.js";
import { FrontierRenderer, type InteractionState, type RenderFxItem } from "./renderer.js";
import {
  clearRunSave,
  loadMetaSave,
  readDebugFlags,
  saveMetaSave,
  saveRunSave
} from "./storage.js";

declare global {
  interface Window {
    __TD_DEBUG__?: {
      ready: boolean;
      tick: number;
      stateHash: string;
      credits: number;
      lives: number;
      wave: number;
      phase: string;
      outcome: string | null;
      structureCount: number;
      enemyCount: number;
      poweredCount: number;
      brownoutCount: number;
      spriteMode: "greybox" | "asset-pack";
      enqueueCommand: (cmd: Command) => void;
    };
  }
}

const content = contentJson as unknown as ContentPack;
const FIXED_DT = 1 / content.constants.fixedHz;
const MAX_SUBSTEPS = content.constants.maxSubsteps;
const PRIORITIES: TargetPriority[] = ["FIRST", "LAST", "STRONGEST", "CLOSEST"];

const debugFlags = readDebugFlags();
let engine = new FrontierSimEngine(content, {
  seed: 20261220,
  startingCreditsOverride: debugFlags.testMode ? 99999 : undefined
});

const metaSave = loadMetaSave();
const audio = new ProceduralAudio();
const canvas = document.getElementById("game-canvas") as HTMLCanvasElement;
const renderer = new FrontierRenderer(canvas);
const camera = new BasinCamera(engine.getMap().width, engine.getMap().height);

const buildDefs: StructureDef[] = content.structures.filter((s) => s.tier === 1);
const defById = new Map(content.structures.map((s) => [s.id, s]));

let prevSnap: Readonly<SimSnapshot> = engine.snapshot();
let currSnap: Readonly<SimSnapshot> = prevSnap;
let accumulator = 0;
let gameSpeed = 1;
let paused = false;
let lastFrameMs = performance.now();
let timeSec = 0;
let toastTimer = 0;
let infoOpen = false;
let spriteMode: "greybox" | "asset-pack" = "greybox";
let lastModalKey = "";
const fxList: RenderFxItem[] = [];

const interaction: InteractionState = {
  selectedBuildId: "relay_pylon",
  selectedEntityId: null,
  hoverCell: null,
  dragFuseSourceId: null,
  dragPointerWorld: null,
  rallyModeEntityId: null
};

// DOM references
const hudWave = document.getElementById("hud-wave")!;
const hudCredits = document.getElementById("hud-credits")!;
const hudLives = document.getElementById("hud-lives")!;
const hudGrid = document.getElementById("hud-grid")!;
const btnStartWave = document.getElementById("btn-start-wave") as HTMLButtonElement;
const btnThumper = document.getElementById("btn-thumper") as HTMLButtonElement;
const btnPause = document.getElementById("btn-pause") as HTMLButtonElement;
const btnMute = document.getElementById("btn-mute") as HTMLButtonElement;
const speedButtons = Array.from(document.querySelectorAll<HTMLButtonElement>(".speed-btn"));
const toastBar = document.getElementById("toast-bar")!;
const buildDock = document.getElementById("build-dock")!;
const jitCallout = document.getElementById("jit-callout")!;
const jitDismiss = document.getElementById("jit-dismiss")!;
const inspector = document.getElementById("inspector")!;
const inspName = document.getElementById("insp-name")!;
const inspSub = document.getElementById("insp-sub")!;
const inspHp = document.getElementById("insp-hp")!;
const inspDmg = document.getElementById("insp-dmg")!;
const inspRof = document.getElementById("insp-rof")!;
const inspRng = document.getElementById("insp-rng")!;
const inspInfoPanel = document.getElementById("insp-info-panel")!;
const inspInfoBtn = document.getElementById("insp-info-btn")!;
const inspCloseBtn = document.getElementById("insp-close-btn")!;
const inspPriorityBtn = document.getElementById("insp-priority")!;
const inspRallyBtn = document.getElementById("insp-rally")!;
const inspSellBtn = document.getElementById("insp-sell")!;
const draftModal = document.getElementById("draft-modal")!;
const draftOptions = document.getElementById("draft-options")!;
const endModal = document.getElementById("end-modal")!;
const endTitle = document.getElementById("end-title")!;
const endSummary = document.getElementById("end-summary")!;
const endStars = document.getElementById("end-stars")!;
const btnRestart = document.getElementById("btn-restart")!;

function showToast(msg: string): void {
  toastBar.textContent = msg;
  toastBar.classList.remove("hidden");
  toastTimer = 2.0;
}

function enqueue(cmd: Command): void {
  audio.unlock();
  engine.enqueue({ ...cmd, tick: engine.snapshot().tick });
}

const ROLE_LABELS: Record<string, string> = {
  POWER: "POWER",
  SWARM_DPS: "SWARM",
  ARTILLERY: "SPLASH",
  CONTROL: "SLOW",
  BLOCKER: "SQUAD",
  ECONOMY: "MINER"
};

function renderBuildDock(): void {
  buildDock.innerHTML = "";
  buildDefs.forEach((def, idx) => {
    const btn = document.createElement("button");
    btn.className = "build-card";
    btn.dataset.id = def.id;
    btn.innerHTML = `
      <span class="build-key">${idx + 1}</span>
      <span class="build-name">${def.name}</span>
      <span class="build-meta">
        <span>${ROLE_LABELS[def.role] ?? def.role}</span>
        <span class="build-cost">${def.cost}c</span>
      </span>
    `;
    btn.addEventListener("click", () => {
      audio.unlock();
      interaction.selectedBuildId =
        interaction.selectedBuildId === def.id ? null : def.id;
      interaction.selectedEntityId = null;
      interaction.rallyModeEntityId = null;
      syncHud();
    });
    buildDock.appendChild(btn);
  });
}

function syncHud(): void {
  const snap = currSnap;
  hudWave.textContent = `${snap.wave}/${snap.totalWaves}`;
  hudCredits.textContent = String(snap.credits);
  hudLives.textContent = String(snap.coreLives);
  const powered = snap.structures.filter((s) => s.powered).length;
  const brownout = snap.structures.length - powered;
  hudGrid.textContent = `${powered}/${snap.structures.length}`;
  if (brownout > 0) {
    hudGrid.style.color = "#ffb443";
  } else {
    hudGrid.style.color = "";
  }

  // Dock selection & affordability
  for (const el of buildDock.querySelectorAll<HTMLButtonElement>(".build-card")) {
    const id = el.dataset.id ?? "";
    const def = defById.get(id);
    el.classList.toggle("selected", interaction.selectedBuildId === id);
    el.classList.toggle("unaffordable", def ? snap.credits < def.cost : false);
  }

  // Wave / Thumper buttons
  btnStartWave.disabled = snap.phase !== "PREP";
  btnStartWave.textContent =
    snap.phase === "PREP" ? `LAUNCH W${snap.wave}` : snap.phase === "COMBAT" ? `W${snap.wave} LIVE` : snap.phase;
  const nextDormant = snap.rifts.find((r) => !r.awake);
  btnThumper.classList.toggle("hidden", !(snap.phase === "PREP" && nextDormant));

  // Inspector
  const sel =
    interaction.selectedEntityId !== null
      ? snap.structures.find((s) => s.entityId === interaction.selectedEntityId)
      : undefined;
  if (!sel) {
    inspector.classList.add("hidden");
  } else {
    const def = defById.get(sel.structureId);
    inspector.classList.remove("hidden");
    inspName.textContent = def?.name ?? sel.structureId;
    inspSub.textContent = `T${def?.tier ?? 1} · ${sel.powered ? "ONLINE" : "BROWNOUT (50% ARMOR)"}`;
    inspSub.style.color = sel.powered ? "#38e0ff" : "#ffb443";
    inspHp.textContent = `${Math.ceil(sel.hp)}/${sel.maxHp}`;
    inspDmg.textContent = String((def?.damage ?? 0) * (def?.projectileCount ?? 1) * (def?.squadCount ?? 1));
    inspRof.textContent = def?.fireRate ? def.fireRate.toFixed(2) : "—";
    inspRng.textContent = def?.range ? def.range.toFixed(1) : def?.powerRadius ? `${def.powerRadius}P` : "—";
    inspPriorityBtn.textContent = `PRIO: ${sel.priority}`;
    inspRallyBtn.classList.toggle("hidden", !def?.squadCount);
    inspInfoPanel.classList.toggle("hidden", !infoOpen);
    if (infoOpen && def) {
      const recipes = content.fusions
        .filter((f) => f.inputA === def.id || f.inputB === def.id)
        .map((f) => {
          const other = f.inputA === def.id ? f.inputB : f.inputA;
          return `${defById.get(other)?.name ?? other} → ${defById.get(f.resultId)?.name ?? f.resultId}`;
        });
      inspInfoPanel.innerHTML = recipes.length
        ? `<strong>Fusions:</strong><br/>${recipes.join("<br/>")}`
        : `Role: ${def.role}. Placement: ${def.placement.join("/")}.`;
    }
  }

  // Tech perk draft modal
  if (snap.phase === "DRAFT" && snap.pendingDraftOptions.length > 0) {
    const key = `DRAFT:${snap.wave}:${snap.pendingDraftOptions.join(",")}`;
    if (lastModalKey !== key) {
      lastModalKey = key;
      draftOptions.innerHTML = "";
      for (const pid of snap.pendingDraftOptions) {
        const perk = content.techPerks.find((p) => p.id === pid);
        if (!perk) continue;
        const card = document.createElement("button");
        card.className = "draft-card";
        card.innerHTML = `<h3>${perk.name}</h3><p>${perk.description}</p>`;
        card.addEventListener("click", () => {
          enqueue({ tick: currSnap.tick, type: "PICK_TECH_PERK", perkId: perk.id });
          draftModal.classList.add("hidden");
          lastModalKey = "";
        });
        draftOptions.appendChild(card);
      }
      draftModal.classList.remove("hidden");
    }
  } else {
    draftModal.classList.add("hidden");
  }

  // Victory / Defeat modal
  if (snap.phase === "VICTORY" || snap.phase === "DEFEAT") {
    const key = `END:${snap.phase}`;
    if (lastModalKey !== key) {
      lastModalKey = key;
      endTitle.textContent = snap.phase === "VICTORY" ? "SECTOR SECURED" : "COLONY CORE LOST";
      endSummary.textContent =
        snap.phase === "VICTORY"
          ? `Held through Wave ${snap.wave}/${snap.totalWaves} with ${snap.coreLives} Core Integrity remaining.`
          : `Overrun on Wave ${snap.wave}/${snap.totalWaves}. Expand relays and fuse counter-turrets.`;
      const ratio = snap.coreLives / snap.maxCoreLives;
      const stars = snap.phase === "VICTORY" ? (ratio >= 0.9 ? 3 : ratio >= 0.5 ? 2 : 1) : 0;
      endStars.textContent = "★".repeat(stars) + "☆".repeat(3 - stars);
      if (stars > (metaSave.starsByMap[snap.mapId] ?? 0)) {
        metaSave.starsByMap[snap.mapId] = stars;
        saveMetaSave(metaSave);
      }
      clearRunSave();
      endModal.classList.remove("hidden");
    }
  } else {
    endModal.classList.add("hidden");
  }

  // Update Playwright debug hook
  window.__TD_DEBUG__ = {
    ready: true,
    tick: snap.tick,
    stateHash: engine.stateHash(),
    credits: snap.credits,
    lives: snap.coreLives,
    wave: snap.wave,
    phase: snap.phase,
    outcome: snap.phase === "VICTORY" || snap.phase === "DEFEAT" ? snap.phase : null,
    structureCount: snap.structures.length,
    enemyCount: snap.enemies.length,
    poweredCount: powered,
    brownoutCount: brownout,
    spriteMode,
    enqueueCommand: (cmd: Command) => {
      engine.enqueue({ ...cmd, tick: engine.snapshot().tick });
    }
  };
}

function handleEvents(events: readonly SimEvent[]): void {
  for (const ev of events) {
    switch (ev.type) {
      case "STRUCTURE_PLACED":
        audio.playPlace();
        saveRunSave(engine.serializeRunSave());
        break;
      case "COMMAND_REJECTED":
        audio.playReject();
        showToast(`Blocked: ${ev.reason.replace(/_/g, " ")}`);
        break;
      case "FUSION_STARTED":
        audio.playFuse();
        showToast("Weld-drone fusing structure...");
        break;
      case "FUSION_COMPLETED":
        audio.playFuse();
        showToast(`Fused: ${defById.get(ev.structureId)?.name ?? ev.structureId}!`);
        saveRunSave(engine.serializeRunSave());
        break;
      case "POWER_GRID_UPDATED":
        if (ev.brownoutCount > 0) {
          audio.playBrownout();
          showToast(`Brownout! ${ev.brownoutCount} structure(s) offline`);
        }
        break;
      case "RIFT_AWAKENED":
        showToast(ev.early ? `Early Wake: ${ev.riftId}!` : `Rift Active: ${ev.riftId}`);
        break;
      case "WAVE_STARTED":
        audio.playWaveStart();
        break;
      case "WAVE_CLEARED":
        audio.playWaveClear();
        saveRunSave(engine.serializeRunSave());
        break;
      case "DAMAGE_DEALT":
        renderer.notifyHit(ev.targetId);
        break;
      case "ENEMY_KILLED":
        audio.playKill();
        renderer.notifyKill(ev.x, ev.y, ev.bounty);
        break;
    }
  }
}

const shakeRng = new FxRng(0x9f1e2d3c);
let shakeMag = 0;

function drainCombatFx(): void {
  const incoming = engine.consumeEffects();
  for (const e of incoming) {
    renderer.notifyShot(e.fromX, e.fromY, e.toX, e.toY, currSnap, e.kind);
    if (e.kind === "SPLASH" || e.kind === "EMP" || e.kind === "FUSION") {
      shakeMag = Math.min(5, Math.max(shakeMag, e.kind === "EMP" ? 4.5 : e.kind === "FUSION" ? 3.5 : 2.2));
    }
    fxList.push({
      kind: e.kind,
      fromX: e.fromX,
      fromY: e.fromY,
      toX: e.toX,
      toY: e.toY,
      radius: e.radius ?? 0.5,
      age: 0,
      duration:
        e.kind === "FUSION" || e.kind === "EMP"
          ? 0.72
          : e.kind === "SPLASH"
            ? 0.56
            : e.kind === "CRYO"
              ? 0.36
              : e.kind === "BEAM"
                ? 0.22
                : 0.16
    });
  }
  if (fxList.length > 180) {
    fxList.splice(0, fxList.length - 180);
  }
}

// Pointer / Touch / Pan / Drag-to-Fuse Handling
let isPointerDown = false;
let isPanning = false;
let downX = 0;
let downY = 0;
let lastX = 0;
let lastY = 0;
const DEAD_ZONE_PX = 10;

function cellFromClient(clientX: number, clientY: number): { x: number; y: number; wx: number; wy: number } {
  const rect = canvas.getBoundingClientRect();
  const sx = clientX - rect.left;
  const sy = clientY - rect.top;
  const world = camera.screenToWorld(sx, sy);
  return { x: Math.floor(world.x), y: Math.floor(world.y), wx: world.x, wy: world.y };
}

canvas.addEventListener("pointerdown", (e) => {
  audio.unlock();
  isPointerDown = true;
  isPanning = false;
  downX = lastX = e.clientX;
  downY = lastY = e.clientY;
  canvas.setPointerCapture(e.pointerId);

  const pos = cellFromClient(e.clientX, e.clientY);
  interaction.hoverCell = { x: pos.x, y: pos.y };

  // Start drag-to-fuse if grabbing an existing powered structure
  const hit = currSnap.structures.find((s) => s.cellX === pos.x && s.cellY === pos.y);
  if (hit && hit.powered && !hit.fusingIntoId && e.button === 0 && !interaction.rallyModeEntityId) {
    interaction.dragFuseSourceId = hit.entityId;
    interaction.dragPointerWorld = { x: pos.wx, y: pos.wy };
  }
});

canvas.addEventListener("pointermove", (e) => {
  const pos = cellFromClient(e.clientX, e.clientY);
  interaction.hoverCell = { x: pos.x, y: pos.y };
  if (!isPointerDown) return;

  const moved = Math.hypot(e.clientX - downX, e.clientY - downY);
  if (interaction.dragFuseSourceId !== null) {
    interaction.dragPointerWorld = { x: pos.wx, y: pos.wy };
    return;
  }
  if (moved > DEAD_ZONE_PX) {
    isPanning = true;
    camera.panByScreenDelta(e.clientX - lastX, e.clientY - lastY);
  }
  lastX = e.clientX;
  lastY = e.clientY;
});

canvas.addEventListener("pointerup", (e) => {
  if (!isPointerDown) return;
  isPointerDown = false;
  const pos = cellFromClient(e.clientX, e.clientY);
  const moved = Math.hypot(e.clientX - downX, e.clientY - downY);

  if (interaction.dragFuseSourceId !== null) {
    const srcId = interaction.dragFuseSourceId;
    interaction.dragFuseSourceId = null;
    interaction.dragPointerWorld = null;
    const dst = currSnap.structures.find((s) => s.cellX === pos.x && s.cellY === pos.y);
    if (dst && dst.entityId !== srcId && moved > DEAD_ZONE_PX) {
      enqueue({
        tick: currSnap.tick,
        type: "FUSE_STRUCTURES",
        sourceEntityId: srcId,
        targetEntityId: dst.entityId
      });
      return;
    }
  }

  if (isPanning) {
    isPanning = false;
    return;
  }

  if (interaction.rallyModeEntityId !== null) {
    enqueue({
      tick: currSnap.tick,
      type: "RALLY_UNIT",
      entityId: interaction.rallyModeEntityId,
      worldX: pos.wx,
      worldY: pos.wy
    });
    interaction.rallyModeEntityId = null;
    showToast("Squad rally updated");
    return;
  }

  const existing = currSnap.structures.find((s) => s.cellX === pos.x && s.cellY === pos.y);
  if (existing) {
    interaction.selectedEntityId = existing.entityId;
    interaction.selectedBuildId = null;
    infoOpen = false;
    syncHud();
    return;
  }

  if (interaction.selectedBuildId) {
    enqueue({
      tick: currSnap.tick,
      type: "PLACE_STRUCTURE",
      cellX: pos.x,
      cellY: pos.y,
      structureId: interaction.selectedBuildId
    });
  } else {
    interaction.selectedEntityId = null;
    syncHud();
  }
});

canvas.addEventListener(
  "wheel",
  (e) => {
    e.preventDefault();
    const rect = canvas.getBoundingClientRect();
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    camera.zoomBy(factor, e.clientX - rect.left, e.clientY - rect.top);
  },
  { passive: false }
);

// HUD & keyboard bindings
btnStartWave.addEventListener("click", () => {
  enqueue({ tick: currSnap.tick, type: "START_WAVE" });
});
btnThumper.addEventListener("click", () => {
  const nextDormant = currSnap.rifts.find((r) => !r.awake);
  if (nextDormant) {
    enqueue({ tick: currSnap.tick, type: "TRIGGER_RIFT_EARLY", riftId: nextDormant.id });
  }
});
btnPause.addEventListener("click", () => {
  paused = !paused;
  btnPause.classList.toggle("active", paused);
});
btnMute.addEventListener("click", () => {
  const muted = audio.toggleMute();
  btnMute.textContent = muted ? "MUTE" : "SFX";
  btnMute.classList.toggle("active", muted);
});
speedButtons.forEach((btn) => {
  btn.addEventListener("click", () => {
    gameSpeed = Number(btn.dataset.speed ?? "1");
    speedButtons.forEach((b) => b.classList.toggle("active", b === btn));
  });
});

inspInfoBtn.addEventListener("click", () => {
  infoOpen = !infoOpen;
  syncHud();
});
inspCloseBtn.addEventListener("click", () => {
  interaction.selectedEntityId = null;
  infoOpen = false;
  syncHud();
});
inspPriorityBtn.addEventListener("click", () => {
  const sel = currSnap.structures.find((s) => s.entityId === interaction.selectedEntityId);
  if (!sel) return;
  const idx = PRIORITIES.indexOf(sel.priority);
  const next = PRIORITIES[(idx + 1) % PRIORITIES.length] ?? "FIRST";
  enqueue({ tick: currSnap.tick, type: "SET_PRIORITY", entityId: sel.entityId, priority: next });
});
inspRallyBtn.addEventListener("click", () => {
  if (interaction.selectedEntityId !== null) {
    interaction.rallyModeEntityId = interaction.selectedEntityId;
    showToast("Tap canyon floor to rally squad");
  }
});
inspSellBtn.addEventListener("click", () => {
  if (interaction.selectedEntityId !== null) {
    enqueue({ tick: currSnap.tick, type: "SELL_STRUCTURE", entityId: interaction.selectedEntityId });
    interaction.selectedEntityId = null;
  }
});
jitDismiss.addEventListener("click", () => {
  jitCallout.classList.add("hidden");
  metaSave.tutorialStatus = "COMPLETED";
  saveMetaSave(metaSave);
});
btnRestart.addEventListener("click", () => {
  engine = new FrontierSimEngine(content, {
    seed: (Date.now() & 0xfffffff) || 20261220,
    startingCreditsOverride: debugFlags.testMode ? 99999 : undefined
  });
  prevSnap = engine.snapshot();
  currSnap = prevSnap;
  lastModalKey = "";
  fxList.length = 0;
  renderer.resetFx();
  interaction.selectedEntityId = null;
  interaction.selectedBuildId = "relay_pylon";
  endModal.classList.add("hidden");
  syncHud();
});

window.addEventListener("keydown", (e) => {
  if (e.key === " ") {
    e.preventDefault();
    paused = !paused;
    btnPause.classList.toggle("active", paused);
    return;
  }
  const num = Number(e.key);
  if (num >= 1 && num <= buildDefs.length) {
    const def = buildDefs[num - 1];
    if (def) {
      interaction.selectedBuildId = def.id;
      interaction.selectedEntityId = null;
      syncHud();
    }
  }
});

function resize(): void {
  camera.resize(window.innerWidth, window.innerHeight);
  camera.fitToBasin();
}
window.addEventListener("resize", resize);

// Expose setter hook for optional Milestone 5 asset loader (kept modular!)
export function attachAssetLoaderHook(
  cb: (setPack: (pack: Parameters<FrontierRenderer["setAssetPack"]>[0]) => void) => Promise<boolean>
): void {
  void cb((pack) => {
    renderer.setAssetPack(pack);
    spriteMode = pack ? "asset-pack" : "greybox";
    syncHud();
  });
}

// Initial layout & JIT onboarding
renderBuildDock();
resize();
if (debugFlags.forceTutorial || metaSave.tutorialStatus === "PENDING") {
  jitCallout.classList.remove("hidden");
}
syncHud();

void loadAssetPack().then((pack) => {
  if (pack) {
    renderer.setAssetPack(pack);
    spriteMode = "asset-pack";
    syncHud();
  }
});

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}

function frame(nowMs: number): void {
  const rawDt = Math.min(0.25, Math.max(0, (nowMs - lastFrameMs) / 1000));
  lastFrameMs = nowMs;
  timeSec += rawDt;

  if (toastTimer > 0) {
    toastTimer -= rawDt;
    if (toastTimer <= 0) {
      toastBar.classList.add("hidden");
    }
  }

  for (let i = fxList.length - 1; i >= 0; i--) {
    const item = fxList[i];
    if (!item) continue;
    item.age += rawDt;
    if (item.age >= item.duration) {
      fxList.splice(i, 1);
    }
  }

  if (!paused) {
    accumulator += rawDt * gameSpeed;
    let steps = 0;
    while (accumulator >= FIXED_DT && steps < MAX_SUBSTEPS) {
      prevSnap = currSnap;
      const events = engine.step();
      handleEvents(events);
      drainCombatFx();
      currSnap = engine.snapshot();
      accumulator -= FIXED_DT;
      steps++;
    }
    if (steps > 0) {
      syncHud();
    }
  }

  if (shakeMag > 0.1) {
    camera.shakeX = shakeRng.range(-shakeMag, shakeMag);
    camera.shakeY = shakeRng.range(-shakeMag, shakeMag);
    shakeMag *= Math.pow(0.04, rawDt);
  } else {
    camera.shakeX = 0;
    camera.shakeY = 0;
    shakeMag = 0;
  }

  renderer.stepVisuals(rawDt, engine, currSnap);
  const alpha = Math.max(0, Math.min(1, accumulator / FIXED_DT));
  renderer.render(engine, camera, prevSnap, currSnap, alpha, timeSec, fxList, interaction);
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
