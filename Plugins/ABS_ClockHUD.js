//=============================================================================
// ABS_ClockHUD.js
//=============================================================================
/*:
 * @target MZ
 * @plugindesc [ABS] Clock HUD — shows the in-game day and time at the top
 * right of the map screen. Depends on ABS_Core, ABS_Clock. Load after both.
 * @author Claude (Anthropic AI)
 *
 * @param Visible
 * @text Show Clock
 * @desc Show the in-game clock on the map screen.
 * @type boolean
 * @default true
 *
 * @help
 * ============================================================
 * ABS_ClockHUD — the in-game clock on screen
 * ============================================================
 *
 * Shows "N일차 HH:MM" at the top right of the map. Days count from 1.
 * The text changes once a minute. The clock is hidden in menus, since
 * the map screen is not the active scene there.
 * ============================================================
 */

'use strict';

if (typeof ABS === 'undefined') {
  throw new Error('ABS_ClockHUD.js requires ABS_Core.js to be loaded first.');
}
if (!ABS.Clock) {
  throw new Error('ABS_ClockHUD.js requires ABS_Clock.js to be loaded first.');
}

ABS.registerPlugin('ABS_ClockHUD', '1.0.0', ['ABS_Core', 'ABS_Clock']);

ABS.ClockHUD = (() => {

  const P = PluginManager.parameters('ABS_ClockHUD');
  const VISIBLE   = String(P.Visible ?? 'true') === 'true';

  const WIDTH     = 200;   // px
  const HEIGHT    = 30;    // px
  const MARGIN    = 12;    // px from the top-right corner
  const FONT_SIZE = 18;

  function _label(n) {
    const hh = String(n.hour).padStart(2, '0');
    const mm = String(n.minute).padStart(2, '0');
    return `${n.day + 1}일차 ${hh}:${mm}`;
  }

  function _create() {
    const sprite = new Sprite(new Bitmap(WIDTH, HEIGHT));
    sprite.anchor.x = 0;
    sprite.anchor.y = 0;
    sprite.x = Graphics.boxWidth - WIDTH - MARGIN;
    sprite.y = MARGIN;
    sprite._absKey = null;
    return sprite;
  }

  // Redraw only when the displayed minute changes
  function _update(sprite) {
    if (!sprite) return;
    if (!VISIBLE) {
      sprite.visible = false;
      return;
    }
    const n = ABS.Clock.now();
    const key = `${n.day}:${n.hour}:${n.minute}`;
    if (key !== sprite._absKey) {
      sprite._absKey = key;
      const bmp = sprite.bitmap;
      bmp.clear();
      bmp.fontSize     = FONT_SIZE;
      bmp.textColor    = '#ffffff';
      bmp.outlineColor = 'rgba(0,0,0,0.8)';
      bmp.outlineWidth = 3;
      bmp.drawText(_label(n), 0, 0, WIDTH, HEIGHT, 'right');
    }
    sprite.visible = true;
  }

  const _Scene_Map_createDisplayObjects = Scene_Map.prototype.createDisplayObjects;
  Scene_Map.prototype.createDisplayObjects = function () {
    _Scene_Map_createDisplayObjects.call(this);
    this._absClockSprite = _create();
    this.addChild(this._absClockSprite);
  };

  const _Scene_Map_update = Scene_Map.prototype.update;
  Scene_Map.prototype.update = function () {
    _Scene_Map_update.call(this);
    _update(this._absClockSprite);
  };

  return {
    label: _label,
  };

})();

//=============================================================================
// Confirm load
//=============================================================================
console.log('[ABS] ClockHUD v1.0.0 loaded.');

