//=============================================================================
// BodyMotions.js
//=============================================================================
/*:
 * @target MZ
 * @plugindesc Body Motion configuration table — registers alternate
 * full-body spritesheets per (actor, pose). Load AFTER ABS_SpriteLayer.js.
 * @author K. June
 *
 * @help
 * ============================================================
 * BodyMotions — Alternate Body Spritesheet Configuration
 * ============================================================
 *
 * This file registers full-body spritesheets for motion states the
 * standard 3-frame walk sheet can't express — Guard, and later Attack.
 * Equipment overlays (weapon/shield art) are a SEPARATE, independent
 * system — see EquipmentOverlays.js. This file is about the BODY
 * itself, not what's layered on top of it.
 *
 * ============================================================
 * HOW IT WORKS
 * ============================================================
 *
 * Register a pose like this:
 *
 *   SpriteLayer.registerBodyMotion(actorId, 'guard', {
 *     characterName: 'Actor1_Guard',   // img/characters/Actor1_Guard.png
 *     characterIndex: 0,
 *     frameCount: 2,                   // this sheet has 2 frames per
 *                                      // direction, not the walk-
 *                                      // standard 3 — frame count can
 *                                      // vary per pose
 *   });
 *
 * If nothing is registered for a given (actor, pose) pair, that pose
 * automatically falls back to the actor's normal walk body — no
 * crash, no missing sprite. This means adding new poses is purely
 * additive; nothing here can break existing behavior.
 *
 * ============================================================
 * SPRITESHEET FORMAT
 * ============================================================
 *
 * Same layout convention as standard RPG Maker character sheets:
 * frameCount columns × 4 direction rows (Down/Left/Right/Up, in that
 * row order), single file, standard character-sheet proportions.
 * Only the COLUMN COUNT varies — Walk is always 3, but a Guard or
 * Attack sheet can be however many frames actually exist for that
 * motion (1, 2, 4, whatever the art needs).
 *
 * If you need a genuinely different file layout later (e.g. separate
 * files per direction), only ABS_SpriteLayer.js's body-loading step
 * needs to change — this config file's shape stays the same.
 *
 * ============================================================
 * TESTING WITHOUT REAL ART YET
 * ============================================================
 *
 * To verify the wiring works before commissioning real Guard/Attack
 * art: copy the actor's existing walk character sheet, rename it
 * (e.g. Actor1_Guard.png), and register it with frameCount matching
 * the ORIGINAL walk sheet (usually 3). You'll see the identical walk
 * frames play during Guard — proves the pose-switching pipeline is
 * wired correctly, with zero new art required. Swap in the real
 * Guard sheet later; nothing else needs to change.
 *
 * ============================================================
 * WHEN POSES ACTUALLY ACTIVATE
 * ============================================================
 *
 * Guard: shown whenever ABS_Battle.js reports an active guard state
 * ('just' or 'held').
 *
 * Attack: shown for the first 12 frames after an attack fires (see
 * ATTACK_POSE_FRAMES in ABS_SpriteLayer.js). This is deliberately
 * SHORTER than the attack cooldown — cooldown is a balance value
 * ("how soon can you swing again"), not an animation length. The two
 * are kept separate so retuning combat pacing doesn't silently change
 * how long the attack animation lingers.
 *
 * Priority: Guard beats Attack. If the player starts guarding during
 * an attack's recovery frames, the guard stance shows immediately —
 * a deliberate held stance should visually win over the tail of a
 * previous swing.
 *
 * Neither needs configuration here beyond registering the sheet.
 *
 * ============================================================
 * DEBUG
 * ============================================================
 *
 *   SpriteLayer.Debug.dump()
 *     Lists every registered Body Motion alongside the current cache.
 *
 *   SpriteLayer.Debug.inspectActor($gameParty.leader())
 *     Shows, for a specific actor, what each pose currently resolves
 *     to (including fallback) and whether it's cached yet.
 *
 * ============================================================
 */

'use strict';

if (typeof SpriteLayer === 'undefined') {
  throw new Error('BodyMotions.js requires ABS_SpriteLayer.js to be loaded first.');
}

//=============================================================================
// BODY MOTION REGISTRATIONS
//=============================================================================
// Add one registerBodyMotion call per (actor, pose) that needs a
// dedicated spritesheet. Actor IDs are RPG Maker database Actor IDs
// (Actors tab), not Weapon/Class IDs.
//
// Uncomment and adjust as real art becomes available. Anything left
// unregistered simply falls back to the walk body — safe to leave
// commented out indefinitely.
//=============================================================================

// SpriteLayer.registerBodyMotion(1, 'guard', {
//   characterName: 'Actor1_Guard',
//   characterIndex: 0,
//   frameCount: 2,
// });

// SpriteLayer.registerBodyMotion(1, 'attack', {
//   characterName: 'Actor1_Attack',
//   characterIndex: 0,
//   frameCount: 4,
// });

//=============================================================================
console.log('[BodyMotions] Configuration loaded.');

