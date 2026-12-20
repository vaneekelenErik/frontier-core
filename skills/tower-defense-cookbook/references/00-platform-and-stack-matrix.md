# Course 0: Target Platform Intake & Stack Selection Matrix

Before scaffolding files, confirm where the user wants to play and ship the game. Because `sim/` and `data/content.json` remain engine-agnostic, core design and math rules stay identical—only the language of `sim/`, the thin `client/` adapter, storage backend, and UI automation harness change.

## 1. Ask These 3 Questions If Unspecified
1. **Primary shipping targets:** Browser / Web Portals / Offline PWA, Mobile App Stores (iOS / Android), Desktop (Steam / macOS / Windows / Linux), or Multi-Platform?
2. **Primary input mode:** Desktop mouse/keyboard first, Mobile/Tablet touch first, or Dual responsive?
3. **Session & progression structure:** Pure arcade single-run (5-10 min) or Multi-map campaign with persistent meta-progression (star upgrades / doctrines / daily ops)?
*(Note: Do NOT design monetization or shops now—simply record target platforms so `RunSave` and `MetaSave` stay cleanly decoupled for Course 6 at the very end.)*

## 2. Recommended Production Stack Matrix

| Shipping Goal | Recommended Stack | Language of `sim/` | Packaging & Persistence | Automated UI & Build QA |
| --- | --- | --- | --- | --- |
| **Web First + Mobile & Steam Expansion (Default)** | **Phaser 3/4** or **LittleJS** + Vite + **Miniplex** (or `bitECS` for >2k units) | TypeScript | Web/PWA: Vite + `sw.js`. Mobile: **Capacitor 8.6+** (`@capacitor/preferences` or `capacitor-sqlite`). Desktop/Steam: **Tauri v2** | **Playwright CLI** (`window.__TD_DEBUG__.ready`) + **Maestro MCP** / **`mobile-mcp`** on simulators |
| **Zero-Build Pure Web / Offline PWA (Fastest Iteration)** | **Vanilla ES Modules** (no bundler) + HTML5 Canvas + WebAudio + `sw.js` | JavaScript (ESM with JSDoc types) | Static deploy (Vercel/Cloudflare/Portals); local storage + checksummed save codes + optional Postgres cloud merge | `qa_sw_sync` + `qa_assets` + headless Node sim/balance gates + **Playwright CLI** smoke suite |
| **Compiled Native Indie 2D/3D (Mobile + Desktop + Web)** | **Godot 4.7.1+** (modeled on `godot-tower-defense-core-lite`) or **Summer Engine** | Typed GDScript | Native `.apk`/`.aab` (Android), `.xcodeproj` (iOS), Win/Mac/Linux binaries; `user://` atomic JSON saves | `godot --headless` CLI tests + `godot-project-lint` + `godot-mcp-runtime` / `mobile-mcp` |
| **Mobile-First App + Rich Meta-UI + 2D Gameplay** | **Flutter + Flame Engine** | Dart | Native iOS/Android/Desktop compilation via Flutter SDK; `shared_preferences` or `drift`/`sqflite` | `flutter test` headless `sim/` suite + **Maestro MCP** / **`mobile-mcp`** |
| **Massive PC/Steam Swarm Mazing (>5,000 units)** | **Bevy 0.20** + `bevy_flowfield_tiles_plugin` | Rust | Native Cargo binaries + Steamworks; deterministic local save files (`serde`) | `cargo nextest` with `MinimalPlugins` + `bevy_brp_mcp` |

## 3. Emerging Agent-First Watchlist (Experimental — Evaluate With Caution)
- **Talos Engine (`talosengine.ai`, Rust core + TypeScript scripting):** Agent-first 3D engine featuring bit-deterministic state fingerprinting across Windows/Linux, parallel CPU-rendered headless agent swarms, built-in MCP + Argus state inspector, and low-cost rollback multiplayer.
  - *When to consider:* Experimental 3D Windows/Linux desktop prototypes driven by parallel coding agents.
  - *Why NOT default yet:* Proprietary early-access beta (`v0.8.0`); Windows-only editor; no macOS, iOS, or Android exports yet; WebGPU web export still in preview. Writing your TD `sim/` in pure TypeScript today preserves a direct migration path later if Talos matures.
- **ThreeDog.js (MIT, Three.js agentic wrapper):** Open-source 3D web wrapper with CLI + MCP inspection and modular subsystems (pathfinding, weather, saves). Early-stage; suitable for 3D browser prototypes.

## 4. Platform-Specific Setup Traps (Check Before Scaffolding)
- **Zero-Build ESM Discipline:** Skipping a bundler keeps iteration instantaneous, but requires keeping `main.js` thin, isolating UI modules under `ui/*`, hashing sprite atlases (`?v=<sha256>`), and enforcing a CI check (`qa_sw_sync`) that verifies every `.js` module is listed in `sw.js` `CORE_SHELL_URLS`.
- **Capacitor + Tauri Split:** When wrapping a web TD for both mobile and desktop, use **Capacitor 8.6+** for iOS/Android and **Tauri v2** for desktop (3-5 MB binary, ~80% lower RAM than Electron).
- **Apple & Google Build Hosts:** Signing iOS builds requires **macOS + Xcode + Apple Developer Program** ($99/yr) or macOS CI runners. Android requires Android SDK/Studio ($25 one-time Play Console fee to publish; free debug APK sideloading).
- **Godot 4.7 Specifics:**
  - Android Gradle builds strictly require **OpenJDK 17** (JDK 21 frequently breaks Gradle) and *Install Android Build Template* for `.aab` bundles.
  - Use **Godot 4.7.1+** for Android Mobile renderer exports (fixes a 4.7.0 transform stutter).
  - Web exports on Godot 4.3+ require `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` headers when `SharedArrayBuffer` threading is enabled.
- **Flutter + Flame Specifics:** Components added inside Flame `onLoad()` ignore Flutter Hot Reload; always trigger **Hot Restart** after component-tree edits.
