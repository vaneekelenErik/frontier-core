import {
  canStructureSitOnTerrain,
  getTerrain,
  type CombatEffectTelemetry,
  type FrontierSimEngine,
  type SimSnapshot,
  type SquadUnitState,
  type StructureDef
} from "../sim/index.js";
import type { BasinCamera } from "./camera.js";

export interface SpriteRect {
  x: number;
  y: number;
  w: number;
  h: number;
  pivot: [number, number, number, number]; // [cx, cy, rx, ry]
}

export interface LoadedAssetPack {
  terrain: ImageBitmap;
  bases: ImageBitmap;
  barrels: ImageBitmap;
  units: ImageBitmap;
  terrainFrames: Record<string, SpriteRect>;
  baseFrames: Record<string, SpriteRect>;
  barrelFrames: Record<string, SpriteRect>;
  unitFrames: Record<string, { frames: SpriteRect[]; frameCount: number }>;
}

export interface RenderFxItem {
  kind: CombatEffectTelemetry["kind"];
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  radius: number;
  age: number;
  duration: number;
}

export interface InteractionState {
  selectedBuildId: string | null;
  selectedEntityId: number | null;
  hoverCell: { x: number; y: number } | null;
  dragFuseSourceId: number | null;
  dragPointerWorld: { x: number; y: number } | null;
  rallyModeEntityId: number | null;
}

const STRUCTURE_COLORS: Record<string, string> = {
  relay_pylon: "#38e0ff",
  tesla_substation: "#63f0ff",
  pulse_turret: "#79c4ff",
  vulcan_shredder: "#48a4ff",
  seismic_mortar: "#ffae4d",
  tectonic_howitzer: "#ff7f2a",
  cryo_grav_emitter: "#69e8d2",
  prism_rail_spire: "#c292ff",
  flak_salvo_battery: "#ff8c66",
  vanguard_drop_pod: "#78df8f",
  goliath_siege_mech: "#f2c94c",
  aegis_shield_bunker: "#5ee2ff",
  extractor_rig: "#ffd166"
};

const ENEMY_COLORS: Record<string, string> = {
  skitterling: "#e55b52",
  carapace_crusher: "#a95d47",
  grid_leaper: "#ff9f1c",
  sand_stalker: "#b084cc",
  shrike_manta: "#ff66b2",
  hive_matriarch: "#d93870"
};

export class FrontierRenderer {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly powerMaskCanvas: HTMLCanvasElement;
  private readonly powerMaskCtx: CanvasRenderingContext2D;
  private readonly fogCanvas: HTMLCanvasElement;
  private readonly fogCtx: CanvasRenderingContext2D;
  private assetPack: LoadedAssetPack | null = null;
  private readonly aimAngles = new Map<number, number>();
  private readonly recoilMap = new Map<number, number>();
  private readonly lastEnemyX = new Map<number, number>();

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2D context unavailable");
    this.ctx = ctx;

    this.powerMaskCanvas = document.createElement("canvas");
    this.powerMaskCanvas.width = 1024;
    this.powerMaskCanvas.height = 640;
    const pmc = this.powerMaskCanvas.getContext("2d");
    if (!pmc) throw new Error("Power mask context unavailable");
    this.powerMaskCtx = pmc;

    this.fogCanvas = document.createElement("canvas");
    this.fogCanvas.width = 1024;
    this.fogCanvas.height = 640;
    const fc = this.fogCanvas.getContext("2d");
    if (!fc) throw new Error("Fog context unavailable");
    this.fogCtx = fc;
  }

  setAssetPack(pack: LoadedAssetPack | null): void {
    this.assetPack = pack;
  }

  hasAssetPack(): boolean {
    return this.assetPack !== null;
  }

  notifyShot(fromX: number, fromY: number, toX: number, toY: number, entityId?: number): void {
    const angle = Math.atan2(toY - fromY, toX - fromX);
    if (entityId !== undefined) {
      this.aimAngles.set(entityId, angle);
      this.recoilMap.set(entityId, 1.0);
    }
  }

  render(
    engine: FrontierSimEngine,
    camera: BasinCamera,
    prevSnap: Readonly<SimSnapshot>,
    currSnap: Readonly<SimSnapshot>,
    alpha: number,
    timeSec: number,
    fxList: ReadonlyArray<RenderFxItem>,
    interaction: InteractionState
  ): void {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cssW = this.canvas.clientWidth || 1280;
    const cssH = this.canvas.clientHeight || 720;
    const targetW = Math.round(cssW * dpr);
    const targetH = Math.round(cssH * dpr);
    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
    }

    const ctx = this.ctx;
    ctx.save();
    ctx.scale(dpr, dpr);

    // Outer abyss backdrop
    ctx.fillStyle = "#0e1319";
    ctx.fillRect(0, 0, cssW, cssH);

    const map = engine.getMap();
    const px = camera.tileSize * camera.zoom;
    const origin = camera.worldToScreen(0, 0);

    ctx.save();
    ctx.translate(origin.x, origin.y);

    // 1. Sculpted Canyon-Basin Terrain
    this.drawTerrain(ctx, map, px, timeSec);

    // 2. Darkened Frontier Fog outside connected Power Grid + Unioned Glowing Cyan Ring
    const power = engine.getPowerTelemetry();
    this.drawPowerGridAndFog(ctx, map.width, map.height, px, power, timeSec);

    // 3. Animated Seismic Migration Trails from active Rifts
    this.drawMigrationTrails(ctx, engine, currSnap, px, timeSec);

    // 4. Structures (Symmetrical bases + code-rotated barrels + Brownout flicker + fusion indicators)
    const structDefs = new Map(engine.getContent().structures.map((s) => [s.id, s]));
    this.drawStructures(ctx, currSnap, structDefs, px, timeSec, interaction);

    // 5. Mobile Squad Units (Troopers, Wardens, Goliath Siege-Mech)
    this.drawSquadUnits(ctx, engine.getSquadUnits(), currSnap, structDefs, px, timeSec);

    // 6. Enemies (interpolated read-only between prevSnap & currSnap, flipped via scaleX = -1)
    this.drawEnemies(ctx, prevSnap, currSnap, alpha, px, timeSec);

    // 7. Combat Effects (tracers, beams, mortar craters, cryo pulses, Tesla arcs, EMP roars)
    this.drawFx(ctx, fxList, px);

    // 8. Build / Drag-to-Fuse Ghost Preview & Selected Range Ring
    this.drawInteractionOverlays(ctx, engine, currSnap, structDefs, px, interaction, timeSec);

    ctx.restore();
    ctx.restore();
  }

  private drawTerrain(
    ctx: CanvasRenderingContext2D,
    map: ReturnType<FrontierSimEngine["getMap"]>,
    px: number,
    timeSec: number
  ): void {
    const worldW = map.width * px;
    const worldH = map.height * px;

    // Warm rust-basalt regolith base
    const grad = ctx.createRadialGradient(
      worldW * 0.5,
      worldH * 0.5,
      worldW * 0.1,
      worldW * 0.5,
      worldH * 0.5,
      worldW * 0.65
    );
    grad.addColorStop(0, "#6c4835");
    grad.addColorStop(0.55, "#543728");
    grad.addColorStop(1, "#39241b");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, worldW, worldH);

    // Subtle logical grid
    ctx.strokeStyle = "rgba(255, 224, 196, 0.06)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 0; x <= map.width; x++) {
      ctx.moveTo(x * px, 0);
      ctx.lineTo(x * px, worldH);
    }
    for (let y = 0; y <= map.height; y++) {
      ctx.moveTo(0, y * px);
      ctx.lineTo(worldW, y * px);
    }
    ctx.stroke();

    const ap = this.assetPack;

    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) {
        const t = getTerrain(map, x, y);
        const cx = x * px;
        const cy = y * px;

        if (t === "FLOOR") continue;

        if (t === "MESA") {
          if (ap?.terrainFrames["mesa"]) {
            const f = ap.terrainFrames["mesa"];
            ctx.drawImage(ap.terrain, f.x, f.y, f.w, f.h, cx - 1, cy - 1, px + 2, px + 2);
          } else {
            ctx.fillStyle = "#2b1d18";
            ctx.fillRect(cx, cy, px + 0.5, px + 0.5);
            ctx.fillStyle = "#3f2a22";
            ctx.fillRect(cx + 1, cy + 1, px - 2, px - Math.max(3, px * 0.14));
            ctx.fillStyle = "rgba(255, 190, 145, 0.08)";
            ctx.fillRect(cx + 2, cy + 2, px - 4, 2);
          }
        } else if (t === "RIM") {
          if (ap?.terrainFrames["rim"]) {
            const f = ap.terrainFrames["rim"];
            ctx.drawImage(ap.terrain, f.x, f.y, f.w, f.h, cx, cy, px, px);
          } else {
            ctx.fillStyle = "#7a533c";
            ctx.fillRect(cx + 1, cy + 1, px - 2, px - 2);
            ctx.strokeStyle = "#d9a273";
            ctx.lineWidth = Math.max(1, px * 0.045);
            ctx.strokeRect(cx + 2, cy + 2, px - 4, px - 4);
            ctx.fillStyle = "rgba(255, 224, 180, 0.14)";
            ctx.fillRect(cx + 3, cy + 3, px - 6, px * 0.16);
          }
        } else if (t === "GEYSER") {
          if (ap?.terrainFrames["geyser"]) {
            const f = ap.terrainFrames["geyser"];
            ctx.drawImage(ap.terrain, f.x, f.y, f.w, f.h, cx, cy, px, px);
          } else {
            const pulse = 0.7 + 0.3 * Math.sin(timeSec * 3.2 + x);
            ctx.fillStyle = `rgba(255, 209, 102, ${0.28 * pulse})`;
            ctx.beginPath();
            ctx.arc(cx + px / 2, cy + px / 2, px * 0.44, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = "#ffd166";
            ctx.beginPath();
            ctx.arc(cx + px / 2, cy + px / 2, px * 0.2, 0, Math.PI * 2);
            ctx.fill();
          }
        } else if (t === "TECH_POD") {
          if (ap?.terrainFrames["tech_pod"]) {
            const f = ap.terrainFrames["tech_pod"];
            ctx.drawImage(ap.terrain, f.x, f.y, f.w, f.h, cx, cy, px, px);
          } else {
            ctx.fillStyle = "rgba(104, 240, 255, 0.25)";
            ctx.fillRect(cx + px * 0.15, cy + px * 0.15, px * 0.7, px * 0.7);
            ctx.strokeStyle = "#68f0ff";
            ctx.lineWidth = 2;
            ctx.strokeRect(cx + px * 0.2, cy + px * 0.2, px * 0.6, px * 0.6);
          }
        } else if (t === "RIFT") {
          if (ap?.terrainFrames["rift"]) {
            const f = ap.terrainFrames["rift"];
            ctx.drawImage(ap.terrain, f.x, f.y, f.w, f.h, cx - px * 0.1, cy - px * 0.1, px * 1.2, px * 1.2);
          } else {
            const p = 0.8 + 0.2 * Math.sin(timeSec * 4 + y);
            ctx.fillStyle = `rgba(235, 64, 96, ${0.35 * p})`;
            ctx.beginPath();
            ctx.arc(cx + px / 2, cy + px / 2, px * 0.56, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = "#290d16";
            ctx.beginPath();
            ctx.arc(cx + px / 2, cy + px / 2, px * 0.34, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
    }

    // Draw central Colony Drop-Core (2x2 footprint)
    if (map.coreCells.length > 0) {
      let minX = Infinity;
      let minY = Infinity;
      for (const c of map.coreCells) {
        if (c.x < minX) minX = c.x;
        if (c.y < minY) minY = c.y;
      }
      if (ap?.terrainFrames["core"]) {
        const f = ap.terrainFrames["core"];
        ctx.drawImage(ap.terrain, f.x, f.y, f.w, f.h, minX * px, minY * px, px * 2, px * 2);
      } else {
        const cx = (minX + 1) * px;
        const cy = (minY + 1) * px;
        ctx.fillStyle = "#1a2b3c";
        ctx.beginPath();
        ctx.arc(cx, cy, px * 0.92, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "#38e0ff";
        ctx.lineWidth = Math.max(2, px * 0.08);
        ctx.stroke();
        ctx.fillStyle = "#38e0ff";
        ctx.beginPath();
        ctx.arc(cx, cy, px * (0.36 + 0.05 * Math.sin(timeSec * 3.5)), 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  private drawPowerGridAndFog(
    ctx: CanvasRenderingContext2D,
    mapW: number,
    mapH: number,
    px: number,
    power: ReturnType<FrontierSimEngine["getPowerTelemetry"]>,
    timeSec: number
  ): void {
    const scale = 32; // offscreen pixels per cell
    const ow = mapW * scale;
    const oh = mapH * scale;
    if (this.fogCanvas.width !== ow || this.fogCanvas.height !== oh) {
      this.fogCanvas.width = ow;
      this.fogCanvas.height = oh;
      this.powerMaskCanvas.width = ow;
      this.powerMaskCanvas.height = oh;
    }

    // 1. Darkened frontier fog punched cleanly by unioned power circles
    const fCtx = this.fogCtx;
    fCtx.clearRect(0, 0, ow, oh);
    fCtx.fillStyle = "rgba(7, 13, 21, 0.42)";
    fCtx.fillRect(0, 0, ow, oh);
    fCtx.globalCompositeOperation = "destination-out";
    fCtx.fillStyle = "#000";
    for (const src of power.sources) {
      fCtx.beginPath();
      fCtx.arc(src.x * scale, src.y * scale, src.radius * scale, 0, Math.PI * 2);
      fCtx.fill();
    }
    fCtx.globalCompositeOperation = "source-over";
    ctx.drawImage(this.fogCanvas, 0, 0, mapW * px, mapH * px);

    // 2. Unioned cyan outer perimeter glow (stroke all, then carve interior)
    const pCtx = this.powerMaskCtx;
    pCtx.clearRect(0, 0, ow, oh);
    const pulse = 0.72 + 0.16 * Math.sin(timeSec * 2.5);
    pCtx.fillStyle = `rgba(56, 224, 255, ${pulse})`;
    for (const src of power.sources) {
      pCtx.beginPath();
      pCtx.arc(src.x * scale, src.y * scale, src.radius * scale + 2.5, 0, Math.PI * 2);
      pCtx.fill();
    }
    pCtx.globalCompositeOperation = "destination-out";
    pCtx.fillStyle = "#000";
    for (const src of power.sources) {
      pCtx.beginPath();
      pCtx.arc(src.x * scale, src.y * scale, Math.max(0, src.radius * scale - 2), 0, Math.PI * 2);
      pCtx.fill();
    }
    pCtx.globalCompositeOperation = "source-over";
    ctx.drawImage(this.powerMaskCanvas, 0, 0, mapW * px, mapH * px);

    // 3. Connected relay conduit lines
    ctx.save();
    ctx.strokeStyle = "rgba(56, 224, 255, 0.34)";
    ctx.lineWidth = Math.max(1.5, px * 0.05);
    ctx.setLineDash([px * 0.22, px * 0.14]);
    ctx.lineDashOffset = -timeSec * px * 0.6;
    for (const [src, dst] of power.links) {
      ctx.beginPath();
      ctx.moveTo(src.x * px, src.y * px);
      ctx.lineTo(dst.x * px, dst.y * px);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawMigrationTrails(
    ctx: CanvasRenderingContext2D,
    engine: FrontierSimEngine,
    snap: Readonly<SimSnapshot>,
    px: number,
    timeSec: number
  ): void {
    const trails = engine.getFlowTelemetry().trails;
    const riftById = new Map(snap.rifts.map((r) => [r.id, r]));

    ctx.save();
    for (const trail of trails) {
      if (trail.points.length < 2) continue;
      const rift = riftById.get(trail.riftId);
      const awake = rift?.awake === true;
      ctx.beginPath();
      for (let i = 0; i < trail.points.length; i++) {
        const pt = trail.points[i];
        if (!pt) continue;
        const x = (pt.x + 0.5) * px;
        const y = (pt.y + 0.5) * px;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = awake
        ? "rgba(255, 112, 82, 0.55)"
        : "rgba(255, 178, 120, 0.18)";
      ctx.lineWidth = awake ? Math.max(2, px * 0.1) : Math.max(1, px * 0.05);
      ctx.setLineDash([px * 0.28, px * 0.22]);
      ctx.lineDashOffset = awake ? -timeSec * px * 1.4 : -timeSec * px * 0.35;
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawStructures(
    ctx: CanvasRenderingContext2D,
    snap: Readonly<SimSnapshot>,
    defs: ReadonlyMap<string, StructureDef>,
    px: number,
    timeSec: number,
    interaction: InteractionState
  ): void {
    const ap = this.assetPack;
    const dragSrc = interaction.dragFuseSourceId
      ? snap.structures.find((s) => s.entityId === interaction.dragFuseSourceId)
      : undefined;

    for (const s of snap.structures) {
      const def = defs.get(s.structureId);
      const cx = (s.cellX + 0.5) * px;
      const cy = (s.cellY + 0.5) * px;
      const color = STRUCTURE_COLORS[s.structureId] ?? "#38e0ff";
      const isSelected = interaction.selectedEntityId === s.entityId;

      // Golden highlight on compatible Drag-to-Fuse targets
      if (dragSrc && dragSrc.entityId !== s.entityId && s.powered && !s.fusingIntoId) {
        const key = [dragSrc.structureId, s.structureId].sort().join("+");
        const isValid =
          key === "relay_pylon+relay_pylon" ||
          key === "pulse_turret+pulse_turret" ||
          key === "seismic_mortar+seismic_mortar" ||
          key === "cryo_grav_emitter+pulse_turret" ||
          key === "pulse_turret+seismic_mortar" ||
          key === "seismic_mortar+vanguard_drop_pod" ||
          key === "cryo_grav_emitter+vanguard_drop_pod";
        if (isValid) {
          ctx.strokeStyle = "#ffd166";
          ctx.lineWidth = Math.max(2, px * 0.08);
          ctx.beginPath();
          ctx.arc(cx, cy, px * 0.56 + Math.sin(timeSec * 8) * 2, 0, Math.PI * 2);
          ctx.stroke();
        }
      }

      // Aegis shield dome
      if (def?.shieldDomeRadius && s.powered) {
        ctx.fillStyle = "rgba(94, 226, 255, 0.08)";
        ctx.strokeStyle = "rgba(94, 226, 255, 0.38)";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(cx, cy, def.shieldDomeRadius * px, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }

      // Ground drop shadow
      ctx.fillStyle = "rgba(0, 0, 0, 0.38)";
      ctx.beginPath();
      ctx.ellipse(cx, cy + px * 0.14, px * 0.36, px * 0.25, 0, 0, Math.PI * 2);
      ctx.fill();

      // Base sprite or geometric greybox
      const baseFrame = ap?.baseFrames[s.structureId];
      if (ap && baseFrame) {
        const size = px * 0.78;
        ctx.drawImage(ap.bases, baseFrame.x, baseFrame.y, baseFrame.w, baseFrame.h, cx - size / 2, cy - size / 2, size, size);
      } else {
        ctx.fillStyle = s.powered ? "#1d2a38" : "#3a251d";
        ctx.strokeStyle = isSelected ? "#ffffff" : s.powered ? color : "#ff9b42";
        ctx.lineWidth = isSelected ? 2.5 : 1.8;
        ctx.beginPath();
        ctx.roundRect(cx - px * 0.35, cy - px * 0.35, px * 0.7, px * 0.7, px * 0.14);
        ctx.fill();
        ctx.stroke();
      }

      // Code-rotated turret barrel with recoil kick
      const recoil = this.recoilMap.get(s.entityId) ?? 0;
      if (recoil > 0) {
        this.recoilMap.set(s.entityId, Math.max(0, recoil - 0.12));
      }
      const angle = this.aimAngles.get(s.entityId) ?? 0;
      const barrelFrame = ap?.barrelFrames[s.structureId];
      if (ap && barrelFrame) {
        const [pivX, pivY, wFrac, hFrac] = barrelFrame.pivot;
        const drawW = px * wFrac;
        const drawH = px * hFrac;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(angle);
        ctx.translate(-recoil * px * 0.08, 0);
        ctx.drawImage(
          ap.barrels,
          barrelFrame.x,
          barrelFrame.y,
          barrelFrame.w,
          barrelFrame.h,
          -drawW * pivX,
          -drawH * pivY,
          drawW,
          drawH
        );
        ctx.restore();
      } else if (def?.isCombat && !def.squadCount) {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(angle);
        ctx.fillStyle = color;
        ctx.fillRect(-recoil * px * 0.06, -px * 0.09, px * 0.36, px * 0.18);
        ctx.restore();
      } else {
        ctx.fillStyle = s.powered ? color : "#ff9b42";
        ctx.beginPath();
        ctx.arc(cx, cy, px * 0.14, 0, Math.PI * 2);
        ctx.fill();
      }

      // Brownout flicker badge
      if (!s.powered) {
        const flick = Math.sin(timeSec * 14 + s.entityId) > 0;
        ctx.fillStyle = flick ? "#ff5666" : "#ffb443";
        ctx.beginPath();
        ctx.arc(cx + px * 0.28, cy - px * 0.28, px * 0.1, 0, Math.PI * 2);
        ctx.fill();
      }

      // Fusion merge progress ring
      if (s.fusingIntoId && s.fusionCompleteTick !== null) {
        const pct = Math.max(0, Math.min(1, 1 - (s.fusionCompleteTick - snap.tick) / 60));
        ctx.strokeStyle = "#ffd166";
        ctx.lineWidth = Math.max(2.5, px * 0.08);
        ctx.beginPath();
        ctx.arc(cx, cy, px * 0.45, -Math.PI / 2, -Math.PI / 2 + pct * Math.PI * 2);
        ctx.stroke();
      }

      // HP bar if damaged
      if (s.hp < s.maxHp) {
        this.drawHpBar(ctx, cx, cy - px * 0.46, px * 0.7, s.hp / s.maxHp, "#38e0ff");
      }

      // Selection highlight ring
      if (isSelected) {
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(cx, cy, px * 0.48, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
  }

  private drawSquadUnits(
    ctx: CanvasRenderingContext2D,
    units: ReadonlyArray<SquadUnitState>,
    snap: Readonly<SimSnapshot>,
    defs: ReadonlyMap<string, StructureDef>,
    px: number,
    timeSec: number
  ): void {
    const ap = this.assetPack;
    for (const u of units) {
      const parent = snap.structures.find((s) => s.entityId === u.parentEntityId);
      const pDef = parent ? defs.get(parent.structureId) : undefined;
      const sx = u.x * px;
      const sy = u.y * px;
      const unitKey =
        pDef?.id === "goliath_siege_mech"
          ? "goliath"
          : pDef?.id === "aegis_shield_bunker"
            ? "warden"
            : "trooper";
      const strip = ap?.unitFrames[unitKey];
      if (ap && strip && strip.frames.length > 0) {
        const frameIdx = Math.floor(timeSec * 6 + u.id) % strip.frameCount;
        const f = strip.frames[frameIdx] ?? strip.frames[0]!;
        const size = unitKey === "goliath" ? px * 0.7 : px * 0.42;
        ctx.drawImage(ap.units, f.x, f.y, f.w, f.h, sx - size / 2, sy - size / 2, size, size);
      } else {
        ctx.fillStyle = unitKey === "goliath" ? "#f2c94c" : unitKey === "warden" ? "#5ee2ff" : "#78df8f";
        ctx.beginPath();
        ctx.arc(sx, sy, unitKey === "goliath" ? px * 0.24 : px * 0.13, 0, Math.PI * 2);
        ctx.fill();
      }
      if (u.hp < u.maxHp) {
        this.drawHpBar(ctx, sx, sy - px * 0.26, px * 0.36, u.hp / u.maxHp, "#78df8f");
      }
    }
  }

  private drawEnemies(
    ctx: CanvasRenderingContext2D,
    prevSnap: Readonly<SimSnapshot>,
    currSnap: Readonly<SimSnapshot>,
    alpha: number,
    px: number,
    timeSec: number
  ): void {
    const prevMap = new Map(prevSnap.enemies.map((e) => [e.entityId, e]));
    const ap = this.assetPack;

    for (const e of currSnap.enemies) {
      const prev = prevMap.get(e.entityId);
      const wx = prev ? prev.x + (e.x - prev.x) * alpha : e.x;
      const wy = prev ? prev.y + (e.y - prev.y) * alpha : e.y;
      const sx = wx * px;
      const sy = wy * px;

      const prevTracked = this.lastEnemyX.get(e.entityId) ?? wx;
      const facingLeft = wx < prevTracked - 0.001;
      if (Math.abs(wx - prevTracked) > 0.001) {
        this.lastEnemyX.set(e.entityId, wx);
      }

      ctx.save();
      if (!e.revealed) {
        ctx.globalAlpha = 0.38;
      }

      const strip = ap?.unitFrames[e.enemyId];
      const isBoss = e.enemyId === "hive_matriarch";
      const size = isBoss ? px * 1.15 : e.enemyId === "carapace_crusher" ? px * 0.72 : px * 0.56;

      if (ap && strip && strip.frames.length > 0) {
        const frameIdx = Math.floor(timeSec * 8 + e.entityId) % strip.frameCount;
        const f = strip.frames[frameIdx] ?? strip.frames[0]!;
        ctx.translate(sx, sy);
        if (facingLeft) ctx.scale(-1, 1);
        ctx.drawImage(ap.units, f.x, f.y, f.w, f.h, -size / 2, -size / 2, size, size);
      } else {
        ctx.fillStyle = ENEMY_COLORS[e.enemyId] ?? "#e55b52";
        ctx.beginPath();
        ctx.arc(sx, sy, size * 0.42, 0, Math.PI * 2);
        ctx.fill();
        if (e.domain === "AIR") {
          ctx.strokeStyle = "#fff";
          ctx.lineWidth = 1;
          ctx.stroke();
        }
      }
      ctx.restore();

      if (e.hp < e.maxHp || isBoss) {
        this.drawHpBar(
          ctx,
          sx,
          sy - size * 0.56,
          isBoss ? px * 1.0 : px * 0.52,
          e.hp / e.maxHp,
          e.slowFactor > 0 ? "#69e8d2" : "#ff5666"
        );
      }
    }
  }

  private drawFx(
    ctx: CanvasRenderingContext2D,
    fxList: ReadonlyArray<RenderFxItem>,
    px: number
  ): void {
    for (const fx of fxList) {
      const t = 1 - fx.age / fx.duration;
      if (t <= 0) continue;

      ctx.save();
      if (fx.kind === "SHOT") {
        ctx.strokeStyle = `rgba(255, 232, 130, ${t})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(fx.fromX * px, fx.fromY * px);
        ctx.lineTo(fx.toX * px, fx.toY * px);
        ctx.stroke();
      } else if (fx.kind === "BEAM") {
        ctx.strokeStyle = `rgba(194, 146, 255, ${t})`;
        ctx.lineWidth = 4 * t + 1;
        ctx.beginPath();
        ctx.moveTo(fx.fromX * px, fx.fromY * px);
        ctx.lineTo(fx.toX * px, fx.toY * px);
        ctx.stroke();
      } else if (fx.kind === "TESLA" || fx.kind === "ARC") {
        ctx.strokeStyle = `rgba(99, 240, 255, ${t})`;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(fx.fromX * px, fx.fromY * px);
        ctx.lineTo(
          ((fx.fromX + fx.toX) / 2) * px + (Math.sin(fx.age * 40) * 6),
          ((fx.fromY + fx.toY) / 2) * px
        );
        ctx.lineTo(fx.toX * px, fx.toY * px);
        ctx.stroke();
      } else if (fx.kind === "SPLASH" || fx.kind === "FUSION") {
        const r = fx.radius * px * (0.4 + 0.6 * (1 - t));
        ctx.strokeStyle =
          fx.kind === "FUSION"
            ? `rgba(255, 209, 102, ${t})`
            : `rgba(255, 148, 66, ${t})`;
        ctx.fillStyle =
          fx.kind === "FUSION"
            ? `rgba(255, 209, 102, ${t * 0.25})`
            : `rgba(255, 110, 48, ${t * 0.2})`;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(fx.toX * px, fx.toY * px, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else if (fx.kind === "CRYO" || fx.kind === "EMP") {
        const r = fx.radius * px * (1 - t * 0.6);
        ctx.strokeStyle =
          fx.kind === "EMP"
            ? `rgba(255, 86, 102, ${t * 0.85})`
            : `rgba(105, 232, 210, ${t * 0.5})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(fx.fromX * px, fx.fromY * px, r, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  private drawInteractionOverlays(
    ctx: CanvasRenderingContext2D,
    engine: FrontierSimEngine,
    snap: Readonly<SimSnapshot>,
    defs: ReadonlyMap<string, StructureDef>,
    px: number,
    interaction: InteractionState,
    timeSec: number
  ): void {
    // Selected structure range ring
    if (interaction.selectedEntityId !== null) {
      const sel = snap.structures.find((s) => s.entityId === interaction.selectedEntityId);
      const def = sel ? defs.get(sel.structureId) : undefined;
      if (sel && def) {
        const cx = (sel.cellX + 0.5) * px;
        const cy = (sel.cellY + 0.5) * px;
        const ringR = (def.range ?? def.powerRadius ?? 0) * px;
        if (ringR > 0) {
          ctx.fillStyle = "rgba(56, 224, 255, 0.08)";
          ctx.strokeStyle = "rgba(56, 224, 255, 0.6)";
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      }
    }

    // Drag-to-Fuse connector line
    if (interaction.dragFuseSourceId !== null && interaction.dragPointerWorld) {
      const src = snap.structures.find((s) => s.entityId === interaction.dragFuseSourceId);
      if (src) {
        ctx.strokeStyle = "#ffd166";
        ctx.lineWidth = 3;
        ctx.setLineDash([8, 6]);
        ctx.lineDashOffset = -timeSec * 30;
        ctx.beginPath();
        ctx.moveTo((src.cellX + 0.5) * px, (src.cellY + 0.5) * px);
        ctx.lineTo(interaction.dragPointerWorld.x * px, interaction.dragPointerWorld.y * px);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    // Placement ghost preview
    if (interaction.selectedBuildId && interaction.hoverCell) {
      const def = defs.get(interaction.selectedBuildId);
      if (!def) return;
      const { x, y } = interaction.hoverCell;
      const map = engine.getMap();
      const power = engine.getPowerTelemetry();
      const terrain = getTerrain(map, x, y);
      const occupied = snap.structures.some((s) => s.cellX === x && s.cellY === y);
      const valid =
        x >= 0 &&
        x < map.width &&
        y >= 0 &&
        y < map.height &&
        canStructureSitOnTerrain(def, terrain) &&
        !occupied &&
        power.poweredCells[y]?.[x] === true &&
        snap.credits >= def.cost;

      const cx = (x + 0.5) * px;
      const cy = (y + 0.5) * px;
      const r = (def.powerRadius ?? def.range ?? 0) * px;
      if (r > 0) {
        ctx.fillStyle = valid ? "rgba(60, 229, 155, 0.1)" : "rgba(255, 86, 102, 0.1)";
        ctx.strokeStyle = valid ? "rgba(60, 229, 155, 0.65)" : "rgba(255, 86, 102, 0.65)";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.fillStyle = valid ? "rgba(60, 229, 155, 0.45)" : "rgba(255, 86, 102, 0.45)";
      ctx.fillRect(x * px + 2, y * px + 2, px - 4, px - 4);
    }
  }

  private drawHpBar(
    ctx: CanvasRenderingContext2D,
    cx: number,
    y: number,
    width: number,
    ratio: number,
    color: string
  ): void {
    const h = 4;
    const clamped = Math.max(0, Math.min(1, ratio));
    ctx.fillStyle = "rgba(8, 12, 18, 0.85)";
    ctx.fillRect(cx - width / 2, y, width, h);
    ctx.fillStyle = color;
    ctx.fillRect(cx - width / 2, y, width * clamped, h);
  }
}
