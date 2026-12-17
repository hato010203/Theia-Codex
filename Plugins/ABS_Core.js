//=============================================================================
// ABS_Core.js
//=============================================================================
/*:
 * @target MZ
 * @plugindesc [ABS] Core — Foundation for the entire Action Battle System.
 * Every other ABS plugin depends on this. Nothing depends on it.
 * Load this FIRST in the plugin list.
 * @author Claude (Anthropic AI)
 *
 * @help
 * ============================================================
 * ABS_Core — Foundation Layer
 * ============================================================
 *
 * This plugin provides three services that every other ABS
 * plugin relies on:
 *
 * 1. EVENT BUS
 *    A lightweight publish/subscribe system for decoupled
 *    cross-plugin communication. Plugins emit events and
 *    listen to events without importing each other.
 *
 *    Usage:
 *      ABS.on('eventName', callback);      // subscribe
 *      ABS.off('eventName', callback);     // unsubscribe
 *      ABS.emit('eventName', ...args);     // publish
 *
 *    Example — Battle emits, HUD listens:
 *      // In ABS_Battle.js:
 *      ABS.emit('break:triggered', event, data);
 *
 *      // In ABS_HUD.js:
 *      ABS.on('break:triggered', (event, data) => {
 *        playArmorCrackEffect(event);
 *      });
 *
 * 2. NOTETAG PARSER
 *    A shared, reusable notetag utility used by all plugins.
 *    Reads from actors, classes, enemies, weapons, armors,
 *    states, and event comment blocks.
 *
 *    Usage:
 *      ABS.Notetag.getNumber(obj, 'tagName', default)
 *      ABS.Notetag.getString(obj, 'tagName', default)
 *      ABS.Notetag.getBoolean(obj, 'tagName', default)
 *      ABS.Notetag.has(obj, 'tagName')
 *      ABS.Notetag.fromComments(event, 'tagName', default)
 *      ABS.Notetag.sumFromSources(actor, 'tagName', base, sign)
 *
 * 3. SAVE DATA BRIDGE
 *    A clean hook for ABS plugins to persist their runtime
 *    data across save/load cycles without conflicting.
 *
 *    Usage:
 *      ABS.Save.register('pluginKey', saveFunc, loadFunc);
 *
 * ============================================================
 * LAWS OF THE WORLD (Design Principles)
 * ============================================================
 * LAW 001: All entities possess perception (sight, hearing).
 * LAW 002: All entities exist within the same world rules.
 *          The player is not exempt.
 * LAW 003: Information is local. Entities react only to what
 *          they perceive.
 * LAW 004: Environment influences behavior. Light, sound,
 *          terrain, and conditions affect decisions.
 * ============================================================
 */

'use strict';

// Guard: prevent double-loading (check global scope, not the const itself)
if (typeof globalThis.ABS !== 'undefined') {
  throw new Error('ABS_Core.js is already loaded. Check your plugin list for duplicates.');
}

//=============================================================================
// ABS — Global Namespace
//=============================================================================
// The single global object that all ABS plugins attach to.
// Never pollute the global scope beyond this one name.
const ABS = (() => {

  //===========================================================================
  // 1. VERSION
  //===========================================================================
  const VERSION = '1.0.0';

  //===========================================================================
  // 2. EVENT BUS
  //===========================================================================
  // A lightweight publish/subscribe system. Plugins communicate through
  // events rather than direct references, keeping them decoupled.
  //
  // Naming convention for events:
  //   'domain:action'         e.g. 'break:triggered', 'stamina:depleted'
  //   'domain:action:detail'  e.g. 'ai:state:changed'
  //
  // All callbacks receive the arguments passed to emit().
  // Callbacks are called synchronously in the order they were registered.
  //===========================================================================
  const _listeners = new Map(); // eventName -> Set of callbacks

  const EventBus = {
    /**
     * Subscribe to an event.
     * @param {string} eventName
     * @param {Function} callback
     */
    on(eventName, callback) {
      if (!_listeners.has(eventName)) {
        _listeners.set(eventName, new Set());
      }
      _listeners.get(eventName).add(callback);
    },

    /**
     * Unsubscribe from an event.
     * @param {string} eventName
     * @param {Function} callback
     */
    off(eventName, callback) {
      if (_listeners.has(eventName)) {
        _listeners.get(eventName).delete(callback);
      }
    },

    /**
     * Publish an event. All registered callbacks are called
     * synchronously with the provided arguments.
     * @param {string} eventName
     * @param {...*} args
     */
    emit(eventName, ...args) {
      if (!_listeners.has(eventName)) return;
      for (const callback of _listeners.get(eventName)) {
        try {
          callback(...args);
        } catch (e) {
          console.error(`[ABS] Error in listener for "${eventName}":`, e);
        }
      }
    },

    /**
     * Subscribe to an event for one invocation only.
     * Automatically unsubscribes after the first call.
     * @param {string} eventName
     * @param {Function} callback
     */
    once(eventName, callback) {
      const wrapper = (...args) => {
        this.off(eventName, wrapper);
        callback(...args);
      };
      this.on(eventName, wrapper);
    },

    /**
     * Remove all listeners for a given event, or all events
     * if no eventName is provided. Use sparingly.
     * @param {string} [eventName]
     */
    clear(eventName) {
      if (eventName) {
        _listeners.delete(eventName);
      } else {
        _listeners.clear();
      }
    },

    /** @returns {string[]} List of all event names with active listeners */
    activeEvents() {
      return [..._listeners.keys()].filter(
        k => _listeners.get(k).size > 0
      );
    }
  };

  //===========================================================================
  // 3. NOTETAG PARSER
  //===========================================================================
  // Shared notetag utility. All ABS plugins use this instead of writing
  // their own regex parsers, ensuring consistent behavior.
  //
  // Supported tag formats:
  //   <tagName>               boolean presence tag
  //   <tagName: 42>           number
  //   <tagName: -15>          signed number
  //   <tagName: someText>     string
  //   <tagName: true>         boolean value
  //===========================================================================
  const Notetag = {
    /**
     * Read a numeric value from an object's note field.
     * @param {Object} obj - Database object with a .note property
     * @param {string} tagName
     * @param {number} defaultValue
     * @returns {number}
     */
    getNumber(obj, tagName, defaultValue = 0) {
      if (!obj || !obj.note) return defaultValue;
      const re = new RegExp(`<${tagName}:\\s*([+-]?\\d*\\.?\\d+)\\s*>`, 'i');
      const m = obj.note.match(re);
      return m ? Number(m[1]) : defaultValue;
    },

    /**
     * Read a string value from an object's note field.
     * @param {Object} obj
     * @param {string} tagName
     * @param {string} defaultValue
     * @returns {string}
     */
    getString(obj, tagName, defaultValue = '') {
      if (!obj || !obj.note) return defaultValue;
      const re = new RegExp(`<${tagName}:\\s*(.+?)\\s*>`, 'i');
      const m = obj.note.match(re);
      return m ? m[1].trim() : defaultValue;
    },

    /**
     * Check if a boolean tag is present (e.g. <tagName>).
     * Also handles <tagName: true/false>.
     * @param {Object} obj
     * @param {string} tagName
     * @param {boolean} defaultValue
     * @returns {boolean}
     */
    getBoolean(obj, tagName, defaultValue = false) {
      if (!obj || !obj.note) return defaultValue;
      // <tagName: true> or <tagName: false>
      const reValued = new RegExp(`<${tagName}:\\s*(true|false)\\s*>`, 'i');
      const mValued = obj.note.match(reValued);
      if (mValued) return mValued[1].toLowerCase() === 'true';
      // <tagName> (presence = true)
      const rePresence = new RegExp(`<${tagName}>`, 'i');
      return rePresence.test(obj.note) ? true : defaultValue;
    },

    /**
     * Check if a tag is present in an object's note at all.
     * @param {Object} obj
     * @param {string} tagName
     * @returns {boolean}
     */
    has(obj, tagName) {
      if (!obj || !obj.note) return false;
      const re = new RegExp(`<${tagName}[:\\s>]`, 'i');
      return re.test(obj.note);
    },

    /**
     * Read a notetag from a map event's comment commands.
     * Searches ALL comment lines on the event's current page.
     * Returns the first match found.
     * @param {Game_Event} event
     * @param {string} tagName
     * @param {*} defaultValue
     * @param {'number'|'string'|'boolean'} type
     * @returns {*}
     */
    fromComments(event, tagName, defaultValue, type = 'string') {
      if (!event) return defaultValue;
      const page = event.page();
      if (!page) return defaultValue;

      let allComments = '';
      for (const cmd of page.list) {
        if (cmd.code === 108 || cmd.code === 408) {
          allComments += cmd.parameters[0] + '\n';
        }
      }

      // Build a temporary fake object to reuse the getXxx methods
      const fakeObj = { note: allComments };
      switch (type) {
        case 'number':  return this.getNumber(fakeObj, tagName, defaultValue);
        case 'boolean': return this.getBoolean(fakeObj, tagName, defaultValue);
        default:        return this.getString(fakeObj, tagName, defaultValue);
      }
    },

    /**
     * Read ALL comment lines from an event page into a single string.
     * Useful when a plugin needs to parse multiple tags at once.
     * @param {Game_Event} event
     * @returns {string}
     */
    allComments(event) {
      if (!event) return '';
      const page = event.page();
      if (!page) return '';
      return page.list
        .filter(cmd => cmd.code === 108 || cmd.code === 408)
        .map(cmd => cmd.parameters[0])
        .join('\n');
    },

    /**
     * Sum a notetag value across multiple sources (class, equips, states).
     * Used for additive stats like guardRate, guardMove, etc.
     *
     * @param {Game_Actor} actor
     * @param {string} tagName
     * @param {number} base     - Starting value before sources are applied
     * @param {number} sign     - +1 to add source values, -1 to subtract them
     * @returns {number}        - Result, clamped to >= 0
     */
    sumFromSources(actor, tagName, base, sign = 1) {
      if (!actor) return base;
      let total = base;

      const sources = [];
      if (actor.currentClass?.()) sources.push(actor.currentClass());
      if (actor.equips?.())       sources.push(...actor.equips().filter(Boolean));
      if (actor.states?.())       sources.push(...actor.states());

      for (const obj of sources) {
        const val = this.getNumber(obj, tagName, 0);
        if (val !== 0) total += sign * val;
      }
      return Math.max(0, total);
    }
  };

  //===========================================================================
  // 4. SAVE DATA BRIDGE
  //===========================================================================
  // Plugins register save/load handlers here. ABS_Core hooks into RPG Maker
  // MZ's save system once and delegates to all registered handlers, so
  // plugins never need to patch DataManager themselves.
  //
  // Each plugin gets its own namespace key in the save file.
  //
  // Usage:
  //   ABS.Save.register('ABS_Battle', () => myData, (data) => { restore(data); });
  //===========================================================================
  const _saveHandlers = new Map(); // pluginKey -> { save, load }

  const Save = {
    /**
     * Register a plugin's save/load handlers.
     * @param {string} key      - Unique key for this plugin's data namespace
     * @param {Function} saveFn - Called on save; must return a serializable object
     * @param {Function} loadFn - Called on load; receives the saved object
     */
    register(key, saveFn, loadFn) {
      if (_saveHandlers.has(key)) {
        console.warn(`[ABS] Save handler "${key}" is already registered. Overwriting.`);
      }
      _saveHandlers.set(key, { save: saveFn, load: loadFn });
    },

    /** @internal Called by DataManager hook on save */
    _collectAll() {
      const data = {};
      for (const [key, handler] of _saveHandlers) {
        try {
          data[key] = handler.save();
        } catch (e) {
          console.error(`[ABS] Error saving data for "${key}":`, e);
          data[key] = null;
        }
      }
      return data;
    },

    /** @internal Called by DataManager hook on load */
    _restoreAll(data) {
      if (!data) return;
      for (const [key, handler] of _saveHandlers) {
        try {
          if (data[key] !== undefined) {
            handler.load(data[key]);
          }
        } catch (e) {
          console.error(`[ABS] Error loading data for "${key}":`, e);
        }
      }
    }
  };

  //===========================================================================
  // 5. MATH UTILITIES
  //===========================================================================
  // Shared math helpers used across multiple plugins.
  //===========================================================================
  const Math2 = {
    /**
     * Clamp a value between min and max (inclusive).
     */
    clamp(value, min, max) {
      return Math.max(min, Math.min(max, value));
    },

    /**
     * Linear interpolation between a and b by t (0-1).
     */
    lerp(a, b, t) {
      return a + (b - a) * this.clamp(t, 0, 1);
    },

    /**
     * Manhattan distance between two tile positions.
     */
    manhattanDist(x1, y1, x2, y2) {
      return Math.abs(x2 - x1) + Math.abs(y2 - y1);
    },

    /**
     * Euclidean distance between two positions (pixel or tile).
     */
    euclideanDist(x1, y1, x2, y2) {
      const dx = x2 - x1, dy = y2 - y1;
      return Math.sqrt(dx * dx + dy * dy);
    },

    /**
     * Angle in radians from (x1, y1) to (x2, y2).
     * 0 = right, PI/2 = down (screen coordinates).
     */
    angleTo(x1, y1, x2, y2) {
      return Math.atan2(y2 - y1, x2 - x1);
    },

    /**
     * Convert RPG Maker direction (2/4/6/8) to a unit vector {x, y}.
     */
    dirToVector(dir) {
      switch (dir) {
        case 2: return { x: 0,  y: 1  }; // down
        case 4: return { x: -1, y: 0  }; // left
        case 6: return { x: 1,  y: 0  }; // right
        case 8: return { x: 0,  y: -1 }; // up
        default: return { x: 0, y: 0  };
      }
    },

    /**
     * Check if `angle` (radians) is within `halfSpan` radians of
     * `facingAngle`. Used for cone/arc detection checks.
     */
    isWithinArc(facingAngle, halfSpan, angle) {
      let diff = angle - facingAngle;
      // Normalize to [-PI, PI]
      while (diff >  Math.PI) diff -= 2 * Math.PI;
      while (diff < -Math.PI) diff += 2 * Math.PI;
      return Math.abs(diff) <= halfSpan;
    },

    /**
     * Convert degrees to radians.
     */
    degToRad(degrees) {
      return degrees * (Math.PI / 180);
    }
  };

  //===========================================================================
  // 6. FRAME TIMER
  //===========================================================================
  // A simple countdown timer used by many systems (cooldowns, stagger
  // duration, status duration, etc.). Keeps the pattern consistent.
  //===========================================================================
  class FrameTimer {
    /**
     * @param {number} duration - Total frames for this timer
     * @param {boolean} autoStart - If true, timer starts immediately
     */
    constructor(duration = 0, autoStart = false) {
      this._duration = duration;
      this._remaining = autoStart ? duration : 0;
      this._active = autoStart;
    }

    /** Start or restart the timer with the given duration (or its original duration). */
    start(duration) {
      if (duration !== undefined) this._duration = duration;
      this._remaining = this._duration;
      this._active = true;
    }

    /** Advance the timer by one frame. Call once per update. */
    tick() {
      if (!this._active || this._remaining <= 0) return;
      this._remaining--;
      if (this._remaining <= 0) {
        this._remaining = 0;
        this._active = false;
      }
    }

    /** Force the timer to stop immediately. */
    stop() {
      this._remaining = 0;
      this._active = false;
    }

    /** @returns {boolean} true if timer is currently counting down */
    get active() { return this._active; }

    /** @returns {boolean} true if timer has expired (was started and hit 0) */
    get expired() { return !this._active && this._duration > 0 && this._remaining <= 0; }

    /** @returns {number} frames remaining */
    get remaining() { return this._remaining; }

    /** @returns {number} 0.0 to 1.0 — progress through the timer (1 = just started, 0 = done) */
    get progress() {
      return this._duration > 0 ? this._remaining / this._duration : 0;
    }
  }

  //===========================================================================
  // 7. DEBUG UTILITIES
  //===========================================================================
  const Debug = {
    /** Master debug flag. Other plugins check this before logging. */
    enabled: false,

    log(tag, ...args) {
      if (this.enabled) console.log(`[ABS:${tag}]`, ...args);
    },

    warn(tag, ...args) {
      console.warn(`[ABS:${tag}]`, ...args);
    },

    error(tag, ...args) {
      console.error(`[ABS:${tag}]`, ...args);
    }
  };

  //===========================================================================
  // 8. RPG MAKER MZ HOOKS
  //===========================================================================

  // --- Save/Load integration ---
  const _DataManager_makeSaveContents = DataManager.makeSaveContents;
  DataManager.makeSaveContents = function () {
    const contents = _DataManager_makeSaveContents.call(this);
    contents.absData = Save._collectAll();
    return contents;
  };

  const _DataManager_extractSaveContents = DataManager.extractSaveContents;
  DataManager.extractSaveContents = function (contents) {
    _DataManager_extractSaveContents.call(this, contents);
    Save._restoreAll(contents.absData);
  };

  // --- Map transfer: clear per-map runtime data ---
  // Emits 'map:transfer' so plugins can reset map-scoped state
  // (e.g. enemy HP, projectile lists) when the player changes maps.
  const _Scene_Map_create = Scene_Map.prototype.create;
  Scene_Map.prototype.create = function () {
    _Scene_Map_create.call(this);
    ABS.emit('map:created');
  };

  const _Game_Player_performTransfer = Game_Player.prototype.performTransfer;
  Game_Player.prototype.performTransfer = function () {
    _Game_Player_performTransfer.call(this);
    ABS.emit('map:transfer', $gamePlayer.newMapId?.() ?? $gameMap.mapId());
  };

  // --- Scene change events ---
  const _SceneManager_goto = SceneManager.goto;
  SceneManager.goto = function (sceneClass) {
    ABS.emit('scene:change', sceneClass);
    _SceneManager_goto.call(this, sceneClass);
  };

  //===========================================================================
  // 9. PUBLIC API
  //===========================================================================
  return {
    VERSION,

    // Master active flag. Set to false to temporarily suspend ABS input
    // handling and restore default RPG Maker behaviour (e.g. in town
    // scenes, cutscenes, or minigames that don't use the ABS).
    // Checked by ABS_Controls.processMapTouch and other guards.
    active: true,

    // Event bus (exposed at top level for convenience)
    on:   EventBus.on.bind(EventBus),
    off:  EventBus.off.bind(EventBus),
    emit: EventBus.emit.bind(EventBus),
    once: EventBus.once.bind(EventBus),

    // Sub-namespaces
    EventBus,
    Notetag,
    Save,
    Math2,
    FrameTimer,
    Debug,

    /**
     * Utility: safely get the ABS enemy data stored on $gameMap.
     * Centralised here so every plugin reads from the same location.
     * Individual plugins populate this; Core just provides the accessor.
     * @param {number} eventId
     * @returns {Object|null}
     */
    getEnemyData(eventId) {
      if (!$gameMap?._absEnemyData) return null;
      return $gameMap._absEnemyData[eventId] ?? null;
    },

    /**
     * Utility: get the leading actor (player character).
     * Returns null if party is empty (shouldn't happen in normal gameplay).
     * @returns {Game_Actor|null}
     */
    getLeader() {
      return $gameParty?.leader() ?? null;
    },

    /**
     * Utility: convert an RPG Maker facing direction (2/4/6/8) to the
     * facing angle in radians used by the Senses system.
     * @param {number} dir
     * @returns {number} angle in radians
     */
    dirToAngle(dir) {
      switch (dir) {
        case 2: return  Math.PI / 2; // down
        case 4: return  Math.PI;     // left
        case 6: return  0;           // right
        case 8: return -Math.PI / 2; // up
        default: return 0;
      }
    },

    /**
     * Register a plugin with the ABS system.
     * Currently logs the registration; future versions may enforce
     * dependency order or provide plugin metadata queries.
     * @param {string} pluginName
     * @param {string} version
     * @param {string[]} [dependencies]
     */
    registerPlugin(pluginName, version, dependencies = []) {
      console.log(`[ABS] Plugin registered: ${pluginName} v${version}` +
        (dependencies.length ? ` (requires: ${dependencies.join(', ')})` : ''));
      // Future: check dependencies are loaded
    }
  };

})();

//=============================================================================
// Confirm load
//=============================================================================
console.log(`[ABS] Core v${ABS.VERSION} loaded.`);

