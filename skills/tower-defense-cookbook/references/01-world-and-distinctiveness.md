# Course 1: World, Fantasy, and Distinctiveness (Anti-Homogenization)

Coding agents left to default priors produce generic medieval archer/cannon/ice clones or bloated feature checklists. Use structural design constraints—never cliched templates—to define a sharp, memorable game before writing code.

## 1. Lock One Subgenre
Subgenre governs pathfinding, input density, and session pacing. Pick ONE:
- **Classic Fixed-Lane TD:** Handcrafted polyline roads, U-turn chokepoints, fixed build pads or grid cells, wave-counter puzzles. Highest level-design control; cleanest mobile, tablet, and web UX.
- **Tactical Lane-Switch TD ("Blast Gate" Hybrid):** Fixed handcrafted lanes enhanced with player-operated switches/bulkheads that dynamically divert enemies mid-wave across asymmetric branches. Delivers routing strategy with zero wall-off exploit risk.
- **Open-Grid Mazing TD:** Towers act as walls reshaping enemy routes. Requires reverse-Dijkstra/BFS flow fields + mandatory BFS anti-blocking validation.
- **Active Day-Night / Commander TD:** Short build phase -> intense active defense with directional towers, rally patrol zones, or cooldown commander powers.
- **Roguelite / Draft TD:** Random tower/perk drafts between waves; high replayability on compact maps.

## 2. World-as-Rules Metaphor Test
Invent a setting where **visual silhouettes teach mechanics without tutorial walls**:
- Pass condition: A player seeing an enemy, map hazard, or turret tier for the first time can infer its rule from theme physics alone (e.g., *recessed industrial blast basins where cliff bulkheads seal lava/slag branches; stealth cloaks shimmering only inside radar dish sweeps; airborne drones banking out of hangar doors to rearm*).
- Anti-homogenization check: Reject default "green grass + brown dirt + generic goblin" unless paired with an unmistakable mechanical twist. Model visual upgrades directly on the turret silhouette rather than slapping tiny rank badges onto identical sprites.

## 3. Engineer a "Tall Thin Spike" (Not a Short Wide Stump)
Never bolt 12 shallow genre features together. Pick **ONE primary systemic twist** (max one secondary) that touches every placement decision:
- **Dynamic Route Control:** Mid-wave Blast Gates with asymmetric branch traits (e.g., armor-corroding slag branch vs. longer safe detour, or thermal auto-vent timers).
- **Spatial Adjacency & Support Links:** Deterministic ally links (shield wings, power conduits, spotter XP assists) where positioning determines which combat anchors receive protection or buffs.
- **Board-Mutating Environment / Map Conditions:** Sandstorms requiring air counterplay, destructible obstacles revealing prime pads, or road wear / persistent napalm zones.
- **Elemental / Physical State Reactions:** Explicit two-step combos (*Oil + Ignition = Track Fire*, *EMP Disrupt + High-Caliber Shatter*, *Laser Thermal Ramp + Target-Swap Venting*).
- **Interactive Enemy Ecology:** Repair rigs healing nearby armor (capped!), EW disruptors stunning poorly spaced clusters, stealth units requiring recon dishes.

## 4. Subtractive Scope & Meta-Progression Audit
- **The 95% Core Subtractive Test:** Strip all meta-shops, comic cutscenes, accounts, and unlock trees. Is a single 5-minute greybox map already tense and satisfying? If not, sharpen the Tall Thin Spike before adding progression.
- **Role-Overlap Audit:** Map every proposed tower across `(Cost, Range, Target Domain [Air/Ground/Both], Aiming Mode, Counter Trait)`. Merge or cut any two towers solving the exact same wave problem.
- **Meta-Progression Scope (Armory / Tech Tree):** If building a multi-map campaign, structure perks cleanly (e.g., 3 clear doctrines with a root, an A/B fork, and an exclusive capstone) and keep bonuses tactical (+5-15% or rule modifiers) so every campaign sector remains solvable at zero perks.

## Deliverable: `DESIGN_BRIEF.md` (Max 45 Lines)
1. **Target Platforms, Viewport Targets & Stack** (from Course 0)
2. **Theme, Visual Perspective & World Metaphor** (top-down orthogonal vs. isometric 2D)
3. **Subgenre & Modes** (e.g., 10-12 wave Campaign Sectors + optional 30W Marathon / Daily Seeded Op)
4. **The Tall Thin Spike** (exact mechanical rule)
5. **Core Tower Roster & Tier Structure** (e.g., 4-8 towers x T1/T2/T3A/T3B forks, explicit air/ground locks)
6. **Enemy Roster & Counter-Traits** (what lazy defense each archetype punishes)
7. **v1 Non-Goals** (explicitly excluded scope)
