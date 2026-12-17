//=============================================================================
// ABS_CombatResolver.js
//=============================================================================
/*:
 * @target MZ
 * @plugindesc [ABS] Combat Resolver — resolves equipment + grip into a
 * cached Combat Profile (Combat Style, hand assignment, guard behavior,
 * available skill trees). Combat-mechanical state ONLY — no presentation
 * concerns. Depends on ABS_Core, ABS_EquipmentManager, ABS_Character.
 * @author Claude (Anthropic AI)
 *
 * @help
 * ============================================================
 * ABS_CombatResolver — Combat Style Layer
 * ============================================================
 *
 * Answers exactly the gameplay questions Combat Resolver owns per the
 * locked schema: What is my Combat Style? What is my Grip Type? Which
 * hand is Primary? Which item is Primary? Which skill trees are
 * available? What guard behavior should be used?
 *
 * Nothing about presentation (animation, pose, socket layout) lives
 * here — that's Animation Resolver's job, consuming this plugin's
 * output as one of its inputs.
 *
 * ============================================================
 * NOTETAGS — WEAPONS
 * ============================================================
 *   <weaponCategory: sword|axe|spear|shield|torch|...>
 *     Distinct from <weaponType: slash|pierce|blunt> (damage type,
 *     see ABS_Character.js). weaponCategory drives Combat Style
 *     resolution; weaponType drives damage mechanics. Independent axes.
 *     Defaults to 'unknown' if absent — Tier 3 fallback (below) still
 *     resolves this safely.
 *
 * ============================================================
 * COMBAT STYLE TABLE — data-driven, see CombatStyles.js
 * ============================================================
 *   Load your style table via:
 *     ABS.CombatResolver.loadStyleTable([
 *       { primaryType, supportType, grip, style, guardBehavior, skillTrees },
 *       ...
 *     ])
 *   Exactly one row per explicit (primaryType, supportType, grip)
 *   combination you want a NAMED style for. Everything else falls
 *   through the tiered fallback chain below.
 *
 * ============================================================
 * FALLBACK CHAIN — every combination always resolves
 * ============================================================
 *   Tier 1 — Exact match: (primaryType, supportType, grip) found in
 *            the table → use that row directly.
 *   Tier 2 — Weapon-type generic: primaryType has ANY entries in the
 *            table, but not this exact combo → falls back to
 *            '<PRIMARYTYPE>_GENERIC' (e.g. 'POLEARM_GENERIC').
 *   Tier 3 — Grip-only generic: primaryType has no entries at all →
 *            falls back purely on gripType ('ONE_HAND_GENERIC' /
 *            'TWO_HAND_GENERIC' / 'DUAL_WIELD_GENERIC' / 'UNARMED').
 *   Tier 3 is exhaustive by construction — this never fails to resolve.
 *   Tier 2/3 fallbacks log in debug mode only (ABS.Debug.enabled = true).
 *
 * ============================================================
 * CACHING
 * ============================================================
 *   Combat Profile is cached per actor, keyed by
 *   (primaryItemId, supportItemId, gripType). Rebuilds automatically
 *   whenever any of those three inputs change — no manual invalidation
 *   hooks needed; equip changes and grip toggles are both naturally
 *   reflected in the key on the next read.
 *
 * ============================================================
 * EVENTS EMITTED (ABS.emit)
 * ============================================================
 *   'combat:profileChanged' (actor, newProfile, oldProfile)
 *       Fired when getCombatProfile() rebuilds due to a changed key.
 * ============================================================
 */

'use strict';

if (typeof ABS === 'undefined') {
  throw new Error('ABS_CombatResolver.js requires ABS_Core.js to be loaded first.');
}
if (!ABS.EquipmentManager) {
  throw new Error('ABS_CombatResolver.js requires ABS_EquipmentManager.js to be loaded first.');
}
if (!ABS.Character) {
  throw new Error('ABS_CombatResolver.js requires ABS_Character.js to be loaded first.');
}

ABS.registerPlugin('ABS_CombatResolver', '1.0.0', ['ABS_Core', 'ABS_EquipmentManager', 'ABS_Character']);

//=============================================================================
// ABS.CombatResolver namespace
//=============================================================================
ABS.CombatResolver = (() => {

  //===========================================================================
  // COMBAT STYLE TABLE
  //===========================================================================
  let _styleTable = [];

  /**
   * Load the Combat Style mapping table. Call once from CombatStyles.js.
   * Each row: { primaryType, supportType, grip, style, guardBehavior, skillTrees }
   * @param {Array<Object>} table
   */
  function loadStyleTable(table) {
    _styleTable = Array.isArray(table) ? table : [];
    ABS.Debug.log('CombatResolver', `Style table loaded: ${_styleTable.length} rows.`);
  }

  //===========================================================================
  // WEAPON CATEGORY
  //===========================================================================

  /**
   * @param {Game_Item|null} item
   * @returns {string} 'empty' if no item, else the <weaponCategory> tag
   *                    value (defaults to 'unknown' if untagged)
   */
  function getWeaponCategory(item) {
    if (!item) return 'empty';
    return ABS.Notetag.getString(item, 'weaponCategory', 'unknown');
  }

  //===========================================================================
  // FALLBACK CHAIN
  //===========================================================================

  function _findExactMatch(primaryType, supportType, grip) {
    return _styleTable.find(row =>
      row.primaryType === primaryType &&
      row.supportType === supportType &&
      row.grip === grip
    ) ?? null;
  }

  function _hasAnyEntriesFor(primaryType) {
    return _styleTable.some(row => row.primaryType === primaryType);
  }

  /**
   * Resolve a Combat Style (+ its associated guardBehavior/skillTrees)
   * from primary/support weapon categories and grip type. Always
   * returns a usable result — never fails to resolve.
   * @param {string} primaryType
   * @param {string} supportType
   * @param {string} grip - GripType ('UNARMED'|'ONE_HAND'|'TWO_HAND'|'DUAL_WIELD')
   * @returns {{ style: string, guardBehavior: string, skillTrees: string[] }}
   */
  function resolveCombatStyle(primaryType, supportType, grip) {
    // Tier 1 — exact match
    const exact = _findExactMatch(primaryType, supportType, grip);
    if (exact) {
      return {
        style: exact.style,
        guardBehavior: exact.guardBehavior ?? 'DEFAULT',
        skillTrees: exact.skillTrees ?? [],
      };
    }

    // Tier 2 — weapon-type generic (primaryType has SOME entries, just not this combo)
    if (_hasAnyEntriesFor(primaryType)) {
      const style = `${primaryType.toUpperCase()}_GENERIC`;
      ABS.Debug.log('CombatResolver',
        `Tier 2 fallback: (${primaryType}, ${supportType}, ${grip}) -> ${style}`);
      return { style, guardBehavior: 'DEFAULT', skillTrees: [] };
    }

    // Tier 3 — grip-only generic (exhaustive; GripType is a small closed enum)
    const style = grip === 'UNARMED' ? 'UNARMED' : `${grip}_GENERIC`;
    ABS.Debug.log('CombatResolver',
      `Tier 3 fallback: (${primaryType}, ${supportType}, ${grip}) -> ${style}`);
    return { style, guardBehavior: 'DEFAULT', skillTrees: [] };
  }

  //===========================================================================
  // COMBAT PROFILE — cached
  //===========================================================================
  const _profileCache = new Map(); // actorId -> { key, profile }

  function _buildCacheKey(actor) {
    const primary = ABS.EquipmentManager.getPrimaryHand(actor);
    const support = ABS.EquipmentManager.getSupportHand(actor);
    const grip    = ABS.Character.getGripType(actor);
    return `${primary?.id ?? 'none'}_${support?.id ?? 'none'}_${grip}`;
  }

  function _buildCombatProfile(actor) {
    const primaryItem = ABS.EquipmentManager.getPrimaryHand(actor);
    const supportItem = ABS.EquipmentManager.getSupportHand(actor);

    const primaryType = getWeaponCategory(primaryItem);
    const supportType = getWeaponCategory(supportItem);
    const gripType     = ABS.Character.getGripType(actor);

    const resolved = resolveCombatStyle(primaryType, supportType, gripType);

    return {
      combatStyle: resolved.style,
      gripType:    gripType,

      dominantHand:    ABS.EquipmentManager.getDominantHand(actor),
      primaryHandSide: ABS.EquipmentManager.getPrimaryHandSide(actor),
      supportHandSide: ABS.EquipmentManager.getSupportHandSide(actor),
      primaryItem:     primaryItem,
      supportItem:     supportItem,

      guardBehavior: resolved.guardBehavior,
      skillTrees:    resolved.skillTrees,
    };
  }

  /**
   * Get the actor's current Combat Profile. Cached; rebuilds
   * automatically when primary/support item or grip type changes.
   * @param {Game_Actor} actor
   * @returns {Object} CombatProfile
   */
  function getCombatProfile(actor) {
    if (!actor || typeof actor.actorId !== 'function') return null;

    const key    = _buildCacheKey(actor);
    const cached = _profileCache.get(actor.actorId());

    if (cached && cached.key === key) return cached.profile;

    const oldProfile = cached?.profile ?? null;
    const newProfile = _buildCombatProfile(actor);
    _profileCache.set(actor.actorId(), { key, profile: newProfile });

    ABS.emit('combat:profileChanged', actor, newProfile, oldProfile);
    return newProfile;
  }

  /**
   * Force-clear the cached profile for an actor (rarely needed — the
   * lazy key comparison handles normal equip/grip changes automatically).
   * @param {Game_Actor} actor
   */
  function invalidate(actor) {
    if (!actor || typeof actor.actorId !== 'function') return;
    _profileCache.delete(actor.actorId());
  }

  /** Clear the entire cache (e.g. on new game / load). */
  function clearAll() {
    _profileCache.clear();
  }

  //===========================================================================
  // SAVE / LOAD — grip state persistence is handled by ABS_Character.js;
  // this cache is purely derived/computed data and does not need its own
  // save slot (it rebuilds correctly from equipment + grip state on load).
  //===========================================================================

  //===========================================================================
  // PUBLIC API
  //===========================================================================
  return {
    loadStyleTable,
    getWeaponCategory,
    resolveCombatStyle,
    getCombatProfile,
    invalidate,
    clearAll,
  };

})();

//=============================================================================
// Confirm load
//=============================================================================
console.log('[ABS] CombatResolver v1.0.0 loaded.');

