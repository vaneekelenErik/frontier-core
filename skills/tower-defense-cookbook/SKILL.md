---
name: tower-defense-cookbook
description: End-to-end cookbook for designing, architecting, balancing, testing, packaging, and launching distinctive Tower Defense games across Web/PWA, Native Mobile (iOS/Android), and Desktop (Steam/macOS/Windows/Linux). Use when scoping a TD concept and target platform, designing maps/towers/waves/economy math, building a decoupled headless simulation core, implementing mouse or mobile-touch UX and 2D sprite/PWA pipelines, running automated bot balance and simulator QA, or preparing final store monetization.
license: MIT
compatibility: Cross-platform (Vanilla ESM or TypeScript/Phaser/LittleJS + Capacitor/Tauri, Godot 4.7 GDScript, Flutter/Flame Dart, Bevy Rust). Compatible with Claude Code, Cursor, Codex, Gemini CLI, Copilot.
allowed-tools: Read Edit Write Grep Glob Bash
metadata:
  version: "2.2.0"
  architecture: progressive-one-level-v2.2
---

# Tower Defense Cookbook (v2.2 — Multi-Platform & Production-Hardened)

A great Tower Defense game is a readable, deterministic **experience engine** where map geometry, distinct tower roles, and wave choreography force meaningful spatial and economic decisions on every wave.

## Progressive-Disclosure Discipline (Strict)
- **One-level routing:** Do NOT preload all files in `references/`. Read **only** the single reference file assigned to your active Course below.
- **Triage check:** Before debugging or writing code, scan `references/07-triage-and-field-learnings.md` (under 85 lines) for verified production traps.
- **Monetization last:** Never introduce shops, ad SDKs, currencies, or IAP logic during Courses 0-5. Build and verify a complete, fun, zero-spend game first; load Course 6 only when preparing final store or portal release.
- **Gates over hope:** Treat every exit gate below as an executed CLI check, never a mental estimate.

## 8-Course Workflow & Routing Table

| Course | Objective | Load Only This Reference | Exit Gate (Must Pass Before Next Course) |
| --- | --- | --- | --- |
| **Course 0: Platform & Stack** | Confirm target platforms (Web/PWA, iOS/Android, Desktop/Steam) & lock stack | `references/00-platform-and-stack-matrix.md` | Target stack, save backend, & QA harness recorded in `DESIGN_BRIEF.md` |
| **Course 1: World & Hook** | Subgenre, world metaphor, 1-2 signature twists ("Tall Thin Spike"), scope cut | `references/01-world-and-distinctiveness.md` | `DESIGN_BRIEF.md` passes Role-Overlap & 95% Core Subtractive checks |
| **Course 2: Rules, Maps & Math** | Winding/gate maps, 4+1 tower matrix, flat/hyperbolic armor & 8-12% wave curves | `references/02-rules-math-and-maps.md` | Initial `data/content.json` passes economy-vs-EHP closure formula |
| **Course 3: Headless Core** | Pure deterministic `sim/`, `simRng` vs `fxRng`, validator, BFS guard, Run/Meta saves | `references/03-headless-core-and-schema.md` | `validate:data`, `1x` vs `3x` replay hashes, & property fuzz tests pass |
| **Course 4: Bot Balance Pass** | Headless CLI bots run 100s of matches to verify difficulty & kill single-tower spam | `references/05-automated-qa-bots-and-mobile-mcp.md` | Random bot <85% win; smart bot >=50% win; single-tower spam <75% win |
| **Course 5: Client, UX & Art** | Thin renderer, zero-scroll UX, safe areas, 2D sprite/VRAM/PWA sync, packaging | `references/04-clients-touch-ux-and-packaging.md` | 60 FPS build + SW/asset gates + UI check (Playwright CLI or Maestro/`mobile-mcp`) |
| **Course 6: Monetization & Ship** | **Final pre-ship stage only:** wire platform-matched ads/IAP/premium & store checks | `references/06-monetization-and-store-launch.md` | Zero-spend bot gates still pass; `MonetizationAdapter` & store compliance verified |
| **Course 7: Triage & Graduation** | Convert session bugs into locked tests/linters/prohibitions and prune inbox | `references/07-triage-and-field-learnings.md` | New regressions locked in `tests/` or `validator`; symptom inbox pruned |

## Execution Rules for Token & Build Efficiency
1. **5-Line Plan First:** State target files, invariant impacted, and exact CLI verification command before editing. Keep diffs <200 lines.
2. **Prototype One, Revert Fast:** When introducing a new visual rig, biome basin, or tower mechanic, ship and verify **one** complete vertical instance before batch-scaling. If an experimental animation or refactor breaks alignment, revert immediately rather than patching bad frames in place.
3. **Tune Data, Not Code:** For balance, pacing, or new enemy/tower variants, edit `data/content.json` and run Course 4 headless sweeps.
4. **Baseline Skill Evals (Regression Sanity Suite):**
   - *Eval 1 (Maze Exploit Guard):* Attempt `PLACE_TOWER` sealing the last open tile between spawn and goal -> must emit `COMMAND_REJECTED("BLOCKS_PATH")` with unchanged gold and bit-identical path state.
   - *Eval 2 (Determinism & Speed Parity):* Run 3,600 ticks under `1x` single-step and `3x` multi-substep speed (with heavy `fxRng` particle activity) -> `stateHash()` must match bit-for-bit and survive `RunSave` serialize/deserialize.
   - *Eval 3 (Cache & Asset Integrity):* On Web/PWA targets, every atlas loads with `?v=<sha256>`, `game_manifest.json` fetches `no-cache`, and `sw.js` `CACHE_NAME` matches client UI constants.
   - *Eval 4 (Mobile Safe-Area & Persistence):* On iOS/Android targets, HUD controls clear `safe-area-inset-*` margins and `MetaSave` persists independently of `RunSave`.
