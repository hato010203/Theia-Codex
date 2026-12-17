//=============================================================================
// ABS_Death.js
//=============================================================================
/*:
 * @target MZ
 * @plugindesc [ABS] Death — a defeated enemy stays on the map as its own
 * event (corpse, rotten, vanished pages). A blood moon brings every enemy back.
 * Depends on ABS_Core, ABS_Clock, ABS_AI, ABS_Battle, ABS_Corpse.
 * Load after all five.
 * @author Claude (Anthropic AI)
 *
 * @param MoonEveryDays
 * @text Blood Moon Every (days)
 * @desc Every this many game days all enemies respawn, at midnight.
 * @type number
 * @min 1
 * @default 3
 *
 * @param RotHours
 * @text Rotten After (hours)
 * @desc In-game hours after death until the corpse rots (self switch C).
 * @type number
 * @decimals 1
 * @min 0
 * @default 12
 *
 * @param VanishHours
 * @text Vanished After (hours)
 * @desc In-game hours after death until the body is gone (self switch D).
 * @type number
 * @decimals 1
 * @min 0
 * @default 24
 *
 * @help
 * ============================================================
 * ABS_Death — bodies and the blood moon
 * ============================================================
 *
 * Each enemy event has four pages (set up in the event editor):
 *   Page 1   living enemy (keep the <enemy: ...> comments here)
 *   Page 2   Self Switch B ON  — corpse
 *   Page 3   Self Switch C ON  — rotten corpse
 *   Page 4   Self Switch D ON  — vanished (graphic: none, Through ON)
 * Body pages: Trigger None, so the OK button never runs them.
 * Self Switch A is the combat look and is left alone while the enemy
 * lives; it is cleared when the enemy dies.
 *
 * A body rots and then vanishes by in-game time since death. It also
 * vanishes when the player harvests its last loot.
 * Enemy comment tags are read from page 1 only, so body pages need no tags.
 *
 * BLOOD MOON
 *   Every MoonEveryDays game days, at midnight, every enemy respawns at
 *   its original position with full HP. Bodies and their loot go with it.
 *   A moon that rises while the player stands on the spawn tile, or while
 *   an enemy is in combat, waits until that is no longer true; the body
 *   stays until then.
 *
 * SAVES
 *   Death records are kept in $gameSystem, so they survive map changes
 *   and saves. An enemy that died stays dead until the next moon.
 *
 * EVENTS
 *   'death:moon' (epoch)     — the blood moon has risen
 *   'death:revived' (eventId, gameEvent) — an enemy respawned
 * ============================================================
 */

'use strict';

if (typeof ABS === 'undefined') {
  throw new Error('ABS_Death.js requires ABS_Core.js to be loaded first.');
}
if (!ABS.Clock) {
  throw new Error('ABS_Death.js requires ABS_Clock.js to be loaded first.');
}
if (!ABS.AI) {
  throw new Error('ABS_Death.js requires ABS_AI.js to be loaded first.');
}
if (!ABS.Battle) {
  throw new Error('ABS_Death.js requires ABS_Battle.js to be loaded first.');
}
if (!ABS.Corpse) {
  throw new Error('ABS_Death.js requires ABS_Corpse.js to be loaded first.');
}

ABS.registerPlugin('ABS_Death', '1.0.0',
  ['ABS_Core', 'ABS_Clock', 'ABS_AI', 'ABS_Battle', 'ABS_Corpse']);

ABS.Death = (() => {

  //===========================================================================
  // PARAMETERS AND CONSTANTS
  //===========================================================================
  const P = PluginManager.parameters('ABS_Death');
  const MOON_DAYS    = Math.max(1, Math.round(Number(P.MoonEveryDays ?? 3) || 3));
  const ROT_HOURS    = Math.max(0, Number(P.RotHours ?? 12) || 0);
  const VANISH_HOURS = Math.max(ROT_HOURS, Number(P.VanishHours ?? 24) || 0);

  const BODY_PAGE = { corpse: 'B', rotten: 'C', vanished: 'D' };

  let _lastEpoch     = null;      // blood-moon epoch seen on the last frame
  let _nextDue       = Infinity;  // frame count of the next rot/vanish change here
  let _pendingRevive = false;     // a risen moon waits for the spawn tile or combat

  //===========================================================================
  // STORAGE
  // $gameSystem._absDeaths = { [mapId]: { [eventId]: record } }
  // record = { tick, epoch, x, y, ghost, harvested }
  //===========================================================================
  function _store() {
    if (!$gameSystem._absDeaths) $gameSystem._absDeaths = {};
    return $gameSystem._absDeaths;
  }

  function _mapRecs(mapId) {
    const all = _store();
    if (!all[mapId]) all[mapId] = {};
    return all[mapId];
  }

  function recordOf(mapId, eventId) {
    const m = _store()[mapId];
    return (m && m[eventId]) || null;
  }

  //===========================================================================
  // TIME
  //===========================================================================
  // The blood-moon epoch. It changes at midnight every MOON_DAYS days. It is a
  // pure function of the clock, so skipped time needs no catch-up.
  function epoch() {
    return Math.floor(ABS.Clock.totalDays() / MOON_DAYS);
  }

  function _ticksAfter(hours) {
    return Math.ceil(hours * ABS.Clock.HOUR_TICKS);
  }

  // The body's page from time alone (the moon is not considered here)
  function _timeStage(rec) {
    if (rec.ghost || rec.harvested) return 'vanished';
    const elapsed = ABS.Clock.ticks() - rec.tick;
    if (elapsed >= _ticksAfter(VANISH_HOURS)) return 'vanished';
    if (elapsed >= _ticksAfter(ROT_HOURS))    return 'rotten';
    return 'corpse';
  }

  // The moon has risen since this enemy died
  function _risen(rec) {
    return rec.epoch < epoch();
  }

  // Logical state. A risen record counts as alive: it respawns on its map
  // as soon as the tile and the fight allow (see _reconcileMap).
  function stageOf(mapId, eventId) {
    const rec = recordOf(mapId, eventId);
    if (!rec || _risen(rec)) return 'alive';
    return _timeStage(rec);
  }

  function isAlive(mapId, eventId) {
    return stageOf(mapId, eventId) === 'alive';
  }

  //===========================================================================
  // EVENT PAGES (self switches are presentation; the records are the truth)
  //===========================================================================
  function _applyStage(mapId, eventId, stage) {
    $gameSelfSwitches.setValue([mapId, eventId, 'A'], false);
    for (const page of ['B', 'C', 'D']) {
      $gameSelfSwitches.setValue([mapId, eventId, page], BODY_PAGE[stage] === page);
    }
    if ($gameMap && $gameMap.mapId() === mapId) {
      const ev = $gameMap.event(eventId);
      if (ev) ev.refresh();
    }
  }

  //===========================================================================
  // ENEMY TAGS (page 1 of the database event, never the current page)
  //===========================================================================
  function _baseText(eventId) {
    const dbEvent = $dataMap && $dataMap.events ? $dataMap.events[eventId] : null;
    const page = dbEvent && dbEvent.pages ? dbEvent.pages[0] : null;
    if (!page || !page.list) return '';
    return page.list
      .filter(cmd => cmd.code === 108 || cmd.code === 408)
      .map(cmd => cmd.parameters[0])
      .join('\n');
  }

  //===========================================================================
  // DEATH
  //===========================================================================
  ABS.on('battle:defeat', (event) => {
    if (!$gameMap || !$gamePlayer || !event) return;
    const mapId = $gameMap.mapId();
    const eventId = event.eventId();
    const ghost = /<NoCorpse>/i.test(_baseText(eventId));
    _mapRecs(mapId)[eventId] = {
      tick: ABS.Clock.ticks(),
      epoch: epoch(),
      x: event.x,
      y: event.y,
      ghost,
      harvested: false,
    };
    _applyStage(mapId, eventId, ghost ? 'vanished' : 'corpse');
    _recomputeNext();
  });

  // The last loot was taken from a body: it vanishes now. Its enemy stays
  // dead until the next moon.
  ABS.on('corpse:emptied', (mapId, x, y) => {
    const recs = _mapRecs(mapId);
    for (const eventId in recs) {
      const rec = recs[eventId];
      if (rec.x !== x || rec.y !== y || rec.ghost || rec.harvested) continue;
      if (_risen(rec)) continue;
      rec.harvested = true;
      _applyStage(mapId, Number(eventId), 'vanished');
    }
    _recomputeNext();
  });

  //===========================================================================
  // RESPAWN
  //===========================================================================
  // A harvest ended: the body takes the look its stage now calls for
  ABS.on('corpse:harvestEnd', () => { _reconcileMap(); });

  // Combat state is defined once, in ABS_AI
  function _inCombat() {
    return ABS.AI.isInCombat();
  }

  function _canRevive(ev) {
    const home = $dataMap.events[ev.eventId()];
    if (!home) return true;
    if ($gamePlayer.x === home.x && $gamePlayer.y === home.y) return false;
    if ($gameMap.eventsXy(home.x, home.y).some(e => e !== ev && !e._erased)) return false;
    return !_inCombat();
  }

  function _revive(mapId, eventId, rec) {
    delete _mapRecs(mapId)[eventId];
    ABS.Corpse.removeAt(mapId, rec.x, rec.y);
    const home = $dataMap.events[eventId];
    const ev = $gameMap.event(eventId);
    if (ev && home) ev.locate(home.x, home.y);
    // Forget the dead state so the enemy is parsed afresh (full HP)
    if ($gameMap._absEnemyData) delete $gameMap._absEnemyData[eventId];
    if ($gameMap._absBattleData && $gameMap._absBattleData.enemyData) {
      delete $gameMap._absBattleData.enemyData[eventId];
    }
    _applyStage(mapId, eventId, 'alive');
    ABS.emit('death:revived', eventId, ev);
  }

  // Bring this map's events in line with the records. Runs on map entry,
  // when a body changes stage, and when the moon rises.
  function _reconcileMap() {
    if (!$gameMap || !$gamePlayer || !$dataMap || !$dataMap.events) return;
    const mapId = $gameMap.mapId();
    const recs = _mapRecs(mapId);
    _pendingRevive = false;

    for (const ev of $gameMap.events()) {
      const eventId = ev.eventId();
      const rec = recs[eventId];
      if (!rec) continue;
      // A body being harvested keeps its look until the harvest ends (corpse:harvestEnd)
      if (ABS.Corpse && ABS.Corpse.isHarvestingAt && ABS.Corpse.isHarvestingAt(rec.x, rec.y)) continue;

      if (_risen(rec)) {
        if (_canRevive(ev)) {
          _revive(mapId, eventId, rec);
          continue;
        }
        _pendingRevive = true;   // the body stays until the tile and the fight clear
      }

      // The body lies where the enemy fell (the game rebuilds events at their
      // home tile on map entry). AI and hit tests skip it.
      const stage = _timeStage(rec);
      if (ev.x !== rec.x || ev.y !== rec.y) ev.locate(rec.x, rec.y);
      if (!$gameMap._absEnemyData) $gameMap._absEnemyData = {};
      $gameMap._absEnemyData[eventId] = null;
      if (stage === 'vanished') ABS.Corpse.removeAt(mapId, rec.x, rec.y);
      _applyStage(mapId, eventId, stage);
    }
    _recomputeNext();
  }

  // Next frame count at which a body on this map changes stage
  function _recomputeNext() {
    _nextDue = Infinity;
    if (!$gameMap) return;
    const recs = _store()[$gameMap.mapId()] || {};
    const now = ABS.Clock.ticks();
    for (const eventId in recs) {
      const rec = recs[eventId];
      if (_risen(rec) || rec.ghost || rec.harvested) continue;
      for (const hours of [ROT_HOURS, VANISH_HOURS]) {
        const due = rec.tick + _ticksAfter(hours);
        if (due > now && due < _nextDue) _nextDue = due;
      }
    }
  }

  //===========================================================================
  // MAP LIFECYCLE
  // map:transfer fires after ABS_AI has cleared its per-map enemy data, so
  // the dead are marked here, after that wipe.
  //===========================================================================
  ABS.on('map:transfer', () => { _reconcileMap(); });

  ABS.on('map:created', () => {
    _lastEpoch = epoch();
    _reconcileMap();
  });

  //===========================================================================
  // PER-FRAME
  //===========================================================================
  function _update() {
    if (!$gameMap || !$gamePlayer) return;

    const ep = epoch();
    if (ep !== _lastEpoch) {
      if (_lastEpoch !== null) ABS.emit('death:moon', ep);
      _lastEpoch = ep;
      _reconcileMap();
      return;
    }
    if (_pendingRevive || ABS.Clock.ticks() >= _nextDue) _reconcileMap();
  }

  const _Scene_Map_update = Scene_Map.prototype.update;
  Scene_Map.prototype.update = function () {
    _update();
    _Scene_Map_update.call(this);
  };

  //===========================================================================
  // PUBLIC API
  //===========================================================================
  return {
    MOON_DAYS,
    ROT_HOURS,
    VANISH_HOURS,
    epoch,
    stageOf,
    isAlive,
    recordOf,
    reconcile: _reconcileMap,
  };

})();

//=============================================================================
// Confirm load
//=============================================================================
console.log('[ABS] Death v1.0.0 loaded.');

