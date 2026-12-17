# Current Sprint

Goal: integrate and verify the current 31-file project-owned ABS plugin stack in RPG Maker MZ. This checklist describes unverified work; source presence does not mean runtime-tested.

## High

- Reconcile source-contract mismatches before testing.
  - `ABS_TestDummy.js` help still uses retired `<enemy: 0, 9999, 0, 0>`; `ABS_AI.js` requires `<enemy: id>` on event page 1 and a matching Enemies-database entry.
  - `ABS_Character.js` summary comments still say enemy AP comes from event comments; implementation reads the Enemies-database `<ap: N>` note.
  - Decide whether to update the dummy setup/source or make the AI parser backward-compatible; do not assume the current dummy setup works.

- Verify Plugin Manager order and startup.
  - Confirm all 31 project-owned modules are enabled once and load without dependency errors.
  - Keep `ABS_DebugTools.js` last; preserve the documented ordering for Chemistry/Skill/Combat, Interact/ItemDrop/Corpse/Death, Clock/Backpack/Spoilage/TimeSkip, and SpriteLayer extensions.
  - Verify ESC behavior with field menu, interaction list, TimeSkip panel, Backpack screen, and RPG Maker menu/cancel paths.

- Verify enemy database/action-pattern combat.
  - Use event page-1 comment `<enemy: id>`; confirm MHP/ATK/DEF, enemy notes, Action Patterns, and skill ranges populate runtime data.
  - Verify supported Action Pattern conditions; turn-based Turn conditions do not pass in map ABS.
  - Test melee tile bands, facing/aim, pixel movement/collision/body footprint, damage formulas, projectiles, cast/cooldown, critical events, knockback, and enemy defeat lifecycle.
  - Confirm database Skill ID 1 is the intended basic ATTACK skill; validate Skill Types 1 (melee) and 2 (ranged).

- Verify AP/Break, stagger, guard, and stamina.
  - Confirm State ID 2 is Guard (memo tags apply while held), ID 3 Exhausted, and ID 4 Guard Broken.
  - Test AP damage/Break, stagger threshold/lock/cast cancellation, directional/magic guard, Just Guard, Guard GP, Exhaustion, projectile reflection, and HUD feedback.
  - Re-test training projectiles only after resolving the TestDummy tag mismatch.

- Verify inventory and corpse loop.
  - Test Backpack armor slot/type, `<Backpack: W, H>`, `<Size: W, H>`, full-grid behavior, warehouse transfer only on `<Base>` maps, and persistence after save/load.
  - Test `<Drop: ...>`, Place Drop On Floor, Interact provider/window behavior, corpse harvest/overflow, rotten loot, `<NoCorpse>`, and event self-switch pages B/C/D.
  - Ensure items that do not fit remain available on the floor/body and equipment cannot remove a non-empty backpack.

- Verify clock-driven world state.
  - Test Clock rate and pause rules; TimeSkip availability/fades and refusal during combat; debug time stop versus hit stop.
  - Test Chemistry water/fire strengths, evaporation/spread and runtime visuals.
  - Test Spoilage chains/size validation and warehouse freeze; Death decay/vanish and Blood Moon respawn across map transfer and save/load.

- Finish Sprite Layer Phase 1 integration.
  - Verify pose caches and overlay transforms, body-sheet fallback, exhausted/guard/attack pose priority, left-hand/shield/unusual equipment cases.
  - Connect SpriteLayer to `AnimationProfile.socketLayout` before considering the visual pipeline complete.

## Medium

- Verify HUD against live HP/AP, stamina, OverDrive, critical hits, enemy database names, alerts, and combat status events.
- Verify ChemistryView and BreakView effects in crowded maps for cleanup/performance; confirm required SE files exist.

## Low

- Awakening System
- Dialogue

## Known deferred architecture

- Ally AI and character swap remain explicit `ABS_AI.js` stubs.
- Generic vendor plugins remain outside the project-owned ABS source mirror.
