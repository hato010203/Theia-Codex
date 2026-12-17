//=============================================================================
// ABS_SpriteLayer.js
//=============================================================================
/*:
 * @target MZ
 * @plugindesc [ABS] Sprite Layer — Body animation + equipment overlay
 * architecture. Bitmap cache proof-of-concept.
 * Phase 1: Body + Weapon (SINGLE) + Shield (FRONT_BACK).
 * @author Claude (Anthropic AI)
 *
 * @help
 * ============================================================
 * ABS_SpriteLayer — Phase 1 Architecture Test
 * ============================================================
 *
 * DESIGN PHILOSOPHY
 *   The Body owns all animation.
 *   Equipment owns appearance only.
 *   Weapons and shields do NOT require full animated spritesheets.
 *
 * The Body spritesheet is the only animated asset.
 * Equipment is a static image composited on top of the body,
 * scaled and positioned to align with the character.
 * The resulting composite is cached — recomposition only happens
 * on equipment change, never during movement.
 *
 * ============================================================
 * OVERLAY DIRECTION MODES
 * ============================================================
 *
 * SINGLE
 *   One image used for all directions.
 *   Preferred whenever the equipment art reads well from any angle.
 *   Example: BattleAxe { mode: SINGLE, image: "axe_side" }
 *
 * FRONT_BACK
 *   Two images: front (down/left) and back (up/right).
 *   Used for shields — always equipped on the character's LEFT hand.
 *   Direction mapping:
 *     DOWN  → frontImage  (facing player, shield visible on left)
 *     LEFT  → frontImage  (moving left, shield arm leads)
 *     UP    → backImage   (facing away, back of shield visible)
 *     RIGHT → backImage   (moving right, shield arm trails/hidden)
 *
 * FOUR_DIRECTION
 *   Reserved for future equipment (spears, bows, firearms).
 *   Not required in Phase 1.
 *
 * ============================================================
 * FOLDER STRUCTURE
 * ============================================================
 *
 * Equipment overlay images live in dedicated subfolders,
 * separate from character spritesheets:
 *
 *   img/
 *   ├ characters/        ← body spritesheets only (unchanged)
 *   └ equipment/
 *       ├ weapons/       ← weapon overlay images (SINGLE mode)
 *       └ shields/       ← shield overlay images (FRONT_BACK mode)
 *
 * Future phases will add:
 *       ├ hair/
 *       ├ capes/
 *       └ accessories/
 *
 * Image filenames are specified WITHOUT extension in definitions.
 * The loader automatically resolves the path:
 *   weapons/  → img/equipment/weapons/filename.png
 *   shields/  → img/equipment/shields/filename.png
 *
 * ============================================================
 * EQUIPMENT OVERLAY DEFINITION
 * ============================================================
 *
 * Register equipment overlays via:
 *   SpriteLayer.registerOverlay(itemId, type, definition)
 *
 * type: 'weapon' | 'shield'
 *
 * SINGLE definition:
 *   {
 *     mode: SpriteLayer.OverlayMode.SINGLE,
 *     image: 'filename',          // img/equipment/weapons/ — no extension
 *     offsetDownX:  0, offsetDownY:  0,
 *     offsetLeftX:  0, offsetLeftY:  0,
 *     offsetRightX: 0, offsetRightY: 0,
 *     offsetUpX:    0, offsetUpY:    0,
 *   }
 *
 * FRONT_BACK definition:
 *   {
 *     mode: SpriteLayer.OverlayMode.FRONT_BACK,
 *     frontImage: 'filename_front',
 *     backImage:  'filename_back',
 *     offsetDownX:  0, offsetDownY:  0,
 *     ...
 *   }
 *
 * ============================================================
 * HOW IT WORKS
 * ============================================================
 *
 * 1. Sprite_Character.updateBitmap fires (character moved, etc.)
 * 2. Plugin checks the cache for the actor's current key.
 * 3. Cache HIT  → swap in cached bitmap, done. No compositing.
 * 4. Cache MISS → launch async build:
 *      a. Load body spritesheet (full animation sheet)
 *      b. For each equipment overlay, resolve image by direction
 *      c. Load resolved overlay images (single static images)
 *      d. Once all loaded: composite into one bitmap per direction set
 *      e. Store in cache
 *      f. Signal Sprite_Character to refresh
 *
 * Cache key = body_name + body_index + weapon_overlayId + shield_overlayId
 * Key changes on equipment swap → old cache destroyed, new build starts.
 *
 * ============================================================
 * COMPOSITING STRATEGY
 * ============================================================
 *
 * The body spritesheet is a standard RPG Maker 3×4 grid:
 *   3 animation frames × 4 facing directions
 *   Each cell = characterWidth × characterHeight pixels
 *
 * For each cell in the sheet, the overlay is drawn on top
 * using the direction-appropriate image, positioned with the
 * configured offset for that direction.
 *
 * The final composite bitmap is identical in dimensions to the
 * original body sheet — RPG Maker's updateFrame cuts animation
 * frames from it exactly as normal. No engine logic changes.
 *
 * ============================================================
 * CACHE KEY ANATOMY
 * ============================================================
 *
 *  body__index__weaponOverlayId__shieldOverlayId
 *  e.g. "Actor1__0__sword_iron__shield_round"
 *  e.g. "Actor1__0____"  (no overlays)
 *
 * ============================================================
 * DEBUG
 * ============================================================
 *
 *   SpriteLayer.Debug.dump()     — log cache contents
 *   SpriteLayer.Debug.cacheSize  — number of cached entries
 *   SpriteLayer.Debug.enabled    — set true for verbose logs
 *
 * ============================================================
 * EXPANSION PATH (future phases)
 * ============================================================
 *   Body → Hair → Weapon → Shield → Cape → Accessories
 *   Each new layer type is a new registerOverlay call.
 *   The cache and compositing architecture is unchanged.
 *   FOUR_DIRECTION mode enables directional art for spears/bows.
 * ============================================================
 */

'use strict';

if (typeof ABS === 'undefined' || !ABS.EquipmentManager) {
  throw new Error('ABS_SpriteLayer.js requires ABS_Core.js and ABS_EquipmentManager.js to be loaded first.');
}

//=============================================================================
// SpriteLayer — Global namespace (depends on ABS.EquipmentManager for
// anatomically-correct Right/Left hand resolution — see §_getActorRightHand-
// Overlay / _getActorLeftHandOverlay below)
//=============================================================================
const SpriteLayer = (() => {

  //===========================================================================
  // OVERLAY DIRECTION MODE ENUM
  //===========================================================================
  /**
   * Controls how many images an equipment overlay requires.
   * @enum {string}
   */
  const OverlayMode = Object.freeze({
    /** One image for all directions. */
    SINGLE:         'SINGLE',
    /** Two images: front (down/left/right) and back (up). */
    FRONT_BACK:     'FRONT_BACK',
    /** Four images, one per RPG Maker direction. Reserved/future. */
    FOUR_DIRECTION: 'FOUR_DIRECTION',
  });

  //===========================================================================
  // RPG MAKER DIRECTION CONSTANTS
  //===========================================================================
  const DIR_DOWN  = 2;
  const DIR_LEFT  = 4;
  const DIR_RIGHT = 6;
  const DIR_UP    = 8;

  // RPG Maker MZ character sheet row order: down=0, left=1, right=2, up=3
  const DIR_ROW = {
    [DIR_DOWN]:  0,
    [DIR_LEFT]:  1,
    [DIR_RIGHT]: 2,
    [DIR_UP]:    3,
  };

  const ALL_DIRS = [DIR_DOWN, DIR_LEFT, DIR_RIGHT, DIR_UP];

  //===========================================================================
  // OVERLAY REGISTRY
  //===========================================================================
  // Stores overlay definitions registered by the game developer, keyed
  // by Weapon database item ID alone. Weapon IDs are already unique
  // regardless of whether the item is conceptually a sword, axe, or
  // shield — under the hand-socket architecture ANY of them can occupy
  // EITHER hand, so overlay lookup must not assume "Right = weapon type,
  // Left = shield type." Which asset folder an item's art lives in is a
  // property of the ITEM (via assetFolder on its definition), never
  // derived from which physical hand it happens to be equipped into.

  const _overlayRegistry = new Map();

  /**
   * Register an overlay definition for a Weapon-database item — usable
   * in either hand socket.
   *
   * @param {number} itemId       — Weapon database item ID
   * @param {Object} definition   — see help text for shape. Must include
   *                                assetFolder: 'weapon'|'shield'|... to
   *                                control which img/equipment/ subfolder
   *                                its art loads from.
   */
  function registerOverlay(itemId, definition) {
    const defaults = {
      assetFolder: 'weapon',
      offsetDownX: 0, offsetDownY: 0,
      offsetLeftX: 0, offsetLeftY: 0,
      offsetRightX: 0, offsetRightY: 0,
      offsetUpX: 0, offsetUpY: 0,
    };
    _overlayRegistry.set(itemId, Object.assign({}, defaults, definition));
    _log(`Registered overlay: item ${itemId} mode=${definition.mode} folder=${definition.assetFolder ?? 'weapon'}`);
  }

  /**
   * Get a registered overlay definition, or null if none exists.
   * @param {number} itemId
   * @returns {Object|null}
   */
  function getOverlay(itemId) {
    return _overlayRegistry.get(itemId) ?? null;
  }

  //===========================================================================
  // OVERLAY IMAGE RESOLUTION
  //===========================================================================
  // Given an overlay definition and a direction, return the filename
  // to load for that direction's composite frame.

  /**
   * Resolve the image filename for a given direction.
   * @param {Object} overlay — registered overlay definition
   * @param {number} dir     — RPG Maker direction (2/4/6/8)
   * @returns {string|null}
   */
  function resolveImage(overlay, dir) {
    if (!overlay) return null;

    switch (overlay.mode) {
      case OverlayMode.SINGLE:
        return overlay.image ?? null;

      case OverlayMode.FRONT_BACK:
        // Shield is always on the character's LEFT hand.
        // DOWN/LEFT → shield is visible → frontImage
        // UP/RIGHT  → shield trails or is hidden → backImage
        return (dir === DIR_UP || dir === DIR_RIGHT)
          ? (overlay.backImage  ?? null)
          : (overlay.frontImage ?? null);

      case OverlayMode.FOUR_DIRECTION:
        switch (dir) {
          case DIR_DOWN:  return overlay.downImage  ?? null;
          case DIR_LEFT:  return overlay.leftImage  ?? null;
          case DIR_RIGHT: return overlay.rightImage ?? null;
          case DIR_UP:    return overlay.upImage    ?? null;
        }
        return null;

      default:
        return null;
    }
  }

  /**
   * Get the pixel offset for a given direction/frame from an overlay
   * definition.
   *
   * Two levels of precision, checked in order:
   *   1. overlay.frameOffsets[pose][direction][frameIndex] — precise
   *      per-frame offset (walking arm position changes frame to frame).
   *      May include x, y, and now angle (degrees). Any field omitted
   *      falls back to level 2 for that field specifically.
   *   2. overlay.offsetDownX/Y/Angle etc. — single value applied to all
   *      3 frames of that direction. This is the ORIGINAL behavior and
   *      still works unmodified for any overlay that never defines
   *      frameOffsets — no breaking change to existing EquipmentOverlays.js
   *      entries. offsetDownAngle etc. default to 0 (no rotation) if
   *      never specified — existing entries are entirely unaffected.
   *
   * @param {Object} overlay
   * @param {number} dir         — RPG Maker direction (2/4/6/8)
   * @param {number} [frameIndex]— 0/1/2, which of the 3 sheet columns.
   *                                Omit to get the direction-level
   *                                fallback value directly (used by
   *                                frameOffsets' own internal fallback).
   * @param {string} [pose]      — motion state key, defaults to 'walk'.
   *                                Accepted now so a future Attack/Guard
   *                                pose doesn't require another signature
   *                                change — only overlay.frameOffsets
   *                                needs a new top-level key when that's
   *                                actually built.
   * @returns {{ x: number, y: number, angle: number }} angle in degrees,
   *          clockwise positive (matches Canvas 2D rotate() convention)
   */
  function resolveOffset(overlay, dir, frameIndex, pose = 'walk') {
    const dirKey = _dirName(dir);
    const fallback = _resolveDirectionOffset(overlay, dir);

    if (frameIndex === undefined) return fallback;

    const perFrame = overlay.frameOffsets?.[pose]?.[dirKey]?.[frameIndex];
    if (!perFrame) return fallback;

    // Each field falls back independently — a per-frame entry that only
    // specifies {angle: 5} still inherits x/y from the direction-level
    // fallback rather than snapping to (0,0).
    return {
      x:     perFrame.x     ?? fallback.x,
      y:     perFrame.y     ?? fallback.y,
      angle: perFrame.angle ?? fallback.angle,
    };
  }

  /** @returns {'down'|'left'|'right'|'up'} */
  function _dirName(dir) {
    switch (dir) {
      case DIR_DOWN:  return 'down';
      case DIR_LEFT:  return 'left';
      case DIR_RIGHT: return 'right';
      case DIR_UP:    return 'up';
      default:        return 'down';
    }
  }

  /** The original single-value-per-direction lookup, now also carrying
   *  an optional angle (degrees, defaults to 0 — no rotation). Existing
   *  overlay definitions that never set offsetDownAngle etc. are
   *  completely unaffected. */
  function _resolveDirectionOffset(overlay, dir) {
    switch (dir) {
      case DIR_DOWN:  return { x: overlay.offsetDownX  ?? 0, y: overlay.offsetDownY  ?? 0, angle: overlay.offsetDownAngle  ?? 0 };
      case DIR_LEFT:  return { x: overlay.offsetLeftX  ?? 0, y: overlay.offsetLeftY  ?? 0, angle: overlay.offsetLeftAngle  ?? 0 };
      case DIR_RIGHT: return { x: overlay.offsetRightX ?? 0, y: overlay.offsetRightY ?? 0, angle: overlay.offsetRightAngle ?? 0 };
      case DIR_UP:    return { x: overlay.offsetUpX    ?? 0, y: overlay.offsetUpY    ?? 0, angle: overlay.offsetUpAngle    ?? 0 };
      default:        return { x: 0, y: 0, angle: 0 };
    }
  }

  //===========================================================================
  // ACTOR OVERLAY RESOLUTION
  //===========================================================================
  // Given an actor, find all applicable overlay definitions from
  // their current equipment.

  /**
   * Get the Right Hand overlay definition, if any item occupies that
   * socket and has a registered overlay. Uses EquipmentManager's
   * anatomical Right Hand — NOT Primary Hand — because sprite rendering
   * needs the physical socket a character actually holds something in,
   * regardless of which hand is dominant. Looked up by item ID alone —
   * a Shield equipped in the Right Hand (a left-handed character's
   * off-hand choice, dual shields, etc.) resolves exactly the same way
   * as a Sword would.
   * @param {Game_Actor} actor
   * @returns {{ id: number, def: Object }|null}
   */
  function _getActorRightHandOverlay(actor) {
    const item = ABS.EquipmentManager.getRightHand(actor);
    if (!item) return null;
    const def = getOverlay(item.id);
    return def ? { id: item.id, def } : null;
  }

  /**
   * Get the Left Hand overlay definition, if any item occupies that
   * socket and has a registered overlay. Same lookup as Right Hand —
   * no hand-based type assumption. A Sword in the Left Hand (dual
   * wield, a left-handed character's primary weapon, etc.) resolves
   * exactly the same way as a Shield would.
   * @param {Game_Actor} actor
   * @returns {{ id: number, def: Object }|null}
   */
  function _getActorLeftHandOverlay(actor) {
    const item = ABS.EquipmentManager.getLeftHand(actor);
    if (!item) return null;
    const def = getOverlay(item.id);
    return def ? { id: item.id, def } : null;
  }

  //===========================================================================
  // BODY MOTION REGISTRY
  //===========================================================================
  // Registers alternate FULL-BODY spritesheets per (actor, pose) — for
  // motions the standard 3-frame walk sheet genuinely cannot express
  // (Attack, Guard, etc.). This is deliberately separate from the
  // equipment overlay registry above: a BodyMotion replaces the BODY
  // source itself, not just what's layered on top of it.
  //
  // Format is intentionally minimal right now — RPG Maker's standard
  // "N frames × 4 directions, one file" layout, with N allowed to vary
  // per pose (a Guard pose might be 1-2 frames where Walk is 3). If a
  // fundamentally different layout is needed later (e.g. per-direction
  // files), only _loadBodyForPose below needs to change — nothing else
  // in the composite/cache pipeline assumes this specific format.
  //
  // Any pose with no registered BodyMotion automatically falls back to
  // the actor's normal Walk body (same fallback philosophy as
  // ABS_AnimationResolver's Common fallback) — registering nothing
  // keeps existing behavior completely unchanged.

  const _bodyMotionRegistry = new Map(); // `${actorId}_${pose}` -> definition

  /**
   * Register an alternate body spritesheet for a specific actor + pose.
   * @param {number} actorId
   * @param {string} pose            — e.g. 'guard', 'attack'
   * @param {Object} definition
   * @param {string} definition.characterName
   * @param {number} [definition.characterIndex] — defaults to 0
   * @param {number} [definition.frameCount]     — defaults to 3 (Walk standard)
   */
  function registerBodyMotion(actorId, pose, definition) {
    _bodyMotionRegistry.set(`${actorId}_${pose}`, {
      actorId,
      pose,
      characterName:  definition.characterName,
      characterIndex: definition.characterIndex ?? 0,
      frameCount:     definition.frameCount ?? 3,
    });
    _log(`Registered body motion: actor ${actorId} pose=${pose} -> ${definition.characterName} (${definition.frameCount ?? 3} frames)`);
  }

  /**
   * Look up a registered BodyMotion. Returns null for 'walk' (which
   * always uses the actor's normal character graphic — no registration
   * needed) or when nothing is registered for this actor+pose.
   * @param {Game_Actor} actor
   * @param {string} pose
   * @returns {Object|null}
   */
  function _getBodyMotion(actor, pose) {
    if (pose === 'walk') return null;
    return _bodyMotionRegistry.get(`${actor.actorId()}_${pose}`) ?? null;
  }

  /**
   * Resolve which pose to actually build/render for an actor, applying
   * the fallback rule: if no BodyMotion is registered for the requested
   * pose, silently use 'walk' instead. This is the ONE place that
   * fallback decision is made — callers always get back a pose they
   * can safely build for.
   * @param {Game_Actor} actor
   * @param {string} requestedPose
   * @returns {string} the pose to actually use
   */
  function _resolveEffectivePose(actor, requestedPose) {
    if (requestedPose === 'walk') return 'walk';
    return _getBodyMotion(actor, requestedPose) ? requestedPose : 'walk';
  }

  //===========================================================================
  // BITMAP CACHE
  //===========================================================================

  const _cache    = new Map();  // cacheKey → Bitmap
  const _building = new Set();  // `${actorId}_${pose}` currently being built

  /**
   * Build the cache key for an actor + pose combination.
   * Changes when body, pose, or any overlay changes.
   * @param {Game_Actor} actor
   * @param {string} [pose] — motion state key, defaults to 'walk'
   * @returns {string}
   */
  function _buildKey(actor, pose = 'walk') {
    const body       = actor.characterName();
    const bodyIndex  = actor.characterIndex();
    const rightHand  = _getActorRightHandOverlay(actor);
    const leftHand   = _getActorLeftHandOverlay(actor);
    // Prefixes are positional (right/left), not type-based — a Shield
    // in the Right Hand and a Sword in the Right Hand both use the
    // 'right_' prefix, since either item can occupy either socket.
    const rightId    = rightHand ? `right_${rightHand.id}` : '';
    const leftId     = leftHand  ? `left_${leftHand.id}`   : '';
    return `${body}__${bodyIndex}__${pose}__${rightId}__${leftId}`;
  }

  /**
   * Retrieve the cached composite bitmap for an actor + pose.
   * @param {Game_Actor} actor
   * @param {string} [pose] — defaults to 'walk'
   * @returns {Bitmap|null}
   */
  function getCached(actor, pose = 'walk') {
    return _cache.get(_buildKey(actor, pose)) ?? null;
  }

  /**
   * Invalidate the cache for an actor (on equipment change). Only
   * clears the 'walk' pose by default — pose-specific composites
   * (guard, attack, ...) are invalidated separately since they don't
   * necessarily share the same lifecycle as equipment changes alone
   * (e.g. a new BodyMotion registration should also invalidate).
   * @param {Game_Actor} actor
   * @param {string} [oldKey] — key before the change (already pose-specific)
   */
  function invalidate(actor, oldKey) {
    const key = oldKey ?? _buildKey(actor);
    if (_cache.has(key)) {
      _cache.get(key)?.destroy?.();
      _cache.delete(key);
      _log(`Cache invalidated: ${key}`);
    }
    _building.delete(`${actor.actorId()}_walk`);
  }

  /** Destroy all cached bitmaps and clear the cache entirely. */
  function clearAll() {
    for (const bmp of _cache.values()) bmp?.destroy?.();
    _cache.clear();
    _building.clear();
    _log('Cache cleared.');
  }

  /**
   * Invalidate EVERY cached pose for an actor — 'walk' plus any pose
   * with a registered BodyMotion for this actor. Necessary because a
   * single equipment change must invalidate whichever poses happen to
   * be cached, not just whichever pose the character is rendering at
   * that exact moment — otherwise a cached 'guard' composite could
   * keep showing stale equipment after a change made while walking.
   * @param {Game_Actor} actor
   */
  function _invalidateAllPosesForActor(actor) {
    const actorId = actor.actorId();
    const poses = ['walk'];
    for (const motion of _bodyMotionRegistry.values()) {
      if (motion.actorId === actorId) poses.push(motion.pose);
    }
    for (const pose of poses) {
      const key = _buildKey(actor, pose);
      if (_cache.has(key)) {
        _cache.get(key)?.destroy?.();
        _cache.delete(key);
      }
      _building.delete(`${actorId}_${pose}`);
    }
  }

  //===========================================================================
  // EQUIPMENT IMAGE LOADER
  //===========================================================================
  // Equipment overlay images live in img/equipment/<subfolder>/, not
  // img/characters/. This keeps character and equipment assets cleanly
  // separated and scales to hair/capes/accessories without naming conflicts.
  //
  // Subfolder routing by overlay type:
  //   'weapon' → img/equipment/weapons/
  //   'shield' → img/equipment/shields/    (shields in Phase 1)
  //   'hair'   → img/equipment/hair/       (future)
  //   'cape'   → img/equipment/capes/      (future)
  //
  // Uses ImageManager.loadBitmap() with an explicit path rather than the
  // character-specific loadCharacter() helper.
  //
  // NOTE: 'shield' here is a purely descriptive folder-routing label,
  // independent of RPG Maker's database category. Under the hand-socket
  // architecture, Shields are Weapons-database entries (see
  // Equipment_system.md) — this key has never meant "reads from the
  // Armors database," only "route to the shields/ art folder."

  const EQUIPMENT_PATHS = {
    weapon: 'img/equipment/weapons/',
    shield: 'img/equipment/shields/',
    hair:   'img/equipment/hair/',
    cape:   'img/equipment/capes/',
    accessory: 'img/equipment/accessories/',
  };

  /**
   * Load an equipment overlay image from the appropriate subfolder.
   * @param {string} overlayType  — 'weapon' | 'shield' | 'hair' | ...
   * @param {string} filename     — filename without extension
   * @returns {Bitmap|null}
   */
  function _loadEquipmentImage(overlayType, filename) {
    if (!filename) return null;
    const folder = EQUIPMENT_PATHS[overlayType] ?? 'img/equipment/';
    return ImageManager.loadBitmap(folder, filename);
  }

  //===========================================================================
  // ASYNC LOAD HELPER
  //===========================================================================

  /**
   * Call callback once all non-null bitmaps in the list are ready.
   * @param {(Bitmap|null)[]} bitmaps
   * @param {Function} callback
   */
  function _whenAllLoaded(bitmaps, callback) {
    const pending = bitmaps.filter(Boolean);
    if (pending.length === 0) { callback(); return; }
    let remaining = pending.length;
    const done = () => { if (--remaining === 0) callback(); };
    for (const bmp of pending) {
      bmp.isReady() ? done() : bmp.addLoadListener(done);
    }
  }

  //===========================================================================
  // COMPOSITE BUILDER
  //===========================================================================
  // Produces a single Bitmap with the same dimensions as the body sheet.
  // Each row corresponds to one facing direction (RPG Maker standard layout).
  // Each column corresponds to one animation frame (3 frames per row).
  //
  // For each cell we draw:
  //   1. The body cell (already part of the base body bitmap — we copy it)
  //   2. Each overlay, using the direction-appropriate image + offset
  //
  // The body bitmap IS the starting canvas.
  // We blt the body onto the output first, then blt overlays on top.

  /**
   * Determine draw order for overlays based on facing direction.
   *
   * When facing RIGHT, the Right Hand is physically closer to the
   * camera (in front of the body) — its overlay must draw LAST (on
   * top). The Left Hand is behind the body — draws FIRST (underneath).
   * Facing LEFT is the mirror: Left Hand draws last (on top), Right
   * Hand draws first (underneath).
   *
   * DOWN and UP have no such "which arm is closer" relationship (the
   * character faces the camera or away from it symmetrically), so no
   * direction-specific rule was specified — draw order there simply
   * preserves array order (Right Hand, then Left Hand), matching prior
   * behavior. If a specific convention is wanted for DOWN/UP later,
   * this is the one function to change.
   *
   * @param {{hand: 'right'|'left'}[]} overlays
   * @param {number} dir — RPG Maker direction (2/4/6/8)
   * @returns {Array} same entries, ordered back-to-front for this dir
   */
  function _getDrawOrder(overlays, dir) {
    if (dir === 6) { // facing RIGHT: Right Hand in front → drawn last
      return [...overlays].sort((a, b) =>
        (a.hand === 'right' ? 1 : 0) - (b.hand === 'right' ? 1 : 0)
      );
    }
    if (dir === 4) { // facing LEFT: Left Hand in front → drawn last
      return [...overlays].sort((a, b) =>
        (a.hand === 'left' ? 1 : 0) - (b.hand === 'left' ? 1 : 0)
      );
    }
    // DOWN (2) / UP (8): no specified rule — preserve given order
    return overlays;
  }

  /**
   * Draw a bitmap rotated around its own center, falling back to a
   * plain (unrotated) blt when angle is 0 — the overwhelming majority
   * of draws, since most frames won't need rotation. This keeps the
   * zero-rotation path exactly as fast and simple as before.
   *
   * RPG Maker MZ's Bitmap.blt() has no rotation support at all, so
   * rotated draws go directly through the Canvas 2D context Bitmap
   * already maintains internally. This is defensive: if the runtime's
   * Bitmap doesn't expose what's expected (engine version differences,
   * WebGL-only internals, etc.), it silently falls back to an
   * unrotated draw rather than throwing — position still works even
   * if rotation can't be applied.
   *
   * Angle convention: degrees, clockwise-positive, matching Canvas 2D's
   * own rotate() convention (screen Y axis points down).
   *
   * Called only during composite BUILD (equipment change), never during
   * normal gameplay rendering — the Canvas API cost here is paid once
   * per equipment change, not per frame.
   *
   * @param {Bitmap} out     — destination bitmap being composited
   * @param {Bitmap} source  — overlay bitmap to draw
   * @param {number} sx, sy, sw, sh — source rectangle (always 0,0,drawW,drawH here)
   * @param {number} dx, dy, dw, dh — destination rectangle
   * @param {number} angleDeg — rotation in degrees, 0 = no rotation
   */
  function _bltRotated(out, source, sx, sy, sw, sh, dx, dy, dw, dh, angleDeg) {
    if (!angleDeg) {
      out.blt(source, sx, sy, sw, sh, dx, dy, dw, dh);
      return;
    }

    const ctx = out._context;
    const srcCanvas = source._canvas ?? source._image;
    if (!ctx || !srcCanvas) {
      // Can't safely rotate — fall back so position still applies.
      out.blt(source, sx, sy, sw, sh, dx, dy, dw, dh);
      return;
    }

    const cx = dx + dw / 2;
    const cy = dy + dh / 2;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angleDeg * Math.PI / 180);
    ctx.drawImage(srcCanvas, sx, sy, sw, sh, -dw / 2, -dh / 2, dw, dh);
    ctx.restore();

    // blt() triggers this internally; we must do it ourselves since we
    // bypassed blt() for the rotated path.
    out._baseTexture?.update();
  }

  /**
   * Composite body + overlays into a single bitmap.
   *
   * @param {Bitmap} bodyBmp
   * @param {{def: Object, hand: 'right'|'left', bitmapsByDir: Map<number, Bitmap|null>}[]} overlays
   * @param {number} [frameCount] — frames per direction row, defaults to
   *                                3 (RPG Maker Walk standard). A Guard
   *                                or Attack BodyMotion may register a
   *                                different frame count.
   * @param {string} [pose]       — which frameOffsets sub-table to read
   *                                from (see resolveOffset), defaults
   *                                to 'walk'.
   * @returns {Bitmap}
   */
  function _compositeSheet(bodyBmp, overlays, frameCount = 3, pose = 'walk') {
    const sw = bodyBmp.width;
    const sh = bodyBmp.height;
    const out = new Bitmap(sw, sh);

    // Step 1: copy the body sheet verbatim
    out.blt(bodyBmp, 0, 0, sw, sh, 0, 0);

    // Step 2: for each direction row, draw each overlay's image
    // RPG Maker MZ character sheet dimensions:
    //   - Sheet contains 4 characters (2×2 grid) if filename starts with '!'
    //   - OR a single character (standard). We handle single character only.
    //   - Each character = frameCount frames wide, 4 directions tall
    //   - cellW = sw/frameCount,  cellH = sh/4
    const cellW = Math.floor(sw / frameCount);
    const cellH = Math.floor(sh / 4);

    for (const dir of ALL_DIRS) {
      const row = DIR_ROW[dir];
      const oy  = row * cellH;

      // Direction-aware z-order: the arm closer to the camera draws
      // on top when facing sideways (see _getDrawOrder above).
      const drawOrder = _getDrawOrder(overlays, dir);

      for (const overlay of drawOrder) {
        const layerBmp = overlay.bitmapsByDir.get(dir);
        if (!layerBmp || !layerBmp.isReady()) continue;

        const drawW = Math.min(layerBmp.width,  cellW);
        const drawH = Math.min(layerBmp.height, cellH);

        // Draw the overlay image into all frames of this row (frame
        // count varies by pose — a Guard BodyMotion might be 1-2
        // frames where Walk is 3). Each frame gets its OWN offset AND
        // angle — falls back to the direction-level values if
        // frameOffsets wasn't specified for this pose/overlay, so
        // existing EquipmentOverlays.js entries keep working unchanged.
        for (let frame = 0; frame < frameCount; frame++) {
          const offset = resolveOffset(overlay.def, dir, frame, pose);
          const destX  = frame * cellW + offset.x;
          const destY  = oy + offset.y;
          _bltRotated(out, layerBmp, 0, 0, drawW, drawH, destX, destY, drawW, drawH, offset.angle);
        }
      }
    }

    return out;
  }

  //===========================================================================
  // BUILD ORCHESTRATION
  //===========================================================================

  /**
   * Build the composite bitmap for an actor + pose asynchronously.
   * Stores the result in cache and calls onComplete when done.
   * No-ops if already cached or already building.
   *
   * If no BodyMotion is registered for the requested pose, silently
   * builds 'walk' instead (see _resolveEffectivePose) — the composite
   * that results is IDENTICAL to what a plain walk build would have
   * produced, so requesting an unregistered pose is always safe and
   * never a wasted/broken build.
   *
   * @param {Game_Actor} actor
   * @param {string} [pose]            — defaults to 'walk'
   * @param {Function} [onComplete]    — called with (bitmap, key) on completion
   */
  function build(actor, pose = 'walk', onComplete) {
    const effectivePose = _resolveEffectivePose(actor, pose);
    const key = _buildKey(actor, effectivePose);
    const buildToken = `${actor.actorId()}_${effectivePose}`;

    if (_cache.has(key)) {
      onComplete?.(_cache.get(key), key);
      return;
    }

    if (_building.has(buildToken)) return;
    _building.add(buildToken);

    _log(`Build started: ${key}`);

    const bodyMotion = _getBodyMotion(actor, effectivePose);
    const bodyName    = bodyMotion?.characterName  ?? actor.characterName();
    const bodyIndex   = bodyMotion?.characterIndex ?? actor.characterIndex();
    const frameCount  = bodyMotion?.frameCount     ?? 3;

    const bodyBmp = ImageManager.loadCharacter(bodyName);
    if (!bodyBmp) {
      _building.delete(buildToken);
      return;
    }

    // Resolve overlay image filenames per direction and load them.
    // Each overlay type routes to its own img/equipment/ subfolder.
    // Explicitly tagged with 'hand' (not just array position) so
    // direction-aware z-order sorting in _compositeSheet can identify
    // which entry is which regardless of which hands are occupied.
    const rightHandEntry = _getActorRightHandOverlay(actor);
    const leftHandEntry  = _getActorLeftHandOverlay(actor);
    const overlayEntries = [
      rightHandEntry ? { ...rightHandEntry, hand: 'right' } : null,
      leftHandEntry  ? { ...leftHandEntry,  hand: 'left'  } : null,
    ].filter(Boolean);

    // For each overlay, load the unique images it needs
    const resolvedOverlays = overlayEntries.map(entry => {
      const bitmapsByDir = new Map();
      const loaded       = new Map(); // filename → Bitmap (deduplicate)
      // Folder routing is a property of the ITEM's own definition, not
      // derived from which hand it happens to occupy — a Shield in the
      // Right Hand still loads from shields/, not weapons/.
      const overlayType  = entry.def.assetFolder ?? 'weapon';

      for (const dir of ALL_DIRS) {
        const filename = resolveImage(entry.def, dir);
        if (!filename) {
          bitmapsByDir.set(dir, null);
          continue;
        }
        if (!loaded.has(filename)) {
          // Load from the correct equipment subfolder
          loaded.set(filename, _loadEquipmentImage(overlayType, filename));
        }
        bitmapsByDir.set(dir, loaded.get(filename));
      }

      return { def: entry.def, hand: entry.hand, bitmapsByDir, loaded };
    });

    // Collect all unique bitmaps to wait for
    const allBitmaps = [bodyBmp];
    for (const o of resolvedOverlays) {
      for (const bmp of o.loaded.values()) {
        if (bmp && !allBitmaps.includes(bmp)) allBitmaps.push(bmp);
      }
    }

    _whenAllLoaded(allBitmaps, () => {
      // Guard: key may have changed if equipment/pose changed during
      // async load
      const currentEffectivePose = _resolveEffectivePose(actor, pose);
      const currentKey = _buildKey(actor, currentEffectivePose);
      if (currentKey !== key) {
        _log(`Build discarded (key changed mid-load): ${key}`);
        _building.delete(buildToken);
        // Kick off a new build for the current equipment/pose
        build(actor, pose, onComplete);
        return;
      }

      const composite = _compositeSheet(bodyBmp, resolvedOverlays, frameCount, effectivePose);
      _cache.set(key, composite);
      _building.delete(buildToken);

      _log(`Build complete: ${key} (${composite.width}×${composite.height}, ${frameCount} frames)`);
      onComplete?.(composite, key);
    });
  }

  //===========================================================================
  // SPRITE_CHARACTER PATCH
  //===========================================================================
  // Hook updateBitmap to substitute the cached composite.
  // updateFrame is intentionally unchanged — RPG Maker cuts animation
  // frames from whatever bitmap is set, and our composite has the same
  // layout as the original sheet.

  /**
   * How many frames the Attack pose stays visible after an attack fires.
   *
   * Deliberately SEPARATE from ABS_Battle's ATTACK_COOLDOWN_FRAMES (20).
   * Cooldown is a balance value ("how soon can you swing again"), not an
   * animation length — reading the full cooldown would mean the attack
   * pose lingers the entire time, and any future cooldown rebalance
   * would silently change animation timing too. Keeping this local
   * decouples the two: tune combat feel and animation length
   * independently.
   *
   * Must not exceed ATTACK_COOLDOWN_FRAMES, or the pose would still be
   * showing when the next attack becomes available.
   */
  const ATTACK_POSE_FRAMES = 12;

  /**
   * Determine which pose this map character should currently render.
   * Only $gamePlayer's sprite is checked against combat state — Guard
   * and Attack are player-driven ABS states; followers and events have
   * no equivalent tracking of their own yet.
   *
   * Priority when multiple states could apply: Guard beats Attack.
   * Guard is a deliberate held stance the player is actively
   * maintaining, so it should visually win over the tail end of a
   * previous swing's recovery frames.
   *
   * Defensive: works whether or not ABS_Battle is loaded at all, so
   * ABS_SpriteLayer never hard-depends on it. Absence of ABS.Battle,
   * or an inactive combat state, both simply mean 'walk'.
   *
   * @param {Game_Character} char — this._character from Sprite_Character
   * @returns {string} pose key: 'walk' | 'guard' | 'attack'
   */
  function _resolveCurrentPose(char) {
    if (char !== $gamePlayer) return 'walk';
    if (typeof ABS === 'undefined' || !ABS.Battle) return 'walk';

    // Exhausted: breathing pose, highest priority (no other action is possible)
    if (ABS.Battle.isExhausted) return 'exhausted';

    // Guard wins over attack recovery (see priority note above)
    if (ABS.Battle.guardState && ABS.Battle.guardState !== 'none') {
      return 'guard';
    }

    // Attack: only during the opening portion of the cooldown window.
    // attackCooldown counts DOWN from its max, so "recently attacked"
    // means the remaining value is still near that max.
    const cooldown = ABS.Battle.attackCooldown ?? 0;
    const cooldownMax = ABS.Battle.attackCooldownMax ?? 20;
    if (cooldown > 0 && cooldown > cooldownMax - ATTACK_POSE_FRAMES) {
      return 'attack';
    }

    return 'walk';
  }

  const _Sprite_Character_updateBitmap = Sprite_Character.prototype.updateBitmap;
  Sprite_Character.prototype.updateBitmap = function () {
    _Sprite_Character_updateBitmap.call(this);

    const char = this._character;
    if (!char) return;

    // Resolve which Game_Actor this map sprite represents:
    //   - $gamePlayer itself has NO .actor() method (this is the sprite
    //     for whichever actor is currently party leader)
    //   - Game_Follower DOES have .actor() (each follower represents a
    //     specific party member)
    //   - Anything else (events, etc.) has no associated actor at all
    let actor = null;
    if (char === $gamePlayer) {
      actor = $gameParty.leader();
    } else if (typeof char.actor === 'function') {
      actor = char.actor();
    }
    if (!actor) return;

    // Look up the EFFECTIVE pose: build() stores the composite under the
    // effective key, so looking up the requested pose would miss forever
    // whenever no BodyMotion is registered (guard/attack before art exists).
    const pose   = _resolveEffectivePose(actor, _resolveCurrentPose(char));
    const cached = getCached(actor, pose);
    if (cached) {
      // Use pre-composited bitmap — no recomposition this frame
      if (this.bitmap !== cached) {
        this.bitmap = cached;
      }
    } else {
      // Cache miss: build async, body-only shown in the meantime.
      // Do NOT clear this._characterName here: an empty name makes
      // Sprite_Character.isEmptyCharacter() true, which sets visible=false
      // every frame (rmmz_sprites.js updateVisibility).
      build(actor, pose);
    }
  };

  //===========================================================================
  // EQUIPMENT CHANGE HOOK
  //===========================================================================

  const _Game_Actor_changeEquip = Game_Actor.prototype.changeEquip;
  Game_Actor.prototype.changeEquip = function (slotId, item) {
    const oldKey = _buildKey(this, 'walk');
    _Game_Actor_changeEquip.call(this, slotId, item);
    const newKey = _buildKey(this, 'walk');
    if (oldKey !== newKey) {
      // Invalidate every cached pose, not just walk — a cached guard
      // composite would otherwise keep showing stale equipment.
      _invalidateAllPosesForActor(this);
      build(this, 'walk');
      _log(`Equipment changed → rebuild triggered. Old: ${oldKey}`);
    }
  };

  const _Game_Actor_forceChangeEquip = Game_Actor.prototype.forceChangeEquip;
  Game_Actor.prototype.forceChangeEquip = function (slotId, item) {
    const oldKey = _buildKey(this, 'walk');
    _Game_Actor_forceChangeEquip.call(this, slotId, item);
    const newKey = _buildKey(this, 'walk');
    if (oldKey !== newKey) {
      _invalidateAllPosesForActor(this);
      build(this, 'walk');
    }
  };

  //===========================================================================
  // SCENE CLEANUP
  //===========================================================================

  const _Scene_Boot_start = Scene_Boot.prototype.start;
  Scene_Boot.prototype.start = function () {
    clearAll();
    _Scene_Boot_start.call(this);
  };

  //===========================================================================
  // DEBUG
  //===========================================================================

  let _debugEnabled = false;
  function _log(...args) {
    if (_debugEnabled) console.log('[SpriteLayer]', ...args);
  }

  const Debug = {
    get enabled()      { return _debugEnabled; },
    set enabled(value) { _debugEnabled = value; },
    get cacheSize()    { return _cache.size; },
    isBuilding: (actorId) => _building.has(actorId),
    dump() {
      console.log(`[SpriteLayer] Cache: ${_cache.size} entries`);
      for (const [key, bmp] of _cache) {
        console.log(`  "${key}" → ${bmp?.width}×${bmp?.height}`);
      }
      if (_building.size) {
        console.log(`  Building: [${[..._building].join(', ')}]`);
      }
      if (_bodyMotionRegistry.size) {
        console.log(`[SpriteLayer] Registered Body Motions:`);
        for (const motion of _bodyMotionRegistry.values()) {
          console.log(`  actor ${motion.actorId} pose="${motion.pose}" -> ${motion.characterName} (${motion.frameCount} frames)`);
        }
      } else {
        console.log(`[SpriteLayer] No Body Motions registered (all poses fall back to walk).`);
      }
    },
    /**
     * Inspect the current pose/cache state for a specific actor —
     * call from console: SpriteLayer.Debug.inspectActor($gameParty.leader())
     * @param {Game_Actor} actor
     */
    inspectActor(actor) {
      if (!actor) { console.log('[SpriteLayer] No actor provided.'); return; }
      console.group(`[SpriteLayer] Actor #${actor.actorId?.()}`);
      const currentPose = _resolveCurrentPose($gamePlayer); // assumes player leader for now
      console.log('Current resolved pose (as player):', currentPose);
      for (const pose of ['walk', 'guard', 'attack']) {
        const effective = _resolveEffectivePose(actor, pose);
        const key    = _buildKey(actor, effective);
        const cached = getCached(actor, effective);
        console.log(`  requested="${pose}" -> effective="${effective}" | cached=${cached !== null} | key="${key}"`);
      }
      console.groupEnd();
    },
  };

  //===========================================================================
  // PUBLIC API
  //===========================================================================
  return {
    // Mode enum
    OverlayMode,

    // Registry
    registerOverlay,
    getOverlay,

    // Body Motion registry — alternate full-body sheets per (actor, pose)
    registerBodyMotion,

    /**
     * Load a centralized overlay configuration table.
     * Call this once from EquipmentOverlays.js during initialization.
     *
     * Config shape:
     * {
     *   weapons: { [weaponId]: overlayDefinition, ... },
     *   shields: { [weaponId]: overlayDefinition, ... },
     * }
     *
     * Both sections are keyed by WEAPON database ID — Shields live in
     * the Weapons database under the hand-socket architecture (see
     * Equipment_system.md). The weapons/shields split here is purely
     * organizational (for readability in EquipmentOverlays.js) — it
     * auto-sets assetFolder on each entry ('weapon' for the weapons
     * section, 'shield' for the shields section) so you don't have to
     * repeat it on every item, but an explicit assetFolder on an
     * individual definition always wins. Registration itself is
     * flat — any item can be looked up regardless of which hand it's
     * later equipped into (see _getActorRightHandOverlay /
     * _getActorLeftHandOverlay).
     *
     * @param {Object} config
     */
    loadOverlayConfig(config) {
      if (config.weapons) {
        for (const [id, def] of Object.entries(config.weapons)) {
          registerOverlay(Number(id), Object.assign({ assetFolder: 'weapon' }, def));
        }
      }
      if (config.shields) {
        for (const [id, def] of Object.entries(config.shields)) {
          registerOverlay(Number(id), Object.assign({ assetFolder: 'shield' }, def));
        }
      }
      _log(`loadOverlayConfig: loaded ${Object.keys(config.weapons ?? {}).length} weapons, ${Object.keys(config.shields ?? {}).length} shields.`);
    },

    // Cache
    build,
    getCached,
    invalidate,
    clearAll,

    // Image resolution (exposed for testing)
    resolveImage,
    resolveOffset,
    _loadEquipmentImage,
    EQUIPMENT_PATHS,

    // Key builder (exposed for testing)
    _buildKey,

    // Debug
    Debug,
  };

})();

//=============================================================================
// Confirm load
//=============================================================================
console.log('[SpriteLayer] Sprite Layer v1.2.0 loaded.');

