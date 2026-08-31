# Current Sprint

Goal: integrate and verify the existing ABS implementation in RPG Maker MZ before expanding content or adding broader gameplay systems.

## High

- Verify the active plugin load order in RPG Maker MZ.
  - Confirm the game starts without missing-dependency or duplicate-load errors.
  - Use `ABS.AnimationResolver.debugPipeline()` during map tests.

- Verify the equipment-to-profile pipeline.
  - Test Right/Left slots, Dominant Hand, and Primary/Support derivation.
  - Test grip changes, `<twoHandedRequired>` validation, and Combat Style fallback behavior.
  - Confirm Combat Profile and Animation Profile rebuild only when their documented inputs change.

- Finish Sprite Layer Phase 1 integration and validation.
  - Verify cached Body + equipment overlays rebuild only on relevant equipment changes.
  - Connect Sprite Layer to `AnimationProfile.socketLayout` before treating the visual pipeline as complete.
  - Test left-handed, empty-hand, shield, and unusual dual-equipment cases.

## Medium

- UI Prototype
  - Verify the existing HUD against live HP/AP, stamina, OverDrive, and enemy events.

## Low

- Awakening System

- Dialogue
