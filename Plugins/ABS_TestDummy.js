//=============================================================================
// ABS_TestDummy.js
//=============================================================================
/*:
 * @target MZ
 * @plugindesc [ABS] Test Dummy — fixed training dummy that fires projectiles,
 * either in a fixed direction or aimed at the player, so guard, Just Guard
 * reflection and Guard Break can be tested in play. Depends on ABS_Core,
 * ABS_Battle, ABS_AI. Load after ABS_AI and ABS_Battle.
 * @author Claude (Anthropic AI)
 *
 * @param OnSwitch
 * @text Enable Switch
 * @desc While this switch is ON, test dummies fire. Off = idle.
 * @type switch
 * @default 101
 *
 * @param IntervalVar
 * @text Rate Variable
 * @desc Shots per second x 10. 10 = 1 shot/s, 100 = 10 shots/s, 0 = no shots.
 * @type variable
 * @default 101
 *
 * @param ModeVar
 * @text Mode Variable
 * @desc 0 = fire 상 (up), 1 = fire 하 (down), 2 = fire 좌 (left),
 * 3 = fire 우 (right), 4 = aim at the player. Other values fire 상.
 * @type variable
 * @default 102
 *
 * @param DamageVar
 * @text Damage Variable
 * @desc Projectile ATK. 0 or unset uses DefaultDamage.
 * @type variable
 * @default 103
 *
 * @param DefaultDamage
 * @text Default Damage (ATK)
 * @type number
 * @default 20
 *
 * @param TelegraphFrames
 * @text Telegraph Frames
 * @desc Frames before a shot that the red "!" shows (not shown above 3 shots/s).
 * @type number
 * @default 30
 *
 * @param ProjectileSpeed
 * @text Projectile Speed (tiles/frame)
 * @type number
 * @decimals 2
 * @default 0.12
 *
 * @param ProjectileRange
 * @text Projectile Range (tiles)
 * @type number
 * @default 10
 *
 * @help
 * ============================================================
 * ABS_TestDummy — Projectile Training Dummy
 * ============================================================
 *
 * SETUP
 *   1. Create an event named "TestDummy" (case, spaces and
 *      punctuation are ignored, so "Test Dummy" also works).
 *   2. Set its Move Type to Fixed.
 *   3. Add the comment <enemy: 0, 9999, 0, 0> so the player's
 *      hits land. The dummy's AI is forced to a 'training'
 *      mode that never moves or attacks on its own.
 *
 * CONTROL (in-game switches and variables)
 *   Switch 101     ON = dummies fire, OFF = idle.
 *   Variable 101   Rate: shots per second x 10.
 *                    10 = 1/s, 100 = 10/s, 0 = no shots.
 *                    Interval = 600 / rate frames.
 *   Variable 102   Mode:
 *                    0 = fire 상 (projectile flies UP)
 *                    1 = fire 하 (flies DOWN)
 *                    2 = fire 좌 (flies LEFT)
 *                    3 = fire 우 (flies RIGHT)
 *                    4 = aim at the player's position at launch
 *   Variable 103   Projectile ATK (0 = 20).
 *
 * The mode is the direction the projectile TRAVELS, independent of
 * the player. The dummy turns to face that direction: 상 (north)
 * shows its rear, 하 (south) shows its front, 좌 faces west and
 * 우 faces east. A fixed-mode shot hits only a player standing in
 * its line of fire.
 *
 * JUST GUARD
 *   A Just Guard reflects the projectile back at the dummy. The
 *   reflected shot deals the projectile's ATK minus the dummy's DEF
 *   (the dummy never dies).
 *
 * The mode names are the shooter's firing direction. Whether a hit
 * lands on the front or the rear depends on the player's facing:
 * a 상 shot hits the rear when the player faces up, and the front
 * when the player faces down.
 *
 * The developer console logs detection, fire, hit and reflection.
 * ============================================================
 */

'use strict';

if (typeof ABS === 'undefined') {
  throw new Error('ABS_TestDummy.js requires ABS_Core.js to be loaded first.');
}
if (!ABS.Battle) {
  throw new Error('ABS_TestDummy.js requires ABS_Battle.js to be loaded first.');
}
if (!ABS.AI) {
  throw new Error('ABS_TestDummy.js requires ABS_AI.js to be loaded first.');
}

ABS.registerPlugin('ABS_TestDummy', '1.0.0', ['ABS_Core', 'ABS_Battle', 'ABS_AI']);

//=============================================================================
// ABS.TestDummy namespace
//=============================================================================
ABS.TestDummy = (() => {

  const P = PluginManager.parameters('ABS_TestDummy');
  const SWITCH_ID        = Number(P.OnSwitch || 101);
  const RATE_VAR         = Number(P.IntervalVar || 101);
  const MODE_VAR         = Number(P.ModeVar || 102);
  const DAMAGE_VAR       = Number(P.DamageVar || 103);
  const DEFAULT_DAMAGE   = Number(P.DefaultDamage || 20);
  const TELEGRAPH_FRAMES = Number(P.TelegraphFrames || 30);
  const PROJ_SPEED       = Number(P.ProjectileSpeed || 0.12);
  const PROJ_RANGE       = Number(P.ProjectileRange || 10);
  const REFLECT_RANGE    = PROJ_RANGE * 2;  // a reflected shot flies back to the dummy
  const PROJ_HIT_RADIUS  = 0.45;            // tiles from the player's centre
  const ALERT_MIN_INTERVAL = 20;            // no "!" above 3 shots/s (too cluttered)
  const NAME_KEY         = 'testdummy';

  // Fixed modes: direction the projectile travels (unit vector)
  // dir = the way the dummy's sprite faces (8 up = rear shown, 2 down = front shown)
  const MODES = [
    { label: '상', dx:  0, dy: -1, dir: 8 }, // 0: fire north, rear shown
    { label: '하', dx:  0, dy:  1, dir: 2 }, // 1: fire south, front shown
    { label: '좌', dx: -1, dy:  0, dir: 4 }, // 2: fire west
    { label: '우', dx:  1, dy:  0, dir: 6 }, // 3: fire east
  ];
  const MODE_AIM = 4;                // aim at the player

  const _state       = new Map();    // eventId -> { timer }
  const _projectiles = [];           // { x, y, ux, uy, traveled, maxTravel, dmg, owner, reflected, sprite }
  let   _bulletBitmap = null;

  function _isDummy(event) {
    const name = event.event()?.name ?? '';
    return name.toLowerCase().replace(/[^a-z0-9]/g, '').startsWith(NAME_KEY);
  }

  function _enabled() { return $gameSwitches.value(SWITCH_ID); }
  function _mode()    { return $gameVariables.value(MODE_VAR); }

  // The sprite faces the firing direction; aim mode turns toward the player
  function _faceMode(event) {
    if (_mode() === MODE_AIM) {
      event.turnTowardCharacter($gamePlayer);
      return;
    }
    const d = MODES[_mode()] ?? MODES[0];
    event.setDirection(d.dir);
  }

  // Rate variable: shots/second x 10. Returns the interval in frames, 0 = no shots.
  function _interval() {
    const rate = Math.max(0, $gameVariables.value(RATE_VAR));
    return rate > 0 ? Math.max(1, Math.round(600 / rate)) : 0;
  }

  function _damage() {
    const v = $gameVariables.value(DAMAGE_VAR);
    return v > 0 ? v : DEFAULT_DAMAGE;
  }

  // Shared bullet bitmap, created on first use
  function _bulletBmp() {
    if (_bulletBitmap) return _bulletBitmap;
    const bmp = new Bitmap(24, 24);
    const ctx = bmp.context;
    ctx.beginPath();
    ctx.arc(12, 12, 9, 0, Math.PI * 2);
    ctx.fillStyle   = 'rgba(255,90,40,0.95)';
    ctx.fill();
    ctx.lineWidth   = 2;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    bmp.baseTexture.update();
    _bulletBitmap = bmp;
    return bmp;
  }

  // Red "!" above the dummy, via the ABS_HUD alert popup
  function _alert(event) {
    const spriteset = SceneManager._scene?._spriteset;
    if (spriteset && typeof spriteset.createAbsAlertPopup === 'function') {
      spriteset.createAbsAlertPopup(event, '!', '#ff4444');
    }
  }

  // The sprite is a view: it is placed every frame from the projectile's
  // logical position, in tilemap (world) coordinates like the stamina ring.
  function _placeSprite(p) {
    const tw = $gameMap.tileWidth();
    const th = $gameMap.tileHeight();
    p.sprite.x = $gameMap.adjustX(p.x) * tw + tw / 2;
    p.sprite.y = $gameMap.adjustY(p.y) * th + th / 2;
  }

  function _fire(event) {
    const mode = _mode();
    let ux, uy, label;

    if (mode === MODE_AIM) {
      const dx = $gamePlayer._realX - event._realX;
      const dy = $gamePlayer._realY - event._realY;
      const len = Math.hypot(dx, dy) || 1;
      ux = dx / len;
      uy = dy / len;
      label = 'aim';
    } else {
      const d = MODES[mode] ?? MODES[0];
      ux = d.dx;
      uy = d.dy;
      label = d.label;
    }

    const spriteset = SceneManager._scene?._spriteset;
    const sprite = new Sprite(_bulletBmp());
    sprite.anchor.x = 0.5;
    sprite.anchor.y = 0.5;
    spriteset?._tilemap?.addChild(sprite);

    const p = {
      x: event._realX, y: event._realY,
      ux, uy,
      traveled: 0, maxTravel: PROJ_RANGE,
      dmg: _damage(),
      owner: event,
      reflected: false,
      sprite,
    };
    _placeSprite(p);
    _projectiles.push(p);
    console.log(`[ABS] TestDummy fire: ${label}, travel (${ux.toFixed(2)}, ${uy.toFixed(2)})`);
  }

  function _removeProjectile(index) {
    const p = _projectiles[index];
    if (p.sprite && p.sprite.parent) p.sprite.parent.removeChild(p.sprite);
    _projectiles.splice(index, 1);
  }

  // The shot comes from behind its travel direction: a virtual source point for
  // ABS_Battle's guard tests (front / side / rear) and its Just Guard reflection.
  function _shotSource(p) {
    return {
      x: $gamePlayer.x - p.ux,
      y: $gamePlayer.y - p.uy,
    };
  }

  function _resolveHit(p) {
    const dealt = ABS.Battle.receiveDamage(p.dmg, { atk: p.dmg, name: 'TestDummy' }, _shotSource(p), false);
    console.log(`[ABS] TestDummy projectile hit: ATK ${p.dmg}, HP dealt ${dealt}` +
      (dealt === 0 ? ' (blocked, or i-frames)' : ''));
  }

  // Just Guard: reverse the shot back toward the dummy
  function _reflect(p) {
    p.ux = -p.ux;
    p.uy = -p.uy;
    p.traveled = 0;
    p.maxTravel = REFLECT_RANGE;
    p.reflected = true;
    console.log('[ABS] TestDummy projectile reflected by Just Guard');
  }

  // A reflected shot that reaches the dummy damages it
  // Reflected shot: damage = the shooter's ATK (p.dmg) minus the dummy's DEF
  function _hitOwner(p) {
    const data = ABS.Battle.getEnemyData(p.owner.eventId());
    const dmg  = Math.max(1, p.dmg - (data?.def ?? 0));
    if (data) {
      data.hp = Math.max(1, data.hp - dmg);   // training dummy never dies
      console.log(`[ABS] TestDummy reflected shot hit the dummy: ${dmg} dmg, dummy HP ${data.hp}`);
    }
    ABS.emit('battle:damageNumber', p.owner, dmg);
  }

  function _updateProjectiles() {
    for (let i = _projectiles.length - 1; i >= 0; i--) {
      const p = _projectiles[i];
      p.x += p.ux * PROJ_SPEED;
      p.y += p.uy * PROJ_SPEED;
      p.traveled += PROJ_SPEED;

      if (p.reflected) {
        const dd = Math.hypot(p.x - p.owner._realX, p.y - p.owner._realY);
        if (dd <= PROJ_HIT_RADIUS) {
          _hitOwner(p);
          _removeProjectile(i);
        } else if (p.traveled >= p.maxTravel) {
          _removeProjectile(i);
        } else {
          _placeSprite(p);
        }
        continue;
      }

      const dist = Math.hypot(p.x - $gamePlayer._realX, p.y - $gamePlayer._realY);
      if (dist <= PROJ_HIT_RADIUS) {
        if (ABS.Battle.tryReflectProjectile(_shotSource(p))) {
          _reflect(p);
          _placeSprite(p);
        } else {
          _resolveHit(p);
          _removeProjectile(i);
        }
      } else if (p.traveled >= p.maxTravel) {
        console.log('[ABS] TestDummy projectile missed (out of range)');
        _removeProjectile(i);
      } else {
        _placeSprite(p);
      }
    }
  }

  function update() {
    if (!$gameMap || !$gamePlayer) return;
    if (ABS.TimeStop?.isFrozen?.()) return;   // time stop: no shots, no flight
    if ($gameMessage?.isBusy?.()) return;

    _updateProjectiles();

    const enabled  = _enabled();
    const interval = _interval();             // 0 = no shots

    for (const event of $gameMap.events()) {
      if (!_isDummy(event)) continue;

      let st = _state.get(event.eventId());
      if (!st) {
        st = { timer: Math.max(1, interval) };
        _state.set(event.eventId(), st);
        const hasEnemy = !!ABS.AI.getEnemyData(event);
        console.log(`[ABS] TestDummy detected: "${event.event().name}" ` +
          `(eventId ${event.eventId()}) at (${event.x}, ${event.y})` +
          (hasEnemy ? '' : ' — NO <enemy> comment: player hits will not land'));
      }

      // Training dummies never move or attack on their own
      const data = ABS.AI.getEnemyData(event);
      if (data && data.hostility !== 'training') data.hostility = 'training';

      _faceMode(event);

      if (!enabled || interval <= 0) {
        st.timer = Math.max(1, interval);
        continue;
      }

      if (st.timer > interval) st.timer = interval;
      st.timer--;

      const lead = Math.min(TELEGRAPH_FRAMES, Math.floor(interval / 2));
      if (interval >= ALERT_MIN_INTERVAL && st.timer === lead) _alert(event);
      if (st.timer <= 0) {
        _fire(event);
        st.timer = interval;
      }
    }
  }

  ABS.on('map:transfer', () => {
    _state.clear();
    _projectiles.length = 0;   // sprites go away with the old spriteset
  });

  const _Scene_Map_update = Scene_Map.prototype.update;
  Scene_Map.prototype.update = function () {
    _Scene_Map_update.call(this);
    update();
  };

  return { update };

})();

//=============================================================================
// Confirm load
//=============================================================================
console.log('[ABS] TestDummy v1.0.0 loaded.');

