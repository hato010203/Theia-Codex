//=============================================================================
// ABS_Controls.js
//=============================================================================
/*:
 * @target MZ
 * @plugindesc [ABS] Controls — Input bindings, input buffer, action requests.
 * Depends on ABS_Core. Load after ABS_Core.js.
 * @author Claude (Anthropic AI)
 *
 * @help
 * ============================================================
 * ABS_Controls — Controls Layer
 * ============================================================
 *
 * This plugin owns everything related to PLAYER INPUT.
 * It transforms raw hardware input (keys, mouse buttons)
 * into structured "action requests" that other plugins
 * (ABS_Battle, ABS_AI, etc.) consume.
 *
 * It does NOT perform combat logic. It only answers:
 *   "What did the player just ask to do?"
 *
 * ============================================================
 * SYSTEMS OWNED
 * ============================================================
 *
 * 1. KEY BINDINGS
 *    Maps physical keys to logical ABS action names.
 *    All bindings are defined in one place and readable
 *    by any plugin via ABS.Controls.bindings.
 *
 *    Default bindings:
 *      W / A / S / D / Arrows  → movement (up/left/down/right)
 *      Z or Left-Click          → ATTACK
 *      X (hold)                 → DASH
 *      Space                    → JUMP
 *      Right-Click              → GUARD
 *      R                        → OVERDRIVE
 *      E                        → SKILL_1  (active skill slot 1)
 *      Q                        → SKILL_2  (active skill slot 2)
 *      F / Enter                → INTERACT (confirm/talk)
 *      ESC                      → MENU (opens and closes the menu)
 *      Shift                    → VANILLA_DASH (built-in MZ dash)
 *
 *    Click-to-move is suppressed only while ABS.active === true.
 *    Set ABS.active = false to restore default RPG Maker behaviour
 *    (e.g. in town scenes or minigames).
 *
 * 2. INPUT BUFFER
 *    A short time-window queue that holds recent action requests.
 *    Battle/skill systems poll the buffer each frame and consume
 *    entries they can act on.
 *
 *    This enables:
 *      - Combo chaining (attack pressed slightly before the
 *        previous attack animation ends still registers)
 *      - Skill cancels (a skill input during recovery frames
 *        is not lost)
 *      - Consistent timing windows regardless of framerate
 *
 *    Each action has its own buffer lifetime (frames):
 *      ATTACK=10  JUMP=10  OVERDRIVE=20  SKILL_1/2=15
 *      GUARD_START=8  GUARD_END=4  MENU=6
 *    Tune ACTION_BUFFER_WINDOWS to adjust per-action feel.
 *
 * 3. ACTION REQUESTS
 *    Structured objects representing what the player wants
 *    to do this frame or in the near future.
 *
 *    Shape: { action: string, frame: number, consumed: bool }
 *
 *    Actions:
 *      'ATTACK'    'GUARD_START' 'GUARD_END'
 *      'DASH_START' 'DASH_END'
 *      'JUMP'      'OVERDRIVE'
 *      'SKILL_1'   'SKILL_2'
 *      'INTERACT'  'MENU'
 *
 * 4. RAW STATE QUERIES
 *    For held inputs (dash, guard) that need per-frame
 *    polling rather than one-shot buffering.
 *
 *    ABS.Controls.isHeld('DASH')       → bool
 *    ABS.Controls.isHeld('GUARD')      → bool
 *    ABS.Controls.isHeld('VANILLA_DASH') → bool
 *    ABS.Controls.isTriggered('ATTACK') → bool (this frame only)
 *
 * ============================================================
 * EVENTS EMITTED (ABS.emit)
 * ============================================================
 *   'controls:action'   (actionName, frame)
 *       — fired when a new action enters the buffer
 *   'controls:guardStart'  ()
 *       — fired on the frame right-click is first pressed
 *   'controls:guardEnd'    ()
 *       — fired on the frame right-click is released
 *   'controls:dashStart'   ()
 *   'controls:dashEnd'     ()
 *   'controls:vanillaDashStart'  ()
 *   'controls:vanillaDashEnd'    ()
 * ============================================================
 */

'use strict';

if (typeof ABS === 'undefined') {
  throw new Error('ABS_Controls.js requires ABS_Core.js to be loaded first.');
}

ABS.registerPlugin('ABS_Controls', '1.0.0', ['ABS_Core']);

//=============================================================================
// ABS.Controls namespace
//=============================================================================
ABS.Controls = (() => {

  //===========================================================================
  // CONSTANTS
  //===========================================================================
  // Default buffer window used when an action has no specific override.
  const BUFFER_WINDOW_DEFAULT = 10;

  // Per-action buffer lifetimes (frames). Controls how long each buffered
  // action stays valid before being discarded. Tune these to match the
  // feel of each action's timing window:
  //   Short  (6-8f)  = tight timing, precise feel
  //   Medium (10f)   = forgiving, good for attacks
  //   Long   (15-20f) = generous, good for slow/ultimate actions
  const ACTION_BUFFER_WINDOWS = {
    [/* ACTION defined below */ 'ATTACK']:     10,
    ['GUARD_START']:                           8,
    ['GUARD_END']:                             4,
    ['DASH_START']:                            8,
    ['DASH_END']:                              4,
    ['JUMP']:                                  10,
    ['OVERDRIVE']:                             20,
    ['SKILL_1']:                               15,
    ['SKILL_2']:                               15,
    ['INTERACT']:                              10,
    ['MENU']:                                  6,
  };

  /** @returns {number} buffer lifetime in frames for the given action */
  function _bufferWindowFor(action) {
    return ACTION_BUFFER_WINDOWS[action] ?? BUFFER_WINDOW_DEFAULT;
  }

  //===========================================================================
  // ACTION NAMES
  //===========================================================================
  // Central registry of all logical action identifiers.
  // Other plugins reference these strings to consume buffered actions.
  const ACTION = Object.freeze({
    ATTACK:       'ATTACK',
    GUARD_START:  'GUARD_START',
    GUARD_END:    'GUARD_END',
    DASH_START:   'DASH_START',
    DASH_END:     'DASH_END',
    JUMP:         'JUMP',
    OVERDRIVE:    'OVERDRIVE',
    SKILL_1:      'SKILL_1',
    SKILL_2:      'SKILL_2',
    INTERACT:     'INTERACT',
    MENU:         'MENU',
  });

  //===========================================================================
  // KEY BINDINGS
  //===========================================================================
  // Maps RPG Maker virtual button names to ABS logical actions.
  // Physical key → virtual button is handled by Input.keyMapper below.
  //
  // Shape: { virtualButton: string, action: string, type: 'trigger'|'held' }
  //   'trigger' — fires once when the key goes down (buffered)
  //   'held'    — fires every frame while key is down (polled)

  const _bindings = [
    { virtual: 'absAttack',    action: ACTION.ATTACK,    type: 'trigger' },
    { virtual: 'absDash',      action: ACTION.DASH_START, type: 'held'   },
    { virtual: 'absJump',      action: ACTION.JUMP,       type: 'trigger' },
    { virtual: 'absOverDrive', action: ACTION.OVERDRIVE,  type: 'trigger' },
    { virtual: 'absSkill1',    action: ACTION.SKILL_1,    type: 'trigger' },
    { virtual: 'absSkill2',    action: ACTION.SKILL_2,    type: 'trigger' },
    { virtual: 'ok',           action: ACTION.INTERACT,   type: 'trigger' },
    { virtual: 'absMenu',      action: ACTION.MENU,       type: 'trigger' },
  ];

  // Physical key → RPG Maker virtual button
  // (keyCode : 'virtualButtonName')
  const _keyMap = {
    // Movement — WASD alongside default arrows (37-40)
    87: 'up',     // W
    65: 'left',   // A
    83: 'down',   // S
    68: 'right',  // D

    // Actions
    90: 'absAttack',    // Z   → Attack
    88: 'absDash',      // X   → Dash (hold)
    32: 'absJump',      // Space → Jump
    82: 'absOverDrive', // R   → OverDrive
    69: 'absSkill1',    // E   → Skill slot 1
    81: 'absSkill2',    // Q   → Skill slot 2
    70: 'ok',           // F   → Interact/Confirm (alongside Enter=13)
    27: 'absMenu',      // ESC → Menu/Cancel
  };

  // Keys whose DEFAULT MZ mappings we deliberately override or remove
  // so they don't conflict with our bindings.
  // 90 (Z): was 'ok', now 'absAttack'
  // 88 (X): was 'cancel', now 'absDash'
  // 32 (Space): was 'ok', now 'absJump'
  // 9  (Tab): not bound here; left to RPG Maker's default for a future feature

  //===========================================================================
  // RIGHT MOUSE BUTTON (GUARD)
  //===========================================================================
  // MZ's TouchInput only tracks the left mouse button natively.
  // Right-click is captured with raw DOM listeners and exposed
  // as a separate state rather than going through Input.keyMapper.

  let _rightMouseDown   = false;  // true while right button is held
  let _rightMouseTriggered = false;  // true for exactly one frame on press
  let _rightMouseReleased  = false;  // true for exactly one frame on release

  // Left-click state for attack triggering (separate from TouchInput
  // because we disable click-to-move and need clean single-frame detection)
  let _leftMouseTriggered = false;

  //===========================================================================
  // INPUT BUFFER
  //===========================================================================
  // A ring-like list of recent action requests.
  // Each entry: { action, frame, consumed }
  // 'frame' is the game frame the action was requested on.
  // Entries older than BUFFER_WINDOW_FRAMES are discarded each update.

  let _frameCount = 0;
  const _buffer = [];

  function _pushBuffer(action) {
    _buffer.push({
      action,
      frame:    _frameCount,
      lifetime: _bufferWindowFor(action), // per-action expiry window
      consumed: false,
    });
    ABS.emit('controls:action', action, _frameCount);
  }

  function _pruneBuffer() {
    for (let i = _buffer.length - 1; i >= 0; i--) {
      const entry = _buffer[i];
      // Entry is valid for exactly `lifetime` frames after it was pushed.
      // Pushed at frame N with lifetime L → valid at frames N through N+L-1,
      // expired (removed) at frame N+L.
      if (_frameCount - entry.frame >= entry.lifetime) {
        _buffer.splice(i, 1);
      }
    }
  }

  //===========================================================================
  // HELD STATE TRACKING
  //===========================================================================
  // Track which held inputs are currently active and for how long.

  const _heldState = {
    DASH:         { active: false, frames: 0 },
    GUARD:        { active: false, frames: 0 },
    VANILLA_DASH: { active: false, frames: 0 },
  };

  function _updateHeld(key, nowActive) {
    const state = _heldState[key];
    const wasActive = state.active;

    state.active = nowActive;
    if (nowActive) {
      state.frames++;
    } else {
      state.frames = 0;
    }

    return { wasActive, nowActive };
  }

  //===========================================================================
  // INSTALL KEY MAP
  //===========================================================================
  // Apply our physical key → virtual button overrides to RPG Maker's
  // Input.keyMapper. Called once at plugin load time.

  function _installKeyMap() {
    for (const [keyCode, virtualButton] of Object.entries(_keyMap)) {
      Input.keyMapper[Number(keyCode)] = virtualButton;
    }
  }

  //===========================================================================
  // INSTALL MOUSE LISTENERS
  //===========================================================================
  // Raw DOM listeners for right-click (Guard) and left-click (Attack).
  // context-menu is suppressed so right-click doesn't open the browser menu.

  // Fix 2: Focus-loss cleanup — if the window loses focus while a mouse
  // button is held (e.g. Alt+Tab), the mouseup event is never received.
  // Reset all mouse held states on blur so guard/dash can't get stuck.
  function _installMouseListeners() {
    document.addEventListener('mousedown', (e) => {
      if (e.button === 2) {
        if (!_rightMouseDown) _rightMouseTriggered = true;
        _rightMouseDown = true;
      }
      if (e.button === 0) {
        _leftMouseTriggered = true;
      }
    });

    document.addEventListener('mouseup', (e) => {
      if (e.button === 2) {
        _rightMouseDown     = false;
        _rightMouseReleased = true;
      }
    });

    document.addEventListener('contextmenu', (e) => {
      e.preventDefault();
    });

    window.addEventListener('blur', () => {
      // Window lost focus — clear all held mouse state to prevent
      // permanently stuck guard or dash after Alt+Tab.
      if (_rightMouseDown) {
        _rightMouseDown     = false;
        _rightMouseReleased = true; // trigger a clean GUARD_END next frame
      }
      _leftMouseTriggered = false;
    });

    // Neutralise MZ's built-in right-click-as-Cancel behaviour
    TouchInput.isCancelled = () => false;
  }

  //===========================================================================
  // DISABLE CLICK-TO-MOVE
  //===========================================================================
  // Fix 1: Conditional processMapTouch — preserve the original and only
  // skip it when ABS mode is active. This prevents conflicts with future
  // plugins that also hook into processMapTouch.
  function _disableClickToMove() {
    const _processMapTouch = Scene_Map.prototype.processMapTouch;
    Scene_Map.prototype.processMapTouch = function () {
      if (ABS.active) return;
      _processMapTouch.call(this);
    };
  }

  //===========================================================================
  // PER-FRAME UPDATE
  //===========================================================================
  // Called once per frame from the Scene_Map update hook.
  // Reads all current input states, updates the buffer and held states,
  // and emits transition events.

  function update(scene) {
    _frameCount++;
    _screenOpenLastFrame = _absScreenOpen();
    _pruneBuffer();

    // Only process gameplay input when the scene is active, ABS is active,
    // and no message/event is running.
    const blocked =
      !ABS.active              ||
      !scene?.isActive?.()     ||
      $gameMessage?.isBusy?.() ||
      $gameMap?.isEventRunning?.();

    // --- GUARD (right mouse button) ---
    {
      const { wasActive, nowActive } = _updateHeld('GUARD', _rightMouseDown && !blocked);

      if (_rightMouseTriggered && !blocked) {
        _pushBuffer(ACTION.GUARD_START);
        ABS.emit('controls:guardStart');
      }
      if (_rightMouseReleased && wasActive) {
        _pushBuffer(ACTION.GUARD_END);
        ABS.emit('controls:guardEnd');
      }
      _rightMouseTriggered = false;
      _rightMouseReleased  = false;
    }

    if (blocked) return;

    // --- VANILLA DASH (Shift) ---
    {
      const shiftNow = Input.isPressed('shift');
      const { wasActive, nowActive } = _updateHeld('VANILLA_DASH', shiftNow);
      if (!wasActive && nowActive) ABS.emit('controls:vanillaDashStart');
      if (wasActive && !nowActive) ABS.emit('controls:vanillaDashEnd');
    }

    // --- DASH (X, held) ---
    {
      const dashNow = Input.isPressed('absDash');
      const { wasActive, nowActive } = _updateHeld('DASH', dashNow);
      if (!wasActive && nowActive) {
        _pushBuffer(ACTION.DASH_START);
        ABS.emit('controls:dashStart');
      }
      if (wasActive && !nowActive) {
        _pushBuffer(ACTION.DASH_END);
        ABS.emit('controls:dashEnd');
      }
    }

    // --- TRIGGER ACTIONS (one-shot on key-down) ---
    const triggers = [
      { virtual: 'absAttack',    action: ACTION.ATTACK    },
      { virtual: 'absJump',      action: ACTION.JUMP      },
      { virtual: 'absOverDrive', action: ACTION.OVERDRIVE },
      { virtual: 'absSkill1',    action: ACTION.SKILL_1   },
      { virtual: 'absSkill2',    action: ACTION.SKILL_2   },
      { virtual: 'ok',           action: ACTION.INTERACT  },
      { virtual: 'absMenu',      action: ACTION.MENU      },
    ];

    for (const { virtual, action } of triggers) {
      if (Input.isTriggered(virtual)) {
        _pushBuffer(action);
      }
    }

    // --- LEFT CLICK → ATTACK ---
    if (_leftMouseTriggered) {
      _pushBuffer(ACTION.ATTACK);
      _leftMouseTriggered = false;
    } else {
      _leftMouseTriggered = false;
    }
  }

  //===========================================================================
  // PUBLIC QUERY API
  //===========================================================================

  /**
   * Check if a logical action is currently in the buffer (unconsumed).
   * Does NOT consume it — use consume() for that.
   * @param {string} action - ACTION constant
   * @returns {boolean}
   */
  function has(action) {
    return _buffer.some(e => e.action === action && !e.consumed);
  }

  /**
   * Consume the oldest unconsumed instance of an action from the buffer.
   * Returns true if one was found and consumed, false otherwise.
   * @param {string} action
   * @returns {boolean}
   */
  function consume(action) {
    for (const entry of _buffer) {
      if (entry.action === action && !entry.consumed) {
        entry.consumed = true;
        return true;
      }
    }
    return false;
  }

  /**
   * Check if a held input is currently active.
   * @param {'DASH'|'GUARD'|'VANILLA_DASH'} key
   * @returns {boolean}
   */
  function isHeld(key) {
    return _heldState[key]?.active ?? false;
  }

  /**
   * How many frames has a held input been continuously active?
   * @param {'DASH'|'GUARD'|'VANILLA_DASH'} key
   * @returns {number}
   */
  function heldFrames(key) {
    return _heldState[key]?.frames ?? 0;
  }

  /**
   * Check if a key is triggered THIS frame (not buffered).
   * Thin wrapper over Input.isTriggered for plugins that need
   * raw single-frame checks without the buffer.
   * @param {string} virtualButton
   * @returns {boolean}
   */
  function isTriggered(virtualButton) {
    return Input.isTriggered(virtualButton);
  }

  /**
   * Is Shift currently pressed (vanilla MZ dash)?
   * @returns {boolean}
   */
  function isShiftPressed() {
    return Input.isPressed('shift');
  }

  /**
   * Is a directional key currently pressed?
   * @returns {boolean}
   */
  function isMoving() {
    return (
      Input.isPressed('up')    ||
      Input.isPressed('down')  ||
      Input.isPressed('left')  ||
      Input.isPressed('right')
    );
  }

  /**
   * Get the current buffer snapshot (for debugging).
   * @returns {Array}
   */
  function debugBuffer() {
    return _buffer.map(e => ({ ...e }));
  }

  //===========================================================================
  // SCENE_MAP INTEGRATION
  //===========================================================================
  // Hook into Scene_Map.update so Controls.update() runs every frame.

  const _Scene_Map_update = Scene_Map.prototype.update;
  Scene_Map.prototype.update = function () {
    _Scene_Map_update.call(this);
    ABS.Controls.update(this);
  };

  //===========================================================================
  // INITIALIZATION
  //===========================================================================
  // Run at plugin-load time (before any scene is created).

  //===========================================================================
  // FIELD MENU (ESC)
  //===========================================================================
  // ESC is mapped to 'absMenu' above, which took RPG Maker's menu key away.
  // absMenu also closes the ABS screens (time skip, interaction list), so the
  // menu opens only when none of them was open at the start of this frame.
  let _screenOpenLastFrame = false;

  function _absScreenOpen() {
    if ($gameMessage && $gameMessage.isBusy()) return true;
    if (ABS.TimeSkip && ABS.TimeSkip.isOpen && ABS.TimeSkip.isOpen()) return true;
    return !!(ABS.Interact && ABS.Interact.isMenuOpen && ABS.Interact.isMenuOpen());
  }

  const _Scene_Map_isMenuCalled = Scene_Map.prototype.isMenuCalled;
  Scene_Map.prototype.isMenuCalled = function () {
    if (Input.isTriggered('absMenu') && !_screenOpenLastFrame) return true;
    return _Scene_Map_isMenuCalled.call(this);
  };

  // ESC now sends 'absMenu', not 'cancel', so the RPG Maker menu screens would
  // never see a cancel. On those screens absMenu is passed on as cancel.
  // Scene_AbsBackpack handles absMenu itself, so it is left out here.
  function _menuScreenCancel() {
    const scene = SceneManager._scene;
    return scene instanceof Scene_MenuBase &&
           scene.constructor.name !== 'Scene_AbsBackpack';
  }

  const _Input_isTriggered = Input.isTriggered;
  Input.isTriggered = function (keyName) {
    if (keyName === 'cancel' && _menuScreenCancel() &&
        _Input_isTriggered.call(this, 'absMenu')) return true;
    return _Input_isTriggered.call(this, keyName);
  };

  const _Input_isRepeated = Input.isRepeated;
  Input.isRepeated = function (keyName) {
    if (keyName === 'cancel' && _menuScreenCancel() &&
        _Input_isRepeated.call(this, 'absMenu')) return true;
    return _Input_isRepeated.call(this, keyName);
  };

  _installKeyMap();
  _installMouseListeners();
  _disableClickToMove();

  //===========================================================================
  // PUBLIC API
  //===========================================================================
  return {
    // Action name constants
    ACTION,

    // Buffer query
    has,
    consume,
    debugBuffer,

    // Held state
    isHeld,
    heldFrames,

    // Raw state
    isTriggered,
    isShiftPressed,
    isMoving,

    // Expose right-mouse state (for Guard system in ABS_Battle)
    get rightMouseDown()    { return _rightMouseDown; },
    get rightMouseTriggered() { return _rightMouseTriggered; },

    // Frame counter (useful for timestamping in other plugins)
    get frameCount() { return _frameCount; },

    // Binding definitions (readable by other plugins for display, remapping, etc.)
    get bindings() { return [..._bindings]; },

    // Per-frame update (called from Scene_Map.update hook above,
    // but exposed so tests and other scenes can call it manually)
    update,

    // Constants
    BUFFER_WINDOW_DEFAULT,
    ACTION_BUFFER_WINDOWS,
  };

})();

//=============================================================================
// Confirm load
//=============================================================================
console.log('[ABS] Controls v1.0.0 loaded.');

