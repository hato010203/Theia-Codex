//=============================================================================
// ABS_Chemistry.js
//=============================================================================
/*:
 * @target MZ
 * @plugindesc [ABS] Chemistry — water and fire at three strengths on map objects
 * and creatures; evaporation into steam; fire spread between objects.
 * Depends on ABS_Core and ABS_Clock. Load after both. Creatures are read
 * through ABS.Battle when it is loaded.
 * @author Claude (Anthropic AI)
 *
 * @param SteamSeconds
 * @text Steam Lifetime (real seconds)
 * @desc How long steam hangs over an object after evaporation.
 * @type number
 * @decimals 1
 * @min 0.1
 * @default 10
 *
 * @param SpreadSeconds
 * @text Fire Spread Interval (real seconds)
 * @desc A burning object gives fire 1 to its four neighbours this often.
 * @type number
 * @decimals 1
 * @min 0.1
 * @default 1
 *
 * @param CooldownSeconds
 * @text Reaction Cooldown (real seconds)
 * @desc After a reaction, fire touches on the same object do nothing for this long.
 * @type number
 * @decimals 1
 * @min 0
 * @default 2
 *
 * @help
 * ============================================================
 * ABS_Chemistry — water and fire on map objects and creatures
 * ============================================================
 *
 * STRENGTHS (1, 2, 3). Elements have strength only, no amount.
 *   water  1 slightly wet   2 wet            3 very wet
 *   fire   1 scorch         2 burning        3 blue flame
 * Water uses RM state 12 / 13 / 14; fire uses RM state 15 / 16 / 17.
 * Each strength lasts its RM state's min..max (real seconds, random).
 *
 * COMMENT TAGS (first page of the object's event, one per line)
 *   <Weight: N>     weight in grid units, default 1.
 *   <Burn: N>       burn time per unit of weight, in game minutes.
 *                   No tag = the object cannot burn (fire does nothing to it).
 *   <FireImmune>    fire has no effect on it at all.
 *   <MapReset>      the object returns to its original state when the map
 *                   changes, burnt included. Without it, a burnt object stays burnt.
 *
 * FIRE ON AN OBJECT
 *   scorch (1)   the first touch. Lasts its RM 15 duration, then goes out.
 *                A fire touch after the cooldown ends, while scorched, lights it.
 *   burning (2)  lasts weight x Burn game minutes from the moment it starts,
 *                then the object is burnt.
 *   blue flame (3) from a strong fire. Steps down to burning (2) after its
 *                RM 17 duration; the burn length does not change.
 *   burnt        final. Fire does nothing to it. Water still works on it.
 *   Burning objects give fire 1 to their four neighbours every SpreadSeconds.
 *
 * WATER ON AN OBJECT
 *   Stacks to the higher strength and restarts its timer.
 *   Water meeting fire: evaporation (below).
 *
 * EVAPORATION (water W meets fire F)
 *   result     E = min(F, floor((W + F) / 2))
 *   water used = min(W, E); fire used = E
 *   what is left over stays (leftover fire starts as scorch)
 *   steam is raised; the object enters the cooldown.
 *
 * REACTIONS (fire touching an object or creature)
 *   burnt                       nothing (BURNT)
 *   immune                      nothing (IMMUNE)
 *   cooling down                nothing (COOLING)
 *   wet                         evaporation
 *   not flammable (no Burn tag) nothing (NOT_FLAMMABLE)
 *   already at this strength    nothing (ALREADY)
 *   otherwise                   the fire starts; a scorch past its cooldown is lit;
 *                               the cooldown starts
 *
 * CREATURES (enemy events that are alive, read through ABS.Battle)
 *   The same reactions, with these differences:
 *   - Always flammable: no Burn tag needed. <FireImmune> still applies.
 *   - Their states are the RM states themselves, one stage after another:
 *       fire   17 -> 16 -> 15 -> out      water 14 -> 13 -> 12 -> out
 *     Each stage lasts its RM state's min..max. The chain is read from the
 *     state's note: <Next: n>. No <Next:> means the stage ends the reaction.
 *     Burning creatures end as scorch, not as burnt.
 *   - Fire sustains damage: the state's <Dot: formula> hurts the creature once
 *     per real second while that stage lasts. The formula variable a is the
 *     creature's enemy data (hp, atk, def). A time skip counts every second
 *     it passed, in order.
 *   - A creature that reaches 0 HP dies through ABS_Battle (battle:defeat).
 *     Its fire and water end. How a corpse burns is not designed yet.
 *   - Burning creatures do not spread fire.
 *
 * THE PLAYER is a creature too: ABS.Chemistry.PLAYER ('player') stands in for
 *   an event id. It is alive while the leader has HP. Its Dot formula variable a
 *   is { hp, mhp, atk, def } of the leader; its sustained damage goes through
 *   ABS.Battle.takeSustainedDamage (no guard, no i-frames). Its state is kept per
 *   map and cleared on a map change, like a creature's.
 *
 * TIMES
 *   Durations run on the game clock (ABS.Clock): 60 frames per real second,
 *   1 game minute = 2 real seconds. A time skip settles every state whose time
 *   has passed, in order (chains included). Fire does not spread across a jump.
 *
 * MAP CHANGE
 *   Water, fire, steam and cooldown are cleared. A burnt object stays burnt,
 *   unless its event has <MapReset>: then everything is cleared.
 *
 * EVENTS
 *   'chem:burnedDown'  (mapId, eventId)          an object has burnt out
 *   'chem:steamRaised' (mapId, eventId)          evaporation raised steam
 *   'chem:steamGone'   (mapId, eventId)          steam has cleared
 *   'chem:dot'         (mapId, eventId, damage)  a creature took sustained damage
 *
 * PUBLIC API
 *   ABS.Chemistry.ignite(eventId, level)         fire touches an object or creature
 *   ABS.Chemistry.soak(mapId, eventId, level)    water touches an object or creature
 *   ABS.Chemistry.stateOf(mapId, eventId)
 *       { fire, water, burning, burnt, wet, steam, stateId }
 *       fire/water are 0..3; stateId is the RM state standing for the current
 *       strength (12-17), or 0
 *   ABS.Chemistry.listOn(mapId)                  [{ eventId, burning, fire, steam }]
 *   ABS.Chemistry.tagsOf(eventId)                { weight, burn, fireImmune, mapReset }
 * ============================================================
 */

'use strict';

if (typeof ABS === 'undefined') {
  throw new Error('ABS_Chemistry.js requires ABS_Core.js to be loaded first.');
}
if (!ABS.Clock) {
  throw new Error('ABS_Chemistry.js requires ABS_Clock.js to be loaded first.');
}

ABS.registerPlugin('ABS_Chemistry', '2.1.0', ['ABS_Core', 'ABS_Clock']);

ABS.Chemistry = (() => {

  const C = ABS.Clock;
  const P = PluginManager.parameters('ABS_Chemistry');
  const _num = (v, def) => (v === undefined || v === '' || isNaN(Number(v))) ? def : Number(v);
  const STEAM_TICKS    = Math.max(1, Math.round(_num(P.SteamSeconds, 10) * 60));
  const SPREAD_TICKS   = Math.max(1, Math.round(_num(P.SpreadSeconds, 1) * 60));
  const COOLDOWN_TICKS = Math.max(0, Math.round(_num(P.CooldownSeconds, 2) * 60));
  const DOT_TICKS      = 60;                 // a creature's sustained damage: once per real second
  const DIRS4 = [[0, -1], [0, 1], [-1, 0], [1, 0]];
  const PLAYER = 'player';   // the creature id of the player (not an event)

  // RM state ids by strength (index = strength), and the inverse for chains
  const WATER_STATE    = [0, 12, 13, 14];
  const FIRE_STATE     = [0, 15, 16, 17];
  const WATER_LEVEL_OF = { 12: 1, 13: 2, 14: 3 };
  const FIRE_LEVEL_OF  = { 15: 1, 16: 2, 17: 3 };

  const OK = 1, EVAPORATED = 2;
  const NO_TARGET = -1, NOT_FLAMMABLE = -2, IMMUNE = -3, BURNT = -4, ALREADY = -5, COOLING = -6;

  let _nextDue  = Infinity;  // frame count of the next timer that ends (or next damage tick)
  let _spreadAt = null;      // frame count of the next spread step (null = no object burning)
  let _dueOf    = null;      // the store the caches were computed from (a load replaces it)

  //===========================================================================
  // TAGS (first page comments of the event)
  //===========================================================================
  function _tagsOf(eventId) {
    const dbEvent = $dataMap && $dataMap.events ? $dataMap.events[eventId] : null;
    const page = dbEvent && dbEvent.pages ? dbEvent.pages[0] : null;
    const text = page && page.list
      ? page.list.filter(cmd => cmd.code === 108 || cmd.code === 408)
          .map(cmd => cmd.parameters[0]).join('\n')
      : '';
    const num = (tag, def) => {
      const m = text.match(new RegExp('<' + tag + ':\\s*(\\d+(?:\\.\\d+)?)\\s*>', 'i'));
      return m ? Number(m[1]) : def;
    };
    return {
      weight:     num('Weight', 1),
      burn:       num('Burn', 0),
      fireImmune: /<FireImmune\s*>/i.test(text),
      mapReset:   /<MapReset\s*>/i.test(text),
    };
  }

  function _exists(eventId) {
    if (eventId === PLAYER) return true;
    return !!($dataMap && $dataMap.events && $dataMap.events[eventId]);
  }

  function _clampLevel(v) {
    const n = Math.floor(Number(v));
    return n < 1 ? 1 : (n > 3 ? 3 : n);
  }

  function _minutesToTicks(min) {
    return Math.max(1, Math.round(min * C.HOUR_TICKS / 60));
  }

  function _burnTicks(eventId) {
    const t = _tagsOf(eventId);
    return _minutesToTicks(t.weight * t.burn);
  }

  // A state's duration: RM min..max, read as real seconds, picked at random
  function _durTicks(stateId) {
    const st = (typeof $dataStates !== 'undefined' && $dataStates) ? $dataStates[stateId] : null;
    const lo = st ? (Number(st.minTurns) || 0) : 10;
    const hi = st ? Math.max(lo, Number(st.maxTurns) || lo) : lo;
    const sec = lo + Math.random() * (hi - lo);
    return Math.max(1, Math.round(sec * 60));
  }

  //===========================================================================
  // CREATURES — alive enemy events, read through ABS.Battle
  //===========================================================================
  // The player's view for the Dot formula: the leader actor, or null when down
  function _playerView() {
    const a = (typeof ABS !== 'undefined' && typeof ABS.getLeader === 'function') ? ABS.getLeader() : null;
    if (!a || !(a.hp > 0)) return null;
    return { hp: a.hp, mhp: a.mhp, atk: a.atk, def: a.def };
  }

  // The creature data of a living creature (an enemy, or the player), or null
  function _creatureOf(eventId) {
    if (eventId === PLAYER) return _playerView();
    const B = (typeof ABS !== 'undefined') ? ABS.Battle : null;
    if (!B || typeof B.getEnemyData !== 'function') return null;
    const d = B.getEnemyData(eventId);
    return d && d.hp > 0 ? d : null;
  }

  // True when this creature (enemy or player) is alive on this map right now
  function _livingHere(mapId, eventId) {
    return !!$gameMap && $gameMap.mapId() === mapId && !!_creatureOf(eventId);
  }

  // A state's note (RM database), or ''
  function _noteOf(stateId) {
    const st = (typeof $dataStates !== 'undefined' && $dataStates) ? $dataStates[stateId] : null;
    return st && st.note ? String(st.note) : '';
  }

  // The state a stage chains down to (<Next: n>), or 0 when the stage ends
  function _nextStateOf(stateId) {
    const m = _noteOf(stateId).match(/<Next:\s*(\d+)\s*>/i);
    return m ? Number(m[1]) : 0;
  }

  const _dotFns = {};   // <Dot> formula source -> compiled function

  // Sustained damage of a fire stage on a creature, from its <Dot: formula>.
  // The formula variable a is the creature's enemy data. Bad formulas do 0.
  function _dotDamage(stateId, a) {
    const m = _noteOf(stateId).match(/<Dot:\s*([^>]+?)\s*>/i);
    if (!m) return 0;
    const src = m[1];
    if (!_dotFns[src]) {
      try {
        _dotFns[src] = new Function('a', 'return (' + src + ');');
      } catch (e) {
        console.warn('[ABS] Chemistry: bad <Dot> formula on state ' + stateId + ': ' + src);
        _dotFns[src] = () => 0;
      }
    }
    let v = 0;
    try { v = Number(_dotFns[src](a)); } catch (e) { v = 0; }
    return isFinite(v) && v > 0 ? Math.round(v) : 0;
  }

  // Next water strength down for a record (objects: one step; creatures: <Next:>)
  function _waterNext(r, l) {
    if (!r.k) return l - 1;
    return WATER_LEVEL_OF[_nextStateOf(WATER_STATE[l])] || 0;
  }

  //===========================================================================
  // STORAGE ($gameSystem._absChem, saved with the game)
  //   key 'mapId:eventId' -> { m, e, rs?, k?, w?, f?, b?, d?, s?, c?, burnt? }
  //     k  1 = a creature (its stages chain by notes; it takes sustained damage)
  //     w  { l, t }  water strength and the frame it steps down at
  //     f  { l, t }  fire strength and the frame it steps down or ends at
  //     b  frame the burn ends (objects: set while fire is 2 or 3)
  //     d  frame of the next sustained damage tick (creatures, while on fire)
  //     s  frame the steam clears;  c  frame the cooldown ends
  //     burnt  final;  rs  the object resets when the map changes
  //   An entry with no timers and not burnt is removed.
  //===========================================================================
  function _store() {
    if (!$gameSystem._absChem) $gameSystem._absChem = {};
    return $gameSystem._absChem;
  }

  function _key(mapId, eventId) {
    return mapId + ':' + eventId;
  }

  function _record(mapId, eventId, create) {
    const s = _store();
    const k = _key(mapId, eventId);
    if (!s[k] && create) {
      s[k] = { m: mapId, e: eventId };
      if (_tagsOf(eventId).mapReset) s[k].rs = true;
    }
    return s[k] || null;
  }

  // Ends every reaction on a record (a creature died, or the map changed).
  // Returns true when steam was up.
  function _clearReactions(r) {
    const hadSteam = r.s !== undefined;
    delete r.w;
    delete r.f;
    delete r.b;
    delete r.d;
    delete r.c;
    delete r.s;
    delete r.k;
    return hadSteam;
  }

  function _refreshDue() {
    _dueOf = _store();
    let due = Infinity;
    let burning = false;
    for (const r of Object.values(_store())) {
      if (r.w) due = Math.min(due, r.w.t);
      if (r.f) {
        due = Math.min(due, r.f.t);
        if (r.f.l >= 2 && !r.k) burning = true;    // only objects spread fire
      }
      if (r.d !== undefined) due = Math.min(due, r.d);
      if (r.s !== undefined) due = Math.min(due, r.s);
      if (r.c !== undefined) due = Math.min(due, r.c);
    }
    _nextDue = due;
    if (!burning) _spreadAt = null;
    else if (_spreadAt === null) _spreadAt = C.ticks() + SPREAD_TICKS;
  }

  //===========================================================================
  // CREATURE FIRE — stages chain by <Next:>; <Dot> ticks once per second
  //===========================================================================
  // The player's sustained damage tick: the same fire rule as a creature's.
  // The damage goes through ABS_Battle, which handles the player's death.
  function _playerDotTick(r) {
    const v = _playerView();
    if (!v) { _clearReactions(r); return false; }
    const dmg = _dotDamage(FIRE_STATE[r.f.l], v);
    if (dmg > 0) {
      ABS.emit('chem:dot', r.m, r.e, dmg);
      if (ABS.Battle && ABS.Battle.takeSustainedDamage) ABS.Battle.takeSustainedDamage(dmg);
    }
    if (!_playerView()) { _clearReactions(r); return false; }
    return true;
  }

  // One sustained damage tick. False when the creature is no longer alive
  // (its reactions are ended here, or by battle:defeat).
  function _dotTick(r) {
    if (r.e === PLAYER) return _playerDotTick(r);
    const a = _creatureOf(r.e);
    if (!a) {
      _clearReactions(r);
      return false;
    }
    const dmg = _dotDamage(FIRE_STATE[r.f.l], a);
    if (dmg > 0) {
      a.hp -= dmg;
      ABS.emit('chem:dot', r.m, r.e, dmg);
      ABS.emit('battle:damageNumber', $gameMap.event(r.e), dmg);
      if (a.hp <= 0) {
        // ABS_Battle clears the enemy data and emits battle:defeat (see _onDefeated)
        ABS.Battle.defeatEnemy($gameMap.event(r.e), a);
        return false;
      }
    }
    return true;
  }

  // Walks a creature's fire in time order up to `now`. A tick at the same frame
  // as a stage's end belongs to the stage that is over, so it does not count.
  function _settleCreatureFire(r, now) {
    for (;;) {
      if (!r.f) {
        delete r.d;
        return;
      }
      const endT = r.f.t;
      const dotT = r.d !== undefined ? r.d : Infinity;
      if (Math.min(endT, dotT) > now) return;
      if (dotT < endT) {
        if (!_dotTick(r)) return;
        r.d = dotT + DOT_TICKS;
        continue;
      }
      const nl = FIRE_LEVEL_OF[_nextStateOf(FIRE_STATE[r.f.l])] || 0;
      if (nl > 0) {
        r.f = { l: nl, t: endT + _durTicks(FIRE_STATE[nl]) };
      } else {
        delete r.f;
        delete r.d;
      }
    }
  }

  // A creature died (any cause): its fire and water end here.
  // How a corpse burns is not designed yet.
  function _onDefeated(event) {
    if (!$gameMap || !event) return;
    const r = _record($gameMap.mapId(), event.eventId(), false);
    if (!r || !r.k) return;
    const hadSteam = _clearReactions(r);
    if (hadSteam) ABS.emit('chem:steamGone', r.m, r.e);
    _refreshDue();
  }

  //===========================================================================
  // SETTLE: end or step down every state whose time has come, in order
  //===========================================================================
  function _settle() {
    // A save load replaces the store object: recompute the caches then
    const s = _store();
    if (s !== _dueOf) {
      _dueOf = s;
      _spreadAt = null;
      _refreshDue();
    }
    if (_nextDue === Infinity || C.ticks() < _nextDue) return;

    const now = C.ticks();
    const burnedDown = [];
    const steamGone = [];
    for (const k of Object.keys(s)) {
      const r = s[k];
      // water: each strength ends in turn, the next one starts when it ends
      while (r.w && r.w.t <= now) {
        const nl = _waterNext(r, r.w.l);
        if (nl <= 0) delete r.w;
        else r.w = { l: nl, t: r.w.t + _durTicks(WATER_STATE[nl]) };
      }
      if (r.k) {
        _settleCreatureFire(r, now);
      } else {
        // fire: scorch goes out; blue flame steps down; burning ends in burnt
        while (r.f && r.f.t <= now) {
          if (r.f.l === 1) {
            delete r.f;
          } else if (r.f.l === 3) {
            r.f = { l: 2, t: r.b };
          } else {
            delete r.f;
            delete r.b;
            r.burnt = true;
            burnedDown.push(r);
          }
        }
      }
      if (r.s !== undefined && r.s <= now) {
        delete r.s;
        steamGone.push(r);
      }
      if (r.c !== undefined && r.c <= now) delete r.c;
      if (!r.burnt && !r.w && !r.f && r.s === undefined && r.c === undefined) {
        delete s[k];
      }
    }
    _refreshDue();
    for (const r of burnedDown) ABS.emit('chem:burnedDown', r.m, r.e);
    for (const r of steamGone)  ABS.emit('chem:steamGone', r.m, r.e);
  }

  //===========================================================================
  // SPREAD: burning objects on the current map touch their four neighbours
  //===========================================================================
  function _spreadTick() {
    if (_spreadAt === null || C.ticks() < _spreadAt) return;
    if (!$gameMap || !$gameMap.eventsXy || !$dataMap) return;

    const mapId = $gameMap.mapId();
    const sources = [];
    for (const r of Object.values(_store())) {
      if (r.m === mapId && r.f && r.f.l >= 2 && !r.k) sources.push(r.e);
    }
    if (sources.length === 0) {
      _spreadAt = null;
      return;
    }
    _spreadAt = C.ticks() + SPREAD_TICKS;

    // Sources are fixed before the step: a neighbour lit now spreads next step
    for (const id of sources) {
      const ev = $gameMap.event(id);
      if (!ev) continue;
      for (const [dx, dy] of DIRS4) {
        for (const n of $gameMap.eventsXy(ev.x + dx, ev.y + dy)) {
          _fire(mapId, n.eventId(), 1);
        }
      }
    }
  }

  //===========================================================================
  // REACTIONS
  //===========================================================================
  // Fire strength `level` on a record: it starts or rises, and the cooldown starts.
  // Objects: scorch lasts its RM 15 duration; burning lasts the burn length;
  // blue flame steps down to burning. Creatures: each stage lasts its RM duration
  // and the chain follows <Next:> (see _settleCreatureFire).
  function _setFire(r, level, eventId, now) {
    if (r.k) {
      r.f = { l: level, t: now + _durTicks(FIRE_STATE[level]) };
      if (r.d === undefined) r.d = now + DOT_TICKS;   // the once-a-second ticks start with the fire
      return;
    }
    if (level <= 1) {                              // scorch: lasts its RM 15 duration
      delete r.b;
      r.f = { l: 1, t: now + _durTicks(FIRE_STATE[1]) };
      return;
    }
    const keep = r.b !== undefined && r.f !== undefined && r.f.l >= 2;
    if (!keep) r.b = now + _burnTicks(eventId);    // a new burn starts now
    r.f = level >= 3
      ? { l: 3, t: now + _durTicks(FIRE_STATE[3]) }
      : { l: 2, t: r.b };
  }

  // Water and fire meet. Returns the strength of the steam (the fire used up).
  function _evaporate(mapId, eventId, r, water, fire) {
    const now = C.ticks();
    const result = Math.min(fire, Math.floor((water + fire) / 2));
    const waterLeft = water - Math.min(water, result);
    const fireLeft = fire - result;
    delete r.w;
    delete r.f;
    delete r.b;
    delete r.d;
    if (waterLeft > 0) r.w = { l: waterLeft, t: now + _durTicks(WATER_STATE[waterLeft]) };
    r.s = now + STEAM_TICKS;                     // a new steam resets the timer
    r.c = now + COOLDOWN_TICKS;
    if (fireLeft > 0 && (r.k || _tagsOf(eventId).burn > 0)) _setFire(r, fireLeft, eventId, now);
    ABS.emit('chem:steamRaised', mapId, eventId);
    return result;
  }

  // Fire of `level` touches the object or creature at eventId on mapId
  function _fire(mapId, eventId, level) {
    if (!_exists(eventId)) return NO_TARGET;
    const now = C.ticks();
    const living = _livingHere(mapId, eventId);
    const tags = _tagsOf(eventId);
    const rec = _record(mapId, eventId, false);
    if (rec && rec.k && !living) _clearReactions(rec);   // a creature that died is an object now
    if (rec && rec.burnt) return BURNT;
    if (tags.fireImmune) return IMMUNE;
    if (rec && rec.c !== undefined && rec.c > now) return COOLING;
    if (rec && rec.w) {
      _evaporate(mapId, eventId, rec, rec.w.l, level);
      _refreshDue();
      return EVAPORATED;
    }
    if (!living && !(tags.burn > 0)) return NOT_FLAMMABLE;

    const r = _record(mapId, eventId, true);
    if (living) r.k = 1;
    const cur = r.f ? r.f.l : 0;
    if (cur >= 2 && cur >= level) return ALREADY;
    r.c = now + COOLDOWN_TICKS;
    // a scorch (past its cooldown) is lit by this touch: it becomes burning at least
    _setFire(r, cur === 1 ? Math.max(2, level) : level, eventId, now);
    _refreshDue();
    return OK;
  }

  /**
   * Fire touches the object or creature at eventId on the current map.
   * @param {number} level 1 scorch (lighter), 2 burning (fireball), 3 blue flame
   * @returns {number} OK, EVAPORATED, NO_TARGET, BURNT, IMMUNE, COOLING,
   *                   ALREADY or NOT_FLAMMABLE
   */
  function ignite(eventId, level) {
    if (!$gameMap || !$dataMap) return NO_TARGET;
    return _fire($gameMap.mapId(), eventId, _clampLevel(level || 1));
  }

  /**
   * Water touches the object or creature at eventId. Water on a fire evaporates.
   * @param {number} level 1 slightly wet, 2 wet, 3 very wet
   * @returns {number} OK (wet) or EVAPORATED (steam was raised)
   */
  function soak(mapId, eventId, level) {
    if (!_exists(eventId)) return NO_TARGET;
    const lv = _clampLevel(level || 1);
    const living = _livingHere(mapId, eventId);
    const r = _record(mapId, eventId, true);
    if (r.k && !living) _clearReactions(r);      // a creature that died is an object now
    if (living) r.k = 1;
    const now = C.ticks();
    if (r.f) {
      _evaporate(mapId, eventId, r, lv, r.f.l);
      _refreshDue();
      return EVAPORATED;
    }
    const cur = r.w ? r.w.l : 0;
    const l = Math.max(cur, lv);
    r.w = { l, t: now + _durTicks(WATER_STATE[l]) };
    _refreshDue();
    return OK;
  }

  // The RM state that stands for a record's current strength, or 0
  function _stateIdOf(r) {
    if (!r) return 0;
    if (r.f) return FIRE_STATE[r.f.l];
    if (r.w) return WATER_STATE[r.w.l];
    return 0;
  }

  function stateOf(mapId, eventId) {
    const r = _record(mapId, eventId, false);
    return {
      fire:    r && r.f ? r.f.l : 0,
      water:   r && r.w ? r.w.l : 0,
      burning: !!r && !!r.f && r.f.l >= 2,
      burnt:   !!r && r.burnt === true,
      wet:     !!r && !!r.w,
      steam:   !!r && r.s !== undefined,
      stateId: _stateIdOf(r),
    };
  }

  /** Objects and creatures on a map that should be drawn as burning or steaming. */
  function listOn(mapId) {
    const out = [];
    for (const r of Object.values(_store())) {
      if (r.m !== mapId) continue;
      const burning = !!r.f && r.f.l >= 2;
      if (burning || r.s !== undefined) {
        out.push({ eventId: r.e, burning, fire: r.f ? r.f.l : 0, steam: r.s !== undefined });
      }
    }
    return out;
  }

  // Changing map: reactions are not kept. A burnt object stays burnt,
  // unless its event is flagged <MapReset>.
  function _resetTransient() {
    const s = _store();
    for (const k of Object.keys(s)) {
      const r = s[k];
      delete r.w;
      delete r.f;
      delete r.b;
      delete r.d;
      delete r.s;
      delete r.c;
      delete r.k;
      if (!r.burnt || r.rs) delete s[k];
    }
    _spreadAt = null;
    _refreshDue();
  }

  //===========================================================================
  // HOOKS
  //===========================================================================
  const _Scene_Map_update = Scene_Map.prototype.update;
  Scene_Map.prototype.update = function () {
    _Scene_Map_update.call(this);
    _settle();
    _spreadTick();
  };

  // A time skip jumps the clock: everything whose time passed is settled at once,
  // and fire does not spread across the jump (the next step is one interval later)
  ABS.on('clock:skipped', () => {
    _settle();
    if (_spreadAt !== null) _spreadAt = C.ticks() + SPREAD_TICKS;
  });

  ABS.on('map:transfer', () => _resetTransient());

  // ABS_Battle ended a creature (by any cause): its reactions end too
  ABS.on('battle:defeat', _onDefeated);

  return {
    OK, EVAPORATED, NO_TARGET, NOT_FLAMMABLE, IMMUNE, BURNT, ALREADY, COOLING,
    ignite, soak, stateOf, listOn,
    tagsOf: _tagsOf,
    PLAYER,
  };

})();

//=============================================================================
// Confirm load
//=============================================================================
console.log('[ABS] Chemistry v2.1.0 loaded.');

