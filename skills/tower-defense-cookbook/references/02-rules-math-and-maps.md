# Course 2: Rules, Map Geometry, Economy & Wave Math

Tower Defense balance is a coupled system of **time-in-range x DPS-per-gold vs. wave Effective HP (EHP)**. Compute these curves explicitly before encoding `data/content.json`.

## 1. Spatial Map Geometry & Interactive Routing
- **Path Sinuosity & Tight Ranges:** Avoid straight corridors and bloated full-map turret ranges. Keep base ranges tight so S-curves, hairpins, and interior islands create 2x-3x time-on-target advantages over lazy edge placements.
- **Chokepoint Scarcity (Fixed Pads or Grid):** Provide 2-4 high-value interior bend positions per map so players face real tension choosing *which* role claims the prime angle (e.g., Splash/EMP control vs. Heavy DPS vs. Recon coverage).
- **Interactive Lane Switches ("Blast Gates"):** When you want dynamic routing without open-grid mazing exploits, add pre-validated orthogonal gate junctions:
  - Toggling a gate diverts enemies **not yet past the junction** onto an alternate pre-validated path mid-wave.
  - Give branches **asymmetric lane traits** (e.g., shorter fast lane with bonus damage vulnerability vs. longer armored lane, or a 2-wave thermal auto-vent cooldown) and render clear visual ribbons + sealed bulkheads on closed branches.
- **Multi-Viewport Safe Framing:** Frame maps inside a bounded arena/basin with top HUD headroom so northern spawn portals never hide beneath top bars across desktop (`1280x720`, `1440x900`), tablet landscape/portrait (`1024x768`, `820x1180`), and phone landscape (`844x390`).

## 2. Differentiated Tower Matrix & Branching Upgrades
Start with 4-5 distinct roles for compact scope (scaling up to 6-8 for full campaigns) with strict domain rules:

| Archetype | Target Domain | Aiming / Mechanic | Core Job | Explicit Counter / Limit |
| --- | --- | --- | --- | --- |
| **Autocannon / Rapid** | Ground + Air | Fast tracking | Early economy anchor; shreds unarmored swarms | Punished hard by high armor |
| **Artillery / Mortar** | **Ground-Only** | Road-tangent predictive lead | Crushes clustered ground waves & heavy armor | Cannot hit air; whiffs ultra-fast solo scouts |
| **Flak / Interceptor** | **Air-Only** (or Drone Bay) | AoE air burst / Patrol rally zone `[T]` | Hard-counters airborne waves & flying bosses | Zero value on ground-only waves |
| **Control / EMP / Napalm** | Ground (+ Air aura) | Slow, stun, track fire, or armor shred | Multiplies neighbor DPS by extending exposure | Low solo kill speed; never self-bursts idle |
| **Precision / Railgun / Laser** | Ground + Air | Fixed-corridor piercing `[T]` or thermal ramp | Deletes bosses, repair rigs, & long straight lines | Requires straight-line alignment; gentle heat vent on target swap |
| **Recon / Support** | Utility / Passive | Stealth reveal + assist XP / constant ally shield links | Unlocks counterplay vs. stealth & EW disruptors | Takes pad space without raw primary DPS |

- **Upgrade Forks (T1 -> T2 -> T3A / T3B):** Give Tier 3 two mutually exclusive specializations (e.g., *T3A single-target skyward heavy mortar* vs. *T3B 3-tube cluster saturation battery*, or *offensive drone swarm* vs. *passive 2-ally Aegis shield wing*). Ensure T2/T3 upgrades yield ~1.10x-1.25x `DPS_per_gold` or qualitative counterplay.
- **Split Sell Refunds:** Grant **100% refund during pre-wave prep** (forgives misclicks completely) and **65%-70% refund mid-wave** (prevents free combat tower-juggling exploits).

## 3. Core Combat, Armor & Economy Math

### Choose Flat vs. Hyperbolic Armor by Run Length
- **Short Arcade Maps (8-12 Waves) -> Flat Armor:**
  `actualDamage = Math.max(1, rawDamage - enemy.armor)`
  Creates sharp, immediate rock-paper-scissors checks between rapid-fire and heavy cannons.
- **Extended Campaigns, 30-Wave Marathons & Endless -> Hyperbolic Armor:**
  `actualDamage = rawDamage * (100 / (100 + enemy.armor))`
  Each point of armor adds exactly `+1%` Effective HP (`EHP = maxHp * (1 + armor / 100)`), scaling smoothly to Wave 30-50+ without sudden 1-damage immunity cliffs.

### Economy Discipline (No Snowball Traps)
- **Decaying Kill Bounty + Flat Wave Stipend:** Combine predictable wave-clear stipends with gently decaying kill bounties in later waves so AoE farming cannot break late-game budgets.
- **No Compound Bank Interest:** Avoid passive end-of-wave percentage interest mechanics—they punish spending on defense and create runaway rich-get-richer snowballs.
- **Support XP Parity:** Grant assist XP/credit to Recon/spotter/slow towers when allies damage revealed or debuffed targets so utility towers level at parity with DPS towers.

### Mandatory Buff, Speed & Healer Caps
- **Speed-Stack Normalization:** Diminish or hard-cap stacked movement-speed multipliers (e.g., fast convoy enemy aura + slick terrain modifier) so runners never exceed physics/lead-aiming limits.
- **Enemy Healer (`Repair Rig`) Cap:** Hard-cap per-second HP restoration and prevent healers from uncapped self-stacking so dual-healer waves never produce infinite stalemates.

### Wave Scaling Curve (The 8-12% Rule)
- Scale enemy HP exponentially per wave `w` within **1.08x to 1.12x** (e.g., `1.10-1.11` holds cleanly through Waves 20-30; values like `1.16` hit exponential walls):
  `waveHp(w) = Math.round(baseHp * Math.pow(1.11, w - 1) + linearFloor * (w - 1))`
- **Solvability Closure Check:** Verify cumulative gold `G(w) = startingGold + sum(bounties[1..w-1]) + sum(stipends[1..w-1])` satisfies:
  `1.15 <= (G(w) * refDpsPerGold * avgPathExposureSec) / totalWaveEhp(w) <= 1.35`

## 4. Wave Choreography Arc
- **W1-W2:** Forgiving onboarding infantry/rovers; teaches pad placement and lane sightlines.
- **W3:** Fast swarm check (punishes greedy slow-artillery-only starts).
- **W4:** Armored vanguard check (forces heavy damage, laser thermal ramp, or armor shred).
- **W5:** First Elite / Mini-Boss + wave stipend breather.
- **W6-W7:** Trait pivot—Airborne squadrons, Stealth cloaked units, or EW Disruptors (**always preview new enemy traits via Tunnel Wave Markers / first-encounter Enemy Cards before spawn**).
- **W8-W9:** Combined-arms puzzle (Repair Rigs escorting heavy armor + fast flankers testing target priority & manual Focus Fire `[F]`).
- **W10+ (or W20 / W30 Finale):** Multi-ability Boss climax testing active commander cooldowns and Blast Gate routing.
