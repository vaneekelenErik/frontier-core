# DESIGN_BRIEF.md — FRONTIER CORE

*Course 0 (Platform & Stack) & Course 1 (World & Hook) lock.*

## Target Platforms & Stack (Course 0)
- **Target Platforms:** Web/PWA (desktop + mobile browser), Native Mobile (iOS/Android via Capacitor 8.6+), Desktop (Steam via Tauri v2).
- **Track:** Track A — Multi-Platform TypeScript.
- **Simulation Core (`sim/`):** Pure deterministic TypeScript (`FIXED_DT = 1/60`, `lib: ["ES2022"]`, `types: []`, zero DOM/Node/engine imports, seeded `simRng`, FNV-1a `stateHash()`).
- **Data Validation:** JSON Schema Draft 2020-12 (`data/content.schema.json`) validated with `ajv` + `ajv-formats`, plus pure semantic/BFS/closure validator (`sim/validator.ts`).
- **Client (`client/`, Milestone 4):** Vite + Phaser 3 thin 2.5D WebGL/Canvas adapter, ZzFX procedural audio, isolated `fxRng`, `viewport-fit=cover` + CSS `env(safe-area-inset-*)`.
- **QA Harness:** Vitest + `fast-check` (property/determinism/balance gates) + Playwright CLI (`1280x720` desktop and `844x390` mobile landscape).
- **Save Backend:** Offline-first decoupled `RunSave` (active match seed, tick, command log/snapshot) vs `MetaSave` (permanent stars, unlocked perks, codex). Native storage adapter deferred to packaging phase.

## World & Hook (Course 1)
- **Subgenre:** Flat-2.5D Planetary Colony Tower Defense with RTS Power-Grid expansion.
- **Core Fantasy:** *Touchdown. Expand the Power Grid. Fuse the Perimeter.*
- **Signature Twist ("Tall Thin Spike"):**
  1. **RTS Power-Grid Pylon Expansion + Brownout:** Build and operate structures only inside connected `powerRadius` rings; losing a Pylon puts downstream turrets into `powered: false` Brownout (50% armor) rather than instant deletion.
  2. **Sculpted Canyon-Basin Flow-Fields + Seismic Migration Trails:** 32x20 organic basins with fixed outer Xeno Rifts, high-ground Rim Perches, exposed Floor lanes, and dormant sectors linked to Mineral Geysers.
  3. **Zero-Fee Drag-to-Fuse Matrix:** Drag one compatible powered structure onto another to merge them into a Tier-2 evolution (`1.20x–1.30x` DPS/credit efficiency + qualitative hybrid trait), trading multi-flank coverage for concentrated firepower.

## Role-Overlap Check (5 Base T1 + Extractor + 7 T2 Evolutions)
| Structure | Domain | Core Job | Explicit Weakness |
| --- | --- | --- | --- |
| Relay Pylon | Power | Projects 4.5-cell Power Ring | 0 DPS; attracts Grid-Leapers |
| Pulse Turret | Ground + Air | Rapid kinetic swarm defense | Plinks for 1 dmg vs high Flat Armor |
| Seismic Mortar | Ground | Long-range splash & armor crack | Slow RoF; misses fast runners; no Air |
| Cryo-Grav Emitter | Ground | 35% slow, pull, stealth reveal | Low solo kill DPS |
| Vanguard Drop-Pod | Ground (Floor) | 3x blocker troopers | Ground-locked unless fused |
| Extractor Rig | Geyser (Floor) | +25c/wave & +1c/3s combat | Attracts raiders; wakes adjacent Rift |

All 7 Tier-2 evolutions occupy distinct tactical niches (`tesla_substation`, `vulcan_shredder`, `tectonic_howitzer`, `prism_rail_spire`, `flak_salvo_battery`, `goliath_siege_mech`, `aegis_shield_bunker`) with zero duplicate roles.

## 95% Core Subtractive Scope Cut (Vertical Slice First)
- **In Scope (Milestones 1–5):** Sector I (*Rust-Basalt Badlands*) — 1 sculpted 32x20 basin, 5 T1 + Extractor, 7 T2 fusions, 6 enemy archetypes, 6 Drop-Pod tech perks (drafted at W3/W6/W9), 12 choreographed waves.
- **Deferred (Post-Vertical Slice):** Sector II (*Shattered Cryo-Moon*), Sector III (*Spore-Crater Abyss*), Tier-3 Mythic Apex fusions, Capacitor/Tauri native builds, and monetization (Course 6).
