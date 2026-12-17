//=============================================================================
// ABS_Battle.js
//=============================================================================
/*:
 * @target MZ
 * @plugindesc [ABS] Battle — Combat resolution: hitboxes, damage, guard,
 * dash, jump, projectiles, OverDrive. Depends on ABS_Core, ABS_Character,
 * ABS_Controls. Load after all three.
 * @author Claude (Anthropic AI)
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
 *    Tile band: a melee skill hits the tiles a..b in front of its user,
 *    from its <Range: n> or <Range: a~b> note tag (ATTACK included; a
 *    skill with no tag hits the adjacent tile). Facing matters: a target
 *    on a diagonal or beside the line is missed. Enemy melee uses the
 *    same band (meleeHitPlayer). Projectiles: see ABS_Skill.
 *
 * 2. DAMAGE RESOLVER
 *    Formula: RM's damage formula for every hit (see hitPlayerBySkill)
 *    Modified by: weapon type, status effects (BREAK = DEF-50%),
 *    guard (GuardRate and GRfront/GRside/GRback tags, GRmagic), critical hits.
 *    AP damage resolved separately via ABS_Character.dealApDamage().
 *
 * 3. PLAYER COMBAT
 *    ATTACK  — consumes stamina, hits the band of its <Range>, resolves hits,
 *              gains OD on damage dealt.
 *    GUARD   — Just Guard (10f full invuln; a front melee parry nullifies
 *              the hit, deals AP damage and staggers the attacker),
 *              Held Guard (reduced movement; reduction by direction tags).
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
 *   <attackRange> is gone: the band of a melee skill is its <Range: n> tag
 *   (Skills database, see SYSTEMS 1).
 *   <knockback: N>        Push target N tiles on hit (default 1)
 *
 * ============================================================
 * EVENTS EMITTED (ABS.emit)
 * ============================================================
 *   'battle:hit'           (attacker, target, damage, apDamage)
 *   'battle:defeat'        (event, enemyData)  — enemy killed; data cleared, event kept (ABS_Death sets its body page)
 *   'battle:miss'          (attacker, target)
 *   'battle:guardParry'    (defender, attacker)   — Just Guard success
 *   'battle:playerDamaged' (damage, source)
 *   'battle:playerDeath'   ()
 *   'battle:knockback'     (target, dx, dy, tiles)
 *   'battle:projectileFire' (sourceEvent, projectile)
 *   'battle:projectileHit' (projectile)
 *   'battle:projectileMiss'(projectile)
 *   'battle:projectileBlocked'(projectile) — stopped by a wall (slice 1b)
 *   'battle:damageNumber'  (target, value, {critical})  — every HP loss; a critical hit sets critical: true; ABS_HUD shows the number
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
  const PIXEL_MOVE                = true;  // the player walks in pixels (SECTION 4b); false = tile steps
  const PIXEL_BODY_HALF           = 0.3;   // the body's half-size in tiles (0.6 wide)
  const PIXEL_FOOT_Y              = 0.5 - 6 / 48 + 0.045 + 1 / 48;  // the sprite's drawn bottom below the position: the engine's feet (shiftY 6 px, 48 px tiles) plus the shoes and cloak tip (0.045 from the 2026-12-16 13:32 screenshot, then 1 more px at 13:42)
  const PIXEL_BODY_DY             = PIXEL_FOOT_Y - PIXEL_BODY_HALF;  // the body centre below the position: its bottom edge is at the feet
  const PIXEL_EPS                 = 1e-6;  // a blocked body stops this far short of the edge
  const GUARD_HOLD_STAMINA_PER_SEC = 15;  // continuous drain while Held Guard is active (regen 10/s offsets part of it)
  const GUARD_MIN_STAMINA_RATIO    = 0.05; // guard can only start at >= 5% stamina
  const GUARD_HIT_STAMINA_PER_HP   = 2;    // held-guard hit: stamina lost per HP of damage taken (tuning)
  const JUST_GUARD_STAMINA_REFUND  = 20;   // passive-only: stamina refunded on a melee Just Guard parry
  const EXHAUSTED_STATE_ID         = 3;    // database State: Exhausted
  const GUARD_BROKEN_STATE_ID      = 4;    // database State: Break (guard broken)
  const GUARD_STATE_ID             = 2;    // database State: Guard. On the leader while a guard is under way; its memo tags (staggerGuard, guardRate, guardMove) apply then
  const GUARD_MIN_FRAMES           = 20;   // a guard lasts at least this long after the first press
  const ATTACK_MOTION_FRAMES       = 12;   // attack motion window for the last-ditch rule
  const DASH_MIN_FRAMES            = 20;   // dash minimum window for the last-ditch rule
  const GUARD_GP_PER_HIT           = 20;   // guard gauge lost per guarded hit
  const GUARD_GP_REGEN_PER_SEC     = 10;   // guard gauge regen while not guarding
  const ATTACK_SKILL_ID            = 1;    // database Skill 1 (ATTACK): the player's basic attack, and the default formula of a projectile
  const EXHAUSTED_VOICE_SE         = 'Exhausted_Voice'; // audio/se/ file; must be .ogg (RPG Maker looks up .ogg) or it is silent
  const GUARD_SUCCESS_SE           = 'Parry';           // audio/se/Parry.ogg, played on every guarded hit
  const GUARD_START_SE             = 'Equip1';          // audio/se/Equip1.ogg: shield-raise sound on the first press of GUARD
  const GUARD_START_SE_VOLUME      = 80;
  const JUST_GUARD_SUCCESS_SE      = 'Reflection';      // audio/se/Reflection.ogg: clear ring on a Just Guard (louder than GUARD_SUCCESS_SE)
  const JUST_GUARD_SUCCESS_VOLUME  = 100;
  const JUST_GUARD_GLOW_ALPHA      = 110;               // white glow over the player's sprite during the Just Guard window (0-255)
  const CRITICAL_SE                = 'Slash1';          // audio/se/Slash1.ogg: a critical hit, either side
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

  // Just Guard success: a louder, clearer ring than the normal guard sound
  function _onJustGuardSuccess() {
    AudioManager.playSe({ name: JUST_GUARD_SUCCESS_SE, volume: JUST_GUARD_SUCCESS_VOLUME, pitch: 100, pan: 0 });
    $gameScreen.startShake(GUARD_SHAKE_POWER, GUARD_SHAKE_SPEED, GUARD_SHAKE_DURATION);
  }

  // The first press of GUARD: the shield-raise sound (not repeated while held)
  function _playGuardStartSe() {
    AudioManager.playSe({ name: GUARD_START_SE, volume: GUARD_START_SE_VOLUME, pitch: 100, pan: 0 });
  }

  // Every HP loss is announced for ABS_HUD's popup; a critical hit also plays the critical sound
  function _emitDamage(target, value, critical) {
    ABS.emit('battle:damageNumber', target, value, { critical: !!critical });
    if (critical && value > 0) AudioManager.playSe({ name: CRITICAL_SE, volume: 100, pitch: 110, pan: 0 });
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
  const IMPACT_ANIMATION_ID       = 1;    // DB animation on projectile hit

  // OverDrive
  const OVERDRIVE_TIMESCALE       = 0.25; // time runs at 25% while active
  const OVERDRIVE_DURATION_FRAMES = 180;  // how long the slow lasts (~3s realtime)

  // Melee band (tiles): half the attack's width. A target is judged by its body box (_bodyBox), not by a constant here
  const BAND_LATERAL_HALF         = 0.375;  // half the attack width, in tiles (18 px of a 48 px tile)

  //===========================================================================
  // RUNTIME STATE
  //===========================================================================
  let _attackCooldown  = 0;
  let _playerIFrames   = 0;
  let _guardState      = 'none'; // 'none' | 'just' | 'held'
  let _guardActorId    = 0;      // the actor carrying the Guard State (0 = none)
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
  // Melee band. A melee skill hits the tiles a..b in front of its user, from its
  // <Range: n> (a single n is the tile n alone) or <Range: a~b> note tag. Tiles are
  // counted along the aim, centre to centre, with the target's half-size counted. The
  // player's aim is the cursor (ABS_Skill), or the facing when there is none; an enemy's band
  // is its facing. A target beside the line is missed.
  //
  // All coordinates are in TILES (the characters' _realX / _realY).
  //===========================================================================

  /**
   * The <Range> of a skill in tiles: { a, b, single }, or null when the skill has no
   * valid tag. A single n gives { a: n, b: n, single: true }.
   */
  function rangeOf(skillId) {
    const s = $dataSkills && $dataSkills[skillId];
    if (!s) return null;
    const m = ABS.Notetag.getString(s, 'Range', '').match(/^(\d+)\s*(?:~\s*(\d+))?$/);
    if (!m) return null;
    const single = m[2] === undefined;
    const a = Number(m[1]);
    const b = single ? a : Number(m[2]);
    return { a: Math.min(a, b), b: Math.max(a, b), single };
  }

  /**
   * The melee band of a skill, in tiles from its user: a..b, never closer than the
   * adjacent tile. A skill with no <Range> tag hits the adjacent tile only.
   */
  function _meleeBand(skillId) {
    const r = rangeOf(skillId);
    if (!r) return { a: 1, b: 1 };
    return { a: Math.max(1, r.a), b: Math.max(1, r.b) };
  }

  // The melee corner rule. A melee hit must reach its target with no closed edge on the way:
  // the segment is walked tile by tile, and each edge is judged as a projectile's is (ABS_Skill
  // _canCross). A corner (both axes crossed at one point) is judged by the rule below. To change
  // the rule: edit this table, or put <meleeCorner: name> on a skill. A new rule is one entry.
  const MELEE_CORNER_DEFAULT = 'strict';

  // Each rule is given the two sides of a corner (true = that side is closed toward the corner) and
  // says whether the corner is open. The origin tile's own two exits are always checked first.
  const MELEE_CORNER_RULES = {
    // Strict, as projectiles: a wall on either side tile closes the corner.
    strict: (sideAWall, sideBWall) => !sideAWall && !sideBWall,
    // Loose: the corner closes only when both side tiles are walls.
    loose: (sideAWall, sideBWall) => !(sideAWall && sideBWall),
  };

  /**
   * The corner rule of a skill: its <meleeCorner: name>, else the default. An unknown name warns
   * and takes the default.
   */
  function _cornerRuleOf(skillId) {
    const skill = $dataSkills && $dataSkills[skillId];
    const m = skill && typeof skill.note === 'string' ? skill.note.match(/<meleeCorner:\s*(\w+)\s*>/i) : null;
    if (!m) return MELEE_CORNER_DEFAULT;
    const name = m[1].toLowerCase();
    if (MELEE_CORNER_RULES[name]) return name;
    console.warn('[ABS] Unknown <meleeCorner: ' + m[1] + '> on skill ' + skillId + ': using ' + MELEE_CORNER_DEFAULT + '.');
    return MELEE_CORNER_DEFAULT;
  }

  // The RM direction (2, 4, 6, 8) of a one-tile step; sx and sy are -1, 0 or 1
  function _dirOf(sx, sy) {
    if (sx > 0) return 6;
    if (sx < 0) return 4;
    return sy > 0 ? 2 : 8;
  }

  // A straight step out of tile (x, y) into the tile beyond: open when the origin lets it out and
  // the tile beyond lets it in. RM's canPass checks both; isPassable checks one tile only.
  function _edgeOpen(x, y, sx, sy) {
    const d = _dirOf(sx, sy);
    return $gameMap.isPassable(x, y, d) && $gameMap.isPassable(x + sx, y + sy, 10 - d);
  }

  // A diagonal step out of tile (x, y) through a corner: the origin's two exits, then the rule on
  // the two sides. A side is closed when the step into it or the step from it to the diagonal tile
  // beyond is closed; together these are the four edges a projectile's corner step checks.
  function _cornerOpen(x, y, sx, sy, rule) {
    const dx = sx > 0 ? 6 : 4;
    const dy = sy > 0 ? 2 : 8;
    if (!$gameMap.isPassable(x, y, dx) || !$gameMap.isPassable(x, y, dy)) return false;
    const sideAWall = !($gameMap.isPassable(x + sx, y, 10 - dx) && _edgeOpen(x + sx, y, 0, sy));
    const sideBWall = !($gameMap.isPassable(x, y + sy, 10 - dy) && _edgeOpen(x, y + sy, sx, 0));
    return MELEE_CORNER_RULES[rule](sideAWall, sideBWall);
  }

  // A solid event on a tile (a door, a crate; not a creature): it stops a swing as it stops an aim line.
  // The rule is ABS_Skill's (solidAt), so a swing and a shot agree.
  function _solidAt(x, y) {
    return !!(ABS.Skill && ABS.Skill.solidAt && ABS.Skill.solidAt(x, y));
  }

  // The tile a straight walk starts in, from an exact origin o along the sign of du. An origin exactly on a
  // tile edge starts in the tile it moves into (the same rule as ABS_Skill's _startTile).
  function _entryTile(o, du) {
    if (du > 0) return Math.floor(o + 0.5);
    if (du < 0) return Math.ceil(o - 0.5);
    return Math.round(o);
  }

  /**
   * True when a melee hit from (fromX, fromY) reaches (toX, toY) with no closed edge between. The start cell
   * is the one the swing moves into from its exact origin (_entryTile); the end cell is the one it enters at the
   * target's near point. Edges crossed at one point form a corner.
   * @param {string} rule  a MELEE_CORNER_RULES name
   */
  function _meleeSightClear(fromX, fromY, toX, toY, rule) {
    const dx = toX - fromX;
    const dy = toY - fromY;
    let cx = _entryTile(fromX, dx);
    let cy = _entryTile(fromY, dy);
    const ex = _entryTile(toX, dx);   // the tile it enters at the target's near point
    const ey = _entryTile(toY, dy);
    const sx = Math.sign(ex - cx);
    const sy = Math.sign(ey - cy);
    // Each edge on the segment: where along it (t, 0..1), and on which axis
    const edges = [];
    for (let k = cx; k !== ex; k += sx) edges.push({ t: (k + sx * 0.5 - fromX) / dx, onX: true });
    for (let k = cy; k !== ey; k += sy) edges.push({ t: (k + sy * 0.5 - fromY) / dy, onX: false });
    edges.sort((a, b) => a.t - b.t);
    for (let i = 0; i < edges.length;) {
      let j = i;
      let hasX = false;
      let hasY = false;
      while (j < edges.length && Math.abs(edges[j].t - edges[i].t) < 1e-9) {
        if (edges[j].onX) hasX = true; else hasY = true;
        j++;
      }
      if (hasX && hasY) {
        if (!_cornerOpen(cx, cy, sx, sy, rule)) return false;
        cx += sx;
        cy += sy;
      } else if (hasX) {
        if (!_edgeOpen(cx, cy, sx, 0)) return false;
        cx += sx;
      } else {
        if (!_edgeOpen(cx, cy, 0, sy)) return false;
        cy += sy;
      }
      if (_solidAt(cx, cy)) return false;   // a door or a crate on the tile the swing enters
      i = j;
    }
    return true;
  }

  /**
   * Every live enemy event inside the band a..b along the aim v from (fromX, fromY), and in
   * sight from there (the melee corner rule of skill skillId).
   */
  function _findBandHits(fromX, fromY, v, a, b, skillId) {
    if (!$gameMap) return [];
    const rule = _cornerRuleOf(skillId);
    return $gameMap.events().filter(event => {
      const data = _getEnemyData(event.eventId());
      if (!data || data.hp <= 0) return false;
      const box = _bodyBox(event);
      const near = _closestOnBox(box, fromX, fromY);
      return _boxHitsBand(box, fromX, fromY, v, a, b) &&
        _meleeSightClear(fromX, fromY, near.x, near.y, rule);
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
   * The player's melee damage with skill `skillId` (ATTACK by default): RM's damage
   * formula of that skill, the player's ATK against the enemy's DEF. A BREAK on the
   * enemy halves its DEF first.
   * @returns {{value: number, critical: boolean}} HP damage and whether it was critical
   */
  function _playerAttackDamage(actor, event, skillId = ATTACK_SKILL_ID) {
    const target = _enemyStandIn(event.eventId());
    if (!target) return { value: 0, critical: false };
    const charData = ABS.Character.getEnemyCharData(event.eventId());
    if (charData && ABS.Character.hasStatus(charData, 'BREAK')) {
      target.def = Math.floor(target.def * 0.5);
    }
    const roll = _rmRoll(skillId, actor, target);
    return { value: Math.max(0, roll.value), critical: roll.critical };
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

    // dx/dy already point away from the attacker. Do not negate them:
    // that pulled the enemy toward the player and onto its tile.

    let stepped = 0;
    for (let i = 0; i < tiles; i++) {
      const nx = event.x + dx;
      const ny = event.y + dy;
      if (_canKnockInto(event, nx, ny, _dxdyToDir(dx, dy))) {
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

  // A knockback step is blocked by walls, by the player standing on the
  // target tile, and by any other event standing there.
  function _canKnockInto(event, nx, ny, dir) {
    // The step leaves the target's tile and enters the next one (RM's canPass checks both)
    if (!$gameMap.isPassable(event.x, event.y, dir) || !$gameMap.isPassable(nx, ny, 10 - dir)) return false;
    if ($gamePlayer.x === nx && $gamePlayer.y === ny) return false;
    const occupied = $gameMap.eventsXy(nx, ny).some(e => e !== event && !e._erased);
    return !occupied;
  }

  /**
   * Pushes the player tiles tiles in dir (away from the attacker: 2, 4, 6 or 8), one tile at a
   * time. A step is blocked by a wall or an event on the tile (the player's canPass). The player
   * moves at once, with no movement animation. The pixel knockback replaces this later.
   * @returns {number} tiles stepped
   */
  function _knockPlayer(dir, tiles) {
    if (!($gamePlayer && tiles > 0)) return 0;
    let stepped = 0;
    for (let i = 0; i < tiles; i++) {
      const x = $gamePlayer.x;
      const y = $gamePlayer.y;
      if (!$gamePlayer.canPass(x, y, dir)) break;
      $gamePlayer.locate($gameMap.roundXWithDirection(x, dir), $gameMap.roundYWithDirection(y, dir));
      stepped++;
    }
    if (stepped > 0) ABS.emit('battle:playerKnockback', dir, stepped);
    return stepped;
  }

  //===========================================================================
  // SECTION 4b — PIXEL WALK (the player's body)
  //   The player's real position is _realX/_realY, in tile units: tile k spans k-0.5 to k+0.5.
  //   The body is a square of half-size PIXEL_BODY_HALF. It moves along one axis at a time, and
  //   it crosses a tile edge only when the side rule allows it in every row (or column) the body
  //   covers: the same rule as a walk between tiles (isMapPassable), and a solid event blocks its
  //   whole tile. _x and _y are the rounded position, so events and the camera keep working.
  //===========================================================================

  // The tiles (k) that a body of half-size h centred on c overlaps with positive length.
  function _spanTiles(c, h) {
    const lo = Math.floor(c - h - 0.5) + 1;
    const hi = Math.ceil(c + h + 0.5) - 1;
    const out = [];
    for (let k = lo; k <= hi; k++) out.push(k);
    return out;
  }

  // Moves pos along one axis ('x' or 'y') by up to dist tiles, in direction sign (+1 or -1).
  // canStep(fx, fy, tx, ty) says whether the body may step from tile (fx,fy) into the next
  // tile (tx,ty). pos is changed in place. Returns the distance moved.
  function _slideBody(pos, axis, sign, dist, h, canStep) {
    const across = axis === 'x' ? pos.y : pos.x;
    const rows = _spanTiles(across, h);
    const start = pos[axis];
    let left = dist;
    for (let guard = 0; guard < 1000 && left > PIXEL_EPS; guard++) {
      const lead = pos[axis] + sign * h;
      // the next tile edge at or ahead of the leading side (edges lie on k + 0.5). A lead exactly
      // on an edge has not crossed it yet: a crossing always leaves the lead just past the edge.
      const edge = sign > 0 ? Math.ceil(lead - 0.5) + 0.5 : Math.floor(lead - 0.5) + 0.5;
      const gap = Math.abs(edge - lead);
      if (left < gap) {
        pos[axis] += sign * left;
        break;
      }
      // at the edge: the tile on its near side and the tile beyond, in every covered row
      const near = Math.round(edge - 0.5 * sign);
      const far = near + sign;
      const open = rows.every(t => (axis === 'x' ? canStep(near, t, far, t) : canStep(t, near, t, far)));
      if (!open) {
        pos[axis] = edge - sign * PIXEL_EPS - sign * h;   // stop just short of the edge
        break;
      }
      pos[axis] = edge + sign * PIXEL_EPS - sign * h;     // just past it
      left -= gap;
    }
    return Math.abs(pos[axis] - start);
  }

  // dir: 2 down, 4 left, 6 right, 8 up. Returns the distance moved.
  function _pixelSlide(pos, dir, dist, h, canStep) {
    if (dir === 4 || dir === 6) return _slideBody(pos, 'x', dir === 6 ? 1 : -1, dist, h, canStep);
    if (dir === 2 || dir === 8) return _slideBody(pos, 'y', dir === 2 ? 1 : -1, dist, h, canStep);
    return 0;
  }

  // One tile step for the body: the side rule (isMapPassable) and the characters on the next
  // tile, as canPass checks them. The map edge blocks; through lets the player pass.
  function _pixelCanStep(fx, fy, tx, ty) {
    if (!$gameMap.isValid(tx, ty)) return false;
    if ($gamePlayer.isThrough() || $gamePlayer.isDebugThrough()) return true;
    const d = tx > fx ? 6 : tx < fx ? 4 : ty > fy ? 2 : 8;
    if (!$gamePlayer.isMapPassable(fx, fy, d)) return false;
    return !$gamePlayer.isCollidedWithCharacters(tx, ty);
  }

  // The pixel body owns the player's position except in a vehicle or a forced move route.
  function _pixelOwns(p) {
    return PIXEL_MOVE && !p.isInVehicle() && !p.isMoveRouteForcing();
  }

  // A guard holds the body where it stands: a pixel-owned player keeps its real position (no snap
  // to a tile). A tile-mode player is snapped to its tile, as before.
  function _guardHoldPosition(p) {
    if (_pixelOwns(p)) {
      p._x = Math.round(p._realX);
      p._y = Math.round(p._realY);
      return;
    }
    p._x     = Math.round(p._x);
    p._y     = Math.round(p._y);
    p._realX = p._x;
    p._realY = p._y;
  }

  // The body's centre: the position moved down by PIXEL_BODY_DY (the body's bottom edge is at the feet).
  function _bodyCentre(p) {
    return { x: p._realX, y: p._realY + PIXEL_BODY_DY };
  }

  // The body box of a creature (the player, or an event on its real position): its centre and half-size, in tile units.
  // Where the centre sits comes from the body's direction (bodyDirOf): d = PIXEL_FOOT_Y - h from the position, on the side
  // the direction names. Down (the default, and the player's) puts the bottom edge at the feet; up, left and right are the
  // mirror images of it; mid puts the centre on the position.
  function _bodyBox(ch) {
    const h = bodyHalfOf(ch);
    const d = PIXEL_FOOT_Y - h;
    switch (bodyDirOf(ch)) {
      case 'up':    return { x: ch._realX,     y: ch._realY - d, h: h };
      case 'left':  return { x: ch._realX - d, y: ch._realY,     h: h };
      case 'right': return { x: ch._realX + d, y: ch._realY,     h: h };
      case 'mid':   return { x: ch._realX,     y: ch._realY,     h: h };
      default:      return { x: ch._realX,     y: ch._realY + d, h: h };   // down
    }
  }

  // A body's shape, read once per event and kept on it: its half-size and the direction its box is set in. The player is
  // always the default (PIXEL_BODY_HALF, down). An event reads <bodySize: n> or <bodySize: n, dir>: n is the full width in
  // tiles; dir is up, down, left, right or mid (the default is down). Its Enemies database note comes first, then its
  // event comments.
  const BODY_DIRS = ['up', 'down', 'left', 'right', 'mid'];
  const BODY_DEFAULT = { half: PIXEL_BODY_HALF, dir: 'down' };
  const BODY_TAG_RE = /<bodySize:\s*([+-]?\d*\.?\d+)\s*(?:,\s*([A-Za-z]+)\s*)?>/i;

  // The <bodySize> tag in a text: { size, dir }, or null when there is none or its size is not positive.
  function _parseBodyTag(text) {
    const m = typeof text === 'string' ? text.match(BODY_TAG_RE) : null;
    if (!m) return null;
    const size = Number(m[1]);
    if (!(size > 0)) return null;
    let dir = m[2] ? m[2].toLowerCase() : 'down';
    if (BODY_DIRS.indexOf(dir) < 0) {
      console.warn('[ABS] Unknown <bodySize: ' + m[1] + ', ' + m[2] + '> direction: using down.');
      dir = 'down';
    }
    return { size: size, dir: dir };
  }

  // The <bodySize> tag of an event: its Enemies database note, else its event comments
  function _bodyTagOf(ev) {
    const enemyId = ABS.Notetag.fromComments(ev, 'enemy', 0, 'number');
    const data = enemyId > 0 && $dataEnemies ? $dataEnemies[enemyId] : null;
    return _parseBodyTag(data ? data.note : null) || _parseBodyTag(ABS.Notetag.allComments(ev));
  }

  function _bodySpecOf(ch) {
    if (!ch || typeof ch.eventId !== 'function') return BODY_DEFAULT;   // the player
    if (ch._absBody === undefined) {
      const tag = _bodyTagOf(ch);
      ch._absBody = tag ? { half: tag.size / 2, dir: tag.dir } : BODY_DEFAULT;
    }
    return ch._absBody;
  }

  // The half-size of a body, in tiles
  function bodyHalfOf(ch) { return _bodySpecOf(ch).half; }

  // The direction a body's box is set in (see _bodyBox)
  function bodyDirOf(ch) { return _bodySpecOf(ch).dir; }

  // The point of a box nearest to (x, y): the position clamped into the box (the position itself, when it is inside)
  function _closestOnBox(box, x, y) {
    return {
      x: Math.min(Math.max(x, box.x - box.h), box.x + box.h),
      y: Math.min(Math.max(y, box.y - box.h), box.y + box.h),
    };
  }

  // Whether a body box touches the melee band from (fromX, fromY): the band runs along the unit vector v from a - 0.5 to
  // b + 0.5 tiles, and BAND_LATERAL_HALF to each side of v. Separating axes (the box's two sides, the band's two sides):
  // a box that no axis separates touches. A position that is not a number touches nothing.
  function _boxHitsBand(box, fromX, fromY, v, a, b) {
    if (![box.x, box.y, box.h, fromX, fromY].every(Number.isFinite)) return false;
    const w = { x: -v.y, y: v.x };
    const cx = fromX + v.x * (a + b) / 2;   // the band's centre
    const cy = fromY + v.y * (a + b) / 2;
    const half = (b - a + 1) / 2;            // half the band's depth
    const axes = [{ x: 1, y: 0 }, { x: 0, y: 1 }, v, w];
    for (const L of axes) {
      const gap = Math.abs((box.x - cx) * L.x + (box.y - cy) * L.y);
      const boxR = box.h * (Math.abs(L.x) + Math.abs(L.y));
      const bandR = half * Math.abs(v.x * L.x + v.y * L.y) + BAND_LATERAL_HALF * Math.abs(w.x * L.x + w.y * L.y);
      if (gap > boxR + bandR) return false;
    }
    return true;
  }

  // Where the stretch a->b first touches a creature's body box, as a fraction t of the stretch (0 = at a, 1 = at b);
  // -1 when it misses. A stretch that starts inside the box touches at 0; a point (a = b) touches when it lies in it.
  // The tests are written so that a missing position (NaN) never touches: an unplaced body is not hit.
  function bodyContactT(ch, ax, ay, bx, by) {
    const box = _bodyBox(ch);
    let t0 = 0, t1 = 1;
    const axes = [[ax, bx - ax, box.x], [ay, by - ay, box.y]];
    for (const [p0, d, c] of axes) {
      const lo = c - box.h, hi = c + box.h;
      if (Math.abs(d) < 1e-12) {
        if (!(p0 >= lo && p0 <= hi)) return -1;
        continue;
      }
      let ta = (lo - p0) / d;
      let tb = (hi - p0) / d;
      if (ta > tb) { const s = ta; ta = tb; tb = s; }
      t0 = Math.max(t0, ta);
      t1 = Math.min(t1, tb);
      if (!(t0 <= t1)) return -1;
    }
    return t0;
  }

  // How far the body could slide in dir from where it stands (a dry run: nothing moves).
  function _pixelFreeDistance(p, dir, dist) {
    const pos = _bodyCentre(p);
    return _pixelSlide(pos, dir, dist, PIXEL_BODY_HALF, _pixelCanStep);
  }

  // Moves the body up to dist tiles in dir and updates the tile. A walk (walking = true) moves
  // the followers one step when the tile changes, as a tile step did, and reports a blocked
  // step to the touch events in front. A jump glide (walking = false) does neither.
  function _pixelMoveBy(p, dir, dist, walking) {
    const pos = _bodyCentre(p);
    const moved = _pixelSlide(pos, dir, dist, PIXEL_BODY_HALF, _pixelCanStep);
    if (moved > PIXEL_EPS * 100) {
      const tx = Math.round(pos.x);
      const ty = Math.round(pos.y - PIXEL_BODY_DY);
      if (walking && (tx !== p._x || ty !== p._y)) p._followers.updateMove();
      p._x = tx;
      p._y = ty;
      p._realX = pos.x;
      p._realY = pos.y - PIXEL_BODY_DY;
      p._pixelMoved = true;
      if (walking) p.increaseSteps();
    } else {
      p._pixelMoved = false;
      if (walking) p.checkEventTriggerTouchFront(dir);
    }
    return moved;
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

  // One place for every enemy defeat: clear its data (so AI and hit tests skip
  // it), then announce it. The event stays on the map: its body page is set by
  // ABS_Death from battle:defeat, and ABS_Death can respawn it later.
  function _onEnemyDefeated(event, data) {
    if ($gameMap._absEnemyData) $gameMap._absEnemyData[event.eventId()] = null;
    if (_mapData()) _mapData().enemyData[event.eventId()] = null;
    ABS.emit('battle:defeat', event, data);
  }

  // The player's melee aim: the cursor from the player's real position (ABS_Skill), else the
  // facing. The band follows it; the knockback takes its nearest of the four directions.
  function _meleeAim(fromX, fromY) {
    const cursor = ABS.Skill && ABS.Skill.aimToCursor ? ABS.Skill.aimToCursor(fromX, fromY) : null;
    return cursor || ABS.Math2.dirToVector($gamePlayer.direction());
  }

  // The nearest of the four directions to an aim (the knockback is still four-way)
  function _cardinalOf(v) {
    if (Math.abs(v.x) >= Math.abs(v.y)) return v.x >= 0 ? 6 : 4;
    return v.y >= 0 ? 2 : 8;
  }

  /**
   * A player's melee hit with skill `skillId`: the basic attack (ATTACK, left click), or a
   * melee skill cast from a quickslot (ABS_Skill). The band follows the cursor aim (the facing
   * without one). RM's damage formula, animation, AP and stagger, and <chem> element come from
   * that skill; the knockback from that skill, else the weapon (ABS.Combat.knockbackOf).
   */
  function _executeMelee(skillId = ATTACK_SKILL_ID) {
    const actor = ABS.getLeader();
    if (!actor) return;
    const skill = $dataSkills && $dataSkills[skillId];
    if (!skill) return;

    // Stamina cost
    const actorData = ABS.Character.getActorData(actor);
    ABS.Character.consumeStamina(actorData, ABS.Character.STAMINA_COST_ATTACK);
    _openWindow(ATTACK_MOTION_FRAMES);

    // The aim's origin (ABS_Skill): the point the aim line, the band and the shots all start from
    const from = ABS.Skill && ABS.Skill.aimOrigin ? ABS.Skill.aimOrigin() : { x: $gamePlayer._realX, y: $gamePlayer._realY };
    const aim = _meleeAim(from.x, from.y);
    const knockDir = _cardinalOf(aim);
    const band = _meleeBand(skillId);
    const hits = _findBandHits(from.x, from.y, aim, band.a, band.b, skillId);
    // The swing's band for the aim view (ABS_Skill; display only: the hits are found above)
    if (ABS.Skill && ABS.Skill.showMeleeBand) ABS.Skill.showMeleeBand(from.x, from.y, aim, band.a, band.b, ATTACK_MOTION_FRAMES);

    // Get weapon properties — Primary hand via EquipmentManager, NOT
    // actor.weapons()[0], which silently reads the wrong hand whenever
    // the other hand is empty.
    const primaryWeapon  = ABS.EquipmentManager.getPrimaryHand(actor);
    const knockbackTiles = ABS.Combat.knockbackOf(primaryWeapon, skill);

    // Animation on player: the skill's own, or RM's animation 1 when it has none
    const animationId = skill.animationId > 0 ? skill.animationId : 1;
    if ($dataAnimations?.[animationId]) {
      $gameTemp.requestAnimation([$gamePlayer], animationId);
    }

    let anyHit = false;
    for (const event of hits) {
      const data = _getEnemyData(event.eventId());
      if (!data) continue;

      const roll = _playerAttackDamage(actor, event, skillId);
      const damage = roll.value;
      data.hp -= damage;
      _emitDamage(event, damage, roll.critical);

      // AP and stagger: the skill's own tags when it sets them, else the weapon's (ABS_Combat)
      const apDealt = ABS.Combat.hitEnemy(event.eventId(), primaryWeapon, skill, actorData);
      // The skill's element (<chem>), applied on the hit; a skill with none applies nothing (ABS_Skill)
      if (ABS.Skill) ABS.Skill.applyElementOf(skillId, event.eventId());

      // Knockback
      _applyKnockback(event, knockDir, knockbackTiles);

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
      if (data.hp <= 0) _onEnemyDefeated(event, data);

      ABS.emit('battle:hit', $gamePlayer, event, damage, apDealt);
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

  // The Guard State (GUARD_STATE_ID) mirrors _guardState: it is on the leader while a
  // guard is under way, so its memo tags apply then. Every change of _guardState goes here.
  function _setGuardState(next) {
    const was = _guardState;
    if (next === was) return;
    _guardState = next;
    if (was === 'none') {
      const actor = ABS.getLeader();
      if (actor) {
        _guardActorId = actor.actorId();
        actor.addState(GUARD_STATE_ID);
      }
    } else if (next === 'none') {
      _detachGuardState();
    }
  }

  function _detachGuardState() {
    const actor = (_guardActorId && $gameActors) ? $gameActors.actor(_guardActorId) : null;
    if (actor) actor.removeState(GUARD_STATE_ID);
    _guardActorId = 0;
  }

  // A Guard State with no guard under way (for example one left over from a load) is removed
  function _reconcileGuardState() {
    const actor = ABS.getLeader();
    if (actor && actor.isStateAffected(GUARD_STATE_ID)) actor.removeState(GUARD_STATE_ID);
  }

  function _startJustGuard() {
    _playGuardStartSe();
    _setGuardState('just');
    _justGuardTimer = JUST_GUARD_FRAMES;
    _guardCooldown  = 0;
    _guardMinTimer  = GUARD_MIN_FRAMES;
    _openWindow(GUARD_MIN_FRAMES);

    // Hold the body where it stands (a pixel-owned player is not snapped to a tile)
    _guardHoldPosition($gamePlayer);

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
      // Adjacent enemies are NOT staggered here. Stagger freezes their AI,
      // which cancels a wind-up in progress, so their projectile never
      // launches and the guard has nothing to parry. A real melee parry
      // staggers the attacker in receiveDamage().
      _justGuardTimer--;
      if (_justGuardTimer <= 0) {
        if (ABS.Controls.isHeld('GUARD') || _guardMinTimer > 0) {
          _setGuardState('held');
        } else {
          _setGuardState('none');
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
        _setGuardState('none');
        _guardCooldown = GUARD_COOLDOWN_FRAMES;
      }
    }
  }

  // White glow on the player's sprite while the Just Guard window is open. Set each frame
  // while needed (a rebuilt sprite gets it on the next frame); cleared when the window ends.
  let _glowOn = false;
  function _updateJustGuardGlow() {
    const set = SceneManager._scene && SceneManager._scene._spriteset;
    const spr = set && set._characterSprites
      ? set._characterSprites.find(s => s._character === $gamePlayer) : null;
    if (_guardState === 'just') {
      if (spr) spr.setBlendColor([255, 255, 255, JUST_GUARD_GLOW_ALPHA]);
      _glowOn = true;
    } else if (_glowOn) {
      if (spr) spr.setBlendColor([0, 0, 0, 0]);
      _glowOn = false;
    }
  }

  /**
   * Incoming HP damage to the player: guard, i-frames, OD gain, death check.
   * @param {number} dmg                    damage before the guard (RM's formula, already computed)
   * @param {Object|null} sourceEnemyData   the shooter's data: its database stagger (projectiles)
   * @param {Game_Event|null} sourceEvent   the shooter: sets the hit's direction (null = unknown)
   * @param {boolean} isMelee
   * @param {Object} [opts]
   * @param {boolean} [opts.magical]        a magic hit: GRmagic applies while guarding
   * @param {boolean} [opts.critical]       a critical hit: the damage popup is critical and the sound plays
   * @param {number} [opts.staggerSkillId]  a melee skill: its <stagger>, else the enemy's database one, staggers the player
   * @param {Object} [opts.meleeEnemyData]   the attacking enemy's battle data (with staggerSkillId)
   * @returns {number} HP lost
   */
  function receiveDamage(dmg, sourceEnemyData, sourceEvent, isMelee = false, opts = {}) {
    if (_playerIFrames > 0) return 0;

    const actor = ABS.getLeader();
    if (!actor) return 0;

    const direction = sourceEvent ? _guardDirection(sourceEvent) : null;
    if (isMelee) console.log(`[ABS] melee hit: guard ${_guardState}, from ${direction}`);

    // Just Guard: full invuln + stagger melee. Front hits only; a side or rear hit
    // in the window is a held-guard hit (below)
    if (_guardState === 'just' && direction === 'front') {
      if (isMelee && sourceEvent) {
        // A melee parry nullifies the hit (0 below). The attacker takes the player's AP
        // damage from the primary-hand weapon, and is staggered (ABS_Combat)
        const ad = ABS.Character.getActorData(actor);
        const weapon = ABS.EquipmentManager.getPrimaryHand(actor);
        ABS.Combat.parryHit(sourceEvent.eventId(), weapon, ad, STAGGER_ENEMY_FRAMES);
        ABS.emit('battle:guardParry', $gamePlayer, sourceEvent);
        // OD gain on Just Guard
        ABS.Character.odOnJustGuard(ad, actor);
        if (_justGuardRefundEnabled) {
          ABS.Character.restoreStamina(ad, JUST_GUARD_STAMINA_REFUND);
          _guardSustained = true;
        }
      }
      _onJustGuardSuccess();
      hitStop(HITSTOP_PARRY_FRAMES);
      return 0;
    }

    // Held guard covers every direction: GuardRate and the direction's tag set the
    // reduction. The cost (stamina, GP) is paid on every guarded hit.
    const guarded = _guardState === 'held' || _guardState === 'just';
    let finalDmg = Math.max(0, Math.round(dmg));
    if (guarded) {
      finalDmg = Math.round(finalDmg * (1 - _guardReduction(actor, direction, !!opts.magical) / 100));
      // Stamina lost in proportion to the damage taken
      ABS.Character.consumeStamina(
        ABS.Character.getActorData(actor),
        finalDmg * GUARD_HIT_STAMINA_PER_HP
      );
      // Guard gauge: each guarded hit costs GP; empty gauge breaks the guard
      _loseGuardGp(actor, GUARD_GP_PER_HIT);
    }

    actor.gainHp(-finalDmg);
    _emitDamage($gamePlayer, finalDmg, opts.critical);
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
    // Stagger: a melee hit carries its skill's <stagger>; a shot carries its shooter's database <stagger>.
    // The guard and the cast cancel are ABS_Combat's
    if (isMelee) {
      if (opts.staggerSkillId) ABS.Combat.enemyMeleeHitsPlayer(opts.staggerSkillId, opts.meleeEnemyData);
    } else if (sourceEnemyData) {
      ABS.Combat.enemyHitsPlayer(sourceEnemyData);
    }
    ABS.emit('battle:playerDamaged', finalDmg, sourceEvent, { guarded });

    if (actor.hp <= 0) {
      ABS.emit('battle:playerDeath');
      setTimeout(() => SceneManager.goto(Scene_Gameover), 0);
    }

    return finalDmg;
  }

  // Damage over time to the player (fire, from ABS_Chemistry): no guard and no
  // i-frames. The death is handled here as for a hit.
  function takeSustainedDamage(dmg) {
    const actor = ABS.getLeader();
    if (!actor || !(dmg > 0)) return;
    actor.gainHp(-dmg);
    ABS.emit('battle:damageNumber', $gamePlayer, dmg);
    if (actor.hp <= 0) {
      ABS.emit('battle:playerDeath');
      setTimeout(() => SceneManager.goto(Scene_Gameover), 0);
    }
  }

  //===========================================================================
  // ENEMY SKILL HITS ON THE PLAYER
  //===========================================================================

  // Guard reduction in percent for a hit from a direction: GuardRate plus the
  // direction's tag. A magic hit keeps only its GRmagic share of that reduction.
  const GUARD_DIR_TAG = { front: 'GRfront', side: 'GRside', rear: 'GRback' };

  function _guardReduction(actor, direction, magical) {
    const base   = ABS.Notetag.sumFromSources(actor, 'GuardRate', 0, 1);
    const dirTag = direction ? ABS.Notetag.sumFromSources(actor, GUARD_DIR_TAG[direction], 0, 1) : 0;
    let pct = Math.min(100, base + dirTag);
    if (magical) pct *= _guardMagicShare(actor);
    return Math.max(0, pct);
  }

  // GRmagic: the share (0-1) of a guard's reduction that still applies to magic.
  // Every source that has the tag multiplies it in; 1 (100%) without the tag.
  function _guardMagicShare(actor) {
    const sources = [];
    if (actor.currentClass?.()) sources.push(actor.currentClass());
    if (actor.equips?.()) sources.push(...actor.equips().filter(Boolean));
    if (actor.states?.()) sources.push(...actor.states());
    let share = 1;
    for (const obj of sources) {
      if (ABS.Notetag.has(obj, 'GRmagic')) {
        share *= Math.max(0, ABS.Notetag.getNumber(obj, 'GRmagic', 100)) / 100;
      }
    }
    return share;
  }

  /**
   * An enemy's skill hits the player: RM's damage formula from the enemy's
   * stand-in to the player, then the guard. sourceEnemyData (optional) gives the
   * shooter's database stagger; an element skill passes none, because ABS_Skill
   * calls its own stagger.
   * @param {number} skillId
   * @param {number} casterEventId
   * @param {Object|null} [sourceEnemyData]
   * @returns {number} HP lost
   */
  function hitPlayerBySkill(skillId, casterEventId, sourceEnemyData = null) {
    const skill   = $dataSkills && $dataSkills[skillId];
    const actor   = ABS.getLeader();
    const subject = _enemyStandIn(casterEventId);
    if (!skill || !actor || !subject) return 0;
    const formula = skill.damage && skill.damage.type !== 0;
    const roll    = formula ? _rmRoll(skillId, subject, actor) : { value: 0, critical: false };
    return receiveDamage(Math.max(0, roll.value), sourceEnemyData, $gameMap.event(casterEventId) || null, false, {
      magical: skill.hitType === 2,
      critical: roll.critical,
    });
  }

  /**
   * An enemy's melee skill (an Action Pattern with no element). It hits the player
   * when the player stands in the skill's melee band (<Range>: tiles in front of the
   * enemy, along its aim at the player: a free angle, or its facing on the player's tile);
   * otherwise it misses. The damage is RM's formula; the
   * guard and Just Guard parry apply; the stagger and the knockback follow the common rules.
   * @param {Game_Event} event
   * @param {number} skillId
   * @param {Object} enemyData   the enemy's battle data (the wind-up reach comes from its Action Patterns)
   * @returns {number} HP lost (0 for a miss or a skill with no damage)
   */
  function meleeHitPlayer(event, skillId, enemyData) {
    const skill = $dataSkills && $dataSkills[skillId];
    const actor = ABS.getLeader();
    if (!skill || !actor || !enemyData || !event) return 0;
    if (!skill.damage || skill.damage.type === 0) return 0;
    const band = _meleeBand(skillId);
    // The aim is the player's direction from the enemy (a free angle); the band runs along it
    const aim = _enemyAimOf(event);
    // The player's body box, reached from the enemy's position along the aim: the band test, then the sight
    const box = _bodyBox($gamePlayer);
    if (!_boxHitsBand(box, event._realX, event._realY, aim, band.a, band.b)) return 0;
    const near = _closestOnBox(box, event._realX, event._realY);
    if (!_meleeSightClear(event._realX, event._realY, near.x, near.y, _cornerRuleOf(skillId))) return 0;
    const subject = _enemyStandIn(event.eventId());
    if (!subject) return 0;
    const roll = _rmRoll(skillId, subject, actor);
    // The element (<chem>) lands unless the hit is nullified: i-frames, or a Just Guard parry
    // from the front. A held guard does not stop it, as for a projectile (ABS_Skill)
    const nullified = _playerIFrames > 0 || (_guardState === 'just' && _guardDirection(event) === 'front');
    const dealt = receiveDamage(Math.max(0, roll.value), null, event, true, {
      magical: false,
      critical: roll.critical,
      staggerSkillId: skillId,
      meleeEnemyData: enemyData,
    });
    if (!nullified && ABS.Skill) ABS.Skill.applyElementOf(skillId, ABS.Chemistry.PLAYER);
    // Knockback: the common rule (ABS.Combat.knockbackOf), pushing the player away from the
    // enemy along its four-way aim. A nullified hit pushes nothing.
    if (!nullified) _knockPlayer(_cardinalOf(aim), ABS.Combat.enemyMeleeKnockback(enemyData, skillId));
    return dealt;
  }

  // An enemy's melee aim: from its real position to the player's (a free angle). Its facing
  // when the player stands on its own spot.
  function _enemyAimOf(event) {
    const dx = $gamePlayer._realX - event._realX;
    const dy = $gamePlayer._realY - event._realY;
    const len = Math.hypot(dx, dy);
    if (!Number.isFinite(len) || len < 0.25) return ABS.Math2.dirToVector(event.direction());
    return { x: dx / len, y: dy / len };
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

    // Vanilla shift-dash stamina drain: only while the dash is really on ($gamePlayer.isDashing(),
    // which is _dashing, set by the pixel updateDashing), so a Shift press that does not dash costs nothing.
    if ($gamePlayer.isDashing() && ABS.Controls.isMoving()) {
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
    // A jump may be made while walking, as well as during a cast
    if ($gamePlayer.isJumping()) return;

    const dir = $gamePlayer.direction();
    let dx = 0, dy = 0;
    switch (dir) {
      case 2: dy =  1; break;
      case 4: dx = -1; break;
      case 6: dx =  1; break;
      case 8: dy = -1; break;
    }

    if (_pixelOwns($gamePlayer)) {
      // The pixel body slides up to JUMP_DISTANCE tiles, stopped by walls (the rule of a walk).
      // The hop covers the whole tiles of that slide; the body glides along in updateJump.
      const total = _pixelFreeDistance($gamePlayer, dir, JUMP_DISTANCE);
      const hop = Math.round(total);
      $gamePlayer.jump(dx * hop, dy * hop);
      $gamePlayer._x = Math.round($gamePlayer._realX);   // jump() moved the tile; the body decides
      $gamePlayer._y = Math.round($gamePlayer._realY);
      $gamePlayer._pixelGlide = total > PIXEL_EPS ? { dir: dir, left: total } : null;
      _playerIFrames = Math.max(_playerIFrames, JUMP_IFRAME_FRAMES);
      return;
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

  // The enemy shot list. Nothing fills it now (element shots are ABS_Skill's); ABS_TimeSkip reads it.
  function _getProjectiles() {
    return _mapData()?.projectiles ?? [];
  }

  // Just Guard reflects ranged hits from the FRONT only. A shot from the side or
  // the rear is a normal hit. Returns true when the caller must reverse the
  // projectile instead of applying damage. source: the shooter (an event, or a
  // virtual {x, y} point for a shot with no shooter event).
  function tryReflectProjectile(source) {
    if (_guardState !== 'just') return false;
    if (!source || _guardDirection(source) !== 'front') return false;
    _onJustGuardSuccess();
    hitStop(HITSTOP_PARRY_FRAMES);
    ABS.emit('battle:guardReflect', $gamePlayer);
    return true;
  }

  // Enemy HP regeneration. The Ex-Parameter 'HP Regeneration' (xparam 7) on the
  // enemy's database entry is the share of max HP regained per turn; one turn is
  // 180 frames (3 s). The same rule for every enemy, the test dummy included.
  // update() runs it, so hit stop and time stop pause it.
  const REGEN_TURN_FRAMES = 180;
  const TRAIT_XPARAM      = 22;
  const XPARAM_HRG        = 7;

  function _regenRateOf(data) {
    if (data._regenRate === undefined) {
      const db = ABS.AI.enemyDbOf(data.eventId);
      data._regenRate = (db?.traits ?? []).reduce(
        (r, t) => (t.code === TRAIT_XPARAM && t.dataId === XPARAM_HRG ? r + t.value : r), 0);
    }
    return data._regenRate;
  }

  function _tickEnemyRegen() {
    const all = $gameMap?._absEnemyData;
    if (!all) return;
    for (const data of Object.values(all)) {
      if (!data || data.hp <= 0) continue;
      data._regenTimer = (data._regenTimer ?? 0) + 1;
      if (data._regenTimer < REGEN_TURN_FRAMES) continue;
      data._regenTimer = 0;
      const rate = _regenRateOf(data);
      if (rate <= 0 || data.hp >= data.maxHp) continue;
      data.hp = Math.min(data.maxHp, data.hp + Math.floor(data.maxHp * rate));
    }
  }

  // Element skill damage (slice 4). RM's damage formula as Game_Action computes it:
  // the skill's own formula, element rate, pdr/mdr and variance. RM's Guard flag is
  // not applied. An enemy has no RM battler, so the formula reads a stand-in built
  // from its Enemies database entry.
  function _enemyStandIn(eventId) {
    const db = ABS.AI.enemyDbOf(eventId);
    if (!db) return null;
    const P = db.params || [];
    const traits = db.traits || [];
    const prodOf = (code, id) => traits
      .filter(t => t.code === code && t.dataId === id)
      .reduce((r, t) => r * t.value, 1);
    const param = id => (P[id] || 0) * prodOf(21, id);
    const sumOf = (code, id) => traits.filter(t => t.code === code && t.dataId === id).reduce((r, t) => r + t.value, 0);
    return {
      isActor: () => false,
      index:   () => -1,
      mhp: param(0), mmp: param(1), atk: param(2), def: param(3),
      mat: param(4), mdf: param(5), agi: param(6), luk: param(7),
      level: 1,
      grd: prodOf(23, 1), rec: prodOf(23, 2),
      cri: sumOf(22, 2), cev: sumOf(22, 3),
      pdr: prodOf(23, 6), mdr: prodOf(23, 7),
      elementRate:    id => prodOf(11, id),
      attackElements: () => [],
      isGuard:        () => false,
    };
  }

  // RM's damage formula, and RM's critical roll: { value, critical }
  function _rmRoll(skillId, subject, target) {
    const action = new Game_Action(subject);
    action.subject = () => subject;   // the formula reads a.mat etc. from this
    action.setSkill(skillId);
    action.applyGuard = damage => damage;   // ABS does the guard (direction tags); RM's Guard flag is not applied
    // RM's critical roll: the skill's critical flag, and the subject's cri against the target's cev
    const critical = Math.random() < action.itemCri(target);
    return { value: action.makeDamageValue(target, critical), critical: critical };
  }

  function _rmDamage(skillId, subject, target) {
    return _rmRoll(skillId, subject, target).value;
  }

  // A player's element shot hits a living enemy (ABS_Skill calls this). Returns the HP dealt.
  function damageEnemyBySkill(event, skillId, subject) {
    const skill = $dataSkills && $dataSkills[skillId];
    if (!skill || !skill.damage || skill.damage.type === 0) return 0;
    const eventId = event.eventId();
    const data = _getEnemyData(eventId);
    if (!data || data.hp <= 0 || !subject) return 0;
    const target = _enemyStandIn(eventId);
    if (!target) return 0;
    const roll = _rmRoll(skillId, subject, target);
    const dealt = Math.max(0, roll.value);
    data.hp = Math.max(0, data.hp - dealt);
    _emitDamage(event, dealt, roll.critical);
    if (data.hp <= 0) _onEnemyDefeated(event, data);
    ABS.emit('battle:hit', $gamePlayer, event, dealt, 0);
    console.log(`[ABS] skill ${skillId}: ${dealt} damage to event ${eventId}, HP ${data.hp}/${data.maxHp}`);
    return dealt;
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

  // updateMove: halt tile-slide animation during Just Guard; the pixel body sets its own position
  const _Game_Player_updateMove = Game_Player.prototype.updateMove;
  Game_Player.prototype.updateMove = function () {
    if (_guardState === 'just') return;
    if (_pixelOwns(this)) return;
    _Game_Player_updateMove.call(this);
  };

  // Pixel walk (SECTION 4b): the player's position is a real point, and its tile is the rounding
  const _Game_Player_isMoving = Game_Player.prototype.isMoving;
  Game_Player.prototype.isMoving = function () {
    if (_pixelOwns(this)) return this._pixelMoved === true;
    return _Game_Player_isMoving.call(this);
  };

  const _Game_Player_moveByInput = Game_Player.prototype.moveByInput;
  Game_Player.prototype.moveByInput = function () {
    this._pixelMoved = false;
    if (!_pixelOwns(this)) return _Game_Player_moveByInput.call(this);
    if (this.isJumping()) return;              // the jump glide moves the body (updateJump)
    if (!this.canMove()) return;
    const dir = this.getInputDirection();
    if (dir <= 0) return;
    $gameTemp.clearDestination();
    this.setDirection(dir);
    const dist = this.distancePerFrame();
    if (dist > 0) _pixelMoveBy(this, dir, dist, true);
  };

  // The jump's ground movement: the glide that _executeJump sets up, spread over the jump's frames
  const _Game_Player_updateJump = Game_Player.prototype.updateJump;
  Game_Player.prototype.updateJump = function () {
    if (!_pixelOwns(this)) return _Game_Player_updateJump.call(this);
    const g = this._pixelGlide;
    if (g) {
      const step = g.left / Math.max(1, this._jumpCount);
      const moved = _pixelMoveBy(this, g.dir, step, false);
      g.left = (moved < step - PIXEL_EPS || this._jumpCount <= 1) ? 0 : g.left - step;
      if (g.left <= PIXEL_EPS) this._pixelGlide = null;
    }
    this._jumpCount--;
    this.refreshBushDepth();
  };

  // updateDashing: the engine skips this update while isMoving() is true. A pixel walk is moving on
  // every frame of a walk, so the Shift dash froze at the state it had when the walk began: a Shift
  // pressed after the direction did nothing until the player stopped. A pixel-owned player updates
  // it every frame with the engine's own rule.
  const _Game_Player_updateDashing = Game_Player.prototype.updateDashing;
  Game_Player.prototype.updateDashing = function () {
    if (!_pixelOwns(this)) return _Game_Player_updateDashing.call(this);
    if (this.canMove() && !this.isInVehicle() && !$gameMap.isDashDisabled()) {
      this._dashing = this.isDashButtonPressed() || $gameTemp.isDestinationValid();
    } else {
      this._dashing = false;
    }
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
  // Real positions: a creature's, or a shot's virtual point (x, y) when it has no real position.
  function _guardDirection(sourceEvent) {
    const sx = sourceEvent._realX !== undefined ? sourceEvent._realX : sourceEvent.x;
    const sy = sourceEvent._realY !== undefined ? sourceEvent._realY : sourceEvent.y;
    const dx = sx - $gamePlayer._realX;
    const dy = sy - $gamePlayer._realY;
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
      _setGuardState('none');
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
    _setGuardState('none');
    _justGuardTimer = 0;
    _guardCooldown  = GUARD_COOLDOWN_FRAMES;
    _attackCooldown = 0;   // ends the Attack pose immediately

    // Discard buffered inputs so they do not fire when exhaustion ends
    _drainActions();

    ABS.Character.applyStatus(data, 'EXHAUSTED', _rollDbDuration(EXHAUSTED_STATE_ID));
    AudioManager.playSe({ name: EXHAUSTED_VOICE_SE, volume: 90, pitch: 100, pan: 0 });
    ABS.emit('battle:exhausted', actor);
  }

  function setJustGuardRefund(enabled) {
    _justGuardRefundEnabled = !!enabled;
  }

  // The leader is incapacitated: staggered, Broken or Exhausted
  function _isLeaderIncapacitated() {
    const actor = ABS.getLeader();
    return !!actor && ABS.Character.isIncapacitated(ABS.Character.getActorData(actor));
  }

  // End a guard that is under way (Just Guard or Held) at once
  function _endGuardNow() {
    if (_guardState === 'none') return;
    _setGuardState('none');
    _justGuardTimer = 0;
    _guardMinTimer  = 0;
    _guardCooldown  = GUARD_COOLDOWN_FRAMES;
  }

  // Discard buffered inputs, so a press made while locked out never fires later
  function _drainActions() {
    const discard = [
      ABS.Controls.ACTION.ATTACK,
      ABS.Controls.ACTION.GUARD_START,
      ABS.Controls.ACTION.JUMP,
      ABS.Controls.ACTION.OVERDRIVE,
    ];
    for (const action of discard) {
      while (ABS.Controls.consume(action)) { /* drain */ }
    }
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

    // The guard belongs to the leader it began with: a switch ends it
    if (_guardState !== 'none') {
      const leader = ABS.getLeader();
      if (!leader || leader.actorId() !== _guardActorId) _endGuardNow();
    } else {
      _reconcileGuardState();
    }

    // Incapacitated (staggered, Broken or Exhausted): the guard ends at once, and
    // buffered actions are dropped so none fires when it ends
    if (_isLeaderIncapacitated()) {
      _endGuardNow();
      _drainActions();
    }

    // Always update
    _updateGuard();
    _updateJustGuardGlow();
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
    _tickEnemyRegen();
    _updateOverdrive();

    // Consume buffered actions when not blocked by message/event
    const blocked =
      $gameMessage?.isBusy?.() || $gameMap?.isEventRunning?.();
    if (blocked) return;

    // ATTACK. A cast holds the attack: a press during a cast is dropped.
    if (ABS.Skill && ABS.Skill.isCasting()) {
      while (ABS.Controls.consume(ABS.Controls.ACTION.ATTACK)) { /* drain */ }
    } else if (_attackCooldown <= 0 &&
        !ABS.Character.isIncapacitated(
          ABS.Character.getActorData(ABS.getLeader())
        ) &&
        ABS.Controls.consume(ABS.Controls.ACTION.ATTACK)) {
      _executeMelee();
      _attackCooldown = ATTACK_COOLDOWN_FRAMES;
    }

    // JUMP
    if (!_isExhausted() && !_isLeaderIncapacitated() && ABS.Controls.consume(ABS.Controls.ACTION.JUMP)) {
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
  // GUARD INDICATOR — the Guard State's icon above the leader while a guard is
  // under way. The field menu cannot be opened during a guard, so this is the
  // on-map sign of it.
  //===========================================================================
  function _updateGuardIcon(set) {
    if (typeof Sprite === 'undefined' || typeof ImageManager === 'undefined') return;
    let sp = set._absGuardIcon;
    if (_guardState === 'none' || !$gamePlayer) {
      if (sp) sp.visible = false;
      return;
    }
    if (!sp) {
      sp = new Sprite(ImageManager.loadSystem('IconSet'));
      sp.anchor.x = 0.5;
      sp.anchor.y = 1;
      set.addChild(sp);
      set._absGuardIcon = sp;
    }
    if (!sp._absFramed && sp.bitmap && sp.bitmap.isReady()) {
      const st = $dataStates[GUARD_STATE_ID];
      const ic = st ? st.iconIndex : 0;
      sp.setFrame((ic % 16) * 32, Math.floor(ic / 16) * 32, 32, 32);
      sp._absFramed = true;
    }
    sp.x = $gamePlayer.screenX();
    sp.y = $gamePlayer.screenY() - $gameMap.tileHeight();
    sp.visible = true;
  }

  const _Spriteset_Map_update = Spriteset_Map.prototype.update;
  Spriteset_Map.prototype.update = function () {
    _Spriteset_Map_update.call(this);
    _updateGuardIcon(this);
  };

  //===========================================================================
  // SAVE / LOAD
  //===========================================================================
  ABS.Save.register(
    'ABS_Battle',
    () => ({
      attackCooldown: _attackCooldown,
      playerIFrames:  _playerIFrames,
      guardCooldown:  _guardCooldown,
    }),
    (d) => {
      if (!d) return;
      _attackCooldown = d.attackCooldown ?? 0;
      _playerIFrames  = d.playerIFrames  ?? 0;
      // The guard is not saved: it ends at a save, and _reconcileGuardState removes its State
      _guardState     = 'none';
      _guardActorId   = 0;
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

    // Called externally to deal damage to the player
    receiveDamage,

    // Damage over time to the player (fire)
    takeSustainedDamage,

    // Just Guard reflection for projectiles (returns true = reverse the shot)
    tryReflectProjectile,

    // The player's pixel body (SECTION 4b): a pixel-owned player is not snapped to its tile (ABS_Skill)
    pixelOwns: _pixelOwns,

    // Body contact for projectiles (ABS_Skill): where a stretch first touches a creature's body box, as a fraction
    bodyContactT,
    bodyBoxOf: _bodyBox,
    bodyDirOf,
    boxHitsBand: _boxHitsBand,
    closestOnBox: _closestOnBox,

    // Hit stop (ABS.TimeStop.isFrozen() includes it)
    hitStop,
    isHitStopped,

    // Data accessors for rendering plugins
    getProjectiles:  _getProjectiles,
    getAfterimages:  _getAfterimages,
    getEnemyData:    _getEnemyData,

    // Chemistry (ABS_Chemistry) ends a creature whose sustained damage reached 0 HP
    defeatEnemy:     (event, data) => _onEnemyDefeated(event, data),

    // The stand-in battler of an enemy event: the attacker or target in RM's formula (ABS_Skill)
    standInOf:       _enemyStandIn,

    // Element skill HP damage to a living enemy (ABS_Skill, RM damage formula)
    damageEnemyBySkill,

    // An enemy's skill hits the player: RM's damage formula, then the guard (projectiles, ABS_Skill)
    hitPlayerBySkill,

    // The player's melee skill, cast from a quickslot or key (ABS_Skill)
    executeMelee: _executeMelee,

    // An enemy's melee skill: in reach, RM's formula, the guard and the parry (ABS_AI)
    meleeHitPlayer,

    // Per-frame update
    update,

    // Constants
    JUST_GUARD_FRAMES,
    STAGGER_ENEMY_FRAMES,
    IMPACT_ANIMATION_ID,
    SANDEVISTAN_COLORS,
    SANDEVISTAN_AFTERIMAGE_LIFE,
    // A skill's <Range> in tiles (ABS_Skill)
    rangeOf,
  };

})();

//=============================================================================
// Confirm load
//=============================================================================
console.log('[ABS] Battle v1.0.0 loaded.');

