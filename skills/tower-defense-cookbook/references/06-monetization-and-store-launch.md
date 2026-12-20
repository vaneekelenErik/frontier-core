# Course 6: Final-Stage Monetization, Store Compliance & Launch Checklist

**Entry Gate:** Do NOT enter this course until Courses 1-5 are complete and the game is genuinely fun, readable, and passes all Course 4 headless bot balance gates with zero paid boosts.

## 1. Two Non-Negotiable Architecture & Design Laws
1. **The Zero-Spend Solvability Law ("CHIMPS Baseline"):** Every campaign map and difficulty mode MUST remain mathematically and practically winnable (`ChokepointSynergyBot >= 50%` win rate) with **zero** rewarded ads, revives, paid heroes, or consumable IAPs. Monetization offers convenience, cosmetics, expansion acts, or a capped second chance on a mistake—never mandatory power walls.
2. **Pure `MonetizationAdapter` Isolation:** Never import ad SDKs, StoreKit, Google Play Billing, Poki/CrazyGames SDKs, or Steamworks into `sim/`. Isolate all store calls in `client/monetization.ts`:
   ```ts
   export interface MonetizationAdapter {
     canOfferRewarded(placement: "WAVE_FAIL_REVIVE" | "DOUBLE_META_REWARD" | "DAILY_BONUS"): boolean;
     showRewarded(placement: string): Promise<{ rewarded: boolean }>; // Auto-pauses sim & mutes audio while open
     purchaseProduct(sku: string): Promise<{ owned: boolean }>;
     hasRemovedAds(): boolean;
   }
   ```
   - Ship a `NoopMonetizationAdapter` for local dev, CI tests, and ad-free PC builds.
   - When a mid-run rewarded assist resolves (`rewarded === true`), enqueue an explicit deterministic `Command` (e.g., `GRANT_REVIVE_LIVES`, capped to **at most 1 per run**) so replays remain deterministic. Post-run rewards (`2x Stars/Credits`) mutate `MetaSave` only.

## 2. Match the Model to the Platform (Never Cross-Contaminate)

| Target Platform | Recommended TD Model | High-Converting, Player-Friendly Hooks | Toxic Anti-Patterns (Strictly Banned) |
| --- | --- | --- | --- |
| **Web Portals** (Poki, CrazyGames, Y8, GamePix) | **Opt-In Rewarded Video** (ad-share) | 1. **Wave-Fail Revive** (+5 lives / emergency stipend once per run)<br>2. **Post-Win 2x Meta Currency** (capped)<br>3. **Cosmetic Turret/Tracer Skins** | Unprompted mid-wave interstitials; uncapped "watch ad for infinite in-match gold" buttons that destroy strategy |
| **Mobile** (iOS App Store & Google Play) | **Hybrid-Casual F2P** *or* **Fair Premium** ($4.99-$6.99 upfront) | *F2P:* Opt-in rewarded ads + **"Remove Ads" IAP** ($2.99-$4.99) + cosmetics / expansion Acts / transparent Battle Pass.<br>*Premium:* Full campaign + major expansion DLCs | **Energy / stamina timers** limiting play sessions; locking core counter-towers behind paywalls; $50+ P2W hero walls |
| **PC / Desktop** (Steam, Epic Games Store) | **Upfront Premium** + Demo Funnel | Free 3-sector web/itch.io/Steam Next Fest demo -> Paid base game ($7.99-$14.99) + supporter cosmetic pack or Act IV+ expansion DLC | **Ads of any kind** (triggers instant PC review-bombing), energy timers, consumable P2W microtransactions |

## 3. Platform-Specific Technical & Store Checklists

### A. Web Portals (Poki & CrazyGames)
- **Poki Submission Bar:**
  - Initial load **under 8 MB** (stream later biome atlases lazily!), responsive canvas, incognito-safe (`try/catch` around `localStorage`).
  - **Zero external runtime requests:** Bundle all fonts, WebP atlases, audio, and scripts locally (external CDNs are blocked).
  - Pause simulation and **mute all WebAudio** during `PokiSDK.rewardedBreak()` / `commercialBreak()`, and fire `gameplayStart()` / `gameplayStop()` accurately.
  - **Retention Gate:** Drop players straight into interactive Wave 1 placement within 15 seconds (JIT callouts, zero text walls). Poki's Player Fit Test requires **25% of 500 testers to play 3+ minutes**.
- **CrazyGames & Non-Exclusive Portals:** Integrate CrazyGames SDK (supports shareable seed/room links); evaluate non-exclusive portals (GamePix, Y8) or itch.io if avoiding multi-year web exclusivity.

### B. Mobile App Stores (iOS & Android)
- **Ad & IAP Compliance:** Always label the **exact reward** on the button before playing a rewarded ad. Never show surprise interstitials mid-wave or without a close button (violates Google Play disruptive-ad rules). Always include a visible **"Remove Ads"** IAP and a **"Restore Purchases"** button (Apple App Review requirement).
- **Store Fee Enrollments:** Enroll in **Apple's App Store Small Business Program** (15% fee under $1M/yr) and Google Play's 15% first-$1M tier (10% service + 5% billing).

### C. PC / Steam Pre-Launch Must-Haves for Tower Defense
Verify these four high-impact Steam TD expectations before launch:
1. **Fast-Forward Toggle (`1x` / `2x` / `3x`):** Always visible on the primary HUD (omitting fast-forward is the #1 negative-review complaint in Steam TD games).
2. **Cloud Save + Offline Save Codes:** Sync `MetaSave` and `RunSave` via Steam Cloud / optional accounts while keeping offline string export codes as backup.
3. **Marathon / Endless / Daily Seeded Op:** Include at least one 30-wave Marathon, Endless scaler, or shareable-seed Daily Op for long-tail mastery.
4. **Mod-Friendly JSON Maps:** Expose custom map loading (`TD1M-` map codes or a `custom_maps/` JSON folder validated by `validate:data`) for effortless community replayability.

## 4. Legal & Regulatory Red Lines (Skip Paid Loot Boxes)
- **Do NOT ship paid randomized loot boxes, gacha pulls, or blind chests.** Paid random items trigger mandatory odds disclosures on iOS/Android, automatic **PEGI 16** ratings in Europe, outright bans in Belgium, and **Brazil's Digital ECA** ban on loot boxes in games accessible to minors.
- **Safe Alternative:** Offer **100% transparent direct purchases** (expansion acts, cosmetic packs, or fixed-track supporter passes where every reward is visible upfront).
