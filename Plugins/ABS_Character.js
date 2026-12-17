//=============================================================================
// ABS_Character.js
//=============================================================================
/*:
 * @target MZ
 * @plugindesc [ABS] Character — Stats, Armor Points, Status States, OverDrive.
 * Depends on ABS_Core. Load after ABS_Core.js.
 * @author Claude (Anthropic AI)
 *
 * @help
 * ============================================================
 * ABS_Character — Character Layer
 * ============================================================
 *
 * This plugin defines what a character IS in the ABS system.
 * It owns runtime data for every entity that participates in
 * combat: player characters, companions, and enemies.
 *
 * ============================================================
 * SYSTEMS OWNED
 * ============================================================
 *
 * 1. CHARACTER REGISTRY
 *    Runtime data containers for actors and enemy events.
 *    Accessed via ABS.Character.getActor(actorId) and
 *    ABS.Character.getEnemy(eventId).
 *
 * 2. ARMOR POINTS (AP)
 *    A secondary resource representing physical protection.
 *    - Player characters: AP = 0 by default. Armor equipment
 *      provides AP via <armorPoint: N> notetag.
 *    - Enemies: AP defined in event notetag <ap: N>
 *    - When AP reaches 0: BREAK state triggers (DEF -50%,
 *      full loss of control for BREAK_DURATION frames)
 *    - AP resets to max when BREAK state ends
 *    - Guard reduces incoming AP damage (configurable)
 *    - Some attacks have <breakBonus: N> (flat AP damage add)
 *    - Some attacks have <guardBreak> (ignores Guard AP reduction)
 *
 * 3. STATUS STATE REGISTRY
 *    Manages persistent combat conditions on any character.
 *    Built-in states: STAGGERED, BREAK, OVERDRIVE_ACTIVE
 *    Custom states: defined by other plugins via
 *    ABS.Character.registerStatus(id, definition)
 *
 *    Each status has:
 *      - id: unique string key
 *      - duration: frames it lasts (0 = permanent until removed)
 *      - onApply(target): called when status is first applied
 *      - onTick(target): called every frame while active
 *      - onExpire(target): called when status ends naturally
 *      - onRemove(target): called when status is force-removed
 *      - stackable: bool — can multiple instances coexist?
 *      - resistStat: string — which resistance stat reduces duration
 *
 * 4. OVERDRIVE GAUGE
 *    Per-character gauge (0 to OD_MAX) that builds during
 *    combat and is spent on signature OverDrive abilities.
 *    - Fills from: dealing damage, taking damage, Just Guard,
 *      critical hits, Break triggers
 *    - Activated by: R key (handled in ABS_Controls)
 *    - Blocked by: BREAK, STAGGERED, any incapacitating status
 *
 * ============================================================
 * NOTETAGS — ACTORS / CLASSES
 * ============================================================
 *   <resistBreak: N>    Reduces Break status duration by N%
 *                       (e.g. 50 = half duration)
 *   <odMax: N>          Override OverDrive gauge maximum
 *   <odGainRate: N>     Multiplier on all OD gain (%, default 100)
 *
 * ============================================================
 * NOTETAGS — WEAPONS
 * ============================================================
 *   <weaponType: slash|pierce|blunt>  Identity tag
 *   <breakBonus: N>     Flat bonus AP damage added to all attacks
 *   <guardBreak>        This weapon's AP damage ignores Guard reduction
 *   <critBonus: N>      Extra OD gain on critical hits (%)
 *
 * ============================================================
 * NOTETAGS — ARMORS
 * ============================================================
 *   <armorPoint: N>     Provides N AP to the wearer
 *   <guardMove: N>      Subtracts N from Guard movement% (default 50)
 *   <guardRate: N>      Adds N to Guard damage reduction% (default 15)
 *   <guardApReduction: N>  Bonus AP damage reduction while Guarding (%)
 *
 * ============================================================
 * NOTETAGS — ENEMIES (Enemies database note)
 * ============================================================
 *   <ap: N>             Enemy's max Armor Points (from its database entry)
 *   <odValue: N>        OD gauge fill given to the PLAYER when this
 *                       enemy is hit or defeated (event comment, for now)
 *
 * ============================================================
 * EVENTS EMITTED (ABS.emit)
 * ============================================================
 *   'character:apChanged'    (entity, current, max)
 *   'character:break'        (entity)        — AP hit 0
 *   'character:breakEnd'     (entity)        — Break state expired
 *   'character:statusApply'  (entity, statusId)
 *   'character:statusExpire' (entity, statusId)
 *   'character:odChanged'    (actorId, current, max)
 *   'character:odReady'      (actorId)       — gauge just hit max
 *   'character:staminaChanged' (actorId, current, max)
 * ============================================================
 */

'use strict';

// Dependency check
if (typeof ABS === 'undefined') {
  throw new Error('ABS_Character.js requires ABS_Core.js to be loaded first.');
}
if (!ABS.EquipmentManager) {
  throw new Error('ABS_Character.js requires ABS_EquipmentManager.js to be loaded first.');
}

ABS.registerPlugin('ABS_Character', '1.0.0', ['ABS_Core', 'ABS_EquipmentManager']);

//=============================================================================
// ABS.Character namespace
//=============================================================================
ABS.Character = (() => {

  //===========================================================================
  // CONSTANTS
  //===========================================================================
  const BREAK_DURATION_DEFAULT = 180; // frames (~3s at 60fps)
  const OD_MAX_DEFAULT         = 1000;
  const OD_GAIN_DAMAGE_DEALT   = 5;   // OD per 1 HP damage dealt
  const OD_GAIN_DAMAGE_TAKEN   = 8;   // OD per 1 HP damage taken
  const OD_GAIN_JUST_GUARD     = 150; // OD on a successful Just Guard
  const OD_GAIN_CRITICAL        = 100; // OD on a critical hit
  const OD_GAIN_BREAK_TRIGGER  = 200; // OD when Break is triggered on enemy

  // Stamina
  const STAMINA_MAX_DEFAULT       = 150;
  const STAMINA_REGEN_PER_SEC     = 10;   // regen rate (per second)
  const STAMINA_REGEN_PER_FRAME   = STAMINA_REGEN_PER_SEC / 60;
  const STAMINA_COST_ATTACK       = 15;   // per attack swing
  const STAMINA_COST_SHIFT_DASH   = 30;   // per second while Shift-dashing
  const STAMINA_COST_GUARD_PRESS  = 10;   // once, on guard activation
  const STAMINA_COST_GUARD_MOVE   = 5;    // per second while moving in Guard

  //===========================================================================
  // STATUS DEFINITION REGISTRY
  //===========================================================================
  // Built-in and plugin-registered status effect definitions.
  // Definition shape:
  // {
  //   id: string,
  //   label: string,            — display name
  //   duration: number,         — frames; 0 = permanent
  //   resistStat: string|null,  — notetag name that reduces duration %
  //   stackable: boolean,
  //   onApply:  (entity) => void,
  //   onTick:   (entity) => void,
  //   onExpire: (entity) => void,
  //   onRemove: (entity) => void,
  //   blocksActions: boolean,   — prevents attack/skill/overdrive
  //   blocksMovement: boolean,  — prevents movement
  // }
  const _statusDefs = new Map();

  // Register a status definition. Call this from any plugin.
  function registerStatus(definition) {
    const defaults = {
      label:          definition.id,
      duration:       0,
      resistStat:     null,
      stackable:      false,
      onApply:        () => {},
      onTick:         () => {},
      onExpire:       () => {},
      onRemove:       () => {},
      blocksActions:  false,
      blocksMovement: false,
    };
    _statusDefs.set(definition.id, Object.assign({}, defaults, definition));
  }

  // Built-in: STAGGERED
  registerStatus({
    id:             'STAGGERED',
    label:          'Staggered',
    duration:       60,
    resistStat:     null,
    stackable:      false,
    blocksActions:  true,
    blocksMovement: true,
    onApply(entity) {
      ABS.emit('character:statusApply', entity, 'STAGGERED');
    },
    onExpire(entity) {
      ABS.emit('character:statusExpire', entity, 'STAGGERED');
    },
    onRemove(entity) {
      ABS.emit('character:statusExpire', entity, 'STAGGERED');
    },
  });

  // Built-in: BREAK
  registerStatus({
    id:             'BREAK',
    label:          'Break',
    duration:       BREAK_DURATION_DEFAULT,
    resistStat:     'resistBreak',
    stackable:      false,
    blocksActions:  true,
    blocksMovement: true,
    onApply(entity) {
      ABS.emit('character:break', entity);
      ABS.emit('character:statusApply', entity, 'BREAK');
    },
    onExpire(entity) {
      // Reset AP to full on Break end
      entity.ap = entity.maxAp;
      ABS.emit('character:apChanged', entity, entity.ap, entity.maxAp);
      ABS.emit('character:breakEnd', entity);
      ABS.emit('character:statusExpire', entity, 'BREAK');
    },
    onRemove(entity) {
      entity.ap = entity.maxAp;
      ABS.emit('character:apChanged', entity, entity.ap, entity.maxAp);
      ABS.emit('character:breakEnd', entity);
      ABS.emit('character:statusExpire', entity, 'BREAK');
    },
  });

  //===========================================================================
  // ENTITY DATA — shared shape for both actor runtime data and enemy data
  //===========================================================================
  // An "entity" in this system is a runtime data object attached to either
  // a Game_Actor (for player/companion) or a Game_Event (for enemies).
  // Both share the same status/AP/OD interface so combat code is uniform.
  //
  // Entity shape:
  // {
  //   type: 'actor' | 'enemy',
  //   id:   actorId | eventId,
  //   ap:   number,        — current Armor Points
  //   maxAp: number,       — max Armor Points
  //   statuses: Map<statusId, { timer: FrameTimer, stacks: number }>,
  // }
  //
  // Actors additionally have:
  // {
  //   od:    number,       — current OverDrive gauge
  //   maxOd: number,       — max OverDrive gauge
  // }

  //===========================================================================
  // ACTOR RUNTIME DATA
  //===========================================================================
  // Keyed by actorId. Created lazily on first access.
  const _actorData = new Map();

  function _buildActorData(actor) {
    const maxAp = _calcActorMaxAp(actor);
    const maxOd = ABS.Notetag.getNumber(actor.actor(), 'odMax', OD_MAX_DEFAULT);
    const maxSt = ABS.Notetag.getNumber(actor.actor(), 'staminaMax', STAMINA_MAX_DEFAULT);

    return {
      type:      'actor',
      id:        actor.actorId(),
      ap:        maxAp,
      maxAp:     maxAp,
      od:        0,
      maxOd:     maxOd,
      stamina:   maxSt,
      maxStamina: maxSt,
      statuses:  new Map(),

      // Grip state — raw player input. Only meaningful when Support
      // Hand is empty AND the Primary weapon allows two-hand grip.
      // See requestTwoHandGrip() / getGripType() below.
      twoHandGripRequested: false,
    };
  }

  // Calculate an actor's max AP from their equipped armors.
  // AP = 0 base (unarmored). Each armor's <armorPoint: N> notetag adds N.
  function _calcActorMaxAp(actor) {
    let total = 0;
    for (const equip of actor.equips()) {
      if (!equip) continue;
      total += ABS.Notetag.getNumber(equip, 'armorPoint', 0);
    }
    return total;
  }

  function getActorData(actor) {
    if (!actor) return null;
    const id = actor.actorId();
    if (!_actorData.has(id)) {
      _actorData.set(id, _buildActorData(actor));
    }
    return _actorData.get(id);
  }

  // Recalculate max AP (call when equipment changes).
  function refreshActorAp(actor) {
    const data = getActorData(actor);
    if (!data) return;
    const newMax = _calcActorMaxAp(actor);
    data.maxAp = newMax;
    data.ap = ABS.Math2.clamp(data.ap, 0, newMax);
    ABS.emit('character:apChanged', data, data.ap, data.maxAp);
  }

  //===========================================================================
  // ENEMY RUNTIME DATA
  //===========================================================================
  // Stored on $gameMap._absCharData (separate from the older _absEnemyData).
  // The old _absEnemyData in MyABS.js is referenced by ABS.getEnemyData()
  // in Core for compatibility; new plugins use getEnemyCharData().

  function getEnemyCharData(eventId) {
    if (!$gameMap) return null;
    if (!$gameMap._absCharData) $gameMap._absCharData = {};
    if (!$gameMap._absCharData[eventId]) {
      $gameMap._absCharData[eventId] = _buildEnemyCharData(eventId);
    }
    return $gameMap._absCharData[eventId];
  }

  function _buildEnemyCharData(eventId) {
    // Enemy AP is on the enemy's database entry (note), not on the event
    const dbId = ABS.AI ? ABS.AI.enemyIdOf(eventId) : 0;
    const dbEnemy = dbId && $dataEnemies ? $dataEnemies[dbId] : null;
    const maxAp = dbEnemy ? ABS.Notetag.getNumber(dbEnemy, 'ap', 0) : 0;

    return {
      type:     'enemy',
      id:       eventId,
      ap:       maxAp,
      maxAp:    maxAp,
      statuses: new Map(),
    };
  }

  //===========================================================================
  // STATUS MANAGEMENT
  //===========================================================================
  // Applies, ticks, and removes status effects on any entity.
  // Both actor and enemy data objects use the same interface.

  /**
   * Apply a status to an entity.
   * @param {Object} entity    — actor or enemy char data
   * @param {string} statusId
   * @param {number} [durationOverride]  — override the definition's duration
   * @param {Game_Actor|null} [actor]    — pass actor for resistance calculation
   */
  function applyStatus(entity, statusId, durationOverride, actor) {
    const def = _statusDefs.get(statusId);
    if (!def) {
      ABS.Debug.warn('Character', `Unknown status: "${statusId}"`);
      return;
    }

    // If not stackable and already active, refresh duration only
    if (entity.statuses.has(statusId) && !def.stackable) {
      const existing = entity.statuses.get(statusId);
      const dur = _calcDuration(def, durationOverride, actor);
      if (dur > 0) existing.timer.start(dur);
      return;
    }

    const dur = _calcDuration(def, durationOverride, actor);
    const timer = new ABS.FrameTimer(dur, dur > 0);

    entity.statuses.set(statusId, {
      timer,
      stacks: 1,
      def,
    });

    def.onApply(entity);
  }

  /**
   * Calculate final duration for a status, applying resistance.
   */
  function _calcDuration(def, override, actor) {
    let dur = override !== undefined ? override : def.duration;
    if (dur <= 0) return 0; // permanent

    if (def.resistStat && actor) {
      const resistPct = ABS.Notetag.sumFromSources(actor, def.resistStat, 0, 1);
      dur = Math.max(1, Math.round(dur * (1 - resistPct / 100)));
    }
    return dur;
  }

  /**
   * Force-remove a status immediately (triggers onRemove, not onExpire).
   */
  function removeStatus(entity, statusId) {
    const entry = entity.statuses.get(statusId);
    if (!entry) return;
    entity.statuses.delete(statusId);
    entry.def.onRemove(entity);
  }

  /**
   * Check if an entity currently has a status.
   */
  function hasStatus(entity, statusId) {
    return entity?.statuses?.has(statusId) ?? false;
  }

  /**
   * Check if an entity is incapacitated (blocks actions).
   */
  function isIncapacitated(entity) {
    if (!entity?.statuses) return false;
    for (const [, entry] of entity.statuses) {
      if (entry.def.blocksActions) return true;
    }
    return false;
  }

  /**
   * Check if an entity's movement is blocked by any status.
   */
  function isMovementBlocked(entity) {
    if (!entity?.statuses) return false;
    for (const [, entry] of entity.statuses) {
      if (entry.def.blocksMovement) return true;
    }
    return false;
  }

  /**
   * Tick all active statuses on an entity.
   * Call once per frame per entity.
   */
  function tickStatuses(entity) {
    if (!entity?.statuses) return;
    for (const [statusId, entry] of entity.statuses) {
      entry.def.onTick(entity);
      if (entry.timer.active) {
        entry.timer.tick();
        if (entry.timer.expired) {
          entity.statuses.delete(statusId);
          entry.def.onExpire(entity);
        }
      }
    }
  }

  //===========================================================================
  // ARMOR POINTS — DAMAGE AND BREAK
  //===========================================================================

  /**
   * Deal AP damage to an entity.
   *
   * @param {Object} entity          — char data (actor or enemy)
   * @param {number} amount          — raw AP damage before reductions
   * @param {Object} [opts]
   * @param {boolean} [opts.guardActive]      — is the target currently guarding?
   * @param {number}  [opts.guardApReduction] — % AP reduction from guard (0-100)
   * @param {boolean} [opts.guardBreak]       — if true, ignore guard AP reduction
   * @param {number}  [opts.breakBonus]       — flat AP damage added
   * @param {Game_Actor} [opts.targetActor]   — for resistance lookup on BREAK
   *
   * @returns {number} actual AP damage dealt
   */
  function dealApDamage(entity, amount, opts = {}) {
    if (!entity || hasStatus(entity, 'BREAK')) return 0;

    let dmg = amount + (opts.breakBonus ?? 0);

    // Guard AP reduction (unless guardBreak)
    if (opts.guardActive && !opts.guardBreak) {
      const reduction = opts.guardApReduction ?? 50; // default 50%
      dmg = Math.max(0, Math.round(dmg * (1 - reduction / 100)));
    }

    if (dmg <= 0) return 0;

    entity.ap = Math.max(0, entity.ap - dmg);
    ABS.emit('character:apChanged', entity, entity.ap, entity.maxAp);

    // Break trigger
    if (entity.ap <= 0) {
      applyStatus(entity, 'BREAK', undefined, opts.targetActor ?? null);
      // Fill OD gauge for the attacker if provided
      if (opts.attackerActorData) {
        gainOd(opts.attackerActorData, OD_GAIN_BREAK_TRIGGER);
      }
    }

    return dmg;
  }

  //===========================================================================
  // OVERDRIVE GAUGE
  //===========================================================================

  /**
   * Add OD gauge progress to an actor entity.
   * Respects the actor's odGainRate modifier.
   *
   * @param {Object} actorData   — actor char data (must have od/maxOd)
   * @param {number} amount      — base OD to add
   * @param {Game_Actor} [actor] — for odGainRate notetag lookup
   */
  function gainOd(actorData, amount, actor) {
    if (!actorData || actorData.type !== 'actor') return;
    if (isIncapacitated(actorData)) return;

    let gain = amount;
    if (actor) {
      const rate = ABS.Notetag.sumFromSources(actor, 'odGainRate', 100, 1);
      gain = Math.round(gain * rate / 100);
    }

    const wasReady = actorData.od >= actorData.maxOd;
    actorData.od = ABS.Math2.clamp(actorData.od + gain, 0, actorData.maxOd);
    ABS.emit('character:odChanged', actorData.id, actorData.od, actorData.maxOd);

    if (!wasReady && actorData.od >= actorData.maxOd) {
      ABS.emit('character:odReady', actorData.id);
    }
  }

  /**
   * Spend the full OD gauge (called on OverDrive activation).
   * Returns false if the gauge isn't full or the actor is incapacitated.
   *
   * @param {Object} actorData
   * @returns {boolean} true if OD was spent successfully
   */
  function spendOd(actorData) {
    if (!actorData || actorData.type !== 'actor') return false;
    if (actorData.od < actorData.maxOd) return false;
    if (isIncapacitated(actorData)) return false;

    actorData.od = 0;
    ABS.emit('character:odChanged', actorData.id, 0, actorData.maxOd);
    return true;
  }

  /**
   * @returns {boolean} true if the actor's OD gauge is full and ready
   */
  function isOdReady(actorData) {
    return actorData?.od >= actorData?.maxOd;
  }

  //===========================================================================
  // WEAPON IDENTITY HELPERS
  //===========================================================================
  // Read weapon type and combat stats from equipped weapons.

  /**
   * Get the actor's primary weapon type tag. Reads the item in the
   * Primary (dominant) hand via EquipmentManager — NOT actor.weapons()[0],
   * which silently returns the wrong hand's item whenever the other hand
   * is empty.
   * @param {Game_Actor} actor
   * @returns {'slash'|'pierce'|'blunt'|'none'}
   */
  function getWeaponType(actor) {
    const weapon = ABS.EquipmentManager.getPrimaryHand(actor);
    if (!weapon) return 'none';
    return ABS.Notetag.getString(weapon, 'weaponType', 'slash').toLowerCase();
  }

  /**
   * Get the flat Break Bonus from the actor's Primary hand weapon.
   * @param {Game_Actor} actor
   * @returns {number}
   */
  function getBreakBonus(actor) {
    const weapon = ABS.EquipmentManager.getPrimaryHand(actor);
    if (!weapon) return 0;
    return ABS.Notetag.getNumber(weapon, 'breakBonus', 0);
  }

  /**
   * Check if the actor's Primary hand weapon has the Guard Break property.
   * @param {Game_Actor} actor
   * @returns {boolean}
   */
  function hasGuardBreak(actor) {
    const weapon = ABS.EquipmentManager.getPrimaryHand(actor);
    if (!weapon) return false;
    return ABS.Notetag.getBoolean(weapon, 'guardBreak', false);
  }

  //===========================================================================
  // GRIP SYSTEM
  //===========================================================================
  // Grip is character state, not weapon state (Equipment_system.md §4).
  // A one-handed-capable weapon may be gripped with one hand or two,
  // depending on how the player chooses to hold it — that choice lives
  // here, not on the weapon.
  //
  // Weapon notetags (physical/gameplay properties, independent of each
  // other — Size never implies TwoHandedRequired):
  //   <weaponSize: small|medium|large>   physical property, flavor/future
  //   <weaponWeight: N>
  //   <allowOneHand>                     presence tag; default true unless
  //                                       <twoHandedRequired> is present
  //   <allowTwoHand>                     presence tag; default false unless
  //                                       <twoHandedRequired> is present
  //   <twoHandedRequired>                forces two-hand grip; equip is
  //                                       REFUSED (not auto-unequipped) if
  //                                       the other hand is occupied

  /**
   * @param {Game_Item} weapon
   * @returns {'small'|'medium'|'large'}
   */
  function getWeaponSize(weapon) {
    if (!weapon) return 'medium';
    const size = ABS.Notetag.getString(weapon, 'weaponSize', 'medium').toLowerCase();
    return (size === 'small' || size === 'large') ? size : 'medium';
  }

  /**
   * @param {Game_Item} weapon
   * @returns {number}
   */
  function getWeaponWeight(weapon) {
    return ABS.Notetag.getNumber(weapon, 'weaponWeight', 0);
  }

  /**
   * @param {Game_Item} weapon
   * @returns {boolean}
   */
  function isTwoHandedRequired(weapon) {
    return ABS.Notetag.has(weapon, 'twoHandedRequired');
  }

  /**
   * @param {Game_Item} weapon
   * @returns {boolean}
   */
  function allowsOneHandGrip(weapon) {
    if (!weapon) return false;
    if (isTwoHandedRequired(weapon)) return false; // mandatory two-hand overrides
    return ABS.Notetag.getBoolean(weapon, 'allowOneHand', true);
  }

  /**
   * @param {Game_Item} weapon
   * @returns {boolean}
   */
  function allowsTwoHandGrip(weapon) {
    if (!weapon) return false;
    if (isTwoHandedRequired(weapon)) return true; // implied
    return ABS.Notetag.getBoolean(weapon, 'allowTwoHand', false);
  }

  /**
   * Raw player input: request (or release) two-hand grip on the Primary
   * weapon. Only takes effect when the Support Hand is empty and the
   * Primary weapon allows two-hand grip — the UI should hide/disable the
   * toggle outside those conditions, but this is defensively re-checked
   * here regardless of what the UI does.
   * @param {Game_Actor} actor
   * @param {boolean} wantsTwoHand
   * @returns {boolean} true if the request took effect
   */
  function requestTwoHandGrip(actor, wantsTwoHand) {
    const data = getActorData(actor);
    if (!data) return false;

    if (!wantsTwoHand) {
      data.twoHandGripRequested = false;
      return true;
    }

    const supportSide  = ABS.EquipmentManager.getSupportHandSide(actor);
    const supportEmpty = ABS.EquipmentManager.isHandEmpty(actor, supportSide);
    const primary       = ABS.EquipmentManager.getPrimaryHand(actor);

    if (!supportEmpty || !primary || !allowsTwoHandGrip(primary)) {
      return false; // conditions not met; no-op
    }

    data.twoHandGripRequested = true;
    return true;
  }

  /**
   * Resolve the actor's current grip type from equipment + grip request.
   * @param {Game_Actor} actor
   * @returns {'UNARMED'|'ONE_HAND'|'TWO_HAND'|'DUAL_WIELD'}
   */
  function getGripType(actor) {
    const right = ABS.EquipmentManager.getRightHand(actor);
    const left  = ABS.EquipmentManager.getLeftHand(actor);

    if (!right && !left) return 'UNARMED';
    if (right && left)   return 'DUAL_WIELD';

    // Exactly one hand occupied
    const primary = ABS.EquipmentManager.getPrimaryHand(actor);
    if (!primary) return 'UNARMED'; // defensive; shouldn't happen given the checks above

    if (isTwoHandedRequired(primary)) return 'TWO_HAND';

    const data = getActorData(actor);
    if (data?.twoHandGripRequested && allowsTwoHandGrip(primary)) return 'TWO_HAND';

    return 'ONE_HAND';
  }

  /**
   * Equip-time validation for <twoHandedRequired>. Checked from within
   * the changeEquip hook below, BEFORE the actual equip is applied.
   * Symmetric: refuses if the new item requires two hands and the other
   * hand is occupied, AND refuses if the other hand already holds a
   * two-handed-required weapon (which would have its own requirement
   * violated by filling the now-equipped slot).
   * Unequipping (item === null) is always allowed.
   * @param {Game_Actor} actor
   * @param {number} slotId
   * @param {Game_Item|null} item
   * @returns {boolean} true if this equip should be refused
   */
  function shouldRefuseEquip(actor, slotId, item) {
    if (!item) return false; // unequipping is always allowed

    const RIGHT = ABS.EquipmentManager.RIGHT_HAND_SLOT;
    const LEFT  = ABS.EquipmentManager.LEFT_HAND_SLOT;
    if (slotId !== RIGHT && slotId !== LEFT) return false; // not a hand socket

    const otherSlot = slotId === RIGHT ? LEFT : RIGHT;
    const otherItem = actor.equips()[otherSlot] ?? null;

    if (isTwoHandedRequired(item) && otherItem) return true;
    if (otherItem && isTwoHandedRequired(otherItem)) return true;

    return false;
  }

  //===========================================================================
  // OD GAIN HELPERS — called by ABS_Battle when combat events occur
  //===========================================================================

  function odOnDamageDealt(actorData, actor, hpDamage) {
    gainOd(actorData, Math.round(hpDamage * OD_GAIN_DAMAGE_DEALT / 10), actor);
  }

  function odOnDamageTaken(actorData, actor, hpDamage) {
    gainOd(actorData, Math.round(hpDamage * OD_GAIN_DAMAGE_TAKEN / 10), actor);
  }

  function odOnJustGuard(actorData, actor) {
    gainOd(actorData, OD_GAIN_JUST_GUARD, actor);
  }

  function odOnCritical(actorData, actor) {
    gainOd(actorData, OD_GAIN_CRITICAL, actor);
  }

  //===========================================================================
  // STAMINA
  //===========================================================================
  // Stamina is an actor-only resource (enemies do not have stamina).
  // It gates action frequency — consuming on attack, dash, and guard —
  // and regenerates automatically each frame.
  //
  // Stamina never BLOCKS actions in this design (it can reach 0 and
  // actions continue; it's a pacing/feedback resource). If hard gating
  // is desired, check stamina > cost before allowing the action.
  //
  // Notetags (actor/class):
  //   <staminaMax: N>   Override the default max stamina (default 150)

  /**
   * Consume stamina from an actor's data. Clamps to [0, max].
   * @param {Object} actorData
   * @param {number} amount
   * @returns {number} amount actually consumed
   */
  function consumeStamina(actorData, amount) {
    if (!actorData || actorData.type !== 'actor') return 0;
    const before = actorData.stamina;
    actorData.stamina = ABS.Math2.clamp(actorData.stamina - amount, 0, actorData.maxStamina);
    const consumed = before - actorData.stamina;
    if (consumed > 0) {
      ABS.emit('character:staminaChanged', actorData.id, actorData.stamina, actorData.maxStamina);
    }
    return consumed;
  }

  /**
   * Regenerate stamina by one frame's worth.
   * Call once per frame in update().
   * @param {Object} actorData
   */
  function regenStamina(actorData) {
    if (!actorData || actorData.type !== 'actor') return;
    if (actorData.stamina >= actorData.maxStamina) return;
    actorData.stamina = Math.min(
      actorData.maxStamina,
      actorData.stamina + STAMINA_REGEN_PER_FRAME
    );
    ABS.emit('character:staminaChanged', actorData.id, actorData.stamina, actorData.maxStamina);
  }

  /**
   * @returns {number} stamina ratio 0.0–1.0
   */
  function staminaRatio(actorData) {
    if (!actorData || actorData.maxStamina <= 0) return 1;
    return actorData.stamina / actorData.maxStamina;
  }

  //===========================================================================
  // STAMINA RESTORE
  //===========================================================================
  /**
   * Restore stamina (capped at max). Used by passive or refund effects.
   * @param {Object} actorData
   * @param {number} amount
   * @returns {number} stamina actually gained
   */
  function restoreStamina(actorData, amount) {
    if (!actorData || actorData.type !== 'actor' || amount <= 0) return 0;
    const before = actorData.stamina;
    actorData.stamina = ABS.Math2.clamp(actorData.stamina + amount, 0, actorData.maxStamina);
    const gained = actorData.stamina - before;
    if (gained > 0) {
      ABS.emit('character:staminaChanged', actorData.id, actorData.stamina, actorData.maxStamina);
    }
    return gained;
  }

  //===========================================================================
  // PER-FRAME UPDATE
  //===========================================================================
  // Call once per frame from Scene_Map.update (or ABS_Battle's update hook).
  // Ticks statuses for all active actor and enemy entities.

  function update() {
    // Tick actor statuses + regen stamina
    if ($gameParty) {
      for (const actor of $gameParty.allMembers()) {
        const data = getActorData(actor);
        if (data) {
          tickStatuses(data);
          regenStamina(data);
        }
      }
    }
    // Tick enemy statuses
    if ($gameMap?._absCharData) {
      for (const data of Object.values($gameMap._absCharData)) {
        if (data) tickStatuses(data);
      }
    }
  }

  //===========================================================================
  // SAVE / LOAD
  //===========================================================================
  ABS.Save.register(
    'ABS_Character',
    // Save: serialize what we need to persist
    () => {
      const actors = {};
      for (const [id, data] of _actorData) {
        actors[id] = {
          ap:         data.ap,
          maxAp:      data.maxAp,
          od:         data.od,
          maxOd:      data.maxOd,
          stamina:    data.stamina,
          maxStamina: data.maxStamina,
        };
      }
      return { actors };
    },
    // Load: restore
    (saved) => {
      if (!saved?.actors) return;
      for (const [id, saved_data] of Object.entries(saved.actors)) {
        const existing = _actorData.get(Number(id));
        if (existing) {
          existing.ap         = saved_data.ap         ?? existing.maxAp;
          existing.maxAp      = saved_data.maxAp       ?? existing.maxAp;
          existing.od         = saved_data.od          ?? 0;
          existing.maxOd      = saved_data.maxOd       ?? existing.maxOd;
          existing.stamina    = saved_data.stamina     ?? existing.maxStamina;
          existing.maxStamina = saved_data.maxStamina  ?? existing.maxStamina;
        }
      }
    }
  );

  //===========================================================================
  // MAP CLEANUP
  //===========================================================================
  // Clear enemy char data when moving to a new map.
  ABS.on('map:transfer', () => {
    if ($gameMap) $gameMap._absCharData = {};
  });

  //===========================================================================
  // EQUIPMENT CHANGE HOOK
  //===========================================================================
  // Recalculate actor AP when equipment changes (equip/unequip).
  // Also enforces the <twoHandedRequired> equip-time refusal rule BEFORE
  // the equip is applied — per design, a violating equip attempt is
  // refused outright, never auto-unequipping the other hand.
  //
  // Note: this check applies to changeEquip (the normal player-facing
  // equip action) but NOT forceChangeEquip, which is MZ's "just do it"
  // override path (e.g. scripted/event-driven equipment changes) and is
  // expected to bypass normal validation, matching vanilla convention.
  const _Game_Actor_changeEquip = Game_Actor.prototype.changeEquip;
  Game_Actor.prototype.changeEquip = function (slotId, item) {
    if (shouldRefuseEquip(this, slotId, item)) {
      ABS.emit('character:equipRefused', this, slotId, item, 'twoHandedRequired');
      return; // refused — original equip never runs, nothing changes
    }
    _Game_Actor_changeEquip.call(this, slotId, item);
    refreshActorAp(this);
  };

  const _Game_Actor_forceChangeEquip = Game_Actor.prototype.forceChangeEquip;
  Game_Actor.prototype.forceChangeEquip = function (slotId, item) {
    _Game_Actor_forceChangeEquip.call(this, slotId, item);
    refreshActorAp(this);
  };

  //===========================================================================
  // PUBLIC API
  //===========================================================================
  return {
    // Constants (readable by other plugins)
    BREAK_DURATION_DEFAULT,
    OD_MAX_DEFAULT,
    OD_GAIN_JUST_GUARD,
    OD_GAIN_CRITICAL,
    OD_GAIN_BREAK_TRIGGER,
    STAMINA_MAX_DEFAULT,
    STAMINA_COST_ATTACK,
    STAMINA_COST_SHIFT_DASH,
    STAMINA_COST_GUARD_PRESS,
    STAMINA_COST_GUARD_MOVE,

    // Status registry
    registerStatus,
    getStatusDef: (id) => _statusDefs.get(id) ?? null,
    allStatusDefs: () => [..._statusDefs.values()],

    // Actor data
    getActorData,
    refreshActorAp,

    // Enemy data
    getEnemyCharData,

    // Status management
    applyStatus,
    removeStatus,
    hasStatus,
    isIncapacitated,
    isMovementBlocked,
    tickStatuses,

    // Armor Points
    dealApDamage,

    // OverDrive
    gainOd,
    spendOd,
    isOdReady,
    odOnDamageDealt,
    odOnDamageTaken,
    odOnJustGuard,
    odOnCritical,

    // Stamina
    consumeStamina,
    restoreStamina,
    regenStamina,
    staminaRatio,
    STAMINA_MAX_DEFAULT,
    STAMINA_COST_ATTACK,
    STAMINA_COST_SHIFT_DASH,
    STAMINA_COST_GUARD_PRESS,
    STAMINA_COST_GUARD_MOVE,

    // Weapon identity
    getWeaponType,
    getBreakBonus,
    hasGuardBreak,

    // Grip system
    getWeaponSize,
    getWeaponWeight,
    isTwoHandedRequired,
    allowsOneHandGrip,
    allowsTwoHandGrip,
    requestTwoHandGrip,
    getGripType,
    shouldRefuseEquip,

    // Frame update
    update,
  };

})();

//=============================================================================
// Confirm load
//=============================================================================
console.log('[ABS] Character v1.0.0 loaded.');

