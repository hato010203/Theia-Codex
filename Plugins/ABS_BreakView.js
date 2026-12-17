//=============================================================================
// ABS_BreakView.js
//=============================================================================
/*:
 * @target MZ
 * @plugindesc [ABS] Break View — armour shards and a break sound when a
 * target's Armor Points reach 0 and it is Broken.
 * Depends on ABS_Core and ABS_Character. Load after both.
 * @author Claude (Anthropic AI)
 *
 * @help
 * ============================================================
 * ABS_BreakView — what a Break looks like
 * ============================================================
 * When Armor Points reach 0 (the BREAK status starts), grey and gold
 * armour shards burst out of the target and fall away, and the break
 * sound plays (audio/se/Break.ogg). The shards are drawn at run time;
 * no image files are needed.
 * ============================================================
 */

'use strict';

if (typeof ABS === 'undefined') {
  throw new Error('ABS_BreakView.js requires ABS_Core.js to be loaded first.');
}
if (!ABS.Character) {
  throw new Error('ABS_BreakView.js requires ABS_Character.js to be loaded first.');
}

ABS.registerPlugin('ABS_BreakView', '1.0.0', ['ABS_Core', 'ABS_Character']);

ABS.BreakView = (() => {

  const BREAK_SE      = 'Break';   // audio/se/Break.ogg
  const SE_VOLUME     = 90;
  const SHARD_COUNT   = 12;
  const SHARD_LIFE    = 40;        // frames until a shard is gone
  const SHARD_GRAVITY = 0.25;      // px per frame, added to the fall speed
  const SHARD_COLORS  = ['#c9d1da', '#8e97a3', '#e8ecf1', '#c9a227', '#f2d675'];

  const _bitmaps = {};             // one shared bitmap per colour
  let _live = [];                  // { sp, vx, vy, spin, life, maxLife }

  function _bitmapFor(color) {
    if (!_bitmaps[color]) {
      const bm = new Bitmap(8, 4);
      bm.fillRect(0, 0, 8, 4, color);
      _bitmaps[color] = bm;
    }
    return _bitmaps[color];
  }

  // Where the shards burst from: the body centre of the broken target on
  // screen. Enemies are events; the player is Game_Player. Null when the
  // target is not on this map.
  function _burstPoint(entity) {
    if (!entity || !$gameMap) return null;
    let ch = null;
    if (entity.type === 'enemy') {
      ch = $gameMap.event(entity.id);
    } else if (entity.type === 'actor') {
      const leader = ABS.getLeader ? ABS.getLeader() : null;
      if (leader && leader.actorId() === entity.id) ch = $gamePlayer;
    }
    if (!ch || !ch.screenX) return null;
    return { x: ch.screenX(), y: ch.screenY() - $gameMap.tileHeight() / 2 };
  }

  function _spawn(set, at) {
    for (let i = 0; i < SHARD_COUNT; i++) {
      const color = SHARD_COLORS[Math.floor(Math.random() * SHARD_COLORS.length)];
      const sp = new Sprite(_bitmapFor(color));
      sp.anchor.x = 0.5;
      sp.anchor.y = 0.5;
      const size = 0.6 + Math.random() * 0.8;
      sp.scale.x = size;
      sp.scale.y = size;
      sp.x = at.x + (Math.random() - 0.5) * 12;
      sp.y = at.y + (Math.random() - 0.5) * 12;
      set._tilemap.addChild(sp);

      // Mostly upward, spread sideways; then gravity brings them down
      const angle = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.2;
      const speed = 2 + Math.random() * 2.5;
      _live.push({
        sp,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        spin: (Math.random() - 0.5) * 0.4,
        life: SHARD_LIFE,
        maxLife: SHARD_LIFE,
      });
    }
  }

  function _removeSprite(sp) {
    if (sp.parent) sp.parent.removeChild(sp);
  }

  function _updateShards() {
    for (let i = _live.length - 1; i >= 0; i--) {
      const s = _live[i];
      s.sp.x += s.vx;
      s.sp.y += s.vy;
      s.vy += SHARD_GRAVITY;
      s.sp.rotation += s.spin;
      s.life--;
      s.sp.opacity = Math.max(0, Math.round(255 * s.life / s.maxLife));
      if (s.life <= 0) {
        _removeSprite(s.sp);
        _live.splice(i, 1);
      }
    }
  }

  function _clear() {
    for (const s of _live) _removeSprite(s.sp);
    _live = [];
  }

  // The Break: a target's AP reached 0 and ABS_Character started BREAK.
  // The sound plays whether or not the target is on screen.
  ABS.on('character:break', entity => {
    AudioManager.playSe({ name: BREAK_SE, volume: SE_VOLUME, pitch: 100, pan: 0 });
    const at = _burstPoint(entity);
    const scene = SceneManager._scene;
    const set = scene && scene._spriteset;
    if (at && set && set._tilemap) _spawn(set, at);
  });

  ABS.on('map:transfer', _clear);

  const _Spriteset_Map_update = Spriteset_Map.prototype.update;
  Spriteset_Map.prototype.update = function () {
    _Spriteset_Map_update.call(this);
    _updateShards();
  };

  return {
    liveCount: () => _live.length,
    clear: _clear,
  };

})();

//=============================================================================
// Confirm load
//=============================================================================
console.log('[ABS] BreakView v1.0.0 loaded.');

