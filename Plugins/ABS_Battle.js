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
  const GUARD_COOLDOWN_FRAMES     = 30;
  const STAGGER_ENEMY_FRAMES      = 60;   // enemy stagger from Just Guard parry
  const JUMP_DISTANCE             = 2;    // tiles
  const JUMP_IFRAME_FRAMES        = 20;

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

    // Held guard: front-direction damage reduction
    if (_guardState === 'held' && opts.fromFront) {
      const reduction = ABS.Notetag.sumFromSources(actor, 'guardRate', 15, 1);
      dmg = Math.max(1, Math.round(dmg * (1 - reduction / 100)));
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

    if (_guardState === 'none') {
      // Right-click pressed → enter Just Guard (if off cooldown)
      if (ABS.Controls.rightMouseDown && _guardCooldown <= 0) {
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
        if (ABS.Controls.isHeld('GUARD')) {
          _guardState = 'held';
        } else {
          _guardState = 'none';
          _guardCooldown = GUARD_COOLDOWN_FRAMES;
        }
      }

    } else if (_guardState === 'held') {
      // Guard-move stamina cost while moving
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

      if (!ABS.Controls.isHeld('GUARD')) {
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
      }
      return 0;
    }

    // Direction check for held guard front reduction
    const fromFront = sourceEvent ? _isAttackFromFront(sourceEvent) : false;
    const finalDmg = _resolveEnemyDamage(sourceEnemyData ?? {}, actor, { fromFront });

    actor.gainHp(-finalDmg);
    _playerIFrames = PLAYER_IFRAME_FRAMES;

    // OD gain on taking damage
    const actorData = ABS.Character.getActorData(actor);
    ABS.Character.odOnDamageTaken(actorData, actor, finalDmg);

    $gameScreen.startFlash([255, 0, 0, 120], 15);
    ABS.emit('battle:playerDamaged', finalDmg, sourceEvent);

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
    const held = ABS.Controls.isHeld('DASH');
    const guarding = _guardState !== 'none';

    if (held && !guarding) {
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

  function _updateProjectiles() {
    const list = _getProjectiles();
    for (let i = list.length - 1; i >= 0; i--) {
      const p = list[i];
      p.x += p.vx;
      p.y += p.vy;
      p.remaining--;

      if (p.remaining <= 0) {
        if ($gamePlayer.x === p.targetX && $gamePlayer.y === p.targetY) {
          receiveDamage(p.atk, p.sourceData, p.sourceEvent, false);
          if ($dataAnimations?.[IMPACT_ANIMATION_ID]) {
            $gameTemp.requestAnimation([$gamePlayer], IMPACT_ANIMATION_ID);
          }
          ABS.emit('battle:projectileHit', p);
        } else {
          ABS.emit('battle:projectileMiss', p);
        }
        list.splice(i, 1);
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

  function update() {
    if (!$gameMap || !$gameParty) return;

    if (_attackCooldown > 0) _attackCooldown--;
    if (_playerIFrames  > 0) _playerIFrames--;

    // Always update
    _updateGuard();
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
    if (ABS.Controls.consume(ABS.Controls.ACTION.JUMP)) {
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
    // Exposed so consumers (e.g. ABS_SpriteLayer's attack-pose timing)
    // can compute how long ago an attack fired without hardcoding this
    // balance constant on their side and silently drifting out of sync
    // when it's retuned.
    get attackCooldownMax() { return ATTACK_COOLDOWN_FRAMES; },

    // Called by ABS_AI to fire enemy projectiles
    launchProjectile,

    // Called externally to deal damage to the player
    receiveDamage,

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

