//=============================================================================
// ABS_ChemistryView.js
//=============================================================================
/*:
 * @target MZ
 * @plugindesc [ABS] Chemistry View — animated fire and steam on map objects.
 * Depends on ABS_Chemistry. Load after it.
 * @author Claude (Anthropic AI)
 *
 * @help
 * ============================================================
 * ABS_ChemistryView — what the chemistry looks like
 * ============================================================
 *
 * Fire: an animated flame over every burning object on the current map.
 * Steam: a rising, fading puff over every object with steam.
 * Both are drawn on canvas at run time; no image files are needed.
 * ============================================================
 */

'use strict';

if (typeof ABS === 'undefined') {
  throw new Error('ABS_ChemistryView.js requires ABS_Core.js to be loaded first.');
}
if (!ABS.Chemistry) {
  throw new Error('ABS_ChemistryView.js requires ABS_Chemistry.js to be loaded first.');
}

ABS.registerPlugin('ABS_ChemistryView', '1.0.0', ['ABS_Core', 'ABS_Chemistry']);

ABS.ChemistryView = (() => {

  const FX_W = 48, FX_H = 64;
  const REDRAW_EVERY = 4;         // frames between redraws of one animated sprite
  const STEAM_LIFT = 20;          // px the steam hangs above the object

  //===========================================================================
  // ANIMATED SPRITES
  //===========================================================================
  function _makeFx(kind) {
    const sp = new Sprite(new Bitmap(FX_W, FX_H));
    sp.anchor.x = 0.5;
    sp.anchor.y = 1;
    sp._absKind = kind;
    sp._absT = Math.floor(Math.random() * 1000);
    sp._absRedraw = 0;
    return sp;
  }

  function _dirty(bm) {
    if (bm._setDirty) bm._setDirty();
  }

  // Three tongues of flame that flicker out of phase
  function _drawFire(sp) {
    const bm = sp.bitmap;
    const ctx = bm._context;
    if (!ctx) return;
    const t = sp._absT;
    const base = FX_H - 4;
    bm.clear();
    for (let i = 0; i < 3; i++) {
      const cx = 14 + i * 10;
      const h = 22 + 8 * Math.sin(t * 0.25 + i * 2.1) + (i === 1 ? 6 : 0);
      const w = 7 - i;
      const sway = 2 * Math.sin(t * 0.3 + i);
      const grad = ctx.createLinearGradient(cx, base, cx, base - h);
      grad.addColorStop(0, 'rgba(255,90,20,0.95)');
      grad.addColorStop(0.5, 'rgba(255,190,40,0.9)');
      grad.addColorStop(1, 'rgba(255,250,200,0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(cx - w, base);
      ctx.quadraticCurveTo(cx + sway, base - h * 0.5, cx, base - h);
      ctx.quadraticCurveTo(cx - sway, base - h * 0.5, cx + w, base);
      ctx.closePath();
      ctx.fill();
    }
    _dirty(bm);
  }

  // Four puffs that rise and fade, each on its own cycle
  function _drawSteam(sp) {
    const bm = sp.bitmap;
    const ctx = bm._context;
    if (!ctx) return;
    const t = sp._absT;
    bm.clear();
    for (let i = 0; i < 4; i++) {
      const phase = ((t + i * 15) % 60) / 60;          // 0 -> 1 over one second
      const x = FX_W / 2 + Math.sin(t * 0.08 + i * 1.7) * 8;
      const y = FX_H - 8 - phase * (FX_H - 16);
      const r = 5 + phase * 6;
      ctx.globalAlpha = (1 - phase) * 0.7;
      ctx.fillStyle = 'rgb(235,245,255)';
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    _dirty(bm);
  }

  //===========================================================================
  // SYNC: one overlay per burning or steaming object on the current map
  //===========================================================================
  // The sprite that draws a record: the player's own sprite for the player
  // record, otherwise the event's sprite. Game_Player has no event id, so the
  // player is matched by the character object itself.
  function _spriteFor(set, id) {
    if (id === ABS.Chemistry.PLAYER) {
      return set._characterSprites.find(s => s._character === $gamePlayer) || null;
    }
    return set._characterSprites.find(s =>
      s._character && s._character.eventId && s._character.eventId() === id) || null;
  }

  function _syncSpriteset(set) {
    if (!set || !set._characterSprites || !set._tilemap) return;
    if (!$gameMap || !$gameMap.mapId) return;
    if (!set._absFx) set._absFx = {};

    const mapId = $gameMap.mapId();
    const wanted = {};
    for (const it of ABS.Chemistry.listOn(mapId)) {
      if (it.burning) wanted['f' + it.eventId] = { kind: 'fire', e: it.eventId, dy: 0 };
      if (it.steam)   wanted['s' + it.eventId] = { kind: 'steam', e: it.eventId, dy: -STEAM_LIFT };
    }

    // Overlays whose state has ended (or whose map is gone) are removed
    for (const key of Object.keys(set._absFx)) {
      if (wanted[key]) continue;
      const sp = set._absFx[key];
      set._tilemap.removeChild(sp);
      if (sp.bitmap && sp.bitmap.destroy) sp.bitmap.destroy();
      delete set._absFx[key];
    }

    for (const key of Object.keys(wanted)) {
      const w = wanted[key];
      const evSpr = _spriteFor(set, w.e);
      if (!evSpr) continue;

      let sp = set._absFx[key];
      if (!sp) {
        sp = _makeFx(w.kind);
        set._tilemap.addChild(sp);
        set._absFx[key] = sp;
      }
      sp.x = evSpr.x;
      sp.y = evSpr.y + w.dy;
      sp._absT++;
      sp._absRedraw--;
      if (sp._absRedraw <= 0) {
        sp._absRedraw = REDRAW_EVERY;
        if (w.kind === 'fire') _drawFire(sp);
        else _drawSteam(sp);
      }
    }
  }

  const _Spriteset_Map_update = Spriteset_Map.prototype.update;
  Spriteset_Map.prototype.update = function () {
    _Spriteset_Map_update.call(this);
    _syncSpriteset(this);
  };

  //===========================================================================
  // FACING: the event in front of the player
  //===========================================================================
  // The event on the tile the player faces (first one found), or null
  function _facedEvent() {
    if (!$gamePlayer || !$gameMap || !$gameMap.eventsXy) return null;
    const d = $gamePlayer.direction();
    const dx = d === 4 ? -1 : (d === 6 ? 1 : 0);
    const dy = d === 8 ? -1 : (d === 2 ? 1 : 0);
    const list = $gameMap.eventsXy($gamePlayer.x + dx, $gamePlayer.y + dy);
    return list && list.length > 0 ? list[0] : null;
  }

  return {
    syncSpriteset: _syncSpriteset,
    facedEvent: _facedEvent,
  };

})();

//=============================================================================
// Confirm load
//=============================================================================
console.log('[ABS] ChemistryView v1.0.0 loaded.');

