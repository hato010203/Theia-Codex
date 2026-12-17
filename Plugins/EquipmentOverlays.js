//=============================================================================
// EquipmentOverlays.js
//=============================================================================
/*:
 * @target MZ
 * @plugindesc Equipment overlay configuration table.
 * Load AFTER ABS_SpriteLayer.js.
 * @author Claude (Anthropic AI)
 *
 * @help
 * ============================================================
 * EquipmentOverlays — Centralized Equipment Configuration
 * ============================================================
 *
 * This file is the single source of truth for all equipment
 * visual overlays. Add a new weapon or shield here and it
 * will automatically be picked up by ABS_SpriteLayer.
 *
 * No RPG Maker notetags required for sprite rendering (a
 * SEPARATE <weaponCategory: ...> notetag exists for Combat
 * Style resolution — see ABS_CombatResolver.js — that's a
 * different, independent system from this one).
 *
 * ============================================================
 * IMPORTANT: Shields live in the WEAPONS database now
 * ============================================================
 *
 * Under the hand-socket architecture (see Equipment_system.md),
 * every hand-held item — including Shields — is a Weapons
 * database entry. Every actor has the Dual Wield trait enabled,
 * giving two native Weapon slots interpreted as Right Hand /
 * Left Hand. There is no more "Armor: Shield" category.
 *
 * Both the `weapons:` and `shields:` sections below are keyed
 * by WEAPON database ID. The split between them is purely
 * organizational — it just auto-fills a sensible default
 * assetFolder ('weapon' vs 'shield') so you don't have to repeat
 * it on every entry. Registration itself is flat: any item you
 * register can be equipped into EITHER hand and will render
 * correctly — a Shield equipped into the Right Hand (a
 * left-handed character's choice, dual shields, etc.) resolves
 * exactly the same way as a Sword would.
 *
 * ============================================================
 * HOW TO ADD A NEW WEAPON
 * ============================================================
 *
 * 1. Add the weapon's PNG to:  img/equipment/weapons/
 * 2. Note the weapon's ID in the RPG Maker database (Weapons tab)
 * 3. Add an entry to the weapons table below:
 *
 *   weapons: {
 *     7: {
 *       mode: SpriteLayer.OverlayMode.SINGLE,
 *       image: 'MyWeapon',        // img/equipment/weapons/MyWeapon.png
 *     }
 *   }
 *
 * ============================================================
 * HOW TO ADD A NEW SHIELD
 * ============================================================
 *
 * 1. Add front and back PNGs to: img/equipment/shields/
 * 2. Note the shield's ID in the RPG Maker database — the
 *    WEAPONS tab now, not Armors (see note above)
 * 3. Add an entry to the shields table below:
 *
 *   shields: {
 *     3: {
 *       mode: SpriteLayer.OverlayMode.FRONT_BACK,
 *       frontImage: 'MyShield_Front',  // img/equipment/shields/MyShield_Front.png
 *       backImage:  'MyShield_Back',   // img/equipment/shields/MyShield_Back.png
 *     }
 *   }
 *
 * ============================================================
 * DIRECTION MAPPING (FRONT_BACK)
 * ============================================================
 *
 *   This is about which physical hand a shield is CURRENTLY in,
 *   resolved dynamically via EquipmentManager — not a fixed
 *   assumption baked into the item. When a shield is equipped in
 *   the Left Hand:
 *     DOWN  → frontImage
 *     LEFT  → frontImage
 *     UP    → backImage
 *     RIGHT → backImage
 *   When equipped in the Right Hand instead, the same front/back
 *   logic simply applies to that socket's rendering instead —
 *   you don't need separate definitions per hand.
 *
 * ============================================================
 * OPTIONAL: OFFSETS
 * ============================================================
 *
 * Each entry supports per-direction pixel offsets if the
 * overlay image doesn't align perfectly with the body:
 *
 *   {
 *     mode: SpriteLayer.OverlayMode.SINGLE,
 *     image: 'Axe',
 *     offsetDownX:  2,  offsetDownY:  0,
 *     offsetLeftX: -1,  offsetLeftY:  0,
 *     offsetRightX: 1,  offsetRightY: 0,
 *     offsetUpX:    0,  offsetUpY:   -2,
 *   }
 *
 * All offsets default to 0 if not specified.
 *
 * ============================================================
 * OPTIONAL: EXPLICIT assetFolder OVERRIDE
 * ============================================================
 *
 * The weapons:/shields: section an entry lives in auto-fills a
 * default assetFolder. If some future item needs its art pulled
 * from a different folder regardless of section (rare), set it
 * explicitly and it wins over the section default:
 *
 *   weapons: {
 *     9: {
 *       assetFolder: 'shield',  // overrides the 'weapon' default
 *       mode: SpriteLayer.OverlayMode.FRONT_BACK,
 *       frontImage: 'Buckler_Front',
 *       backImage:  'Buckler_Back',
 *     }
 *   }
 *
 * ============================================================
 * FUTURE PROPERTIES (not yet implemented)
 * ============================================================
 *
 * The config table is designed to accept additional properties
 * as the system expands. Planned additions:
 *
 *   hideFrontArm: true     — hide the body's front arm layer
 *                            (for two-handed weapons)
 *   tint: [r, g, b, a]    — color tint for the overlay
 *   socket: 'rightHand'   — attachment point definition
 *
 * Adding these later will not break existing entries.
 *
 * ============================================================
 * FOLDER STRUCTURE
 * ============================================================
 *
 *   img/
 *   └ equipment/
 *       ├ weapons/     ← weapon overlay PNGs
 *       └ shields/     ← shield overlay PNGs (front + back)
 *
 * ============================================================
 */

'use strict';

if (typeof SpriteLayer === 'undefined') {
  throw new Error('EquipmentOverlays.js requires ABS_SpriteLayer.js to be loaded first.');
}

//=============================================================================
// EQUIPMENT OVERLAY CONFIGURATION TABLE
//=============================================================================
// Both sections are keyed by WEAPON database ID. See help text above for
// why Shields live here now instead of a separate Armors category.
//
// Add new entries here as you expand your equipment roster.
// No other file needs to change.
//=============================================================================

SpriteLayer.loadOverlayConfig({

  //===========================================================================
  // WEAPONS
  // mode: SpriteLayer.OverlayMode.SINGLE
  // image: filename in img/equipment/weapons/ (no extension)
  //===========================================================================
  weapons: {

    1: {
      mode:  SpriteLayer.OverlayMode.SINGLE,
      image: 'Axe',
      offsetDownX: 120, offsetDownY: 140,   // uncomment to adjust position
      offsetLeftX: 120, offsetLeftY: 140,
      offsetRightX: 120, offsetRightY: 140,
      offsetUpX: 120, offsetUpY: 140,
        frameOffsets: {
          walk: {
            right: [ {x:30,y:30,angle:0}, {x:33,y:28,angle:10}, {x:27,y:32,angle:-10} ],  // 프레임 0,1,2 //
            down:  [ {x:30,y:30,angle:0}, {x:33,y:28,angle:10}, {x:27,y:32,angle:-10} ],
            left:  [ {x:30,y:30,angle:0}, {x:33,y:28,angle:10}, {x:27,y:32,angle:-10} ],
            up:    [ {x:30,y:30,angle:0}, {x:33,y:28,angle:10}, {x:27,y:32,angle:-10} ],
          }
        },
    },
    // 2: {
    //   mode:  SpriteLayer.OverlayMode.SINGLE,
    //   image: 'Sword',
    // },

    // 3: {
    //   mode:  SpriteLayer.OverlayMode.SINGLE,
    //   image: 'Spear',
    // },

  },

  //===========================================================================
  // SHIELDS
  // mode: SpriteLayer.OverlayMode.FRONT_BACK
  // frontImage: shown when facing DOWN or LEFT
  // backImage:  shown when facing UP or RIGHT
  // Both files in img/equipment/shields/ (no extension)
  //
  // Item IDs here are WEAPONS database IDs (see help text) — pick
  // whatever ID you assign your Shield item in the Weapons tab, this
  // is no longer the Armors tab.
  //===========================================================================
  shields: {

    2: {
      mode:       SpriteLayer.OverlayMode.FRONT_BACK,
      frontImage: 'Shield_Front',
      backImage:  'Shield_Back',
      offsetDownX: 10, offsetDownY: 20,   // uncomment to adjust position
      offsetLeftX: 10, offsetLeftY: 20,
      offsetRightX: 10, offsetRightY: 20,
      offsetUpX: 10, offsetUpY: 20,
    },

    // 4: {
    //   mode:       SpriteLayer.OverlayMode.FRONT_BACK,
    //   frontImage: 'TowerShield_Front',
    //   backImage:  'TowerShield_Back',
    // },

  },

});

//=============================================================================
console.log('[EquipmentOverlays] Configuration loaded.');

