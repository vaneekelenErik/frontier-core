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
import { FxRng } from "./fxRng.js";

export interface SpriteRect {
  x: number;
  y: number;
  w: number;
  h: number;
  pivot: [number, number, number, number]; // [cx, cy, rx, ry]
}

export interface LoadedAssetPack {
  ground: ImageBitmap | null;
  biomeLayer: ImageBitmap | null;
  biomeLayerFrames: Record<string, SpriteRect> | null;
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

export interface ParticleItem {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  age: number;
  duration: number;
  gravity: number;
}

export interface FloatingTextItem {
  x: number;
  y: number;
  vy: number;
  text: string;
  color: string;
  age: number;
  duration: number;
}

export interface ScorchDecal {
  x: number;
  y: number;
  radius: number;
  alpha: number;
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

interface WeatherMote {
  x: number;
  y: number;
  speed: number;
  size: number;
  phase: number;
  alpha: number;
  hue: "a" | "b";
}

function lerpAngle(current: number, target: number, t: number): number {
  let diff = ((target - current + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
  return current + diff * t;
}

export class FrontierRenderer {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly powerMaskCanvas: HTMLCanvasElement;
  private readonly powerMaskCtx: CanvasRenderingContext2D;
  private readonly fogCanvas: HTMLCanvasElement;
  private readonly fogCtx: CanvasRenderingContext2D;
  private readonly basinCanvas: HTMLCanvasElement;
  private readonly basinCtx: CanvasRenderingContext2D;
  private basinCacheKey = "";
  private assetPackVersion = 0;
  private readonly fxRng = new FxRng(0xca11ab1e);
  private assetPack: LoadedAssetPack | null = null;
  private readonly aimAngles = new Map<number, number>();
  private readonly targetAimAngles = new Map<number, number>();
  private readonly recoilMap = new Map<number, number>();
  private readonly muzzleFlashMap = new Map<number, number>();
  private readonly hitFlashMap = new Map<number, number>();
  private readonly lastEnemyX = new Map<number, number>();
  private readonly lastUnitX = new Map<number, number>();
  private readonly particles: ParticleItem[] = [];
  private readonly floatingTexts: FloatingTextItem[] = [];
  private readonly scorches: ScorchDecal[] = [];
  private readonly weatherMotes: WeatherMote[] = [];
  private weatherBiome = "";
  private ambientTimer = 0;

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

    this.basinCanvas = document.createElement("canvas");
    this.basinCanvas.width = 1536;
    this.basinCanvas.height = 960;
    const bc = this.basinCanvas.getContext("2d");
    if (!bc) throw new Error("Basin compositor context unavailable");
    this.basinCtx = bc;
  }

  setAssetPack(pack: LoadedAssetPack | null): void {
    this.assetPack = pack;
    this.assetPackVersion++;
    this.basinCacheKey = "";
  }

  hasAssetPack(): boolean {
    return this.assetPack !== null;
  }

  resetFx(): void {
    this.particles.length = 0;
    this.floatingTexts.length = 0;
    this.scorches.length = 0;
    this.weatherMotes.length = 0;
    this.weatherBiome = "";
    this.aimAngles.clear();
    this.targetAimAngles.clear();
    this.recoilMap.clear();
    this.muzzleFlashMap.clear();
    this.hitFlashMap.clear();
    this.lastEnemyX.clear();
    this.lastUnitX.clear();
  }

  private ensureWeatherMotes(biome: string): void {
    if (this.weatherBiome === biome && this.weatherMotes.length > 0) return;
    this.weatherBiome = biome;
    this.weatherMotes.length = 0;
    const count = biome === "cryo_moon" ? 95 : biome === "spore_abyss" ? 58 : 42;
    for (let i = 0; i < count; i++) {
      this.weatherMotes.push({
        x: this.fxRng.next(),
        y: this.fxRng.next(),
        speed: this.fxRng.range(0.03, 0.11),
        size: this.fxRng.range(1.2, biome === "spore_abyss" ? 3.2 : 2.6),
        phase: this.fxRng.range(0, Math.PI * 2),
        alpha: this.fxRng.range(0.25, 0.72),
        hue: this.fxRng.next() > 0.45 ? "a" : "b"
      });
    }
  }

  notifyShot(
    fromX: number,
    fromY: number,
    toX: number,
    toY: number,
    snap: Readonly<SimSnapshot>,
    kind: CombatEffectTelemetry["kind"]
  ): void {
    const angle = Math.atan2(toY - fromY, toX - fromX);
    const sx = Math.floor(fromX);
    const sy = Math.floor(fromY);
    const shooter = snap.structures.find((s) => s.cellX === sx && s.cellY === sy);
    if (shooter) {
      this.targetAimAngles.set(shooter.entityId, angle);
      if (!this.aimAngles.has(shooter.entityId)) {
        this.aimAngles.set(shooter.entityId, angle);
      }
      this.recoilMap.set(shooter.entityId, kind === "SPLASH" ? 1.0 : 0.72);
      this.muzzleFlashMap.set(shooter.entityId, 1.0);
    }

    // Muzzle flash sparks
    const tipX = fromX + Math.cos(angle) * 0.42;
    const tipY = fromY + Math.sin(angle) * 0.42;
    const sparkColor =
      kind === "BEAM" ? "#d5aaff" : kind === "TESLA" || kind === "ARC" ? "#7af4ff" : "#ffe082";
    const count = kind === "SPLASH" ? 6 : 3;
    for (let i = 0; i < count; i++) {
      const a = angle + this.fxRng.range(-0.55, 0.55);
      const sp = this.fxRng.range(1.2, 3.2);
      this.spawnParticle(tipX, tipY, Math.cos(a) * sp, Math.sin(a) * sp, 0.08, sparkColor, 0.22);
    }

    // Impact burst & scorch decals
    if (kind === "SPLASH" || kind === "FUSION") {
      if (kind === "SPLASH") {
        this.scorches.push({ x: toX, y: toY, radius: 0.45 + this.fxRng.range(0, 0.25), alpha: 0.42 });
        if (this.scorches.length > 48) this.scorches.shift();
      }
      const n = kind === "FUSION" ? 18 : 12;
      const pColor = kind === "FUSION" ? "#ffd166" : "#ff9442";
      for (let i = 0; i < n; i++) {
        const a = this.fxRng.range(0, Math.PI * 2);
        const sp = this.fxRng.range(0.8, 3.8);
        this.spawnParticle(toX, toY, Math.cos(a) * sp, Math.sin(a) * sp, this.fxRng.range(0.06, 0.14), i % 3 === 0 ? "#fff3c4" : pColor, this.fxRng.range(0.25, 0.55));
      }
    } else if (kind === "BEAM") {
      for (let i = 0; i < 6; i++) {
        const a = this.fxRng.range(0, Math.PI * 2);
        const sp = this.fxRng.range(0.8, 2.4);
        this.spawnParticle(toX, toY, Math.cos(a) * sp, Math.sin(a) * sp, 0.07, "#e0b8ff", 0.24);
      }
    }
  }

  notifyHit(enemyId: number): void {
    this.hitFlashMap.set(enemyId, 1.0);
  }

  notifyKill(x: number, y: number, bounty: number): void {
    for (let i = 0; i < 10; i++) {
      const a = this.fxRng.range(0, Math.PI * 2);
      const sp = this.fxRng.range(0.8, 3.2);
      this.spawnParticle(x, y, Math.cos(a) * sp, Math.sin(a) * sp, this.fxRng.range(0.05, 0.11), i % 2 === 0 ? "#ff6b5e" : "#ffb443", this.fxRng.range(0.24, 0.48));
    }
    if (bounty > 0) {
      this.floatingTexts.push({
        x,
        y: y - 0.35,
        vy: -1.1,
        text: `+${bounty}c`,
        color: "#ffd166",
        age: 0,
        duration: 0.9
      });
    }
  }

  private spawnParticle(
    x: number,
    y: number,
    vx: number,
    vy: number,
    size: number,
    color: string,
    duration: number,
    gravity = 0
  ): void {
    if (this.particles.length > 260) this.particles.shift();
    this.particles.push({ x, y, vx, vy, size, color, age: 0, duration, gravity });
  }

  stepVisuals(dt: number, engine: FrontierSimEngine, snap: Readonly<SimSnapshot>): void {
    // Update turret rotation smoothing & recoil springs
    for (const s of snap.structures) {
      const target = this.targetAimAngles.get(s.entityId);
      if (target !== undefined) {
        const curr = this.aimAngles.get(s.entityId) ?? target;
        this.aimAngles.set(s.entityId, lerpAngle(curr, target, Math.min(1, dt * 14)));
      }
      const rec = this.recoilMap.get(s.entityId) ?? 0;
      if (rec > 0) this.recoilMap.set(s.entityId, Math.max(0, rec - dt * 5.2));
      const mf = this.muzzleFlashMap.get(s.entityId) ?? 0;
      if (mf > 0) this.muzzleFlashMap.set(s.entityId, Math.max(0, mf - dt * 12));
    }

    for (const [id, v] of this.hitFlashMap) {
      const next = v - dt * 9;
      if (next <= 0) this.hitFlashMap.delete(id);
      else this.hitFlashMap.set(id, next);
    }

    // Update particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      if (!p) continue;
      p.age += dt;
      if (p.age >= p.duration) {
        this.particles.splice(i, 1);
        continue;
      }
      p.vy += p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 0.94;
      p.vy *= 0.94;
    }

    // Update floating bounty text
    for (let i = this.floatingTexts.length - 1; i >= 0; i--) {
      const ft = this.floatingTexts[i];
      if (!ft) continue;
      ft.age += dt;
      if (ft.age >= ft.duration) {
        this.floatingTexts.splice(i, 1);
        continue;
      }
      ft.y += ft.vy * dt;
      ft.vy *= 0.96;
    }

    // Subtle ambient world life: rift embers, geyser steam, tech pod motes
    this.ambientTimer += dt;
    if (this.ambientTimer >= 0.16) {
      this.ambientTimer = 0;
      const map = engine.getMap();
      for (const r of snap.rifts) {
        if (!r.awake && this.fxRng.next() > 0.25) continue;
        this.spawnParticle(
          r.x + 0.5 + this.fxRng.range(-0.35, 0.35),
          r.y + 0.5 + this.fxRng.range(-0.25, 0.25),
          this.fxRng.range(-0.25, 0.25),
          this.fxRng.range(-0.9, -0.35),
          this.fxRng.range(0.04, 0.09),
          r.awake ? "#ff5c72" : "#ff9b70",
          this.fxRng.range(0.6, 1.1)
        );
      }
      for (const g of map.geysers) {
        if (this.fxRng.next() > 0.5) continue;
        this.spawnParticle(
          g.x + 0.5 + this.fxRng.range(-0.25, 0.25),
          g.y + 0.45,
          this.fxRng.range(-0.15, 0.15),
          this.fxRng.range(-0.7, -0.3),
          this.fxRng.range(0.05, 0.1),
          map.biome === "cryo_moon" ? "#c2efff" : map.biome === "spore_abyss" ? "#a6ffdd" : "#ffd87a",
          this.fxRng.range(0.7, 1.2)
        );
      }
      // Subtle melee clash sparks between engaged squad units and their targets
      for (const u of engine.getSquadUnits()) {
        if (u.hp <= 0 || u.engagedEnemyId === null) continue;
        if (this.fxRng.next() > 0.35) continue;
        const en = snap.enemies.find((e) => e.entityId === u.engagedEnemyId);
        if (!en) continue;
        const mx = (u.x + en.x) * 0.5;
        const my = (u.y + en.y) * 0.5;
        for (let k = 0; k < 2; k++) {
          const a = this.fxRng.range(0, Math.PI * 2);
          const sp = this.fxRng.range(0.9, 2.2);
          this.spawnParticle(
            mx,
            my,
            Math.cos(a) * sp,
            Math.sin(a) * sp,
            0.05,
            k === 0 ? "#fff6cc" : "#ffbe55",
            0.18
          );
        }
      }
    }

    // Step biome weather motes (client-only FxRng)
    const biome = engine.getMap().biome;
    this.ensureWeatherMotes(biome);
    const storm = biome === "cryo_moon" && snap.blizzardActive;
    for (const m of this.weatherMotes) {
      if (biome === "cryo_moon") {
        const mult = storm ? 3.2 : 1.0;
        m.x -= m.speed * (storm ? 2.4 : 0.45) * mult * dt;
        m.y += m.speed * (storm ? 1.05 : 0.85) * mult * dt;
      } else if (biome === "spore_abyss") {
        m.x += Math.sin(m.phase + this.ambientTimer * 2 + m.y * 12) * 0.012 * dt;
        m.y -= m.speed * 0.48 * dt;
      } else {
        m.x += m.speed * 0.9 * dt;
        m.y += m.speed * 0.22 * dt;
      }
      if (m.x < -0.05) m.x += 1.1;
      if (m.x > 1.05) m.x -= 1.1;
      if (m.y < -0.05) m.y += 1.1;
      if (m.y > 1.05) m.y -= 1.1;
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

    const map = engine.getMap();
    const biome = map.biome;
    ctx.fillStyle =
      biome === "cryo_moon" ? "#0d1724" : biome === "spore_abyss" ? "#0b0918" : "#18100d";
    ctx.fillRect(0, 0, cssW, cssH);

    const px = camera.tileSize * camera.zoom;
    const origin = camera.worldToScreen(0, 0);

    ctx.save();
    ctx.translate(origin.x, origin.y);

    // 1. Painted Canyon Basin + Terrain Props
    this.drawTerrain(ctx, map, currSnap, px, timeSec, interaction);

    // 2. Scorch decals left by artillery explosions
    for (const sc of this.scorches) {
      const g = ctx.createRadialGradient(sc.x * px, sc.y * px, 0, sc.x * px, sc.y * px, sc.radius * px);
      g.addColorStop(0, `rgba(20, 12, 8, ${sc.alpha})`);
      g.addColorStop(1, "rgba(20, 12, 8, 0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(sc.x * px, sc.y * px, sc.radius * px, 0, Math.PI * 2);
      ctx.fill();
    }

    // 3. Frontier Fog outside connected Power Grid + Unioned Glowing Cyan Ring
    const power = engine.getPowerTelemetry();
    this.drawPowerGridAndFog(ctx, map.width, map.height, px, power, timeSec, biome, currSnap);

    // 4. Core Overdrive radial shockwave pulse
    if (currSnap.overdriveActiveTicks > 0 && map.coreCells.length > 0) {
      let minX = Infinity;
      let minY = Infinity;
      for (const c of map.coreCells) {
        if (c.x < minX) minX = c.x;
        if (c.y < minY) minY = c.y;
      }
      const cx = (minX + 1) * px;
      const cy = (minY + 1) * px;
      const wavePhase = (timeSec * 1.4) % 1;
      const ringR = (1.5 + wavePhase * 12) * px;
      ctx.save();
      ctx.strokeStyle = `rgba(88, 240, 255, ${(1 - wavePhase) * 0.48})`;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 5. Animated Seismic Migration Trails from active Rifts (with directional chevron pips)
    this.drawMigrationTrails(ctx, engine, currSnap, px, timeSec);

    // 6. Structures (Nano Banana 3 bases + smoothly tracking recoiling barrels + Weld-Drones)
    const structDefs = new Map(engine.getContent().structures.map((s) => [s.id, s]));
    this.drawStructures(ctx, currSnap, structDefs, px, timeSec, interaction);

    // 7. Mobile Squad Units (4-frame animated Trooper / Warden / Goliath Mech)
    this.drawSquadUnits(ctx, engine.getSquadUnits(), currSnap, structDefs, px, timeSec);

    // 8. Enemies (4-frame animated strips, flipped via scaleX = -1, hit-flash & flyer shadow)
    this.drawEnemies(ctx, prevSnap, currSnap, alpha, px, timeSec);

    // 9. Travelling Projectiles, Beams, Explosions, Cryo Waves, Tesla Arcs
    this.drawFx(ctx, fxList, px, timeSec);

    // 10. Particles & Floating Bounty Popups
    this.drawParticlesAndText(ctx, px);

    // 11. Build / Drag-to-Fuse Ghost Preview, Geyser Warning Link & Rally Flag
    this.drawInteractionOverlays(ctx, engine, currSnap, structDefs, px, interaction, timeSec);

    ctx.restore();

    // 12. Screen-space Biome Weather & Atmosphere Vignette
    this.drawWeatherOverlay(ctx, cssW, cssH, biome, currSnap, timeSec);

    ctx.restore();
  }

  private getCompositedBasinCanvas(
    map: ReturnType<FrontierSimEngine["getMap"]>,
    ap: LoadedAssetPack | null
  ): HTMLCanvasElement | null {
    if (!ap?.ground || !ap.biomeLayer || !ap.biomeLayerFrames) return null;
    const key = `${map.id}:${map.biome}:${this.assetPackVersion}:${ap.biomeLayerFrames["mesa_2x2"]?.x ?? 0}`;
    if (this.basinCacheKey === key) return this.basinCanvas;
    this.basinCacheKey = key;

    const W = 1536;
    const H = 960;
    const T = W / map.width; // 48px for 32x20
    const bCtx = this.basinCtx;
    const frames = ap.biomeLayerFrames;

    bCtx.clearRect(0, 0, W, H);

    // Layer 0: Seamless unobstructed painted ground canvas
    bCtx.drawImage(ap.ground, 0, 0, W, H);

    // Layer 1a: Scattered floor decals (craters, ice fissures, spore pools) on open floor
    const decalFrame = frames["floor_decal"];
    if (decalFrame) {
      let decalCount = 0;
      bCtx.save();
      bCtx.globalAlpha = map.biome === "spore_abyss" ? 0.72 : 0.58;
      for (let y = 2; y < map.height - 2 && decalCount < 14; y++) {
        for (let x = 2; x < map.width - 2 && decalCount < 14; x++) {
          if (getTerrain(map, x, y) !== "FLOOR") continue;
          const hash = ((x * 197 + y * 353 + map.id.length * 17) >>> 0) % 29;
          if (hash !== 0) continue;
          // Keep decals clear of Core/Rifts/Geysers/Tech Pods
          let clear = true;
          for (let dy = -1; dy <= 1 && clear; dy++) {
            for (let dx = -1; dx <= 1 && clear; dx++) {
              const nt = getTerrain(map, x + dx, y + dy);
              if (nt === "CORE" || nt === "RIFT" || nt === "GEYSER" || nt === "TECH_POD") {
                clear = false;
              }
            }
          }
          if (!clear) continue;
          const sz = T * 1.45;
          const cx = (x + 0.5) * T;
          const cy = (y + 0.5) * T;
          bCtx.save();
          bCtx.translate(cx, cy);
          if (((x * 13 + y * 7) & 1) === 1) bCtx.scale(-1, 1);
          bCtx.drawImage(
            ap.biomeLayer,
            decalFrame.x,
            decalFrame.y,
            decalFrame.w,
            decalFrame.h,
            -sz / 2,
            -sz / 2,
            sz,
            sz
          );
          bCtx.restore();
          decalCount++;
        }
      }
      bCtx.restore();
    }

    // Core reinforced metallic foundation beneath 2x2 coreCells
    if (map.coreCells.length > 0) {
      let minX = Infinity;
      let minY = Infinity;
      for (const c of map.coreCells) {
        if (c.x < minX) minX = c.x;
        if (c.y < minY) minY = c.y;
      }
      const cx = (minX + 1) * T;
      const cy = (minY + 1) * T;
      const padR = T * 1.38;
      bCtx.save();
      bCtx.fillStyle = "rgba(18, 26, 36, 0.72)";
      bCtx.strokeStyle =
        map.biome === "cryo_moon"
          ? "rgba(140, 224, 255, 0.55)"
          : map.biome === "spore_abyss"
            ? "rgba(170, 140, 255, 0.55)"
            : "rgba(255, 200, 110, 0.45)";
      bCtx.lineWidth = 3;
      bCtx.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
        const px = cx + Math.cos(a) * padR;
        const py = cy + Math.sin(a) * padR;
        if (i === 0) bCtx.moveTo(px, py);
        else bCtx.lineTo(px, py);
      }
      bCtx.closePath();
      bCtx.fill();
      bCtx.stroke();
      bCtx.restore();
    }

    // Layer 1b: Soft feathered ambient-occlusion ground shadow under every MESA & RIM cell
    const aoColor =
      map.biome === "cryo_moon"
        ? "rgba(14, 34, 58, 0.30)"
        : map.biome === "spore_abyss"
          ? "rgba(8, 4, 22, 0.48)"
          : "rgba(18, 9, 4, 0.34)";
    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) {
        const t = getTerrain(map, x, y);
        if (t !== "MESA" && t !== "RIM") continue;
        const cx = (x + 0.5) * T;
        const cy = (y + 0.62) * T;
        const grad = bCtx.createRadialGradient(cx, cy, T * 0.12, cx, cy, T * 0.94);
        grad.addColorStop(0, aoColor);
        grad.addColorStop(1, "rgba(0, 0, 0, 0)");
        bCtx.fillStyle = grad;
        bCtx.beginPath();
        bCtx.arc(cx, cy, T * 0.94, 0, Math.PI * 2);
        bCtx.fill();
      }
    }

    // Layer 2a: Greedy multi-tile MESA partitioning (2x2 -> 2x1 -> 1x2 -> 1x1)
    type LayerPiece = {
      kind: "mesa_2x2" | "ridge_h" | "ridge_v" | "pillar_1x1" | "rim_pad";
      x: number;
      y: number;
      w: number;
      h: number;
      sortY: number;
    };
    const used: boolean[][] = Array.from({ length: map.height }, () =>
      Array.from({ length: map.width }, () => false)
    );
    const pieces: LayerPiece[] = [];
    const isUnusedMesa = (x: number, y: number) =>
      x >= 0 && x < map.width && y >= 0 && y < map.height && !used[y]![x] && getTerrain(map, x, y) === "MESA";

    // Pass 1: 2x2 mesa islands
    for (let y = 0; y < map.height - 1; y++) {
      for (let x = 0; x < map.width - 1; x++) {
        if (isUnusedMesa(x, y) && isUnusedMesa(x + 1, y) && isUnusedMesa(x, y + 1) && isUnusedMesa(x + 1, y + 1)) {
          used[y]![x] = used[y]![x + 1] = used[y + 1]![x] = used[y + 1]![x + 1] = true;
          pieces.push({ kind: "mesa_2x2", x, y, w: 2, h: 2, sortY: y + 2 });
        }
      }
    }
    // Pass 2: 2x1 horizontal ridges
    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width - 1; x++) {
        if (isUnusedMesa(x, y) && isUnusedMesa(x + 1, y)) {
          used[y]![x] = used[y]![x + 1] = true;
          pieces.push({ kind: "ridge_h", x, y, w: 2, h: 1, sortY: y + 1 });
        }
      }
    }
    // Pass 3: 1x2 vertical cliff spurs
    for (let y = 0; y < map.height - 1; y++) {
      for (let x = 0; x < map.width; x++) {
        if (isUnusedMesa(x, y) && isUnusedMesa(x, y + 1)) {
          used[y]![x] = used[y + 1]![x] = true;
          pieces.push({ kind: "ridge_v", x, y, w: 1, h: 2, sortY: y + 2 });
        }
      }
    }
    // Pass 4: remaining 1x1 spires
    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) {
        if (isUnusedMesa(x, y)) {
          used[y]![x] = true;
          pieces.push({ kind: "pillar_1x1", x, y, w: 1, h: 1, sortY: y + 1 });
        }
      }
    }
    // Layer 2b: High-ground RIM perch pads sorted into the same 2.5D Y-order
    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) {
        if (getTerrain(map, x, y) === "RIM") {
          pieces.push({ kind: "rim_pad", x, y, w: 1, h: 1, sortY: y + 1.05 });
        }
      }
    }

    pieces.sort((a, b) => (a.sortY !== b.sortY ? a.sortY - b.sortY : a.x - b.x));

    for (const item of pieces) {
      const f = frames[item.kind];
      if (!f) continue;
      const isRim = item.kind === "rim_pad";
      const isMulti = item.w > 1 || item.h > 1;
      const scaleMul = isMulti ? 1.28 : isRim ? 1.22 : 1.18;
      const dw = item.w * T * scaleMul;
      const dh = item.h * T * scaleMul;
      const cx = (item.x + item.w / 2) * T;
      const cy = (item.y + item.h / 2) * T - T * 0.08;

      // Grounded base shadow ellipse
      bCtx.fillStyle = map.biome === "cryo_moon" ? "rgba(18, 42, 68, 0.28)" : "rgba(0, 0, 0, 0.34)";
      bCtx.beginPath();
      bCtx.ellipse(cx + T * 0.05, cy + dh * 0.26, dw * 0.44, dh * 0.24, 0, 0, Math.PI * 2);
      bCtx.fill();

      bCtx.save();
      bCtx.translate(cx, cy);
      if (!isRim && ((item.x * 73 + item.y * 31) & 1) === 1) {
        bCtx.scale(-1, 1);
      }
      bCtx.drawImage(ap.biomeLayer, f.x, f.y, f.w, f.h, -dw / 2, -dh / 2, dw, dh);
      bCtx.restore();
    }

    return this.basinCanvas;
  }

  private drawTerrain(
    ctx: CanvasRenderingContext2D,
    map: ReturnType<FrontierSimEngine["getMap"]>,
    snap: Readonly<SimSnapshot>,
    px: number,
    timeSec: number,
    interaction: InteractionState
  ): void {
    const worldW = map.width * px;
    const worldH = map.height * px;
    const ap = this.assetPack;
    const basinCanvas = this.getCompositedBasinCanvas(map, ap);

    if (basinCanvas) {
      ctx.drawImage(basinCanvas, 0, 0, worldW, worldH);
    } else {
      const grad = ctx.createRadialGradient(
        worldW * 0.5, worldH * 0.5, worldW * 0.1,
        worldW * 0.5, worldH * 0.5, worldW * 0.65
      );
      grad.addColorStop(0, "#6c4835");
      grad.addColorStop(0.55, "#543728");
      grad.addColorStop(1, "#39241b");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, worldW, worldH);
    }

    // Subtle tactical grid & Rim Perch highlight brackets when placing a build card
    const showHints = interaction.selectedBuildId !== null;
    if (showHints) {
      ctx.strokeStyle = "rgba(255, 224, 196, 0.10)";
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
    }

    const riftById = new Map(snap.rifts.map((r) => [r.id, r]));

    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) {
        const t = getTerrain(map, x, y);
        const cx = x * px;
        const cy = y * px;

        if (!basinCanvas) {
          if (t === "MESA") {
            ctx.fillStyle = "#2b1d18";
            ctx.fillRect(cx, cy, px + 0.5, px + 0.5);
            ctx.fillStyle = "#3f2a22";
            ctx.fillRect(cx + 1, cy + 1, px - 2, px - Math.max(3, px * 0.14));
          } else if (t === "RIM") {
            ctx.fillStyle = "#7a533c";
            ctx.fillRect(cx + 1, cy + 1, px - 2, px - 2);
            ctx.strokeStyle = "#d9a273";
            ctx.lineWidth = Math.max(1, px * 0.045);
            ctx.strokeRect(cx + 2, cy + 2, px - 4, px - 4);
          }
        } else if (showHints && t === "RIM") {
          ctx.strokeStyle = "rgba(255, 214, 150, 0.48)";
          ctx.lineWidth = 1.5;
          ctx.strokeRect(cx + 3, cy + 3, px - 6, px - 6);
        }

        if (t === "GEYSER") {
          const pulse = 0.72 + 0.28 * Math.sin(timeSec * 3.4 + x);
          const g = ctx.createRadialGradient(cx + px / 2, cy + px / 2, 0, cx + px / 2, cy + px / 2, px * 0.65);
          g.addColorStop(0, `rgba(255, 209, 102, ${0.42 * pulse})`);
          g.addColorStop(1, "rgba(255, 209, 102, 0)");
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(cx + px / 2, cy + px / 2, px * 0.65, 0, Math.PI * 2);
          ctx.fill();
          if (ap?.terrainFrames["geyser"]) {
            const f = ap.terrainFrames["geyser"];
            ctx.drawImage(ap.terrain, f.x, f.y, f.w, f.h, cx - px * 0.1, cy - px * 0.15, px * 1.2, px * 1.2);
          }
        } else if (t === "TECH_POD") {
          const pulse = 0.7 + 0.3 * Math.sin(timeSec * 3.0 + y);
          const g = ctx.createRadialGradient(cx + px / 2, cy + px / 2, 0, cx + px / 2, cy + px / 2, px * 0.6);
          g.addColorStop(0, `rgba(56, 224, 255, ${0.38 * pulse})`);
          g.addColorStop(1, "rgba(56, 224, 255, 0)");
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(cx + px / 2, cy + px / 2, px * 0.6, 0, Math.PI * 2);
          ctx.fill();
          if (ap?.terrainFrames["tech_pod"]) {
            const f = ap.terrainFrames["tech_pod"];
            ctx.drawImage(ap.terrain, f.x, f.y, f.w, f.h, cx - px * 0.05, cy - px * 0.08, px * 1.1, px * 1.1);
          }
        } else if (t === "RIFT") {
          const rDef = map.rifts.find((rr) => rr.x === x && rr.y === y);
          const awake = rDef ? riftById.get(rDef.id)?.awake === true : false;
          const p = 0.75 + 0.25 * Math.sin(timeSec * (awake ? 5.2 : 2.2) + y);
          const g = ctx.createRadialGradient(cx + px / 2, cy + px / 2, 0, cx + px / 2, cy + px / 2, px * (awake ? 0.92 : 0.72));
          g.addColorStop(0, awake ? `rgba(255, 62, 92, ${0.58 * p})` : `rgba(180, 62, 92, ${0.28 * p})`);
          g.addColorStop(1, "rgba(255, 62, 92, 0)");
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(cx + px / 2, cy + px / 2, px * (awake ? 0.92 : 0.72), 0, Math.PI * 2);
          ctx.fill();
          if (ap?.terrainFrames["rift"]) {
            const f = ap.terrainFrames["rift"];
            ctx.drawImage(ap.terrain, f.x, f.y, f.w, f.h, cx - px * 0.25, cy - px * 0.25, px * 1.5, px * 1.5);
          }
        }
      }
    }

    // Central Colony Drop-Core (2x2 hero landmark)
    if (map.coreCells.length > 0) {
      let minX = Infinity;
      let minY = Infinity;
      for (const c of map.coreCells) {
        if (c.x < minX) minX = c.x;
        if (c.y < minY) minY = c.y;
      }
      const cx = (minX + 1) * px;
      const cy = (minY + 1) * px;
      const pulse = 0.72 + 0.28 * Math.sin(timeSec * 3.0);
      const glow = ctx.createRadialGradient(cx, cy, px * 0.2, cx, cy, px * 1.45);
      glow.addColorStop(0, `rgba(56, 224, 255, ${0.38 * pulse})`);
      glow.addColorStop(1, "rgba(56, 224, 255, 0)");
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(cx, cy, px * 1.45, 0, Math.PI * 2);
      ctx.fill();

      if (ap?.terrainFrames["core"]) {
        const f = ap.terrainFrames["core"];
        ctx.drawImage(ap.terrain, f.x, f.y, f.w, f.h, minX * px - px * 0.16, minY * px - px * 0.2, px * 2.32, px * 2.32);
      } else {
        ctx.fillStyle = "#1a2b3c";
        ctx.beginPath();
        ctx.arc(cx, cy, px * 0.92, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "#38e0ff";
        ctx.lineWidth = Math.max(2, px * 0.08);
        ctx.stroke();
      }
    }
  }

  private drawPowerGridAndFog(
    ctx: CanvasRenderingContext2D,
    mapW: number,
    mapH: number,
    px: number,
    power: ReturnType<FrontierSimEngine["getPowerTelemetry"]>,
    timeSec: number,
    biome: string,
    snap: Readonly<SimSnapshot>
  ): void {
    const scale = 32;
    const ow = mapW * scale;
    const oh = mapH * scale;
    if (this.fogCanvas.width !== ow || this.fogCanvas.height !== oh) {
      this.fogCanvas.width = ow;
      this.fogCanvas.height = oh;
      this.powerMaskCanvas.width = ow;
      this.powerMaskCanvas.height = oh;
    }

    // Biome-tuned frontier fog outside connected Power Grid
    const fCtx = this.fogCtx;
    fCtx.clearRect(0, 0, ow, oh);
    fCtx.fillStyle =
      biome === "spore_abyss"
        ? "rgba(8, 6, 22, 0.56)"
        : biome === "cryo_moon"
          ? "rgba(8, 16, 28, 0.28)"
          : "rgba(8, 12, 20, 0.30)";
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

    // Unioned glowing cyan outer perimeter ring
    const pCtx = this.powerMaskCtx;
    pCtx.clearRect(0, 0, ow, oh);
    const pulse = 0.72 + 0.2 * Math.sin(timeSec * 2.8);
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

    // Energy conduit arcs connecting Core -> Pylons
    ctx.save();
    ctx.strokeStyle = "rgba(56, 224, 255, 0.42)";
    ctx.lineWidth = Math.max(1.5, px * 0.05);
    ctx.setLineDash([px * 0.22, px * 0.14]);
    ctx.lineDashOffset = -timeSec * px * 0.75;
    for (const [src, dst] of power.links) {
      ctx.beginPath();
      ctx.moveTo(src.x * px, src.y * px);
      ctx.lineTo(dst.x * px, dst.y * px);
      ctx.stroke();
    }
    ctx.restore();

    // Warm amber thermal heater rings during Cryo-Moon blizzards (3.8-cell radius)
    if (biome === "cryo_moon" && snap.blizzardActive) {
      const heatRadius = 3.8 * px;
      ctx.save();
      for (const src of power.sources) {
        const sx = src.x * px;
        const sy = src.y * px;
        const g = ctx.createRadialGradient(sx, sy, px * 0.3, sx, sy, heatRadius);
        g.addColorStop(0, "rgba(255, 178, 72, 0.14)");
        g.addColorStop(1, "rgba(255, 178, 72, 0)");
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(sx, sy, heatRadius, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = "rgba(255, 178, 72, 0.42)";
        ctx.lineWidth = Math.max(1.5, px * 0.045);
        ctx.setLineDash([px * 0.22, px * 0.18]);
        ctx.lineDashOffset = timeSec * px * 0.5;
        ctx.beginPath();
        ctx.arc(sx, sy, heatRadius, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }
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
      if (awake) {
        ctx.save();
        ctx.setLineDash([]);
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.strokeStyle = "rgba(255, 98, 68, 0.14)";
        ctx.lineWidth = px * 0.65;
        ctx.stroke();
        ctx.restore();
      }
      ctx.strokeStyle = awake
        ? "rgba(255, 98, 68, 0.65)"
        : "rgba(255, 198, 140, 0.22)";
      ctx.lineWidth = awake ? Math.max(2.5, px * 0.11) : Math.max(1, px * 0.045);
      ctx.setLineDash([px * 0.26, px * 0.2]);
      ctx.lineDashOffset = awake ? -timeSec * px * 1.65 : -timeSec * px * 0.35;
      ctx.stroke();

      // Animated directional chevron pips sliding along active trails toward the Core
      if (awake) {
        ctx.setLineDash([]);
        const totalSegs = trail.points.length - 1;
        const pipSpacing = 4.0;
        const offset = (timeSec * 2.2) % pipSpacing;
        ctx.strokeStyle = "rgba(255, 224, 168, 0.88)";
        ctx.lineWidth = Math.max(1.8, px * 0.065);
        for (let s = offset; s < totalSegs; s += pipSpacing) {
          const idx = Math.floor(s);
          const frac = s - idx;
          const a = trail.points[idx];
          const b = trail.points[idx + 1];
          if (!a || !b) continue;
          const ax = (a.x + 0.5) * px;
          const ay = (a.y + 0.5) * px;
          const bx = (b.x + 0.5) * px;
          const by = (b.y + 0.5) * px;
          const mx = ax + (bx - ax) * frac;
          const my = ay + (by - ay) * frac;
          const ang = Math.atan2(by - ay, bx - ax);
          const sz = Math.max(4, px * 0.16);
          ctx.save();
          ctx.translate(mx, my);
          ctx.rotate(ang);
          ctx.beginPath();
          ctx.moveTo(-sz * 0.7, -sz * 0.65);
          ctx.lineTo(sz * 0.55, 0);
          ctx.lineTo(-sz * 0.7, sz * 0.65);
          ctx.stroke();
          ctx.restore();
        }
      }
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
          ctx.lineWidth = Math.max(2.5, px * 0.08);
          ctx.beginPath();
          ctx.arc(cx, cy, px * 0.58 + Math.sin(timeSec * 8) * 2.5, 0, Math.PI * 2);
          ctx.stroke();
        }
      }

      // Aegis shield dome
      if (def?.shieldDomeRadius && s.powered) {
        const dome = ctx.createRadialGradient(cx, cy, px * 0.2, cx, cy, def.shieldDomeRadius * px);
        dome.addColorStop(0, "rgba(94, 226, 255, 0.03)");
        dome.addColorStop(0.85, "rgba(94, 226, 255, 0.14)");
        dome.addColorStop(1, "rgba(94, 226, 255, 0.42)");
        ctx.fillStyle = dome;
        ctx.beginPath();
        ctx.arc(cx, cy, def.shieldDomeRadius * px, 0, Math.PI * 2);
        ctx.fill();
      }

      // Ground drop shadow
      ctx.fillStyle = "rgba(0, 0, 0, 0.46)";
      ctx.beginPath();
      ctx.ellipse(cx, cy + px * 0.18, px * 0.44, px * 0.28, 0, 0, Math.PI * 2);
      ctx.fill();

      // Base sprite (symmetrical Nano Banana 3 pedestal)
      const baseFrame = ap?.baseFrames[s.structureId];
      if (ap && baseFrame) {
        const [, , wFrac, hFrac] = baseFrame.pivot;
        const dw = px * wFrac * 1.08;
        const dh = px * hFrac * 1.08;
        ctx.save();
        if (!s.powered) ctx.globalAlpha = 0.65;
        ctx.drawImage(ap.bases, baseFrame.x, baseFrame.y, baseFrame.w, baseFrame.h, cx - dw / 2, cy - dh / 2 - px * 0.04, dw, dh);
        ctx.restore();
      } else {
        ctx.fillStyle = s.powered ? "#1d2a38" : "#3a251d";
        ctx.strokeStyle = isSelected ? "#ffffff" : s.powered ? color : "#ff9b42";
        ctx.lineWidth = isSelected ? 2.5 : 1.8;
        ctx.beginPath();
        ctx.roundRect(cx - px * 0.35, cy - px * 0.35, px * 0.7, px * 0.7, px * 0.14);
        ctx.fill();
        ctx.stroke();
      }

      // Subtle glowing aura on Relay Pylon / Tesla Substation / Cryo-Grav
      if (s.powered && (s.structureId === "relay_pylon" || s.structureId === "tesla_substation" || s.structureId === "cryo_grav_emitter")) {
        const glowR = px * (s.structureId === "tesla_substation" ? 0.68 : 0.48);
        const aura = ctx.createRadialGradient(cx, cy - px * 0.14, 0, cx, cy - px * 0.14, glowR);
        aura.addColorStop(0, s.structureId === "cryo_grav_emitter" ? "rgba(105, 232, 210, 0.32)" : "rgba(56, 224, 255, 0.36)");
        aura.addColorStop(1, "rgba(56, 224, 255, 0)");
        ctx.fillStyle = aura;
        ctx.beginPath();
        ctx.arc(cx, cy - px * 0.14, glowR, 0, Math.PI * 2);
        ctx.fill();
      }

      // Smoothly tracking code-rotated barrel with recoil spring & muzzle flash
      const recoil = this.recoilMap.get(s.entityId) ?? 0;
      const mFlash = this.muzzleFlashMap.get(s.entityId) ?? 0;
      const angle = this.aimAngles.get(s.entityId) ?? 0;
      const barrelFrame = ap?.barrelFrames[s.structureId];
      if (ap && barrelFrame) {
        const [pivX, pivY, wFrac, hFrac] = barrelFrame.pivot;
        const drawW = px * wFrac * 1.04;
        const drawH = px * hFrac * 1.04;
        ctx.save();
        ctx.translate(cx, cy - px * 0.12);
        ctx.rotate(angle);
        ctx.translate(-recoil * px * 0.12, 0);
        if (!s.powered) ctx.globalAlpha = 0.68;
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
        if (mFlash > 0.1) {
          const tip = drawW * (1 - pivX) + px * 0.06;
          const fg = ctx.createRadialGradient(tip, 0, 0, tip, 0, px * 0.32 * mFlash);
          fg.addColorStop(0, "rgba(255, 255, 230, 0.95)");
          fg.addColorStop(0.45, "rgba(255, 198, 72, 0.8)");
          fg.addColorStop(1, "rgba(255, 120, 40, 0)");
          ctx.fillStyle = fg;
          ctx.beginPath();
          ctx.arc(tip, 0, px * 0.32 * mFlash, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      // Brownout flicker badge
      if (!s.powered) {
        const flick = Math.sin(timeSec * 14 + s.entityId) > 0;
        ctx.fillStyle = flick ? "#ff5666" : "#ffb443";
        ctx.beginPath();
        ctx.arc(cx + px * 0.32, cy - px * 0.32, px * 0.1, 0, Math.PI * 2);
        ctx.fill();
      }

      // Fusion merge progress ring + orbiting golden Weld-Drone
      if (s.fusingIntoId && s.fusionCompleteTick !== null) {
        const pct = Math.max(0, Math.min(1, 1 - (s.fusionCompleteTick - snap.tick) / 60));
        ctx.strokeStyle = "#ffd166";
        ctx.lineWidth = Math.max(3, px * 0.08);
        ctx.beginPath();
        ctx.arc(cx, cy, px * 0.48, -Math.PI / 2, -Math.PI / 2 + pct * Math.PI * 2);
        ctx.stroke();

        const droneAng = timeSec * 9.5;
        const dx = cx + Math.cos(droneAng) * px * 0.46;
        const dy = cy + Math.sin(droneAng) * px * 0.46;
        ctx.fillStyle = "#ffe082";
        ctx.beginPath();
        ctx.arc(dx, dy, px * 0.1, 0, Math.PI * 2);
        ctx.fill();
        if (Math.sin(timeSec * 25) > 0) {
          this.spawnParticle(dx / px, dy / px, this.fxRng.range(-1.5, 1.5), this.fxRng.range(-1.5, 1.5), 0.05, "#fff4c0", 0.2);
        }
      }

      if (s.hp < s.maxHp) {
        this.drawHpBar(ctx, cx, cy - px * 0.52, px * 0.72, s.hp / s.maxHp, "#38e0ff");
      }

      if (isSelected) {
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(cx, cy, px * 0.52, 0, Math.PI * 2);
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
      const prevX = this.lastUnitX.get(u.id) ?? u.x;
      const facingLeft = u.x < prevX - 0.001;
      if (Math.abs(u.x - prevX) > 0.001) this.lastUnitX.set(u.id, u.x);

      const unitKey =
        pDef?.id === "goliath_siege_mech"
          ? "goliath"
          : pDef?.id === "aegis_shield_bunker"
            ? "warden"
            : "trooper";
      const size = unitKey === "goliath" ? px * 1.0 : px * 0.62;

      // Ground contact shadow
      ctx.fillStyle = "rgba(0, 0, 0, 0.42)";
      ctx.beginPath();
      ctx.ellipse(sx, sy + size * 0.34, size * 0.32, size * 0.14, 0, 0, Math.PI * 2);
      ctx.fill();

      const strip = ap?.unitFrames[unitKey];
      if (ap && strip && strip.frames.length > 0) {
        const frameIdx = Math.floor(timeSec * 7 + u.id) % strip.frameCount;
        const f = strip.frames[frameIdx] ?? strip.frames[0]!;
        ctx.save();
        ctx.translate(sx, sy);
        if (facingLeft) ctx.scale(-1, 1);
        ctx.drawImage(ap.units, f.x, f.y, f.w, f.h, -size / 2, -size / 2, size, size);
        ctx.restore();
      } else {
        ctx.fillStyle = unitKey === "goliath" ? "#f2c94c" : unitKey === "warden" ? "#5ee2ff" : "#78df8f";
        ctx.beginPath();
        ctx.arc(sx, sy, size * 0.35, 0, Math.PI * 2);
        ctx.fill();
      }
      if (u.hp < u.maxHp) {
        this.drawHpBar(ctx, sx, sy - size * 0.52, size * 0.62, u.hp / u.maxHp, "#78df8f");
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
      if (Math.abs(wx - prevTracked) > 0.001) this.lastEnemyX.set(e.entityId, wx);

      const isBoss = e.enemyId === "hive_matriarch";
      const isFlyer = e.domain === "AIR";
      const size = isBoss
        ? px * 1.48
        : e.enemyId === "carapace_crusher"
          ? px * 1.0
          : e.enemyId === "sand_stalker"
            ? px * 0.88
            : px * 0.78;

      // Ground contact shadow (offset lower for airborne Shrike Mantas!)
      ctx.fillStyle = "rgba(0, 0, 0, 0.42)";
      ctx.beginPath();
      ctx.ellipse(sx, sy + (isFlyer ? size * 0.58 : size * 0.30), size * 0.32, size * 0.14, 0, 0, Math.PI * 2);
      ctx.fill();

      const flash = this.hitFlashMap.get(e.entityId) ?? 0;

      ctx.save();
      if (!e.revealed) ctx.globalAlpha = 0.35;

      const strip = ap?.unitFrames[e.enemyId];
      if (ap && strip && strip.frames.length > 0) {
        const animFps = isFlyer ? 9 : e.enemyId === "skitterling" ? 11 : 7;
        const frameIdx = Math.floor(timeSec * animFps + e.entityId) % strip.frameCount;
        const f = strip.frames[frameIdx] ?? strip.frames[0]!;
        ctx.translate(sx, sy - (isFlyer ? px * 0.18 : 0));
        if (facingLeft) ctx.scale(-1, 1);
        ctx.drawImage(ap.units, f.x, f.y, f.w, f.h, -size / 2, -size / 2, size, size);
        if (flash > 0.15) {
          ctx.globalCompositeOperation = "lighter";
          ctx.globalAlpha = flash * 0.55;
          ctx.drawImage(ap.units, f.x, f.y, f.w, f.h, -size / 2, -size / 2, size, size);
        }
      } else {
        ctx.fillStyle = ENEMY_COLORS[e.enemyId] ?? "#e55b52";
        ctx.beginPath();
        ctx.arc(sx, sy, size * 0.4, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      if (e.hp < e.maxHp || isBoss) {
        this.drawHpBar(
          ctx,
          sx,
          sy - size * 0.52 - (isFlyer ? px * 0.16 : 0),
          isBoss ? px * 1.1 : px * 0.58,
          e.hp / e.maxHp,
          e.slowFactor > 0 ? "#69e8d2" : "#ff5666"
        );
      }
    }
  }

  private drawFx(
    ctx: CanvasRenderingContext2D,
    fxList: ReadonlyArray<RenderFxItem>,
    px: number,
    timeSec: number
  ): void {
    for (const fx of fxList) {
      const progress = Math.max(0, Math.min(1, fx.age / fx.duration));
      const t = 1 - progress;
      if (t <= 0) continue;

      ctx.save();
      if (fx.kind === "SHOT") {
        // Animated high-velocity tracer bolt traveling along the shot line
        const bx = fx.fromX + (fx.toX - fx.fromX) * progress;
        const by = fx.fromY + (fx.toY - fx.fromY) * progress;
        const tx = fx.fromX + (fx.toX - fx.fromX) * Math.max(0, progress - 0.35);
        const ty = fx.fromY + (fx.toY - fx.fromY) * Math.max(0, progress - 0.35);
        ctx.strokeStyle = `rgba(255, 224, 110, ${t})`;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(tx * px, ty * px);
        ctx.lineTo(bx * px, by * px);
        ctx.stroke();
        ctx.fillStyle = "#fff8d6";
        ctx.beginPath();
        ctx.arc(bx * px, by * px, 2.5, 0, Math.PI * 2);
        ctx.fill();
      } else if (fx.kind === "BEAM") {
        // Layered Prism Rail-Spire thermal beam (violet halo + white-hot core)
        ctx.strokeStyle = `rgba(182, 118, 255, ${t * 0.85})`;
        ctx.lineWidth = 9 * t + 2;
        ctx.beginPath();
        ctx.moveTo(fx.fromX * px, fx.fromY * px);
        ctx.lineTo(fx.toX * px, fx.toY * px);
        ctx.stroke();
        ctx.strokeStyle = `rgba(255, 245, 255, ${t})`;
        ctx.lineWidth = 3 * t + 0.5;
        ctx.beginPath();
        ctx.moveTo(fx.fromX * px, fx.fromY * px);
        ctx.lineTo(fx.toX * px, fx.toY * px);
        ctx.stroke();
      } else if (fx.kind === "TESLA" || fx.kind === "ARC") {
        // Jagged 4-segment electric lightning bolt
        const segs = 4;
        ctx.strokeStyle = `rgba(88, 240, 255, ${t})`;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(fx.fromX * px, fx.fromY * px);
        for (let i = 1; i < segs; i++) {
          const u = i / segs;
          const jx = Math.sin(timeSec * 55 + i * 7 + fx.fromX) * 9;
          const jy = Math.cos(timeSec * 49 + i * 11 + fx.fromY) * 9;
          ctx.lineTo(
            (fx.fromX + (fx.toX - fx.fromX) * u) * px + jx,
            (fx.fromY + (fx.toY - fx.fromY) * u) * px + jy
          );
        }
        ctx.lineTo(fx.toX * px, fx.toY * px);
        ctx.stroke();
      } else if (fx.kind === "SPLASH") {
        // First 45%: arcing shell flight; remaining 55%: shockwave crater burst
        if (progress < 0.45) {
          const u = progress / 0.45;
          const sx = fx.fromX + (fx.toX - fx.fromX) * u;
          const sy = fx.fromY + (fx.toY - fx.fromY) * u;
          const arcLift = Math.sin(u * Math.PI) * 1.15;
          ctx.fillStyle = "rgba(0, 0, 0, 0.35)";
          ctx.beginPath();
          ctx.arc(sx * px, sy * px, 4, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = "#ffae4d";
          ctx.beginPath();
          ctx.arc(sx * px, (sy - arcLift) * px, 5.5, 0, Math.PI * 2);
          ctx.fill();
        } else {
          const u = (progress - 0.45) / 0.55;
          const r = fx.radius * px * (0.28 + 0.72 * u);
          ctx.fillStyle = `rgba(255, 130, 48, ${(1 - u) * 0.35})`;
          ctx.strokeStyle = `rgba(255, 224, 132, ${1 - u})`;
          ctx.lineWidth = 3 * (1 - u) + 1;
          ctx.beginPath();
          ctx.arc(fx.toX * px, fx.toY * px, r, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      } else if (fx.kind === "FUSION") {
        const r = fx.radius * px * (0.3 + 0.7 * progress);
        ctx.strokeStyle = `rgba(255, 209, 102, ${t})`;
        ctx.fillStyle = `rgba(255, 209, 102, ${t * 0.25})`;
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.arc(fx.toX * px, fx.toY * px, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else if (fx.kind === "CRYO" || fx.kind === "EMP") {
        const r = fx.radius * px * (0.25 + 0.75 * progress);
        ctx.strokeStyle =
          fx.kind === "EMP"
            ? `rgba(255, 72, 102, ${t * 0.9})`
            : `rgba(105, 232, 210, ${t * 0.7})`;
        ctx.lineWidth = fx.kind === "EMP" ? 4 * t + 1 : 2.5 * t + 1;
        ctx.beginPath();
        ctx.arc(fx.fromX * px, fx.fromY * px, r, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  private drawParticlesAndText(ctx: CanvasRenderingContext2D, px: number): void {
    for (const p of this.particles) {
      const a = Math.max(0, 1 - p.age / p.duration);
      ctx.globalAlpha = a;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x * px, p.y * px, Math.max(1.2, p.size * px), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    ctx.textAlign = "center";
    ctx.font = `800 ${Math.max(10, Math.round(px * 0.28))}px Inter, system-ui, sans-serif`;
    for (const ft of this.floatingTexts) {
      const a = Math.max(0, 1 - ft.age / ft.duration);
      ctx.globalAlpha = a;
      ctx.fillStyle = "rgba(0,0,0,0.65)";
      ctx.fillText(ft.text, ft.x * px + 1, ft.y * px + 1);
      ctx.fillStyle = ft.color;
      ctx.fillText(ft.text, ft.x * px, ft.y * px);
    }
    ctx.globalAlpha = 1;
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
    const map = engine.getMap();
    const fusions = engine.getContent().fusions;

    if (interaction.selectedEntityId !== null) {
      const sel = snap.structures.find((s) => s.entityId === interaction.selectedEntityId);
      const def = sel ? defs.get(sel.structureId) : undefined;
      if (sel && def) {
        const cx = (sel.cellX + 0.5) * px;
        const cy = (sel.cellY + 0.5) * px;
        const ringR = (def.range ?? def.powerRadius ?? 0) * px;
        if (ringR > 0) {
          ctx.fillStyle = "rgba(56, 224, 255, 0.08)";
          ctx.strokeStyle = "rgba(56, 224, 255, 0.65)";
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }

        // Squad rally flag & tether
        if (sel.rallyX !== null && sel.rallyY !== null) {
          const rx = sel.rallyX * px;
          const ry = sel.rallyY * px;
          ctx.save();
          ctx.strokeStyle = "rgba(120, 223, 143, 0.85)";
          ctx.lineWidth = 2;
          ctx.setLineDash([6, 5]);
          ctx.lineDashOffset = -timeSec * 22;
          ctx.beginPath();
          ctx.moveTo(cx, cy);
          ctx.lineTo(rx, ry);
          ctx.stroke();
          ctx.setLineDash([]);

          // Flagpole + pennant
          ctx.strokeStyle = "#ffd166";
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(rx, ry + px * 0.12);
          ctx.lineTo(rx, ry - px * 0.42);
          ctx.stroke();
          ctx.fillStyle = "#78df8f";
          ctx.beginPath();
          ctx.moveTo(rx, ry - px * 0.42);
          ctx.lineTo(rx + px * 0.34, ry - px * 0.28);
          ctx.lineTo(rx, ry - px * 0.14);
          ctx.closePath();
          ctx.fill();
          ctx.beginPath();
          ctx.arc(rx, ry, px * 0.14, 0, Math.PI * 2);
          ctx.strokeStyle = "rgba(120, 223, 143, 0.7)";
          ctx.stroke();
          ctx.restore();
        }
      }
    }

    // Drag-to-Fuse line + floating compatibility tooltip
    if (interaction.dragFuseSourceId !== null && interaction.dragPointerWorld) {
      const src = snap.structures.find((s) => s.entityId === interaction.dragFuseSourceId);
      if (src) {
        ctx.save();
        ctx.strokeStyle = "#ffd166";
        ctx.lineWidth = 3;
        ctx.setLineDash([8, 6]);
        ctx.lineDashOffset = -timeSec * 30;
        ctx.beginPath();
        ctx.moveTo((src.cellX + 0.5) * px, (src.cellY + 0.5) * px);
        ctx.lineTo(interaction.dragPointerWorld.x * px, interaction.dragPointerWorld.y * px);
        ctx.stroke();
        ctx.setLineDash([]);

        if (interaction.hoverCell) {
          const dst = snap.structures.find(
            (s) =>
              s.entityId !== src.entityId &&
              s.cellX === interaction.hoverCell!.x &&
              s.cellY === interaction.hoverCell!.y &&
              s.powered &&
              !s.fusingIntoId &&
              s.gridComponentId === src.gridComponentId
          );
          if (dst) {
            const recipe = fusions.find(
              (f) =>
                (f.inputA === src.structureId && f.inputB === dst.structureId) ||
                (f.inputB === src.structureId && f.inputA === dst.structureId)
            );
            const resultDef = recipe ? defs.get(recipe.resultId) : undefined;
            if (resultDef && canStructureSitOnTerrain(resultDef, getTerrain(map, dst.cellX, dst.cellY))) {
              const label = `FUSE → ${resultDef.name} (0c)`;
              ctx.font = `800 ${Math.max(11, Math.round(px * 0.28))}px Inter, system-ui, sans-serif`;
              const tw = ctx.measureText(label).width;
              const bw = tw + 18;
              const bh = 24;
              const bx = (dst.cellX + 0.5) * px - bw / 2;
              const by = dst.cellY * px - bh - 8;
              ctx.fillStyle = "rgba(10, 16, 26, 0.94)";
              ctx.strokeStyle = "#ffd166";
              ctx.lineWidth = 1.8;
              ctx.beginPath();
              ctx.roundRect(bx, by, bw, bh, 999);
              ctx.fill();
              ctx.stroke();
              ctx.fillStyle = "#ffe29a";
              ctx.textAlign = "center";
              ctx.textBaseline = "middle";
              ctx.fillText(label, (dst.cellX + 0.5) * px, by + bh / 2);
            }
          }
        }
        ctx.restore();
      }
    }

    // Geyser-to-Rift early-wake warning link when hovering a geyser
    if (interaction.hoverCell) {
      const { x, y } = interaction.hoverCell;
      if (x >= 0 && x < map.width && y >= 0 && y < map.height && getTerrain(map, x, y) === "GEYSER") {
        const geyser = map.geysers.find((g) => g.x === x && g.y === y);
        const linkedRift = geyser ? map.rifts.find((r) => r.id === geyser.linkedRiftId) : undefined;
        if (geyser && linkedRift) {
          const gx = (geyser.x + 0.5) * px;
          const gy = (geyser.y + 0.5) * px;
          const rx = (linkedRift.x + 0.5) * px;
          const ry = (linkedRift.y + 0.5) * px;
          const pulse = 0.65 + 0.35 * Math.sin(timeSec * 6.0);
          ctx.save();
          ctx.strokeStyle = `rgba(255, 180, 67, ${pulse})`;
          ctx.lineWidth = 2.5;
          ctx.setLineDash([8, 6]);
          ctx.lineDashOffset = -timeSec * 36;
          ctx.beginPath();
          ctx.moveTo(gx, gy);
          ctx.lineTo(rx, ry);
          ctx.stroke();
          ctx.setLineDash([]);

          const mx = (gx + rx) / 2;
          const my = (gy + ry) / 2;
          const warnLabel = `WAKES ${linkedRift.name.toUpperCase()} EARLY`;
          ctx.font = "800 10px Inter, system-ui, sans-serif";
          const tw = ctx.measureText(warnLabel).width;
          const bw = tw + 14;
          const bh = 20;
          ctx.fillStyle = "rgba(26, 14, 8, 0.92)";
          ctx.strokeStyle = "#ffb443";
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.roundRect(mx - bw / 2, my - bh / 2, bw, bh, 999);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = "#ffd166";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(warnLabel, mx, my);
          ctx.restore();
        }
      }
    }

    if (interaction.selectedBuildId && interaction.hoverCell) {
      const def = defs.get(interaction.selectedBuildId);
      if (!def) return;
      const { x, y } = interaction.hoverCell;
      const power = engine.getPowerTelemetry();
      const terrain = getTerrain(map, x, y);
      const occupied = snap.structures.some((s) => s.cellX === x && s.cellY === y);
      const valid =
        x >= 0 && x < map.width && y >= 0 && y < map.height &&
        canStructureSitOnTerrain(def, terrain) &&
        !occupied &&
        power.poweredCells[y]?.[x] === true &&
        snap.credits >= def.cost;

      const cx = (x + 0.5) * px;
      const cy = (y + 0.5) * px;
      const r = (def.powerRadius ?? def.range ?? 0) * px;
      if (r > 0) {
        ctx.fillStyle = valid ? "rgba(60, 229, 155, 0.1)" : "rgba(255, 86, 102, 0.1)";
        ctx.strokeStyle = valid ? "rgba(60, 229, 155, 0.7)" : "rgba(255, 86, 102, 0.7)";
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

  private drawWeatherOverlay(
    ctx: CanvasRenderingContext2D,
    cssW: number,
    cssH: number,
    biome: string,
    snap: Readonly<SimSnapshot>,
    timeSec: number
  ): void {
    this.ensureWeatherMotes(biome);
    const storm = biome === "cryo_moon" && snap.blizzardActive;

    ctx.save();
    for (const m of this.weatherMotes) {
      const sx = m.x * cssW;
      const sy = m.y * cssH;
      if (biome === "cryo_moon") {
        if (storm) {
          ctx.strokeStyle = `rgba(215, 242, 255, ${Math.min(0.82, m.alpha * 1.15)})`;
          ctx.lineWidth = Math.max(1.2, m.size * 0.65);
          ctx.beginPath();
          ctx.moveTo(sx, sy);
          ctx.lineTo(sx - 20, sy + 9);
          ctx.stroke();
        } else {
          ctx.fillStyle = `rgba(220, 244, 255, ${m.alpha * 0.65})`;
          ctx.beginPath();
          ctx.arc(sx, sy, m.size, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (biome === "spore_abyss") {
        const pulse = 0.55 + 0.45 * Math.sin(timeSec * 2.5 + m.phase);
        const col = m.hue === "a" ? `rgba(94, 245, 232, ${m.alpha * pulse})` : `rgba(197, 140, 255, ${m.alpha * pulse})`;
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.arc(sx, sy, m.size, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillStyle = `rgba(235, 172, 118, ${m.alpha * 0.34})`;
        ctx.beginPath();
        ctx.arc(sx, sy, m.size * 0.85, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Icy blue frost vignette during Cryo-Moon blizzard
    if (storm) {
      const vig = ctx.createRadialGradient(
        cssW * 0.5,
        cssH * 0.5,
        Math.min(cssW, cssH) * 0.32,
        cssW * 0.5,
        cssH * 0.5,
        Math.max(cssW, cssH) * 0.68
      );
      vig.addColorStop(0, "rgba(120, 200, 255, 0)");
      vig.addColorStop(1, "rgba(110, 195, 255, 0.28)");
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, cssW, cssH);
    }

    // Pulsing cyan screen-edge shimmer while Core Overdrive is active
    if (snap.overdriveActiveTicks > 0) {
      const p = 0.24 + 0.14 * Math.sin(timeSec * 8.5);
      ctx.strokeStyle = `rgba(56, 224, 255, ${p})`;
      ctx.lineWidth = 8;
      ctx.strokeRect(4, 4, cssW - 8, cssH - 8);
    }
    ctx.restore();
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
