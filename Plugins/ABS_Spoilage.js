//=============================================================================
// ABS_Spoilage.js
//=============================================================================
/*:
 * @target MZ
 * @plugindesc [ABS] Spoilage — food and items spoil on the play-time clock
 * while they are carried in the backpack. The warehouse (party inventory)
 * freezes the timer. Depends on ABS_Core, ABS_Clock, ABS_Backpack.
 * Load after them.
 * @author Claude (Anthropic AI)
 *
 * @help
 * ============================================================
 * ABS_Spoilage — food and item decay
 * ============================================================
 *
 * NOTE TAG (items, weapons, armors)
 *   <Spoil: hours, nextId>
 *     After this many game hours in the backpack, the unit becomes the
 *     item with ID nextId (same kind: item, weapon or armor).
 *     nextId 0 (or omitted): the unit vanishes.
 *     The new item's own <Spoil> tag starts its own timer, so a chain of
 *     stages is a chain of items.
 *   The new item must have the same <Size> as the old one. The grid keeps
 *   the footprint a unit was given; withdrawal would use the new size.
 *   Load-time checks report bad values, size mismatches, missing targets
 *   and cycles to the console (see ABS.Spoil.problems()).
 *
 * RULES
 *   - Only units in the backpack run timers. The clock stops in menus and
 *     on the backpack screen, so the timers stop there too.
 *   - A unit picked up gets a due time: the clock tick at which it becomes
 *     its next stage. A pickup of several units shares one due time.
 *   - Deposit (base maps) moves each unit into the warehouse with its
 *     remaining time. The warehouse never runs timers: units there are
 *     frozen.
 *   - Units gained or lost by any other route (shop, use, events) enter or
 *     leave the warehouse by the same rules: gained units start fresh;
 *     lost units come from the batch nearest to spoiling.
 *   - Withdrawal (base maps, from the backpack screen) keeps the unit's
 *     remaining time. Use from the backpack screen consumes the unit nearest
 *     to spoiling.
 *   - Floor stacks (ABS_ItemDrop) spoil on the floor the same way.
 *
 * EVENTS
 *   'spoil:changed' (rec, fromId)   a carried unit became its next stage
 *   'spoil:gone'    (rec, fromId)   a carried unit vanished
 * ============================================================
 */

'use strict';

if (typeof ABS === 'undefined') {
  throw new Error('ABS_Spoilage.js requires ABS_Core.js to be loaded first.');
}
if (!ABS.Clock) {
  throw new Error('ABS_Spoilage.js requires ABS_Clock.js to be loaded first.');
}
if (!ABS.Backpack) {
  throw new Error('ABS_Spoilage.js requires ABS_Backpack.js to be loaded first.');
}

ABS.registerPlugin('ABS_Spoilage', '1.0.0', ['ABS_Core', 'ABS_Clock', 'ABS_Backpack']);

ABS.Spoil = (() => {

  const C = ABS.Clock;
  const KINDS = ['item', 'weapon', 'armor'];

  //===========================================================================
  // DATABASE
  //===========================================================================
  function _list(kind) {
    return kind === 'weapon' ? $dataWeapons : kind === 'armor' ? $dataArmors : $dataItems;
  }

  function _objOf(kind, id) {
    const list = _list(kind);
    return (list && list[id]) || null;
  }

  function _key(kind, id) {
    return kind + ':' + id;
  }

  // "kind:id" of a database object (identity check), or null
  function _keyOfObj(obj) {
    if (!obj) return null;
    for (const kind of KINDS) {
      if (_objOf(kind, obj.id) === obj) return _key(kind, obj.id);
    }
    return null;
  }

  //===========================================================================
  // TRACKED ITEMS (built once from the <Spoil> notetags)
  //===========================================================================
  let _track = null;   // Map: key -> { kind, id, ticks, next }
  let _problems = [];

  function _parse(obj) {
    const text = ABS.Notetag.getString(obj, 'Spoil', '');
    if (!text) return null;
    const parts = text.split(',').map(s => s.trim());
    const hours = Number(parts[0]);
    const next = parts.length > 1 ? Number(parts[1]) : 0;
    if (!(hours > 0) || !Number.isInteger(next) || next < 0) return { bad: text };
    return { ticks: Math.max(1, Math.round(hours * C.HOUR_TICKS)), next };
  }

  function _ensureTrack() {
    if (_track) return;
    _track = new Map();
    _problems = [];
    for (const kind of KINDS) {
      const list = _list(kind) || [];
      for (let id = 1; id < list.length; id++) {
        const obj = list[id];
        if (!obj) continue;
        const p = _parse(obj);
        if (!p) continue;
        if (p.bad) {
          _problems.push(`${_key(kind, id)} <Spoil> 값이 잘못됨: ${p.bad}`);
        } else {
          _track.set(_key(kind, id), { kind, id, ticks: p.ticks, next: p.next });
        }
      }
    }
    _checkTrack();
    for (const msg of _problems) console.warn('[ABS] Spoilage: ' + msg);
  }

  function _checkTrack() {
    for (const [key, t] of _track) {
      if (t.next === 0) continue;
      const to = _objOf(t.kind, t.next);
      if (!to) {
        _problems.push(`${key} → ${_key(t.kind, t.next)}: 없는 아이템`);
        continue;
      }
      const a = ABS.Backpack.sizeOf(_objOf(t.kind, t.id));
      const b = ABS.Backpack.sizeOf(to);
      if (a.w !== b.w || a.h !== b.h) {
        _problems.push(`${key} → ${_key(t.kind, t.next)}: 크기 다름 (${a.w}x${a.h} → ${b.w}x${b.h})`);
      }
    }
    // A chain that loops back on itself is reported once
    const reported = new Set();
    for (const start of _track.keys()) {
      if (reported.has(start)) continue;
      const path = [];
      let cur = start;
      while (cur !== null && _track.has(cur) && !path.includes(cur)) {
        path.push(cur);
        const t = _track.get(cur);
        cur = t.next === 0 ? null : _key(t.kind, t.next);
      }
      if (cur !== null && path.includes(cur)) {
        const loop = path.slice(path.indexOf(cur));
        loop.forEach(k => reported.add(k));
        _problems.push(`순환: ${loop.concat(cur).join(' → ')}`);
      }
    }
  }

  //===========================================================================
  // WAREHOUSE LEDGER  ($gameSystem._absSpoil.store)
  // key -> [{ n, rem }], sorted by rem ascending. rem is frozen time left.
  //===========================================================================
  function _store() {
    if (!$gameSystem._absSpoil) $gameSystem._absSpoil = { store: {} };
    return $gameSystem._absSpoil.store;
  }

  function _total(key) {
    const list = _store()[key] || [];
    return list.reduce((sum, b) => sum + b.n, 0);
  }

  function _add(key, n, rem) {
    if (n <= 0) return;
    const store = _store();
    const list = store[key] || (store[key] = []);
    const same = list.find(b => b.rem === rem);
    if (same) {
      same.n += n;
    } else {
      list.push({ n, rem });
      list.sort((a, b) => a.rem - b.rem);
    }
  }

  // Takes n units from the batches nearest to spoiling first
  function _take(key, n) {
    const store = _store();
    const list = store[key];
    if (!list) return;
    let left = n;
    while (left > 0 && list.length > 0) {
      const take = Math.min(left, list[0].n);
      list[0].n -= take;
      left -= take;
      if (list[0].n <= 0) list.shift();
    }
    if (list.length === 0) delete store[key];
  }

  //===========================================================================
  // PARTY COUNT CHANGES (gain and loss through the standard API)
  //===========================================================================
  let _suppress = 0;   // > 0 while deposit moves a unit that already has its ledger entry

  const _gainItem = Game_Party.prototype.gainItem;
  Game_Party.prototype.gainItem = function (item, amount, includeEquip) {
    _ensureTrack();
    const key = _suppress > 0 ? null : _keyOfObj(item);
    if (!key || !_track.has(key)) {
      return _gainItem.call(this, item, amount, includeEquip);
    }
    const before = this.numItems(item);
    const result = _gainItem.call(this, item, amount, includeEquip);
    const delta = this.numItems(item) - before;
    if (delta > 0) _add(key, delta, _track.get(key).ticks);   // fresh, frozen
    else if (delta < 0) _take(key, -delta);
    return result;
  };

  // Brings the ledger in line with party counts. Covers counts changed
  // without gainItem/loseItem (direct writes, other plugins).
  function _reconcile() {
    _ensureTrack();
    for (const [key, t] of _track) {
      const have = $gameParty.numItems(_objOf(t.kind, t.id));
      const ledger = _total(key);
      if (have > ledger) _add(key, have - ledger, t.ticks);
      else if (have < ledger) _take(key, ledger - have);
    }
  }

  //===========================================================================
  // BACKPACK -> WAREHOUSE (called by ABS.Backpack.depositAll, per unit)
  //===========================================================================
  function deposit(obj, rec) {
    _ensureTrack();
    const key = _key(rec.k, rec.i);
    const tracked = _track.has(key);
    _suppress++;
    try {
      $gameParty.gainItem(obj, 1, false);
    } finally {
      _suppress--;
    }
    if (tracked) {
      const left = rec.s === undefined ? _track.get(key).ticks : Math.max(0, rec.s - C.ticks());
      _add(key, 1, left);
    }
  }

  //===========================================================================
  // BAG TIMERS (each carried unit with a due time moves on when the clock
  // reaches it; a long skip moves it through several stages in one frame)
  //===========================================================================
  function _runUnit(list, n, now) {
    const rec = list[n];
    let cur = _track.get(_key(rec.k, rec.i)) || null;
    if (!cur) {              // not a spoiling item (or its tag was removed)
      delete rec.s;
      return;
    }
    if (rec.s === undefined) {   // carried before this plugin: start the timer now
      rec.s = now + cur.ticks;
      return;
    }
    while (rec.s <= now) {
      const from = rec.i;
      if (cur.next === 0) {
        list.splice(n, 1);
        ABS.emit('spoil:gone', rec, from);
        return;
      }
      rec.i = cur.next;
      ABS.emit('spoil:changed', rec, from);
      cur = _track.get(_key(rec.k, rec.i)) || null;
      if (!cur) {
        delete rec.s;
        return;
      }
      rec.s += cur.ticks;   // timed from the old due time, not from now
    }
  }

  function _tick() {
    if (!$gameParty) return;
    _ensureTrack();
    if (_track.size === 0) return;
    const now = C.ticks();
    for (const actor of $gameParty.allMembers()) {
      const list = ABS.Backpack.contentsOf(actor);
      for (let n = list.length - 1; n >= 0; n--) {   // backwards: removal is safe
        _runUnit(list, n, now);
      }
    }
    // Floor stacks on the current map (ABS_ItemDrop keeps them per map)
    const floor = $gameSystem._absDrops && $gameMap ? $gameSystem._absDrops[$gameMap.mapId()] : null;
    if (floor) {
      for (let n = floor.length - 1; n >= 0; n--) _runUnit(floor, n, now);
    }
  }

  // Due time for a unit leaving the warehouse now: the remaining time of the
  // batch nearest to spoiling (undefined if the item is not tracked)
  function withdrawDue(kind, id) {
    _ensureTrack();
    const key = _key(kind, id);
    if (!_track.has(key)) return undefined;
    const list = _store()[key];
    const rem = list && list.length > 0 ? list[0].rem : _track.get(key).ticks;
    return C.ticks() + rem;
  }

  // Called after ABS.Backpack has placed the unit: removes it from the party and the ledger
  function withdrawn(obj, kind, id) {
    _suppress++;
    try {
      $gameParty.loseItem(obj, 1, false);
    } finally {
      _suppress--;
    }
    _take(_key(kind, id), 1);
  }

  // Due time for a unit entering the backpack now (undefined if not tracked)
  function freshDue(kind, id) {
    _ensureTrack();
    const t = _track.get(_key(kind, id));
    return t ? C.ticks() + t.ticks : undefined;
  }

  //===========================================================================
  // HOOKS
  //===========================================================================
  ABS.on('map:transfer', _reconcile);
  ABS.on('map:created', _reconcile);

  const _Scene_Map_update = Scene_Map.prototype.update;
  Scene_Map.prototype.update = function () {
    _Scene_Map_update.call(this);
    _tick();
  };

  //===========================================================================
  // PUBLIC API
  //===========================================================================
  return {
    info(kind, id) {
      _ensureTrack();
      const t = _track.get(_key(kind, id));
      return t ? { ticks: t.ticks, next: t.next } : null;
    },
    problems() {
      _ensureTrack();
      return _problems.slice();
    },
    warehouse(kind, id) {
      return (_store()[_key(kind, id)] || []).map(b => ({ n: b.n, rem: b.rem }));
    },
    freshDue,
    withdrawDue,
    withdrawn,
    deposit,
    tick: _tick,
    reconcile: _reconcile,
  };

})();

//=============================================================================
// Confirm load
//=============================================================================
console.log('[ABS] Spoilage v1.0.0 loaded.');

