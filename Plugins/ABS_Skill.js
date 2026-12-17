//=============================================================================
// ABS_Skill.js
//=============================================================================
/*:
 * @target MZ
 * @plugindesc [ABS] Skill — one skill runtime for the player, allies and
 * enemies: element projectiles (fire, water) that light or wet what they
 * hit, quickslots 1-4, and cooldowns. Depends on ABS_Core, ABS_Battle and
 * ABS_Chemistry. Load after ABS_Chemistry.
 * @author Claude (Anthropic AI)
 *
 * @param SlotKey1
 * @text Quickslot 1 Key
 * @type string
 * @default Digit1
 *
 * @param SlotKey2
 * @text Quickslot 2 Key
 * @type string
 * @default Digit2
 *
 * @param SlotKey3
 * @text Quickslot 3 Key
 * @type string
 * @default Digit3
 *
 * @param SlotKey4
 * @text Quickslot 4 Key
 * @type string
 * @default Digit4
 *
 * @param Slot1
 * @text Quickslot 1 Skill
 * @desc Skill for quickslot 1 (0 = empty). Read once; the slot is then kept in the save.
 * @type skill
 * @default 0
 *
 * @param Slot2
 * @text Quickslot 2 Skill
 * @type skill
 * @default 0
 *
 * @param Slot3
 * @text Quickslot 3 Skill
 * @type skill
 * @default 0
 *
 * @param Slot4
 * @text Quickslot 4 Skill
 * @type skill
 * @default 0
 *
 * @param AimView
 * @text Aim view
 * @desc The cursor, the aim line and the enemies it reaches, and a melee swing's band. Display only: no hit changes.
 * @type boolean
 * @default true
 *
 * @param AimLineTiles
 * @text Aim line length
 * @desc How far the aim line reaches, in tiles, before it stops at the first wall.
 * @type number
 * @default 6
 *
 * @help
 * ============================================================
 * ABS_Skill — Skills, Quickslots, Element Projectiles
 * ============================================================
 *
 * One runtime for everyone. A skill is an RPG Maker skill (Skills
 * database). The player, an ally or an enemy casts it with
 * ABS.Skill.use(skillId, { caster, dir }).
 *
 * SKILL NOTETAGS (Skills database > Note)
 *   <chem: fire 2>     the skill applies an element: fire or water, strength 1-3.
 *                      Any skill type: a melee hit applies it too (ABS_Battle).
 *   <Range: n>         element shot: it vanishes on tile n from its caster
 *                      (default 6). <Range: a~b>: born on tile a, vanishes on
 *                      tile b (3~10: it appears 3 tiles ahead). Melee skills: the
 *                      tiles they hit (ABS_Battle).
 *   <cooldown: N>      real seconds before the same caster may cast this
 *                      skill again (default 1). Each skill has its own
 *                      cooldown; it starts when the skill fires.
 *   <castTime: N>      frames of casting before it fires (default 0 = instant).
 *                      A cast that is cancelled costs no cooldown.
 *   <castSpeed: N>     the caster's move speed while casting, in percent of
 *                      normal (default 0 = stands still; 100 = normal)
 *   <duration: n>      frames a projectile lasts, then it vanishes (any projectile).
 *                      No tag: it ends at its range, a wall or a hit. A stopped
 *                      shot with no tag hangs until a hit or a map change.
 *
 * SKILL TYPE (Skills database > Skill Type)
 *   2 원거리 (ranged)  a projectile. An element shot with <chem>; a plain
 *                      arrow (no element, RM's damage formula) without it.
 *   1 근거리 (melee)   a melee hit: the band of ABS_Battle, cast like any skill
 *                      (from a quickslot). <chem> applies on a hit.
 *   3-5                not used: cannot be cast (use returns UNSUPPORTED).
 *   Speed (Invocation > Speed), -2000 to 2000: a projectile's speed. 0 = the
 *   player's normal walk speed (3.75 tiles per second), +100 = +100% (250 = 3.5x),
 *   -50 = half, -100 or less = 0: it hangs in the air until its <duration> ends.
 *
 * A projectile flies straight along its direction, one tile at a time.
 *   - A wall stops it. Nothing is applied.
 *   - The first target on a tile takes the element and stops it: a
 *     creature that is alive, or an object with a Weight or Burn tag.
 *     Fire goes through ABS_Chemistry ignite(), water through soak().
 *     An arrow applies no element.
 *   - Any other solid event (an NPC, a corpse) stops it with no effect.
 *   - The caster is never hit.
 * Flying projectiles are not saved; a map change removes them.
 *
 * QUICKSLOTS
 *   Keys SlotKey1-4 cast the skills in Slot1-4 for the party.
 *   Any skill of type 1 (melee) or 2 (ranged) may go in a slot.
 *   The bottom-left HUD shows each slot's skill, its key and the seconds
 *   left on its cooldown.
 *
 * CASTING
 *   use() starts a cast when castTime > 0; the skill fires when the cast
 *   completes. While casting, the facing is locked to the cast's direction,
 *   movement is castSpeed percent, attacks are blocked (ABS_Battle), and no
 *   other skill can be used (BUSY).
 *   The player cancels a cast by pressing the same skill key again: no shot,
 *   no cooldown. A cast also ends by firing, by a map change, by its caster's
 *   death, or by cancelCast() (a knockback later).
 *   A rooted cast (castSpeed 0) holds its caster on its tile, shown standing.
 *   The player's cast shows a small blue bar under the player.
 *
 * ENEMIES
 *   An enemy casts with ABS.Skill.use(skillId, { caster: event }) and
 *   stands still while it casts. ABS_AI chooses the skill.
 *   An enemy's projectile passes through other enemies (they are its side).
 *
 * PLAYER HIT
 *   An enemy's projectile that reaches the player's tile applies its element
 *   to the player through ABS_Chemistry, and its HP damage (RM's formula,
 *   then the guard). The
 *   player's own projectiles never hit the player.
 *
 * AIM VIEW (display only; it changes no hit)
 *   The cursor is a crosshair on the screen, and the mouse pointer is hidden on the map while the mouse is over the game canvas.
 *   The aim line runs from the player along the cursor, AimLineTiles long, and stops at the
 *   first closed edge (a ring there), judged as a projectile is. An enemy the line reaches before
 *   that wall is ringed amber; one on the line beyond the wall is dashed grey. A melee swing shows
 *   its band for the swing. AimView=false hides all of it.
 *
 * NOT YET
 *   Enemy melee (ABS_AI), types 3-5, element resistance, scope and size tags, skill graphics.
 * ============================================================
 */

'use strict';

if (typeof ABS === 'undefined') {
  throw new Error('ABS_Skill.js requires ABS_Core.js to be loaded first.');
}
if (!ABS.Battle) {
  throw new Error('ABS_Skill.js requires ABS_Battle.js to be loaded first.');
}
if (!ABS.Chemistry) {
  throw new Error('ABS_Skill.js requires ABS_Chemistry.js to be loaded first.');
}

ABS.registerPlugin('ABS_Skill', '1.0.0', ['ABS_Core', 'ABS_Battle', 'ABS_Chemistry']);

//=============================================================================
// ABS.Skill namespace
//=============================================================================
ABS.Skill = (() => {

  const P = PluginManager.parameters('ABS_Skill');

  const SLOT_COUNT       = 4;
  const SLOT_KEYS        = [1, 2, 3, 4].map(n => P['SlotKey' + n] || 'Digit' + n);
  const DEFAULT_RANGE    = 6;   // tiles
  const DEFAULT_COOLDOWN = 1;   // real seconds
  // The projectile speed: the skill's Speed (Invocation, -2000..2000) on the player's walk speed.
  // RM move speed 4 = 2^4 / 256 = 1/16 tile per frame = 3.75 tiles per second at 60 fps.
  const PLAYER_WALK_TILES_PER_SEC = 3.75;
  const SKILL_TYPE_MELEE  = 1;  // RM skill type 0001 = 근거리
  const SKILL_TYPE_RANGED = 2;  // RM skill type 0002 = 원거리
  const ARROW_COLOR = 'rgba(214,200,160,0.95)';

  // Results of use() and useSlot(): OK (fired), CASTING (a cast began),
  // CANCELLED (the same key ended the player's cast); the rest are refusals.
  // UNSUPPORTED: a skill type this runtime does not run (3-5), or an enemy's melee (ABS_AI)
  const OK = 1, CASTING = 2, CANCELLED = 3;
  const NO_SKILL = -1, BLOCKED = -2, COOLDOWN = -3, NO_SLOT = -4, BUSY = -5, UNSUPPORTED = -6;

  const ELEMENT_COLOR = {
    fire:  'rgba(255,120,30,0.95)',
    water: 'rgba(60,160,255,0.95)',
  };

  let _projectiles = [];          // in flight, on the current map
  const _cooldowns = new Map();   // caster key -> frames left
  const _casts     = new Map();   // caster key -> { info, caster, dir, left, total }
  const _bitmaps   = {};          // element (or 'arrow') -> shared Bitmap

  function _scene() {
    return (typeof SceneManager !== 'undefined' && SceneManager._scene) || null;
  }

  //===========================================================================
  // SKILL DATA
  //===========================================================================

  // The projectile speed in tiles per real second: the walk speed times (1 + Speed/100).
  // Speed -100 or less gives 0 (the projectile stops); between -100 and 0 it slows down.
  function _projectileSpeed(s) {
    const pct = Math.max(-100, Number(s.speed) || 0);
    return PLAYER_WALK_TILES_PER_SEC * (1 + pct / 100);
  }

  // The element a skill applies, from its <chem> tag, or null. Any skill type may carry it:
  // the type alone decides whether a skill is a projectile (_skillInfo).
  function elementOf(skillId) {
    const s = $dataSkills && $dataSkills[skillId];
    const m = s && (s.note || '').match(/<chem:\s*(fire|water)\s+([123])\s*>/i);
    return m ? { element: m[1].toLowerCase(), level: Number(m[2]) } : null;
  }

  // What a skill does, from its RM skill type, for any caster and any quickslot.
  // Type 2 = a projectile; type 1 = a melee hit (ABS_Battle); types 3-5 are not run.
  // <chem> is separate from the type: it only says whether the skill applies an element.
  function _infoOf(skillId) {
    const s = $dataSkills && $dataSkills[skillId];
    if (!s) return null;
    const common = {
      id:        skillId,
      cooldown:  ABS.Notetag.getNumber(s, 'cooldown', DEFAULT_COOLDOWN),   // real seconds
      castTime:  ABS.Notetag.getNumber(s, 'castTime', 0),                  // frames
      castSpeed: ABS.Notetag.getNumber(s, 'castSpeed', 0),                 // percent of normal move speed
    };
    if (s.stypeId === SKILL_TYPE_MELEE) return Object.assign(common, { kind: 'melee' });
    if (s.stypeId !== SKILL_TYPE_RANGED) return Object.assign(common, { kind: 'other' });
    const el = elementOf(skillId);   // a ranged skill with <chem> is an element shot; without it, an arrow
    const r  = ABS.Battle.rangeOf(skillId);   // <Range: n> or <Range: a~b>, in tiles
    return Object.assign(common, {
      kind:     'projectile',
      element:  el ? el.element : null,   // null: a plain arrow
      level:    el ? el.level : 0,
      start:    r && !r.single ? r.a : 0,   // the tile it is born on, ahead of the caster
      range:    r ? r.b : DEFAULT_RANGE,    // the tile it vanishes on
      speed:    _projectileSpeed(s),
      duration: Math.max(0, ABS.Notetag.getNumber(s, 'duration', 0)),   // frames; 0 = no limit
    });
  }

  // The projectile data of a skill, or null when it is not a projectile. ABS_AI reads this to
  // choose between a projectile (use) and a melee hit (meleeHitPlayer).
  function _skillInfo(skillId) {
    const info = _infoOf(skillId);
    return info && info.kind === 'projectile' ? info : null;
  }

  //===========================================================================
  // CASTING
  //===========================================================================

  // The player is the null caster; an event casts as itself
  function _casterKey(caster) {
    return caster ? 'e' + caster.eventId() : 'player';
  }

  // Cooldowns are per caster and per skill: one skill does not block another
  function _cooldownKey(caster, skillId) {
    return _casterKey(caster) + ':' + skillId;
  }

  // The player cannot cast while exhausted (ABS_Battle), or while incapacitated by a
  // stagger, a Break or Guard Broken (ABS_Character). Enemies are not checked here.
  function _playerBlocked() {
    if (ABS.Battle && ABS.Battle.isExhausted) return true;
    return !!(ABS.Character && ABS.Character.isIncapacitated(ABS.Character.getActorData(ABS.getLeader())));
  }

  /**
   * Cast a skill.
   * @param {number} skillId
   * @param {Object} [opts]
   * @param {Game_Event|null} [opts.caster]  a Game_Event, or null for the player
   * @param {number} [opts.dir]              2/4/6/8; default the caster's facing
   * @param {boolean} [opts.aimAtPlayer]     an enemy's shot flies at the player (free angle), not along dir
   * @returns {number} OK, CASTING, CANCELLED, NO_SKILL, BLOCKED, COOLDOWN, BUSY or UNSUPPORTED
   */
  function use(skillId, opts = {}) {
    const info = _infoOf(skillId);
    if (!info) return NO_SKILL;
    // Types 3-5 are not run. An enemy's melee is ABS_AI's (meleeHitPlayer), not a cast here.
    if (info.kind === 'other' || (info.kind === 'melee' && opts.caster)) return UNSUPPORTED;

    const caster = opts.caster || null;
    const key = _casterKey(caster);

    // A cast is under way: the player's same skill key again cancels it (no
    // shot, no cooldown); anything else waits
    const active = _casts.get(key);
    if (active) {
      if (!caster && active.info.id === skillId) {
        _casts.delete(key);
        return CANCELLED;
      }
      return BUSY;
    }
    if (!caster && _playerBlocked()) return BLOCKED;
    if ((_cooldowns.get(_cooldownKey(caster, skillId)) || 0) > 0) return COOLDOWN;

    const dir = opts.dir || (caster ? caster.direction() : $gamePlayer.direction());
    const aimAtPlayer = !!(caster && opts.aimAtPlayer);
    if (info.castTime > 0) {
      _casts.set(key, { info, caster, dir, aimAtPlayer, left: info.castTime, total: info.castTime });
      return CASTING;
    }
    _release(info, caster, dir, aimAtPlayer);
    return OK;
  }

  // The skill fires: its cooldown starts now, not when the cast began. A melee hit swings
  // from the player's facing (ABS_Battle); a projectile is launched along its aim. An enemy's
  // shot aims at the player where the player stands when it fires (not when the cast began).
  function _release(info, caster, dir, aimAtPlayer) {
    _cooldowns.set(_cooldownKey(caster, info.id), Math.round(info.cooldown * 60));
    if (info.kind === 'melee') ABS.Battle.executeMelee(info.id);
    else _launch(info, caster, dir, aimAtPlayer);
  }

  // A cast stays valid while its caster stands: the player is alive, an
  // enemy is alive and still on the map
  function _casterAlive(c) {
    if (!c.caster) {
      const a = ABS.getLeader ? ABS.getLeader() : null;
      return !!a && a.hp > 0;
    }
    if (c.caster._erased) return false;
    return (ABS.Battle.getEnemyData(c.caster.eventId())?.hp ?? 0) > 0;
  }

  // A rooted cast (castSpeed 0) stands still on its tile. A step that was under
  // way when the cast began is cut short, and the sprite is shown standing.
  // A jump is left alone: a jump may be made during a cast.
  function _holdRooted() {
    for (const c of _casts.values()) {
      if (c.info.castSpeed > 0) continue;
      const ch = c.caster || $gamePlayer;
      if (!ch || ch.isJumping()) continue;
      // A pixel-owned body keeps its real position: canMove() already stops its steps, and a snap to the tile
      // was the forced move in a rooted skill (2026-12-17). A tile-based character still snaps to its tile.
      if (!(ch === $gamePlayer && ABS.Battle.pixelOwns(ch))) {
        ch._realX = ch._x;
        ch._realY = ch._y;
      }
      ch.resetPattern();
    }
  }

  // The unit vector of (dx, dy) in tile units; null when the two points are (nearly) one tile
  function _unitTo(dx, dy) {
    const len = Math.hypot(dx, dy);
    if (!Number.isFinite(len) || len < 0.25) return null;
    return { x: dx / len, y: dy / len };
  }

  // The tilemap is the space the sprites are drawn in (_place). Null without a scene.
  function _tilemap() {
    const sc = _scene();
    const set = sc && sc._spriteset;
    return (set && set._tilemap) || null;
  }

  // The point the aim follows, on the screen: the cursor; while the mouse is off the game canvas, the last
  // point it had on it (the aim keeps that direction). Null when there is none yet: the facing decides.
  function _aimPoint() {
    if (_pointerOut) return _lastInside;
    if (typeof TouchInput === 'undefined' || !TouchInput) return null;
    return { x: TouchInput.x, y: TouchInput.y };
  }

  // The aim from (ox, oy) to the cursor, as a unit vector. Only the player's shots use it:
  // the cursor sets the aim point (no mouse button). No cursor, or the cursor on the caster,
  // gives null and the facing decides. The cursor is taken into the tilemap's space, so a
  // zoomed or moved screen is accounted for; the caster's own tile is read in the same space.
  function _cursorVector(ox, oy) {
    const pt = _aimPoint();
    if (!pt || !$gameMap) return null;
    const tw = $gameMap.tileWidth();
    const th = $gameMap.tileHeight();
    const tm = _tilemap();
    if (tm && typeof tm.toLocal === 'function') {
      const c = tm.toLocal({ x: pt.x, y: pt.y });
      const cx = $gameMap.adjustX(ox) * tw + tw / 2;   // where _place draws tile (ox, oy)
      const cy = $gameMap.adjustY(oy) * th + th / 2;
      return _unitTo((c.x - cx) / tw, (c.y - cy) / th);
    }
    const mx = (pt.x + $gameMap.displayX() * tw - tw / 2) / tw;
    const my = (pt.y + $gameMap.displayY() * th - th / 2) / th;
    return _unitTo(mx - ox, my - oy);
  }

  // The aim from (ox, oy) to the player's real position: an enemy's free-angle shot.
  // Null when the player stands on that tile (the facing decides).
  function _playerVector(ox, oy) {
    const p = $gamePlayer;
    const px = p._realX !== undefined ? p._realX : p.x;
    const py = p._realY !== undefined ? p._realY : p.y;
    return _unitTo(px - ox, py - oy);
  }

  // The nearest of the four directions to an aim (the sprite's facing for a free shot)
  function _nearestDir(v) {
    if (Math.abs(v.x) >= Math.abs(v.y)) return v.x >= 0 ? 6 : 4;
    return v.y >= 0 ? 2 : 8;
  }

  // Launched along the aim: the player's cursor; an enemy's aim at the player when it asks
  // for that; else dir. Born on tile info.start ahead of the caster; a wall before that
  // tile stops it there.
  function _launch(info, caster, dir, aimAtPlayer) {
    // The exact origin, nothing rounded: a player's shot starts where its aim line starts (_aimOrigin),
    // a caster's shot at its real position. The tile it starts on is read from that point and the flight.
    const o = caster
      ? { x: caster._realX !== undefined ? caster._realX : caster.x, y: caster._realY !== undefined ? caster._realY : caster.y }
      : _aimOrigin();
    const ox = o.x, oy = o.y;
    let aim = null;
    if (!caster) aim = _cursorVector(ox, oy);
    else if (aimAtPlayer) aim = _playerVector(ox, oy);
    if (!aim) aim = ABS.Math2.dirToVector(dir);
    const sx0 = _startTile(ox, aim.x), sy0 = _startTile(oy, aim.y);
    const p = {
      skillId:  info.id,
      mapId:    $gameMap.mapId(),
      x:        sx0,           // the tile it is on
      y:        sy0,
      startX:   sx0,           // its own tile: passed at launch, never judged there (_advance)
      startY:   sy0,
      px:       ox,            // where it is drawn: its exact origin (tile units)
      py:       oy,
      ux:       aim.x,         // unit vector of its flight
      uy:       aim.y,
      dir:      _nearestDir(aim),
      ox:       ox,            // range is the straight-line distance from the caster's origin
      oy:       oy,
      element:  info.element,
      level:    info.level,
      range:    info.range,    // the distance it vanishes at
      speed:    info.speed / 60,   // tiles per frame
      life:     0,             // frames since it was launched (a reflection does not reset it)
      duration: info.duration,   // frames it lasts; 0 = no limit
      casterId: caster ? caster.eventId() : 0,         // 0 = the player
      sprite:   null,
    };
    p.sprite = _makeSprite(p);
    _advance(p, info.start, false);   // born ahead; a wall before that tile stops it
    _place(p);
    _projectiles.push(p);
    ABS.emit('skill:fire', p.casterId, info.id);
  }

  //===========================================================================
  // PROJECTILE SPRITES (a view: placed every frame from the logical position)
  //===========================================================================

  function _bitmapOf(element) {
    const key = element || 'arrow';
    if (!_bitmaps[key]) {
      const bmp = new Bitmap(24, 24);
      const ctx = bmp.context;
      ctx.beginPath();
      ctx.arc(12, 12, 9, 0, Math.PI * 2);
      ctx.fillStyle = ELEMENT_COLOR[element] || ARROW_COLOR;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
      bmp.baseTexture.update();
      _bitmaps[key] = bmp;
    }
    return _bitmaps[key];
  }

  function _makeSprite(p) {
    const sc = _scene();
    const set = sc && sc._spriteset;
    if (!set || !set._tilemap) return null;
    const sp = new Sprite(_bitmapOf(p.element));
    sp.anchor.x = 0.5;
    sp.anchor.y = 0.5;
    set._tilemap.addChild(sp);
    return sp;
  }

  // The sprite is drawn where the shot is, every frame (tile units, so it slides)
  function _place(p) {
    if (!p.sprite) return;
    const tw = $gameMap.tileWidth();
    const th = $gameMap.tileHeight();
    p.sprite.x = $gameMap.adjustX(p.px) * tw + tw / 2;
    p.sprite.y = $gameMap.adjustY(p.py) * th + th / 2;
  }

  function _removeSprite(p) {
    if (p.sprite && p.sprite.parent) p.sprite.parent.removeChild(p.sprite);
    p.sprite = null;
  }

  //===========================================================================
  // IMPACT
  //===========================================================================

  // Chemistry object: an event whose first page has a Weight or Burn tag
  function _hasChemTags(eventId) {
    const dbEvent = $dataMap && $dataMap.events ? $dataMap.events[eventId] : null;
    const page = dbEvent && dbEvent.pages ? dbEvent.pages[0] : null;
    if (!page || !page.list) return false;
    const text = page.list
      .filter(cmd => cmd.code === 108 || cmd.code === 408)
      .map(cmd => cmd.parameters[0])
      .join('\n');
    return /<(?:Weight|Burn)\b/i.test(text);
  }

  // A living creature. Its body is judged by contact (_touchCreatures), not by the tile it stands on
  function _isCreature(eventId) {
    return (ABS.Battle.getEnemyData(eventId)?.hp ?? 0) > 0;
  }

  // A creature that is alive, or a chemistry object
  function _isTarget(eventId) {
    const d = ABS.Battle.getEnemyData(eventId);
    if (d && d.hp > 0) return true;
    return _hasChemTags(eventId);
  }

  // The element goes into ABS_Chemistry. It handles living targets itself.
  // An arrow has no element: nothing is applied
  function _applyElement(element, level, mapId, eventId) {
    if (element === 'fire') return ABS.Chemistry.ignite(eventId, level);
    return ABS.Chemistry.soak(mapId, eventId, level);
  }

  function _apply(p, eventId) {
    if (!p.element) return null;
    return _applyElement(p.element, p.level, p.mapId, eventId);
  }

  // A melee skill's element, applied by ABS_Battle when its hit lands. A skill without
  // <chem> applies nothing. The same rule as a projectile's element.
  function applyElementOf(skillId, eventId) {
    const el = elementOf(skillId);
    if (!el) return null;
    console.log(`[ABS] skill ${skillId}: ${el.element} ${el.level} on ${eventId} (melee)`);
    return _applyElement(el.element, el.level, $gameMap.mapId(), eventId);
  }

  // A creature on the caster's side. An enemy's projectile passes through the
  // other enemies; a player's projectile is never aimed at the player's side.
  function _isAlly(p, eventId) {
    return p.casterId !== 0 && (ABS.Battle.getEnemyData(eventId)?.hp ?? 0) > 0;
  }

  // Reflection turns a projectile round. It flies back the way it came, from the point where its body
  // touched the shot. It is now the player's shot, so it cannot hit the player again, and its first target
  // on the way back is the shooter.
  const OPPOSITE = { 2: 8, 4: 6, 6: 4, 8: 2 };
  function _reflect(p) {
    const back = _distance(p);   // from its origin (the shooter's point, or the last turn) to the point it turned at
    p.ux = -p.ux;
    p.uy = -p.uy;
    p.dir = OPPOSITE[p.dir];
    p.shooterId = p.casterId;   // the enemy that fired it: its ATK and DEF set the damage it does now
    p.casterId = 0;
    p.ox = p.px;                 // it counts its range back from the point it turned at...
    p.oy = p.py;
    p.range = back;             // ...which is the way back to the shooter
    p.startX = undefined;       // the turned shot's start is where it turned: nothing to skip
    p.startY = undefined;
    // px/py stay where the body touched the shot: it turns at the contact, not at a tile centre
  }

  // A chemistry object's tags, read once per event (its comments do not change)
  function _chemOf(ev) {
    if (ev._absChem === undefined) ev._absChem = _hasChemTags(ev.eventId());
    return ev._absChem;
  }

  // The bodies a shot can touch on the stretch a->b: the player (an enemy's shot only), each living enemy the shot
  // does not pass through (an enemy's shot passes its allies, as before), and each chemistry object (a tree, a
  // burning thing). The first touch along the stretch wins. kind: 'player', 'creature' or 'object'.
  function _firstContact(p, ax, ay, bx, by) {
    let best = null;
    const consider = (ev, t, kind) => {
      if (t >= 0 && (best === null || t < best.t)) best = { t: t, ev: ev, kind: kind };
    };
    if (p.casterId !== 0 && $gamePlayer) consider(null, ABS.Battle.bodyContactT($gamePlayer, ax, ay, bx, by), 'player');
    for (const ev of $gameMap.events()) {
      if (ev._erased || ev.eventId() === p.casterId || _isAlly(p, ev.eventId())) continue;
      if (_isCreature(ev.eventId())) consider(ev, ABS.Battle.bodyContactT(ev, ax, ay, bx, by), 'creature');
      else if (_chemOf(ev)) consider(ev, ABS.Battle.bodyContactT(ev, ax, ay, bx, by), 'object');
    }
    if (best === null) return null;
    return { t: best.t, ev: best.ev, kind: best.kind, x: ax + (bx - ax) * best.t, y: ay + (by - ay) * best.t };
  }

  // A shot's contact with a creature on the stretch a->b. Judging: the creature is hit at the contact point, or
  // (the player, with Just Guard) the shot is reflected there. Returns false when the shot stops, true when it
  // turned (it still flies this frame), and null when nothing was touched. Tracing (the aim line): onContact is
  // given the first touch, and the line goes on past it (the trail).
  function _touchCreatures(p, ax, ay, bx, by, judge, onContact) {
    const c = _firstContact(p, ax, ay, bx, by);
    if (c === null) return null;
    if (!judge) {
      if (onContact) onContact({ x: c.x, y: c.y });
      return null;
    }
    p.px = c.x;
    p.py = c.y;
    if (c.kind === 'player') {
      if (_hitPlayer(p) === 'reflect') { _reflect(p); return true; }
      return false;
    }
    if (c.kind === 'creature') _hitEnemy(p, c.ev);
    else _hitObject(p, c.ev);
    return false;
  }

  // An enemy's shot touches the player. Just Guard reflects it ('reflect'); otherwise it hits ('stop').
  function _hitPlayer(p) {
    if (ABS.Battle.tryReflectProjectile && ABS.Battle.tryReflectProjectile($gameMap.event(p.casterId))) return 'reflect';
    // i-frames (ABS_Battle), the same rule as a projectile: the hit has no effect, no element and no stagger,
    // and the shot stops here
    if (ABS.Battle.playerIFrames > 0) return 'stop';
    const result = _apply(p, ABS.Chemistry.PLAYER);
    // The HP damage: RM's formula from the caster's stand-in, then the guard (ABS_Battle)
    ABS.Battle.hitPlayerBySkill(p.skillId, p.casterId);
    // The skill's <stagger> staggers the player (ABS_Combat: guard, cast cancel, lock)
    if (ABS.Combat) ABS.Combat.skillHitsPlayer(p.skillId);
    console.log(`[ABS] skill ${p.skillId}: ${p.element ? p.element + ' ' + p.level : 'arrow'} on the player -> ${result}`);
    ABS.emit('skill:hit', p.casterId, 0, p.element, p.level, result);
    return 'stop';
  }

  // A living enemy's body is touched by the player's shot, or by a reflected one: its element, provocation,
  // HP damage and stagger (the same effects the tile rule gave)
  function _hitEnemy(p, ev) {
    const id = ev.eventId();
    const result = _apply(p, id);
    // A living creature hit by the player notices the player: a passive one is provoked, an idle aggressive one goes on alert
    if (p.casterId === 0 && ABS.AI) ABS.AI.provokeEnemy(ev);
    // The shot's HP damage: RM's damage formula. A reflected enemy shot keeps its shooter's attack (the shooter is the
    // attacker); a player's own shot uses the player's (ABS_Battle)
    if (p.casterId === 0) {
      const subject = p.shooterId ? ABS.Battle.standInOf(p.shooterId) : ABS.getLeader();
      ABS.Battle.damageEnemyBySkill(ev, p.skillId, subject);
    }
    // The shot's AP and stagger come from the skill's tags, physical or magic alike (ABS_Combat)
    if (p.casterId === 0 && ABS.Combat) {
      const leader = ABS.getLeader();
      ABS.Combat.hitEnemy(id, null, $dataSkills[p.skillId], leader ? ABS.Character.getActorData(leader) : null);
    }
    console.log(`[ABS] skill ${p.skillId}: ${p.element ? p.element + ' ' + p.level : 'arrow'} on event ${id} -> ${result}`);
    ABS.emit('skill:hit', p.casterId, id, p.element, p.level, result);
  }

  // A chemistry object (a tree, a burning thing) touched by a shot's body: the element is applied (an arrow has
  // none) and the shot stops at the contact. No HP damage and no provocation.
  function _hitObject(p, ev) {
    const id = ev.eventId();
    const result = _apply(p, id);
    console.log(`[ABS] skill ${p.skillId}: ${p.element ? p.element + ' ' + p.level : 'arrow'} on event ${id} -> ${result}`);
    ABS.emit('skill:hit', p.casterId, id, p.element, p.level, result);
  }

  // The solid events on the tile a shot is on (a door, a crate): it stops there with no effect. Creatures and
  // chemistry objects are judged by their bodies (_touchCreatures), not by their tile. True = the shot stops here.
  function _impact(p) {
    return $gameMap.eventsXy(p.x, p.y).some(ev => !ev._erased && ev.eventId() !== p.casterId &&
      !_isAlly(p, ev.eventId()) && !_isCreature(ev.eventId()) && !_chemOf(ev) && !ev.isThrough());
  }

  // Straight-line distance, in tiles, from the shot's origin (the caster's exact point, or where it turned) to where it is
  function _distance(p) {
    return Math.hypot(p.px - p.ox, p.py - p.oy);
  }

  // The next point ahead on one axis where the path meets the grid, along the direction u.
  // Whole numbers are tile centres (where a shot enters a tile and is judged); halves are tile
  // edges (where a wall can stop it). null when the axis does not move.
  function _nextPoint(pos, u) {
    if (u > 0) return (Math.floor(pos * 2) + 1) / 2;
    if (u < 0) return (Math.ceil(pos * 2) - 1) / 2;
    return null;
  }

  // The edge from tile (x, y) to the tile beside it along (sx, sy) is open when the tile it leaves
  // lets the shot out AND the tile it enters lets it in from the other side (RM's canPass).
  // isPassable looks at one tile only, so the entered tile is checked here: a wall closes its own
  // sides, and a shot that would enter a wall is stopped at the edge before it.
  function _edgeOpen(x, y, sx, sy) {
    const d = sx > 0 ? 6 : sx < 0 ? 4 : sy > 0 ? 2 : 8;   // RM's direction codes; 10 - d is the reverse
    return $gameMap.isPassable(x, y, d) && $gameMap.isPassable(x + sx, y + sy, 10 - d);
  }

  // May the shot cross this edge? sx, sy are -1, 0 or 1 (the step). A diagonal step goes
  // through a corner: all four edges around it must be open (the strict corner rule), so a
  // wall on any of the four tiles at the corner stops the shot there.
  function _canCross(p, sx, sy) {
    const x = p.x, y = p.y;
    if (sx !== 0 && sy !== 0) {
      // origin -> side across (H), origin -> side along (V), H -> the diagonal tile, V -> the diagonal tile
      return _edgeOpen(x, y, sx, 0) && _edgeOpen(x, y, 0, sy) &&
        _edgeOpen(x + sx, y, 0, sy) && _edgeOpen(x, y + sy, sx, 0);
    }
    return _edgeOpen(x, y, sx, sy);
  }

  // Moves a shot dist tiles along its aim, meeting the grid point by point. Each stretch between grid points is
  // first tested against the bodies of creatures and chemistry objects (_touchCreatures): a body the shot touches is hit at the touch,
  // before any wall or tile on the stretch. At an edge a wall can stop it, and the edge is where a shot enters the tile beyond:
  // judged there when judge is true (a solid event stops it at its face), and a judged shot flies no further than its
  // range. Without judge, probe (when given) says whether the tile stops it (the aim trace), and onContact is
  // told of each creature the line touches. True = still flying.
  const EDGE_EPS = 1e-9;
  function _advance(p, dist, judge, steps = 16, probe = null, onContact = null) {
    // A judged shot flies no further than its range: what is left of it, from its origin in pixels
    let left = judge ? Math.min(dist, Math.max(0, p.range - _distance(p))) : dist;
    for (let guard = 0; guard < steps && left > EDGE_EPS; guard++) {
      const ex = _nextPoint(p.px, p.ux);
      const ey = _nextPoint(p.py, p.uy);
      const tx = ex === null ? Infinity : Math.abs(ex - p.px) / Math.abs(p.ux);
      const ty = ey === null ? Infinity : Math.abs(ey - p.py) / Math.abs(p.uy);
      const t = Math.min(tx, ty);
      if (t > left) {                      // no grid point within this frame's flight
        const nx = p.px + p.ux * left;
        const ny = p.py + p.uy * left;
        const r = _touchCreatures(p, p.px, p.py, nx, ny, judge, onContact);
        if (r !== null) return r;
        p.px = nx;
        p.py = ny;
        return true;
      }
      const xHit = tx <= t + EDGE_EPS;
      const yHit = ty <= t + EDGE_EPS;
      const nx = xHit ? ex : p.px + p.ux * t;   // onto the grid point
      const ny = yHit ? ey : p.py + p.uy * t;
      const r = _touchCreatures(p, p.px, p.py, nx, ny, judge, onContact);
      if (r !== null) return r;
      p.px = nx;
      p.py = ny;
      left -= t;
      const sx = xHit ? Math.sign(p.ux) : 0;
      const sy = yHit ? Math.sign(p.uy) : 0;
      const xEdge = xHit && Math.abs(ex % 1) > 0.25;   // a half: an edge
      const yEdge = yHit && Math.abs(ey % 1) > 0.25;
      if (xEdge || yEdge) {
        // Both at once is a corner: the strict rule in _canCross
        if (!_canCross(p, xEdge ? sx : 0, yEdge ? sy : 0)) return false;
      }
      // The shot's tile follows it across every grid point: a centre is its own tile, and an edge
      // moves it into the tile beyond. Updated here, after the edge check above, so the next
      // wall check always reads the row and column the shot is really in.
      if (xHit) p.x = xEdge ? ex + 0.5 * sx : ex;
      if (yHit) p.y = yEdge ? ey + 0.5 * sy : ey;
      // A shot enters a tile only across an edge: the tile is judged there, at its face. A centre is a tile it has entered
      if (!xEdge && !yEdge) continue;
      // The start tile's centre is passed at launch (the shot's own tile, or the aim line's): it is never
      // judged or probed there. A reflected shot clears its start (_reflect), so it is judged on its way back.
      if (p.startX !== undefined && p.x === p.startX && p.y === p.startY) continue;
      if (judge) {
        if (_impact(p)) return false;
      } else if (probe && probe(p)) {
        return false;   // the aim trace: a solid event in this tile ends the line here
      }
    }
    return true;
  }

  //===========================================================================
  // FRAME UPDATE
  //===========================================================================

  function _update() {
    if (ABS.TimeStop && ABS.TimeStop.isFrozen && ABS.TimeStop.isFrozen()) return;
    if (ABS.Battle.isHitStopped && ABS.Battle.isHitStopped()) return;
    if ($gameMessage && $gameMessage.isBusy && $gameMessage.isBusy()) return;
    // The time skip panel or its fade: the world stands still, shots and cooldowns included
    if (ABS.TimeSkip && ABS.TimeSkip.isBusy && ABS.TimeSkip.isBusy()) return;

    // A melee swing's band lasts its motion (the aim view)
    if (_bandView && --_bandView.left <= 0) _bandView = null;

    // Cooldowns (frames)
    for (const k of Array.from(_cooldowns.keys())) {
      const left = _cooldowns.get(k) - 1;
      if (left > 0) _cooldowns.set(k, left);
      else _cooldowns.delete(k);
    }

    // Casts (frames): a cast whose caster is gone ends with no shot and no cooldown
    for (const [k, c] of Array.from(_casts.entries())) {
      if (!_casterAlive(c)) { _casts.delete(k); continue; }
      c.left--;
      if (c.left <= 0) {
        _casts.delete(k);
        _release(c.info, c.caster, c.dir, c.aimAtPlayer);
      }
    }

    // Projectiles
    for (let i = _projectiles.length - 1; i >= 0; i--) {
      const p = _projectiles[i];
      if (p.mapId !== $gameMap.mapId()) {
        _removeSprite(p);
        _projectiles.splice(i, 1);
        continue;
      }
      // Its <duration>: it vanishes once it has lived that many frames, wherever it is
      p.life++;
      if (p.duration > 0 && p.life > p.duration) {
        _removeSprite(p);
        _projectiles.splice(i, 1);
        continue;
      }
      if (p.speed <= 0) {
        // A stopped projectile hangs in the air and never reaches its range. It judges each frame where it
        // hangs: a creature whose body touches it is hit (or reflected), and a solid event on its
        // tile stops it, while a chemistry object is hit by its body. So a creature walking into it is hit.
        const touched = _touchCreatures(p, p.px, p.py, p.px, p.py, true, null);
        if (touched === false || (touched === null && _impact(p))) {
          _removeSprite(p);
          _projectiles.splice(i, 1);
        } else {
          _place(p);
        }
        continue;
      }
      // It flies until it stops (a wall, a solid event, a hit) or has flown its range
      if (_advance(p, p.speed, true) && _distance(p) < p.range - EDGE_EPS) {
        _place(p);
      } else {
        _removeSprite(p);
        _projectiles.splice(i, 1);
      }
    }
  }

  const _Scene_Map_update = Scene_Map.prototype.update;
  Scene_Map.prototype.update = function () {
    _Scene_Map_update.call(this);
    _update();
    _drawHud(this);
    _updateCursor(this);
  };

  //===========================================================================
  // QUICKSLOTS
  //===========================================================================

  // The party's four quickslots. Filled from the parameters on first use.
  function _slots() {
    if (!$gameSystem) return [0, 0, 0, 0];
    if (!$gameSystem._absSkillSlots) {
      $gameSystem._absSkillSlots = [];
      for (let n = 1; n <= SLOT_COUNT; n++) {
        $gameSystem._absSkillSlots.push(Number(P['Slot' + n]) || 0);
      }
    }
    return $gameSystem._absSkillSlots;
  }

  // Casts the skill in a quickslot (index 0-3) for the player
  function useSlot(index) {
    const id = _slots()[index] || 0;
    if (!id) return NO_SLOT;
    return use(id, { caster: null });
  }

  function _onKey(e) {
    if (e.repeat) return;
    if (!(_scene() instanceof Scene_Map)) return;
    if ($gameMessage && $gameMessage.isBusy && $gameMessage.isBusy()) return;
    if ($gameMap && $gameMap.isEventRunning && $gameMap.isEventRunning()) return;
    const i = SLOT_KEYS.indexOf(e.code);
    if (i < 0) return;
    const r = useSlot(i);
    console.log(`[ABS] quickslot ${i + 1}: ${r}`);
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('keydown', _onKey);
  }

  //===========================================================================
  // MAP CHANGE
  //===========================================================================
  ABS.on('map:transfer', () => {
    for (const p of _projectiles) _removeSprite(p);
    _projectiles = [];
    _cooldowns.clear();
    _casts.clear();   // a cast ends with no shot and no cooldown
  });

  // An enemy that died stops its cast (no shot, no cooldown)
  ABS.on('battle:defeat', (event) => {
    if (event) _casts.delete('e' + event.eventId());
  });

  //===========================================================================
  // TIME SKIP — the hours it jumps count against each shot's <duration>
  //===========================================================================
  // While the panel or its fade is on, _update stands still. On the jump the skipped time is
  // added to every shot's life (a shot that runs out vanishes on the next frame; a longer one
  // stays where it is, with less duration left) and taken off every cooldown.
  ABS.on('clock:skipped', (hours) => {
    const frames = Math.max(0, Math.floor(Number(hours) || 0)) * ABS.Clock.HOUR_TICKS;
    for (const p of _projectiles) p.life += frames;
    for (const k of Array.from(_cooldowns.keys())) {
      const left = _cooldowns.get(k) - frames;
      if (left > 0) _cooldowns.set(k, left);
      else _cooldowns.delete(k);
    }
  });

  //===========================================================================
  // CAST — the player's blue bar under the feet, locked facing, move speed
  //===========================================================================
  const CAST_BAR_W = 40;   // px
  const CAST_BAR_H = 6;

  function _updateCastBar(set) {
    if (typeof Sprite === 'undefined' || typeof Bitmap === 'undefined') return;
    const c = _casts.get('player');
    if (!set._absCastBar) {
      if (!c) return;
      set._absCastBar = new Sprite(new Bitmap(CAST_BAR_W, CAST_BAR_H));
      set.addChild(set._absCastBar);
    }
    const bar = set._absCastBar;
    bar.visible = !!c;
    if (!c) return;
    bar.x = $gamePlayer.screenX() - CAST_BAR_W / 2;
    bar.y = $gamePlayer.screenY() + 6;
    const done = 1 - c.left / c.total;
    const bmp = bar.bitmap;
    bmp.clear();
    bmp.fillRect(0, 0, CAST_BAR_W, CAST_BAR_H, 'rgba(0,0,0,0.6)');
    bmp.fillRect(1, 1, Math.round((CAST_BAR_W - 2) * done), CAST_BAR_H - 2, 'rgb(40,150,255)');
  }

  //===========================================================================
  // QUICKSLOT HUD — the four skill slots at the bottom left: the skill's
  // icon, its key, and the seconds left on its cooldown
  //===========================================================================
  const HUD_SLOT = 52;   // px, square
  const HUD_GAP  = 8;
  const HUD_LEFT = 12;   // px from the screen's left edge: clear of the HP bar
  const HUD_W    = SLOT_COUNT * HUD_SLOT + (SLOT_COUNT - 1) * HUD_GAP;
  let _iconSet = null;

  function _keyLabel(code) {
    return String(code || '').replace(/^(Digit|Key)/, '');
  }

  // Screen-fixed: the HUD sits on the scene, not on the spriteset that the zoom scales. It
  // goes just above the map sprites and below the windows (ABS_HUD's HP bar is on the scene too).
  function _drawHud(scene) {
    if (typeof Sprite === 'undefined' || typeof Bitmap === 'undefined') return;
    if (typeof Graphics === 'undefined' || typeof ImageManager === 'undefined') return;
    if (!scene._absHud) {
      scene._absHud = new Sprite(new Bitmap(HUD_W, HUD_SLOT));
      scene._absHud.x = HUD_LEFT;
      scene._absHud.y = Graphics.height - HUD_SLOT - 16;
      const at = scene._spriteset ? scene.getChildIndex(scene._spriteset) + 1 : scene.children.length;
      scene.addChildAt(scene._absHud, at);
    }
    if (!_iconSet) _iconSet = ImageManager.loadSystem('IconSet');

    const bmp = scene._absHud.bitmap;
    const slots = _slots();
    bmp.clear();
    for (let i = 0; i < SLOT_COUNT; i++) {
      const x = i * (HUD_SLOT + HUD_GAP);
      const id = slots[i] || 0;
      const data = id && $dataSkills ? $dataSkills[id] : null;
      const left = data ? (_cooldowns.get(_cooldownKey(null, id)) || 0) : 0;
      bmp.fillRect(x, 0, HUD_SLOT, HUD_SLOT, 'rgba(0,0,0,0.6)');
      if (data && _iconSet.isReady()) {
        const ic = data.iconIndex || 0;
        bmp.blt(_iconSet, (ic % 16) * 32, Math.floor(ic / 16) * 32, 32, 32,
          x + (HUD_SLOT - 32) / 2, 12, 32, 32);
      }
      if (left > 0) bmp.fillRect(x, 0, HUD_SLOT, HUD_SLOT, 'rgba(0,0,0,0.5)');   // dimmed while cooling
      bmp.fontSize = 14;
      bmp.textColor = '#ffffff';
      bmp.drawText(_keyLabel(SLOT_KEYS[i]), x, 0, HUD_SLOT, 14, 'center');
      if (left > 0) bmp.drawText((left / 60).toFixed(1), x, HUD_SLOT - 18, HUD_SLOT, 16, 'center');
    }
  }

  const _Spriteset_Map_update = Spriteset_Map.prototype.update;
  Spriteset_Map.prototype.update = function () {
    _holdRooted();                 // before the sprites read their characters
    _Spriteset_Map_update.call(this);
    _updateCastBar(this);
    _updateAimView(this);
  };

  // The player cannot turn while casting: the facing stays the cast's direction
  const _Game_Player_setDirection = Game_Player.prototype.setDirection;
  Game_Player.prototype.setDirection = function (d) {
    if (_casts.has('player')) return;
    _Game_Player_setDirection.call(this, d);
  };

  // Moving while casting: castSpeed percent of normal speed; 0 = stands still
  const _Game_Player_canMove = Game_Player.prototype.canMove;
  Game_Player.prototype.canMove = function () {
    const c = _casts.get('player');
    if (c && c.info.castSpeed <= 0) return false;
    return _Game_Player_canMove.call(this);
  };

  const _Game_Player_distancePerFrame = Game_Player.prototype.distancePerFrame;
  Game_Player.prototype.distancePerFrame = function () {
    const base = _Game_Player_distancePerFrame.call(this);
    const c = _casts.get('player');
    return c ? base * Math.max(0, c.info.castSpeed) / 100 : base;
  };

  // Enemies follow the player's rules while casting: the facing is locked, and
  // castSpeed sets how fast they move
  if (typeof Game_Event !== 'undefined') {
    const _Game_Event_setDirection = Game_Event.prototype.setDirection;
    Game_Event.prototype.setDirection = function (d) {
      if (_casts.has(_casterKey(this))) return;
      _Game_Event_setDirection.call(this, d);
    };

    const _Game_Event_distancePerFrame = Game_Event.prototype.distancePerFrame;
    Game_Event.prototype.distancePerFrame = function () {
      const base = _Game_Event_distancePerFrame.call(this);
      const c = _casts.get(_casterKey(this));
      return c ? base * Math.max(0, c.info.castSpeed) / 100 : base;
    };
  }

  //===========================================================================
  // AIM VIEW — what the cursor aims at, drawn. Display only: no hit changes.
  //   The cursor: a crosshair on the screen, screen-fixed (not zoomed); the mouse pointer is
  //   hidden while it shows, and the crosshair hides when the mouse leaves the game canvas. The aim keeps
  //   the last direction it had on the canvas while the mouse is off it.
  //   The aim line: from the player along the cursor, AimLineTiles long, stopped at the first
  //   closed edge (a ring there). It is traced by the projectile's own rule (_advance), so it
  //   shows where a shot stops.
  //   The enemies: amber where they lie on the line before the wall (past a target too, on the trail);
  //   dashed where they lie on the line beyond the wall.
  //   The melee band: a swing's band (ABS_Battle calls showMeleeBand), for its motion.
  //===========================================================================
  const AIM_LINE_TILES = Number(P.AimLineTiles) || 6;
  const AIM_ON         = String(P.AimView) !== 'false';
  const AIM_STEPS      = 400;     // grid crossings a trace may make (a projectile makes 16 a frame)
  const AIM_RING_R     = 0.36;    // an enemy's ring, in tiles
  const AIM_BLOCK_R    = 0.18;    // the block ring at the wall, in tiles
  const AIM_ORIGIN_DY  = 0;       // the aim starts this far below the player's real position (tiles); 0 = there
  const CURSOR_ARM     = 11;      // px from the crosshair's centre to each end
  const AMBER = 0xE39B00, INK = 0x1B1D23, PAPER = 0xFFFFFF, GREY = 0x5B554B, GREY_FILL = 0xCFC7B8;
  // ABS_Battle's band test, copied (the two constants are the same values there)
  const BAND_TARGET_HALF  = 0.3;   // the default body's half-size (ABS_Battle PIXEL_BODY_HALF): the band is drawn for it
  const BAND_LATERAL_HALF = 0.375;

  let _bandView    = null;   // the melee band of the swing in progress
  let _pointerIn   = false;  // the mouse is over the game canvas (the page's mouse events say so)
  let _pointerOut  = false;  // the mouse has been off the game canvas since it was last on it
  let _lastInside  = null;   // the cursor's last screen point on the canvas: the aim keeps it while the mouse is off
  // Whether a page point is on the game canvas (its box on the page)
  function _onCanvas(px, py) {
    try {
      const c = Graphics._canvas;
      if (!c || !c.getBoundingClientRect) return false;
      const r = c.getBoundingClientRect();
      return px >= r.left && px < r.right && py >= r.top && py < r.bottom;
    } catch (e) { return false; }
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('mousemove', e => { _pointerIn = _onCanvas(e.clientX, e.clientY); _pointerOut = !_pointerIn; }, { passive: true });
    // The mouse left the page (no element taken in its place)
    document.addEventListener('mouseout', e => { if (!e.relatedTarget) { _pointerIn = false; _pointerOut = true; } }, { passive: true });
  }

  // The tilemap's point for a tile point (the mapping _place uses)
  function _px(x, y) {
    const tw = $gameMap.tileWidth();
    const th = $gameMap.tileHeight();
    return { x: $gameMap.adjustX(x) * tw + tw / 2, y: $gameMap.adjustY(y) * th + th / 2 };
  }

  // The aim view shows while the player is in control of the map: alive, no message, no event
  function _aimVisible() {
    if (!(_scene() instanceof Scene_Map)) return false;
    if ($gameMessage && $gameMessage.isBusy && $gameMessage.isBusy()) return false;
    if ($gameMap && $gameMap.isEventRunning && $gameMap.isEventRunning()) return false;
    const a = ABS.getLeader ? ABS.getLeader() : null;
    return !!a && a.hp > 0;
  }

  // The aim line stops at a solid event that is not a creature, as a shot does: a door, a crate.
  // Creatures (enemies, chemistry objects) do not stop it: the line still reaches them, as before.
  // Pure: it hits nothing.
  function _aimStopsAt(p) {
    return $gameMap.eventsXy(p.x, p.y).some(ev => !ev._erased && ev.eventId() !== p.casterId &&
      !_isAlly(p, ev.eventId()) && !ev.isThrough() && !_isTarget(ev.eventId()));
  }

  // The aim's origin: the player's real position, a fraction of a tile, shifted by AIM_ORIGIN_DY.
  function _aimOrigin() {
    const p = $gamePlayer;
    return {
      x: p._realX !== undefined ? p._realX : p.x,
      y: (p._realY !== undefined ? p._realY : p.y) + AIM_ORIGIN_DY,
    };
  }

  // The tile a shot starts in, along one axis, from its exact origin o and direction du. An origin exactly
  // on a tile edge starts in the tile it is moving into: the edge it stands on is not crossed again.
  function _startTile(o, du) {
    if (du > 0) return Math.floor(o + 0.5);
    if (du < 0) return Math.ceil(o - 0.5);
    return Math.round(o);
  }

  // The aim line's trace from tile (ox, oy) along u, at most dist tiles, by the projectile's own rule:
  // it stops at the first closed edge or solid event (blocked: it did stop there, at full). The solid
  // part (x, y, t) ends at the first target, or else where the walk stopped. full and tFull are where
  // the walk stopped, past any target: the trail's end.
  function _aimTrace(ox, oy, u, dist) {
    // The walk runs on the grid from the caster's own tile; the exact origin is its start point. That tile's
    // centre is passed at the start, so the line never stops or targets on the caster's tile (as a whole origin).
    const sx0 = _startTile(ox, u.x), sy0 = _startTile(oy, u.y);
    const p = { x: sx0, y: sy0, px: ox, py: oy, ux: u.x, uy: u.y, casterId: 0, startX: sx0, startY: sy0 };
    let target = null;
    const flying = _advance(p, dist, false, AIM_STEPS, q => {
      return _aimStopsAt(q);
    }, c => { if (!target) target = { x: c.x, y: c.y, t: Math.hypot(c.x - ox, c.y - oy) }; });
    const full = { x: p.px, y: p.py, t: Math.hypot(p.px - ox, p.py - oy) };
    const solid = target || full;
    return { x: solid.x, y: solid.y, t: solid.t, full: { x: full.x, y: full.y }, tFull: full.t, blocked: !flying };
  }

  // The enemies the line reaches: amber when the line touches their body before the wall (within tFull, a target's
  // trail included); dashed when it touches them beyond a wall, within the line's length. The same body contact a
  // shot judges. Positions (the rings) are the enemies' centres, in tile units.
  function _aimEnemies(ox, oy, u, trace) {
    const out = { reached: [], dashed: [] };
    if (!$gameMap) return out;
    const ex = ox + u.x * AIM_LINE_TILES;
    const ey = oy + u.y * AIM_LINE_TILES;
    for (const ev of $gameMap.events()) {
      if (ev._erased) continue;
      const d = ABS.Battle.getEnemyData(ev.eventId());
      if (!d || !(d.hp > 0)) continue;
      const touch = ABS.Battle.bodyContactT(ev, ox, oy, ex, ey);   // fraction of the line's length, -1 = missed
      if (touch < 0) continue;
      const at = { x: ev._realX, y: ev._realY };
      const along = touch * AIM_LINE_TILES;
      if (along <= trace.tFull + 1e-9) out.reached.push(at);
      else if (trace.blocked) out.dashed.push(at);
    }
    return out;
  }

  // What the cursor aims at, from the player's tile: the line, where it ends, the enemies on it.
  // null without a cursor aim (no cursor, or the cursor on the player).
  function _aimState() {
    if (!$gamePlayer || !$gameMap) return null;
    const o = _aimOrigin();
    const ox = o.x, oy = o.y;
    const u = _cursorVector(ox, oy);
    if (!u) return null;
    const trace = _aimTrace(ox, oy, u, AIM_LINE_TILES);
    return {
      ox: ox, oy: oy, u: u,
      end: { x: trace.x, y: trace.y },      // the solid line's end: the first target, else the wall
      t: trace.t,
      full: trace.full,                     // where the walk stopped (the trail's end)
      tFull: trace.tFull,
      blocked: trace.blocked,
      enemies: _aimEnemies(ox, oy, u, trace),
    };
  }

  // A swing's band (ABS_Battle): from (x, y) along v, for frames of the attack's motion
  function showMeleeBand(x, y, v, a, b, frames) {
    _bandView = { x: x, y: y, ux: v.x, uy: v.y, a: a, b: b, left: Math.max(1, Number(frames) || 1) };
  }

  // The band as ABS_Battle tests it, in tile units: a target's centre counts inside depth a-0.5..b+0.5
  // (each end widened by the target's reach) and across it within the lateral half width plus the reach.
  // Corners in order: near left, far left, far right, near right.
  function _bandCorners(band) {
    const reach = BAND_TARGET_HALF * (Math.abs(band.ux) + Math.abs(band.uy));
    const half  = BAND_LATERAL_HALF + reach;
    const near  = band.a - 0.5 - reach;
    const far   = band.b + 0.5 + reach;
    const nx = -band.uy * half;
    const ny =  band.ux * half;
    const n = { x: band.x + band.ux * near, y: band.y + band.uy * near };
    const f = { x: band.x + band.ux * far,  y: band.y + band.uy * far };
    return [
      { x: n.x + nx, y: n.y + ny }, { x: f.x + nx, y: f.y + ny },
      { x: f.x - nx, y: f.y - ny }, { x: n.x - nx, y: n.y - ny },
    ];
  }

  // The closed sides of the tiles near the corners, as segments in tile units. A side is closed when
  // a step across it is closed (_edgeOpen, which checks both tiles), and every side of a solid
  // event's tile is closed, as a shot and a swing see it.
  function _closedSides(corners, ox, oy) {
    let x0 = ox, x1 = ox, y0 = oy, y1 = oy;
    for (const c of corners) {
      x0 = Math.min(x0, c.x); x1 = Math.max(x1, c.x);
      y0 = Math.min(y0, c.y); y1 = Math.max(y1, c.y);
    }
    const segs = [];
    for (let cy = Math.floor(y0 + 0.5) - 1; cy <= Math.ceil(y1 - 0.5) + 1; cy++) {
      for (let cx = Math.floor(x0 + 0.5) - 1; cx <= Math.ceil(x1 - 0.5) + 1; cx++) {
        const solid = _aimStopsAt({ x: cx, y: cy, casterId: 0 });
        for (const [sx, sy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          if (solid || !_edgeOpen(cx, cy, sx, sy)) segs.push(_sideSeg(cx, cy, sx, sy));
        }
      }
    }
    return segs;
  }

  // The side of tile (cx, cy) that faces (sx, sy), as a segment
  function _sideSeg(cx, cy, sx, sy) {
    if (sx !== 0) {
      const x = cx + sx * 0.5;
      return { a: { x: x, y: cy - 0.5 }, b: { x: x, y: cy + 0.5 } };
    }
    const y = cy + sy * 0.5;
    return { a: { x: cx - 0.5, y: y }, b: { x: cx + 0.5, y: y } };
  }

  // The distance along the ray from (ox, oy) in direction (dx, dy) to the closed segment s, or null.
  // A ray that only touches an end of the segment counts as hitting it.
  function _raySeg(ox, oy, dx, dy, s) {
    const ex = s.b.x - s.a.x, ey = s.b.y - s.a.y;
    const den = dx * ey - dy * ex;
    if (Math.abs(den) < 1e-12) return null;          // parallel: the rays at its ends decide it
    const wx = s.a.x - ox, wy = s.a.y - oy;
    const t = (wx * ey - wy * ex) / den;
    const u = (wx * dy - wy * dx) / den;
    if (t < 1e-9 || u < -1e-9 || u > 1 + 1e-9) return null;
    return t;
  }

  function _normAngle(a) {
    while (a <= -Math.PI) a += Math.PI * 2;
    while (a >  Math.PI) a -= Math.PI * 2;
    return a;
  }

  // The visibility polygon of (ox, oy) against the segments, out to distance R. The rays go to every
  // segment end, one just either side of it, so each corner of the shade is exact; 16 spread rays are
  // added so the polygon never has too few points. Points come in angle order round (ox, oy).
  function _visibilityPolygon(ox, oy, segs, R) {
    const angles = [];
    for (const s of segs) {
      for (const v of [s.a, s.b]) {
        const th = Math.atan2(v.y - oy, v.x - ox);
        angles.push(_normAngle(th - 1e-7), th, _normAngle(th + 1e-7));
      }
    }
    for (let i = 0; i < 16; i++) angles.push(-Math.PI + i * Math.PI / 8);
    angles.sort((p, q) => p - q);
    const pts = [];
    for (const th of angles) {
      const dx = Math.cos(th), dy = Math.sin(th);
      let best = R;
      for (const s of segs) {
        const t = _raySeg(ox, oy, dx, dy, s);
        if (t !== null && t < best) best = t;
      }
      pts.push({ x: ox + dx * best, y: oy + dy * best });
    }
    return pts;
  }

  // Where segment pq crosses the line ab (the side of ab does not matter)
  function _crossAt(p, q, a, b) {
    const rp = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    const rq = (b.x - a.x) * (q.y - a.y) - (b.y - a.y) * (q.x - a.x);
    const t = rp / (rp - rq);
    return { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t };
  }

  // Sutherland-Hodgman: the part of polygon subject inside the convex polygon clip (either winding)
  function _clipConvex(subject, clip) {
    let area = 0;
    for (let i = 0; i < clip.length; i++) {
      const p = clip[i], q = clip[(i + 1) % clip.length];
      area += p.x * q.y - q.x * p.y;
    }
    const sgn = area >= 0 ? 1 : -1;
    let out = subject;
    for (let i = 0; i < clip.length && out.length > 0; i++) {
      const a = clip[i], b = clip[(i + 1) % clip.length];
      const inside = p => sgn * ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) >= 0;
      const input = out;
      out = [];
      for (let j = 0; j < input.length; j++) {
        const cur = input[j];
        const prev = input[(j + input.length - 1) % input.length];
        const cin = inside(cur), pin = inside(prev);
        if (cin) {
          if (!pin) out.push(_crossAt(prev, cur, a, b));
          out.push(cur);
        } else if (pin) {
          out.push(_crossAt(prev, cur, a, b));
        }
      }
    }
    return out;
  }

  // The band as the swinger's tile sees it, in tile units: the band cut where a closed side or a
  // solid event shades it from the swinger's tile centre. The cut is the visibility polygon of that
  // centre, clipped to the band, so its edges run along the tile sides, to the pixel. Without any
  // closed side near the band, it is the band itself.
  function _bandShape(band) {
    const corners = _bandCorners(band);
    const ox = band.x, oy = band.y;   // the real origin, a fraction of a tile kept
    const segs = _closedSides(corners, ox, oy);
    if (segs.length === 0) return corners;
    return _clipConvex(_visibilityPolygon(ox, oy, segs, 50), corners);
  }

  // The band, cut by what shades it (_bandShape), drawn in pixels
  function _drawBand(g, band) {
    const pts = _bandShape(band);
    if (pts.length < 3) return;
    g.lineStyle(2, AMBER, 0.85);
    g.beginFill(AMBER, 0.22);
    g.drawPolygon(pts.reduce((acc, q) => {
      const s = _px(q.x, q.y);
      return acc.concat([s.x, s.y]);
    }, []));
    g.endFill();
  }

  // A dotted trail from a to b (points in the tilemap's units): small rectangles in a row. Each dash is
  // AIM_DOT_PX wide on the screen (not zoomed, like the line), light, with a dark edge so it reads on any ground.
  function _dottedTrail(g, a, b, tw, z) {
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (!(len > 0)) return;
    const ux = (b.x - a.x) / len, uy = (b.y - a.y) / len;
    const hw = AIM_DOT_PX / (2 * z);            // half a dash's width, in the tilemap's units
    const nx = -uy * hw, ny = ux * hw;
    const dash = tw * AIM_DOT_TILE, step = tw * (AIM_DOT_TILE + AIM_GAP_TILE);
    g.lineStyle(AIM_DOT_EDGE_PX / z, INK, AIM_DOT_EDGE_ALPHA);
    g.beginFill(PAPER, AIM_DOT_ALPHA);
    for (let s = 0; s < len; s += step) {
      const e = Math.min(s + dash, len);
      const p0x = a.x + ux * s, p0y = a.y + uy * s;
      const p1x = a.x + ux * e, p1y = a.y + uy * e;
      g.drawPolygon([p0x + nx, p0y + ny, p1x + nx, p1y + ny, p1x - nx, p1y - ny, p0x - nx, p0y - ny]);
    }
    g.endFill();
  }

  function _ring(g, p, r) {
    g.lineStyle(3, AMBER, 1);
    g.drawCircle(p.x, p.y, r);
  }

  // A grey disc with ten dashes round it: an enemy the line reaches only beyond a wall
  function _ringDashed(g, p, r) {
    g.lineStyle(0);
    g.beginFill(GREY_FILL, 1);
    g.drawCircle(p.x, p.y, r);
    g.endFill();
    const SEG  = 10;
    const step = Math.PI * 2 / SEG;
    g.lineStyle(2, GREY, 1);
    for (let i = 0; i < SEG; i++) {
      const a0 = i * step;
      g.moveTo(p.x + r * Math.cos(a0), p.y + r * Math.sin(a0));
      g.arc(p.x, p.y, r, a0, a0 + step * 0.55);
    }
  }

  // The map's zoom now (1 if the game has none). The tilemap scales the line, so the line is drawn
  // at 1/zoom and keeps AIM_LINE_OUTER_PX and AIM_LINE_INNER_PX on the screen. The rings, the band
  // and the length follow the map.
  const AIM_LINE_OUTER_PX = 5;   // the line's dark edge, in screen px
  const AIM_LINE_INNER_PX = 3;   // its light core, in screen px
  const AIM_DOT_PX    = 4;      // the trail past a target: a dash is this wide, in screen px
  const AIM_DOT_EDGE_PX = 1;    // the dash's dark edge, in screen px
  const AIM_DOT_ALPHA = 0.8;    // the dash's light fill
  const AIM_DOT_EDGE_ALPHA = 0.5;
  const AIM_DOT_TILE  = 0.16;   // a dash, in tiles
  const AIM_GAP_TILE  = 0.12;   // a gap between dashes, in tiles
  function _zoomHere() {
    try {
      const z = $gameScreen.zoomScale();
      return z > 0 ? z : 1;
    } catch (e) { return 1; }
  }

  // The band and enemy rings go under
  // the line; the block ring sits on the line's end.
  function _updateAimView(set) {
    if (!AIM_ON || typeof PIXI === 'undefined' || !set || !set._tilemap) return;
    if (!set._absAim) {
      set._absAim = new PIXI.Graphics();
      set._tilemap.addChild(set._absAim);
    }
    const g = set._absAim;
    g.clear();
    if (!_aimVisible()) return;
    const tw = $gameMap.tileWidth();
    if (_bandView) _drawBand(g, _bandView);
    const aim = _aimState();
    if (!aim) return;
    for (const e of aim.enemies.dashed)  _ringDashed(g, _px(e.x, e.y), tw * AIM_RING_R);
    for (const e of aim.enemies.reached) _ring(g, _px(e.x, e.y), tw * AIM_RING_R);
    const a = _px(aim.ox, aim.oy);
    const b = _px(aim.end.x, aim.end.y);          // the solid line's end
    const f = _px(aim.full.x, aim.full.y);        // the trail's end (the same, unless a target)
    const z = _zoomHere();
    if (aim.tFull > aim.t + 1e-9) _dottedTrail(g, b, f, tw, z);
    g.lineStyle(AIM_LINE_OUTER_PX / z, INK, 1);
    g.moveTo(a.x, a.y);
    g.lineTo(b.x, b.y);
    g.lineStyle(AIM_LINE_INNER_PX / z, PAPER, 1);
    g.moveTo(a.x, a.y);
    g.lineTo(b.x, b.y);
    if (aim.blocked) {
      g.lineStyle(2, INK, 1);
      g.beginFill(PAPER, 1);
      g.drawCircle(f.x, f.y, tw * AIM_BLOCK_R);
      g.endFill();
    }
  }

  // The mouse pointer is hidden on the map while the cursor shows; Scene_Map.stop gives it back
  const POINTER_STYLE_ID = 'ABS_PointerHide';
  // Hides the OS pointer over the page (hide), or gives it back. A stylesheet rule (!important) covers every
  // canvas and the body; the inline styles cover the same elements.
  function _setPointer(hide) {
    try {
      if (typeof document === 'undefined' || !document) return;
      let st = document.getElementById(POINTER_STYLE_ID);
      if (hide && !st) {
        st = document.createElement('style');
        st.id = POINTER_STYLE_ID;
        st.textContent = 'html, body, canvas { cursor: none !important; }';
        (document.head || document.documentElement).appendChild(st);
      } else if (!hide && st && st.parentNode) {
        st.parentNode.removeChild(st);
      }
      const els = [document.body, typeof Graphics !== 'undefined' && Graphics ? Graphics._canvas : null];
      for (const el of els) if (el && el.style) el.style.cursor = hide ? 'none' : '';
    } catch (e) { /* no page to style */ }
  }

  function _drawCrosshair(g) {
    const R = CURSOR_ARM;
    g.lineStyle(4, PAPER, 1);     // a light edge, so it shows on dark ground
    g.moveTo(-R, 0); g.lineTo(R, 0);
    g.moveTo(0, -R); g.lineTo(0, R);
    g.lineStyle(2, INK, 1);
    g.moveTo(-R, 0); g.lineTo(R, 0);
    g.moveTo(0, -R); g.lineTo(0, R);
  }

  // The cursor: a crosshair on the scene (screen-fixed, not zoomed), where the mouse is
  function _updateCursor(scene) {
    if (_pointerIn && typeof TouchInput !== 'undefined' && TouchInput) _lastInside = { x: TouchInput.x, y: TouchInput.y };
    const show = AIM_ON && _pointerIn && typeof PIXI !== 'undefined' &&
      typeof TouchInput !== 'undefined' && !!TouchInput && _aimVisible();
    _setPointer(show);
    if (!show) {
      if (scene._absCursor) scene._absCursor.visible = false;
      return;
    }
    if (!scene._absCursor) {
      const g = new PIXI.Graphics();
      _drawCrosshair(g);
      const at = scene._spriteset ? scene.getChildIndex(scene._spriteset) + 1 : scene.children.length;
      scene.addChildAt(g, at);
      scene._absCursor = g;
    }
    scene._absCursor.visible = true;
    scene._absCursor.x = TouchInput.x;
    scene._absCursor.y = TouchInput.y;
  }

  const _Scene_Map_stop = Scene_Map.prototype.stop;
  Scene_Map.prototype.stop = function () {
    _setPointer(false);
    _Scene_Map_stop.call(this);
  };

  //===========================================================================
  // PUBLIC API
  //===========================================================================
  return {
    OK, CASTING, CANCELLED, NO_SKILL, BLOCKED, COOLDOWN, NO_SLOT, BUSY, UNSUPPORTED,
    use,
    useSlot,
    skillInfo:    _skillInfo,
    elementOf,
    applyElementOf,
    slots:        _slots,
    cooldownLeft: (caster, skillId) => _cooldowns.get(_cooldownKey(caster, skillId)) || 0,
    isCasting:    caster => _casts.has(_casterKey(caster)),
    castProgress: () => { const c = _casts.get('player'); return c ? { left: c.left, total: c.total } : null; },
    cancelCast:   caster => _casts.delete(_casterKey(caster)),
    castOf:       caster => {
      const c = _casts.get(_casterKey(caster));
      return c ? { skillId: c.info.id, left: c.left, total: c.total, castSpeed: c.info.castSpeed } : null;
    },
    projectiles:  () => _projectiles.slice(),
    // The aim from (fromX, fromY) to the cursor, as a unit vector; null without one. Melee uses it.
    aimToCursor:  (fromX, fromY) => _cursorVector(fromX, fromY),
    showMeleeBand,
    // The band's part the swinger's tile can see, in tile units (ABS_Battle does not use it: hits are tile tests)
    bandShape:      _bandShape,
    // A solid event (a door, a crate, not a creature) on tile (x, y): it stops a swing or an aim line
    solidAt:        (x, y) => _aimStopsAt({ x: x, y: y, casterId: 0 }),
    aimState:       _aimState,
    aimOrigin:      _aimOrigin,
    meleeBandView:  () => _bandView,
    update:       _update,
  };

})();

//=============================================================================
// Confirm load
//=============================================================================
console.log('[ABS] Skill v1.0.0 loaded.');

