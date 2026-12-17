//=============================================================================
// ABS_Backpack.js
//=============================================================================
/*:
 * @target MZ
 * @plugindesc [ABS] Backpack — carried rectangular grid for exploration.
 * Picked-up items go into a grid. The warehouse (party inventory) takes
 * them back at a base, and the backpack screen takes them out again.
 * Depends on ABS_Core.
 * @author Claude (Anthropic AI)
 *
 * @param BackpackEtypeId
 * @text Backpack Equip Type ID
 * @desc Number of the "Backpack" equipment type (System > Types > Equipment Type).
 * @type number
 * @min 1
 * @default 6
 *
 * @param BaseTag
 * @text Base Map Tag
 * @desc A map whose note contains this tag (<Base>) allows depositing into the warehouse.
 * @type string
 * @default Base
 *
 * @param DebugKeys
 * @text Debug Keys On
 * @desc Enables the test keys below (Scene_Map only).
 * @type boolean
 * @default true
 *
 * @param PickupKey
 * @text Test Pickup Key
 * @desc KeyboardEvent.code. Picks up one test item.
 * @type string
 * @default F9
 *
 * @param DepositKey
 * @text Test Deposit Key
 * @desc KeyboardEvent.code. Deposits everything (base maps only).
 * @type string
 * @default F10
 *
 * @param OpenKey
 * @text Test Open Key
 * @desc KeyboardEvent.code. Opens the backpack screen.
 * @type string
 * @default Backquote
 *
 * @param TestItemKind
 * @text Test Item Kind
 * @type select
 * @option Item
 * @value item
 * @option Weapon
 * @value weapon
 * @option Armor
 * @value armor
 * @default item
 *
 * @param TestItemId
 * @text Test Item ID
 * @type number
 * @min 1
 * @default 2
 *
 * @param MenuLabel
 * @text Menu Command Name
 * @desc Field-menu command that takes the place of 아이템 while a backpack is worn.
 * @type string
 * @default 배낭
 *
 * @command pickup
 * @text Add To Backpack (Direct)
 * @desc Puts units straight into carried backpacks. Independent of drops and the warehouse; use for quest rewards. All or nothing unless Mode is Partial.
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
 * @arg mode
 * @text Mode
 * @type select
 * @option All or nothing
 * @value all
 * @option Partial (put what fits)
 * @value partial
 * @default all
 *
 * @arg resultVar
 * @text Result Variable
 * @desc 1 = ok, 0 = backpack full (nothing placed), -1 = no backpack worn, -2 = too large for every backpack, -3 = no such item.
 * @type variable
 * @default 0
 *
 * @arg countVar
 * @text Units Placed Variable
 * @desc Units actually placed. 0 when refused.
 * @type variable
 * @default 0
 *
 * @command deposit
 * @text Deposit To Warehouse
 * @desc Moves everything carried into the warehouse. Base maps only.
 *
 * @arg resultVar
 * @text Result Variable
 * @desc Units deposited, or -1 if this map is not a base.
 * @type variable
 * @default 0
 *
 * @command open
 * @text Open Backpack Screen
 * @desc Opens the backpack screen.
 *
 * @command total
 * @text Get Totals
 * @desc Writes the warehouse count and the carried count of one item into variables.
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
 * @arg warehouseVar
 * @text Warehouse Count Variable
 * @type variable
 * @default 0
 *
 * @arg carriedVar
 * @text Carried Count Variable
 * @type variable
 * @default 0
 *
 * @help
 * ============================================================
 * ABS_Backpack — the carried grid backpack
 * ============================================================
 *
 * SETUP (in the RPG Maker database, not in this file)
 *   1. System > Types > Equipment Type: add "Backpack".
 *      Its number goes into BackpackEtypeId (default 6).
 *   2. Armors: create the backpack with that equipment type and
 *      the note tag  <Backpack: 3, 4>   (width, height).
 *   3. Items / Weapons / Armors: optional footprint tag
 *      <Size: 2, 1>   (default 1, 1).
 *   4. Base maps: put <Base> in the map note (see BaseTag).
 *
 * RULES
 *   - One backpack per character, in its own equipment slot.
 *   - Add To Backpack places every unit in a free rectangle (first fit).
 *     Mode All: if any unit does not fit, nothing is added.
 *     Mode Partial: as many units as fit are added (floor drops use this).
 *   - A full backpack refuses the add. The item stays where it is.
 *   - Carried items are NOT in the party inventory. Deposit at a base
 *     moves them into the warehouse (party inventory).
 *   - A backpack with contents cannot be unequipped or swapped.
 *
 * BACKPACK SCREEN
 *   Up / Down    choose a row
 *   OK           carried: use one unit on the shown character
 *                warehouse: take one unit into the backpack
 *   PgDn         switch between the backpack and the warehouse
 *                (the warehouse list only opens on base maps)
 *   Left / Right switch character (carried list only)
 *   Use: the unit nearest to spoiling is used. Only consumables whose
 *   occasion is Always or Menu can be used here. The target is the
 *   shown character.
 *
 * RESULT CODES (Add To Backpack, Deposit)
 *   1 ok   0 full   -1 no backpack worn   -2 too large   -3 no item
 *   Deposit: units moved, or -1 when the map is not a base.
 *
 * FIELD MENU
 *   Field maps: 아이템 (warehouse) is hidden from the menu.
 *   Maps with the base tag keep 아이템.
 *   While a party member wears a backpack, the MenuLabel command
 *   (default 배낭) opens the backpack screen. On a field map it takes
 *   아이템's place; on a base map it sits right after 아이템.
 *
 * TEST KEYS (Debug Keys On, Scene_Map only)
 *   F9 pick up one test item   F10 deposit   ` (Backquote) open screen
 *
 * NOT IN THIS SLICE
 *   Stacking (arrows), withdrawing several units at once, targets other
 *   than the shown character, quest and key items, trading.
 * ============================================================
 */

'use strict';

if (typeof ABS === 'undefined') {
  throw new Error('ABS_Backpack.js requires ABS_Core.js to be loaded first.');
}

ABS.registerPlugin('ABS_Backpack', '1.0.0', ['ABS_Core']);

//=============================================================================
// ABS.Backpack namespace
//=============================================================================
ABS.Backpack = (() => {

  //===========================================================================
  // PARAMETERS AND CONSTANTS
  //===========================================================================
  const P = PluginManager.parameters('ABS_Backpack');
  const BACKPACK_ETYPE = Number(P.BackpackEtypeId) || 6;
  const BASE_TAG       = P.BaseTag || 'Base';
  const DEBUG_KEYS     = P.DebugKeys !== 'false';
  const KEY_PICKUP     = P.PickupKey  || 'F9';
  const KEY_DEPOSIT    = P.DepositKey || 'F10';
  const KEY_OPEN       = P.OpenKey    || 'Backquote';
  const TEST_KIND      = P.TestItemKind || 'item';
  const TEST_ID        = Number(P.TestItemId) || 2;
  const MENU_LABEL     = P.MenuLabel || '배낭';

  const CELL = 48;   // px per grid cell
  const LINE = 36;   // px per text line (Window_Base default)
  const PAD  = 18;   // window padding (Window_Base default)

  const OK = 1, FULL = 0, NO_PACK = -1, TOO_BIG = -2, NO_DATA = -3;
  const NOT_CARRIED = -4, NOT_USABLE = -5, NO_EFFECT = -6, NOT_BASE = -7, NO_STOCK = -8;

  function resultText(r) {
    switch (r) {
      case OK:      return '담음';
      case FULL:    return '배낭이 가득 참';
      case NO_PACK: return '배낭을 장착한 캐릭터가 없음';
      case TOO_BIG: return '어떤 배낭에도 들어가지 않음';
      default:      return '데이터 없음';
    }
  }

  // Message for the backpack screen after an OK press
  function actionText(code, mode) {
    if (code === OK) return mode === 'warehouse' ? '배낭에 넣었다' : '사용했다';
    switch (code) {
      case NOT_CARRIED: return '배낭에 없음';
      case NOT_USABLE:  return '지금은 쓸 수 없다';
      case NO_EFFECT:   return '효과가 없다';
      case NOT_BASE:    return '기지에서만 꺼낼 수 있다';
      case NO_STOCK:    return '창고에 없음';
      default:          return resultText(code);
    }
  }

  //===========================================================================
  // DATA HELPERS
  //===========================================================================
  function dataOf(kind, id) {
    const list = kind === 'weapon' ? $dataWeapons
               : kind === 'armor'  ? $dataArmors
               : $dataItems;
    return (list && list[id]) || null;
  }

  // Kind of a database object, or null
  function kindOf(obj) {
    if (!obj) return null;
    if ($dataItems[obj.id] === obj) return 'item';
    if ($dataWeapons[obj.id] === obj) return 'weapon';
    if ($dataArmors[obj.id] === obj) return 'armor';
    return null;
  }

  // Accepts "w, h", "wxh", or a single number (square)
  function parseDims(text) {
    const s = String(text || '').trim();
    let m = s.match(/^(\d+)\s*[,x×*]\s*(\d+)$/i);
    if (m) return { w: Number(m[1]), h: Number(m[2]) };
    m = s.match(/^(\d+)$/);
    if (m) return { w: Number(m[1]), h: Number(m[1]) };
    return null;
  }

  function sizeOf(obj) {
    return parseDims(ABS.Notetag.getString(obj, 'Size', '')) || { w: 1, h: 1 };
  }

  //===========================================================================
  // EQUIPMENT
  //===========================================================================
  // Index of the backpack slot in actor.equips(), or -1
  function slotOf(actor) {
    if (!actor || typeof actor.equipSlots !== 'function') return -1;
    return actor.equipSlots().indexOf(BACKPACK_ETYPE);
  }

  // Grid size of the backpack this actor wears, or null
  function dimsOf(actor) {
    const idx = slotOf(actor);
    if (idx < 0) return null;
    const armor = actor.equips()[idx];
    if (!armor) return null;
    const d = parseDims(ABS.Notetag.getString(armor, 'Backpack', ''));
    return d && d.w > 0 && d.h > 0 ? d : null;
  }

  //===========================================================================
  // CONTENTS
  //===========================================================================
  // Each carried unit is one record: { k: kind, i: id, x, y, w, h, s? }
  // s = the clock tick at which a spoiling item becomes its next stage (ABS_Spoilage).
  // Stored on the actor, so RPG Maker's save data carries it automatically.
  function contentsOf(actor) {
    if (!actor._absPackItems) actor._absPackItems = [];
    return actor._absPackItems;
  }

  function hasContents(actor) {
    return contentsOf(actor).length > 0;
  }

  function occupancy(actor, d) {
    const occ = new Array(d.w * d.h).fill(false);
    for (const r of contentsOf(actor)) {
      for (let y = r.y; y < r.y + r.h; y++) {
        for (let x = r.x; x < r.x + r.w; x++) {
          if (x >= 0 && y >= 0 && x < d.w && y < d.h) occ[y * d.w + x] = true;
        }
      }
    }
    return occ;
  }

  function fits(occ, d, x0, y0, w, h) {
    for (let y = y0; y < y0 + h; y++) {
      for (let x = x0; x < x0 + w; x++) {
        if (occ[y * d.w + x]) return false;
      }
    }
    return true;
  }

  // First fit, scanning rows from the top left
  function findSpot(occ, d, w, h) {
    for (let y = 0; y + h <= d.h; y++) {
      for (let x = 0; x + w <= d.w; x++) {
        if (fits(occ, d, x, y, w, h)) return { x, y };
      }
    }
    return null;
  }

  function mark(occ, d, x0, y0, w, h) {
    for (let y = y0; y < y0 + h; y++) {
      for (let x = x0; x < x0 + w; x++) occ[y * d.w + x] = true;
    }
  }

  //===========================================================================
  // PICK UP / DEPOSIT / TOTALS
  //===========================================================================

  // Lay out `count` units in carried backpacks, in party order, first fit.
  // Changes nothing. Returns { code, plan }. In partial mode the plan may be
  // shorter than count; otherwise a short plan is reported as FULL.
  // `s` is the due time to give the units (floor stacks); when omitted, a
  // spoiling item gets a fresh timer.
  function _layout(kind, id, count, partial, s) {
    const obj = dataOf(kind, id);
    if (!obj) return { code: NO_DATA, plan: [] };
    const size = sizeOf(obj);
    // Due time for spoiling items: the given one (floor stacks), else a fresh timer
    const due = s !== undefined ? s : (ABS.Spoil ? ABS.Spoil.freshDue(kind, id) : undefined);

    const packs = [];
    for (const actor of $gameParty.members()) {
      const d = dimsOf(actor);
      if (d) packs.push({ actor, d, occ: occupancy(actor, d) });
    }
    if (packs.length === 0) return { code: NO_PACK, plan: [] };
    if (!packs.some(p => size.w <= p.d.w && size.h <= p.d.h)) {
      return { code: TOO_BIG, plan: [] };
    }

    const plan = [];
    for (let n = 0; n < count; n++) {
      let placed = false;
      for (const p of packs) {
        if (size.w > p.d.w || size.h > p.d.h) continue;
        const spot = findSpot(p.occ, p.d, size.w, size.h);
        if (!spot) continue;
        mark(p.occ, p.d, spot.x, spot.y, size.w, size.h);
        const rec = { k: kind, i: id, x: spot.x, y: spot.y, w: size.w, h: size.h };
        if (due !== undefined) rec.s = due;
        plan.push({ actor: p.actor, rec });
        placed = true;
        break;
      }
      if (!placed) break;
    }

    if (plan.length === 0) return { code: FULL, plan: [] };
    if (!partial && plan.length < count) return { code: FULL, plan: [] };
    return { code: OK, plan };
  }

  /**
   * Put `qty` units into carried backpacks. All or nothing.
   * @returns {number} OK, FULL, NO_PACK, TOO_BIG or NO_DATA
   */
  function pickup(kind, id, qty = 1, s) {
    const count = Math.max(1, Math.floor(Number(qty) || 1));
    const r = _layout(kind, id, count, false, s);
    if (r.code !== OK) return r.code;
    for (const step of r.plan) contentsOf(step.actor).push(step.rec);
    return OK;
  }

  /**
   * Put as many of `qty` units as fit. Used for floor drops: whatever does
   * not fit stays where it was.
   * @returns {{ code: number, added: number }}
   */
  function pickupPartial(kind, id, qty = 1, s) {
    const count = Math.max(1, Math.floor(Number(qty) || 1));
    const r = _layout(kind, id, count, true, s);
    for (const step of r.plan) contentsOf(step.actor).push(step.rec);
    return { code: r.code, added: r.plan.length };
  }

  function isBaseMap() {
    return !!($dataMap && ABS.Notetag.has($dataMap, BASE_TAG));
  }

  /**
   * Move everything carried into the warehouse (party inventory).
   * @returns {number} units deposited, or -1 if this map is not a base
   */
  function depositAll() {
    if (!isBaseMap()) return -1;
    let count = 0;
    for (const actor of $gameParty.allMembers()) {
      const list = contentsOf(actor);
      for (const r of list) {
        const obj = dataOf(r.k, r.i);
        if (obj) {
          if (ABS.Spoil) ABS.Spoil.deposit(obj, r);
          else $gameParty.gainItem(obj, 1, false);
          count++;
        }
      }
      list.length = 0;
    }
    return count;
  }

  // Warehouse count (party inventory) and carried count of one item
  function totals(kind, id) {
    const obj = dataOf(kind, id);
    const warehouse = obj ? $gameParty.numItems(obj) : 0;
    let carried = 0;
    for (const actor of $gameParty.allMembers()) {
      for (const r of contentsOf(actor)) {
        if (r.k === kind && r.i === id) carried++;
      }
    }
    return { warehouse, carried, total: warehouse + carried };
  }

  // One row per carried item kind, with its unit count for this actor
  function carriedRows(actor) {
    const map = new Map();
    for (const r of contentsOf(actor)) {
      const key = r.k + ':' + r.i;
      if (!map.has(key)) map.set(key, { k: r.k, i: r.i, count: 0 });
      map.get(key).count++;
    }
    return [...map.values()];
  }

  // One row per item the party holds (warehouse list)
  function warehouseRows() {
    const rows = [];
    for (const obj of $gameParty.allItems()) {
      const count = $gameParty.numItems(obj);
      const k = kindOf(obj);
      if (k && count > 0) rows.push({ k, i: obj.id, count });
    }
    return rows;
  }

  function listRows(mode, actor) {
    if (mode === 'warehouse') return warehouseRows();
    return actor ? carriedRows(actor) : [];
  }

  function actorsWithPack() {
    return $gameParty.allMembers().filter(a => dimsOf(a));
  }

  // Changing the backpack slot is refused while it holds contents
  function isLockedSlot(actor, slotId, item) {
    const idx = slotOf(actor);
    if (idx < 0 || slotId !== idx) return false;
    if (!hasContents(actor)) return false;
    return item !== actor.equips()[idx];
  }

  //===========================================================================
  // USE AND WITHDRAW (backpack screen)
  //===========================================================================
  // Units without a due time sort last
  function _dueOf(r) {
    return r.s === undefined ? Infinity : r.s;
  }

  /**
   * Use one carried unit on `actor`. The unit nearest to spoiling is used.
   * Only consumables whose occasion is Always or Menu can be used here.
   * @returns {number} OK, NO_DATA, NOT_CARRIED, NOT_USABLE or NO_EFFECT
   */
  function useOne(actor, kind, id) {
    const obj = dataOf(kind, id);
    if (!obj) return NO_DATA;
    const list = contentsOf(actor);
    let pick = -1;
    for (let n = 0; n < list.length; n++) {
      const r = list[n];
      if (r.k !== kind || r.i !== id) continue;
      if (pick < 0 || _dueOf(r) < _dueOf(list[pick])) pick = n;
    }
    if (pick < 0) return NOT_CARRIED;
    if (kind !== 'item' || obj.consumable === false) return NOT_USABLE;
    if (obj.occasion === 1 || obj.occasion === 3) return NOT_USABLE;   // battle only / never
    const action = new Game_Action(actor);
    action.setItemObject(obj);
    if (!action.testApply(actor)) return NO_EFFECT;
    action.apply(actor);
    actor.result().clear();
    actor.refresh();
    list.splice(pick, 1);
    return OK;
  }

  /**
   * Move one unit from the warehouse into a carried backpack. Base maps only.
   * The unit keeps the remaining time it had in the warehouse.
   * @returns {number} OK, NOT_BASE, NO_DATA, NO_STOCK, NO_PACK, TOO_BIG or FULL
   */
  function withdrawOne(kind, id) {
    if (!isBaseMap()) return NOT_BASE;
    const obj = dataOf(kind, id);
    if (!obj) return NO_DATA;
    if ($gameParty.numItems(obj) <= 0) return NO_STOCK;
    const due = ABS.Spoil ? ABS.Spoil.withdrawDue(kind, id) : undefined;
    const code = pickup(kind, id, 1, due);
    if (code !== OK) return code;
    if (ABS.Spoil) ABS.Spoil.withdrawn(obj, kind, id);
    else $gameParty.loseItem(obj, 1, false);
    return OK;
  }

  //===========================================================================
  // SCREEN
  //===========================================================================
  function drawGrid(win, actor, d) {
    const bmp = win.contents;
    bmp.clear();
    if (!d) {
      win.drawText('배낭 없음', 0, 0, bmp.width, 'left');
      return;
    }
    for (let y = 0; y < d.h; y++) {
      for (let x = 0; x < d.w; x++) {
        bmp.fillRect(x * CELL + 2, y * CELL + 2, CELL - 4, CELL - 4, 'rgba(255,255,255,0.10)');
      }
    }
    let cells = 0;
    for (const r of contentsOf(actor)) {
      const obj = dataOf(r.k, r.i);
      bmp.fillRect(r.x * CELL + 3, r.y * CELL + 3, r.w * CELL - 6, r.h * CELL - 6, 'rgba(120,180,255,0.40)');
      if (obj) win.drawIcon(obj.iconIndex, r.x * CELL + 8, r.y * CELL + 8);
      cells += r.w * r.h;
    }
    win.drawText(`사용 ${cells} / ${d.w * d.h} 칸`, 0, d.h * CELL, bmp.width, 'left');
  }

  // st: { actor, index, count, mode, rows, cursor, msg }
  function drawList(win, st) {
    const bmp = win.contents;
    bmp.clear();
    const width = bmp.width;
    if (!st.actor && st.mode === 'bag') {
      win.drawText('배낭을 장착한 캐릭터가 없다.', 0, 0, width, 'left');
      return;
    }
    if (st.mode === 'warehouse') {
      win.drawText('창고에서 꺼내기   (기지)', 0, 0, width, 'left');
      win.drawText('아이템', 0, LINE, 240, 'left');
      win.drawText('창고', 240, LINE, 80, 'right');
    } else {
      const d = dimsOf(st.actor);
      win.drawText(`${st.actor.name()}   배낭 ${d.w}×${d.h}   (${st.index + 1}/${st.count})`, 0, 0, width, 'left');
      win.drawText('아이템', 0, LINE, 240, 'left');
      win.drawText('창고', 240, LINE, 80, 'right');
      win.drawText('배낭', 330, LINE, 80, 'right');
      win.drawText('합계', 420, LINE, 80, 'right');
    }

    if (st.rows.length === 0) {
      win.drawText(st.mode === 'warehouse' ? '창고가 비어 있다.' : '배낭이 비어 있다.', 0, LINE * 2, width, 'left');
    }
    st.rows.forEach((e, n) => {
      const obj = dataOf(e.k, e.i);
      if (!obj) return;
      const y = LINE * (2 + n);
      if (n === st.cursor) bmp.fillRect(0, y, width, LINE, 'rgba(255,255,255,0.18)');
      const t = totals(e.k, e.i);
      win.drawIcon(obj.iconIndex, 0, y + 2);
      win.drawText(obj.name, 40, y, 196, 'left');
      win.drawText(String(t.warehouse), 240, y, 80, 'right');
      if (st.mode === 'bag') {
        win.drawText(String(e.count), 330, y, 80, 'right');
        win.drawText(String(t.total), 420, y, 80, 'right');
      }
    });

    const hintLine = 2 + Math.max(1, st.rows.length) + 1;
    const hint = st.mode === 'warehouse'
      ? '위아래: 선택   OK: 배낭에 꺼냄   PgDn: 배낭으로   Esc: 닫기'
      : '위아래: 선택   OK: 사용   좌우: 캐릭터 전환   PgDn: 창고   Esc: 닫기';
    win.drawText(hint, 0, LINE * hintLine, width, 'left');
    if (st.msg) win.drawText(st.msg, 0, LINE * (hintLine + 1), width, 'left');
  }

  class Scene_AbsBackpack extends Scene_MenuBase {
    create() {
      super.create();
      this._actors = actorsWithPack();
      this._index = 0;
      this._mode = 'bag';   // 'bag' (carried units) or 'warehouse' (withdraw)
      this._cursor = 0;
      this._msg = '';
      this._rebuildWindows();
    }

    _currentActor() {
      return this._actors[this._index] || null;
    }

    _rows() {
      return listRows(this._mode, this._currentActor());
    }

    _rebuildWindows() {
      if (this._gridWin) this._windowLayer.removeChild(this._gridWin);
      if (this._listWin) this._windowLayer.removeChild(this._listWin);

      const actor = this._currentActor();
      const d = actor ? dimsOf(actor) : null;
      const rows = this._rows();
      this._cursor = Math.min(this._cursor, Math.max(0, rows.length - 1));

      const gw = d ? d.w * CELL + PAD * 2 : PAD * 2 + 4 * CELL;
      const gh = d ? d.h * CELL + LINE + PAD * 2 : LINE + PAD * 2;
      const lw = 560 + PAD * 2;
      const lh = (Math.max(1, rows.length) + 5) * LINE + PAD * 2;
      // Centre the pair on the screen (top-aligned to the taller window)
      const GAP = 16;
      const totalW = gw + GAP + lw;
      const totalH = Math.max(gh, lh);
      const x0 = Math.floor((Graphics.boxWidth - totalW) / 2);
      const y0 = Math.floor((Graphics.boxHeight - totalH) / 2);

      this._gridWin = new Window_Base(new Rectangle(x0, y0, gw, gh));
      this._listWin = new Window_Base(new Rectangle(x0 + gw + GAP, y0, lw, lh));
      this.addWindow(this._gridWin);
      this.addWindow(this._listWin);
      drawGrid(this._gridWin, actor, d);
      drawList(this._listWin, {
        actor, index: this._index, count: this._actors.length,
        mode: this._mode, rows, cursor: this._cursor, msg: this._msg,
      });
      this._gridWin.open();
      this._listWin.open();
    }

    _toggleMode() {
      if (this._mode === 'bag') {
        if (!isBaseMap()) {
          this._msg = actionText(NOT_BASE, 'warehouse');
          SoundManager.playBuzzer();
          this._rebuildWindows();
          return;
        }
        this._mode = 'warehouse';
      } else {
        this._mode = 'bag';
      }
      this._cursor = 0;
      this._msg = '';
      SoundManager.playCursor();
      this._rebuildWindows();
    }

    _act() {
      const row = this._rows()[this._cursor];
      if (!row) {
        SoundManager.playBuzzer();
        return;
      }
      let code;
      if (this._mode === 'warehouse') {
        code = withdrawOne(row.k, row.i);
      } else {
        const actor = this._currentActor();
        code = actor ? useOne(actor, row.k, row.i) : NO_PACK;
      }
      this._msg = actionText(code, this._mode);
      if (code === OK) SoundManager.playUseItem();
      else SoundManager.playBuzzer();
      this._rebuildWindows();
    }

    update() {
      super.update();
      const rows = this._rows();
      if (rows.length > 0) {
        const dir = Input.isRepeated('down') ? 1 : (Input.isRepeated('up') ? -1 : 0);
        if (dir !== 0) {
          this._cursor = (this._cursor + dir + rows.length) % rows.length;
          SoundManager.playCursor();
          this._rebuildWindows();
        }
      }
      if (this._mode === 'bag' && this._actors.length > 1) {
        const step = Input.isRepeated('right') ? 1 : (Input.isRepeated('left') ? -1 : 0);
        if (step !== 0) {
          const n = this._actors.length;
          this._index = (this._index + step + n) % n;
          this._cursor = 0;
          SoundManager.playCursor();
          this._rebuildWindows();
        }
      }
      if (Input.isTriggered('pagedown')) this._toggleMode();
      if (Input.isTriggered('ok')) this._act();
      // ESC is 'absMenu' in ABS_Controls; 'cancel' covers other pads
      if (Input.isTriggered('cancel') || Input.isTriggered('absMenu') || TouchInput.isCancelled()) {
        SoundManager.playCancel();
        this.popScene();
      }
    }
  }

  // Field menu list (called by the Window_MenuCommand hook below).
  // Field maps: 아이템 is removed. Any backpack worn: MENU_LABEL is added.
  function applyMenuCommands(list) {
    const itemIdx = list.findIndex(c => c.symbol === 'item');
    const onBase = isBaseMap();
    if (!onBase && itemIdx >= 0) list.splice(itemIdx, 1);
    if (actorsWithPack().length === 0) return;
    const entry = { name: MENU_LABEL, symbol: 'backpack', enabled: true, ext: null };
    let pos;
    if (onBase) pos = itemIdx >= 0 ? itemIdx + 1 : list.length;
    else pos = itemIdx >= 0 ? itemIdx : 0;
    list.splice(pos, 0, entry);
  }

  // In combat the backpack does not open: it would stop the enemies mid-fight.
  // (The scene push itself already stops the map while the backpack is up.)
  function _inCombat() {
    if (ABS.AI?.isInCombat?.() === true) return true;
    const shots = ABS.Skill?.projectiles?.();
    return !!shots && shots.some(p => p.casterId !== 0);
  }

  // The backpack and the time skip panel are one tier, like the field menu:
  // only one of them is open at a time. That refusal is silent (as the field
  // menu's is); the combat refusal buzzes.
  function open() {
    if (ABS.TimeSkip?.isBusy?.() === true) return;
    if (_inCombat()) {
      SoundManager.playBuzzer();
      return;
    }
    SceneManager.push(Scene_AbsBackpack);
  }

  //===========================================================================
  // TEST KEYS (Scene_Map only)
  //===========================================================================
  // The open key also closes the backpack screen (opening it is a test key below)
  document.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    if (e.code !== KEY_OPEN) return;
    if (!(SceneManager._scene instanceof Scene_AbsBackpack)) return;
    SoundManager.playCancel();
    SceneManager._scene.popScene();
  });

  if (DEBUG_KEYS) {
    document.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      if (!(SceneManager._scene instanceof Scene_Map)) return;
      if ($gameMessage.isBusy()) return;
      if (e.code === KEY_PICKUP) {
        const r = pickup(TEST_KIND, TEST_ID, 1);
        console.log(`[ABS] Backpack pickup ${TEST_KIND}:${TEST_ID} -> ${resultText(r)}`);
        if (r === OK) SoundManager.playOk();
        else SoundManager.playBuzzer();
      } else if (e.code === KEY_DEPOSIT) {
        const n = depositAll();
        console.log(`[ABS] Backpack deposit -> ${n < 0 ? 'not a base map' : n + ' unit(s)'}`);
        if (n >= 0) SoundManager.playEquip();
        else SoundManager.playBuzzer();
      } else if (e.code === KEY_OPEN) {
        open();
      }
    });
  }

  return {
    OK, FULL, NO_PACK, TOO_BIG, NO_DATA, resultText,
    NOT_CARRIED, NOT_USABLE, NO_EFFECT, NOT_BASE, NO_STOCK, actionText,
    dimsOf, contentsOf, hasContents, carriedRows, totals, sizeOf,
    pickup, pickupPartial, depositAll, isBaseMap, isLockedSlot, actorsWithPack,
    useOne, withdrawOne, warehouseRows,
    applyMenuCommands, open,
    Scene: Scene_AbsBackpack,
  };

})();

//=============================================================================
// Plugin commands
//=============================================================================
(() => {
  const NAME = 'ABS_Backpack';

  function setVar(varId, value) {
    const id = Number(varId) || 0;
    if (id > 0) $gameVariables.setValue(id, value);
  }

  PluginManager.registerCommand(NAME, 'pickup', (args) => {
    const kind = args.kind || 'item';
    const id = Number(args.id) || 0;
    const qty = Math.max(1, Math.floor(Number(args.qty) || 1));
    let code, added;
    if (args.mode === 'partial') {
      ({ code, added } = ABS.Backpack.pickupPartial(kind, id, qty));
    } else {
      code = ABS.Backpack.pickup(kind, id, qty);
      added = code === ABS.Backpack.OK ? qty : 0;
    }
    setVar(args.resultVar, code);
    setVar(args.countVar, added);
  });

  PluginManager.registerCommand(NAME, 'deposit', (args) => {
    setVar(args.resultVar, ABS.Backpack.depositAll());
  });

  PluginManager.registerCommand(NAME, 'open', () => {
    ABS.Backpack.open();
  });

  PluginManager.registerCommand(NAME, 'total', (args) => {
    const t = ABS.Backpack.totals(args.kind || 'item', Number(args.id) || 0);
    setVar(args.warehouseVar, t.warehouse);
    setVar(args.carriedVar, t.carried);
  });
})();

//=============================================================================
// Equip lock: a backpack holding contents cannot be unequipped or swapped
//=============================================================================
(() => {
  const _Game_Actor_changeEquip = Game_Actor.prototype.changeEquip;
  Game_Actor.prototype.changeEquip = function (slotId, item) {
    if (ABS.Backpack.isLockedSlot(this, slotId, item)) {
      SoundManager.playBuzzer();
      return;
    }
    return _Game_Actor_changeEquip.call(this, slotId, item);
  };
})();

//=============================================================================
// Field menu: 아이템 is hidden on field maps. A worn backpack adds the
// MenuLabel command (ABS.Backpack.applyMenuCommands does the list work).
//=============================================================================
(() => {
  const _makeCommandList = Window_MenuCommand.prototype.makeCommandList;
  Window_MenuCommand.prototype.makeCommandList = function () {
    _makeCommandList.call(this);
    ABS.Backpack.applyMenuCommands(this._list);
  };

  const _createCommandWindow = Scene_Menu.prototype.createCommandWindow;
  Scene_Menu.prototype.createCommandWindow = function () {
    _createCommandWindow.call(this);
    this._commandWindow.setHandler('backpack', () => ABS.Backpack.open());
  };
})();

//=============================================================================
// Confirm load
//=============================================================================
console.log('[ABS] Backpack v1.0.0 loaded.');

