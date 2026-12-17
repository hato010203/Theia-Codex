//=============================================================================
// ABS_AnimationResolver.js
//=============================================================================
/*:
 * @target MZ
 * @plugindesc [ABS] Animation Resolver — resolves Combat Profile + optional
 * BodyType/Learned Skills into a cached Animation Profile (which animation
 * assets to actually play). Presentation ONLY — no combat mechanics live
 * here. Depends on ABS_Core, ABS_CombatResolver.
 * @author Claude (Anthropic AI)
 *
 * @help
 * ============================================================
 * ABS_AnimationResolver — Presentation Layer
 * ============================================================
 *
 * Consumes Combat Profile (from ABS_CombatResolver) plus two OPTIONAL,
 * decoupled inputs — BodyType and Learned Skills — to decide which
 * animation asset set a character should actually display. Neither
 * input is owned or managed here; this plugin does not implement a
 * Race/Gender/Body system or a skill-tree/progression system. Both
 * are pure extension points: whoever eventually builds those systems
 * calls getAnimationProfile(actor, { bodyType, learnedSkills }) with
 * their own values. Until then, sensible defaults keep everything
 * working exactly as if every character uses the Common animation set.
 *
 * ============================================================
 * INPUTS
 * ============================================================
 *   bodyType       optional string, defaults to DEFAULT_BODY_TYPE ('default')
 *                  Not used in resolution logic yet — echoed in the
 *                  output and available for registerAnimationSet() to
 *                  filter on once more than one body type exists.
 *
 *   learnedSkills  optional string[] of flat tags, defaults to []
 *                  e.g. ['FENCER_CORE_TIER_3']. Compared against each
 *                  registered candidate's requiredTag.
 *
 * ============================================================
 * REGISTERING DEDICATED ANIMATION SETS
 * ============================================================
 *   registerAnimationSet({
 *     combatStyle:  'FENCER',
 *     tier:          3,
 *     requiredTag:  'FENCER_CORE_TIER_3',
 *     assetSetKey:  'FENCER_TIER3',
 *     bodyType:     'any',        // optional, defaults to 'any' (matches all)
 *   })
 *
 *   Multiple tiers can be registered for the same combatStyle. At
 *   resolve time, ALL registered candidates for the actor's current
 *   combatStyle (and matching bodyType) are considered together; the
 *   HIGHEST tier the actor actually qualifies for (i.e. learnedSkills
 *   contains that candidate's requiredTag) wins. This is fully
 *   deterministic — candidates are sorted by tier (descending), with
 *   requiredTag as an alphabetical tiebreaker, BEFORE any qualification
 *   check runs. The result never depends on registration order.
 *
 *   If nothing registered for this combatStyle qualifies (or nothing
 *   is registered at all), resolution falls back to the Common asset
 *   set automatically — this is the ONLY fallback destination; there
 *   is no secondary "almost Common" tier.
 *
 * ============================================================
 * OUTPUT — AnimationProfile
 * ============================================================
 *   {
 *     bodyType:     string,  // echoed from input
 *     animationSet: string,  // 'COMMON' or a registered assetSetKey
 *     readyPose:    string,  // getPoseName(animationSet, 'READY')
 *     walkPose:     string,  // getPoseName(animationSet, 'WALK')
 *     attackPose:   string,  // getPoseName(animationSet, 'ATTACK')
 *     guardPose:    string,  // getPoseName(animationSet, 'GUARD')
 *     socketLayout: string,  // getPoseName(animationSet, 'SOCKET')
 *   }
 *
 *   All five pose-like fields are produced by the single getPoseName()
 *   helper — never assembled ad-hoc elsewhere in this file. socketLayout
 *   is derived independently from animationSet (not from the other
 *   poses, not from EquipmentManager) specifically so it can be given
 *   its own resolution strategy later without touching pose logic.
 *
 * ============================================================
 * CACHING
 * ============================================================
 *   Cached per actor, keyed by (combatStyle, bodyType, canonical
 *   learnedSkills). learnedSkills is de-duplicated and sorted before
 *   building the key, so ['A','B'] and ['B','A'] are the same cache
 *   entry — skill order carries no meaning. Rebuilds automatically
 *   whenever Combat Profile's combatStyle changes, or bodyType/
 *   learnedSkills differ from the previous call.
 *
 * ============================================================
 * EVENTS EMITTED (ABS.emit)
 * ============================================================
 *   'animation:profileChanged' (actor, newProfile)
 * ============================================================
 */

'use strict';

if (typeof ABS === 'undefined') {
  throw new Error('ABS_AnimationResolver.js requires ABS_Core.js to be loaded first.');
}
if (!ABS.CombatResolver) {
  throw new Error('ABS_AnimationResolver.js requires ABS_CombatResolver.js to be loaded first.');
}

ABS.registerPlugin('ABS_AnimationResolver', '1.0.0', ['ABS_Core', 'ABS_CombatResolver']);

//=============================================================================
// ABS.AnimationResolver namespace
//=============================================================================
ABS.AnimationResolver = (() => {

  //===========================================================================
  // CONSTANTS
  //===========================================================================
  const DEFAULT_BODY_TYPE = 'default';
  const ANY_BODY_TYPE     = 'any';   // wildcard: registration matches every bodyType
  const COMMON_ASSET_SET  = 'COMMON';

  //===========================================================================
  // ANIMATION SET REGISTRY
  //===========================================================================
  // Array of { combatStyle, tier, requiredTag, assetSetKey, bodyType }.
  // Deliberately a flat array, not a Map keyed by combatStyle alone —
  // multiple tiers legitimately coexist per style, and resolution needs
  // to consider all of them together at query time.
  let _registry = [];

  /**
   * Register a dedicated animation set for a (combatStyle, tier) pair.
   * @param {Object} config
   * @param {string} config.combatStyle
   * @param {number} config.tier         — higher = higher priority
   * @param {string} config.requiredTag  — must appear in learnedSkills to qualify
   * @param {string} config.assetSetKey  — the resolved animationSet value
   * @param {string} [config.bodyType]   — defaults to ANY_BODY_TYPE (matches all)
   */
  function registerAnimationSet(config) {
    _registry.push({
      combatStyle: config.combatStyle,
      tier:        config.tier ?? 0,
      requiredTag: config.requiredTag,
      assetSetKey: config.assetSetKey,
      bodyType:    config.bodyType ?? ANY_BODY_TYPE,
    });
    ABS.Debug.log('AnimationResolver',
      `Registered: ${config.combatStyle} tier=${config.tier} -> ${config.assetSetKey}`);
  }

  /** Clear the entire registry (rarely needed — mainly for tests). */
  function clearRegistry() {
    _registry = [];
  }

  //===========================================================================
  // RESOLUTION
  //===========================================================================

  /**
   * Find every registered candidate for a given combatStyle whose
   * bodyType matches (or is registered as ANY_BODY_TYPE).
   */
  function _findCandidates(combatStyle, bodyType) {
    return _registry.filter(entry =>
      entry.combatStyle === combatStyle &&
      (entry.bodyType === ANY_BODY_TYPE || entry.bodyType === bodyType)
    );
  }

  /**
   * Deterministically order candidates: tier descending (highest
   * priority first), with requiredTag alphabetical as a tiebreaker for
   * same-tier entries. This ordering is computed fresh every call and
   * never depends on registration order.
   */
  function _sortCandidates(candidates) {
    return [...candidates].sort((a, b) => {
      if (b.tier !== a.tier) return b.tier - a.tier;
      return a.requiredTag.localeCompare(b.requiredTag);
    });
  }

  /**
   * Resolve the actual assetSetKey for a given combatStyle/bodyType/
   * learnedSkills combination. Returns COMMON_ASSET_SET if nothing
   * registered qualifies.
   * @param {string} combatStyle
   * @param {string} bodyType
   * @param {string[]} learnedSkills
   * @returns {string}
   */
  function resolveAssetSetKey(combatStyle, bodyType, learnedSkills) {
    const candidates = _sortCandidates(_findCandidates(combatStyle, bodyType));

    for (const candidate of candidates) {
      if (learnedSkills.includes(candidate.requiredTag)) {
        return candidate.assetSetKey;
      }
    }

    return COMMON_ASSET_SET;
  }

  //===========================================================================
  // POSE NAMING — single source of truth
  //===========================================================================

  /**
   * The ONLY place pose-like strings are assembled. Every field in
   * AnimationProfile that follows the "asset set + pose type" pattern
   * goes through this function — nothing constructs these inline
   * elsewhere in the file.
   * @param {string} assetSet
   * @param {string} poseType — e.g. 'READY', 'WALK', 'ATTACK', 'GUARD', 'SOCKET'
   * @returns {string}
   */
  function getPoseName(assetSet, poseType) {
    return `${assetSet}_${poseType}`;
  }

  //===========================================================================
  // CACHE KEY CANONICALIZATION
  //===========================================================================

  /**
   * De-duplicate and sort a skills array so element order never affects
   * the resulting key. ['A','B'] and ['B','A'] canonicalize identically.
   * @param {string[]} learnedSkills
   * @returns {string[]}
   */
  function _canonicalizeSkills(learnedSkills) {
    return [...new Set(learnedSkills)].sort();
  }

  //===========================================================================
  // ANIMATION PROFILE — cached
  //===========================================================================
  const _profileCache = new Map(); // actorId -> { key, profile }

  function _buildCacheKey(combatStyle, bodyType, learnedSkills) {
    const canonical = _canonicalizeSkills(learnedSkills).join(',');
    return `${combatStyle}__${bodyType}__${canonical}`;
  }

  function _buildAnimationProfile(combatStyle, bodyType, learnedSkills) {
    const assetSet = resolveAssetSetKey(combatStyle, bodyType, learnedSkills);

    return {
      bodyType:     bodyType,
      animationSet: assetSet,
      readyPose:    getPoseName(assetSet, 'READY'),
      walkPose:     getPoseName(assetSet, 'WALK'),
      attackPose:   getPoseName(assetSet, 'ATTACK'),
      guardPose:    getPoseName(assetSet, 'GUARD'),
      // Independently derived call (not built from the other poses,
      // not touching EquipmentManager) — free to gain its own
      // resolution strategy later without disturbing pose logic above.
      socketLayout: getPoseName(assetSet, 'SOCKET'),
    };
  }

  /**
   * Get the actor's current Animation Profile. Cached; rebuilds when
   * Combat Profile's combatStyle, bodyType, or learnedSkills change.
   * @param {Game_Actor} actor
   * @param {Object} [extras]
   * @param {string} [extras.bodyType]        — defaults to DEFAULT_BODY_TYPE
   * @param {string[]} [extras.learnedSkills] — defaults to []
   * @returns {Object} AnimationProfile
   */
  function getAnimationProfile(actor, extras = {}) {
    if (!actor || typeof actor.actorId !== 'function') return null;

    const bodyType      = extras.bodyType ?? DEFAULT_BODY_TYPE;
    const learnedSkills = extras.learnedSkills ?? [];

    const combatProfile = ABS.CombatResolver.getCombatProfile(actor);
    const combatStyle    = combatProfile?.combatStyle ?? 'UNKNOWN';

    const key    = _buildCacheKey(combatStyle, bodyType, learnedSkills);
    const cached = _profileCache.get(actor.actorId());

    if (cached && cached.key === key) return cached.profile;

    const profile = _buildAnimationProfile(combatStyle, bodyType, learnedSkills);
    _profileCache.set(actor.actorId(), { key, profile });

    ABS.emit('animation:profileChanged', actor, profile);
    return profile;
  }

  /**
   * Force-clear the cached profile for an actor.
   * @param {Game_Actor} actor
   */
  function invalidate(actor) {
    if (!actor || typeof actor.actorId !== 'function') return;
    _profileCache.delete(actor.actorId());
  }

  /** Clear the entire profile cache (e.g. on new game / load). */
  function clearAll() {
    _profileCache.clear();
  }

  //===========================================================================
  // DEBUG — full-pipeline verification
  //===========================================================================
  // Added specifically for in-engine architecture verification (not a
  // gameplay feature). Loaded last in the equipment pipeline, so it can
  // safely reference every earlier stage without any load-order risk.
  // Call from the browser console during actual play:
  //   ABS.AnimationResolver.debugPipeline()                  // party leader
  //   ABS.AnimationResolver.debugPipeline($gameActors.actor(2))
  //
  // Prints the raw equip slots, then each pipeline stage's resolved
  // output in order, so a mismatch between what you SEE on screen and
  // what the pipeline COMPUTED is immediately visible.

  function debugPipeline(actor) {
    const target = actor ?? $gameParty?.leader?.();
    if (!target) {
      console.log('[ABS Pipeline] No actor available (party empty?).');
      return;
    }

    console.group(`[ABS Pipeline] Actor #${target.actorId?.()} — ${target.name?.() ?? '?'}`);

    // Stage 0: raw slots (ground truth, bypasses everything)
    const rawEquips = target.equips?.() ?? [];
    console.log('Raw equips() slots:', rawEquips.map(i => i ? `${i.name} (id ${i.id})` : 'empty'));

    // Stage 1: EquipmentManager
    if (ABS.EquipmentManager) {
      const em = ABS.EquipmentManager;
      console.group('EquipmentManager');
      console.log('Right Hand:',    em.getRightHand(target)?.name ?? '(empty)');
      console.log('Left Hand:',     em.getLeftHand(target)?.name  ?? '(empty)');
      console.log('Dominant Hand:', em.getDominantHand(target));
      console.log('Primary Hand:',  em.getPrimaryHand(target)?.name ?? '(empty)',
        `(side: ${em.getPrimaryHandSide(target)})`);
      console.log('Support Hand:',  em.getSupportHand(target)?.name ?? '(empty)',
        `(side: ${em.getSupportHandSide(target)})`);
      console.groupEnd();
    } else {
      console.warn('ABS.EquipmentManager not loaded — check plugin order.');
    }

    // Stage 2: Grip (lives in ABS.Character)
    if (ABS.Character) {
      console.group('Grip (ABS.Character)');
      console.log('Grip Type:', ABS.Character.getGripType(target));
      const data = ABS.Character.getActorData?.(target);
      console.log('twoHandGripRequested (raw state):', data?.twoHandGripRequested);
      console.groupEnd();
    } else {
      console.warn('ABS.Character not loaded — check plugin order.');
    }

    // Stage 3: Combat Profile
    if (ABS.CombatResolver) {
      const profile = ABS.CombatResolver.getCombatProfile(target);
      console.group('Combat Profile');
      console.log(profile);
      console.groupEnd();
    } else {
      console.warn('ABS.CombatResolver not loaded — check plugin order.');
    }

    // Stage 4: Animation Profile (default bodyType/no learnedSkills unless
    // you pass extras yourself — no external body/skill system connected yet)
    const animProfile = getAnimationProfile(target);
    console.group('Animation Profile (default bodyType, no learnedSkills)');
    console.log(animProfile);
    console.groupEnd();

    // Stage 5: SpriteLayer cache state, if available
    if (typeof SpriteLayer !== 'undefined') {
      console.group('SpriteLayer');
      console.log('Cache key for this actor:', SpriteLayer._buildKey(target));
      console.log('Cached composite exists:', SpriteLayer.getCached(target) !== null);
      console.groupEnd();
    } else {
      console.log('SpriteLayer: not loaded in this scene/session.');
    }

    console.groupEnd();
  }

  //===========================================================================
  // PUBLIC API
  //===========================================================================
  return {
    registerAnimationSet,
    clearRegistry,
    resolveAssetSetKey,
    getPoseName,
    getAnimationProfile,
    invalidate,
    clearAll,
    debugPipeline,

    DEFAULT_BODY_TYPE,
    ANY_BODY_TYPE,
    COMMON_ASSET_SET,
  };

})();

//=============================================================================
// Confirm load
//=============================================================================
console.log('[ABS] AnimationResolver v1.0.0 loaded.');

