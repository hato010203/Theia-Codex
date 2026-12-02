//=============================================================================
// ABS_AI.js
//=============================================================================
/*:
 * @target MZ
 * @plugindesc [ABS] AI — Enemy behavior, ally AI, character swap.
 * Depends on ABS_Core, ABS_Character, ABS_Senses.
 * Load after all three.
 * @author K. June
 *
 * @help
 * ============================================================
 * ABS_AI — Autonomous Character Behavior
 * ============================================================
 *
 * This plugin controls all non-player character behavior.
 * It is the consumer of ABS_Senses — AI never reads player
 * position directly; it always queries canSense() first.
 *
 * LAW 003 in practice:
 *   Bad:  if (dist < 10) chase();
 *   Good: if (ABS.Senses.canSense(event, $gamePlayer)) chase();
 *
 * ============================================================
 * SYSTEMS OWNED
 * ============================================================
 *
 * 1. ENEMY BEHAVIOR STATE MACHINES
 *    Three hostility types, each with its own state graph.
 *
 *    AGGRESSIVE (default)
 *      idle → [canSense] → alert(!) → chase/ready/execute
 *           → [leash exceeded] → lost(...) → return → idle
 *
 *    PASSIVE
 *      idle → [attacked by player] → alert(!) → chase/attack
 *           → [leash exceeded] → lost(...) → return → idle
 *      (ignores player entirely until provoked)
 *
 *    COWARD
 *      idle → [canSense] → alert(!) → flee
 *           → [player out of range] → lost(...) → return → idle
 *
 * 2. COMBAT AI (shared by Aggressive + Passive-provoked)
 *    chase → ready (wind-up) → execute (fire projectile)
 *    Projectiles are launched via ABS.Battle.launchProjectile().
 *
 * 3. ALERT / LOST POPUPS
 *    "!" (yellow) — entity just noticed the player
 *    "..." (grey) — entity lost track of the player
 *    Rendered as floating sprites above the enemy via
 *    Spriteset_Map, identical in mechanic to damage popups.
 *
 * 4. ALLY AI (STUB)
 *    Interface defined for Xenoblade-style companions.
 *    Companions follow the active player, assist in combat,
 *    and have their own OverDrive that can be player-triggered
 *    or AI-autonomous.
 *    Full implementation: future phase.
 *
 * 5. CHARACTER SWAP (STUB)
 *    Interface for switching the active player character with
 *    a companion. Previous character becomes AI-controlled.
 *    Full implementation: future phase.
 *
 * ============================================================
 * ENEMY NOTETAGS (event comment blocks)
 * ============================================================
 *   <enemy: id, hp, atk, def>
 *   <enemy: id, hp, atk, def, chaseRange, atkCooldown>
 *   <enemy: id, hp, atk, def, chaseRange, atkCooldown, atkRange, castTime>
 *
 *   Optional on any comment line of the same event page:
 *   <hostility: aggressive|passive|coward>   (default: aggressive)
 *   <sightRange: N>    Override sight range (see ABS_Senses)
 *   <sightAngle: N>    Override sight angle
 *   <leashRange: N>    Max tiles from origin before giving up chase
 *   <ap: N>            Armor Points (see ABS_Character)
 *
 * ============================================================
 * EVENTS EMITTED (ABS.emit)
 * ============================================================
 *   'ai:stateChange'   (event, data, oldState, newState)
 *   'ai:alert'         (event, data)   — "!" just shown
 *   'ai:lost'          (event, data)   — "..." just shown
 *   'ai:provoked'      (event, data)   — passive enemy attacked
 * ============================================================
 */

'use strict';

if (typeof ABS === 'undefined') {
  throw new Error('ABS_AI.js requires ABS_Core.js to be loaded first.');
}
if (!ABS.Character) {
  throw new Error('ABS_AI.js requires ABS_Character.js to be loaded first.');
}
if (!ABS.Senses) {
  throw new Error('ABS_AI.js requires ABS_Senses.js to be loaded first.');
}

ABS.registerPlugin('ABS_AI', '1.0.0', ['ABS_Core', 'ABS_Character', 'ABS_Senses']);

//=============================================================================
// ABS.AI namespace
//=============================================================================
ABS.AI = (() => {

  //===========================================================================
  // CONSTANTS
  //===========================================================================
  const ALERT_FREEZE_FRAMES   = 45;  // freeze on "!" before acting (~0.75s)
  const LOST_FREEZE_FRAMES    = 60;  // freeze on "..." before returning (~1s)
  const DEFAULT_LEASH_RANGE   = 30;  // tiles from origin before leashing
  const DEFAULT_CHASE_RANGE   = 4;   // tiles — kept for atkRange checks
  const DEFAULT_ATK_RANGE     = 3;   // tiles — stop and wind up
  const DEFAULT_ATK_COOLDOWN  = 60;  // frames between attacks
  const DEFAULT_CAST_TIME     = 30;  // frames of wind-up before firing
  const ALERT_POPUP_LIFE      = 75;  // frames the popup sprite lives
  const STAGGER_FRAMES        = 60;  // enemy stagger from Just Guard parry

  // Alert popup colors
  const COLOR_ALERT = '#ffee00'; // yellow — noticed player
  const COLOR_LOST  = '#aaaaaa'; // grey   — lost player

  //===========================================================================
  // SECTION 1 — ENEMY DATA PARSING
  //===========================================================================
  // Parses enemy notetags from event comment blocks and stores the runtime
  // data on $gameMap._absEnemyData for backward compatibility with any
  // existing code that reads from that location.

  /**
   * Build enemy runtime data from an event's comment notetags.
   * Returns null if no <enemy: ...> tag is found.
   * @param {Game_Event} event
   * @returns {Object|null}
   */
  function parseEnemyData(event) {
    if (!event) return null;
    const comments = ABS.Notetag.allComments(event);
    if (!comments) return null;

    // Base stats: <enemy: id, hp, atk, def[, chaseRange, atkCooldown[, atkRange, castTime]]>
    const base = comments.match(
      /<enemy:\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*(\d+)\s*,\s*(\d+))?)?>/i
    );
    if (!base) return null;

    // Optional notetags (any comment line on the same page)
    const hostilityMatch = comments.match(/<hostility:\s*(aggressive|passive|coward)\s*>/i);
    const leashMatch     = comments.match(/<leashRange:\s*(\d+)\s*>/i);

    const data = {
      // Identity
      enemyId:  Number(base[1]),
      // Stats
      hp:       Number(base[2]),
      maxHp:    Number(base[2]),
      atk:      Number(base[3]),
      def:      Number(base[4]),
      // Combat timing
      chaseRange:  base[5] ? Number(base[5]) : DEFAULT_CHASE_RANGE,
      atkCooldown: base[6] ? Number(base[6]) : DEFAULT_ATK_COOLDOWN,
      atkRange:    base[7] ? Number(base[7]) : DEFAULT_ATK_RANGE,
      castTime:    base[8] ? Number(base[8]) : DEFAULT_CAST_TIME,
      // Behavior
      hostility:   hostilityMatch ? hostilityMatch[1].toLowerCase() : 'aggressive',
      leashRange:  leashMatch     ? Number(leashMatch[1]) : DEFAULT_LEASH_RANGE,
      // Origin (home tile for leash / return behavior)
      originX: event.x,
      originY: event.y,
      // --- Runtime state ---
      aiState:              'idle',
      alertTimer:           0,
      lostTimer:            0,
      atkTimer:             0,
      castTimer:            0,
      staggerTimer:         0,
      wasAttackedByPlayer:  false,
    };

    return data;
  }

  /**
   * Get or lazily create the enemy runtime data for an event.
   * Reads from $gameMap._absEnemyData (backward compatible).
   * @param {Game_Event} event
   * @returns {Object|null}
   */
  function getEnemyData(event) {
    if (!event || !$gameMap) return null;
    if (!$gameMap._absEnemyData) $gameMap._absEnemyData = {};

    const id = event.eventId();
    if ($gameMap._absEnemyData[id] === undefined) {
      $gameMap._absEnemyData[id] = parseEnemyData(event);
    }
    return $gameMap._absEnemyData[id];
  }

  /**
   * Mark an enemy as provoked by the player (passive hostility).
   * Called by ABS_Battle when the player's attack hits this enemy.
   * @param {Game_Event} event
   */
  function provokeEnemy(event) {
    const data = getEnemyData(event);
    if (!data || data.hp <= 0) return;

    if (data.hostility === 'passive' && !data.wasAttackedByPlayer) {
      data.wasAttackedByPlayer = true;
      ABS.emit('ai:provoked', event, data);
    }

    // Aggressive enemy hit while idle: alert immediately regardless of sight
    if (data.hostility === 'aggressive' && data.aiState === 'idle') {
      _enterAlert(event, data);
    }
  }

  //===========================================================================
  // SECTION 2 — MOVEMENT HELPERS
  //===========================================================================

  /**
   * Move an event one step toward a specific tile position.
   * Game_Character only has moveTowardCharacter/Player — this fills the gap.
   * @param {Game_Event} event
   * @param {number} tx  target X tile
   * @param {number} ty  target Y tile
   */
  function moveTowardPoint(event, tx, ty) {
    const dx = tx - event.x;
    const dy = ty - event.y;
    if (dx === 0 && dy === 0) return;

    if (Math.abs(dx) > Math.abs(dy)) {
      event.moveStraight(dx > 0 ? 6 : 4);
      if (!event.isMovementSucceeded()) {
        event.moveStraight(dy > 0 ? 2 : 8);
      }
    } else {
      event.moveStraight(dy > 0 ? 2 : 8);
      if (!event.isMovementSucceeded()) {
        event.moveStraight(dx > 0 ? 6 : 4);
      }
    }
  }

  /**
   * Manhattan distance from an event to its origin tile.
   */
  function distToOrigin(event, data) {
    return ABS.Math2.manhattanDist(event.x, event.y, data.originX, data.originY);
  }

  /**
   * Manhattan distance from an event to the player.
   */
  function distToPlayer(event) {
    return ABS.Math2.manhattanDist(event.x, event.y, $gamePlayer.x, $gamePlayer.y);
  }

  /**
   * Is the player within the enemy's leash range (measured from origin)?
   */
  function isPlayerWithinLeash(data) {
    return ABS.Math2.manhattanDist(
      $gamePlayer.x, $gamePlayer.y,
      data.originX,  data.originY
    ) <= data.leashRange;
  }

  //===========================================================================
  // SECTION 3 — ALERT / LOST POPUPS
  //===========================================================================
  // Floating text sprites above enemies. Uses the same popup infrastructure
  // as damage numbers (Spriteset_Map._absPopups) but with different styling.

  function _showPopup(event, text, color) {
    // Only attempt if Scene_Map's spriteset is available
    const scene = SceneManager._scene;
    if (!scene?._spriteset) return;
    scene._spriteset.createAbsAIPopup(event, text, color);
  }

  // Extend Spriteset_Map to add the AI popup creator.
  // This method is safe to call multiple times (each call creates one popup).
  if (!Spriteset_Map.prototype.createAbsAIPopup) {
    Spriteset_Map.prototype.createAbsAIPopup = function (event, text, color) {
      const isAlert = text === '!';
      const w = isAlert ? 48 : 80;
      const h = 40;

      const sprite = new Sprite(new Bitmap(w, h));
      sprite.bitmap.fontSize     = isAlert ? 28 : 16;
      sprite.bitmap.fontBold     = isAlert;
      sprite.bitmap.textColor    = color;
      sprite.bitmap.outlineColor = 'rgba(0,0,0,0.7)';
      sprite.bitmap.outlineWidth = 3;
      sprite.bitmap.drawText(text, 0, 0, w, h, 'center');
      sprite.anchor.x = 0.5;
      sprite.anchor.y = 1;

      // Position above the event's sprite
      const evSpr = this._characterSprites?.find(s => s._character === event);
      if (evSpr) {
        sprite.x = evSpr.x;
        sprite.y = evSpr.y - 44;
      }

      sprite._absLife      = ALERT_POPUP_LIFE;
      sprite._absVy        = -0.4;  // rises slowly
      sprite._absRiseTime  = 20;    // stops rising after this many frames

      if (!this._absPopups) this._absPopups = [];
      this._tilemap.addChild(sprite);
      this._absPopups.push(sprite);
    };
  }

  //===========================================================================
  // SECTION 4 — STATE TRANSITION HELPERS
  //===========================================================================

  function _setState(event, data, newState) {
    if (data.aiState === newState) return;
    const old = data.aiState;
    data.aiState = newState;
    ABS.emit('ai:stateChange', event, data, old, newState);
  }

  function _enterAlert(event, data) {
    _setState(event, data, 'alert');
    data.alertTimer = ALERT_FREEZE_FRAMES;
    _showPopup(event, '!', COLOR_ALERT);
    ABS.emit('ai:alert', event, data);
  }

  function _enterLost(event, data) {
    _setState(event, data, 'lost');
    data.lostTimer = LOST_FREEZE_FRAMES;
    _showPopup(event, '. . .', COLOR_LOST);
    ABS.emit('ai:lost', event, data);
  }

  //===========================================================================
  // SECTION 5 — COMBAT AI (shared by Aggressive + Provoked Passive)
  //===========================================================================
  // Called when the enemy is in chase/ready/execute states.
  // Fires projectiles via ABS.Battle.launchProjectile().

  function _runCombatAI(event, data) {
    if (data.atkTimer > 0) data.atkTimer--;

    const dist = distToPlayer(event);

    switch (data.aiState) {
      case 'chase': {
        // Leash check: player led enemy too far from home
        if (!isPlayerWithinLeash(data)) {
          _enterLost(event, data);
          return;
        }
        // In attack range and off cooldown: wind up
        if (dist <= data.atkRange && data.atkTimer <= 0) {
          _setState(event, data, 'ready');
          data.castTimer = data.castTime;
          event.turnTowardCharacter($gamePlayer);
          return;
        }
        // Move toward player
        if (!event.isMoving()) {
          event.moveTowardCharacter($gamePlayer);
        }
        break;
      }

      case 'ready': {
        event.turnTowardCharacter($gamePlayer);
        data.castTimer--;
        // Player fled during wind-up: abort
        if (!isPlayerWithinLeash(data)) {
          _enterLost(event, data);
          return;
        }
        if (data.castTimer <= 0) {
          _setState(event, data, 'execute');
        }
        break;
      }

      case 'execute': {
        // Fire projectile toward player's CURRENT tile (locked at this moment)
        if (ABS.Battle?.launchProjectile) {
          ABS.Battle.launchProjectile(event, data);
        }
        data.atkTimer = data.atkCooldown;
        _setState(event, data, 'chase');
        break;
      }
    }
  }

  //===========================================================================
  // SECTION 6 — ENEMY AI STATE MACHINES
  //===========================================================================

  function _updateAggressive(event, data) {
    switch (data.aiState) {
      case 'idle': {
        if (ABS.Senses.canSense(event, $gamePlayer, 'sight')) {
          _enterAlert(event, data);
        }
        break;
      }
      case 'alert': {
        data.alertTimer--;
        if (data.alertTimer <= 0) {
          _setState(event, data, 'chase');
        }
        break;
      }
      case 'chase':
      case 'ready':
      case 'execute': {
        _runCombatAI(event, data);
        break;
      }
      case 'lost': {
        data.lostTimer--;
        if (data.lostTimer <= 0) {
          _setState(event, data, 'return');
        }
        break;
      }
      case 'return': {
        if (distToOrigin(event, data) <= 1) {
          _setState(event, data, 'idle');
        } else if (!event.isMoving()) {
          moveTowardPoint(event, data.originX, data.originY);
        }
        break;
      }
    }
  }

  function _updatePassive(event, data) {
    switch (data.aiState) {
      case 'idle': {
        if (data.wasAttackedByPlayer) {
          _enterAlert(event, data);
        } else if (distToOrigin(event, data) > 1 && !event.isMoving()) {
          // Drift back to origin if displaced
          moveTowardPoint(event, data.originX, data.originY);
        }
        break;
      }
      case 'alert': {
        data.alertTimer--;
        if (data.alertTimer <= 0) {
          _setState(event, data, 'chase');
        }
        break;
      }
      case 'chase':
      case 'ready':
      case 'execute': {
        _runCombatAI(event, data);
        break;
      }
      case 'lost': {
        data.lostTimer--;
        if (data.lostTimer <= 0) {
          data.wasAttackedByPlayer = false; // forgiven once lost
          _setState(event, data, 'return');
        }
        break;
      }
      case 'return': {
        if (distToOrigin(event, data) <= 1) {
          _setState(event, data, 'idle');
        } else if (!event.isMoving()) {
          moveTowardPoint(event, data.originX, data.originY);
        }
        break;
      }
    }
  }

  function _updateCoward(event, data) {
    switch (data.aiState) {
      case 'idle': {
        if (ABS.Senses.canSense(event, $gamePlayer, 'sight')) {
          _enterAlert(event, data);
        }
        break;
      }
      case 'alert': {
        data.alertTimer--;
        if (data.alertTimer <= 0) {
          _setState(event, data, 'flee');
        }
        break;
      }
      case 'flee': {
        // Stop fleeing when player is out of sight AND out of detection range
        if (!ABS.Senses.canSense(event, $gamePlayer, 'sight') &&
            distToPlayer(event) > ABS.Senses.DEFAULT_SIGHT_RANGE) {
          _enterLost(event, data);
        } else if (!event.isMoving()) {
          event.moveAwayFromCharacter($gamePlayer);
        }
        break;
      }
      case 'lost': {
        data.lostTimer--;
        if (data.lostTimer <= 0) {
          _setState(event, data, 'return');
        }
        break;
      }
      case 'return': {
        if (distToOrigin(event, data) <= 1) {
          _setState(event, data, 'idle');
        } else if (!event.isMoving()) {
          moveTowardPoint(event, data.originX, data.originY);
        }
        break;
      }
    }
  }

  /**
   * Main per-event AI update. Dispatches to the correct behavior based
   * on the enemy's hostility type.
   * @param {Game_Event} event
   * @param {Object} data — enemy runtime data
   */
  function updateEnemy(event, data) {
    if (!data || data.hp <= 0) return;

    // Staggered: fully frozen until timer expires
    if (data.staggerTimer > 0) {
      data.staggerTimer--;
      return;
    }

    switch (data.hostility) {
      case 'training':   break; // test dummy: fixed, never moves or attacks
      case 'aggressive': _updateAggressive(event, data); break;
      case 'passive':    _updatePassive(event, data);    break;
      case 'coward':     _updateCoward(event, data);     break;
      default:
        ABS.Debug.warn('AI', `Unknown hostility: "${data.hostility}"`);
    }
  }

  //===========================================================================
  // SECTION 7 — GAME_EVENT HOOK
  //===========================================================================
  // Run AI update for every map event, every frame.

  const _Game_Event_update = Game_Event.prototype.update;
  Game_Event.prototype.update = function () {
    _Game_Event_update.call(this);

    // Skip AI during cutscenes/messages (but let stagger still tick)
    if ($gameMap?.isEventRunning?.() || $gameMessage?.isBusy?.()) return;

    const data = getEnemyData(this);
    if (data) updateEnemy(this, data);
  };

  //===========================================================================
  // SECTION 8 — MAP CLEANUP
  //===========================================================================
  ABS.on('map:transfer', () => {
    if ($gameMap) $gameMap._absEnemyData = {};
  });

  //===========================================================================
  // SECTION 9 — ALLY AI (STUB)
  //===========================================================================
  // Interface defined for future Xenoblade-style companion behavior.
  // A companion is a party member that follows the active player,
  // assists in combat autonomously, and can be swapped to become
  // the player-controlled character.
  //
  // Stub design:
  //   - Companions have their own OverDrive.
  //   - Player can toggle whether AI uses OD automatically or
  //     only when player triggers it manually via character swap UI.
  //   - When swapped out, the previous player character becomes
  //     AI-controlled using the same behavior graph as an ally.

  const AllyAI = {
    /**
     * Update ally behavior for an actor that is currently AI-controlled.
     * Called from Scene_Map or a future party-update hook.
     * @param {Game_Actor} actor — the AI-controlled party member
     */
    update(actor) { // eslint-disable-line no-unused-vars
      // STUB: Ally AI not yet implemented.
      // Future behavior:
      //   - Follow active player within N tiles
      //   - Assist combat: attack enemies targeting the player
      //   - Use skills based on situation (healer heals, DPS attacks)
      //   - Use OverDrive when:
      //       a) OD gauge is full AND
      //       b) allyOdMode === 'auto'   (AI decides timing)
      //       OR manually triggered by player swap menu
    },

    /**
     * Set whether this actor's OverDrive fires automatically or
     * requires manual trigger from the player.
     * @param {number} actorId
     * @param {'auto'|'manual'} mode
     */
    setOdMode(actorId, mode) { // eslint-disable-line no-unused-vars
      // STUB
    },
  };

  //===========================================================================
  // SECTION 10 — CHARACTER SWAP (STUB)
  //===========================================================================
  // Interface for switching the active player character.
  // When a swap occurs:
  //   - The new character becomes player-controlled
  //   - The previous character is handed off to AllyAI
  //   - Camera follows the new active character
  //   - Both characters share the same world (LAW 002)

  const CharacterSwap = {
    /** Currently active actor ID (0 = $gameParty.leader()) */
    activeActorId: null,

    /**
     * Swap to a different party member as the active player character.
     * @param {number} actorId
     */
    swapTo(actorId) { // eslint-disable-line no-unused-vars
      // STUB: Character swap not yet implemented.
      // Future implementation:
      //   1. Store current leader as AI-controlled
      //   2. Set new leader via $gameParty.swapOrder or equivalent
      //   3. Transfer camera focus
      //   4. Hand off previous leader to AllyAI.update()
      ABS.Debug.log('AI', `Character swap to actorId=${actorId} (stub)`);
    },

    /** @returns {boolean} true if a swap is currently in progress */
    isSwapping() {
      return false; // STUB
    },
  };

  //===========================================================================
  // PUBLIC API
  //===========================================================================
  return {
    // Enemy data
    parseEnemyData,
    getEnemyData,
    provokeEnemy,

    // Per-event update (exposed for testing)
    updateEnemy,

    // Movement helper (used by Battle for knockback, etc.)
    moveTowardPoint,

    // State query helpers
    distToPlayer,
    distToOrigin,
    isPlayerWithinLeash,

    // Ally AI + Character Swap (stubs)
    AllyAI,
    CharacterSwap,

    // Constants
    ALERT_FREEZE_FRAMES,
    LOST_FREEZE_FRAMES,
    DEFAULT_LEASH_RANGE,
    STAGGER_FRAMES,
  };

})();

//=============================================================================
// Confirm load
//=============================================================================
console.log('[ABS] AI v1.0.0 loaded.');

