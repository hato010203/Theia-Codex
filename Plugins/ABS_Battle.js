//=============================================================================
// ABS_Battle.js
//=============================================================================
/*:
 * @target MZ
 * @plugindesc [ABS] Battle — Combat resolution: hitboxes, damage, guard,
 * dash, jump, projectiles, OverDrive. Depends on ABS_Core, ABS_Character,
 * ABS_Controls. Load after all three.
 * @author K. June
 *
 * @help
 * ============================================================
 * ABS_Battle — Battle Layer
 * ============================================================
 *
 * This plugin resolves all combat interactions. It reads
 * input from ABS_Controls, reads/writes character state via
 * ABS_Character, and communicates results through ABS.emit().
 *
 * It does NOT own input. It does NOT own stats.
 * It resolves: "given this input and these stats, what happens?"
 *
 * ============================================================
 * SYSTEMS OWNED
 * ============================================================
 *
 * 1. HIT DETECTION
 *    Pixel-precise (Option A): a rectangular hitbox is
 *    projected in front of the player in world-pixel space.
 *    Enemy events are checked against their hurtbox (centered
 *    on their sprite, sized to their tile).
 *    Tile movement is unchanged — pixel precision only applies
 *    during attack resolution.
 *
 * 2. DAMAGE RESOLVER
 *    Formula: max(1, ATK - DEF)
 *    Modified by: weapon type, status effects (BREAK = DEF-50%),
 *    guard (front-direction hit reduction), critical hits.
 *    AP damage resolved separately via ABS_Character.dealApDamage().
 *
 * 3. PLAYER COMBAT
 *    ATTACK  — consumes stamina, projects hitbox, resolves hits,
 *              gains OD on damage dealt.
 *    GUARD   — Just Guard (10f full invuln + melee stagger),
 *              Held Guard (reduced movement + front DR).
 *              30f cooldown after guard ends.
 *    DASH    — X-hold speed boost with Sandevistan afterimage trail.
 *              Stamina drains while Shift-dashing+moving.
 *    JUMP    — MZ built-in arc jump, 2 tiles forward, brief i-frames.
 *    OVERDRIVE — Time-slow, signature skill dispatch.
 *
 * 4. PROJECTILE SYSTEM
 *    Enemy ranged attacks. Each projectile locks its target tile
 *    at launch (telegraphed shot). Hit only if player is still on
 *    that tile when the projectile arrives. Miss = no damage.
 *
 * 5. KNOCKBACK
 *    On hit, the target is pushed back N tiles in the direction
 *    of the attack. Respects tile collision.
 *
 * ============================================================
 * NOTETAGS — WEAPONS
 * ============================================================
 *   <attackRange: N>      Hitbox extends N tiles in front (default 1)
 *   <knockback: N>        Push target N tiles on hit (default 1)
 *
 * ============================================================
 * EVENTS EMITTED (ABS.emit)
 * ============================================================
 *   'battle:hit'           (attacker, target, damage, apDamage)
 *   'battle:miss'          (attacker, target)
 *   'battle:guardParry'    (defender, attacker)   — Just Guard success
 *   'battle:playerDamaged' (damage, source)
 *   'battle:playerDeath'   ()
 *   'battle:knockback'     (target, dx, dy, tiles)
 *   'battle:projectileFire' (sourceEvent, projectile)
 *   'battle:projectileHit' (projectile)
 *   'battle:projectileMiss'(projectile)
 *   'battle:overdrive'     (actorId)
 *   'battle:breakTriggered' (entity)              — forwarded from Character
 * ============================================================
 */

'use strict';

if (typeof ABS === 'undefined') {
  throw new Error('ABS_Battle.js requires ABS_Core.js to be loaded first.');
}
if (!ABS.EquipmentManager) {
  throw new Error('ABS_Battle.js requires ABS_EquipmentManager.js to be loaded first.');
}
if (!ABS.Character) {
  throw new Error('ABS_Battle.js requires ABS_Character.js to be loaded first.');
}
if (!ABS.Controls) {
  throw new Error('ABS_Battle.js requires ABS_Controls.js to be loaded first.');
}

ABS.registerPlugin('ABS_Battle', '1.0.0', ['ABS_Core', 'ABS_EquipmentManager', 'ABS_Character', 'ABS_Controls']);

//=============================================================================
// ABS.Battle namespace
//=============================================================================
ABS.Battle = (() => {

  //===========================================================================
  // CONSTANTS
  //===========================================================================
  const ATTACK_COOLDOWN_FRAMES    = 20;
  const PLAYER_IFRAME_FRAMES      = 60;   // after taking damage
  const JUST_GUARD_FRAMES         = 10;
  const GUARD_COOLDOWN_FRAMES     = 45;   // 0.75s before the next guard may start
  const STAGGER_ENEMY_FRAMES      = 60;   // enemy stagger from Just Guard parry
  const JUMP_DISTANCE             = 2;    // tiles
  const JUMP_IFRAME_FRAMES        = 20;
  const GUARD_HOLD_STAMINA_PER_SEC = 15;  // continuous drain while Held Guard is active (regen 10/s offsets part of it)
  const GUARD_MIN_STAMINA_RATIO    = 0.05; // guard can only start at >= 5% stamina
  const GUARD_HIT_STAMINA_PER_HP   = 2;    // held-guard hit: stamina lost per HP of damage taken (tuning)
  const JUST_GUARD_STAMINA_REFUND  = 20;   // passive-only: stamina refunded on a melee Just Guard parry
  const EXHAUSTED_STATE_ID         = 3;    // database State: Exhausted
  const GUARD_BROKEN_STATE_ID      = 4;    // database State: Break (guard broken)
  const GUARD_MIN_FRAMES           = 20;   // a guard lasts at least this long after the first press
  const ATTACK_MOTION_FRAMES       = 12;   // attack motion window for the last-ditch rule
  const DASH_MIN_FRAMES            = 20;   // dash minimum window for the last-ditch rule
  const GUARD_GP_PER_HIT           = 20;   // guard gauge lost per guarded hit
  const GUARD_GP_REGEN_PER_SEC     = 10;   // guard gauge regen while not guarding
  const GUARD_BASE_REDUCTION       = 15;   // front damage reduction % (plus guardRate notetag)
  const GUARD_SIDE_FACTOR          = 0.5;  // side hits keep this fraction of the front reduction
  const EXHAUSTED_VOICE_SE         = 'Exhausted_Voice'; // audio/se/ file; must be .ogg (RPG Maker looks up .ogg) or it is silent
  const GUARD_SUCCESS_SE           = 'Parry';           // audio/se/Parry.ogg, played on every guarded hit
  const GUARD_SHAKE_POWER          = 2;    // screen shake on a guard block (small)
  const GUARD_SHAKE_SPEED          = 3;
  const GUARD_SHAKE_DURATION       = 12;   // frames

  // Hit stop: the world freezes for a few frames on impact (tune later)
  const HITSTOP_PARRY_FRAMES       = 8;    // Just Guard parry or reflect
  const HITSTOP_ATTACK_FRAMES      = 4;    // the player's attack lands
  const HITSTOP_HURT_FRAMES        = 6;    // unguarded damage taken
  const HITSTOP_GUARD_FRAMES       = 3;    // guarded hit

  // Hit stop: freeze the world for `frames`. Ticked in update() below,
  // and folded into ABS.TimeStop.isFrozen() so every gate honours it.
  function hitStop(frames) {
    _hitStopFrames = Math.max(_hitStopFrames, frames);
  }

  function isHitStopped() {
    return _hitStopFrames > 0;
  }

  // Guard feedback: success sound + subtle screen shake
  function _onGuardBlock() {
    AudioManager.playSe({ name: GUARD_SUCCESS_SE, volume: 90, pitch: 100, pan: 0 });
    $gameScreen.startShake(GUARD_SHAKE_POWER, GUARD_SHAKE_SPEED, GUARD_SHAKE_DURATION);
  }

  // Dash
  const DASH_SPEED                = 7;    // _moveSpeed while X-dash active
  const SANDEVISTAN_AFTERIMAGE_INTERVAL = 1;    // spawn afterimage every N frames
  const SANDEVISTAN_AFTERIMAGE_LIFE     = 32;   // frames each ghost lives
  const SANDEVISTAN_COLORS = [
    0x00e5ff, 0x00ffaa, 0x66ff00, 0xffff00, 0xffaa00, 0xff5500,
    0xff00ff, 0xcc00ff, 0x8800ff, 0x0055ff, 0x00ffff, 0xff0066,
  ];

  // Projectiles
  const PROJECTILE_SPEED          = 0.25; // tiles/frame
  const IMPACT_ANIMATION_ID       = 1;    // DB animation on projectile hit

  // OverDrive
  const OVERDRIVE_TIMESCALE       = 0.25; // time runs at 25% while active
  const OVERDRIVE_DURATION_FRAMES = 180;  // how long the slow lasts (~3s realtime)

  // Hitbox (pixel space, relative to player center)
  const HITBOX_WIDTH              = 36;   // px width of attack hitbox
  const HITBOX_HEIGHT             = 36;   // px height
  const HITBOX_REACH              = 48;   // px reach in front of player

  //===========================================================================
  // RUNTIME STATE
  //===========================================================================
  let _attackCooldown  = 0;
  let _playerIFrames   = 0;
  let _guardState      = 'none'; // 'none' | 'just' | 'held'
  let _justGuardTimer  = 0;
  let _guardCooldown   = 0;
  let _dashColorIndex  = 0;
  let _dashAftTimer    = 0;
  let _dashOrigSpeed   = null;
  let _dashActive      = false;
  let _odActive        = false;
  let _odTimer         = 0;
  let _lastStamina     = null;  // previous frame's stamina, for 0-crossing detection
  let _justGuardRefundEnabled = false; // toggled on by a passive skill
  let _guardMinTimer   = 0;     // frames left in the minimum guard window
  let _exhaustPending  = false; // stamina hit 0; exhaustion waits for the guard window
  let _guardSustained  = false; // a passive refund keeps this guard from exhausting
  let _actionWindow    = 0;     // frames left in the current action's minimum window
  let _hitStopFrames   = 0;     // frames left in a hit stop (world frozen)

  // Per-map data (reset on map transfer)
  function _mapData() {
    if (!$gameMap) return null;
    if (!$gameMap._absBattleData) {
      $gameMap._absBattleData = {
        projectiles: [],
        afterimages: [],
        enemyData:   {},   // eventId → parsed enemy data (compatible with MyABS)
      };
    }
    return $gameMap._absBattleData;
  }

  ABS.on('map:transfer', () => {
    if ($gameMap) $gameMap._absBattleData = null;
  });

  //===========================================================================
  // SECTION 1 — HIT DETECTION
  //===========================================================================
  // Pixel-precise hitbox check. The hitbox is a rectangle projected
  // in the player's facing direction. Enemy hurtboxes are axis-aligned
  // rectangles centered on their map sprite.
  //
  // All coordinates are in SCREEN PIXELS (adjusted for camera scroll).
  //===========================================================================

  /**
   * Get the player's current screen-pixel center.
   */
  function _playerScreenCenter() {
    const tw = $gameMap.tileWidth();
    const th = $gameMap.tileHeight();
    return {
      x: ($gamePlayer._realX + 0.5) * tw - $gameMap.displayX() * tw,
      y: ($gamePlayer._realY + 0.5) * th - $gameMap.displayY() * th,
    };
  }

  /**
   * Build the attack hitbox rectangle in screen-pixel space.
   * Extends HITBOX_REACH pixels ahead of the player center,
   * with HITBOX_WIDTH × HITBOX_HEIGHT dimensions.
   */
  function _buildHitbox(dir) {
    const c = _playerScreenCenter();
    const r = HITBOX_REACH;
    const hw = HITBOX_WIDTH / 2;
    const hh = HITBOX_HEIGHT / 2;

    // Offset the hitbox center in the facing direction
    let cx = c.x, cy = c.y;
    switch (dir) {
      case 2: cy += r; break; // down
      case 4: cx -= r; break; // left
      case 6: cx += r; break; // right
      case 8: cy -= r; break; // up
    }
    return { left: cx - hw, right: cx + hw, top: cy - hh, bottom: cy + hh };
  }

  /**
   * Build an enemy event's hurtbox in screen-pixel space.
   */
  function _buildHurtbox(event) {
    const tw = $gameMap.tileWidth();
    const th = $gameMap.tileHeight();
    const sx = (event._realX + 0.5) * tw - $gameMap.displayX() * tw;
    const sy = (event._realY + 0.5) * th - $gameMap.displayY() * th;
    const hw = tw * 0.4;
    const hh = th * 0.4;
    return { left: sx - hw, right: sx + hw, top: sy - hh, bottom: sy + hh };
  }

  /**
   * AABB overlap check.
   */
  function _rectsOverlap(a, b) {
    return a.left < b.right && a.right > b.left &&
           a.top  < b.bottom && a.bottom > b.top;
  }

  /**
   * Find all enemy events whose hurtbox overlaps the given hitbox.
   */
  function _findHits(hitbox) {
    if (!$gameMap) return [];
    return $gameMap.events().filter(event => {
      const data = _getEnemyData(event.eventId());
      if (!data || data.hp <= 0) return false;
      const hurtbox = _buildHurtbox(event);
      return _rectsOverlap(hitbox, hurtbox);
    });
  }

  //===========================================================================
  // SECTION 2 — ENEMY DATA (legacy-compatible)
  //===========================================================================
  // Reads enemy event data parsed from notetags. This is the same data
  // structure used by MyABS.js, stored at $gameMap._absEnemyData, for
  // backward compatibility while the project migrates to the new plugin set.
  //
  // New enemies also get ABS_Character data (AP, statuses) via
  // ABS.Character.getEnemyCharData().

  function _getEnemyData(eventId) {
    // Try new-style first
    const bd = _mapData();
    if (bd?.enemyData[eventId]) return bd.enemyData[eventId];
    // Fallback: legacy $gameMap._absEnemyData (MyABS.js style)
    return ABS.getEnemyData(eventId);
  }

  //===========================================================================
  // SECTION 3 — DAMAGE RESOLVER
  //===========================================================================

  /**
   * Calculate HP damage from player → enemy.
   * @param {Game_Actor} actor
   * @param {Object} enemyData    — enemy stat object
   * @param {Object} [opts]
   * @param {boolean} [opts.critical]
   * @returns {{ damage: number, critical: boolean }}
   */
  function _resolvePlayerDamage(actor, enemyData, opts = {}) {
    let atk = actor.atk;
    let def = enemyData.def ?? 0;

    // BREAK status: DEF -50%
    const charData = ABS.Character.getEnemyCharData(enemyData.enemyId ?? 0);
    if (charData && ABS.Character.hasStatus(charData, 'BREAK')) {
      def = Math.floor(def * 0.5);
    }

    // Critical: double damage (placeholder — ABS_Battle can be extended
    // with a proper crit system later)
    const critical = opts.critical ?? false;
    let damage = Math.max(1, atk - def);
    if (critical) damage = Math.floor(damage * 2);

    return { damage, critical };
  }

  /**
   * Calculate HP damage from enemy → player.
   * @param {Object} enemyData
   * @param {Game_Actor} actor
   * @param {Object} [opts]
   * @param {boolean}  [opts.fromFront]   — is hit coming from player's facing dir?
   * @returns {number} final HP damage
   */
  function _resolveEnemyDamage(enemyData, actor, opts = {}) {
    let dmg = Math.max(1, (enemyData.atk ?? 0) - Math.floor(actor.def / 2));

    // Held guard: direction-based reduction (front full, side reduced, rear none)
    if (_guardState === 'held' && opts.direction && opts.direction !== 'rear') {
      const base   = ABS.Notetag.sumFromSources(actor, 'guardRate', GUARD_BASE_REDUCTION, 1);
      const factor = opts.direction === 'front' ? 1 : GUARD_SIDE_FACTOR;
      dmg = Math.max(1, Math.round(dmg * (1 - (base * factor) / 100)));
    }

    return dmg;
  }

  //===========================================================================
  // SECTION 4 — KNOCKBACK
  //===========================================================================

  /**
   * Push a target event N tiles away from the attacker's direction.
   * Respects tile collision (stops at walls).
   */
  function _applyKnockback(event, sourceDir, tiles) {
    if (tiles <= 0) return;

    let dx = 0, dy = 0;
    switch (sourceDir) {
      case 2: dy =  1; break;
      case 4: dx = -1; break;
      case 6: dx =  1; break;
      case 8: dy = -1; break;
    }

    // Opposite direction = knockback direction
    dx = -dx; dy = -dy;

    let stepped = 0;
    for (let i = 0; i < tiles; i++) {
      const nx = event.x + dx;
      const ny = event.y + dy;
      if ($gameMap.isPassable(event.x, event.y, _dxdyToDir(dx, dy))) {
        // Move the event directly (bypass AI movement)
        event._x = nx;
        event._y = ny;
        event._realX = nx;
        event._realY = ny;
        stepped++;
      } else {
        break;
      }
    }

    if (stepped > 0) {
      ABS.emit('battle:knockback', event, dx, dy, stepped);
    }
  }

  function _dxdyToDir(dx, dy) {
    if (dy >  0) return 2;
    if (dx < 0) return 4;
    if (dx >  0) return 6;
    if (dy < 0) return 8;
    return 0;
  }

  //===========================================================================
  // SECTION 5 — ATTACK
  //===========================================================================

  /**
   * Execute a player attack. Called when ATTACK is consumed from the buffer.
   * Performs hitbox detection, damage resolution, AP damage, knockback,
   * OD gain, and animation.
   */
  function _executeAttack() {
    const actor = ABS.getLeader();
    if (!actor) return;

    // Stamina cost
    const actorData = ABS.Character.getActorData(actor);
    ABS.Character.consumeStamina(actorData, ABS.Character.STAMINA_COST_ATTACK);
    _openWindow(ATTACK_MOTION_FRAMES);

    const dir = $gamePlayer.direction();
    const hitbox = _buildHitbox(dir);
    const hits = _findHits(hitbox);

    // Get weapon properties — Primary hand via EquipmentManager, NOT
    // actor.weapons()[0], which silently reads the wrong hand whenever
    // the other hand is empty.
    const primaryWeapon  = ABS.EquipmentManager.getPrimaryHand(actor);
    const knockbackTiles = ABS.Notetag.getNumber(primaryWeapon, 'knockback', 1);
    const breakBonus     = ABS.Character.getBreakBonus(actor);
    const hasGuardBreak  = ABS.Character.hasGuardBreak(actor);

    // Animation on player
    if ($dataAnimations?.[1]) {
      $gameTemp.requestAnimation([$gamePlayer], 1);
    }

    let anyHit = false;
    for (const event of hits) {
      const data = _getEnemyData(event.eventId());
      if (!data) continue;

      const { damage } = _resolvePlayerDamage(actor, data);
      data.hp -= damage;

      // AP damage
      const charData = ABS.Character.getEnemyCharData(event.eventId());
      if (charData) {
        ABS.Character.dealApDamage(charData, damage * 0.3, {
          breakBonus,
          guardBreak: hasGuardBreak,
          attackerActorData: actorData,
        });
      }

      // Knockback
      _applyKnockback(event, dir, knockbackTiles);

      // Passive → aggressive on hit
      if (data.wasAttackedByPlayer !== undefined) {
        data.wasAttackedByPlayer = true;
      }
      // Aggressive idle → alert on hit
      if (data.hostility === 'aggressive' && data.aiState === 'idle') {
        data.aiState = 'alert';
        data.alertTimer = 45;
      }

      // OD gain for attacker
      ABS.Character.odOnDamageDealt(actorData, actor, damage);

      // Defeat check
      if (data.hp <= 0) {
        event.erase();
        if ($gameMap._absEnemyData) $gameMap._absEnemyData[event.eventId()] = null;
        if (_mapData()) _mapData().enemyData[event.eventId()] = null;
      }

      ABS.emit('battle:hit', $gamePlayer, event, damage, damage * 0.3);
      anyHit = true;
    }

    if (!anyHit) {
      ABS.emit('battle:miss', $gamePlayer, null);
    } else {
      hitStop(HITSTOP_ATTACK_FRAMES);
    }
  }

  //===========================================================================
  // SECTION 6 — GUARD
  //===========================================================================

  /**
   * Check if an attacker is in a "melee contact" position (adjacent tile).
   * Used by Just Guard to stagger melee-range enemies.
   */
  function _getAdjacentEnemies() {
    if (!$gameMap) return [];
    const px = $gamePlayer.x, py = $gamePlayer.y;
    const adj = [
      [px, py - 1], [px, py + 1], [px - 1, py], [px + 1, py]
    ];
    const result = [];
    for (const [x, y] of adj) {
      for (const event of $gameMap.eventsXy(x, y)) {
        const data = _getEnemyData(event.eventId());
        if (data && data.hp > 0) result.push({ event, data });
      }
    }
    return result;
  }

  function _startJustGuard() {
    _guardState     = 'just';
    _justGuardTimer = JUST_GUARD_FRAMES;
    _guardCooldown  = 0;
    _guardMinTimer  = GUARD_MIN_FRAMES;
    _openWindow(GUARD_MIN_FRAMES);

    // Snap player to tile (cancel current move)
    $gamePlayer._x     = Math.round($gamePlayer._x);
    $gamePlayer._y     = Math.round($gamePlayer._y);
    $gamePlayer._realX = $gamePlayer._x;
    $gamePlayer._realY = $gamePlayer._y;

    // Stamina cost
    const actor = ABS.getLeader();
    if (actor) {
      const ad = ABS.Character.getActorData(actor);
      ABS.Character.consumeStamina(ad, ABS.Character.STAMINA_COST_GUARD_PRESS);
    }
  }

  function _updateGuard() {
    if (_guardCooldown > 0) _guardCooldown--;
    if (_guardMinTimer > 0) _guardMinTimer--;

    if (_guardState === 'none') {
      // Right-click pressed → enter Just Guard (if off cooldown)
      if (ABS.Controls.rightMouseDown && _guardCooldown <= 0 &&
          !ABS.Character.isIncapacitated(ABS.Character.getActorData(ABS.getLeader())) &&
          _hasGuardStamina()) {
        // Only trigger on the exact frame the button went down
        if (ABS.Controls.has(ABS.Controls.ACTION.GUARD_START) &&
            ABS.Controls.consume(ABS.Controls.ACTION.GUARD_START)) {
          _startJustGuard();
        }
      }

    } else if (_guardState === 'just') {
      // Stagger adjacent melee enemies each frame of the window
      for (const { data } of _getAdjacentEnemies()) {
        data.staggerTimer = STAGGER_ENEMY_FRAMES;
      }

      _justGuardTimer--;
      if (_justGuardTimer <= 0) {
        if (ABS.Controls.isHeld('GUARD') || _guardMinTimer > 0) {
          _guardState = 'held';
        } else {
          _guardState = 'none';
          _guardCooldown = GUARD_COOLDOWN_FRAMES;
        }
      }

    } else if (_guardState === 'held') {
      // Continuous hold drain: every frame the guard is held, whether or
      // not the player is moving.
      const holdActor = ABS.getLeader();
      if (holdActor) {
        ABS.Character.consumeStamina(
          ABS.Character.getActorData(holdActor),
          GUARD_HOLD_STAMINA_PER_SEC / 60
        );
      }

      // Additional guard-move cost while moving
      if ($gamePlayer.isMoving()) {
        const actor = ABS.getLeader();
        if (actor) {
          const ad = ABS.Character.getActorData(actor);
          ABS.Character.consumeStamina(
            ad,
            ABS.Character.STAMINA_COST_GUARD_MOVE / 60
          );
        }
      }

      if (!ABS.Controls.isHeld('GUARD') && _guardMinTimer <= 0) {
        _guardState = 'none';
        _guardCooldown = GUARD_COOLDOWN_FRAMES;
      }
    }
  }

  /**
   * Incoming HP damage to player. Applies guard reduction, i-frames,
   * OD gain, and death check.
   * @param {number} rawDamage
   * @param {Object|null} sourceEnemyData
   * @param {Game_Event|null} sourceEvent
   * @param {boolean} isMelee
   */
  function receiveDamage(rawDamage, sourceEnemyData, sourceEvent, isMelee = false) {
    if (_playerIFrames > 0) return 0;

    const actor = ABS.getLeader();
    if (!actor) return 0;

    // Just Guard: full invuln + stagger melee
    if (_guardState === 'just') {
      if (isMelee && sourceEnemyData) {
        sourceEnemyData.staggerTimer = STAGGER_ENEMY_FRAMES;
        ABS.emit('battle:guardParry', $gamePlayer, sourceEvent);
        // OD gain on Just Guard
        const ad = ABS.Character.getActorData(actor);
        ABS.Character.odOnJustGuard(ad, actor);
        if (_justGuardRefundEnabled) {
          ABS.Character.restoreStamina(ad, JUST_GUARD_STAMINA_REFUND);
          _guardSustained = true;
        }
      }
      _onGuardBlock();
      hitStop(HITSTOP_PARRY_FRAMES);
      return 0;
    }

    // Direction: front and side are guarded, rear is not
    const direction = sourceEvent ? _guardDirection(sourceEvent) : 'rear';
    const guarded   = _guardState === 'held' && direction !== 'rear';
    let finalDmg = _resolveEnemyDamage(sourceEnemyData ?? {}, actor, {
      direction: guarded ? direction : null,
    });

    if (guarded) {
      // Stamina lost in proportion to the damage taken
      ABS.Character.consumeStamina(
        ABS.Character.getActorData(actor),
        finalDmg * GUARD_HIT_STAMINA_PER_HP
      );
      // Guard gauge: each guarded hit costs GP; empty gauge breaks the guard
      _loseGuardGp(actor, GUARD_GP_PER_HIT);
    }

    // Damage taken scales with the database physical damage rate (sparam 6),
    // so Break's traits and any state/equip trait apply automatically.
    finalDmg = Math.round(finalDmg * actor.sparam(6));

    actor.gainHp(-finalDmg);
    _playerIFrames = PLAYER_IFRAME_FRAMES;

    // OD gain on taking damage
    const actorData = ABS.Character.getActorData(actor);
    ABS.Character.odOnDamageTaken(actorData, actor, finalDmg);

    if (guarded) {
      _onGuardBlock();
      hitStop(HITSTOP_GUARD_FRAMES);
    } else {
      $gameScreen.startFlash([255, 0, 0, 120], 15);
      hitStop(HITSTOP_HURT_FRAMES);
    }
    ABS.emit('battle:playerDamaged', finalDmg, sourceEvent, { guarded });

    if (actor.hp <= 0) {
      ABS.emit('battle:playerDeath');
      setTimeout(() => SceneManager.goto(Scene_Gameover), 0);
    }

    return finalDmg;
  }

  function _isAttackFromFront(sourceEvent) {
    const dx = sourceEvent.x - $gamePlayer.x;
    const dy = sourceEvent.y - $gamePlayer.y;
    switch ($gamePlayer.direction()) {
      case 2: return dy > 0;
      case 4: return dx < 0;
      case 6: return dx > 0;
      case 8: return dy < 0;
      default: return false;
    }
  }

  //===========================================================================
  // SECTION 7 — DASH
  //===========================================================================

  function _startDash() {
    _dashActive = true;
    if (_dashOrigSpeed === null) {
      _dashOrigSpeed = $gamePlayer._moveSpeed;
    }
  }

  function _endDash() {
    _dashActive = false;
    if (_dashOrigSpeed !== null) {
      $gamePlayer._moveSpeed = _dashOrigSpeed;
      _dashOrigSpeed = null;
    }
    _dashAftTimer = 0;
  }

  function _updateDash() {
    const held = ABS.Controls.isHeld('DASH') && !_isExhausted();
    const guarding = _guardState !== 'none';

    if (held && !guarding) {
      if (!_dashActive) _openWindow(DASH_MIN_FRAMES);
      _startDash();
      if ($gamePlayer.isMoving()) {
        _dashAftTimer--;
        if (_dashAftTimer <= 0) {
          _dashAftTimer = SANDEVISTAN_AFTERIMAGE_INTERVAL;
          _spawnAfterimage(
            $gamePlayer,
            $gamePlayer._realX, $gamePlayer._realY,
            $gamePlayer.direction(),
            SANDEVISTAN_AFTERIMAGE_LIFE,
            SANDEVISTAN_COLORS[_dashColorIndex % SANDEVISTAN_COLORS.length]
          );
          _dashColorIndex++;
        }
      }
    } else {
      if (_dashActive) _endDash();
    }

    // Vanilla shift-dash stamina drain
    if (ABS.Controls.isShiftPressed() && ABS.Controls.isMoving()) {
      const actor = ABS.getLeader();
      if (actor) {
        const ad = ABS.Character.getActorData(actor);
        ABS.Character.consumeStamina(
          ad,
          ABS.Character.STAMINA_COST_SHIFT_DASH / 60
        );
      }
    }
  }

  //===========================================================================
  // SECTION 8 — JUMP
  //===========================================================================

  function _executeJump() {
    if ($gamePlayer.isJumping() || $gamePlayer.isMoving()) return;

    const dir = $gamePlayer.direction();
    let dx = 0, dy = 0;
    switch (dir) {
      case 2: dy =  1; break;
      case 4: dx = -1; break;
      case 6: dx =  1; break;
      case 8: dy = -1; break;
    }

    for (let dist = JUMP_DISTANCE; dist >= 0; dist--) {
      const xPlus = dx * dist;
      const yPlus = dy * dist;
      const canJump =
        dist === 0 ||
        ($gamePlayer.canPass($gamePlayer.x, $gamePlayer.y, dir) &&
          (dist <= 1 || $gameMap.checkPassage(
            $gamePlayer.x + xPlus,
            $gamePlayer.y + yPlus,
            0x0f
          ))
        );
      if (canJump) {
        $gamePlayer.jump(xPlus, yPlus);
        _playerIFrames = Math.max(_playerIFrames, JUMP_IFRAME_FRAMES);
        return;
      }
    }
  }

  //===========================================================================
  // SECTION 9 — OVERDRIVE
  //===========================================================================

  function _executeOverdrive() {
    const actor = ABS.getLeader();
    if (!actor) return;

    const actorData = ABS.Character.getActorData(actor);
    if (!ABS.Character.isOdReady(actorData)) return;
    if (ABS.Character.isIncapacitated(actorData)) return;

    if (!ABS.Character.spendOd(actorData)) return;

    _odActive = true;
    _odTimer  = OVERDRIVE_DURATION_FRAMES;
    ABS.emit('battle:overdrive', actor.actorId());

    // Time-slow: override engine speed (simple approach)
    if (typeof ConfigManager !== 'undefined') {
      // Store and apply timescale for plugins/renderers that respect it
      $gameSystem._absOverdriveTimescale = OVERDRIVE_TIMESCALE;
    }
  }

  function _updateOverdrive() {
    if (!_odActive) return;
    _odTimer--;
    if (_odTimer <= 0) {
      _odActive = false;
      if ($gameSystem) $gameSystem._absOverdriveTimescale = 1.0;
    }
  }

  //===========================================================================
  // SECTION 10 — PROJECTILE SYSTEM
  //===========================================================================

  function _getProjectiles() {
    return _mapData()?.projectiles ?? [];
  }

  /**
   * Launch a projectile from an enemy event toward the player's current tile.
   * Called by ABS_AI when an enemy executes a ranged attack.
   */
  function launchProjectile(sourceEvent, enemyData) {
    const list = _getProjectiles();
    if (!list) return;

    const sx = sourceEvent.x, sy = sourceEvent.y;
    const tx = $gamePlayer.x,  ty = $gamePlayer.y;
    const dx = tx - sx, dy = ty - sy;
    const dist = Math.sqrt(dx * dx + dy * dy) || 1;

    const proj = {
      x: sx + 0.5, y: sy + 0.5,
      vx: (dx / dist) * PROJECTILE_SPEED,
      vy: (dy / dist) * PROJECTILE_SPEED,
      targetX: tx, targetY: ty,
      remaining: dist / PROJECTILE_SPEED,
      atk: enemyData.atk,
      sourceEvent,
      sourceData: enemyData,
    };

    list.push(proj);
    ABS.emit('battle:projectileFire', sourceEvent, proj);
  }

  // Just Guard reflects ranged hits. Returns true when the caller must
  // reverse the projectile instead of applying damage.
  function tryReflectProjectile() {
    if (_guardState !== 'just') return false;
    _onGuardBlock();
    hitStop(HITSTOP_PARRY_FRAMES);
    ABS.emit('battle:guardReflect', $gamePlayer);
    return true;
  }

  // Send a projectile back toward its shooter's tile
  function _reflectProjectile(p) {
    const src = p.sourceEvent;
    if (!src) { p.remaining = 0; return; }
    const dx = (src.x + 0.5) - p.x;
    const dy = (src.y + 0.5) - p.y;
    const dist = Math.sqrt(dx * dx + dy * dy) || 1;
    p.vx = (dx / dist) * PROJECTILE_SPEED;
    p.vy = (dy / dist) * PROJECTILE_SPEED;
    p.targetX   = src.x;
    p.targetY   = src.y;
    p.remaining = dist / PROJECTILE_SPEED;
    p.reflected = true;
  }

  // A reflected projectile hits the enemy that fired it
  function _resolveReflectedArrival(p) {
    const ev = p.sourceEvent;
    if (!ev || !$gameMap) return;
    const data = _getEnemyData(ev.eventId());
    if (!data || data.hp <= 0) return;
    // Damage = the original shooter's ATK (p.atk, set at launch) minus its DEF
    const damage = Math.max(1, (p.atk ?? 0) - (data.def ?? 0));
    data.hp -= damage;
    ABS.emit('battle:hit', $gamePlayer, ev, damage, 0);
    if (data.hp <= 0) {
      ev.erase();
      if ($gameMap._absEnemyData) $gameMap._absEnemyData[ev.eventId()] = null;
      if (_mapData()) _mapData().enemyData[ev.eventId()] = null;
    }
  }

  function _updateProjectiles() {
    const list = _getProjectiles();
    for (let i = list.length - 1; i >= 0; i--) {
      const p = list[i];
      p.x += p.vx;
      p.y += p.vy;
      p.remaining--;

      if (p.remaining <= 0) {
        if (p.reflected) {
          _resolveReflectedArrival(p);
          ABS.emit('battle:projectileHit', p);
          list.splice(i, 1);
        } else if ($gamePlayer.x === p.targetX && $gamePlayer.y === p.targetY) {
          if (tryReflectProjectile()) {
            _reflectProjectile(p);   // Just Guard: send it back at the shooter
          } else {
            receiveDamage(p.atk, p.sourceData, p.sourceEvent, false);
            if ($dataAnimations?.[IMPACT_ANIMATION_ID]) {
              $gameTemp.requestAnimation([$gamePlayer], IMPACT_ANIMATION_ID);
            }
            ABS.emit('battle:projectileHit', p);
            list.splice(i, 1);
          }
        } else {
          ABS.emit('battle:projectileMiss', p);
          list.splice(i, 1);
        }
      }
    }
  }

  //===========================================================================
  // SECTION 11 — AFTERIMAGES
  //===========================================================================

  function _getAfterimages() {
    return _mapData()?.afterimages ?? [];
  }

  function _spawnAfterimage(character, x, y, dir, life, tint) {
    const list = _getAfterimages();
    if (!list) return;
    list.push({
      x, y, dir,
      characterName:  character.characterName(),
      characterIndex: character.characterIndex(),
      life, maxLife: life, tint,
    });
  }

  function _updateAfterimages() {
    const list = _getAfterimages();
    for (let i = list.length - 1; i >= 0; i--) {
      list[i].life--;
      if (list[i].life <= 0) list.splice(i, 1);
    }
  }

  //===========================================================================
  // SECTION 12 — GAME_PLAYER OVERRIDES
  //===========================================================================

  // canMove: block movement during Just Guard
  const _Game_Player_canMove = Game_Player.prototype.canMove;
  Game_Player.prototype.canMove = function () {
    if (_guardState === 'just') return false;
    if (ABS.Character.isMovementBlocked(ABS.Character.getActorData(ABS.getLeader()))) return false;
    return _Game_Player_canMove.call(this);
  };

  // updateMove: halt tile-slide animation during Just Guard
  const _Game_Player_updateMove = Game_Player.prototype.updateMove;
  Game_Player.prototype.updateMove = function () {
    if (_guardState === 'just') return;
    _Game_Player_updateMove.call(this);
  };

  // realMoveSpeed: X-dash overrides speed; Guard scales it
  const _Game_Player_realMoveSpeed = Game_Player.prototype.realMoveSpeed;
  Game_Player.prototype.realMoveSpeed = function () {
    if (_dashActive) return DASH_SPEED;
    return _Game_Player_realMoveSpeed.call(this);
  };

  // distancePerFrame: Guard movement scaling
  const _Game_Player_distancePerFrame = Game_Player.prototype.distancePerFrame;
  Game_Player.prototype.distancePerFrame = function () {
    const base = _Game_Player_distancePerFrame.call(this);
    if (_guardState === 'held') {
      const actor = ABS.getLeader();
      if (actor) {
        const pct = ABS.Notetag.sumFromSources(actor, 'guardMove', 50, -1);
        return base * Math.max(0, pct / 100);
      }
    }
    return base;
  };

  //===========================================================================
  // SECTION 13 — PER-FRAME UPDATE
  //===========================================================================

  //===========================================================================
  // EXHAUSTION & STAMINA GATES
  //===========================================================================
  ABS.Character.registerStatus({
    id:             'EXHAUSTED',
    label:          'Exhausted',
    duration:       0,
    onApply(entity)  { _setDbState(entity, EXHAUSTED_STATE_ID, true); },
    onExpire(entity) { _setDbState(entity, EXHAUSTED_STATE_ID, false); },
    onRemove(entity) { _setDbState(entity, EXHAUSTED_STATE_ID, false); },
    stackable:      false,
    blocksActions:  true,
    blocksMovement: true,
  });

  ABS.Character.registerStatus({
    id:             'GUARD_BROKEN',
    label:          'Guard Broken',
    duration:       0,
    stackable:      false,
    blocksActions:  true,
    blocksMovement: true,
    onApply(entity)  { _setDbState(entity, GUARD_BROKEN_STATE_ID, true); },
    onExpire(entity) { _setDbState(entity, GUARD_BROKEN_STATE_ID, false); if (entity.maxGuardGp !== undefined) entity.guardGp = entity.maxGuardGp; },
    onRemove(entity) { _setDbState(entity, GUARD_BROKEN_STATE_ID, false); if (entity.maxGuardGp !== undefined) entity.guardGp = entity.maxGuardGp; },
  });

  // Mirror an ABS status onto the actor's database State (icons, traits)
  function _setDbState(entity, stateId, on) {
    const actor = $gameActors && $gameActors.actor(entity.id);
    if (!actor) return;
    if (on) actor.addState(stateId);
    else    actor.removeState(stateId);
  }

  // Duration in frames: the State's min/max turn values, rolled once when applied
  function _rollDbDuration(stateId) {
    const s = $dataStates[stateId];
    if (!s) return 60;
    const min = s.minTurns ?? 0;
    const max = Math.max(min, s.maxTurns ?? min);
    return Math.max(1, Math.randomInt(max - min + 1) + min);
  }

  // Opens (or extends) the minimum window that delays exhaustion
  function _openWindow(frames) {
    _actionWindow = Math.max(_actionWindow, frames);
  }

  // Which side of the player an attack comes from: front / side / rear
  function _guardDirection(sourceEvent) {
    const dx = sourceEvent.x - $gamePlayer.x;
    const dy = sourceEvent.y - $gamePlayer.y;
    const len = Math.hypot(dx, dy);
    if (len === 0) return 'front';
    const v = ABS.Math2.dirToVector($gamePlayer.direction());
    const dot = (v.x * dx + v.y * dy) / len;
    if (dot >= 0.7)  return 'front';
    if (dot <= -0.7) return 'rear';
    return 'side';
  }

  // Guard gauge (GP): lazily initialised from the <guardGauge: N> notetag
  function _guardGpData(actor) {
    const data = ABS.Character.getActorData(actor);
    if (data && data.guardGp === undefined) {
      const max = ABS.Notetag.getNumber(actor.actor(), 'guardGauge', 100);
      data.maxGuardGp = max;
      data.guardGp    = max;
    }
    return data;
  }

  function _loseGuardGp(actor, amount) {
    const data = _guardGpData(actor);
    if (!data) return;
    data.guardGp = Math.max(0, data.guardGp - amount);
    if (data.guardGp <= 0) {
      _guardState    = 'none';
      _guardCooldown = GUARD_COOLDOWN_FRAMES;
      ABS.Character.applyStatus(data, 'GUARD_BROKEN', _rollDbDuration(GUARD_BROKEN_STATE_ID));
      ABS.emit('battle:guardBroken', actor);
    }
  }

  function _regenGuardGp() {
    if (_guardState !== 'none') return;
    const data = ABS.Character.getActorData(ABS.getLeader());
    if (!data || data.guardGp === undefined) return;
    if (data.guardGp >= data.maxGuardGp) return;
    data.guardGp = Math.min(data.maxGuardGp, data.guardGp + GUARD_GP_REGEN_PER_SEC / 60);
  }

  function _playerStamina() {
    const data = ABS.Character.getActorData(ABS.getLeader());
    return data ? data.stamina : null;
  }

  function _isExhausted() {
    return ABS.Character.hasStatus(
      ABS.Character.getActorData(ABS.getLeader()), 'EXHAUSTED'
    );
  }

  function _hasGuardStamina() {
    const data = ABS.Character.getActorData(ABS.getLeader());
    return !!data && ABS.Character.staminaRatio(data) >= GUARD_MIN_STAMINA_RATIO;
  }

  function _enterExhausted() {
    const actor = ABS.getLeader();
    const data  = ABS.Character.getActorData(actor);
    if (!data) return;

    // Cancel the motion in progress
    _guardState     = 'none';
    _justGuardTimer = 0;
    _guardCooldown  = GUARD_COOLDOWN_FRAMES;
    _attackCooldown = 0;   // ends the Attack pose immediately

    // Discard buffered inputs so they do not fire when exhaustion ends
    const discard = [
      ABS.Controls.ACTION.ATTACK,
      ABS.Controls.ACTION.GUARD_START,
      ABS.Controls.ACTION.JUMP,
      ABS.Controls.ACTION.OVERDRIVE,
    ];
    for (const action of discard) {
      while (ABS.Controls.consume(action)) { /* drain */ }
    }

    ABS.Character.applyStatus(data, 'EXHAUSTED', _rollDbDuration(EXHAUSTED_STATE_ID));
    AudioManager.playSe({ name: EXHAUSTED_VOICE_SE, volume: 90, pitch: 100, pan: 0 });
    ABS.emit('battle:exhausted', actor);
  }

  function setJustGuardRefund(enabled) {
    _justGuardRefundEnabled = !!enabled;
  }

  function update() {
    if (!$gameMap || !$gameParty) return;
    // Hit stop: count down, and skip this frame's battle logic while it lasts
    if (_hitStopFrames > 0) {
      _hitStopFrames--;
      return;
    }
    // Time stop: no stamina, guard, status, or projectile updates
    if (ABS.TimeStop?.isFrozen?.()) return;

    if (_attackCooldown > 0) _attackCooldown--;
    if (_playerIFrames  > 0) _playerIFrames--;
    if (_actionWindow > 0) _actionWindow--;

    // ABS_Character owns stamina regeneration and status ticking, but its
    // update() is never called elsewhere — ABS_Battle's per-frame hook is
    // the one place that runs every frame during Scene_Map.
    // Exhaustion latch. Read BEFORE regen: consumption from the previous
    // frame leaves stamina at exactly 0 here. Reading after regen always
    // saw a small positive value, which is why exhaustion never fired.
    const curStamina = _playerStamina();
    if (curStamina !== null) {
      if (_lastStamina !== null && _lastStamina > 0 && curStamina <= 0 && !_guardSustained) {
        _exhaustPending = true;
      }
      _lastStamina = curStamina;
    }

    ABS.Character.update();

    // Always update
    _updateGuard();
    _regenGuardGp();
    if (_guardState === 'none') _guardSustained = false;

    if (_exhaustPending) {
      if (_guardSustained) {
        _exhaustPending = false;   // refund-sustained guard never exhausts
      } else if (_actionWindow <= 0) {
        _exhaustPending = false;
        _enterExhausted();
      }
    }
    _updateDash();
    _updateAfterimages();
    _updateProjectiles();
    _updateOverdrive();

    // Consume buffered actions when not blocked by message/event
    const blocked =
      $gameMessage?.isBusy?.() || $gameMap?.isEventRunning?.();
    if (blocked) return;

    // ATTACK
    if (_attackCooldown <= 0 &&
        !ABS.Character.isIncapacitated(
          ABS.Character.getActorData(ABS.getLeader())
        ) &&
        ABS.Controls.consume(ABS.Controls.ACTION.ATTACK)) {
      _executeAttack();
      _attackCooldown = ATTACK_COOLDOWN_FRAMES;
    }

    // JUMP
    if (!_isExhausted() && ABS.Controls.consume(ABS.Controls.ACTION.JUMP)) {
      _executeJump();
    }

    // OVERDRIVE
    if (ABS.Controls.consume(ABS.Controls.ACTION.OVERDRIVE)) {
      _executeOverdrive();
    }
  }

  //===========================================================================
  // SECTION 14 — SCENE_MAP HOOK
  //===========================================================================

  const _Scene_Map_update = Scene_Map.prototype.update;
  Scene_Map.prototype.update = function () {
    _Scene_Map_update.call(this);
    ABS.Battle.update();
  };

  //===========================================================================
  // SAVE / LOAD
  //===========================================================================
  ABS.Save.register(
    'ABS_Battle',
    () => ({
      attackCooldown: _attackCooldown,
      playerIFrames:  _playerIFrames,
      guardState:     _guardState,
      guardCooldown:  _guardCooldown,
    }),
    (d) => {
      if (!d) return;
      _attackCooldown = d.attackCooldown ?? 0;
      _playerIFrames  = d.playerIFrames  ?? 0;
      _guardState     = d.guardState     ?? 'none';
      _guardCooldown  = d.guardCooldown  ?? 0;
    }
  );

  //===========================================================================
  // PUBLIC API
  //===========================================================================
  return {
    // State queries (for HUD, AI, etc.)
    get guardState()    { return _guardState; },
    get playerIFrames() { return _playerIFrames; },
    get dashActive()    { return _dashActive; },
    get odActive()      { return _odActive; },
    get attackCooldown(){ return _attackCooldown; },
    get isExhausted()   { return _isExhausted(); },

    // Passive hook: enable/disable the Just Guard stamina refund
    setJustGuardRefund,
    // Exposed so consumers (e.g. ABS_SpriteLayer's attack-pose timing)
    // can compute how long ago an attack fired without hardcoding this
    // balance constant on their side and silently drifting out of sync
    // when it's retuned.
    get attackCooldownMax() { return ATTACK_COOLDOWN_FRAMES; },

    // Called by ABS_AI to fire enemy projectiles
    launchProjectile,

    // Called externally to deal damage to the player
    receiveDamage,

    // Just Guard reflection for projectiles (returns true = reverse the shot)
    tryReflectProjectile,

    // Hit stop (ABS.TimeStop.isFrozen() includes it)
    hitStop,
    isHitStopped,

    // Data accessors for rendering plugins
    getProjectiles:  _getProjectiles,
    getAfterimages:  _getAfterimages,
    getEnemyData:    _getEnemyData,

    // Per-frame update
    update,

    // Constants
    JUST_GUARD_FRAMES,
    STAGGER_ENEMY_FRAMES,
    IMPACT_ANIMATION_ID,
    SANDEVISTAN_COLORS,
    SANDEVISTAN_AFTERIMAGE_LIFE,
    HITBOX_WIDTH,
    HITBOX_HEIGHT,
    HITBOX_REACH,
  };

})();

//=============================================================================
// Confirm load
//=============================================================================
console.log('[ABS] Battle v1.0.0 loaded.');

