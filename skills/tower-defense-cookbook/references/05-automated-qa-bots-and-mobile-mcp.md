# Course 4 & 5 QA: Locked Invariants, Bot Balance, Asset/SW Gates & UI MCP

Because strategy bugs and stale-cache mismatches rarely throw local console crashes, run these automated gates in CI on every push and PR.

## 1. Locked Headless Simulation Gates (`tests/locked/`)
1. **Determinism, Save Round-Trip & `1x` vs `3x` Speed Parity (`replay-hashes.test`):**
   - Run 3,600 ticks twice with identical `(seed, contentHash, commandLog)` -> assert `hashA === hashB === GOLDEN_HASH`.
   - Run the exact same match under `1x` single-step and `3x` multi-substep batching while firing heavy cosmetic `fxRng` particles -> assert bit-identical `stateHash()` (catches any accidental `simRng` touch in VFX/UI).
   - Serialize `RunSave` mid-match, restore into a fresh `SimEngine`, finish, and assert identical final `stateHash()`.
2. **Property-Based Invariant Fuzzing (`invariants.prop.test` via `fast-check` / `proptest`):**
   - Run 200+ randomized command sequences across random seeds and verify after every tick:
     - `gold >= 0`, `lives >= 0`, and zero `NaN` / `Infinity` values across all positions, timers, and HP.
     - Exact gold conservation: `startingGold + bounties + stipends === gold + spent - refunds`.
     - Zero accepted placements violate BFS spawn-to-goal or live-enemy-to-goal reachability.
     - Fixed-aim weapons satisfy `triggerPerpWidth < hitPerpWidth` (0-whiff invariant) and enemy healers never exceed capped HP/sec.
3. **Headless Bot Balance Suite (`balance-gates.test`):**
   - Run 3 fast CLI bots against `sim.advance()` (100s of matches in seconds, including Marathon/condition variants):
     - `RandomValidBot`: random affordable towers on legal pads/cells.
     - `ChokepointSynergyBot`: prioritizes high-coverage bend tiles + pairs Control/Recon with Splash + Anti-Air/Heavy.
     - `SingleTowerSpamBot(towerId)`: one sweep per tower building *only* that tower.
   - **Hard Pass Criteria:**
     - `RandomValidBot` win rate `< 85%` (not trivial).
     - `ChokepointSynergyBot` win rate `>= 50%` at zero meta-perks (fair and solvable).
     - Every `SingleTowerSpamBot` win rate `< 75%` on non-tutorial maps (no single tower invalidates the roster).
   - Output per-wave summary table: `Wave | Win% | AvgLeaks | AvgGoldFloat | DominantTower%`.

## 2. Asset Packer, Map Geometry & PWA Sync Gates (`scripts/qa_*`)
- **`qa_assets` (Packer & Manifest Integrity):**
  - Verify every `atlas_hashes` SHA-256 entry in `game_manifest.json` matches the actual packed `.webp`/`.png` bytes on disk.
  - Assert coordinate-scaling helpers preserve full tuple arity (e.g., 4-element attachment/rotor tuples `[cx, cy, rx, ry]` are never truncated to 2-tuples `[x, y]`).
  - Explicitly whitelist dynamically streamed terrain/basin/manifest directories in any orphan-asset pruner.
- **`qa_sw_sync` (Service Worker Integrity — Web/PWA):**
  - Assert `CACHE_NAME` in `sw.js` equals the client UI version constant.
  - Assert every `.js` module under `game/` or `src/` and every precached icon/manifest file exists on disk and is present in `CORE_SHELL_URLS`.
- **`qa_validate_maps` (Topology & Basin Bounds):**
  - Verify every map's spawns, goals, fixed pads, and Blast Gate reroute branches lie within playable bounds and maintain valid paths.

## 3. Automated Client Verification by Target Platform

### Built-In URL Debug Harnesses (Implement Early!)
Support deterministic query flags in dev/test builds so automated agents jump straight to target states in `< 1 second`:
- `?test=1` -> Test Lab mode (`99,999` starting gold, instant wave/enemy spawn helpers).
- `?unlock=all` -> Unlocks all sectors, towers, tiers, and doctrines for visual/inspector regression checks.
- `?tutorial=1` -> Forces fresh JIT tutorial replay regardless of saved local state.

### Web & PWA Targets -> **Playwright CLI**
- Expose `window.__TD_DEBUG__ = { ready: true, tick, stateHash, gold, lives, wave, outcome, towerCount, enemyCount }`.
- **Anti-Hang Media Rule:** NEVER use `waitUntil: "networkidle"` when pages contain `<video preload>` or streaming audio (causes indefinite CI hangs). Always navigate with `waitUntil: "domcontentloaded"` and await `window.__TD_DEBUG__?.ready === true`.
- Capture automated smoke screenshots across desktop (`1280x720`), tablet landscape/portrait (`1024x768`, `820x1180`), and phone landscape (`844x390`), asserting zero console/page errors and verifying win/loss modal rendering.

### Native iOS Simulator & Android Emulator -> **Maestro MCP** or **`mobile-mcp`**
- Run declarative `.maestro/` YAML flows via **Maestro MCP** or **`mobile-mcp`** (`@mobilenext/mobile-mcp`) to verify cold boot, safe-area HUD clearance (zero Dynamic Island / gesture-bar overlap), touch deploy -> 2-tap upgrade -> wave start, and background/resume `RunSave` survival.

### Godot 4.7 Native Targets -> **`godot-project-lint` + Headless CLI**
- Run `godot_lint.py` (`godot-project-lint`) to catch Godot 3 syntax hallucinations and case-sensitive `res://` path mismatches in seconds, followed by `godot --headless --path . -s res://tests/run_tests.gd`.

## 4. Anti-Reward-Hacking CI Guardrails
- Fail CI if `git diff origin/main...HEAD` modifies `tests/locked/**` or `data/content.schema.json` without explicit human sign-off.
- Fail CI if total test count drops or `.skip` / `.only` markers appear.
