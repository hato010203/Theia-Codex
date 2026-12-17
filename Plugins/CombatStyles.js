//=============================================================================
// CombatStyles.js
//=============================================================================
/*:
 * @target MZ
 * @plugindesc Combat Style mapping table. Load AFTER ABS_CombatResolver.js.
 * @author Claude (Anthropic AI)
 *
 * @help
 * ============================================================
 * CombatStyles — Combat Style Configuration Table
 * ============================================================
 *
 * This file is the single source of truth for how equipment
 * combinations resolve into named Combat Styles. Add a new row
 * here whenever you want a specific (primary weapon category,
 * support weapon category, grip) combination to have its own
 * named style instead of falling back to a generic one.
 *
 * ============================================================
 * HOW TO ADD A NEW STYLE
 * ============================================================
 *
 * 1. Tag the relevant weapons with <weaponCategory: yourCategory>
 *    in their database Note field.
 * 2. Add a row below:
 *
 *   {
 *     primaryType: 'axe', supportType: 'shield', grip: 'ONE_HAND',
 *     style: 'SHIELD_FIGHTER',
 *     guardBehavior: 'HEAVY_BLOCK',
 *     skillTrees: ['KNIGHT_CORE', 'SHIELD_CORE'],
 *   }
 *
 * Combinations you DON'T list here still work — they resolve
 * through the tiered fallback chain (see ABS_CombatResolver.js
 * help text) instead of erroring.
 *
 * ============================================================
 * FIELD REFERENCE
 * ============================================================
 *
 *   primaryType    weaponCategory of the Primary hand item
 *                  ('empty' if the Primary hand is empty)
 *   supportType    weaponCategory of the Support hand item
 *                  ('empty' if the Support hand is empty)
 *   grip           'UNARMED' | 'ONE_HAND' | 'TWO_HAND' | 'DUAL_WIELD'
 *   style          hand-agnostic style identifier (your choice of name)
 *   guardBehavior  mechanical guard identifier — feeds the existing
 *                  Just Guard / Held Guard system in ABS_Battle.js
 *   skillTrees     array of tree keys CURRENTLY AVAILABLE for point
 *                  investment given this style (NOT the actor's
 *                  permanently learned progress — see schema §5a)
 *
 * ============================================================
 */

'use strict';

if (typeof ABS === 'undefined' || !ABS.CombatResolver) {
  throw new Error('CombatStyles.js requires ABS_CombatResolver.js to be loaded first.');
}

//=============================================================================
// COMBAT STYLE MAPPING TABLE
//=============================================================================

ABS.CombatResolver.loadStyleTable([

  //===========================================================================
  // ONE-HAND, empty support
  //===========================================================================
  {
    primaryType: 'sword', supportType: 'empty', grip: 'ONE_HAND',
    style: 'FENCER',
    guardBehavior: 'LIGHT_PARRY',
    skillTrees: ['FENCER_CORE'],
  },

  // {
  //   primaryType: 'axe', supportType: 'empty', grip: 'ONE_HAND',
  //   style: 'DUELIST',
  //   guardBehavior: 'LIGHT_PARRY',
  //   skillTrees: ['DUELIST_CORE'],
  // },

  //===========================================================================
  // ONE-HAND + Shield
  //===========================================================================
  // NOTE: a Shield in the Support hand still means BOTH hands are
  // occupied — getGripType() classifies this as DUAL_WIELD (occupancy-
  // based, not weapon-category-based). Do not write these rows as
  // ONE_HAND; that grip value only applies when the Support hand is
  // genuinely empty.
  {
    primaryType: 'sword', supportType: 'shield', grip: 'DUAL_WIELD',
    style: 'SHIELD_FIGHTER',
    guardBehavior: 'HEAVY_BLOCK',
    skillTrees: ['KNIGHT_CORE', 'SHIELD_CORE'],
  },

  {
    primaryType: 'axe', supportType: 'shield', grip: 'DUAL_WIELD',
    style: 'SHIELD_FIGHTER', // same style, different weapon — this is the point
    guardBehavior: 'HEAVY_BLOCK',
    skillTrees: ['GUARDIAN_CORE', 'SHIELD_CORE'],
  },

  //===========================================================================
  // DUAL WIELD
  //===========================================================================
  {
    primaryType: 'axe', supportType: 'axe', grip: 'DUAL_WIELD',
    style: 'DUAL_AXE',
    guardBehavior: 'LIGHT_PARRY',
    skillTrees: ['DUAL_WIELD_CORE'],
  },

  // {
  //   primaryType: 'sword', supportType: 'sword', grip: 'DUAL_WIELD',
  //   style: 'DUAL_BLADE',
  //   guardBehavior: 'LIGHT_PARRY',
  //   skillTrees: ['DUAL_WIELD_CORE'],
  // },

  //===========================================================================
  // TWO-HAND
  //===========================================================================
  {
    primaryType: 'greatsword', supportType: 'empty', grip: 'TWO_HAND',
    style: 'GREATSWORD',
    guardBehavior: 'HEAVY_PARRY',
    skillTrees: ['GREATSWORD_CORE'],
  },

  //===========================================================================
  // UNARMED
  //===========================================================================
  {
    primaryType: 'empty', supportType: 'empty', grip: 'UNARMED',
    style: 'UNARMED',
    guardBehavior: 'NONE',
    skillTrees: [],
  },

]);

//=============================================================================
console.log('[CombatStyles] Configuration loaded.');

