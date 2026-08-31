//=============================================================================
// ABS_SpriteLayer.js
//=============================================================================
/*:
 * @target MZ
 * @plugindesc [ABS] Sprite Layer — Body animation + equipment overlay
 * architecture. Bitmap cache proof-of-concept.
 * Phase 1: Body + Weapon (SINGLE) + Shield (FRONT_BACK).
 * @author K. June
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
   * Get the pixel offset for a given direction from an overlay definition.
   * @param {Object} overlay
   * @param {number} dir
   * @returns {{ x: number, y: number }}
   */
  function resolveOffset(overlay, dir) {
    switch (dir) {
      case DIR_DOWN:  return { x: overlay.offsetDownX  ?? 0, y: overlay.offsetDownY  ?? 0 };
      case DIR_LEFT:  return { x: overlay.offsetLeftX  ?? 0, y: overlay.offsetLeftY  ?? 0 };
      case DIR_RIGHT: return { x: overlay.offsetRightX ?? 0, y: overlay.offsetRightY ?? 0 };
      case DIR_UP:    return { x: overlay.offsetUpX    ?? 0, y: overlay.offsetUpY    ?? 0 };
      default:        return { x: 0, y: 0 };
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
  // BITMAP CACHE
  //===========================================================================

  const _cache    = new Map();  // cacheKey → Bitmap
  const _building = new Set();  // actorIds currently being built

  /**
   * Build the cache key for an actor.
   * Changes when body or any overlay changes.
   * @param {Game_Actor} actor
   * @returns {string}
   */
  function _buildKey(actor) {
    const body       = actor.characterName();
    const bodyIndex  = actor.characterIndex();
    const rightHand  = _getActorRightHandOverlay(actor);
    const leftHand   = _getActorLeftHandOverlay(actor);
    // Prefixes are positional (right/left), not type-based — a Shield
    // in the Right Hand and a Sword in the Right Hand both use the
    // 'right_' prefix, since either item can occupy either socket.
    const rightId    = rightHand ? `right_${rightHand.id}` : '';
    const leftId     = leftHand  ? `left_${leftHand.id}`   : '';
    return `${body}__${bodyIndex}__${rightId}__${leftId}`;
  }

  /**
   * Retrieve the cached composite bitmap for an actor.
   * @param {Game_Actor} actor
   * @returns {Bitmap|null}
   */
  function getCached(actor) {
    return _cache.get(_buildKey(actor)) ?? null;
  }

  /**
   * Invalidate the cache for an actor (on equipment change).
   * @param {Game_Actor} actor
   * @param {string} [oldKey] — key before the change
   */
  function invalidate(actor, oldKey) {
    const key = oldKey ?? _buildKey(actor);
    if (_cache.has(key)) {
      _cache.get(key)?.destroy?.();
      _cache.delete(key);
      _log(`Cache invalidated: ${key}`);
    }
    _building.delete(actor.actorId());
  }

  /** Destroy all cached bitmaps and clear the cache entirely. */
  function clearAll() {
    for (const bmp of _cache.values()) bmp?.destroy?.();
    _cache.clear();
    _building.clear();
    _log('Cache cleared.');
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
   * Composite body + overlays into a single bitmap.
   *
   * @param {Bitmap} bodyBmp
   * @param {{def: Object, bitmapsByDir: Map<number, Bitmap|null>}[]} overlays
   * @returns {Bitmap}
   */
  function _compositeSheet(bodyBmp, overlays) {
    const sw = bodyBmp.width;
    const sh = bodyBmp.height;
    const out = new Bitmap(sw, sh);

    // Step 1: copy the body sheet verbatim
    out.blt(bodyBmp, 0, 0, sw, sh, 0, 0);

    // Step 2: for each direction row, draw each overlay's image
    // RPG Maker MZ character sheet dimensions:
    //   - Sheet contains 4 characters (2×2 grid) if filename starts with '!'
    //   - OR a single character (standard). We handle single character only.
    //   - Each character = 3 frames wide, 4 directions tall
    //   - cellW = sw/3,  cellH = sh/4
    const cellW = Math.floor(sw / 3);
    const cellH = Math.floor(sh / 4);

    for (const dir of ALL_DIRS) {
      const row = DIR_ROW[dir];
      const oy  = row * cellH;

      for (const overlay of overlays) {
        const layerBmp = overlay.bitmapsByDir.get(dir);
        if (!layerBmp || !layerBmp.isReady()) continue;

        const offset = resolveOffset(overlay.def, dir);
        const ox     = offset.x;
        const oy2    = offset.y;

        // Draw the overlay image into all 3 animation frames of this row.
        // The overlay image is a single static image (not a sheet), so we
        // draw it at the same pixel position in all 3 frame columns.
        for (let frame = 0; frame < 3; frame++) {
          const destX = frame * cellW + ox;
          const destY = oy + oy2;
          // Clamp draw dimensions to cell bounds
          const drawW = Math.min(layerBmp.width,  cellW);
          const drawH = Math.min(layerBmp.height, cellH);
          out.blt(layerBmp, 0, 0, drawW, drawH, destX, destY);
        }
      }
    }

    return out;
  }

  //===========================================================================
  // BUILD ORCHESTRATION
  //===========================================================================

  /**
   * Build the composite bitmap for an actor asynchronously.
   * Stores the result in cache and calls onComplete when done.
   * No-ops if already cached or already building.
   *
   * @param {Game_Actor} actor
   * @param {Function} [onComplete]   called with (bitmap, key) on completion
   */
  function build(actor, onComplete) {
    const key = _buildKey(actor);

    if (_cache.has(key)) {
      onComplete?.(_cache.get(key), key);
      return;
    }

    if (_building.has(actor.actorId())) return;
    _building.add(actor.actorId());

    _log(`Build started: ${key}`);

    const bodyName   = actor.characterName();
    const bodyBmp    = ImageManager.loadCharacter(bodyName);
    if (!bodyBmp) {
      _building.delete(actor.actorId());
      return;
    }

    // Resolve overlay image filenames per direction and load them.
    // Each overlay type routes to its own img/equipment/ subfolder.
    const rightHandEntry = _getActorRightHandOverlay(actor);
    const leftHandEntry  = _getActorLeftHandOverlay(actor);
    const overlayEntries = [rightHandEntry, leftHandEntry].filter(Boolean);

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

      return { def: entry.def, bitmapsByDir, loaded };
    });

    // Collect all unique bitmaps to wait for
    const allBitmaps = [bodyBmp];
    for (const o of resolvedOverlays) {
      for (const bmp of o.loaded.values()) {
        if (bmp && !allBitmaps.includes(bmp)) allBitmaps.push(bmp);
      }
    }

    _whenAllLoaded(allBitmaps, () => {
      // Guard: key may have changed if equipment changed during async load
      const currentKey = _buildKey(actor);
      if (currentKey !== key) {
        _log(`Build discarded (key changed mid-load): ${key}`);
        _building.delete(actor.actorId());
        // Kick off a new build for the current equipment
        build(actor, onComplete);
        return;
      }

      const composite = _compositeSheet(bodyBmp, resolvedOverlays);
      _cache.set(key, composite);
      _building.delete(actor.actorId());

      _log(`Build complete: ${key} (${composite.width}×${composite.height})`);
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

    const cached = getCached(actor);
    if (cached) {
      // Use pre-composited bitmap — no recomposition this frame
      if (this.bitmap !== cached) {
        this.bitmap = cached;
      }
    } else {
      // Cache miss: build async, show body-only in the meantime
      build(actor, () => {
        // Invalidate Sprite_Character's internal name cache so it
        // picks up the new bitmap on the next updateBitmap call
        this._characterName = '';
      });
    }
  };

  //===========================================================================
  // EQUIPMENT CHANGE HOOK
  //===========================================================================

  const _Game_Actor_changeEquip = Game_Actor.prototype.changeEquip;
  Game_Actor.prototype.changeEquip = function (slotId, item) {
    const oldKey = _buildKey(this);
    _Game_Actor_changeEquip.call(this, slotId, item);
    const newKey = _buildKey(this);
    if (oldKey !== newKey) {
      // Destroy old cache entry, start building the new one
      if (_cache.has(oldKey)) {
        _cache.get(oldKey)?.destroy?.();
        _cache.delete(oldKey);
      }
      _building.delete(this.actorId());
      build(this);
      _log(`Equipment changed → rebuild triggered. Old: ${oldKey}`);
    }
  };

  const _Game_Actor_forceChangeEquip = Game_Actor.prototype.forceChangeEquip;
  Game_Actor.prototype.forceChangeEquip = function (slotId, item) {
    const oldKey = _buildKey(this);
    _Game_Actor_forceChangeEquip.call(this, slotId, item);
    const newKey = _buildKey(this);
    if (oldKey !== newKey) {
      if (_cache.has(oldKey)) {
        _cache.get(oldKey)?.destroy?.();
        _cache.delete(oldKey);
      }
      _building.delete(this.actorId());
      build(this);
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

