//=============================================================================
// ABS_Clock.js
//=============================================================================
/*:
 * @target MZ
 * @plugindesc [ABS] Clock — in-game time of day (24-hour days) that runs on
 * play time. Corpse decay, the blood moon and food spoilage read it.
 * Depends on ABS_Core. Load before ABS_Death.
 * @author Claude (Anthropic AI)
 *
 * @param MinutesPerDay
 * @text Real Minutes per Game Day
 * @desc One 24-hour game day lasts this many real minutes of play time (48 = 1 game minute per 2 real seconds).
 * @type number
 * @decimals 2
 * @min 0.1
 * @default 48
 *
 * @help
 * ============================================================
 * ABS_Clock — play-time clock
 * ============================================================
 *
 * The clock counts frames of play (60 per real second). It stops when
 * the game is not on the map screen (menus, the backpack screen), and
 * when the debug time stop is on. Hit stop does NOT stop it.
 *
 * Other plugins read it with:
 *   ABS.Clock.ticks()        frames counted so far
 *   ABS.Clock.totalDays()    completed game days
 *   ABS.Clock.now()          { day, hour, minute, ticks }
 *   ABS.Clock.HOUR_TICKS     frames per game hour
 *   ABS.Clock.DAY_TICKS      frames per game day
 *
 * Time skips (sleeping and so on) must call ABS.Clock.advance(frames).
 *
 * EVENTS
 *   'clock:day' (day)   — a new game day has begun
 * ============================================================
 */

'use strict';

if (typeof ABS === 'undefined') {
  throw new Error('ABS_Clock.js requires ABS_Core.js to be loaded first.');
}

ABS.registerPlugin('ABS_Clock', '1.0.0', ['ABS_Core']);

ABS.Clock = (() => {

  const P = PluginManager.parameters('ABS_Clock');
  const MINUTES_PER_DAY = Math.max(0.1, Number(P.MinutesPerDay ?? 48) || 48);

  // Counted in frames. The hour length is kept an integer so the clock
  // never drifts; a day is exactly 24 hours.
  const HOUR_TICKS = Math.max(1, Math.round(MINUTES_PER_DAY * 60 * 60 / 24));
  const DAY_TICKS  = HOUR_TICKS * 24;

  const _pausers = [];
  let _lastDay = null;

  // Debug time stop holds the clock. Hit stop is deliberately not a pauser.
  _pausers.push(() => ABS.TimeStop?.isDebugHeld?.() === true);

  //===========================================================================
  // STORAGE  ($gameSystem._absClock = { ticks }, saved with the game)
  //===========================================================================
  function _state() {
    if (!$gameSystem._absClock) $gameSystem._absClock = { ticks: 0 };
    return $gameSystem._absClock;
  }

  function ticks() {
    return _state().ticks;
  }

  function totalDays() {
    return Math.floor(ticks() / DAY_TICKS);
  }

  function now() {
    const t = ticks();
    const inDay = t % DAY_TICKS;
    const hour = Math.floor(inDay / HOUR_TICKS);
    const minute = Math.floor((inDay % HOUR_TICKS) * 60 / HOUR_TICKS);
    return { day: Math.floor(t / DAY_TICKS), hour, minute, ticks: t };
  }

  function isPaused() {
    return _pausers.some(fn => fn());
  }

  function addPauser(fn) {
    _pausers.push(fn);
  }

  function _checkDay() {
    const d = totalDays();
    if (d !== _lastDay) {
      _lastDay = d;
      ABS.emit('clock:day', d);
    }
  }

  // Time skip (sleep and similar). Ignores pausing: the caller decides.
  function advance(frames) {
    const n = Math.floor(Number(frames) || 0);
    if (n <= 0) return;
    _state().ticks += n;
    _checkDay();
  }

  //===========================================================================
  // PER-FRAME: counts only while the map screen is the active scene
  //===========================================================================
  const _Scene_Map_update = Scene_Map.prototype.update;
  Scene_Map.prototype.update = function () {
    if ($gameSystem && !isPaused()) {
      _state().ticks++;
      _checkDay();
    }
    _Scene_Map_update.call(this);
  };

  //===========================================================================
  // PUBLIC API
  //===========================================================================
  return {
    DAY_TICKS,
    HOUR_TICKS,
    ticks,
    totalDays,
    now,
    advance,
    isPaused,
    addPauser,
  };

})();

//=============================================================================
// Confirm load
//=============================================================================
console.log('[ABS] Clock v1.0.0 loaded.');

