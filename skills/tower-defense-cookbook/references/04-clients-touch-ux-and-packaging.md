# Course 5: Thin Clients, Combat UX, 2D Sprite/VRAM SOP & App Packaging

## 1. Fixed-Step Render & Interpolation Loop
Clamp raw frame delta (`Math.min(rawDt, 0.25) * gameSpeed`), run `sim.step()` up to `MAX_SUBSTEPS` (`8-12`) per animation frame, feed `SimEvent[]` to VFX/WebAudio, and render `lerp(prevSnap, currSnap, accumulator / FIXED_DT)` strictly read-only. Clamp camera zoom (`minZoom` fitted to map bounds) and pan (`basinRect` + 12 px shake margin) across wheel, pinch, drag, glide, and window resize so players never pan into raw void.

## 2. Fast-Strategy Combat UX (Desktop, Tablet & Phone)
- **Zero-Scroll Tower Inspector + `(i)` Deep Flyout:**
  - Keep the primary in-combat tower inspector **zero-scroll**: 5-pip qualitative ratings or compact core stats, **2-tap upgrade (`Tap 1: preview range/stat delta` -> `Tap 2: commit`)**, target priority toggle, and 1-tap Quick-Sell/Purge with viewport/HUD collision nudging.
  - Put deep lore and exact math formulas inside an `(i)` flyout; closing the flyout MUST preserve tower selection.
- **Separate Active Abilities from Build Dock:** Place active commander powers on a side-edge rail (with circular pie-wipe cooldown overlays) so the bottom dock stays dedicated to weapon/tower build cards (`1-8` hotkeys aligned across dock and codex).
- **Dual Mouse & Touch Ergonomics:**
  - Minimum **44-48 px** tap targets; ~8-12 px gesture dead zone so pinch-zoom/pan never misfires a placement.
  - **No Hover Dependency:** Support drag-to-place with an offset range/validity ghost visible clear of the thumb, plus tap-card -> tap-pad deployment.
- **Zero-Nag JIT Onboarding & Wave Telegraphing:**
  - Prefer **Just-in-Time (JIT) contextual callouts** proximity-anchored to the relevant HUD/pad element (clamped inside safe viewport, persisted as `completed | skipped`, replayable via `?tutorial=1`) over static text walls.
  - Show **2-tap Tunnel Wave Markers** (auto-closing after 3 s or outside tap) and **first-encounter Enemy Cards** (cached once seen so they never nag twice).

## 3. Safe Areas, Viewports & App Icons (iOS, Android 16 & PWA)
- **Responsive Targets:** Verify layout at desktop (`1280x720`, `1440x900`), iPad landscape (`1024x768`, `1180x820`) and portrait (`768x1024`, `820x1180`), and phone landscape (`932x430`, `844x390`, `667x375`).
- **Safe-Area Insets:** Set `viewport-fit=cover` and `#app { position: fixed; inset: 0 }`. Respect `env(safe-area-inset-*)` (on iOS standalone PWA/Capacitor enforce `--safe-top >= 42px`, `--safe-bottom >= 14px`; on Android 16 SDK 36+ use Capacitor 8.6.1+ `SystemBars` edge-to-edge; on Godot/Flutter query native safe-area APIs). Ensure HUD popovers are never clipped by parent `overflow: hidden`.
- **iOS Squircle Icon Rule:** Make app/PWA icon artwork **100% full-bleed** and shape or inset any metallic border/rim safely inside Apple's squircle mask so corners never expose dark gaps across `apple-touch-icon` and PWA `any`/`maskable` manifests.

## 4. AI 2D Sprite, Recessed Basin & Lazy VRAM Pipeline
When graduating from geometric greybox to production 2D visuals:
- **2D Sprites Beat 3D for Tactical Readability:** Crisp hand-inked/weathered 2D sprites deliver sharper panel lines, clearer silhouettes, and faster iteration than 3D renders at tactical zoom.
- **Prototype One, Lock Geometry First:** Generate programmatic pixel-locked guide images *before* calling image generation (throttle batch image-gen to `<= 2` concurrent requests). Finish and verify **one** tower and **one** map basin completely before scaling the rest.
- **Sub-Part Split & Alignment Rules:**
  - Never split a sprite sub-part unless it **(a) visibly moves/rotates at 64-96 px** AND **(b) masks cleanly** (turret barrels, radar dishes, sliding hangar doors). Keep vents, bolts, and optics monolithic + code VFX.
  - Seat every turret on one canonical pedestal (`<= 78%` of cell width so neighbors never clip) pivoting on the **true centroid of the bearing ring hole** (not an arbitrary `0.45 * h` ratio).
  - For 16-direction rotations, unify on **9 east angles + mirrored west** and run an alpha-hole cleanup pass on 22.5-degree intermediates.
  - Render stealth shimmers and hangar glows through clipped offscreen masks (`source-in` / `hatch_quad`) so VFX never bleeds onto terrain or obscures enemy silhouettes and HP bars.
- **Closed 360-Degree Terrain Basins & Anti-Sticker Tunnels:**
  - Frame playable grids inside a closed recessed terrain basin (`bg`, `tunnel_back`, `tunnel_front`, `fg`).
  - **Pixel-exact FG rim:** Crop the foreground occlusion rim directly from the master basin render rather than running a separate AI cutout -> `0 px` drift, zero white halos, and ~54% lower VRAM.
  - **Anti-sticker tunnel rule:** Draw spawn tunnel collars without their own surrounding rock mounds so the underlying basin cliff provides seamless rock integration, depth-sorted so enemies emerge from inside the cliff face.
- **Lazy VRAM Streaming (`~80 MB` Steady Budget):**
  - Decode only core UI and Tier-1 tower atlases at boot.
  - Stream the active biome atlas + basin layers on demand and release previous biome bitmaps explicitly via `ImageBitmap.close()`.
  - Lazy-decode Tier-2 and Tier-3 tower upgrade sprites on first need, and cap mobile offscreen terrain cache scale `<= 0.9`.

## 5. Audio, Persistence & PWA Cache-Busting
- **WebAudio Lookahead:** Schedule SFX using `ctx.currentTime` lookahead (unlocked on first user gesture). Keep enemy hit impacts a punchy low thump and give each upgrade tier (T1/T2/T3) a distinct acoustic signature.
- **Native Mobile Persistence & Lifecycle:** On Capacitor iOS/Android, store saves via `@capacitor/preferences` or `capacitor-sqlite` (never unbacked `localStorage`, which iOS `WKWebView` evicts under storage pressure). Auto-pause sim, mute audio loops, and flush `RunSave` on app background events.
- **Stale-Cache Elimination (Web / PWA):**
  - Write per-atlas SHA-256 `atlas_hashes` into `game_manifest.json` during packing.
  - Fetch `game_manifest.json` with `cache: "no-cache"` and request every WebP atlas / audio bank with `?v=<sha256>`.
  - Bump `CACHE_NAME` in `sw.js` AND client UI constants together on every client-visible release; bypass `/api/` and auth gates in `sw.js` and never cache `401` or opaque error responses.
