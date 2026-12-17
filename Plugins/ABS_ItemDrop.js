//=============================================================================
// ABS_ItemDrop.js
//=============================================================================
/*:
 * @target MZ
 * @plugindesc [ABS] Item Drop — items lying on the field. Monsters drop them
 * on defeat (<Drop:> comment) and events place them with a plugin command.
 * The player picks them up with OK (F / Enter) into the carried backpack.
 * Depends on ABS_Core, ABS_Controls, ABS_Battle, ABS_Backpack.
 * @author Claude (Anthropic AI)
 *
 * @param InteractRange
 * @text Pickup Range (tiles)
 * @desc Drops within this many tiles of the player (Manhattan) can be picked up. 0 = own tile only.
 * @type number
 * @min 0
 * @default 1
 *
 * @command place
 * @text Place Drop On Floor
 * @desc Puts items on the floor at a tile. The player picks them up later with OK.
 *
 * @arg mapId
 * @text Map ID
 * @desc 0 = the current map.
 * @type number
 * @min 0
 * @default 0
 *
 * @arg useEventPos
 * @text Use This Event's Position
 * @desc When on, X and Y are ignored and the drop goes where this event stands.
 * @type boolean
 * @default false
 *
 * @arg x
 * @text X
 * @type number
 * @min 0
 * @default 0
 *
 * @arg y
 * @text Y
 * @type number
 * @min 0
 * @default 0
 *
 * @arg kind
 * @text Kind
 * @type select
 * @option Item
 * @value item
 * @option Weapon
 * @value weapon
 * @option Armor
 * @value armor
 * @default item
 *
 * @arg id
 * @text ID
 * @type number
 * @min 1
 * @default 1
 *
 * @arg qty
 * @text Quantity
 * @type number
 * @min 1
 * @default 1
 *
 * @help
 * ============================================================
 * ABS_ItemDrop — items on the floor
 * ============================================================
 *
 * MONSTER DROPS
 *   In the enemy event's comment (first page), one line per drop:
 *     <Drop: item, 2, 3>          3 of item #2, always
 *     <Drop: armor, 1, 1, 10>     1 of armor #1, 10% chance
 *   The optional fourth number is the chance in percent (0-100).
 *   Each line rolls on its own, so one defeat can drop several kinds.
 *   The items appear where the monster died.
 *
 * EVENT DROPS
 *   Plugin command "Place Drop On Floor" (map, tile, kind, id, qty).
 *
 * PICKUP
 *   Stand within PickupRange tiles of a drop and press OK (F / Enter).
 *   Each stack in range is an option in the OK list (ABS_Interact).
 *   Items go into the carried backpack. What does not fit stays on
 *   the floor. No backpack worn: nothing is picked up.
 *
 * SAVES
 *   Floor drops are kept in $gameSystem, per map.
 *
 * NOT IN THIS SLICE
 *   Text feedback when a pickup fails (only a buzzer for now), pickup
 *   animation, a command that removes drops.
 * ============================================================
 */

'use strict';

if (typeof ABS === 'undefined') {
  throw new Error('ABS_ItemDrop.js requires ABS_Core.js to be loaded first.');
}
if (!ABS.Controls) {
  throw new Error('ABS_ItemDrop.js requires ABS_Controls.js to be loaded first.');
}
if (!ABS.Battle) {
  throw new Error('ABS_ItemDrop.js requires ABS_Battle.js to be loaded first.');
}
if (!ABS.Backpack) {
  throw new Error('ABS_ItemDrop.js requires ABS_Backpack.js to be loaded first.');
}
if (!ABS.Interact) {
  throw new Error('ABS_ItemDrop.js requires ABS_Interact.js to be loaded first.');
}

ABS.registerPlugin('ABS_ItemDrop', '1.0.0', ['ABS_Core', 'ABS_Controls', 'ABS_Battle', 'ABS_Backpack', 'ABS_Interact']);

//=============================================================================
// ABS.ItemDrop namespace
//=============================================================================
ABS.ItemDrop = (() => {

  //===========================================================================
  // PARAMETERS AND CONSTANTS
  //===========================================================================
  const P = PluginManager.parameters('ABS_ItemDrop');
  const RANGE = Math.max(0, Number(P.InteractRange ?? 1) || 0);

  const ICON_SIZE     = 32;   // px per icon in IconSet
  const ICONS_PER_ROW = 16;
  const DROP_LIFT     = 4;    // px the icon sits above the tile's bottom edge

  //===========================================================================
  // DATA HELPERS
  //===========================================================================
  function dataOf(kind, id) {
    const list = kind === 'weapon' ? $dataWeapons
               : kind === 'armor'  ? $dataArmors
               : $dataItems;
    return (list && list[id]) || null;
  }

  //===========================================================================
  // STORAGE
  // $gameSystem._absDrops = { [mapId]: [ { k, i, q, x, y }, ... ] }
  // Game_System is saved automatically, so floor drops persist.
  //===========================================================================
  function _listOf(mapId) {
    if (!$gameSystem._absDrops) $gameSystem._absDrops = {};
    const all = $gameSystem._absDrops;
    if (!all[mapId]) all[mapId] = [];
    return all[mapId];
  }

  function _currentList() {
    return _listOf($gameMap.mapId());
  }

  /** Put a stack of items on the floor of a map. */
  function add(mapId, x, y, kind, id, qty) {
    const count = Math.floor(Number(qty) || 0);
    if (count <= 0 || !dataOf(kind, id)) return false;
    const rec = { k: kind, i: id, q: count, x, y };
    // Spoiling items: the timer starts when the stack hits the floor
    const due = ABS.Spoil ? ABS.Spoil.freshDue(kind, id) : undefined;
    if (due !== undefined) rec.s = due;
    _listOf(mapId).push(rec);
    return true;
  }

  //===========================================================================
  // MONSTER DROPS
  //===========================================================================
  // Battle erases the enemy before it emits battle:defeat, so the drop tags are
  // read from the database event (first page), not from the live Game_Event.
  function _onDefeated(target) {
    const dbEvent = $dataMap && $dataMap.events ? $dataMap.events[target.eventId()] : null;
    const page = dbEvent && dbEvent.pages ? dbEvent.pages[0] : null;
    if (!page || !page.list) return;
    const text = page.list
      .filter(cmd => cmd.code === 108 || cmd.code === 408)
      .map(cmd => cmd.parameters[0])
      .join('\n');
    // <Drop: kind, id, qty[, chance]>  chance in percent, default 100
    const re = /<Drop:\s*(item|weapon|armor)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*(\d+(?:\.\d+)?))?\s*>/gi;
    const mapId = $gameMap.mapId();
    let m;
    while ((m = re.exec(text))) {
      const chance = m[4] === undefined ? 100 : Math.min(100, Number(m[4]));
      if (Math.random() * 100 >= chance) continue;   // this line's roll failed
      add(mapId, target.x, target.y, m[1].toLowerCase(), Number(m[2]), Number(m[3]));
    }
  }

  // Battle reports each defeat once (battle:defeat), after it has erased the
  // enemy and cleared its data.
  ABS.on('battle:defeat', (target) => {
    if (!$gameMap || !(target instanceof Game_Event)) return;
    _onDefeated(target);
  });

  //===========================================================================
  // PICKUP
  //===========================================================================
  function _dist(r) {
    return Math.abs(r.x - $gamePlayer.x) + Math.abs(r.y - $gamePlayer.y);
  }

  // OK-menu options: one per floor stack in range
  function _options() {
    return _currentList()
      .filter(r => _dist(r) <= RANGE)
      .map(r => {
        const obj = dataOf(r.k, r.i);
        return {
          label: `${obj ? obj.name : '?'} ×${r.q}`,
          dist: _dist(r),
          run: () => pickupStack(r),
        };
      });
  }

  /**
   * Put one floor stack into the backpack. Gives as many units as fit; the
   * rest stays on the floor.
   */
  function pickupStack(r) {
    const res = ABS.Backpack.pickupPartial(r.k, r.i, r.q, r.s);
    r.q -= res.added;
    const list = _currentList();
    for (let n = list.length - 1; n >= 0; n--) {
      if (list[n].q <= 0) list.splice(n, 1);
    }
    if (res.added > 0) SoundManager.playOk();
    else SoundManager.playBuzzer();
  }

  //===========================================================================
  // FLOOR SPRITES
  //===========================================================================
  const _iconCache = new Map();

  function _iconBitmap(iconSet, index) {
    if (!_iconCache.has(index)) {
      const bmp = new Bitmap(ICON_SIZE, ICON_SIZE);
      const sx = (index % ICONS_PER_ROW) * ICON_SIZE;
      const sy = Math.floor(index / ICONS_PER_ROW) * ICON_SIZE;
      bmp.blt(iconSet, sx, sy, ICON_SIZE, ICON_SIZE, 0, 0);
      _iconCache.set(index, bmp);
    }
    return _iconCache.get(index);
  }

  // Keeps one icon sprite per floor stack on the spriteset's tilemap.
  function syncSprites(spriteset) {
    if (!spriteset || !spriteset._tilemap || !$gameMap) return;
    const iconSet = ImageManager.loadSystem('IconSet');
    if (!iconSet.isReady()) return;

    if (!spriteset._absDropLayer) {
      spriteset._absDropLayer = new Sprite();
      spriteset._absDropSprites = new Map();
      spriteset._tilemap.addChild(spriteset._absDropLayer);
    }
    const layer = spriteset._absDropLayer;
    const sprites = spriteset._absDropSprites;
    const list = _currentList();

    for (const [rec, sp] of sprites) {
      if (!list.includes(rec)) {
        layer.removeChild(sp);
        sprites.delete(rec);
      }
    }

    const tw = $gameMap.tileWidth();
    const th = $gameMap.tileHeight();
    for (const rec of list) {
      let sp = sprites.get(rec);
      if (sp && sp._absI !== rec.i) {       // the item changed (spoiled): redraw its icon
        layer.removeChild(sp);
        sprites.delete(rec);
        sp = null;
      }
      if (!sp) {
        const obj = dataOf(rec.k, rec.i);
        if (!obj) continue;
        sp = new Sprite(_iconBitmap(iconSet, obj.iconIndex));
        sp.anchor.x = 0.5;
        sp.anchor.y = 1;
        sp._absI = rec.i;
        layer.addChild(sp);
        sprites.set(rec, sp);
      }
      sp.x = Math.round($gameMap.adjustX(rec.x) * tw + tw / 2);
      sp.y = Math.round($gameMap.adjustY(rec.y) * th + th - DROP_LIFT);
    }
  }

  const _Spriteset_Map_update = Spriteset_Map.prototype.update;
  Spriteset_Map.prototype.update = function () {
    _Spriteset_Map_update.call(this);
    syncSprites(this);
  };

  //===========================================================================
  // OK MENU: floor stacks in range are options (see ABS_Interact)
  //===========================================================================
  ABS.Interact.register(_options);

  //===========================================================================
  // PLUGIN COMMAND: place a drop on the floor
  //===========================================================================
  PluginManager.registerCommand('ABS_ItemDrop', 'place', function (args) {
    let x = Number(args.x) || 0;
    let y = Number(args.y) || 0;
    if (args.useEventPos === 'true') {
      const ch = typeof this.character === 'function' ? this.character(0) : null;
      if (!ch) {
        console.warn('[ABS] ItemDrop: "use event position" needs an event command.');
        return;
      }
      x = ch.x;
      y = ch.y;
    }
    const mapId = Number(args.mapId) || $gameMap.mapId();
    add(mapId, x, y, args.kind || 'item', Number(args.id) || 0, Number(args.qty) || 1);
  });

  //===========================================================================
  // PUBLIC API
  //===========================================================================
  return {
    RANGE,
    add,
    list: _currentList,
    options: _options,
    pickupStack,
    syncSprites,
  };

})();

//=============================================================================
// Confirm load
//=============================================================================
console.log('[ABS] ItemDrop v1.0.0 loaded.');

