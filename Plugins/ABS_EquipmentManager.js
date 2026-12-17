//=============================================================================
// ABS_EquipmentManager.js
//=============================================================================
/*:
 * @target MZ
 * @plugindesc [ABS] Equipment Manager — Low-level hand socket access.
 * Right/Left Hand (anatomical) and Primary/Support Hand (role-based,
 * derived from Dominant Hand). Depends on ABS_Core.
 * @author Claude (Anthropic AI)
 *
 * @help
 * ============================================================
 * ABS_EquipmentManager — Hand Socket Layer
 * ============================================================
 *
 * Foundation layer for the Dual-Wield-as-universal-hand-sockets
 * architecture (see Equipment_system.md / Combat_Equipment_Schema
 * for the full design). Every playable actor's class should have
 * the Dual Wield trait enabled, giving two native Weapon slots
 * that this plugin interprets as Right Hand / Left Hand.
 *
 * Every hand-held item — swords, axes, shields, torches, spellbooks,
 * orbs — lives in the Weapons database. Armor is reserved for body
 * equipment only (helmet, chest, gloves, boots, accessories).
 *
 * ============================================================
 * THE ONE HARD RULE
 * ============================================================
 *   NEVER use actor.weapons() for gameplay logic. It filters out
 *   empty slots, which destroys positional (Right/Left) mapping.
 *   If Right Hand is empty and Left Hand holds a sword,
 *   actor.weapons()[0] silently returns the LEFT hand's sword
 *   while looking like it's reading the Right.
 *
 *   Always go through this plugin's API instead of touching
 *   actor.equips() or actor.weapons() directly.
 *
 * ============================================================
 * ANATOMICAL vs. ROLE-BASED — use the right one
 * ============================================================
 *   Right Hand / Left Hand
 *     Fixed anatomical socket positions. Slot 0 = Right, Slot 1 =
 *     Left. Never change. Use these for anything VISUAL (sprite
 *     layering, animation) — a sword drawn in a character's right
 *     hand needs to render in the right-hand socket regardless of
 *     which hand happens to be dominant.
 *
 *   Primary Hand / Support Hand
 *     Role-based, derived from the actor's Dominant Hand. Use these
 *     for anything MECHANICAL (damage, accuracy, stamina cost,
 *     Break Bonus, Guard Break) — a weapon in the dominant hand
 *     behaves as the primary weapon regardless of whether that's
 *     physically Right or Left.
 *
 * ============================================================
 * NOTETAGS — ACTORS
 * ============================================================
 *   <dominantHand: right>   (default if omitted)
 *   <dominantHand: left>
 *   Fixed per character — read once, no runtime mutation expected.
 *
 * ============================================================
 */

'use strict';

if (typeof ABS === 'undefined') {
  throw new Error('ABS_EquipmentManager.js requires ABS_Core.js to be loaded first.');
}

ABS.registerPlugin('ABS_EquipmentManager', '1.0.0', ['ABS_Core']);

//=============================================================================
// ABS.EquipmentManager namespace
//=============================================================================
ABS.EquipmentManager = (() => {

  //===========================================================================
  // CONSTANTS
  //===========================================================================
  // Fixed slot indices. With the Dual Wield trait active on an actor's
  // class, RPG Maker MZ's Game_Actor.equipSlots() forces BOTH slot 0 and
  // slot 1 to Weapon type — these become our two hand sockets. Armor
  // slots (Head, Body, etc.) follow at index 2+, untouched by this plugin.
  const RIGHT_HAND_SLOT = 0;
  const LEFT_HAND_SLOT  = 1;

  //===========================================================================
  // RAW SLOT ACCESS
  //===========================================================================

  /**
   * Positional slot read. Returns null for an empty slot, never filters.
   * This is the only place in the codebase that should read
   * actor.equips() directly for hand-socket purposes — everything else
   * should call through this API.
   * @param {Game_Actor} actor
   * @param {number} index
   * @returns {Game_Item|null}
   */
  function _slot(actor, index) {
    if (!actor || typeof actor.equips !== 'function') return null;
    const equips = actor.equips();
    return equips[index] ?? null;
  }

  /**
   * @param {Game_Actor} actor
   * @returns {Game_Item|null} whatever occupies the Right Hand socket
   */
  function getRightHand(actor) {
    return _slot(actor, RIGHT_HAND_SLOT);
  }

  /**
   * @param {Game_Actor} actor
   * @returns {Game_Item|null} whatever occupies the Left Hand socket
   */
  function getLeftHand(actor) {
    return _slot(actor, LEFT_HAND_SLOT);
  }

  //===========================================================================
  // DOMINANT HAND
  //===========================================================================

  /**
   * Fixed per-actor identity trait, read from the actor's database note
   * field. Defaults to 'right' if the notetag is absent.
   * @param {Game_Actor} actor
   * @returns {'right'|'left'}
   */
  function getDominantHand(actor) {
    if (!actor || typeof actor.actor !== 'function') return 'right';
    const dataActor = actor.actor();
    if (!dataActor) return 'right';
    const raw = ABS.Notetag.getString(dataActor, 'dominantHand', 'right');
    return raw.toLowerCase() === 'left' ? 'left' : 'right';
  }

  //===========================================================================
  // ROLE-BASED ACCESS (Primary / Support)
  //===========================================================================

  /**
   * @param {Game_Actor} actor
   * @returns {Game_Item|null} whatever occupies the dominant (Primary) hand
   */
  function getPrimaryHand(actor) {
    return getDominantHand(actor) === 'right' ? getRightHand(actor) : getLeftHand(actor);
  }

  /**
   * @param {Game_Actor} actor
   * @returns {Game_Item|null} whatever occupies the non-dominant (Support) hand
   */
  function getSupportHand(actor) {
    return getDominantHand(actor) === 'right' ? getLeftHand(actor) : getRightHand(actor);
  }

  /**
   * @param {Game_Actor} actor
   * @returns {'right'|'left'} which physical hand is currently Primary
   */
  function getPrimaryHandSide(actor) {
    return getDominantHand(actor);
  }

  /**
   * @param {Game_Actor} actor
   * @returns {'right'|'left'} which physical hand is currently Support
   */
  function getSupportHandSide(actor) {
    return getDominantHand(actor) === 'right' ? 'left' : 'right';
  }

  //===========================================================================
  // QUERIES
  //===========================================================================

  /**
   * @param {Game_Actor} actor
   * @param {'right'|'left'} side
   * @returns {boolean}
   */
  function isHandEmpty(actor, side) {
    if (side === 'right') return getRightHand(actor) === null;
    if (side === 'left')  return getLeftHand(actor)  === null;
    return true;
  }

  //===========================================================================
  // PUBLIC API
  //===========================================================================
  return {
    // Anatomical (use for anything visual)
    getRightHand,
    getLeftHand,

    // Role-based (use for anything mechanical)
    getDominantHand,
    getPrimaryHand,
    getSupportHand,
    getPrimaryHandSide,
    getSupportHandSide,

    // Queries
    isHandEmpty,

    // Constants (exposed for tests/debug)
    RIGHT_HAND_SLOT,
    LEFT_HAND_SLOT,
  };

})();

//=============================================================================
// Confirm load
//=============================================================================
console.log('[ABS] EquipmentManager v1.0.0 loaded.');

