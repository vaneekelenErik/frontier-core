# PRD & Developer Handoff Brief — **FRONTIER CORE** *(Working Title)*
### *Touchdown. Expand the Power Grid. Fuse the Perimeter.*

> **Document Purpose:** End-to-end Product Requirements Document (PRD), Gameplay Architecture, Asset Pipeline (Code + Nano Banana 3), and Copy-Paste Engineering Prompt.  
> **Target Platforms:** Web Browser + Mobile (iOS/Android via Capacitor 8.6+) + Desktop (Steam via Tauri v2).  
> **Core Engineering Pattern:** Engine-agnostic deterministic TypeScript simulation (`sim/`) + single validated JSON content pack (`data/content.json`) + thin 2.5D WebGL/Canvas client (`client/`).

---

## 1. Solving the "Open-Map Randomness" Trap (Core Level-Design Architecture)

Open 360° survival games fail when enemies trickle in from random screen edges across a flat parking lot—destroying chokepoints, U-turn coverage, and strategic readability. **Frontier Core** keeps the spacious planetary-colonization fantasy while preserving 100% of classic Tower Defense spatial strategy through **four structural rules**:

1. **Sculpted Canyon-Basin Topology (Organic Corridors, Zero Painted Sidewalks):**
   * Maps are spacious planetary basins (32 × 20 logical grid cells, pan/zoomable) carved by impassable **Basalt Mesas, Chasms, and Craters** into **4–6 natural Canyon Approaches** leading toward your central **Colony Drop-Core**.
   * Canyon bends create natural S-curves and narrow rock mouths (3–4 cells wide) where a single tower's range covers multiple approach segments—giving classic TD time-on-target multipliers without artificial medieval roads.
2. **Fixed Hive Rifts + Visible "Seismic Migration Trails" (Zero Random Spawns):**
   * Enemies **never** spawn from arbitrary off-screen coordinates. Every map places **4–6 visible Xeno Rifts** at outer canyon heads.
   * During the build phase, active Rifts pulse on radar and render a crisp, animated **Seismic Dust / Pheromone Trail** along the ground (computed directly from the deterministic Dijkstra flow-field) showing the *exact* trajectory and wave composition before the wave begins.
3. **Two-Tier Spatial Hierarchy (High-Ground Ridges vs. Canyon Floor):**
   * **Canyon Rim Perches (Safe High Ground):** Indestructible rock ledges flanking the canyon passes. Ranged turrets placed here cannot be chewed on by ground melee swarms, encouraging players to push their Power Grid outward to claim prime canyon overlooks.
   * **Canyon Floor (Exposed Infrastructure & Squads):** Open ground where players place **Relay Pylons**, **Mineral Harvesters**, **Trooper/Mech Drop-Pods**, and **Heavy Barricade Bunkers**. Floor structures physically narrow wide valleys into tight killboxes (governed by a mandatory **BFS Anti-Wall-Off Check** so at least a 1-cell live path always remains open).
4. **Player-Driven Sector Awakening (Controlled Variety & Greed vs. Safety):**
   * **Waves 1–2:** Only **1 Rift Sector** is active so onboarding is calm and focused.
   * **Expansion Tension:** Rich **Mineral Geysers** and **Ancient Tech Pods** sit out in dormant sectors. Extending Relay Pylons to drill a Geyser doubles your economy, **but seismic drilling visibly wakes the adjacent Dormant Rift 1–2 waves early**—turning map variety into a deliberate risk/reward player choice rather than unfair RNG.

---

## 2. Core Gameplay Loop & Signature Mechanics ("Tall Thin Spike")

### The 30-Second Match Loop
1. **Read the Radar:** Inspect the telegraphed **Seismic Migration Trails** and enemy trait icons (`Swarm`, `Armored`, `Burrower/Cloaked`, `Flyer`, `Pylon-Hunter`) for the upcoming wave.
2. **Expand the Grid:** Spend Mineral Credits to drop **Relay Pylons** near the edge of your glowing **Power Radius**, claiming forward canyon rims or rich Mineral Geysers. *(Rule: You can ONLY build or operate towers inside an active Power Ring.)*
3. **Build & Drag-to-Fuse:** Place base defense rigs inside powered territory, or **drag one powered structure onto another** to fuse them into higher-tier or hybrid war-machines.
4. **Hold & React:** Run combat at `1x / 2x / 3x` speed. Rally mobile **Drop-Troopers / Goliath Mechs** across flanks to intercept Pylon-Hunters. If an outer Pylon falls, isolated turrets suffer a **Brownout** (go offline at 50% armor rather than permanently dying) until reconnected!
5. **Adapt Between Waves:** Every 3 waves, draft **1 of 3 Orbital Drop-Tech Perks** to specialize your grid, fusions, or army for that run.

---

## 3. The 4+1 Base Structure Roster & Tactical Fusion Matrix

To avoid "Short Wide Stump" bloat, players build only **5 crisp Tier-1 structures** (`sellRefund = 70%`). Deep variety comes from **Same-Type Tier Upgrades (T1 + T1 -> T2)** and **Cross-Role Hybrid Fusions**:

### Base Tier-1 Structures (Buildable Anywhere Inside Power Grid)

| # | Structure | Base Cost | Placement | Primary Role & Explicit Weakness |
| :-: | :--- | :---: | :--- | :--- |
| **1** | **Relay Pylon** | 40c | Floor / Rim | Projects a **4.5-cell Power Ring** enabling outward construction. *Weakness:* Zero base DPS; primary target for Xeno Raiders (loss causes downstream Brownout). |
| **2** | **Pulse Turret** | 60c | Rim / Floor | Rapid-fire kinetic autocannon (Ground + Air). Shreds light swarms. *Weakness:* Plinks for 1 dmg against high Flat Armor. |
| **3** | **Seismic Mortar** | 85c | Rim / Floor | Long-range high-damage artillery shell (1.5-cell splash) that crushes Flat Armor. *Weakness:* Slow fire rate; misses fast runners; cannot hit Air. |
| **4** | **Cryo-Grav Emitter** | 75c | Rim / Floor | Projects a 35% slow & magnetic clustering field + **reveals burrowed/cloaked Xenos**. *Weakness:* Minimal solo kill DPS. |
| **5** | **Vanguard Drop-Pod** | 70c | Floor Only | Deploys **3x Colony Troopers** onto the canyon floor to physically block swarms and guard exposed Pylons. *Weakness:* Ground-locked unless fused. |

### Tactical Drag-and-Fuse Matrix

| Fusion Recipe (Drag A -> B) | Resulting Tier-2 Evolution | Tactical Payoff & Counter Job |
| :--- | :--- | :--- |
| **Relay Pylon + Relay Pylon** | **Tesla Substation** | **7.0-cell mega-radius**, 2.5x HP, shocks enemies entering its ring, and grants **+20% fire rate** to turrets inside its field. |
| **Pulse Turret + Pulse Turret** | **Vulcan Shredder** | Twin rotary barrels with spin-up acceleration; deletes massive late-game swarm waves & flyer flocks. |
| **Seismic Mortar + Seismic Mortar** | **Tectonic Howitzer** | Huge splash crater + **Armor Shatter** (permanently strips -8 Flat Armor per hit). |
| **Pulse Turret + Cryo-Grav** | **Prism Rail-Spire** *(Hybrid)* | High-velocity piercing thermal beam that **hits Air/Ground, ignores 50% Armor, and strips Stealth/Burrow**. |
| **Pulse Turret + Seismic Mortar** | **Flak Salvo Battery** *(Hybrid)* | Fires cluster-rockets that hit **both Ground & Flying swarms** with splash knockback. |
| **Vanguard Pod + Seismic Mortar** | **Goliath Siege-Mech** *(Hybrid)* | Heavy walking mech you can **tap-to-rally across the entire colony** to crush armored brutes & rescue distant Pylons! |
| **Vanguard Pod + Cryo-Grav** | **Aegis Shield-Bunker** *(Hybrid)* | Deploys heavy plasma-shielded Wardens who project a **projectile-blocking dome** over adjacent Pylons/Harvesters. |

### Optional Economy & Tempo Levers
* **Extractor Rig (65c, Built on Map Mineral Geysers):** Generates +25c per wave (and +1c every 3 s during combat), must remain connected to your Power Grid, and attracts **Sapper Swarms** / wakes adjacent dormant Rifts 1–2 waves early.
* **Thumper Overclock:** Trigger an active Rift 8 s early—or pulse a dormant Rift—for **+20% bonus wave credits** and faster Core Overdrive charge.

---

## 4. Enemy Ecology

| Archetype | Speed | Flat Armor | Behavior | Intended Counter |
| :--- | :---: | :---: | :--- | :--- |
| **1. Skitterling** *(Swarm)* | 2.2 | 0 | Spawns in packs of 12–20; overwhelms slow mortars. | Pulse Turrets, Vulcan Shredder, Vanguard choke. |
| **2. Carapace Crusher** *(Armor)* | 0.85 | 12 | High Flat Armor reduces rapid kinetic bullets to 1 dmg. | Seismic Mortar, Tectonic Howitzer, Prism Rail-Spire. |
| **3. Grid-Leaper** *(Pylon Hunter)* | 1.9 | 2 | Prioritizes exposed Relay Pylons & Extractors to cause Brownouts. | Vanguard Troopers, Aegis Bunker, Tesla Substation, Goliath Mech. |
| **4. Sand-Stalker** *(Burrowed/Camo)* | 1.5 | 3 | Untargetable underground until revealed by Cryo-Grav, Prism Rail-Spire, Tesla aura, or melee. | Cryo-Grav Emitter or Prism Rail-Spire. |
| **5. Shrike Manta** *(Flyer)* | 1.7 | 0 | Flies straight over Basalt Mesas toward Colony Core. | Rim Pulse Turrets, Flak Salvo Battery, Prism Rail-Spire. |
| **6. Hive-Matriarch** *(Boss)* | 0.55 | 10 | Emits EMP Roar at 66% & 33% HP flickering T1 Pylons while spawning Skitterlings. | Tesla Substations + Howitzer / Goliath Mech. |

---

## 5. Mathematical Balance & Economy Closure Rules
* **Flat Armor Damage Formula:** `damageDealt = Math.max(1, rawDamage - effectiveArmor)`
* **Baseline Efficiency:** `refDpsPer100Credits = 13.0` (30–40% utility discount for Cryo-Grav / long-range splash).
* **Fusion Efficiency Bonus:** Tier-2 fusions cost `C_A + C_B` (zero merge fee) and deliver `1.20x–1.30x` DPS-per-credit efficiency plus qualitative hybrid traits.
* **Wave HP Scaling:** `hp(w) = Math.round(baseHp * 1.10^(w-1) + 8 * (w - 1))`
* **Solvability Closure Invariant:** `1.15 <= R_w <= 1.35` where `R_w = (G(w) * (refDpsPer100Credits / 100) * meanCanyonExposureSec) / totalWaveEhp(w)`.
