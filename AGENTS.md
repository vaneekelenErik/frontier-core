# AGENTS.md
<!-- Token budget: Keep under 50 lines. Put prohibitions here; route specs to skills/tower-defense-cookbook/SKILL.md. -->

## Architecture Boundaries
- `sim/`: Pure deterministic TD simulation core (`FIXED_DT = 1/60`). Zero engine, DOM, Canvas, audio, Node, or OS imports.
- `data/content.json`: Single source of truth for constants, structures, fusion recipes, enemies, tech perks, maps, and waves, validated against `data/content.schema.json`.
- `client/`: Thin WebGL/Canvas platform adapter (Web/PWA, Capacitor 8.6+ iOS/Android, Tauri v2 Desktop/Steam).
- `tests/locked/`: Human-owned determinism, property, and balance gates. `tests/proposed/`: Agent-authored tests.

## Hard Prohibitions
1. **Never import rendering, audio, DOM, Canvas, Node, or engine APIs into `sim/`.** Communicate strictly via `enqueue(Command)`, `step(): SimEvent[]`, and read-only `snapshot()`.
2. **Never mutate simulation state directly from UI, touch, mouse, or tests.** Enqueue timestamped `Command` objects (`PLACE_STRUCTURE`, `FUSE_STRUCTURES`, `RALLY_UNIT`, `SELL_STRUCTURE`, `SET_PRIORITY`, `TRIGGER_RIFT_EARLY`, `PICK_TECH_PERK`, `START_WAVE`).
3. **Never use non-deterministic APIs in `sim/`.** Do not call `Math.random()`, `Date.now()`, variable frame `dt`, or unordered hash-map iteration. Use world-owned seeded `simRng`, `FIXED_DT = 1/60`, and ascending numeric entity IDs.
4. **Never touch gameplay `simRng` from cosmetic VFX, particles, camera shake, or audio pitch.** Route all non-gameplay randomness through client-owned `fxRng` so `1x` vs `3x` speed and replays remain bit-identical.
5. **Never add or remove entities mid-iteration in combat loops.** Stage structural mutations and commit them in `world.sync()` at tick end.
6. **Never accept a canyon-floor structure placement without BOTH checks:**
   - (a) Power-Grid connectivity via BFS power-graph traversal (tile lies within `powerRadius` of the Colony Core or an active powered Relay Pylon / Tesla Substation). If a Pylon dies mid-wave, recompute the power graph and set disconnected structures to `powered: false` Brownout state (50% armor) rather than destroying them.
   - (b) BFS flood-fill reachability from the Colony Core ensuring 100% of Rift spawns and live ground enemies retain an open path (`COMMAND_REJECTED("BLOCKS_PATH")` on failure).
7. **Never hardcode structure, fusion, enemy, perk, or wave stats in TypeScript.** Store all stats and `fusions` recipes (`[inputA, inputB] -> resultId`) in `data/content.json`.
8. **Never couple `RunSave` with `MetaSave`.** Keep active match state and permanent progression strictly separated.
9. **Never generate visual polish, shaders, or custom sprites before headless balance gates pass.**
10. **Never edit, delete, `.skip`, `.only`, or weaken assertions inside `tests/locked/` or `data/content.schema.json`.** Halt after 3 failed repair attempts and report `(seed, tick, commandLog, rootCause)`.

## On-Demand Routing
Read `skills/tower-defense-cookbook/SKILL.md` for workflow routing. Load at most ONE `references/*.md` file per active phase.
