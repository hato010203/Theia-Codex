# Current Sprint

Goal: complete the equipment architecture and validate the Phase 1 sprite-layering proof of concept before broad gameplay implementation.

## High

- Establish EquipmentManager as the only gameplay-facing low-level equipment API.
  - Preserve Right/Left slots and derive Primary/Support from Dominant Hand.
  - Migrate direct `actor.weapons()` uses in `ABS_Character.js` and `ABS_Battle.js`.

- Implement Combat Resolver and immutable Combat Profile.
  - Resolve gameplay state from EquipmentManager and GripState.
  - Cache the resolved result; invalidate only on equipment or grip changes.

- Implement Animation Resolver and immutable Animation Profile.
  - Keep presentation data separate from Combat Profile.
  - Sprite Layer reads Animation Profile only.

- Validate and refine Sprite Layer Phase 1.
  - Compose Body + Weapon + Shield.
  - Rebuild the bitmap cache on equipment changes only, never during normal movement.
  - Existing cache proof-of-concept requires in-engine verification.

## Medium

- UI Prototype

## Low

- Awakening System

- Dialogue
