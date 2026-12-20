# Course 7: Field Learnings & Triage-to-Artifact Queue

<!-- Policy: Do NOT let uncurated agent self-memory accumulate indefinitely. Keep this file under 85 lines.
Every symptom logged in the Inbox below must graduate during review into:
  (A) A regression test in tests/ (Harness Gap),
  (B) A validator/packer/SW check in scripts/qa_* (Pipeline Gap), or
  (C) A one-line prohibition in AGENTS.md (Hard Constraint),
and then be DELETED from the Inbox. -->

## 1. Verified Production Rules (Distilled Field Wisdom)
- **Sacred RNG Isolation:** Never let particles, scorches, shake, or SFX touch gameplay `simRng`; isolate `fxRng` so `1x` vs `3x` speed and seeded replays stay bit-identical.
- **Stale Live Atlas Desync:** Never deploy updated sprite sheets without per-atlas SHA-256 `?v=<hash>` URLs in `game_manifest.json` (`cache: "no-cache"`) and an automated `sw.js` <-> client `CACHE_NAME` equality check (`qa_sw_sync`).
- **Geometry Before AI Art:** Never prompt sprite/map image generators without a programmatic pixel-locked guide; prototype 1 turret + 1 closed terrain basin first, crop FG rims pixel-exact from the master image (0 px halo, -54% VRAM), and revert broken multi-frame animations early rather than patching bad frames.
- **Visual vs. Sim Hit Timing:** Resolve combat hits deterministically inside `sim.step()` (with `triggerPerp < hitPerp` on fixed-aim beams/railguns so shots never whiff) and let `client/` extrapolate visuals independently of 60 Hz / 120 Hz display refresh rates.
- **Lazy VRAM Discipline:** Decode only core + T1 atlases at boot; lazy-load T2/T3 and biome WebPs and release evicted biomes with `ImageBitmap.close()`.

## 2. Graduated Bug-Fix Reference (Enforced by Automated Gates)
- **Double Bounty on Simultaneous Kill:** Aggregate staged damage in `world.sync()` and check `prevHp > 0 && nextHp <= 0` once per entity -> enforced by economy-conservation property test.
- **High-Speed Corner Overshoot:** Snap to cell/waypoint center when `stepDist >= distToCenter` and apply remainder along new vector -> enforced by runner movement unit test.
- **Packer Tuple Truncation (Misplaced Rotors/Attachments):** Preserve full 4-tuple `[cx, cy, rx, ry]` coordinates during atlas rescaling -> enforced by `qa_assets`.
- **Playwright Title-Screen Timeout:** Use `waitUntil: "domcontentloaded"` + `window.__TD_DEBUG__.ready === true` instead of `networkidle` (which hangs on `<video preload>`/media) -> enforced in smoke runner.
- **Runaway Healers & Speed Stacks:** Hard-cap enemy repair HP/sec and stacked speed buffs -> enforced by Wave 20-30 headless balance gate.

## 3. Active Symptom Inbox (Max 5 Entries — Graduate & Delete Weekly)
<!-- Agent: Append newly discovered failure signatures here ONLY until automated in tests/ or scripts/qa_*. -->

```markdown
### [YYYY-MM-DD] <Short Symptom Title>
- **Signature:** <Exact failing metric, live cache mismatch, console error, or UX defect>
- **Root Cause:** <Verified cause>
- **Graduation Target:** [ ] Add test in `tests/` | [ ] Add check in `scripts/qa_*` | [ ] Promote prohibition to `AGENTS.md`
```
