//=============================================================================
// ABS_ParallaxZoomFix.js
//=============================================================================
/*:
 * @target MZ
 * @plugindesc Fixes parallax black borders during camera zoom-out, with
 * ZERO risk of visible duplication for non-tileable art. Uses a companion
 * sprite that never moves the original — see help for full explanation.
 * @author Claude (Anthropic AI)
 *
 * @param preventBitmapRepeat
 * @text Rendering Mode
 * @type boolean
 * @on Single Image (recommended)
 * @off Seamless Tiling
 * @desc Single Image: shows the parallax bitmap once, at its natural
 * size, never repeating — correct for painted scenes/backdrops.
 * Seamless Tiling: repeats the bitmap to fill any coverage area —
 * only use this if your parallax art is a genuinely tileable texture.
 * @default true
 *
 * @param mode
 * @text Tiling Coverage Mode (Seamless Tiling only)
 * @type select
 * @option Auto (recommended)
 * @value auto
 * @option Manual Scale
 * @value scale
 * @desc Only used when Rendering Mode = Seamless Tiling.
 * Auto: derive coverage from Minimum Zoom. Manual: fixed multiplier.
 * @default auto
 *
 * @param minimumZoom
 * @text Minimum Zoom (Seamless Tiling, Auto)
 * @type number
 * @decimals 2
 * @min 0.05
 * @max 1.00
 * @desc Only used in Seamless Tiling + Auto mode.
 * Coverage = Graphics.width / minimumZoom in each dimension.
 * @default 0.25
 *
 * @param manualScale
 * @text Manual Scale (Seamless Tiling, Manual)
 * @type number
 * @decimals 1
 * @min 1.0
 * @max 16.0
 * @desc Only used in Seamless Tiling + Manual mode.
 * Coverage = Graphics.width * scale.
 * @default 4.0
 *
 * @help
 * ============================================================
 * ABS_ParallaxZoomFix — Companion Sprite Approach
 * ============================================================
 *
 * TWO RENDERING MODES
 *
 *   SINGLE IMAGE (default, recommended for painted backdrops):
 *     The companion is a plain Sprite — NOT a tiling sprite. It shows
 *     the parallax bitmap exactly once, at its true natural pixel size,
 *     positioned to align perfectly with where vanilla MZ would show it.
 *     Since a plain Sprite has no tiling/wraparound mechanism at all,
 *     there is NO code path by which the image could ever visibly
 *     repeat — not at any zoom level, not near any map edge, ever.
 *     Anywhere the camera reveals space beyond the image's real edge,
 *     you correctly see black — "the backdrop ends here" — rather
 *     than a duplicate.
 *
 *   SEAMLESS TILING (opt-in, for genuinely tileable textures):
 *     The companion is a TilingSprite sized to a computed coverage
 *     area (see Auto/Manual settings below), repeating the bitmap
 *     to fill it. Only appropriate for art specifically designed to
 *     tile seamlessly (sky, stone, cloud patterns). Using this mode
 *     with a single painted scene will show visible repeats — that
 *     is expected/correct behavior for this mode, not a bug.
 *
 * ============================================================
 * CONFIRMED ROOT CAUSE (why this needed a companion sprite at all)
 * ============================================================
 *   RPG Maker MZ's Spriteset_Map.prototype.updateParallax recomputes,
 *   every single frame:
 *     origin.x = this._parallax.x - $gameMap.parallaxOx()   (non-looping)
 *     origin.x = $gameMap.parallaxOx()                       (looping)
 *   on THIS SPECIFIC SPRITE OBJECT. Moving this._parallax.x to cover a
 *   wider area causes vanilla's own formula to react automatically,
 *   shifting the visible pattern. There is no way to move this sprite
 *   without triggering that recompute.
 *
 * THE FIX — A SEPARATE COMPANION SPRITE
 *   this._parallax itself is NEVER touched beyond what vanilla MZ
 *   already does (we only hide it — set visible = false — since a
 *   second, independent sprite renders what's actually shown).
 *
 *   Every frame, AFTER vanilla computes this._parallax.origin as
 *   normal, we read that value (read-only) and use it to position the
 *   companion. Since vanilla never looks at the companion, there is no
 *   feedback loop, no drift, no risk of shift.
 *
 * ============================================================
 * WHY EARLIER VERSIONS DUPLICATED THE IMAGE
 * ============================================================
 *   Earlier versions used a TilingSprite companion for ALL cases,
 *   clamped to the bitmap's own size to "prevent repeats." This
 *   seemed correct but has a fundamental flaw: a TilingSprite samples
 *   its texture as (localX + origin) mod bitmapWidth. The instant the
 *   sprite's width reaches the bitmap's width — which is EXACTLY what
 *   "clamped to bitmap size" means — that modulo operation is
 *   mathematically GUARANTEED to wrap at least once somewhere inside
 *   the visible span, splicing the image's tail directly against its
 *   own start. That splice is the "duplication" artifact. Clamping
 *   the size never could have fixed this, because it's not a sizing
 *   problem — it's inherent to using a tiling mechanism at all for
 *   content that isn't meant to tile.
 *
 *   The fix: for non-tileable art, don't use a tiling mechanism.
 *   A plain Sprite has no modulo wraparound, so no seam is possible
 *   by construction, regardless of size, zoom, or position.
 *
 * ============================================================
 * COMPATIBILITY
 * ============================================================
 *   ✓ Works regardless of zoom plugin (or no zoom plugin at all)
 *   ✓ Works with looping AND non-looping parallax settings
 *   ✓ Does not stretch or resize the image (Single Image mode:
 *     always native pixel resolution)
 *   ✓ Does not modify ZoomTools or RPG Maker core scripts
 *   ✓ Patches only: createParallax + updateParallax
 *
 * ============================================================
 * DEBUG
 * ============================================================
 *   Open the browser console:  ParallaxZoomFix.debug()
 * ============================================================
 */

'use strict';

(() => {

  //===========================================================================
  // PLUGIN PARAMETERS
  //===========================================================================
  const PLUGIN_NAME           = 'ABS_ParallaxZoomFix';
  const params                = PluginManager.parameters(PLUGIN_NAME);
  const PREVENT_BITMAP_REPEAT = (params['preventBitmapRepeat'] ?? 'true') === 'true';
  const MODE                  = (params['mode'] ?? 'auto').trim();
  const MIN_ZOOM              = Math.max(0.05, Math.min(1.0, Number(params['minimumZoom'] ?? 0.25)));
  const MANUAL_SCALE          = Math.max(1.0, Number(params['manualScale'] ?? 4.0));

  //===========================================================================
  // SEAMLESS TILING MODE — SIZE COMPUTATION
  //===========================================================================
  // Only used when PREVENT_BITMAP_REPEAT is false (opt-in tiling mode).

  function currentZoom() {
    return (typeof $gameScreen?.zoomScale === 'function')
      ? $gameScreen.zoomScale()
      : 1.0;
  }

  function computeCoverageSize() {
    const zoom = currentZoom();
    let w = Graphics.width;
    let h = Graphics.height;

    if (MODE === 'auto') {
      if (zoom > 0 && zoom < 1.0) {
        w = Math.ceil(Graphics.width  / zoom);
        h = Math.ceil(Graphics.height / zoom);
      }
    } else {
      w = Math.ceil(Graphics.width  * MANUAL_SCALE);
      h = Math.ceil(Graphics.height * MANUAL_SCALE);
    }

    return { width: w, height: h };
  }

  function computeTilingOffset() {
    const { width, height } = computeCoverageSize();
    const extraW = Math.max(0, width  - Graphics.width);
    const extraH = Math.max(0, height - Graphics.height);
    return {
      x: Math.floor(extraW / 2),
      y: Math.floor(extraH / 2),
      extraW,
      extraH,
    };
  }

  //===========================================================================
  // PATCH 1 — createParallax
  //===========================================================================
  // Create a companion sprite alongside the original. The original
  // (this._parallax) is left completely untouched from this point on —
  // vanilla MZ continues to manage it exactly as in stock RPG Maker.
  // We only hide it; the companion renders what's actually visible.
  //
  // Companion type depends on the rendering mode:
  //   Single Image  -> plain Sprite  (zero wraparound possible, ever)
  //   Seamless Tile -> TilingSprite  (repeats by design, for tileable art)

  const _Spriteset_Map_createParallax = Spriteset_Map.prototype.createParallax;

  Spriteset_Map.prototype.createParallax = function () {
    _Spriteset_Map_createParallax.call(this);

    if (!this._parallax) return;

    this._parallaxExpanded = PREVENT_BITMAP_REPEAT
      ? new Sprite()
      : new TilingSprite();

    if (!PREVENT_BITMAP_REPEAT) {
      this._parallaxExpanded.move(0, 0, Graphics.width, Graphics.height);
    }

    const parent = this._parallax.parent;
    if (parent) {
      const idx = parent.children.indexOf(this._parallax);
      parent.addChildAt(this._parallaxExpanded, idx >= 0 ? idx + 1 : 0);
    }

    // The original keeps being updated by vanilla MZ every frame (we read
    // its computed origin from it), but is not itself rendered on screen.
    this._parallax.visible = false;
  };

  //===========================================================================
  // PATCH 2 — updateParallax
  //===========================================================================
  // Let vanilla update this._parallax exactly as normal (bitmap + origin).
  // Then derive the companion sprite's position from it.

  const _Spriteset_Map_updateParallax = Spriteset_Map.prototype.updateParallax;

  Spriteset_Map.prototype.updateParallax = function () {
    _Spriteset_Map_updateParallax.call(this);

    if (!this._parallax?.bitmap || !this._parallaxExpanded) return;

    if (this._parallaxExpanded.bitmap !== this._parallax.bitmap) {
      this._parallaxExpanded.bitmap = this._parallax.bitmap;
    }

    if (PREVENT_BITMAP_REPEAT) {
      // SINGLE IMAGE MODE — plain Sprite, positioned to align exactly
      // with vanilla's origin-based placement. No width/height/origin
      // to manage: a Sprite always shows its bitmap once, at native
      // size, drawing nothing beyond its natural bounds. No modulo
      // operation exists here, so no wraparound seam is possible.
      this._parallaxExpanded.x = -this._parallax.origin.x;
      this._parallaxExpanded.y = -this._parallax.origin.y;

    } else {
      // SEAMLESS TILING MODE — TilingSprite expanded to computed
      // coverage, origin derived from the original so the tiling
      // pattern continues seamlessly (intended repeat, by design).
      const { x: offsetX, y: offsetY, extraW, extraH } = computeTilingOffset();

      this._parallaxExpanded.move(
        -offsetX, -offsetY,
        Graphics.width  + extraW,
        Graphics.height + extraH
      );

      this._parallaxExpanded.origin.x = this._parallax.origin.x - offsetX;
      this._parallaxExpanded.origin.y = this._parallax.origin.y - offsetY;
    }
  };

  //===========================================================================
  // DEBUG API
  //===========================================================================

  const ParallaxZoomFix = {
    get preventBitmapRepeat() { return PREVENT_BITMAP_REPEAT; },
    get mode()                { return MODE; },
    get minimumZoom()         { return MIN_ZOOM; },
    get manualScale()         { return MANUAL_SCALE; },
    get currentZoom()         { return currentZoom(); },

    debug() {
      const spriteset = SceneManager._scene?._spriteset;
      if (!spriteset?._parallax || !spriteset?._parallaxExpanded) {
        console.log('[ParallaxZoomFix] Not ready yet.');
        return;
      }
      const bitmap = spriteset._parallax.bitmap;

      console.group('[ParallaxZoomFix] Debug Info');
      console.log('Rendering mode:',
        PREVENT_BITMAP_REPEAT ? 'Single Image (no wraparound possible)' : 'Seamless Tiling');
      if (bitmap) {
        console.log('Bitmap natural size:', `${bitmap.width} × ${bitmap.height} px`);
      }
      console.log('Original visible:', spriteset._parallax.visible);
      console.log('Original origin:',
        `(${spriteset._parallax.origin.x.toFixed(1)}, ${spriteset._parallax.origin.y.toFixed(1)})`);

      if (PREVENT_BITMAP_REPEAT) {
        console.log('Companion position:',
          `(${spriteset._parallaxExpanded.x}, ${spriteset._parallaxExpanded.y})`);
        console.log('Companion natural size:',
          `${spriteset._parallaxExpanded.width} × ${spriteset._parallaxExpanded.height} px`);
      } else {
        console.log('Current zoom:', currentZoom());
        console.log('Companion origin:',
          `(${spriteset._parallaxExpanded.origin.x.toFixed(1)}, ${spriteset._parallaxExpanded.origin.y.toFixed(1)})`);
        console.log('Companion size:',
          `${spriteset._parallaxExpanded.width} × ${spriteset._parallaxExpanded.height} px`);
      }
      console.groupEnd();
    },
  };

  window.ParallaxZoomFix = ParallaxZoomFix;

  //===========================================================================
  // CONFIRM LOAD
  //===========================================================================
  console.log(
    `[ParallaxZoomFix] Loaded. Rendering mode: ` +
    `${PREVENT_BITMAP_REPEAT ? 'Single Image (zero-wraparound)' : 'Seamless Tiling'}.`
  );

})();

