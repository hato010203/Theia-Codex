//=============================================================================
// ABS_HUD.js
//=============================================================================
/*:
 * @target MZ
 * @plugindesc [ABS] HUD — HP gauge, SP arc, OD star, enemy HP display,
 * damage/alert popups. Depends on ABS_Core, ABS_Character, ABS_Battle.
 * Load after all three.
 * @author Claude (Anthropic AI)
 *
 * @help
 * ============================================================
 * ABS_HUD — Player Interface Layer
 * ============================================================
 *
 * Design Philosophy (from HUD spec):
 *   "The HUD should support the action, not compete with it."
 *   Players should look at the character and battle first,
 *   the UI second.
 *
 * ============================================================
 * ELEMENTS (priority order)
 * ============================================================
 *
 * 1. HP GAUGE  (always visible, bottom-center)
 *    Horizontal capsule bar. Shows: Lv.N | current/max HP.
 *    A thin grey AP overlay erodes from the right as Armor
 *    Points deplete, visualizing the armor being worn down.
 *    Redraws only when HP, MaxHP, AP, MaxAP, or Level change.
 *
 * 2. SP GAUGE  (contextual — around the active character)
 *    Curved arc beneath the player sprite. Appears when SP
 *    is consumed or recovering. Fades out after a short delay
 *    once SP returns to full. Shrinks symmetrically from both
 *    ends as SP depletes.
 *
 * 3. OD GAUGE  (right of HP bar — "a star becomes brighter")
 *    A canvas-drawn star whose visual intensity, size, and glow
 *    scale with the OverDrive gauge ratio:
 *      0%   ☆  hollow, dim
 *      25%  ✦  slightly filled
 *      50%  ✧  half-bright
 *      75%  ✶  nearly full
 *      100% ✹  full glow + "READY" label + gentle pulse
 *    Redraws when OD ratio changes meaningfully.
 *
 * 4. ENEMY HP  (top-center, attack-triggered)
 *    Appears when the player hits an enemy. Shows the enemy's
 *    name and a horizontal HP bar. Fades after ENEMY_HP_VISIBLE_FRAMES
 *    of inactivity. Only one enemy shown at a time (last hit).
 *
 * ============================================================
 * EVENTS LISTENED (ABS.on)
 * ============================================================
 *   'battle:hit'         → set target enemy, reset visibility timer
 *   'character:apChanged'→ refresh HP bar AP overlay
 *   'character:odChanged'→ refresh OD star
 *   'character:odReady'  → trigger OD pulse animation
 *   'character:staminaChanged' → refresh SP arc
 *   'battle:playerDamaged'     → flash HP bar
 * ============================================================
 */

'use strict';

if (typeof ABS === 'undefined') {
  throw new Error('ABS_HUD.js requires ABS_Core.js to be loaded first.');
}
if (!ABS.Character) {
  throw new Error('ABS_HUD.js requires ABS_Character.js to be loaded first.');
}

ABS.registerPlugin('ABS_HUD', '1.0.0', ['ABS_Core', 'ABS_Character']);

//=============================================================================
// ABS.HUD namespace
//=============================================================================
ABS.HUD = (() => {

  //===========================================================================
  // CONSTANTS — tune these to adjust look and feel
  //===========================================================================

  // HP Bar
  const HP_BAR_WIDTH          = 280;  // px
  const HP_BAR_HEIGHT         = 18;   // px
  const HP_BAR_BOTTOM_MARGIN  = 36;   // px from screen bottom
  const HP_BAR_LEVEL_GAP      = 12;   // px between level label and bar

  // SP Ring (stamina): small circular gauge at the character's upper left.
  // Remaining stamina is coloured by tier; consumed stamina is black.
  const SP_RING_SIZE           = 36;      // bitmap px (square)
  const SP_RING_RADIUS         = 12;      // px
  const SP_RING_THICKNESS      = 4;       // px
  const SP_RING_OFFSET_X       = -48;     // px from the feet anchor: left of the shield, clear of the body
  const SP_RING_OFFSET_Y       = -96;     // px from the feet anchor: above the head, upper left
  const SP_RING_CONSUMED_COLOR = '#000000';
  const SP_ARC_FADE_SPEED      = 18;      // opacity units/frame

  // OD Star
  const OD_STAR_SIZE          = 48;   // px (bounding box)
  const OD_STAR_POINTS        = 5;    // star arms
  const OD_PULSE_SPEED        = 0.08; // radians/frame for pulse wave
  const OD_LABEL_FONT_SIZE    = 11;   // px for "READY" label

  // Enemy HP
  const ENEMY_HP_BAR_WIDTH    = 200;  // px
  const ENEMY_HP_BAR_HEIGHT   = 14;   // px
  const ENEMY_HP_TOP_MARGIN   = 48;   // px from screen top
  const ENEMY_HP_VISIBLE_FRAMES = 180; // frames before fade (~3s)
  const ENEMY_HP_FADE_SPEED   = 8;    // opacity units/frame

  // Damage/alert popups
  const POPUP_LIFE            = 40;   // frames
  const POPUP_VY              = -1;   // px/frame rise speed
  const CRIT_POPUP_LIFE       = 55;   // frames a critical popup lives
  const CRIT_POP_FRAMES       = 10;   // a critical popup starts large and settles over this many frames
  const CRIT_POP_START_SCALE  = 1.8;
  const ALERT_POPUP_LIFE      = 75;
  const ALERT_POPUP_VY        = -0.4;
  const ALERT_POPUP_RISE_TIME = 20;

  // SP arc colour tiers by remaining stamina ratio; grey while exhausted
  const SP_COLOR_GREEN  = '#33ff55'; // 100% - 51%
  const SP_COLOR_YELLOW = '#ffd633'; // 50% - 21%
  const SP_COLOR_ORANGE = '#ff8a1f'; // 20% - 11%
  const SP_COLOR_RED    = '#ff3030'; // 10% and below
  const SP_COLOR_GREY   = '#8a8a8a'; // exhausted

  function _spColor(ratio, exhausted) {
    if (exhausted)   return SP_COLOR_GREY;
    if (ratio > 0.5) return SP_COLOR_GREEN;
    if (ratio > 0.2) return SP_COLOR_YELLOW;
    if (ratio > 0.1) return SP_COLOR_ORANGE;
    return SP_COLOR_RED;
  }

  //===========================================================================
  // HELPERS
  //===========================================================================

  function _drawRoundedRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.arcTo(x + w, y,     x + w, y + r,     r);
    ctx.lineTo(x + w, y + h - r);
    ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
    ctx.lineTo(x + r, y + h);
    ctx.arcTo(x, y + h,     x, y + h - r,     r);
    ctx.lineTo(x, y + r);
    ctx.arcTo(x, y,         x + r, y,         r);
    ctx.closePath();
  }

  function _drawStar(ctx, cx, cy, outerR, innerR, points, rotation) {
    const step = Math.PI / points;
    ctx.beginPath();
    for (let i = 0; i < points * 2; i++) {
      const r = i % 2 === 0 ? outerR : innerR;
      const angle = i * step + rotation;
      const x = cx + r * Math.cos(angle - Math.PI / 2);
      const y = cy + r * Math.sin(angle - Math.PI / 2);
      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    }
    ctx.closePath();
  }

  //===========================================================================
  // SECTION 1 — HP BAR
  // Screen-fixed sprite on Scene_Map. Redraws on stat change.
  //===========================================================================

  function _createHpBarSprite() {
    const totalW = HP_BAR_WIDTH + 70; // room for "Lv. N" label
    const totalH = Math.max(HP_BAR_HEIGHT + 8, 28);
    const sprite = new Sprite(new Bitmap(totalW, totalH));
    sprite.anchor.x = 0.5;
    sprite.anchor.y = 0;
    sprite._absLastHp   = null;
    sprite._absLastMhp  = null;
    sprite._absLastAp   = null;
    sprite._absLastMhAp = null;
    sprite._absLastLv   = null;
    sprite._absFlash    = 0; // flash countdown on damage
    return sprite;
  }

  function _redrawHpBar(sprite, hp, mhp, ap, maxAp, level) {
    const bitmap = sprite.bitmap;
    bitmap.clear();
    const ctx  = bitmap.context;
    const barX = 70;
    const barY = (bitmap.height - HP_BAR_HEIGHT) / 2;
    const r    = HP_BAR_HEIGHT / 2;
    const ratio = mhp > 0 ? ABS.Math2.clamp(hp / mhp, 0, 1) : 0;
    const apRatio = maxAp > 0 ? ABS.Math2.clamp(ap / maxAp, 0, 1) : 1;

    // Level label
    bitmap.textColor    = '#ffffff';
    bitmap.outlineColor = 'rgba(0,0,0,0.6)';
    bitmap.outlineWidth = 3;
    bitmap.fontSize     = 16;
    bitmap.drawText(`Lv. ${level}`, 0, 0, barX - HP_BAR_LEVEL_GAP, bitmap.height, 'right');

    // Background
    ctx.save();
    _drawRoundedRect(ctx, barX, barY, HP_BAR_WIDTH, HP_BAR_HEIGHT, r);
    ctx.fillStyle   = 'rgba(20,20,20,0.85)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.lineWidth   = 2;
    ctx.stroke();
    ctx.restore();

    // HP fill (green gradient)
    if (ratio > 0) {
      ctx.save();
      _drawRoundedRect(ctx, barX, barY, HP_BAR_WIDTH, HP_BAR_HEIGHT, r);
      ctx.clip();
      const grad = ctx.createLinearGradient(barX, 0, barX + HP_BAR_WIDTH, 0);
      // Color shifts from green → yellow → red as HP depletes
      if (ratio > 0.5) {
        grad.addColorStop(0, '#7ee84a');
        grad.addColorStop(1, '#bdf24a');
      } else if (ratio > 0.25) {
        grad.addColorStop(0, '#e8c84a');
        grad.addColorStop(1, '#f2e04a');
      } else {
        grad.addColorStop(0, '#e84a4a');
        grad.addColorStop(1, '#f27a4a');
      }
      ctx.fillStyle = grad;
      ctx.fillRect(barX, barY, HP_BAR_WIDTH * ratio, HP_BAR_HEIGHT);
      ctx.restore();
    }

    // AP overlay — thin grey erosion line on top of the HP fill
    // Shows as a dark band on the RIGHT side of the HP bar,
    // representing armor that has been worn down.
    if (maxAp > 0 && apRatio < 1) {
      ctx.save();
      _drawRoundedRect(ctx, barX, barY, HP_BAR_WIDTH, HP_BAR_HEIGHT, r);
      ctx.clip();
      const apFilledW = HP_BAR_WIDTH * apRatio;
      const apErodeW  = HP_BAR_WIDTH - apFilledW;
      // Eroded zone: semi-transparent dark overlay on the right
      ctx.fillStyle = 'rgba(180,180,180,0.35)';
      ctx.fillRect(barX + apFilledW, barY, apErodeW, HP_BAR_HEIGHT);
      // Thin bright line at the erosion edge
      ctx.fillStyle = 'rgba(255,255,255,0.6)';
      ctx.fillRect(barX + apFilledW - 1, barY, 2, HP_BAR_HEIGHT);
      ctx.restore();
    }

    bitmap.baseTexture.update();

    // HP current/max text
    bitmap.textColor    = '#ffffff';
    bitmap.outlineColor = 'rgba(0,0,0,0.7)';
    bitmap.outlineWidth = 3;
    bitmap.fontSize     = 13;
    bitmap.drawText(`${hp} / ${mhp}`, barX, 0, HP_BAR_WIDTH, bitmap.height, 'center');
  }

  function _updateHpBar(sprite) {
    if (!sprite) return;
    const actor = ABS.getLeader();
    if (!actor) return;

    const actorData = ABS.Character.getActorData(actor);
    const hp  = actor.hp;
    const mhp = actor.mhp;
    const ap  = actorData?.ap    ?? 0;
    const mAp = actorData?.maxAp ?? 0;
    const lv  = actor.level;

    if (hp   !== sprite._absLastHp   || mhp !== sprite._absLastMhp ||
        ap   !== sprite._absLastAp   || mAp !== sprite._absLastMhAp ||
        lv   !== sprite._absLastLv) {
      _redrawHpBar(sprite, hp, mhp, ap, mAp, lv);
      sprite._absLastHp   = hp;
      sprite._absLastMhp  = mhp;
      sprite._absLastAp   = ap;
      sprite._absLastMhAp = mAp;
      sprite._absLastLv   = lv;
    }

    // Damage flash: briefly tint red
    if (sprite._absFlash > 0) {
      sprite.setBlendColor([255, 0, 0, Math.round(sprite._absFlash * 4)]);
      sprite._absFlash--;
    } else {
      sprite.setBlendColor([0, 0, 0, 0]);
    }
  }

  //===========================================================================
  // SECTION 2 — SP ARC (stamina)
  // World-space sprite on Spriteset_Map. Follows the active character.
  //===========================================================================

  // Circular stamina gauge. Full ring = consumed (black), remaining arc
  // drawn clockwise from 12 o'clock in the tier colour.
  function _redrawSpArc(sprite, ratio, color) {
    const bitmap = sprite.bitmap;
    bitmap.clear();
    const ctx = bitmap.context;
    const c   = SP_RING_SIZE / 2;
    const r   = SP_RING_RADIUS;
    const t   = SP_RING_THICKNESS;

    // White outline so the ring reads on dark backgrounds
    ctx.save();
    ctx.beginPath();
    ctx.arc(c, c, r, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth   = t + 3;
    ctx.stroke();
    ctx.restore();

    // Full ring in the consumed colour (black)
    ctx.save();
    ctx.beginPath();
    ctx.arc(c, c, r, 0, Math.PI * 2);
    ctx.strokeStyle = SP_RING_CONSUMED_COLOR;
    ctx.lineWidth   = t;
    ctx.stroke();
    ctx.restore();

    // Remaining stamina, clockwise from 12 o'clock
    if (ratio > 0) {
      const start = -Math.PI / 2;
      const end   = start + Math.PI * 2 * Math.min(1, ratio);
      ctx.save();
      ctx.beginPath();
      ctx.arc(c, c, r, start, end);
      ctx.strokeStyle = color;
      ctx.lineWidth   = t;
      ctx.stroke();
      ctx.restore();
    }

    bitmap.baseTexture.update();
  }

  function _updateSpArc(spriteset) {
    const actor = ABS.getLeader();
    if (!actor) return;

    const actorData = ABS.Character.getActorData(actor);
    const ratio = actorData
      ? ABS.Character.staminaRatio(actorData)
      : 1;

    // No sprite yet and SP is full: nothing to show
    if (!spriteset._absSpArcSprite && ratio >= 1) return;

    if (!spriteset._absSpArcSprite) {
      const sprite = new Sprite(new Bitmap(SP_RING_SIZE, SP_RING_SIZE));
      sprite.anchor.x = 0.5;
      sprite.anchor.y = 0.5;
      sprite.opacity  = 0;
      sprite._absLastRatio    = -1;
      sprite._absColorIndex   = 0;
      spriteset._tilemap.addChild(sprite);
      spriteset._absSpArcSprite = sprite;
    }

    const sprite = spriteset._absSpArcSprite;

    // Exhausted: grey gauge
    const exhausted = ABS.Battle.isExhausted;
    const color     = _spColor(ratio, exhausted);

    // Redraw when the length or the colour tier changes
    if (Math.abs(ratio - sprite._absLastRatio) > 0.002 || color !== sprite._absLastColor) {
      _redrawSpArc(sprite, ratio, color);
      sprite._absLastRatio = ratio;
      sprite._absLastColor = color;
    }

    // Upper-left of the active player, clear of the body
    const playerSpr = spriteset._characterSprites?.find(
      s => s._character === $gamePlayer
    );
    if (playerSpr) {
      sprite.x = playerSpr.x + SP_RING_OFFSET_X;
      sprite.y = playerSpr.y + SP_RING_OFFSET_Y;
    }

    // Fade in when SP < 100%, fade out when back to full
    const target = ratio < 1 ? 255 : 0;
    if (sprite.opacity < target) {
      sprite.opacity = Math.min(target, sprite.opacity + SP_ARC_FADE_SPEED);
    } else if (sprite.opacity > target) {
      sprite.opacity = Math.max(target, sprite.opacity - SP_ARC_FADE_SPEED);
    }
  }

  //===========================================================================
  // SECTION 3 — OD STAR GAUGE
  // Screen-fixed sprite, positioned right of the HP bar.
  // "A star gradually becomes brighter."
  //===========================================================================

  let _odPulseAngle = 0; // for the ready-state pulse animation

  function _createOdStarSprite() {
    // Extra height for the "READY" label below the star
    const h = OD_STAR_SIZE + 20;
    const sprite = new Sprite(new Bitmap(OD_STAR_SIZE, h));
    sprite.anchor.x = 0.5;
    sprite.anchor.y = 0;
    sprite._absLastOdRatio  = -1;
    sprite._absOdReady      = false;
    sprite._absPulseScale   = 1.0;
    sprite._absPulseDir     = 1;
    return sprite;
  }

  function _redrawOdStar(sprite, ratio, isReady) {
    const bitmap = sprite.bitmap;
    bitmap.clear();
    const ctx = bitmap.context;
    const cx  = OD_STAR_SIZE / 2;
    const cy  = OD_STAR_SIZE / 2;

    // Star geometry: outer and inner radius scale with ratio
    const maxOuter = OD_STAR_SIZE * 0.42;
    const minOuter = OD_STAR_SIZE * 0.18;
    const outerR   = minOuter + (maxOuter - minOuter) * ratio;
    const innerR   = outerR * 0.4;

    // Glow: shadow blur scales with ratio (canvas shadow)
    const glowAlpha  = 0.15 + ratio * 0.6;
    const glowRadius = ratio * 14;

    // Color interpolation: grey → gold → white
    const r = Math.round(180 + 75 * ratio);
    const g = Math.round(160 + 95 * ratio);
    const b = Math.round(60  + 195 * ratio);
    const starColor = `rgb(${r},${g},${b})`;

    // Outer glow (drawn first, behind star)
    if (ratio > 0.1) {
      ctx.save();
      ctx.shadowColor  = starColor;
      ctx.shadowBlur   = glowRadius;
      ctx.globalAlpha  = glowAlpha;
      _drawStar(ctx, cx, cy, outerR * 1.3, innerR * 1.3, OD_STAR_POINTS, 0);
      ctx.fillStyle = starColor;
      ctx.fill();
      ctx.restore();
    }

    // Star body
    ctx.save();
    ctx.shadowColor = starColor;
    ctx.shadowBlur  = ratio > 0.8 ? 8 : 0;
    _drawStar(ctx, cx, cy, outerR, innerR, OD_STAR_POINTS, 0);

    if (ratio <= 0.05) {
      // Empty: just outline
      ctx.strokeStyle = 'rgba(200,200,200,0.4)';
      ctx.lineWidth   = 1.5;
      ctx.stroke();
    } else {
      ctx.fillStyle = starColor;
      ctx.fill();
      // Add a bright inner highlight at high charge
      if (ratio > 0.6) {
        _drawStar(ctx, cx, cy, outerR * 0.55, innerR * 0.55, OD_STAR_POINTS, 0);
        ctx.fillStyle = `rgba(255,255,255,${(ratio - 0.6) * 1.5})`;
        ctx.fill();
      }
    }
    ctx.restore();

    // "READY" label when full
    if (isReady) {
      bitmap.textColor    = '#ffe066';
      bitmap.outlineColor = 'rgba(0,0,0,0.8)';
      bitmap.outlineWidth = 2;
      bitmap.fontSize     = OD_LABEL_FONT_SIZE;
      bitmap.drawText('READY', 0, OD_STAR_SIZE + 2, OD_STAR_SIZE, 14, 'center');
    }

    bitmap.baseTexture.update();
  }

  function _updateOdStar(sprite) {
    if (!sprite) return;
    const actor = ABS.getLeader();
    if (!actor) return;

    const actorData = ABS.Character.getActorData(actor);
    if (!actorData) return;

    const ratio   = actorData.maxOd > 0
      ? ABS.Math2.clamp(actorData.od / actorData.maxOd, 0, 1)
      : 0;
    const isReady = ratio >= 1;

    // Pulse animation when full
    if (isReady) {
      _odPulseAngle += OD_PULSE_SPEED;
      const pulse = 1 + Math.sin(_odPulseAngle) * 0.06;
      sprite.scale.x = sprite.scale.y = pulse;
    } else {
      sprite.scale.x = sprite.scale.y = 1;
    }

    // Redraw on meaningful ratio change or ready-state transition
    if (Math.abs(ratio - sprite._absLastOdRatio) > 0.005 ||
        isReady !== sprite._absOdReady) {
      _redrawOdStar(sprite, ratio, isReady);
      sprite._absLastOdRatio = ratio;
      sprite._absOdReady     = isReady;
    }
  }

  //===========================================================================
  // SECTION 4 — ENEMY HP BAR
  // Screen-fixed, top-center. Shows on hit, fades after inactivity.
  //===========================================================================

  let _enemyHpTarget     = null; // current targeted enemy data
  let _enemyHpEvent      = null; // current targeted enemy event
  let _enemyHpTimer      = 0;    // visibility countdown
  let _enemyHpOpacity    = 0;    // current opacity (for smooth fade)

  // Called from Battle when player hits an enemy
  function setEnemyTarget(event, data) {
    _enemyHpTarget  = data;
    _enemyHpEvent   = event;
    _enemyHpTimer   = ENEMY_HP_VISIBLE_FRAMES;
  }

  function _createEnemyHpSprite() {
    const totalW = ENEMY_HP_BAR_WIDTH + 40;
    const totalH = ENEMY_HP_BAR_HEIGHT + 28; // room for name above bar
    const sprite = new Sprite(new Bitmap(totalW, totalH));
    sprite.anchor.x     = 0.5;
    sprite.anchor.y     = 0;
    sprite.opacity      = 0;
    sprite._absLastHp   = null;
    sprite._absLastMhp  = null;
    sprite._absLastName = null;
    return sprite;
  }

  function _redrawEnemyHp(sprite, name, hp, maxHp) {
    const bitmap = sprite.bitmap;
    bitmap.clear();
    const ctx   = bitmap.context;
    const barX  = 20;
    const barY  = 20;
    const r     = ENEMY_HP_BAR_HEIGHT / 2;
    const ratio = maxHp > 0 ? ABS.Math2.clamp(hp / maxHp, 0, 1) : 0;

    // Name
    bitmap.textColor    = '#ffffff';
    bitmap.outlineColor = 'rgba(0,0,0,0.7)';
    bitmap.outlineWidth = 3;
    bitmap.fontSize     = 14;
    bitmap.drawText(name, barX, 0, ENEMY_HP_BAR_WIDTH, 18, 'center');

    // Background
    ctx.save();
    _drawRoundedRect(ctx, barX, barY, ENEMY_HP_BAR_WIDTH, ENEMY_HP_BAR_HEIGHT, r);
    ctx.fillStyle   = 'rgba(20,20,20,0.85)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.7)';
    ctx.lineWidth   = 1.5;
    ctx.stroke();
    ctx.restore();

    // Fill
    if (ratio > 0) {
      ctx.save();
      _drawRoundedRect(ctx, barX, barY, ENEMY_HP_BAR_WIDTH, ENEMY_HP_BAR_HEIGHT, r);
      ctx.clip();
      ctx.fillStyle = ratio > 0.5 ? '#e84a4a' : ratio > 0.25 ? '#e8904a' : '#e8c84a';
      ctx.fillRect(barX, barY, ENEMY_HP_BAR_WIDTH * ratio, ENEMY_HP_BAR_HEIGHT);
      ctx.restore();
    }

    bitmap.baseTexture.update();
  }

  // Name above the enemy HP bar: the enemy database name when the event has
  // an <enemy: id, ...> tag, else the event's own name, else 'Enemy'.
  // Game_Event.event is a method, so it must be called.
  function _enemyDisplayName(data, event) {
    const dbEnemy = data?.enemyId ? $dataEnemies?.[data.enemyId] : null;
    if (dbEnemy?.name) return dbEnemy.name;
    const dbEvent = event && typeof event.event === 'function' ? event.event() : null;
    return dbEvent?.name || 'Enemy';
  }

  function _updateEnemyHp(sprite) {
    if (!sprite) return;

    if (_enemyHpTimer > 0) {
      _enemyHpTimer--;
      _enemyHpOpacity = Math.min(255, _enemyHpOpacity + ENEMY_HP_FADE_SPEED * 2);
    } else {
      _enemyHpOpacity = Math.max(0, _enemyHpOpacity - ENEMY_HP_FADE_SPEED);
      if (_enemyHpOpacity <= 0) {
        _enemyHpTarget = null;
        _enemyHpEvent  = null;
      }
    }

    sprite.opacity = _enemyHpOpacity;

    if (!_enemyHpTarget || _enemyHpOpacity <= 0) return;

    const hp    = _enemyHpTarget.hp    ?? 0;
    const maxHp = _enemyHpTarget.maxHp ?? 1;
    const name  = _enemyDisplayName(_enemyHpTarget, _enemyHpEvent);

    if (hp   !== sprite._absLastHp   ||
        maxHp !== sprite._absLastMhp  ||
        name  !== sprite._absLastName) {
      _redrawEnemyHp(sprite, name, hp, maxHp);
      sprite._absLastHp   = hp;
      sprite._absLastMhp  = maxHp;
      sprite._absLastName = name;
    }
  }

  //===========================================================================
  // SECTION 5 — DAMAGE / ALERT POPUPS
  // World-space sprites on Spriteset_Map. Moved here from ABS_Battle/AI.
  //===========================================================================

  // These methods are added to Spriteset_Map.prototype so they can be
  // called from anywhere with SceneManager._scene._spriteset.

  if (!Spriteset_Map.prototype.createAbsDamagePopup) {
    Spriteset_Map.prototype.createAbsDamagePopup = function (event, value, opts) {
      const crit = !!(opts && opts.critical);
      const W = crit ? 160 : 120;
      const H = crit ? 64 : 48;
      const sprite = new Sprite(new Bitmap(W, H));
      sprite.bitmap.fontSize     = crit ? 38 : 24;
      sprite.bitmap.fontBold     = crit;
      sprite.bitmap.textColor    = crit ? '#ffd23a' : '#ff4444';
      sprite.bitmap.outlineColor = crit ? 'rgba(120,0,0,0.9)' : 'rgba(0,0,0,0.6)';
      sprite.bitmap.outlineWidth = crit ? 5 : 3;
      sprite.bitmap.drawText(String(value), 0, 0, W, H, 'center');
      sprite.anchor.x = 0.5;
      sprite.anchor.y = 1;
      if (crit) sprite._absPopFrames = CRIT_POP_FRAMES;   // starts large, settles to normal size

      const tgt = event === $gamePlayer
        ? this._characterSprites?.find(s => s._character === $gamePlayer)
        : this._characterSprites?.find(s => s._character === event);

      if (tgt) { sprite.x = tgt.x; sprite.y = tgt.y - 24; }

      sprite._absLife = crit ? CRIT_POPUP_LIFE : POPUP_LIFE;
      sprite._absVy   = POPUP_VY;
      if (!this._absPopups) this._absPopups = [];
      this._tilemap.addChild(sprite);
      this._absPopups.push(sprite);
    };
  }

  if (!Spriteset_Map.prototype.createAbsAlertPopup) {
    Spriteset_Map.prototype.createAbsAlertPopup = function (event, text, color) {
      const isAlert = text === '!';
      const w = isAlert ? 48 : 80;
      const sprite = new Sprite(new Bitmap(w, 40));
      sprite.bitmap.fontSize     = isAlert ? 28 : 16;
      sprite.bitmap.fontBold     = isAlert;
      sprite.bitmap.textColor    = color;
      sprite.bitmap.outlineColor = 'rgba(0,0,0,0.7)';
      sprite.bitmap.outlineWidth = 3;
      sprite.bitmap.drawText(text, 0, 0, w, 40, 'center');
      sprite.anchor.x = 0.5;
      sprite.anchor.y = 1;

      const tgt = this._characterSprites?.find(s => s._character === event);
      if (tgt) { sprite.x = tgt.x; sprite.y = tgt.y - 44; }

      sprite._absLife      = ALERT_POPUP_LIFE;
      sprite._absVy        = ALERT_POPUP_VY;
      sprite._absRiseTime  = ALERT_POPUP_RISE_TIME;
      if (!this._absPopups) this._absPopups = [];
      this._tilemap.addChild(sprite);
      this._absPopups.push(sprite);
    };
  }

  //===========================================================================
  // SECTION 6 — SPRITESET_MAP HOOK
  // Popup tick + SP arc. World-space elements.
  //===========================================================================

  const _Spriteset_Map_initialize = Spriteset_Map.prototype.initialize;
  Spriteset_Map.prototype.initialize = function () {
    _Spriteset_Map_initialize.call(this);
    this._absPopups       = [];
    this._absSpArcSprite  = null;
    this._absProjectileSprites = new Map();
    this._absAfterimageSprites = new Map();
    this._absGuardSprite  = null;
    this._absSenseConeSprites = null;
  };

  const _Spriteset_Map_update = Spriteset_Map.prototype.update;
  Spriteset_Map.prototype.update = function () {
    _Spriteset_Map_update.call(this);

    // Tick popups (damage numbers + alert text)
    // Time stop freezes popups: an empty loop range skips them
    const popupsFrozen = ABS.TimeStop?.isFrozen?.() === true;
    for (let i = popupsFrozen ? -1 : this._absPopups.length - 1; i >= 0; i--) {
      const s = this._absPopups[i];
      if (s._absPopFrames > 0) {
        const k = s._absPopFrames / CRIT_POP_FRAMES;   // 1 -> 0
        s.scale.x = s.scale.y = 1 + (CRIT_POP_START_SCALE - 1) * k;
        s._absPopFrames--;
      }
      if (s._absRiseTime !== undefined) {
        if (s._absRiseTime > 0) { s.y += s._absVy; s._absRiseTime--; }
      } else {
        s.y += s._absVy;
      }
      s._absLife--;
      if (s._absLife <= 0) {
        this._tilemap.removeChild(s);
        this._absPopups.splice(i, 1);
      }
    }

    // SP arc
    _updateSpArc(this);
  };

  //===========================================================================
  // SECTION 7 — SCENE_MAP HOOK
  // HP bar, OD star, Enemy HP. Screen-fixed elements.
  //===========================================================================

  const _Scene_Map_createDisplayObjects = Scene_Map.prototype.createDisplayObjects;
  Scene_Map.prototype.createDisplayObjects = function () {
    _Scene_Map_createDisplayObjects.call(this);

    // HP Bar
    this._absHpBarSprite = _createHpBarSprite();
    this._absHpBarSprite.x = Graphics.boxWidth / 2;
    this._absHpBarSprite.y = Graphics.boxHeight - HP_BAR_BOTTOM_MARGIN;
    this.addChild(this._absHpBarSprite);

    // OD Star — right of HP bar
    this._absOdStarSprite = _createOdStarSprite();
    this._absOdStarSprite.x =
      Graphics.boxWidth / 2 + HP_BAR_WIDTH / 2 + 10 + OD_STAR_SIZE / 2;
    this._absOdStarSprite.y = Graphics.boxHeight - HP_BAR_BOTTOM_MARGIN - 8;
    this.addChild(this._absOdStarSprite);

    // Enemy HP Bar — top center
    this._absEnemyHpSprite = _createEnemyHpSprite();
    this._absEnemyHpSprite.x = Graphics.boxWidth / 2;
    this._absEnemyHpSprite.y = ENEMY_HP_TOP_MARGIN;
    this.addChild(this._absEnemyHpSprite);
  };

  const _Scene_Map_update = Scene_Map.prototype.update;
  Scene_Map.prototype.update = function () {
    _Scene_Map_update.call(this);
    _updateHpBar(this._absHpBarSprite);
    _updateOdStar(this._absOdStarSprite);
    _updateEnemyHp(this._absEnemyHpSprite);
  };

  //===========================================================================
  // SECTION 8 — EVENT BUS LISTENERS
  //===========================================================================

  // Trigger damage flash on HP bar when player takes damage
  ABS.on('battle:playerDamaged', (damage, source, info) => {
    if (info?.guarded) return; // guarded hits do not flash red
    const scene = SceneManager._scene;
    if (scene?._absHpBarSprite) {
      scene._absHpBarSprite._absFlash = 15;
    }
  });

  // Every HP loss shows its number: the sources emit 'battle:damageNumber'
  // (target, value), where the target is an event or $gamePlayer.
  ABS.on('battle:damageNumber', (target, value, opts) => {
    if (!(value > 0) || !target) return;
    const spriteset = SceneManager._scene?._spriteset;
    spriteset?.createAbsDamagePopup?.(target, value, opts);
  });

  // Set enemy target when player lands a hit
  ABS.on('battle:hit', (attacker, targetEvent, damage, apDamage) => {
    if (!targetEvent) return;
    const data = ABS.Battle?.getEnemyData?.(targetEvent.eventId())
              ?? ABS.getEnemyData?.(targetEvent.eventId());
    if (data) setEnemyTarget(targetEvent, data);
  });

  //===========================================================================
  // PUBLIC API
  //===========================================================================
  return {
    // Allow external code to manually set the enemy HP target
    // (e.g. from ABS_Battle when a hit registers)
    setEnemyTarget,

    // Exposed update functions (for testing)
    _updateHpBar,
    _updateOdStar,
    _updateEnemyHp,
    _updateSpArc,

    // Constants
    HP_BAR_WIDTH,
    HP_BAR_HEIGHT,
    ENEMY_HP_VISIBLE_FRAMES,
  };

})();

//=============================================================================
// Confirm load
//=============================================================================
console.log('[ABS] HUD v1.0.0 loaded.');

