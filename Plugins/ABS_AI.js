//=============================================================================
// ABS_AI.js
//=============================================================================
/*:
 * @target MZ
 * @plugindesc [ABS] AI — Enemy behavior, ally AI, character swap.
 * Depends on ABS_Core, ABS_Character, ABS_Senses.
 * Load after all three.
 * @author Claude (Anthropic AI)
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
 *    chase → ready (wind-up) → execute (cast a skill: element, or melee)
 *    An element skill is cast by ABS.Skill; a melee skill hits via ABS.Battle.meleeHitPlayer().
 *    No Action Pattern ready (none set, or none passing its condition): no attack.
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
 * ENEMY DATA (Enemies database, not event comments)
 * ============================================================
 *   Event comment (first page):  <enemy: id>
 *   Enemies database entry:
 *     parameters        MHP, ATK, DEF
 *     Action Patterns   the skills the enemy uses (rated; conditions: HP, MP,
 *                       state, party level, switch; a turn condition never passes)
 *     note tags         <hostility: aggressive|passive|coward>  (default: aggressive)
 *                       <chaseRange: N> <atkCooldown: N> <atkDelay: N>
 *                       The wind-up starts within reach of the longest Action Pattern skill (no atkRange tag).
 *                       atkDelay: frames of wind-up before an attack fires (default 30).
 *                       A skill's own cast time is set on the skill (<castTime: N>).
 *                       <leashRange: N>   Max tiles from origin before giving up chase
 *                       <ap: N>           Armor Points (see ABS_Character)
 *   Still event comments for now: <sightRange: N>, <sightAngle: N> (ABS_Senses)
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
  const DEFAULT_CHASE_RANGE   = 4;   // tiles — parsed, not used by the chase yet
  const DEFAULT_ATK_COOLDOWN  = 60;  // frames between attacks
  const DEFAULT_ATK_DELAY     = 30;  // frames of wind-up before an attack fires
  const ALERT_POPUP_LIFE      = 75;  // frames the popup sprite lives
  const STAGGER_FRAMES        = 60;  // enemy stagger from Just Guard parry

  // Alert popup colors
  const COLOR_ALERT = '#ffee00'; // yellow — noticed player
  const COLOR_LOST  = '#aaaaaa'; // grey   — lost player

  //===========================================================================
  // SECTION 1 — ENEMY DATA PARSING
  //===========================================================================
  // Parses enemy data for the event. The event's comment carries only the
  // database id, <enemy: id>. Everything else comes from the Enemies database.
  // Enemy tags are read from the event's FIRST page in the database, never the
  // current page: a body page (ABS_Death) has no <enemy:> comment.
  function _baseComments(eventId) {
    const dbEvent = $dataMap && $dataMap.events ? $dataMap.events[eventId] : null;
    const page = dbEvent && dbEvent.pages ? dbEvent.pages[0] : null;
    if (!page || !page.list) return '';
    return page.list
      .filter(cmd => cmd.code === 108 || cmd.code === 408)
      .map(cmd => cmd.parameters[0])
      .join('\n');
  }

  /**
   * The database enemy id: the number in the event's <enemy: id> tag, or 0.
   * Everything else about the enemy lives on its Enemies database entry.
   * @param {number} eventId
   * @returns {number}
   */
  function enemyIdOf(eventId) {
    const m = _baseComments(eventId).match(/<enemy:\s*(\d+)\s*>/i);
    return m ? Number(m[1]) : 0;
  }

  /**
   * The Enemies database entry of an event, or null.
   * @param {number} eventId
   * @returns {Object|null}
   */
  function enemyDbOf(eventId) {
    const id = enemyIdOf(eventId);
    return (id > 0 && $dataEnemies && $dataEnemies[id]) || null;
  }

  // How far an enemy can strike: the longest reach of its Action Patterns (rating > 0), so it
  // winds up as soon as the player is within reach. An element skill reaches its <Range> end
  // (ABS_Skill, default 6); a melee skill its <Range> end (ABS_Battle, default 1). None: 1.
  function _windUpRange(actions) {
    let reach = 0;
    for (const a of actions) {
      if (!(Number(a.rating) > 0)) continue;
      const info = ABS.Skill && ABS.Skill.skillInfo ? ABS.Skill.skillInfo(a.skillId) : null;
      let r = 1;
      if (info) {
        r = info.range;
      } else {
        const m = ABS.Battle && ABS.Battle.rangeOf ? ABS.Battle.rangeOf(a.skillId) : null;
        if (m) r = m.b;
      }
      reach = Math.max(reach, r);
    }
    return reach > 0 ? reach : 1;
  }

  /**
   * Build enemy runtime data from the event's <enemy: id> tag and its
   * Enemies database entry: HP, ATK and DEF from the parameters, timing and
   * behaviour from note tags, skills from the Action Patterns.
   * Returns null if the event is not an enemy.
   * @param {Game_Event} event
   * @returns {Object|null}
   */
  function parseEnemyData(event) {
    if (!event) return null;
    const eventId = event.eventId();
    const id = enemyIdOf(eventId);
    if (!id) {
      if (/<enemy:/i.test(_baseComments(eventId))) {
        ABS.Debug.warn('AI', `event ${eventId}: <enemy:> takes only the database id, e.g. <enemy: 1>`);
      }
      return null;
    }
    const db = enemyDbOf(eventId);
    if (!db) {
      ABS.Debug.warn('AI', `event ${eventId}: no enemy ${id} in the Enemies database`);
      return null;
    }
    const params = db.params || [];
    const hp = params[0] || 0;
    return {
      eventId:     eventId,
      enemyId:     id,
      // Stats: RM parameters (0 max HP, 2 ATK, 3 DEF)
      hp:          hp,
      maxHp:       hp,
      atk:         params[2] || 0,
      def:         params[3] || 0,
      // Timing and behaviour: enemy note tags, with defaults
      chaseRange:  ABS.Notetag.getNumber(db, 'chaseRange', DEFAULT_CHASE_RANGE),
      atkCooldown: ABS.Notetag.getNumber(db, 'atkCooldown', DEFAULT_ATK_COOLDOWN),
      windUpRange: _windUpRange(db.actions || []),
      atkDelay:    ABS.Notetag.getNumber(db, 'atkDelay', DEFAULT_ATK_DELAY),
      hostility:   ABS.Notetag.getString(db, 'hostility', 'aggressive').toLowerCase(),
      leashRange:  ABS.Notetag.getNumber(db, 'leashRange', DEFAULT_LEASH_RANGE),
      // Skills: the Action Patterns of the database entry
      actions:     db.actions || [],
      // Origin (home tile for leash / return behavior)
      originX: event.x,
      originY: event.y,
      // --- Runtime state ---
      aiState:             'idle',
      alertTimer:          0,
      lostTimer:           0,
      atkTimer:            0,
      delayTimer:          0,
      castBegun:           false,
      wasAttackedByPlayer: false,
    };
  }

  //===========================================================================
  // ENEMY SKILLS — chosen from the database Action Patterns
  //===========================================================================
  // MP percent of an enemy (RM's MP condition). An enemy spends no MP and has no MP
  // recovery, so it stays at its full MP from the Enemies database; no MP means 0%.
  function _mpPercent(data) {
    const db = enemyDbOf(data.eventId);
    const mmp = db && db.params ? (db.params[1] || 0) : 0;
    return mmp > 0 ? 100 : 0;
  }

  // Whether an enemy stands in RM state stateId. An enemy has no RM battler: its RM
  // states are the creature fire and water states of ABS_Chemistry (12-17).
  function _enemyHasState(data, stateId) {
    if (!ABS.Chemistry || !ABS.Chemistry.stateOf || !$gameMap) return false;
    return ABS.Chemistry.stateOf($gameMap.mapId(), data.eventId).stateId === stateId;
  }

  // RM's party level condition: the highest level in the party
  function _partyHighestLevel() {
    const members = $gameParty ? $gameParty.members() : [];
    return members.reduce((top, a) => Math.max(top, a.level || 0), 0);
  }

  // RM action conditions, all of them except turn. Turn (1) is never met: turn-based
  // battle is not used, so an Action Pattern with a turn condition is never ready.
  // Unknown types never pass.
  function _actionReady(action, data) {
    const p1 = action.conditionParam1;
    const p2 = action.conditionParam2;
    switch (action.conditionType) {
      case 0: return true;
      case 2: {
        const pct = data.maxHp > 0 ? (data.hp / data.maxHp) * 100 : 0;
        return pct >= p1 && pct <= p2;
      }
      case 3: {
        const pct = _mpPercent(data);
        return pct >= p1 && pct <= p2;
      }
      case 4: return _enemyHasState(data, p1);
      case 5: return _partyHighestLevel() >= p1;
      case 6: return !!$gameSwitches && $gameSwitches.value(p1);
      default: return false;
    }
  }

  /**
   * Picks one skill from the Action Patterns: among the actions whose
   * condition passes, a random draw weighted by rating.
   * @param {Object} data  enemy runtime data
   * @returns {number} skill id, or 0 when nothing can be used
   */
  function chooseAction(data) {
    const pool = [];
    let total = 0;
    for (const a of data.actions || []) {
      const w = Number(a.rating) || 0;
      if (w <= 0 || !_actionReady(a, data)) continue;
      pool.push({ skillId: a.skillId, w: w });
      total += w;
    }
    if (total <= 0) return 0;
    let r = Math.random() * total;
    for (const c of pool) {
      r -= c.w;
      if (r < 0) return c.skillId;
    }
    return pool[pool.length - 1].skillId;
  }

  // True while this enemy is casting a skill (ABS_Skill)
  function _isCasting(event) {
    return !!(ABS.Skill && ABS.Skill.isCasting && ABS.Skill.isCasting(event));
  }

  // True while this enemy is in BREAK (ABS_Character): it can neither act nor move
  function _isBroken(event) {
    return !!(ABS.Character && ABS.Character.isIncapacitated(ABS.Character.getEnemyCharData(event.eventId())));
  }

  // While casting, an enemy moves at its skill's castSpeed, toward the player
  // (the same rule as the player's). castSpeed 0 holds it still.
  function _moveWhileCasting(event, data) {
    const c = ABS.Skill.castOf(event);
    if (!c || c.castSpeed <= 0) return;
    if (!isPlayerWithinLeash(data)) return;      // no chase past the leash
    if (distToPlayer(event) <= 1 || event.isMoving()) return;
    event.moveTowardCharacter($gamePlayer);
  }

  /**
   * The execute step: cast the chosen action. An element skill goes through
   * ABS_Skill. Any other skill is a melee attack (ABS_Battle.meleeHitPlayer), with
   * RM's damage formula, within reach. No Action Pattern ready: no attack at all.
   * @param {Game_Event} event
   * @param {Object} data
   */
  function castChosenAction(event, data) {
    // No Action Pattern set, or none ready: no attack
    const skillId = chooseAction(data);
    if (!skillId) return;
    if (ABS.Skill && ABS.Skill.skillInfo(skillId)) {
      ABS.Skill.use(skillId, { caster: event, dir: event.direction(), aimAtPlayer: true });
      return;
    }
    if (ABS.Battle && ABS.Battle.meleeHitPlayer) ABS.Battle.meleeHitPlayer(event, skillId, data);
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
  // Casts the enemy's chosen Action Pattern (see castChosenAction).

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
        if (dist <= data.windUpRange && data.atkTimer <= 0) {
          _setState(event, data, 'ready');
          data.delayTimer = data.atkDelay;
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
        data.delayTimer--;
        // Player fled during wind-up: abort
        if (!isPlayerWithinLeash(data)) {
          _enterLost(event, data);
          return;
        }
        if (data.delayTimer <= 0) {
          _setState(event, data, 'execute');
        }
        break;
      }

      case 'execute': {
        if (_isCasting(event)) {               // a cast is under way
          _moveWhileCasting(event, data);
          break;
        }
        if (!data.castBegun) {
          castChosenAction(event, data);
          if (_isCasting(event)) { data.castBegun = true; break; }
        }
        data.castBegun = false;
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

    // Staggered, Broken, or any other status that blocks actions: frozen until
    // it ends (ABS_Character counts it down). A cast under way is cancelled;
    // the stagger itself already cancelled it (ABS_Combat).
    if (_isBroken(event)) {
      if (_isCasting(event)) ABS.Skill.cancelCast(event);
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
  // COMBAT STATE. In combat while a living enemy is alert, chasing or winding
  // up. ABS_TimeSkip refuses to skip the time while this is true.
  const COMBAT_STATES = ['alert', 'chase', 'ready', 'execute'];

  function isInCombat() {
    const all = $gameMap?._absEnemyData || {};
    return Object.keys(all).some(k => {
      const d = all[k];
      return !!d && d.hp > 0 && COMBAT_STATES.includes(d.aiState);
    });
  }

  return {
    // Enemy data
    parseEnemyData,
    enemyIdOf,
    enemyDbOf,
    getEnemyData,
    provokeEnemy,
    chooseAction,
    castChosenAction,

    // Per-event update (exposed for testing)
    updateEnemy,

    // Movement helper (used by Battle for knockback, etc.)
    moveTowardPoint,

    // State query helpers
    distToPlayer,
    distToOrigin,
    isPlayerWithinLeash,
    isInCombat,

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

