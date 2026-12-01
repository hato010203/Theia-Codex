# Theia MZ Plugins

This directory is the current source snapshot of Theia's RPG Maker MZ plugins.

- Source snapshot: 2026-12-01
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
14. `ABS_ParallaxZoomFix.js`

`ABS_ParallaxZoomFix.js` is independent of ABS and may be placed elsewhere after its configuration is settled.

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
             optional player pose state from Battle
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
| `ABS_Battle.js` | Hitboxes, damage, guard, dash, jump, projectiles, knockback, OverDrive dispatch. | Core, EquipmentManager, Character, Controls | Active battle layer. |
| `ABS_Senses.js` | Sight cones, light modifiers, sense profiles, unified perception query. | Core | Hearing API is defined but currently a stub. |
| `ABS_AI.js` | Enemy behavior state machines, perception-driven combat AI, alert/lost popups. | Core, Character, Senses | Ally AI and character swap are stubs. |
| `ABS_HUD.js` | HP/AP, stamina, OverDrive, enemy HP, damage and alert presentation. | Core, Character | Consumes Character/Battle events. |
| `ABS_CombatResolver.js` | Data-driven equipment + grip → cached Combat Profile, including style, guard behavior, and available skill trees. | Core, EquipmentManager, Character | Active; configured by CombatStyles. |
| `CombatStyles.js` | Combat Style mapping table. | CombatResolver | Content/configuration source of truth for named styles. |
| `ABS_AnimationResolver.js` | Combat Profile + optional body type / learned skills → cached Animation Profile. | Core, CombatResolver | Defaults safely to COMMON assets; body/progression systems remain external inputs. |
| `ABS_SpriteLayer.js` | Per-pose cached composition of body sheets and hand-held equipment overlays; resolves walk/guard/attack for the player. | Core, EquipmentManager; reads Battle state when available | Actor-specific Guard/Attack body sheets; missing poses fall back to Walk. Supports per-frame overlay offsets and rotation. AnimationProfile socketLayout is not connected yet. |
| `EquipmentOverlays.js` | Item-ID keyed visual-overlay definitions and asset-folder routing. | SpriteLayer | Configuration source of truth for weapon/shield art. |
| `ABS_ParallaxZoomFix.js` | Companion-sprite fix for parallax gaps during camera zoom-out. | — | Independent utility; defaults to single-image rendering for painted backdrops. |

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
- The player sprite selects Guard while guarding and Attack during the opening 12 frames of the attack cooldown; Guard has priority. Followers and map events use Walk because they do not yet have per-entity combat pose state.
- Overlay definitions can use `frameOffsets[pose][direction][frameIndex]` with `x`, `y`, and `angle`. Missing fields fall back independently to the per-direction `offsetDownX/Y/Angle` style values. Rotation is clockwise in degrees.
- Composite cache entries are pose-specific. Equipment changes invalidate all cached poses for that actor.

## Current integration status

The current source implements the hand-socket, Combat Profile, and Animation Profile layers. Work is now focused on integration and in-engine verification.

- `ABS_EquipmentManager`, Character grip handling, `ABS_CombatResolver`, `CombatStyles`, and `ABS_AnimationResolver` are implemented.
- `ABS_SpriteLayer` resolves player Walk/Guard/Attack poses and builds cached composites per pose. It supports actor-specific Guard/Attack body sheets and per-frame overlay transforms.
- Sprite Layer does **not yet** consume `AnimationProfile.socketLayout`. That connection remains an explicit integration task before the visual pipeline can be considered complete.
- Existing direct `actor.weapons()` gameplay reads have been migrated; remaining occurrences in active plugins are explanatory comments only.

## Verification hooks

During a map test, run `ABS.AnimationResolver.debugPipeline()` in the developer console to print raw equipment slots, EquipmentManager output, grip state, Combat Profile, Animation Profile, and SpriteLayer cache state for the party leader.

## Repository management rule

When implementation changes:

1. Update the affected JavaScript source here.
2. Update this README only when the plugin boundary, dependency, public contract, configuration format, or implementation status changes.
3. Update system/history documentation when the Director explicitly changes architecture or when implemented behavior materially supersedes a recorded current-state claim.
