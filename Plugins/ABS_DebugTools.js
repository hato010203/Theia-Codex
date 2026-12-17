//=============================================================================
// ABS_DebugTools.js
//=============================================================================
/*:
 * @target MZ
 * @plugindesc [ABS] Debug Tools — cheat-style debugging switches. Currently:
 * time stop (freezes the world), free-move while stopped, and one-frame step.
 * Load LAST, after ABS_TestDummy.
 * @author Claude (Anthropic AI)
 *
 * @param ToggleKey
 * @text Time Stop Key
 * @desc KeyboardEvent.code that toggles time stop.
 * @type string
 * @default Pause
 *
 * @param FreeMoveKey
 * @text Free Move Key
 * @desc Toggles whether the player can still move while time is stopped.
 * @type string
 * @default F7
 *
 * @param StepKey
 * @text Step One Frame Key
 * @desc While stopped, advances the world by one frame.
 * @type string
 * @default F6
 *
 * @help
 * ============================================================
 * ABS_DebugTools
 * ============================================================
 *
 * TIME STOP  (Pause key)
 *   Frozen while stopped:
 *     - player movement and input (unless Free Move is on)
 *     - NPCs and enemies: movement, animation, AI
 *     - ABS battle state: stamina, guard, statuses, OD
 *     - projectiles (enemy and test dummy), test dummy timers
 *     - damage / alert popups
 *
 *   F7   Free move: while stopped, the player can still walk
 *        (useful for positioning before a guard test).
 *   F6   Step one frame: while stopped, advance exactly one frame.
 *
 *   NOT frozen: message windows and event waits (so dialogues
 *   still finish), tile animations, parallax scrolling.
 *
 *   Hit stop (ABS_Battle) and the time skip panel with its fade
 *   (ABS_TimeSkip) freeze the same things, with or without time stop.
 *
 * CONSOLE API
 *   ABS.TimeStop.toggle()  ABS.TimeStop.setFrozen(true|false)
 *   ABS.TimeStop.toggleFreePlayer()  ABS.TimeStop.step(n)
 *   ABS.TimeStop.isFrozen()
 * ============================================================
 */

'use strict';

if (typeof ABS === 'undefined') {
  throw new Error('ABS_DebugTools.js requires ABS_Core.js to be loaded first.');
}

ABS.registerPlugin('ABS_DebugTools', '1.0.0', ['ABS_Core']);

//=============================================================================
// ABS.TimeStop namespace
//=============================================================================
ABS.TimeStop = (() => {

  const P = PluginManager.parameters('ABS_DebugTools');
  const TOGGLE_KEY = P.ToggleKey  || 'Pause';
  const FREE_KEY   = P.FreeMoveKey || 'F7';
  const STEP_KEY   = P.StepKey    || 'F6';

  let _stopped    = false; // time stop requested
  let _freePlayer = false; // player may still move while stopped
  let _stepFrames = 0;     // frames to simulate while stopped (step)

  // Hit stop (ABS_Battle) and the time skip panel with its fade (ABS_TimeSkip)
  // freeze the world. They are folded in here so every existing gate honours
  // them with no extra code.
  function _heldByOthers() {
    return ABS.Battle?.isHitStopped?.() === true ||
           ABS.TimeSkip?.isBusy?.() === true;
  }

  // True when world logic must be paused this frame
  function isFrozen() {
    if (_heldByOthers()) return true;
    return _stopped && _stepFrames <= 0;
  }

  function isStopped()    { return _stopped; }

  // Debug time stop holds the play-time clock (ABS_Clock). Hit stop does not:
  // a stepped frame is a frame of world time, so it counts.
  function isDebugHeld()  { return _stopped && _stepFrames <= 0; }
  function isFreePlayer() { return _freePlayer; }

  // Character-level gate: may this character's logic run this frame?
  function blocksCharacter(character) {
    if (_heldByOthers()) return true;   // hit stop or time skip: everyone waits, free move included
    if (!isFrozen()) return false;
    if (_freePlayer && character === $gamePlayer) return false;
    return true;
  }

  function setFrozen(on) {
    _stopped = !!on;
    if (!_stopped) _stepFrames = 0;
    console.log(`[ABS] Time stop ${_stopped ? 'ON' : 'OFF'}`);
    return _stopped;
  }

  function toggle() {
    return setFrozen(!_stopped);
  }

  function toggleFreePlayer() {
    _freePlayer = !_freePlayer;
    console.log(`[ABS] Free move ${_freePlayer ? 'ON' : 'OFF'}`);
    return _freePlayer;
  }

  function step(frames = 1) {
    if (_stopped) _stepFrames = Math.max(_stepFrames, frames);
  }

  // Called once per frame AFTER all game logic has run
  function _tick() {
    if (_stepFrames > 0) _stepFrames--;
  }

  // Hotkeys (keyboard codes are configurable in the plugin parameters)
  document.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    if (e.code === TOGGLE_KEY)      toggle();
    else if (e.code === FREE_KEY)   toggleFreePlayer();
    else if (e.code === STEP_KEY)   step(1);
  });

  return {
    isFrozen, isStopped, isDebugHeld, isFreePlayer, blocksCharacter,
    setFrozen, toggle, toggleFreePlayer, step,
    _tick,
  };

})();

//=============================================================================
// PLAYER AND CHARACTER GATES (wrapped in an IIFE so that no names leak
// into the shared global scope)
//=============================================================================
(() => {

// Player: no input-driven movement or update while frozen (unless free-move)
const _Game_Player_update = Game_Player.prototype.update;
Game_Player.prototype.update = function (sceneActive) {
  if (ABS.TimeStop.blocksCharacter(this)) return;
  return _Game_Player_update.call(this, sceneActive);
};

// NPCs, enemies and the player's own move slide: freeze movement and animation
function _wrapCharacterUpdate(proto) {
  if (!Object.prototype.hasOwnProperty.call(proto, 'update')) return;
  const orig = proto.update;
  proto.update = function (...args) {
    if (ABS.TimeStop.blocksCharacter(this)) return;
    return orig.apply(this, args);
  };
}
_wrapCharacterUpdate(Game_CharacterBase.prototype);
_wrapCharacterUpdate(Game_Character.prototype);
_wrapCharacterUpdate(Game_Event.prototype);

// Map events (including ABS_AI, which runs inside Game_Event.update): skip all
const _Game_Map_updateEvents = Game_Map.prototype.updateEvents;
Game_Map.prototype.updateEvents = function () {
  if (ABS.TimeStop.isFrozen()) return;
  return _Game_Map_updateEvents.call(this);
};

//=============================================================================
// STATUS LABEL (top-left, Scene_Map)
//=============================================================================
function _createTimeStopLabel() {
  const sprite = new Sprite(new Bitmap(560, 28));
  sprite.x = 12;
  sprite.y = 12;
  sprite.visible = false;
  return sprite;
}

function _refreshTimeStopLabel(sprite) {
  if (!sprite) return;
  const key = ABS.TimeStop.isStopped()
    ? (ABS.TimeStop.isFreePlayer() ? 'free' : 'stop')
    : 'off';
  if (sprite._absKey === key) return;
  sprite._absKey = key;
  sprite.visible = key !== 'off';
  if (!sprite.visible) return;

  const bmp = sprite.bitmap;
  bmp.clear();
  bmp.fontSize     = 16;
  bmp.textColor    = '#ffe066';
  bmp.outlineColor = 'rgba(0,0,0,0.8)';
  bmp.outlineWidth = 3;
  const free = key === 'free' ? '   [F7] free move ON' : '';
  bmp.drawText(`TIME STOP   [Pause] resume   [F6] step 1 frame${free}`,
    0, 0, bmp.width, bmp.height, 'left');
}

const _Scene_Map_createDisplayObjects = Scene_Map.prototype.createDisplayObjects;
Scene_Map.prototype.createDisplayObjects = function () {
  _Scene_Map_createDisplayObjects.call(this);
  this._absTimeStopLabel = _createTimeStopLabel();
  this.addChild(this._absTimeStopLabel);
};

// Outermost Scene_Map wrapper: runs after all other game logic this frame,
// so a stepped frame is consumed only once everything has advanced
const _Scene_Map_update = Scene_Map.prototype.update;
Scene_Map.prototype.update = function () {
  _Scene_Map_update.call(this);
  ABS.TimeStop._tick();
  _refreshTimeStopLabel(this._absTimeStopLabel);
};

})();

//=============================================================================
// Confirm load
//=============================================================================
console.log('[ABS] DebugTools v1.0.0 loaded.');

