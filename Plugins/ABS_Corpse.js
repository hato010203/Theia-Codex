//=============================================================================
// ABS_Corpse.js
//=============================================================================
/*:
 * @target MZ
 * @plugindesc [ABS] Corpse — harvesting (갈무리) the bodies of defeated
 * enemies. Loot is rolled at the kill. The body itself is drawn by the
 * enemy's event page (see ABS_Death). Works alongside ABS_ItemDrop.
 * Depends on ABS_Core, ABS_Controls, ABS_Battle, ABS_Backpack, ABS_ItemDrop,
 * ABS_Interact. Load after all six.
 * @author Claude (Anthropic AI)
 *
 * @param InteractRange
 * @text Harvest Range (tiles)
 * @desc Bodies within this many tiles (Manhattan) can be harvested. 0 = own tile only.
 * @type number
 * @min 0
 * @default 1
 *
 * @param HarvestSeconds
 * @text Harvest Time (seconds)
 * @desc Stand still this long to finish. Moving, taking damage or an event cancels it.
 * @type number
 * @decimals 2
 * @default 1.5
 *
 * @help
 * ============================================================
 * ABS_Corpse — harvesting corpses (갈무리)
 * ============================================================
 *
 * A defeated enemy leaves its body on the map: the enemy's event shows
 * the corpse page. Stand within HarvestRange of it, press OK and stay
 * still for HarvestSeconds. Its loot goes into the carried backpack;
 * what does not fit stays on the body. When the last loot is taken the
 * body vanishes (ABS_Death sets the vanished page).
 *
 * ENEMY COMMENT TAGS (first page of the enemy event)
 *   <Harvest: item, 5, 1>          1 of item #5, always (a fresh body)
 *   <Harvest: weapon, 1, 1, 10>    weapon #1, 10% chance (a fresh body)
 *   <Harvest2: item, 9, 1>         1 of item #9 (a rotten body)
 *   <NoCorpse>                     no body, so nothing to harvest
 *
 * Loot is rolled once, when the enemy dies.
 *
 * FRESH AND ROTTEN BODIES
 *   A fresh body (the corpse page of ABS_Death) offers its <Harvest> loot. Once
 *   it rots (ABS_Death's rot time) it offers its <Harvest2> loot instead;
 *   the fresh loot is no longer offered. A body with nothing for its current
 *   stage has no harvest option. It vanishes when both kinds of loot are taken.
 *
 * OK MENU
 *   Bodies in range are options in the OK list (ABS_Interact), next to
 *   floor drops. Choose with the mouse wheel, OK to harvest.
 *
 * EVENTS
 *   'corpse:emptied' (mapId, x, y)  — the last loot was taken
 * ============================================================
 */

'use strict';

if (typeof ABS === 'undefined') {
  throw new Error('ABS_Corpse.js requires ABS_Core.js to be loaded first.');
}
if (!ABS.Controls) {
  throw new Error('ABS_Corpse.js requires ABS_Controls.js to be loaded first.');
}
if (!ABS.Battle) {
  throw new Error('ABS_Corpse.js requires ABS_Battle.js to be loaded first.');
}
if (!ABS.Backpack) {
  throw new Error('ABS_Corpse.js requires ABS_Backpack.js to be loaded first.');
}
if (!ABS.ItemDrop) {
  throw new Error('ABS_Corpse.js requires ABS_ItemDrop.js to be loaded first.');
}
if (!ABS.Interact) {
  throw new Error('ABS_Corpse.js requires ABS_Interact.js to be loaded first.');
}

ABS.registerPlugin('ABS_Corpse', '1.0.0',
  ['ABS_Core', 'ABS_Controls', 'ABS_Battle', 'ABS_Backpack', 'ABS_ItemDrop', 'ABS_Interact']);

//=============================================================================
// ABS.Corpse namespace
//=============================================================================
ABS.Corpse = (() => {

  //===========================================================================
  // PARAMETERS AND CONSTANTS
  //===========================================================================
  const P = PluginManager.parameters('ABS_Corpse');
  const RANGE          = Math.max(0, Number(P.InteractRange ?? 1) || 0);
  const HARVEST_FRAMES = Math.max(1, Math.round((Number(P.HarvestSeconds ?? 1.5) || 1.5) * 60));
  const GAUGE_W = 40;
  const GAUGE_H = 6;

  //===========================================================================
  // STORAGE
  // $gameSystem._absCorpses = { [mapId]: [ { name, x, y, eventId, loot, rotLoot }, ... ] }
  // loot and rotLoot = [ { k, i, q }, ... ] (fresh and rotten), rolled at the kill.
  // Game_System is saved.
  //===========================================================================
  function _currentList() {
    if (!$gameSystem._absCorpses) $gameSystem._absCorpses = {};
    const all = $gameSystem._absCorpses;
    const id = $gameMap.mapId();
    if (!all[id]) all[id] = [];
    return all[id];
  }

  // Remove the body at a tile (its enemy respawned, or the body vanished)
  function removeAt(mapId, x, y) {
    const all = $gameSystem._absCorpses;
    const list = all && all[mapId];
    if (!list) return 0;
    let n = 0;
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i].x === x && list[i].y === y) {
        list.splice(i, 1);
        n++;
      }
    }
    return n;
  }

  function _dist(r) {
    return Math.abs(r.x - $gamePlayer.x) + Math.abs(r.y - $gamePlayer.y);
  }

  //===========================================================================
  // STAGE: a fresh body or a rotten one (ABS_Death keeps the clock)
  //===========================================================================
  // 'corpse' and 'rotten' offer loot; anything else (the enemy is alive again,
  // or the body has vanished) offers none. Without ABS_Death a body is fresh.
  function _stageOf(rec) {
    if (!ABS.Death || !ABS.Death.stageOf || rec.eventId === undefined) return 'corpse';
    return ABS.Death.stageOf($gameMap.mapId(), rec.eventId);
  }

  // The loot a body offers at this stage (null: none)
  function _poolFor(rec, stage) {
    if (stage !== 'corpse' && stage !== 'rotten') return null;
    if (!rec.rotLoot) rec.rotLoot = [];      // bodies from before rotten loot existed
    return stage === 'corpse' ? rec.loot : rec.rotLoot;
  }

  //===========================================================================
  // OK MENU
  //===========================================================================
  // One option per body in range that has loot for its stage (none while harvesting)
  function _options() {
    if (_job) return [];
    const out = [];
    for (const r of _currentList()) {
      const dist = _dist(r);
      if (dist > RANGE) continue;
      const stage = _stageOf(r);
      const pool = _poolFor(r, stage);
      if (!pool || pool.length === 0) continue;
      const name = r.name || '시체';
      out.push({
        label: stage === 'rotten' ? `부패한 ${name} 갈무리` : `${name} 갈무리`,
        dist,
        run: () => _start(r, stage),
        closes: true,
      });
    }
    return out;
  }

  // The stage is read now and kept: the harvest finishes on the loot it started with
  function _start(rec, stage) {
    _job = { rec, stage, frames: HARVEST_FRAMES, x: $gamePlayer.x, y: $gamePlayer.y };
    SoundManager.playCursor();
  }

  //===========================================================================
  // LOOT (rolled at the kill; same tag syntax as drops, different tag)
  //===========================================================================
  // The lines of one tag: '<Harvest:>' (fresh) or '<Harvest2:>' (rotten)
  function _rollLoot(text, tag) {
    const re = new RegExp('<' + tag + ':\\s*(item|weapon|armor)\\s*,\\s*(\\d+)\\s*,\\s*(\\d+)(?:\\s*,\\s*(\\d+(?:\\.\\d+)?))?\\s*>', 'gi');
    const loot = [];
    let m;
    while ((m = re.exec(text))) {
      const chance = m[4] === undefined ? 100 : Math.min(100, Number(m[4]));
      if (Math.random() * 100 >= chance) continue;   // this line's roll failed
      loot.push({ k: m[1].toLowerCase(), i: Number(m[2]), q: Number(m[3]) });
    }
    return loot;
  }

  ABS.on('battle:defeat', (target) => {
    if (!$gameMap || !(target instanceof Game_Event)) return;
    const dbEvent = $dataMap && $dataMap.events ? $dataMap.events[target.eventId()] : null;
    const page = dbEvent && dbEvent.pages ? dbEvent.pages[0] : null;
    if (!page || !page.list) return;
    const text = page.list
      .filter(cmd => cmd.code === 108 || cmd.code === 408)
      .map(cmd => cmd.parameters[0])
      .join('\n');
    if (/<NoCorpse>/i.test(text)) return;
    _currentList().push({
      name: dbEvent.name || '',
      x: target.x,
      y: target.y,
      eventId: target.eventId(),
      loot: _rollLoot(text, 'Harvest'),
      rotLoot: _rollLoot(text, 'Harvest2'),
    });
  });

  //===========================================================================
  // HARVEST (timed; moving, damage or an event cancels it)
  //===========================================================================
  let _job = null;   // { rec, stage, frames, x, y }

  // A harvest ends: a body that held its look may now take its current one
  function _cancel(sound) {
    _job = null;
    ABS.emit('corpse:harvestEnd');
    if (sound) SoundManager[sound]();
  }

  // Loot a body can still offer: its rotten loot, and its fresh loot while the
  // body is fresh (a rotten body no longer offers the fresh loot)
  function _leftToOffer(rec) {
    if (rec.rotLoot.length > 0) return true;
    return _stageOf(rec) !== 'rotten' && rec.loot.length > 0;
  }

  // Takes what fits from the loot of the stage the harvest started at
  function _finish(rec, stage) {
    const pool = _poolFor(rec, stage);
    let added = 0;
    for (const item of pool) {
      const res = ABS.Backpack.pickupPartial(item.k, item.i, item.q);
      item.q -= res.added;
      added += res.added;
    }
    const left = pool.filter(it => it.q > 0);
    if (stage === 'rotten') rec.rotLoot = left;
    else rec.loot = left;

    // The body goes once no loot is left to offer
    if (!_leftToOffer(rec)) {
      removeAt($gameMap.mapId(), rec.x, rec.y);
      ABS.emit('corpse:emptied', $gameMap.mapId(), rec.x, rec.y);
      SoundManager.playOk();
    } else if (added > 0) {
      SoundManager.playOk();      // part of the loot went in
    } else {
      SoundManager.playBuzzer();  // nothing fit
    }
  }

  function _update() {
    if (!_job) return;
    if (!_currentList().includes(_job.rec)) return _cancel();
    if ($gameMap.isEventRunning() || $gameMessage.isBusy()) return _cancel();
    if ($gamePlayer.isMoving() || $gamePlayer.x !== _job.x || $gamePlayer.y !== _job.y) {
      return _cancel('playBuzzer');
    }
    _job.frames--;
    if (_job.frames > 0) return;
    const { rec, stage } = _job;
    _job = null;
    _finish(rec, stage);
    ABS.emit('corpse:harvestEnd');
  }

  ABS.on('battle:playerDamaged', () => {
    if (_job) _cancel('playBuzzer');
  });

  ABS.on('map:transfer', () => {
    _job = null;
  });

  // OK-menu provider and blocker (see ABS_Interact)
  ABS.Interact.register(_options);
  ABS.Interact.addBlocker(() => !!_job);

  // Advance the harvest before this frame's OK menu can start a new one
  const _Scene_Map_update = Scene_Map.prototype.update;
  Scene_Map.prototype.update = function () {
    if (ABS.active && $gameMap && $gamePlayer) _update();
    _Scene_Map_update.call(this);
  };

  //===========================================================================
  // HARVEST GAUGE (above the body being harvested)
  //===========================================================================
  function syncGauge(spriteset) {
    if (!spriteset || !spriteset._tilemap || !$gameMap) return;
    if (!spriteset._absCorpseGauge) {
      const g = new Sprite(new Bitmap(GAUGE_W, GAUGE_H));
      g.anchor.x = 0.5;
      g.visible = false;
      spriteset._tilemap.addChild(g);
      spriteset._absCorpseGauge = g;
    }
    const g = spriteset._absCorpseGauge;
    if (!_job) {
      g.visible = false;
      return;
    }
    const tw = $gameMap.tileWidth();
    const th = $gameMap.tileHeight();
    const done = 1 - _job.frames / HARVEST_FRAMES;
    g.bitmap.clear();
    g.bitmap.fillRect(0, 0, GAUGE_W, GAUGE_H, 'rgba(0,0,0,0.6)');
    g.bitmap.fillRect(1, 1, Math.round((GAUGE_W - 2) * done), GAUGE_H - 2, '#ffd34d');
    g.x = Math.round($gameMap.adjustX(_job.rec.x) * tw + tw / 2);
    g.y = Math.round($gameMap.adjustY(_job.rec.y) * th - 8);
    g.visible = true;
  }

  const _Spriteset_Map_update = Spriteset_Map.prototype.update;
  Spriteset_Map.prototype.update = function () {
    _Spriteset_Map_update.call(this);
    syncGauge(this);
  };

  //===========================================================================
  // PUBLIC API
  //===========================================================================
  return {
    RANGE,
    HARVEST_FRAMES,
    list: _currentList,
    options: _options,
    isHarvesting: () => !!_job,
    isHarvestingAt: (x, y) => !!_job && _job.rec.x === x && _job.rec.y === y,
    removeAt,
    syncGauge,
  };

})();

//=============================================================================
// Confirm load
//=============================================================================
console.log('[ABS] Corpse v1.0.0 loaded.');

