# Current Sprint

Goal: integrate and verify the existing ABS implementation in RPG Maker MZ before expanding content or adding broader gameplay systems.

## High

- Verify the active plugin load order in RPG Maker MZ.
  - Confirm the game starts without missing-dependency or duplicate-load errors.
  - Confirm `ABS_TestDummy.js` loads after `ABS_AI.js` and `ABS_Battle.js`, and `ABS_DebugTools.js` is last.
  - Use `ABS.AnimationResolver.debugPipeline()` during map tests.

- Verify the equipment-to-profile pipeline.
  - Test Right/Left slots, Dominant Hand, and Primary/Support derivation.
  - Test grip changes, `<twoHandedRequired>` validation, and Combat Style fallback behavior.
  - Confirm Combat Profile and Animation Profile rebuild only when their documented inputs change.

- Finish Sprite Layer Phase 1 integration and validation.
  - Verify cached Body + equipment overlays rebuild only on relevant equipment changes.
  - Connect Sprite Layer to `AnimationProfile.socketLayout` before treating the visual pipeline as complete.
  - Test left-handed, empty-hand, shield, unusual dual-equipment, and missing-body-sheet fallback cases.
  - Verify Exhausted pose priority and axe/shield frame-offset configuration.

- Verify the expanded guard/stamina loop in-engine.
  - Confirm database State IDs 3 and 4 map to Exhausted and Guard Broken.
  - Test stamina drain/regeneration, minimum guard stamina, directional held guard, GP depletion/Guard Break, and action gates while Exhausted.
  - Test melee Just Guard stamina refund and projectile reflection against `ABS_TestDummy`.
  - Verify the HUD stamina ring, guarded-hit feedback, and Pause/F7/F6 time-stop/step behavior.

## Medium

- UI Prototype
  - Verify the existing HUD against live HP/AP, stamina, OverDrive, and enemy events, including the new stamina ring.

## Low

- Awakening System

- Dialogue
