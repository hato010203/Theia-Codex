//=============================================================================
// ABS_Interact.js
//=============================================================================
/*:
 * @target MZ
 * @plugindesc [ABS] Interact — the OK list. Floor items and bodies in range
 * open a list beside the player by themselves: one window per option, the
 * mouse wheel chooses, OK acts, ESC shuts it. The list follows the player and
 * closes when nothing is in range any more. Other plugins add their options
 * with ABS.Interact.register().
 * Depends on ABS_Core, ABS_Controls. Load before ABS_ItemDrop and ABS_Corpse.
 * @author Claude (Anthropic AI)
 *
 * @help
 * ============================================================
 * ABS_Interact — the OK menu
 * ============================================================
 *
 * Each provider returns its options in range:
 *   { label: 'text', dist: tiles, run: function () { ... }, closes: false }
 * Options are listed nearest first. Walking up to something in range opens
 * the list by itself. Each option is its own window; the F key box marks the
 * chosen one (OK runs it). Running an option takes it off the list and the
 * rest stay open; the list closes when nothing is left. closes: true ends
 * the list when that option runs (a corpse harvest).
 *
 * ESC shuts the list. It stays shut until something new comes into range (or
 * nothing is in range at all). OK on a shut list opens it again; a lone option
 * runs at once.
 *
 * While the list is open the player can still walk. The windows follow
 * the player, and the list closes once no option is in range. The mouse
 * wheel moves the chosen option; the camera zoom ignores the wheel then.
 * The list does not pause the world: you can be attacked while picking up
 * or harvesting.
 *
 * PROVIDERS (register with ABS.Interact.register(fn))
 *   fn() returns an array of options.
 *
 * BLOCKERS (ABS.Interact.addBlocker(fn))
 *   fn() returns true while an action is in progress; OK is then
 *   not offered (for example, during a corpse harvest).
 * ============================================================
 */

'use strict';

if (typeof ABS === 'undefined') {
  throw new Error('ABS_Interact.js requires ABS_Core.js to be loaded first.');
}
if (!ABS.Controls) {
  throw new Error('ABS_Interact.js requires ABS_Controls.js to be loaded first.');
}

ABS.registerPlugin('ABS_Interact', '1.0.0', ['ABS_Core', 'ABS_Controls']);

ABS.Interact = (() => {

  const MAX_VISIBLE = 6;    // option windows visible at once; the list scrolls
  const PANEL_W     = 252;  // px (30% narrower than the first version)
  const PANEL_H     = 52;   // px per option window
  const PANEL_GAP   = 8;    // px between option windows
  const PAD         = 6;    // px inside each window frame
  const RADIUS      = 14;   // px corner radius of the windows
  const BORDER      = 'rgba(140,190,255,0.9)';
  const KEY_W       = 40;   // px for the F key box
  const KEY_GAP     = 8;    // px between the F key box and its option
  const KEY_SLOT    = KEY_W + KEY_GAP;
  const GAP         = 12;   // px between the player and the F key box
  const WHEEL_COOL  = 8;    // frames between mouse-wheel steps

  const _providers = [];   // each: () => [ { label, dist, run, closes } ]
  const _blockers  = [];   // each: () => boolean
  let _menu = null;        // { options, index, panels, key, top, first } while open
  let _dismissedFor = null; // labels of the options ESC shut; null when not shut

  function register(fn)   { _providers.push(fn); }
  function addBlocker(fn) { _blockers.push(fn); }

  // All options in range, nearest first (ties keep provider order)
  function _gather() {
    const all = [];
    for (const fn of _providers) {
      for (const opt of fn() || []) all.push(opt);
    }
    all.sort((a, b) => a.dist - b.dist);
    return all;
  }

  function _blocked() {
    if ($gameMessage.isBusy() || $gameMap.isEventRunning()) return true;
    return _blockers.some(fn => fn());
  }

  //===========================================================================
  // ROUNDED WINDOWS
  //===========================================================================
  // The outline of a rounded box, inset by 1px so its border is not cut off
  function _roundedPath(ctx, w, h, r) {
    const i = 1;
    ctx.beginPath();
    ctx.moveTo(i + r, i);
    ctx.lineTo(w - i - r, i);
    ctx.arcTo(w - i, i, w - i, i + r, r);
    ctx.lineTo(w - i, h - i - r);
    ctx.arcTo(w - i, h - i, w - i - r, h - i, r);
    ctx.lineTo(i + r, h - i);
    ctx.arcTo(i, h - i, i, h - i - r, r);
    ctx.lineTo(i, i + r);
    ctx.arcTo(i, i, i + r, i, r);
    ctx.closePath();
  }

  // A rounded box: the windowskin's back texture clipped to the rounded outline
  // (a flat dark fill while the skin is not ready), with a thin border
  function _roundedBitmap(w, h, skin) {
    const bmp = new Bitmap(w, h);
    const ctx = bmp._context;
    if (!ctx || w <= 0 || h <= 0) return bmp;
    ctx.save();
    _roundedPath(ctx, w, h, RADIUS);
    ctx.clip();
    if (skin && skin.isReady()) {
      bmp.blt(skin, 0, 0, 96, 96, 0, 0, w, h);
    } else {
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fillRect(0, 0, w, h);
    }
    ctx.restore();
    ctx.save();
    _roundedPath(ctx, w, h, RADIUS);
    ctx.lineWidth = 2;
    ctx.strokeStyle = BORDER;
    ctx.stroke();
    ctx.restore();
    return bmp;
  }

  //===========================================================================
  // WINDOWS: one window per option, and one F key box beside the chosen one
  //===========================================================================
  // The square windowskin frame is hidden and a rounded box is drawn in its place.
  // The padding is small so a short window does not clip its text.
  // Gives a window the rounded look: RMMZ's square back (_backSprite, faded by
  // backOpacity) and frame (_frameSprite, shown by frameVisible, re-applied every
  // update) are switched off, and a rounded box is drawn behind the window
  function _roundWindow(win, w, h) {
    win.backOpacity = 0;
    win.frameVisible = false;
    win._roundBg = new Sprite(_roundedBitmap(w, h, win._windowskin));
    win.addChildAt(win._roundBg, 0);
  }

  class Window_InteractBase extends Window_Base {
    constructor(rect) {
      super(rect);
      _roundWindow(this, rect.width, rect.height);
    }

    standardPadding() { return PAD; }
  }

  class Window_InteractOption extends Window_InteractBase {
    constructor(rect, label) {
      super(rect);
      this._label = label;
      this.refresh();
    }

    setChosen(on) {
      this.contentsOpacity = on ? 255 : 140;
    }

    refresh() {
      this.contents.clear();
      this.drawText(this._label, 4, 0, this.contents.width - 8);
    }
  }

  class Window_InteractKey extends Window_InteractBase {
    constructor(rect) {
      super(rect);
      this.refresh();
    }

    refresh() {
      this.contents.clear();
      this.drawText('F', 0, 0, this.contents.width, 'center');
    }
  }

  //===========================================================================
  // THE LIST: builds, places and closes the windows
  //===========================================================================
  // Take the windows off the screen (RMMZ scenes have no removeWindow; a window
  // is a display child, so it is removed from its parent)
  function _unshow(m) {
    for (const w of [...m.panels, m.key]) {
      if (w.parent) w.parent.removeChild(w);
    }
  }

  // The top-left of the window stack: beside the player, centred on the body
  function _anchor(shown) {
    const tw = $gameMap.tileWidth();
    const th = $gameMap.tileHeight();
    const totalH = shown * PANEL_H + (shown - 1) * PANEL_GAP;
    const x = Math.max(KEY_SLOT, Math.min($gamePlayer.screenX() + tw / 2 + GAP + KEY_SLOT, Graphics.boxWidth - PANEL_W));
    const top = Math.max(0, Math.min($gamePlayer.screenY() - th / 2 - totalH / 2, Graphics.boxHeight - totalH));
    return { x: Math.round(x), top: Math.round(top) };
  }

  // Stacks the windows beside the player, scrolls them around the cursor, and
  // lights the chosen one with the F key box
  function _place(m) {
    const n = m.options.length;
    const shown = Math.min(n, MAX_VISIBLE);
    const a = _anchor(shown);
    m.first = Math.max(0, Math.min(m.index - Math.floor(MAX_VISIBLE / 2), n - shown));
    m.panels.forEach((p, i) => {
      const row = i - m.first;
      p.visible = row >= 0 && row < shown;
      p.x = a.x;
      p.y = a.top + row * (PANEL_H + PANEL_GAP);
      p.setChosen(i === m.index);
    });
    const chosen = m.panels[m.index];
    m.key.visible = chosen.visible;
    m.key.x = a.x - KEY_SLOT;
    m.key.y = chosen.y;
  }

  // Shows one window per option. Replaces whatever the list showed before.
  function _show(options, index) {
    _close();
    const n = options.length;
    if (n === 0) return;
    const scene = SceneManager._scene;
    const m = {
      scene,                          // the scene its windows were added to
      options,
      index: Math.max(0, Math.min(index, n - 1)),
      panels: [],
      key: null,
      top: 0,
      first: 0,
    };
    m.panels = options.map(opt => new Window_InteractOption(new Rectangle(0, 0, PANEL_W, PANEL_H), opt.label));
    m.key = new Window_InteractKey(new Rectangle(0, 0, KEY_W, PANEL_H));
    _menu = m;
    if (scene && typeof scene.addWindow === 'function') {
      for (const w of m.panels) scene.addWindow(w);
      scene.addWindow(m.key);
    }
    _place(m);
  }

  function _step(delta) {
    const n = _menu.options.length;
    _menu.index = (_menu.index + delta + n) % n;
    _place(_menu);
  }

  function _open(list) {
    _wheelCool = 0;                   // a new list takes its first wheel tick at once
    _show(list, 0);
  }

  function _close() {
    if (!_menu) return;
    // The windows of a scene that has been replaced went with that scene
    if (_menu.scene === SceneManager._scene) _unshow(_menu);
    _menu = null;
  }

  // After an action: the list shows what is still in range and the cursor stays
  // where it was (so it lands on the next option); nothing left closes it
  function _refreshMenu() {
    if (!_menu) return;
    const list = _gather();
    if (list.length === 0) _close();
    else _show(list, _menu.index);
  }

  // While the list is open: it closes once nothing is in range, follows the
  // player, and is rebuilt when the options in range change (the cursor stays
  // on its option when it is still there)
  function _tick() {
    const list = _gather();
    if (list.length === 0) {
      _dismissedFor = null;           // out of range: the next approach shows it again
      _close();
      return;
    }
    const old = _menu.options;
    const same = list.length === old.length && list.every((o, i) => o.label === old[i].label);
    if (!same) {
      const label = old[_menu.index] ? old[_menu.index].label : null;
      const found = list.findIndex(o => o.label === label);
      _show(list, found >= 0 ? found : _menu.index);
      return;                         // _show has placed the windows
    }
    _menu.options = list;             // same options, fresh run functions
    _place(_menu);
  }

  //===========================================================================
  // PER-FRAME
  //===========================================================================
  // Mouse wheel moves the cursor like Down/Up. One step per cooldown, so a fast
  // wheel or a trackpad does not whirl the cursor.
  let _wheelCool = 0;
  function _wheel() {
    const dy = (typeof TouchInput !== 'undefined' && TouchInput.wheelY) || 0;
    if (_wheelCool > 0) _wheelCool--;
    if (dy !== 0 && _wheelCool === 0) {
      _step(Math.sign(dy));
      _wheelCool = WHEEL_COOL;
    }
  }

  // After ESC the list stays shut until a label comes into range that it was not
  // shut with (a second stack of the same label counts as new)
  function _hasNew(list, shut) {
    const left = [...shut];
    for (const o of list) {
      const i = left.indexOf(o.label);
      if (i < 0) return true;
      left.splice(i, 1);
    }
    return false;
  }

  function _update() {
    // A pushed scene (the backpack) recreates Scene_Map, and the windows of the old
    // one go with it. The list is dropped; if its options are still in range it is
    // shown again below, on the new scene
    if (_menu && _menu.scene !== SceneManager._scene) _menu = null;
    if (_menu) {
      // A message or an event takes over the screen: the list goes
      if ($gameMessage.isBusy() || $gameMap.isEventRunning()) {
        _close();
        return;
      }
      _tick();
      if (!_menu) return;             // nothing left in range
      _wheel();
      // ESC is 'absMenu' in ABS_Controls (keyCode 27); 'cancel' covers other pads
      if (Input.isTriggered('cancel') || Input.isTriggered('absMenu')) {
        _dismissedFor = _menu.options.map(o => o.label);
        _close();
        return;
      }
      if (ABS.Controls.consume(ABS.Controls.ACTION.INTERACT)) {
        const pick = _menu.options[_menu.index];
        if (!pick) { _close(); return; }
        if (pick.closes) {
          _close();
          pick.run();
        } else {
          pick.run();
          _refreshMenu();
        }
      }
      return;
    }

    if (_blocked()) return;
    const list = _gather();
    if (list.length === 0) {
      _dismissedFor = null;             // out of range: the next approach shows it again
      return;                           // (an OK press with nothing here stays buffered)
    }
    if (ABS.Controls.has(ABS.Controls.ACTION.INTERACT)) {
      // OK on a shut list: a lone option runs, otherwise the list opens
      ABS.Controls.consume(ABS.Controls.ACTION.INTERACT);
      _dismissedFor = null;
      if (list.length === 1) list[0].run();
      else _open(list);
      return;
    }
    // Walking up to something opens the list by itself. After ESC it stays shut
    // unless something new has come into range
    if (_dismissedFor === null || _hasNew(list, _dismissedFor)) _open(list);
  }

  const _Scene_Map_update = Scene_Map.prototype.update;
  Scene_Map.prototype.update = function () {
    _Scene_Map_update.call(this);
    if (!ABS.active || !$gameMap || !$gamePlayer) return;
    _update();
  };

  // While the list is open the mouse wheel is its cursor, so the camera zoom
  // (Kadajah_ZoomTools, loaded before this plugin) ignores it
  if (Game_Screen.prototype.processScrollZoom) {
    const _processScrollZoom = Game_Screen.prototype.processScrollZoom;
    Game_Screen.prototype.processScrollZoom = function (delta) {
      if (_menu) return;
      return _processScrollZoom.call(this, delta);
    };
  }

  ABS.on('map:transfer', () => { _close(); _dismissedFor = null; });

  //===========================================================================
  // PUBLIC API
  //===========================================================================
  return {
    register,
    addBlocker,
    gather: _gather,
    isMenuOpen: () => !!_menu,
    close: _close,                  // shuts the list (ABS_TimeSkip shuts it when its panel opens)
    cursor: () => (_menu ? _menu.index : -1),
    roundWindow: _roundWindow,      // the rounded look, for other ABS windows (ABS_TimeSkip)
  };

})();

//=============================================================================
// Confirm load
//=============================================================================
console.log('[ABS] Interact v1.0.0 loaded.');

