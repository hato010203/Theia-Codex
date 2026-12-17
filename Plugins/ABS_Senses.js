//=============================================================================
// ABS_Senses.js
//=============================================================================
/*:
 * @target MZ
 * @plugindesc [ABS] Senses — Perception layer. Sight, hearing, and the
 * unified canSense() API. Implements Laws of the World 001, 003, 004.
 * Depends on ABS_Core. Load after ABS_Core.js.
 * @author Claude (Anthropic AI)
 *
 * @help
 * ============================================================
 * ABS_Senses — Perception Layer
 * ============================================================
 *
 * This plugin implements the Laws of the World for perception.
 *
 * LAW 001: All entities possess perception (sight, hearing).
 * LAW 003: Information is local. Entities only react to what
 *          they can perceive.
 * LAW 004: Environment influences behavior. Light, terrain,
 *          and conditions modify perception.
 *
 * The key principle: AI never reads $gamePlayer.x/y directly.
 * It always goes through ABS.Senses.canSense(). This means
 * stealth, darkness, and environmental effects work uniformly
 * for ALL entities — the player included (LAW 002).
 *
 * ============================================================
 * SYSTEMS OWNED
 * ============================================================
 *
 * 1. SIGHT
 *    Cone-based visibility check. An observer can see a target
 *    if ALL of the following are true:
 *      a) Target is within sightRange tiles (Euclidean)
 *      b) Target is within sightAngle/2 of the observer's
 *         current facing direction
 *      c) Environmental light level is sufficient
 *    Sight is symmetric in capability but not in direction —
 *    two entities facing opposite directions have different
 *    cones but the same range.
 *
 * 2. HEARING (STUB)
 *    Reserved for future implementation. Currently returns
 *    false always. The API is fully defined so ABS_AI.js can
 *    already call canSense(obs, tgt, 'hearing') without
 *    modification when hearing is implemented later.
 *
 *    Planned: sound events propagate from sources (attack,
 *    dash landing, footsteps) with a radius and decay. Walls
 *    attenuate sound but don't block it completely.
 *
 * 3. ENVIRONMENT MODIFIERS
 *    LAW 004: World conditions affect perception.
 *    Currently supported:
 *      - Light level (0.0 dark → 1.0 full light)
 *        Reduces effective sight range: range * lightLevel
 *      - Terrain type (future: dense foliage reduces sight)
 *    Set via: ABS.Senses.setLightLevel(value)
 *    Emits: 'senses:lightChanged' (level)
 *
 * 4. SENSE PROFILE REGISTRY
 *    Each entity type has a sense profile defining its
 *    perceptual capabilities. Registered by AI or content
 *    plugins, queried by canSense().
 *
 *    Default profile (used if none registered):
 *      sightRange:  10 tiles
 *      sightAngle:  120 degrees
 *      hearingRange: 5 tiles  (stub, unused until hearing impl)
 *
 *    Register a custom profile:
 *      ABS.Senses.registerProfile('bat', {
 *        sightRange:   3,
 *        sightAngle:   60,
 *        hearingRange: 15,
 *      });
 *    Then assign it via notetag on the enemy event:
 *      <senseProfile: bat>
 *
 * 5. DEBUG VISUALIZATION
 *    When ABS.Senses.debugVisible = true, each entity with a
 *    sense profile renders its sight cone in Spriteset_Map.
 *    Cone color reflects current awareness:
 *      Yellow  = idle (not perceiving target)
 *      Orange  = alerted
 *      Red     = actively perceiving target
 *    Toggle: ABS.Senses.debugVisible = true/false
 *
 * ============================================================
 * NOTETAGS — ENEMY EVENTS (comment blocks)
 * ============================================================
 *   <sightRange: N>      Override sight range in tiles
 *   <sightAngle: N>      Override sight cone in degrees
 *   <senseProfile: key>  Use a registered sense profile
 *
 * ============================================================
 * PRIMARY API
 * ============================================================
 *
 *   ABS.Senses.canSense(observer, target, type)
 *     The main query. Returns true if observer can perceive
 *     target via the given sense type ('sight'|'hearing').
 *     observer and target are Game_Character instances
 *     (Game_Event, Game_Player, or Game_Actor).
 *
 *   ABS.Senses.getSightProfile(event)
 *     Returns the effective {sightRange, sightAngle} for an
 *     event, reading from notetags then falling back to the
 *     registered profile then the default.
 *
 *   ABS.Senses.setLightLevel(value)
 *     Set the global light level (0.0 – 1.0).
 *     Affects all sight range calculations.
 *
 *   ABS.Senses.registerProfile(key, profile)
 *     Register a named sense profile for use with the
 *     <senseProfile: key> notetag.
 *
 * ============================================================
 * EVENTS EMITTED (ABS.emit)
 * ============================================================
 *   'senses:perceived'    (observer, target, type)
 *       Fired when canSense transitions from false → true.
 *       Use for "!" alerts in AI.
 *   'senses:lost'         (observer, target, type)
 *       Fired when canSense transitions from true → false.
 *       Use for "..." lost-target in AI.
 *   'senses:lightChanged' (level)
 *       Fired when the global light level changes.
 * ============================================================
 */

'use strict';

if (typeof ABS === 'undefined') {
  throw new Error('ABS_Senses.js requires ABS_Core.js to be loaded first.');
}

ABS.registerPlugin('ABS_Senses', '1.0.0', ['ABS_Core']);

//=============================================================================
// ABS.Senses namespace
//=============================================================================
ABS.Senses = (() => {

  //===========================================================================
  // CONSTANTS
  //===========================================================================
  const DEFAULT_SIGHT_RANGE   = 10;   // tiles
  const DEFAULT_SIGHT_ANGLE   = 120;  // degrees (total cone width)
  const DEFAULT_HEARING_RANGE = 5;    // tiles (stub — unused until hearing impl)
  const MIN_LIGHT_LEVEL       = 0.0;
  const MAX_LIGHT_LEVEL       = 1.0;

  //===========================================================================
  // ENVIRONMENT STATE
  //===========================================================================
  // Global world conditions that modify perception per LAW 004.
  // These are intentionally simple for now — a full lighting system
  // (region-based, time-of-day, torch radius) is a later content feature.

  let _lightLevel = MAX_LIGHT_LEVEL; // 1.0 = full light, 0.0 = pitch dark

  function setLightLevel(value) {
    const clamped = ABS.Math2.clamp(value, MIN_LIGHT_LEVEL, MAX_LIGHT_LEVEL);
    if (clamped === _lightLevel) return;
    _lightLevel = clamped;
    ABS.emit('senses:lightChanged', _lightLevel);
  }

  function getLightLevel() {
    return _lightLevel;
  }

  //===========================================================================
  // SENSE PROFILE REGISTRY
  //===========================================================================
  // Named profiles for reusable sense configurations.
  // Entities reference them via the <senseProfile: key> notetag.

  const _profiles = new Map();

  const DEFAULT_PROFILE = Object.freeze({
    sightRange:   DEFAULT_SIGHT_RANGE,
    sightAngle:   DEFAULT_SIGHT_ANGLE,
    hearingRange: DEFAULT_HEARING_RANGE,
  });

  function registerProfile(key, profile) {
    _profiles.set(key.toLowerCase(), Object.assign({}, DEFAULT_PROFILE, profile));
  }

  function getProfile(key) {
    if (!key) return DEFAULT_PROFILE;
    return _profiles.get(key.toLowerCase()) ?? DEFAULT_PROFILE;
  }

  //===========================================================================
  // SENSE PROFILE FOR AN EVENT
  //===========================================================================
  // Resolve the effective sense profile for a given Game_Event.
  // Priority: per-event notetags > registered profile > default.

  function getSightProfile(event) {
    if (!event) return { sightRange: DEFAULT_SIGHT_RANGE, sightAngle: DEFAULT_SIGHT_ANGLE };

    // Read named profile first
    const profileKey = ABS.Notetag.fromComments(event, 'senseProfile', null, 'string');
    const base = getProfile(profileKey);

    // Per-event overrides (notetags in the event's comment block)
    const range = ABS.Notetag.fromComments(
      event, 'sightRange', base.sightRange, 'number'
    );
    const angle = ABS.Notetag.fromComments(
      event, 'sightAngle', base.sightAngle, 'number'
    );

    return { sightRange: range, sightAngle: angle };
  }

  //===========================================================================
  // SECTION 1 — SIGHT
  //===========================================================================

  /**
   * Check if `observer` can see `target` with their current sight profile.
   *
   * Three conditions must ALL be true:
   *   1. Target is within effective sight range (base range × light level)
   *   2. Target is within the observer's facing cone (sightAngle)
   *   3. Light level > 0 (pitch darkness = completely blind)
   *
   * @param {Game_Character} observer
   * @param {Game_Character} target
   * @param {Object} profile  — { sightRange, sightAngle }
   * @returns {boolean}
   */
  function checkSight(observer, target, profile) {
    // Pitch darkness: no sight at all
    if (_lightLevel <= 0) return false;

    // Effective range shrinks with light level (LAW 004)
    const effectiveRange = profile.sightRange * _lightLevel;

    // 1. Distance check (Euclidean for smooth cone edges)
    const dist = ABS.Math2.euclideanDist(
      observer.x, observer.y,
      target.x,   target.y
    );
    if (dist > effectiveRange) return false;

    // 2. Angle check — is target within the observer's facing cone?
    const facingAngle = ABS.dirToAngle(observer.direction());
    const toTargetAngle = ABS.Math2.angleTo(
      observer.x, observer.y,
      target.x,   target.y
    );
    const halfAngleRad = ABS.Math2.degToRad(profile.sightAngle / 2);

    if (!ABS.Math2.isWithinArc(facingAngle, halfAngleRad, toTargetAngle)) {
      return false;
    }

    return true;
  }

  //===========================================================================
  // SECTION 2 — HEARING (STUB)
  //===========================================================================
  // API is fully defined so ABS_AI can already call it.
  // Always returns false until the full hearing system is implemented.
  //
  // Future implementation notes:
  //   - Sound events are emitted by Battle (attack swing, dash land, etc.)
  //   - Each event has a source position and initial radius
  //   - Hearing check: is observer within the sound's current radius?
  //   - Walls attenuate (reduce radius) but don't block completely
  //   - Terrain type (stone vs grass) affects footstep noise

  function checkHearing(observer, target, profile) { // eslint-disable-line no-unused-vars
    // STUB: hearing not yet implemented
    // When implemented, this will check if any active sound event
    // from `target` is within the observer's hearingRange.
    return false;
  }

  //===========================================================================
  // SECTION 3 — PERCEPTION STATE TRACKING
  //===========================================================================
  // Track previous canSense results per (observerId, targetId, type) so we
  // can emit 'senses:perceived' and 'senses:lost' on transitions.
  // Key format: 'eventId:targetId:type'

  const _prevState = new Map();

  function _makeKey(observer, target, type) {
    const obsId   = observer.eventId?.() ?? 'player';
    const tgtId   = target.eventId?.()   ?? 'player';
    return `${obsId}:${tgtId}:${type}`;
  }

  function _trackTransition(key, nowPerceiving, observer, target, type) {
    const was = _prevState.get(key) ?? false;
    _prevState.set(key, nowPerceiving);

    if (!was && nowPerceiving) {
      ABS.emit('senses:perceived', observer, target, type);
    } else if (was && !nowPerceiving) {
      ABS.emit('senses:lost', observer, target, type);
    }
  }

  //===========================================================================
  // SECTION 4 — UNIFIED canSense API
  //===========================================================================

  /**
   * The primary perception query. Called by AI and stealth systems.
   *
   * ABS_AI never reads $gamePlayer.x/y directly — it always asks:
   *   "Can this enemy sense the player right now?"
   *
   * @param {Game_Character} observer  — the sensing entity (usually an enemy event)
   * @param {Game_Character} target    — the entity being sensed (usually $gamePlayer)
   * @param {'sight'|'hearing'} type  — which sense to use
   * @param {Object} [profileOverride] — optional profile override (skips notetag lookup)
   * @returns {boolean}
   */
  function canSense(observer, target, type = 'sight', profileOverride) {
    if (!observer || !target) return false;

    let result = false;

    switch (type) {
      case 'sight': {
        const profile = profileOverride ?? getSightProfile(observer);
        result = checkSight(observer, target, profile);
        break;
      }
      case 'hearing': {
        const profile = profileOverride ?? getSightProfile(observer);
        result = checkHearing(observer, target, profile);
        break;
      }
      default:
        ABS.Debug.warn('Senses', `Unknown sense type: "${type}"`);
        return false;
    }

    // Track transitions and emit events
    const key = _makeKey(observer, target, type);
    _trackTransition(key, result, observer, target, type);

    return result;
  }

  //===========================================================================
  // SECTION 5 — DEBUG VISUALIZATION
  //===========================================================================
  // Renders sight cones as canvas arc-fills on Spriteset_Map.
  // Each cone is redrawn when the observer's direction or state changes.
  // Color: yellow=idle, orange=alert/perceived, red=lost/transition.

  let debugVisible = false;

  // Called from Spriteset_Map.update when debugVisible is true
  function updateDebugCones(spriteset) {
    if (!$gameMap || !spriteset._characterSprites) return;

    if (!spriteset._absSenseConeSprites) {
      spriteset._absSenseConeSprites = new Map(); // eventId → Sprite
    }

    const activeIds = new Set();
    const tw = $gameMap.tileWidth();
    const th = $gameMap.tileHeight();

    for (const event of $gameMap.events()) {
      // Only draw for events that have sense profiles (tagged enemies)
      const profile = getSightProfile(event);
      if (!profile) continue;

      // Skip events that aren't tagged enemies
      const hasTag = ABS.Notetag.allComments(event).includes('<enemy:') ||
                     ABS.Notetag.allComments(event).includes('<sightRange:') ||
                     ABS.Notetag.allComments(event).includes('<senseProfile:');
      if (!hasTag) continue;

      activeIds.add(event.eventId());

      const r = profile.sightRange * tw;
      const coneW = r * 2 + tw;
      const coneH = r * 2 + th;

      let coneSprite = spriteset._absSenseConeSprites.get(event.eventId());
      if (!coneSprite) {
        coneSprite = new Sprite(new Bitmap(coneW, coneH));
        coneSprite.anchor.x = 0.5;
        coneSprite.anchor.y = 0.5;
        spriteset._tilemap.addChild(coneSprite);
        spriteset._absSenseConeSprites.set(event.eventId(), coneSprite);
      }

      // Redraw the cone each frame (direction changes)
      const bmp = coneSprite.bitmap;
      bmp.clear();
      const ctx = bmp.context;
      const cx = coneW / 2;
      const cy = coneH / 2;

      // Facing direction as angle
      const facingAngle = ABS.dirToAngle(event.direction());
      const halfAngle = ABS.Math2.degToRad(profile.sightAngle / 2);
      const startAngle = facingAngle - halfAngle;
      const endAngle   = facingAngle + halfAngle;

      // Adjust range for current light level
      const effectiveR = r * _lightLevel;

      // Determine cone color by perception state
      const canSeePly = canSense(event, $gamePlayer, 'sight', profile);
      const fillColor  = canSeePly
        ? 'rgba(255, 60, 60, 0.22)'   // red: actively seeing player
        : 'rgba(255, 220, 0, 0.12)';  // yellow: idle
      const lineColor  = canSeePly
        ? 'rgba(255, 60, 60, 0.7)'
        : 'rgba(255, 220, 0, 0.45)';

      // Draw light-level-reduced range as a dimmer outer ring
      if (_lightLevel < MAX_LIGHT_LEVEL) {
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.arc(cx, cy, r, startAngle, endAngle);
        ctx.closePath();
        ctx.fillStyle = 'rgba(100, 100, 100, 0.06)';
        ctx.fill();
        ctx.restore();
      }

      // Draw effective cone (light-reduced)
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, Math.max(1, effectiveR), startAngle, endAngle);
      ctx.closePath();
      ctx.fillStyle = fillColor;
      ctx.fill();
      ctx.strokeStyle = lineColor;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();

      bmp.baseTexture.update();

      // Position centered on the event's sprite
      const evSpr = spriteset._characterSprites.find(s => s._character === event);
      if (evSpr) {
        coneSprite.x = evSpr.x;
        coneSprite.y = evSpr.y - th / 2;
      }
    }

    // Remove sprites for events no longer on the map
    for (const [id, spr] of spriteset._absSenseConeSprites) {
      if (!activeIds.has(id)) {
        spriteset._tilemap.removeChild(spr);
        spriteset._absSenseConeSprites.delete(id);
      }
    }
  }

  //===========================================================================
  // SECTION 6 — SPRITESET_MAP HOOK
  //===========================================================================
  // Append debug cone rendering to Spriteset_Map.update.
  // Only active when ABS.Senses.debugVisible === true.

  const _Spriteset_Map_update = Spriteset_Map.prototype.update;
  Spriteset_Map.prototype.update = function () {
    _Spriteset_Map_update.call(this);
    if (debugVisible) {
      updateDebugCones(this);
    } else if (this._absSenseConeSprites?.size > 0) {
      // Clean up cones when debug is turned off mid-session
      for (const [, spr] of this._absSenseConeSprites) {
        this._tilemap.removeChild(spr);
      }
      this._absSenseConeSprites.clear();
    }
  };

  //===========================================================================
  // SECTION 7 — MAP CLEANUP
  //===========================================================================
  // Clear perception state when the player transfers to a new map.
  // Prevents stale "was perceiving" flags from triggering spurious
  // 'senses:lost' events on a fresh map.

  ABS.on('map:transfer', () => {
    _prevState.clear();
  });

  //===========================================================================
  // PUBLIC API
  //===========================================================================
  return {
    // Primary query — used by ABS_AI and stealth systems
    canSense,

    // Profile management
    registerProfile,
    getProfile,
    getSightProfile,

    // Environment
    setLightLevel,
    getLightLevel,

    // Debug
    get debugVisible()      { return debugVisible; },
    set debugVisible(value) { debugVisible = value; },
    updateDebugCones,

    // Constants (readable by other plugins)
    DEFAULT_SIGHT_RANGE,
    DEFAULT_SIGHT_ANGLE,
    DEFAULT_HEARING_RANGE,
    DEFAULT_PROFILE,
  };

})();

//=============================================================================
// Confirm load
//=============================================================================
console.log('[ABS] Senses v1.0.0 loaded.');

