# Theia MZ Plugins

This directory is the source snapshot of Theia's project-owned RPG Maker MZ ABS plugins and configuration files.

- Source snapshot: 2026-12-17
- Runtime target: RPG Maker MZ
- Tracked scope: 31 files (28 `ABS_*.js` modules plus `BodyMotions.js`, `CombatStyles.js`, and `EquipmentOverlays.js`).
- Excluded deliberately: `MyABS.js` — superseded prototype.
- Other generic/vendor plugins in the local project folder are not mirrored here unless explicitly adopted into Theia's plugin contract.
- This README records plugin contracts, dependencies, data-authoring inputs, and integration status. System design/history belongs in the repository's project-level documentation.

## Load order

Use this order in RPG Maker MZ's Plugin Manager. It satisfies enforced load dependencies; `ABS_DebugTools.js` is last.

1. `ABS_Core.js`
2. `ABS_EquipmentManager.js`
3. `ABS_Character.js`
4. `ABS_Controls.js`
5. `ABS_Senses.js`
6. `ABS_Clock.js`
7. `ABS_Backpack.js`
8. `ABS_CombatResolver.js`
9. `CombatStyles.js`
10. `ABS_AnimationResolver.js`
11. `ABS_Battle.js`
12. `ABS_AI.js`
13. `ABS_Chemistry.js`
14. `ABS_ChemistryView.js`
15. `ABS_Skill.js`
16. `ABS_Combat.js`
17. `ABS_BreakView.js`
18. `ABS_HUD.js`
19. `ABS_ClockHUD.js`
20. `ABS_Interact.js`
21. `ABS_ItemDrop.js`
22. `ABS_Corpse.js`
23. `ABS_Death.js`
24. `ABS_Spoilage.js`
25. `ABS_TimeSkip.js`
26. `ABS_SpriteLayer.js`
27. `EquipmentOverlays.js`
28. `BodyMotions.js`
29. `ABS_ParallaxZoomFix.js`
30. `ABS_TestDummy.js`
31. `ABS_DebugTools.js`

Key order constraints: `ABS_Chemistry` after Clock and Battle; ChemistryView after Chemistry; Skill after Battle and Chemistry; Combat after Skill; Interact before ItemDrop/Corpse/TimeSkip; ItemDrop before Corpse; Corpse before Death; Spoilage after Clock and Backpack; TimeSkip after Controls, Clock, and Interact; BodyMotions and EquipmentOverlays after SpriteLayer; TestDummy after AI and Battle; DebugTools last. ParallaxZoomFix is independent.

## Runtime relationship sketch

```text
Core → EquipmentManager → Character → CombatResolver → CombatStyles → AnimationResolver
Controls → Battle ← Character              Battle + Chemistry → Skill → Combat
Core → Senses → AI                         Character → BreakView
Core → Clock → ClockHUD / Spoilage / Death / TimeSkip
Core → Backpack → Spoilage / ItemDrop / Corpse
Controls → Interact → ItemDrop → Corpse → Death
Character + Battle → HUD
EquipmentManager → SpriteLayer ← EquipmentOverlays / BodyMotions
Battle hit stop + TimeSkip busy state → DebugTools freeze gate
ABS_ParallaxZoomFix is independent
```

This sketch shows runtime relationships; the numbered Plugin Manager list above is the authoritative load order.

## Hand-socket and profile rules

- Slot 0 is the anatomical right hand; slot 1 is the anatomical left hand.
- The actor's `<dominantHand: right|left>` determines role-based Primary and Support hands.
- Visual systems use anatomical Right/Left; mechanics use Primary/Support.
- Gameplay code must use `ABS.EquipmentManager`, never `actor.weapons()`.
- `ABS_CombatResolver` resolves a cached Combat Profile from primary/support equipment and grip.
- `ABS_AnimationResolver` resolves a separately cached Animation Profile from Combat Profile plus optional body type and learned-skill tags.
- Profile objects are cached derived snapshots. Consumers must treat them as read-only.

## Modules

| File | Responsibility | Depends on | Current contract / status |
| --- | --- | --- | --- |
| `ABS_Core.js` | Global `ABS` namespace, event bus, notetag/comment readers, timers, save-data bridge, plugin registry. | — | Foundation; load first. |
| `ABS_EquipmentManager.js` | Raw Right/Left equipment sockets; Dominant/Primary/Support derivation. | Core | Active equipment authority. |
| `ABS_Character.js` | Actor/enemy runtime data, AP/Break, stamina, OverDrive, statuses, grip rules, equipment validation. | Core, EquipmentManager | Enemy AP now comes from the Enemies database note via AI enemy ID; reconcile stale top-of-file help text. |
| `ABS_Controls.js` | Input bindings, action buffer, held-input queries, and map-menu routing. | Core | ESC opens/closes the field menu and ABS screens; Tab is left unbound. |
| `ABS_Senses.js` | Sight profiles/cones and perception queries for map characters. | Core | Sight overrides remain event-comment inputs; ally AI remains a separate stub. |
| `ABS_Clock.js` | Persistent play-time clock with 24-hour days and day events. | Core | Default 48 real minutes per game day; menu/backpack scenes and debug time stop pause the clock. |
| `ABS_Backpack.js` | Equipped rectangular carried-item grid, backpack screen, and base warehouse transfer. | Core | Backpack armor uses `<Backpack: W, H>`; carried item footprints use `<Size: W, H>`; default equipment type ID 6. |
| `ABS_CombatResolver.js` | Equipment + grip → cached Combat Profile. | Core, EquipmentManager, Character | Configured by CombatStyles. |
| `CombatStyles.js` | Named combat-style mapping table. | CombatResolver | Content/configuration source of truth. |
| `ABS_AnimationResolver.js` | Combat Profile + optional body type/learned skills → cached Animation Profile. | Core, CombatResolver | Body/progression inputs remain external; SpriteLayer socket-layout integration is still open. |
| `ABS_Battle.js` | Field movement, range-band melee, damage, guard, stamina/GP, projectiles, knockback, hit stop. | Core, EquipmentManager, Character, Controls | Melee uses skill `<Range>` bands and facing/aim; player pixel movement is enabled by the current source constant. Emits battle events for HUD/Death. |
| `ABS_AI.js` | Enemy perception/state machine and database Action Pattern selection/casting. | Core, Character, Senses | Enemies use database parameters, notes, and Action Patterns; ally AI and character swap are still stubs. |
| `ABS_Chemistry.js` | Water/fire strengths, wetness/ignition, evaporation, and fire spread for map objects/creatures. | Core, Clock; reads Battle when available | Runtime rules; default steam/spread/cooldown intervals are plugin parameters. |
| `ABS_ChemistryView.js` | Runtime-drawn animated flame and steam visuals. | Core, Chemistry | No external animation image assets required. |
| `ABS_Skill.js` | Shared player/ally/enemy skill runtime, element projectiles, quickslots, cast/cooldown handling. | Core, Battle, Chemistry | Skill database types 1 (melee) and 2 (ranged) are supported; projectiles are not saved across map changes. |
| `ABS_Combat.js` | Shared AP damage, Break application, stagger, cast cancellation, and stagger lock. | Core, Character, Battle, Skill | Weapon/skill/enemy database note tags supply AP damage, break bonus, stagger, and stagger guard. |
| `ABS_BreakView.js` | Runtime armor shards and break sound when AP reaches zero. | Core, Character | Drawn at runtime; uses `audio/se/Break.ogg`. |
| `ABS_HUD.js` | HP/AP, stamina ring, OverDrive, enemy HP, critical/noncritical damage and alert presentation. | Core, Character, Battle | Enemy labels use database names; listens to `battle:damageNumber`. |
| `ABS_ClockHUD.js` | Day/time display on the map. | Core, Clock | Optional visibility parameter. |
| `ABS_Interact.js` | Proximity-based OK list with registered interaction providers/blockers. | Core, Controls | Floor-item and corpse providers are added by other modules. |
| `ABS_ItemDrop.js` | World drops, enemy drop tags, place-drop plugin command, backpack pickup. | Core, Controls, Battle, Backpack, Interact | Items that do not fit remain in the world. |
| `ABS_Corpse.js` | Timed harvesting of fresh/rotten bodies into the carried backpack. | Core, Controls, Battle, Backpack, ItemDrop, Interact | Fresh `<Harvest>` and rotten `<Harvest2>` loot; `<NoCorpse>` suppresses a body. |
| `ABS_Death.js` | Enemy death records, corpse/rotten/vanished event pages, blood-moon respawn. | Core, Clock, AI, Battle, Corpse | Four-page enemy event contract; death data persists in `$gameSystem`. |
| `ABS_Spoilage.js` | In-game-time item spoilage while items are carried. | Core, Clock, Backpack | Warehouse items are frozen; replacement item must preserve grid size. |
| `ABS_TimeSkip.js` | T-key panel and fade around a selected in-game hour skip. | Core, Controls, Clock, Interact | Refuses during combat/projectile flight, messages/events, harvesting, or debug stop; closes/reopens the OK list around the panel. |
| `ABS_SpriteLayer.js` | Pose-specific cached body + anatomical hand-overlay composition. | Core, EquipmentManager; reads Battle state | Walk/Guard/Attack/Exhausted pose support; per-frame transforms; missing body poses fall back to Walk. `AnimationProfile.socketLayout` is not consumed yet. |
| `EquipmentOverlays.js` | Item-ID visual definitions and equipment asset routing. | SpriteLayer | Per-pose/per-frame position and rotation configuration. |
| `BodyMotions.js` | Actor/pose → dedicated body spritesheet registrations. | SpriteLayer | Guard/Attack samples remain commented; no dedicated pose sheet is currently registered. |
| `ABS_ParallaxZoomFix.js` | Companion-sprite fix for parallax gaps during camera zoom-out. | — | Independent utility. |
| `ABS_TestDummy.js` | Stationary named dummy with configurable test projectiles. | Core, Battle, AI | Source still documents a legacy enemy tag; see Known source-contract mismatches below before using it. |
| `ABS_DebugTools.js` | Debug time stop, player free-move while stopped, one-frame stepping. | Core; integrates with Battle hit stop and TimeSkip | Load last. Defaults: Pause / F7 / F6. |

## Data authoring contracts

### Equipment, enemies, and skills

- Add `<dominantHand: left>` to an actor only when left-dominant; right is the default.
- Add `<weaponCategory: ...>` to Weapons-database hand-held items for Combat Style resolution; `<weaponType: slash|pierce|blunt>` is separate damage metadata.
- `<twoHandedRequired>` is the only hand-combination equip-time restriction. Add named combinations in `CombatStyles.js`; otherwise the resolver fallback chain applies.
- Enemy event page 1 carries only `<enemy: id>`, where `id` is a valid Enemies-database ID. MHP/ATK/DEF come from database parameters; Action Patterns select skills; enemy note tags include `<hostility>`, `<chaseRange>`, `<atkCooldown>`, `<atkDelay>`, `<leashRange>`, `<ap>`, and `<stagger>`. Sight overrides are still event comments: `<sightRange>`, `<sightAngle>`.
- Map AI Action Patterns must use conditions supported outside turn-based battle; a Turn condition never passes in the map ABS runtime.
- Skill database note tags include `<Range: n>` or `<Range: a~b>`, `<chem: fire|water 1..3>`, `<castTime: N>`, `<cooldown: seconds>`, `<castSpeed: percent>`, `<duration: frames>`, `<apDamage: n>`, `<breakBonus: percent>`, and `<stagger: n>`. Skill Type 1 is melee; Skill Type 2 is ranged. Basic `ATTACK` is database Skill ID 1.
- State ID 2 is the Guard state while guarding (its `<staggerGuard>`, `<guardRate>`, `<guardMove>` memo tags apply). State ID 3 mirrors Exhausted; State ID 4 mirrors Guard Broken. Internal AP `BREAK` is a separate ABS status, not the Guard Broken database state.

### Backpack, drops, corpses, and time

- Configure an Armor equipment type for Backpack (default type ID 6); backpack armor uses `<Backpack: W, H>`. Items/Weapons/Armors use optional `<Size: W, H>` footprints (default 1×1).
- A base map has `<Base>` in its map note. Deposit/warehouse access is base-only. Backpack test keys default to F9 pickup, F10 deposit, Backquote open when debug keys are enabled.
- Enemy first-page comments support `<Drop: item|weapon|armor, id, qty[, chance]>`; `ABS_ItemDrop` also provides a Place Drop On Floor plugin command. Drops persist per map in `$gameSystem`; failed pickups currently buzzer only, with no pickup animation or remove-drop command.
- Corpse loot uses `<Harvest: kind, id, qty[, chance]>` while fresh and `<Harvest2: ...>` when rotten. `<NoCorpse>` suppresses the body. Enemy events use page 1 living, self-switch B corpse, C rotten, D vanished; corpse pages must not replace page-1 enemy data.
- Spoilage uses `<Spoil: hours, nextId>` on items/weapons/armors. Chained stages are possible; each next item must retain the same `<Size>`. The warehouse freezes timers.
- Clock default: one game day per 48 real minutes. TimeSkip uses T and advances the clock by the selected amount. It blocks during combat (including an enemy shot in flight), messages/events, corpse harvest, or debug time stop; a custom blocker can add more refusals. Death defaults: blood moon every 3 days, rot after 12 hours, vanish after 24 hours (plugin parameters override these).

### Equipment visuals and body motion

- Add item visuals in `EquipmentOverlays.js`, keyed by Weapons-database item ID. Art routes to `img/equipment/weapons/` or `img/equipment/shields/`; shields remain Weapons-database entries.
- Physical Right/Left sockets drive overlays; visuals never infer equipment from Primary/Support roles.
- Register an actor sheet with `SpriteLayer.registerBodyMotion(actorId, pose, { characterName, characterIndex?, frameCount? })`. Walk uses the normal actor sheet; unregistered poses safely fall back to Walk.
- Player pose priority is Exhausted → Guard → Attack (opening 12 attack-cooldown frames) → Walk. Followers/events still use Walk.
- Overlay definitions can use `frameOffsets[pose][direction][frameIndex]` with `x`, `y`, and `angle`; angles are clockwise degrees. Composite caches are pose-specific and invalidated on equipment change.

## Known source-contract mismatches

- `ABS_AI.js` now accepts only `<enemy: id>` on event page 1 and requires a matching Enemies-database entry. `ABS_TestDummy.js` help still shows the retired `<enemy: 0, 9999, 0, 0>` form; its runtime checks `ABS.AI.getEnemyData()` and logs that player hits will not land if the tag is rejected. Update the dummy setup/source help before relying on it.
- `ABS_Character.js` has a stale summary comment saying enemy AP comes from event comments, but runtime now reads `<ap: N>` from the Enemies database entry through the enemy ID.

## Current integration status

Source now includes the equipment/profile pipeline plus field combat, skill/action-pattern combat, backpack/economy, interaction/loot/corpse lifecycle, world clock/time skip/spoilage, and chemistry visuals. This is source-level status only; no RPG Maker in-engine verification is implied.

- Enemy actions have moved from hard-coded event stat/cooldown/cast fields to Enemies-database parameters, notes, and Action Patterns. Ally AI and character swap remain explicit stubs.
- Melee targeting now uses tile range bands and actor facing/aim; field player movement is pixel-enabled in the current source. The former `<attackRange>` contract is removed.
- `ABS_Combat` supplies AP damage/Break and stagger; `ABS_Battle` handles HP damage, guard, stamina/GP, and emits shared damage/defeat events.
- `ABS_Death` expects living/corpse/rotten/vanished event pages; `ABS_Corpse`, `ABS_ItemDrop`, and `ABS_Backpack` share the carried grid/overflow contract.
- TimeSkip, hit stop, and debug time stop share world-freeze gating; the game clock does not advance during debug stop, while time skips explicitly advance it.
- `ABS_SpriteLayer` does **not yet** consume `AnimationProfile.socketLayout`; this remains an explicit visual integration task.

## Verification hooks

- `ABS.AnimationResolver.debugPipeline()` prints equipment sockets, grip, Combat Profile, Animation Profile, and SpriteLayer cache state.
- `ABS.TimeStop.toggle()`, `setFrozen(true|false)`, `toggleFreePlayer()`, `step(n)`, and `isFrozen()` control debug freeze/step behavior.
- In-engine verification still required: load order/startup; player/enemy combat ranges and Action Patterns; Guard/Exhaustion/Guard Break IDs; skill projectiles and chemistry; Backpack sizing/base transfer; pickup/overflow/harvest; clock, blood moon, spoilage, and time skip; visual fallback and critical popup behavior.
- Before a TestDummy test, reconcile the legacy comment-tag mismatch noted above. Source inspection is not a substitute for runtime tests.

## Update history

Append one dated entry for each synchronized plugin batch. Preserve older entries; record additions, behavior changes, and configuration/status changes without repeating the full architecture.

### 2026-12-17 — Skill combat and world-persistence systems

- Added 14 modules:
  - Inventory/world state: `ABS_Backpack.js`, `ABS_Clock.js`, `ABS_ClockHUD.js`, `ABS_TimeSkip.js`, `ABS_Spoilage.js`, `ABS_Death.js`.
  - Combat/content: `ABS_Skill.js`, `ABS_Combat.js`, `ABS_Chemistry.js`, `ABS_ChemistryView.js`, `ABS_BreakView.js`.
  - Interaction/loot: `ABS_Interact.js`, `ABS_ItemDrop.js`, `ABS_Corpse.js`.
- Reworked `ABS_AI.js`: enemy event comments now identify a database enemy only; parameters, notes, and Action Patterns provide stats/behavior/skills. Enemy casts resolve from skill range and Action Pattern conditions.
- Reworked `ABS_Battle.js`: replaced the former pixel attack hitbox with directional tile-band melee from skill `<Range>`; enabled pixel player movement/collision; integrated skill damage formulas, guard direction/magic metadata, critical sound/popup events, damage/defeat events, and Break/stagger hooks.
- Updated `ABS_Character.js`: enemy AP now loads from Enemies-database notes rather than event comments.
- Updated `ABS_Controls.js`: ESC now routes field-menu open/close and ABS screen closure; Tab is no longer bound to menu.
- Updated `ABS_DebugTools.js`: unified freeze integration for hit stop and TimeSkip fades; exports debug-hold state for clock control.
- Updated `ABS_HUD.js`: enemy database names and critical hit popups; uses the common damage-number event.
- Updated `ABS_TestDummy.js`: projectile direction is passed to shared guard/reflection logic and reflected hits use the common popup event. Its setup help still has the retired enemy-tag example (see Known source-contract mismatches).
- Attribution headers changed from K. June to Claude (Anthropic AI) in the remaining updated source files; no behavior change in those metadata-only updates: `ABS_AnimationResolver.js`, `ABS_CombatResolver.js`, `ABS_Core.js`, `ABS_EquipmentManager.js`, `ABS_ParallaxZoomFix.js`, `ABS_Senses.js`, `ABS_SpriteLayer.js`, `CombatStyles.js`, `EquipmentOverlays.js`.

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
