# Theia MZ Plugins

This directory is the current source snapshot of Theia's RPG Maker MZ plugins.

- Source snapshot: 2026-12-02
- Runtime target: RPG Maker MZ
- Excluded deliberately: `MyABS.js` — superseded prototype; not part of the active ABS stack.
- Scope: plugin source and its operating contract. World, gameplay, and historical decisions belong in the repository's top-level documentation.

## Load order

Use this order in RPG Maker MZ's Plugin Manager. It satisfies every enforced dependency; independent consumers are placed after their data producers.

1. `ABS_Core.js`
2. `ABS_EquipmentManager.js`
3. `ABS_Character.js`
4. `ABS_Controls.js`
5. `ABS_Senses.js`
6. `ABS_Battle.js`
7. `ABS_AI.js`
8. `ABS_HUD.js`
9. `ABS_CombatResolver.js`
10. `CombatStyles.js`
11. `ABS_AnimationResolver.js`
12. `ABS_SpriteLayer.js`
13. `EquipmentOverlays.js`
14. `BodyMotions.js`
15. `ABS_ParallaxZoomFix.js`
16. `ABS_TestDummy.js`
17. `ABS_DebugTools.js`

`ABS_TestDummy.js` must load after `ABS_AI.js` and `ABS_Battle.js`. `ABS_DebugTools.js` must load last, after the test dummy.
`ABS_ParallaxZoomFix.js` is independent of ABS and may be placed elsewhere after its configuration is settled; it is shown before the final two plugins here to preserve the Debug Tools last requirement.

## Active ABS pipeline

```text
ABS_Core
  └─ EquipmentManager → Character → CombatResolver → AnimationResolver
                                      │                    │
                               CombatStyles          common / dedicated sets
  └─ Controls ────────────────────────┴─ Battle
  └─ Senses → AI
  └─ Character + Battle events → HUD
EquipmentManager → SpriteLayer ← EquipmentOverlays
                       ↑
                 BodyMotions (pose config)
                       ↑
              optional pose state from Battle
ABS_AI + ABS_Battle → TestDummy → DebugTools (time stop)
ABS_ParallaxZoomFix is independent
```

### Hand-socket and profile rules

- Slot 0 is the anatomical right hand; slot 1 is the anatomical left hand.
- The actor's `<dominantHand: right|left>` determines role-based Primary and Support hands.
- Visual systems use anatomical Right/Left; mechanics use Primary/Support.
- Gameplay code must use `ABS.EquipmentManager`, never `actor.weapons()`.
- `ABS_CombatResolver` resolves a cached Combat Profile from primary/support equipment and grip.
- `ABS_AnimationResolver` resolves a separately cached Animation Profile from Combat Profile plus optional body type and learned-skill tags.
- Profile objects are cached derived snapshots. Current code does not use `Object.freeze`; consumers must treat them as read-only.

## Modules

| File | Responsibility | Depends on | Status / extension point |
| --- | --- | --- | --- |
| `ABS_Core.js` | Global `ABS` namespace, event bus, notetag parser, save-data bridge, plugin registry. | — | Foundation; load first. |
| `ABS_EquipmentManager.js` | Raw Right/Left hand sockets; Dominant/Primary/Support derivation. | Core | Active equipment authority. |
| `ABS_Character.js` | Actor/enemy runtime data, AP/Break, status registry, stamina, OverDrive, grip rules, equipment validation. | Core, EquipmentManager | Active. |
| `ABS_Controls.js` | Input bindings, action buffer, action requests, held-input queries. | Core | Active. |
| `ABS_Battle.js` | Hitboxes, damage, directional guard, stamina/guard-pressure (GP), dash, jump, projectiles, knockback, OverDrive dispatch, and hit stop. | Core, EquipmentManager, Character, Controls | Implements Just Guard, Guard Break, exhaustion gates, projectile reflection hooks, and time-stop-aware hit stop. In-engine verification remains pending. |
| `ABS_Senses.js` | Sight cones, light modifiers, sense profiles, unified perception query. | Core | Hearing API is defined but currently a stub. |
| `ABS_AI.js` | Enemy behavior state machines, perception-driven combat AI, alert/lost popups. | Core, Character, Senses | Includes inert `training` hostility for test dummies. Ally AI and character swap are stubs. |
| `ABS_HUD.js` | HP/AP, circular stamina indicator, OverDrive, enemy HP, damage and alert presentation. | Core, Character, Battle | Displays stamina tiers/exhaustion and consumes Character/Battle state. |
| `ABS_CombatResolver.js` | Data-driven equipment + grip → cached Combat Profile, including style, guard behavior, and available skill trees. | Core, EquipmentManager, Character | Active; configured by CombatStyles. |
| `CombatStyles.js` | Combat Style mapping table. | CombatResolver | Content/configuration source of truth for named styles. |
| `ABS_AnimationResolver.js` | Combat Profile + optional body type / learned skills → cached Animation Profile. | Core, CombatResolver | Defaults safely to COMMON assets; body/progression systems remain external inputs. |
| `ABS_SpriteLayer.js` | Per-pose cached composition of body sheets and hand-held equipment overlays; resolves walk/guard/attack/exhausted for the player. | Core, EquipmentManager; reads Battle state when available | Supports actor-specific pose sheets, per-frame overlay offsets, and rotation. Missing sheets fall back to Walk; `AnimationProfile.socketLayout` is not connected yet. |
| `EquipmentOverlays.js` | Item-ID keyed visual-overlay definitions and asset-folder routing. | SpriteLayer | Configuration source of truth for weapon/shield art, including per-pose/per-frame transforms. |
| `BodyMotions.js` | Actor/pose → dedicated body spritesheet registrations for SpriteLayer. | SpriteLayer | Configuration extension. Current Guard/Attack examples are commented out; no dedicated pose sheet is registered yet. |
| `ABS_ParallaxZoomFix.js` | Companion-sprite fix for parallax gaps during camera zoom-out. | — | Independent utility; defaults to single-image rendering for painted backdrops. |
| `ABS_TestDummy.js` | Fixed training dummy that fires configurable directional or aimed projectiles. | Core, Battle, AI | Exercises guard, Just Guard reflection, and Guard Break. Requires an event named `TestDummy` and switch/variable configuration. |
| `ABS_DebugTools.js` | Time stop, optional player free-move while stopped, and one-frame stepping. | Core; integrates with Battle hit stop | Load last, after `ABS_TestDummy.js`. Default keys: Pause / F7 / F6. |

## Data authoring points

### Equipment and combat

- Add `<dominantHand: left>` to an actor only when the actor is left-dominant; right is the default.
- Add `<weaponCategory: ...>` to Weapons-database hand-held items for Combat Style resolution.
- `<weaponType: slash|pierce|blunt>` is a separate damage-mechanics tag.
- `<twoHandedRequired>` is the only hand-combination equip-time restriction. Unusual combinations otherwise remain valid and use Combat Resolver fallbacks.
- Add named equipment combinations to `CombatStyles.js`. Unlisted combinations remain playable through the exact → weapon-category generic → grip generic fallback chain.

### Visual overlays

- Add visual definitions in `EquipmentOverlays.js`, keyed by Weapons-database item ID.
- Store art under `img/equipment/weapons/` or `img/equipment/shields/`.
- Shields are Weapons-database entries. The `shields` configuration group only selects the visual asset folder; it does not change database category.
- Sprite Layer resolves physical Right/Left sockets through EquipmentManager. It never infers an item from Primary/Support role.

## Body motion and overlay tuning

- Register an actor-specific body sheet for a pose with `SpriteLayer.registerBodyMotion(actorId, 'guard'|'attack', { characterName, characterIndex?, frameCount? })`.
- Walk always uses the actor's normal character sheet. If Guard or Attack has no registered body sheet, that pose safely falls back to Walk.
- The player sprite selects Exhausted while exhausted, then Guard while guarding, then Attack during the opening 12 frames of the attack cooldown. Followers and map events use Walk because they do not yet have per-entity combat pose state.
- `BodyMotions.js` contains commented registration examples only; enable an entry when that actor's dedicated sheet exists.
- Overlay definitions can use `frameOffsets[pose][direction][frameIndex]` with `x`, `y`, and `angle`. Missing fields fall back independently to the per-direction `offsetDownX/Y/Angle` style values. Rotation is clockwise in degrees.
- Composite cache entries are pose-specific. Equipment changes invalidate all cached poses for that actor.

## Training and time-stop tools

- Create a fixed-movement event named `TestDummy` with comment `<enemy: 0, 9999, 0, 0>`. Enable switch 101 to fire; variables 101/102/103 control rate, direction/aim mode, and projectile ATK (plugin parameters can change these IDs).
- Modes 0–3 fire up/down/left/right; mode 4 aims at the player's launch-time position. A Just Guard reflects the projectile; the training dummy cannot die.
- `ABS_DebugTools.js` defaults to Pause = time stop, F7 = allow player free-move while stopped, F6 = step one world frame. `ABS.TimeStop` exposes console controls. Message windows/event waits, tile animations, and parallax scrolling are not frozen.
- Battle currently uses database State IDs 3 (`Exhausted`) and 4 (`Break` / Guard Broken); confirm these IDs match the project database.

## Current integration status

The current source implements the hand-socket, Combat Profile, Animation Profile, stamina/guard-pressure combat, pose-aware sprite composition, a projectile training dummy, and time-stop debug controls. These source features still require in-engine verification.

- `ABS_EquipmentManager`, Character grip handling, `ABS_CombatResolver`, `CombatStyles`, and `ABS_AnimationResolver` are implemented.
- `ABS_Battle` now implements stamina costs/drain, directional held guard and guard-pressure damage, exhaustion and Guard Break states, Just Guard melee refunds, projectile reflection hooks, and hit stop. `ABS_HUD` displays stamina in a compact circular ring; guarded hits skip the normal red damage flash.
- `ABS_SpriteLayer` resolves Walk/Guard/Attack/Exhausted poses and builds cached composites per pose. Body-sheet registration examples are present but still commented out; per-frame overlay transforms are configured in `EquipmentOverlays.js`.
- Sprite Layer does **not yet** consume `AnimationProfile.socketLayout`. That connection remains an explicit integration task before the visual pipeline can be considered complete.
- Existing direct `actor.weapons()` gameplay reads have been migrated; remaining occurrences in active plugins are explanatory comments only.

## Verification hooks

During a map test, run `ABS.AnimationResolver.debugPipeline()` in the developer console to print raw equipment slots, EquipmentManager output, grip state, Combat Profile, Animation Profile, and SpriteLayer cache state for the party leader.

For the new combat path, verify stamina thresholds/regen, held guard and GP break, melee Just Guard refund, reflected test-dummy projectiles, Exhausted pose/HUD, and Pause/F7/F6 time-stop behavior. Source inspection is not a substitute for these in-engine tests.

## Update history

Append one dated entry for each synchronized plugin batch. Preserve older entries; record additions, behavior changes, and configuration/status changes without repeating the full architecture.

### 2026-12-02 — Guard/stamina expansion and training/debug tools

- Added `ABS_TestDummy.js`: stationary training-target behavior with fixed-direction or aimed projectiles; supports guard, Just Guard reflection, and Guard Break testing.
- Added `ABS_DebugTools.js`: Pause time stop, F7 free-move, and F6 one-frame stepping; hit stop is honored by the freeze gate. Must load last.
- Added `BodyMotions.js`: SpriteLayer body-pose registration extension. Sample Guard/Attack registrations remain commented out because no dedicated sheets are configured yet.
- Updated `ABS_AI.js`: added inert `training` hostility for the training dummy.
- Updated `ABS_Battle.js`: guard cooldown 30→45 frames; added guard GP damage/break, stamina drain and eligibility gates, exhaustion, melee Just Guard stamina refund hook, projectile reflection hook, and hit stop.
- Updated `ABS_Character.js`: exposed `restoreStamina(actorData, amount)` for refunds/passives.
- Updated `ABS_HUD.js`: replaced the old stamina arc with a circular tiered stamina ring; exhaustion is shown distinctly, guarded hits skip the red damage flash, and popups respect time stop.
- Updated `ABS_SpriteLayer.js`: Exhausted pose priority, safer fallback/cache lookup when pose sheets are missing, and a character-visibility fix on asynchronous cache misses.
- Updated `EquipmentOverlays.js`: added axe and shield placement tuning, including walk-frame-specific offsets.

## Repository management rule

When implementation changes:

1. Update the affected JavaScript source here.
2. Update this README only when the plugin boundary, dependency, public contract, configuration format, or implementation status changes.
3. Update system/history documentation when the Director explicitly changes architecture or when implemented behavior materially supersedes a recorded current-state claim.
4. Append a concise dated entry to `Update history` for every plugin-source synchronization; do not rewrite or discard earlier entries.
