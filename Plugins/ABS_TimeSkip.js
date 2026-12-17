//=============================================================================
// ABS_TimeSkip.js
//=============================================================================
/*:
 * @target MZ
 * @plugindesc [ABS] Time Skip — T opens a panel to choose how many game hours
 * to skip. The clock jumps at once after a short fade, and stands still while
 * the panel is open. Depends on ABS_Core, ABS_Controls, ABS_Clock, ABS_Interact.
 * Load after them.
 * @author Claude (Anthropic AI)
 *
 * @param FadeFrames
 * @text Fade Frames
 * @desc Frames of fade-out before the jump. The fade-in takes the same time.
 * @type number
 * @min 1
 * @default 20
 *
 * @param MaxHours
 * @text Max Hours per Skip
 * @desc The most game hours one skip can pass. 24 reaches the same time tomorrow.
 * @type number
 * @min 1
 * @max 24
 * @default 24
 *
 * @help
 * ============================================================
 * ABS_TimeSkip — skip ahead in time
 * ============================================================
 *
 * T opens the panel. Right (or Down, or the wheel scrolled down) adds an
 * hour; Left (or Up, or the wheel scrolled up) takes one away. OK fades out,
 * the clock jumps to the target time and the screen fades back in. ESC or T
 * closes the panel without skipping.
 *
 * While the panel is open, or the fade runs, the whole world stands still:
 * the clock, enemies and their shots, the player (no walking, attacks or
 * guard) and the camera zoom. Corpses, the blood moon and food spoilage read
 * the clock by time alone, so one jump brings them up to date.
 *
 * NOT OFFERED in combat (an enemy is alert, chasing or winding up, or an
 * enemy shot is in the air), while a message or event is running, while a
 * corpse is being harvested, or during the debug time stop. In combat, T
 * gives a buzz. If combat starts while the panel is open, the panel closes.
 * Opening the panel shuts the OK list; it comes back afterwards if something
 * is still in range.
 * More rules: ABS.TimeSkip.addBlocker(fn), where fn returns true to refuse.
 *
 * EVENTS
 *   'clock:skipped' (hours, fromTicks)   the jump has happened
 * ============================================================
 */

'use strict';

if (typeof ABS === 'undefined') {
  throw new Error('ABS_TimeSkip.js requires ABS_Core.js to be loaded first.');
}
if (!ABS.Controls) {
  throw new Error('ABS_TimeSkip.js requires ABS_Controls.js to be loaded first.');
}
if (!ABS.Clock) {
  throw new Error('ABS_TimeSkip.js requires ABS_Clock.js to be loaded first.');
}
if (!ABS.Interact) {
  throw new Error('ABS_TimeSkip.js requires ABS_Interact.js to be loaded first.');
}

ABS.registerPlugin('ABS_TimeSkip', '1.0.0',
  ['ABS_Core', 'ABS_Controls', 'ABS_Clock', 'ABS_Interact']);

ABS.TimeSkip = (() => {

  const P = PluginManager.parameters('ABS_TimeSkip');
  const FADE        = Math.max(1, Math.round(Number(P.FadeFrames ?? 20) || 20));
  const MAX_HOURS   = Math.min(24, Math.max(1, Math.round(Number(P.MaxHours ?? 24) || 24)));
  const START_HOURS = Math.min(6, MAX_HOURS);

  const KEY_T      = 84;      // T: no RMMZ or ABS_Controls binding uses it
  const PANEL_W    = 340;     // px
  const PANEL_H    = 240;     // px
  const DIAL_R     = 50;      // px, radius of the 24-hour ring
  const DIAL_CX    = 80;      // px, ring centre inside the window (left column)
  const DIAL_CY    = 112;     // px
  const TEXT_X     = 152;     // px, where the text column starts inside the contents
  const WHEEL_COOL = 8;       // frames between wheel steps (as in ABS_Interact)

  Input.keyMapper[KEY_T] = 'absTime';

  const _blockers = [];
  let _panel = null;   // { win, hours, wheelCool } while the panel is open
  let _skip  = null;   // { hours, frames } while the fade-out runs before the jump

  function addBlocker(fn) { _blockers.push(fn); }

  function isOpen() { return _panel !== null; }

  // The panel or the fade is on: the clock stands still and the player holds still
  function isBusy() { return _panel !== null || _skip !== null; }

  // Combat: an enemy is alert, chasing or winding up (ABS_AI), or an enemy
  // shot is still in the air (ABS_Skill: a shot whose caster is an enemy)
  function _inCombat() {
    if (ABS.AI?.isInCombat?.() === true) return true;
    const shots = ABS.Skill?.projectiles?.();
    return !!shots && shots.some(p => p.casterId !== 0);
  }

  function _canOpen() {
    if (!ABS.active || !$gameMap || !$gamePlayer) return false;
    if ($gameMessage.isBusy() || $gameMap.isEventRunning()) return false;
    if (ABS.Clock.isPaused()) return false;      // includes the debug time stop
    if (_inCombat()) return false;
    return !_blockers.some(fn => fn());
  }

  //===========================================================================
  // THE PANEL: a 24-hour ring (current time and target) beside the text
  //===========================================================================
  // The ring, its tick marks and the hour labels, drawn once
  function _ringBitmap() {
    const size = (DIAL_R + 30) * 2;
    const c = size / 2;
    const bmp = new Bitmap(size, size);
    const ctx = bmp._context;
    if (ctx) {
      ctx.save();
      ctx.strokeStyle = 'rgba(200,180,120,0.9)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(c, c, DIAL_R, 0, Math.PI * 2);
      ctx.stroke();
      for (let h = 0; h < 24; h++) {
        const a = (h / 24) * Math.PI * 2;
        const inner = DIAL_R - (h % 6 === 0 ? 10 : 5);
        ctx.beginPath();
        ctx.moveTo(c + Math.sin(a) * inner, c - Math.cos(a) * inner);
        ctx.lineTo(c + Math.sin(a) * DIAL_R, c - Math.cos(a) * DIAL_R);
        ctx.stroke();
      }
      ctx.restore();
    }
    const L = DIAL_R + 6;
    bmp.fontSize = 14;
    bmp.textColor = '#e8d9a8';
    bmp.drawText('0',  c - 10, c - L - 16, 20, 16, 'center');
    bmp.drawText('6',  c + L, c - 8, 20, 16, 'left');
    bmp.drawText('12', c - 10, c + L, 20, 16, 'center');
    bmp.drawText('18', c - L - 20, c - 8, 20, 16, 'right');
    return bmp;
  }

  // A hand from the ring's centre up to the 12 o'clock mark; it is rotated to the time
  function _handBitmap(color) {
    const len = DIAL_R - 8;
    const bmp = new Bitmap(4, len);
    bmp.fillRect(0, 0, 4, len, color);
    return bmp;
  }

  class Window_TimeSkip extends Window_Base {
    constructor(rect) {
      super(rect);
      ABS.Interact.roundWindow(this, rect.width, rect.height);
      const cx = this.padding + DIAL_CX;
      const cy = this.padding + DIAL_CY;
      this._ring = new Sprite(_ringBitmap());
      this._ring.anchor.x = 0.5;
      this._ring.anchor.y = 0.5;
      this._ring.x = cx;
      this._ring.y = cy;
      this.addChild(this._ring);
      this._nowHand = new Sprite(_handBitmap('rgba(220,220,220,0.8)'));
      this._tgtHand = new Sprite(_handBitmap('#ffd34d'));
      for (const hand of [this._nowHand, this._tgtHand]) {
        hand.anchor.x = 0.5;
        hand.anchor.y = 1;       // turns about its foot, at the ring's centre
        hand.x = cx;
        hand.y = cy;
        this.addChild(hand);
      }
      this._info = null;
    }

    // Shows the target that is `hours` ahead of the clock now
    setHours(hours) {
      const n = ABS.Clock.now();
      const minutes = n.hour * 60 + n.minute + hours * 60;
      this._info = {
        hours,
        nowH: n.hour,
        nowM: n.minute,
        hour: Math.floor(minutes / 60) % 24,
        minute: minutes % 60,
        nextDay: minutes >= 24 * 60,
      };
      this._nowHand.rotation = ((n.hour + n.minute / 60) / 24) * Math.PI * 2;
      this._tgtHand.rotation = ((this._info.hour + this._info.minute / 60) / 24) * Math.PI * 2;
      this.refresh();
    }

    refresh() {
      const c = this.contents;
      c.clear();
      const i = this._info;
      if (!i) return;
      const t = (h, m) => String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0');
      const w = c.width - TEXT_X;
      c.fontSize = 24;
      this.drawText('시간 넘기기', 0, 0, c.width, 'center');
      c.fontSize = 20;
      this.drawText('현재 ' + t(i.nowH, i.nowM), TEXT_X, 56, w);
      this.drawText('건너뛰기 +' + i.hours + '시간', TEXT_X, 96, w);
      this.drawText('목표 ' + t(i.hour, i.minute) + (i.nextDay ? ' 이튿날' : ''), TEXT_X, 136, w);
      c.fontSize = 16;
      c.drawText('←→ 조절', TEXT_X, 162, w, 20, 'left');
      c.drawText('OK 실행 · ESC 취소', TEXT_X, 182, w, 20, 'left');
    }
  }

  //===========================================================================
  // OPEN, ADJUST, CONFIRM
  //===========================================================================
  function _open() {
    ABS.Interact.close();              // the OK list gives way to the panel
    const rect = new Rectangle(
      Math.round((Graphics.boxWidth - PANEL_W) / 2),
      Math.round((Graphics.boxHeight - PANEL_H) / 2),
      PANEL_W, PANEL_H);
    const win = new Window_TimeSkip(rect);
    const scene = SceneManager._scene;
    _panel = { win, hours: START_HOURS, wheelCool: 0, scene };
    win.setHours(START_HOURS);
    if (scene && typeof scene.addWindow === 'function') scene.addWindow(win);
    SoundManager.playOk();
  }

  function _close() {
    if (!_panel) return;
    const win = _panel.win;
    if (win.parent) win.parent.removeChild(win);
    _panel = null;
  }

  function _step(delta) {
    const n = Math.max(1, Math.min(MAX_HOURS, _panel.hours + delta));
    if (n === _panel.hours) return;
    _panel.hours = n;
    _panel.win.setHours(n);
    SoundManager.playCursor();
  }

  // Mouse wheel: one step per cooldown, wheel down adds an hour (like the OK list)
  function _wheel() {
    const dy = (typeof TouchInput !== 'undefined' && TouchInput.wheelY) || 0;
    if (_panel.wheelCool > 0) _panel.wheelCool--;
    if (dy !== 0 && _panel.wheelCool === 0) {
      _step(dy > 0 ? 1 : -1);
      _panel.wheelCool = WHEEL_COOL;
    }
  }

  function _confirm() {
    const hours = _panel.hours;
    _close();
    _skip = { hours, frames: FADE };
    SceneManager._scene.startFadeOut(FADE);
  }

  // The jump itself, once the fade-out has run
  function _jump() {
    const hours = _skip.hours;
    _skip = null;
    const from = ABS.Clock.ticks();
    ABS.Clock.advance(hours * ABS.Clock.HOUR_TICKS);
    ABS.emit('clock:skipped', hours, from);
    SceneManager._scene.startFadeIn(FADE);
  }

  // While the panel is open or the fade runs, the player's attacks are dropped
  function _dropAttacks() {
    while (ABS.Controls.consume(ABS.Controls.ACTION.ATTACK)) { /* dropped */ }
  }

  function _panelFrame() {
    _dropAttacks();
    if ($gameMessage.isBusy() || $gameMap.isEventRunning() || _inCombat()) {
      _close();
      return;
    }
    // ESC is 'absMenu' in ABS_Controls; 'cancel' covers other pads; T closes it too
    if (Input.isTriggered('absMenu') || Input.isTriggered('cancel') || Input.isTriggered('absTime')) {
      SoundManager.playCancel();
      _close();
      return;
    }
    if (ABS.Controls.consume(ABS.Controls.ACTION.INTERACT)) {
      _confirm();
      return;
    }
    // Right and Down add an hour, Left and Up take one away; opposite keys cancel
    const dir = (Input.isRepeated('right') || Input.isRepeated('down') ? 1 : 0)
              - (Input.isRepeated('left') || Input.isRepeated('up') ? 1 : 0);
    if (dir !== 0) _step(dir);
    _wheel();
  }

  function _update() {
    // A pushed scene (the backpack) recreates Scene_Map and takes the panel's window
    // with it: the panel is dropped, so the clock and the player run again
    if (_panel && _panel.scene !== SceneManager._scene) _panel = null;
    if (_skip) {
      _dropAttacks();
      _skip.frames--;
      if (_skip.frames <= 0) _jump();
      return;
    }
    if (_panel) {
      _panelFrame();
      return;
    }
    if (Input.isTriggered('absTime')) {
      if (_canOpen()) _open();
      else if (_inCombat()) SoundManager.playBuzzer();   // no skipping in combat
    }
  }

  //===========================================================================
  // HOOKS
  //===========================================================================
  // The clock, the OK list and the player wait while the panel or the fade is busy
  ABS.Clock.addPauser(isBusy);

  // The field menu is one tier with the time skip panel and the backpack: its key
  // does nothing while the panel is open or fading
  const _Scene_Map_isMenuEnabled = Scene_Map.prototype.isMenuEnabled;
  Scene_Map.prototype.isMenuEnabled = function () {
    return _Scene_Map_isMenuEnabled.call(this) && !isBusy();
  };
  ABS.Interact.addBlocker(isBusy);

  // Default refusals (more with addBlocker)
  addBlocker(() => !!(ABS.Corpse && ABS.Corpse.isHarvesting && ABS.Corpse.isHarvesting()));

  const _Game_Player_canMove = Game_Player.prototype.canMove;
  Game_Player.prototype.canMove = function () {
    if (isBusy()) return false;
    return _Game_Player_canMove.call(this);
  };

  // The mouse wheel is the panel's while it is open, so the camera zoom ignores it
  if (Game_Screen.prototype.processScrollZoom) {
    const _processScrollZoom = Game_Screen.prototype.processScrollZoom;
    Game_Screen.prototype.processScrollZoom = function (delta) {
      if (isBusy()) return;
      return _processScrollZoom.call(this, delta);
    };
  }

  const _Scene_Map_update = Scene_Map.prototype.update;
  Scene_Map.prototype.update = function () {
    _Scene_Map_update.call(this);
    if (!ABS.active || !$gameMap || !$gamePlayer) return;
    _update();
  };

  // A map change ends the panel and any fade (the new map fades in on its own)
  ABS.on('map:transfer', () => {
    _close();
    _skip = null;
  });

  //===========================================================================
  // PUBLIC API
  //===========================================================================
  return {
    addBlocker,
    isOpen,
    isBusy,
    FADE,
    MAX_HOURS,
  };

})();

//=============================================================================
// Confirm load
//=============================================================================
console.log('[ABS] TimeSkip v1.0.0 loaded.');

