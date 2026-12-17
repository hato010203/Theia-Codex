//=============================================================================
// ABS_Combat.js
//=============================================================================
/*:
 * @target MZ
 * @plugindesc [ABS] Combat — AP damage (Break) and stagger, with one rule for
 * the player and every enemy. Depends on ABS_Core, ABS_Character, ABS_Battle,
 * ABS_Skill. Load after them.
 * @author Claude (Anthropic AI)
 *
 * @param StaggerThreshold
 * @text Stagger threshold
 * @desc A hit staggers its target when its <stagger: n>, less the target's guard, reaches this.
 * @type number
 * @default 10
 *
 * @param StaggerFrames
 * @text Stagger frames
 * @desc How long a stagger lasts, in frames (60 = 1 second).
 * @type number
 * @default 20
 *
 * @param StaggerCooldownFrames
 * @text Stagger cooldown frames
 * @desc After a stagger ends, no new stagger for this many frames. Stops endless stagger combos.
 * @type number
 * @default 60
 *
 * @help
 * ============================================================
 * ABS_Combat — Combat Rules
 * ============================================================
 *
 * This plugin decides how much AP damage a hit does and whether a hit
 * staggers its target. The same rules apply to the player and to every enemy.
 *
 * ============================================================
 * NOTETAGS — AP DAMAGE
 * ============================================================
 *   <apDamage: n>     Base AP damage of a hit.
 *                     Weapon: a melee attack's base.
 *                     Skill:  a skill's base. It replaces the weapon's; a
 *                             projectile has no weapon, so its skill's alone.
 *   <breakBonus: N>   Multiplier on the base, in percent (default 100).
 *                     Weapon and skill may both set it; the two multiply.
 *
 * Rules:
 *   - Melee: the weapon's <apDamage>, unless the skill used sets its own,
 *     which replaces the weapon's.
 *   - Physical or magic alike: the same rule. A projectile has no weapon, so
 *     its skill's <apDamage> alone.
 *   - A target with no AP (maxAp 0) takes no AP damage and never Breaks.
 *
 * ============================================================
 * NOTETAGS — STAGGER
 * ============================================================
 *   <stagger: n>        The stagger a hit carries: a weapon (melee), or a skill
 *                       (a skill's replaces the weapon's), or an enemy's
 *                       database entry (its own shot). Default 0: no stagger.
 *   <staggerGuard: n>   Reduces the stagger a target takes. It counts from:
 *                       the skill the target is casting, its equipment
 *                       (weapons and armors), its database states, and the
 *                       ABS statuses it carries (a status definition's
 *                       staggerGuard value).
 *
 * Rules (the player and enemies alike):
 *   - A hit staggers its target when (stagger - guard) reaches StaggerThreshold.
 *   - A stagger freezes the target (STAGGERED status) and cancels its cast.
 *   - A stagger lasts StaggerFrames. Then StaggerCooldownFrames must run out
 *     (STAGGER_LOCK status) before another stagger can start.
 *   - A stagger does nothing to a target that is still locked.
 *   - A melee Just Guard parry: the attacker takes AP damage from the player's
 *     primary weapon (as a melee hit), and is staggered for the frames it is
 *     given (no threshold). The hit's damage is nullified by ABS_Battle.
 *   - Damage over time (burn ticks) does not stagger.
 *
 * ============================================================
 * EVENTS
 * ============================================================
 *   Break itself is announced by ABS_Character ('character:break').
 *   A stagger ends the player's guard in ABS_Battle, on the frame the player
 *   is incapacitated (it reads the STAGGERED status), and drops buffered actions.
 */

'use strict';

if (typeof ABS === 'undefined') {
  throw new Error('ABS_Combat.js requires ABS_Core.js to be loaded first.');
}

ABS.registerPlugin('ABS_Combat', '1.2.0', ['ABS_Core', 'ABS_Character', 'ABS_Battle', 'ABS_Skill']);

ABS.Combat = (() => {

  //===========================================================================
  // PARAMETERS
  //===========================================================================
  const _params = (typeof PluginManager !== 'undefined' && PluginManager.parameters)
    ? PluginManager.parameters('ABS_Combat') : {};
  const STAGGER_THRESHOLD = Number(_params.StaggerThreshold ?? 10);
  const STAGGER_FRAMES    = Number(_params.StaggerFrames ?? 20);
  const STAGGER_COOLDOWN  = Number(_params.StaggerCooldownFrames ?? 60);

  // The cooldown after a stagger. While it runs, nothing can stagger the
  // target. It has no effect of its own.
  ABS.Character.registerStatus({
    id:             'STAGGER_LOCK',
    label:          'Stagger Lock',
    duration:       0,
    stackable:      false,
    blocksActions:  false,
    blocksMovement: false,
  });

  //===========================================================================
  // AP DAMAGE AMOUNT
  //===========================================================================

  function _has(obj, tag) {
    return !!obj && ABS.Notetag.has(obj, tag);
  }

  function _num(obj, tag) {
    return obj ? ABS.Notetag.getNumber(obj, tag, 0) : 0;
  }

  // A <breakBonus: N> as a multiplier (percent, default 100)
  function _mult(obj) {
    return obj ? ABS.Notetag.getNumber(obj, 'breakBonus', 100) / 100 : 1;
  }

  /**
   * AP damage of one hit, physical or magic alike. A skill's <apDamage> replaces the
   * weapon's; a projectile has no weapon (weapon null), so its skill's alone.
   * @param {Object|null} weapon   — the attacker's primary weapon (melee), or null
   * @param {Object|null} skill    — the skill used, or null (ATTACK)
   * @returns {number} whole AP damage, 0 or more
   */
  function apAmount(weapon, skill) {
    const base = _has(skill, 'apDamage') ? _num(skill, 'apDamage') : _num(weapon, 'apDamage');
    const mult = _mult(weapon) * _mult(skill);
    return Math.max(0, Math.round(base * mult));
  }

  //===========================================================================
  // APPLYING AP DAMAGE
  //===========================================================================

  /**
   * Deal AP to an enemy. An enemy with no AP takes none, so it cannot Break.
   * @returns {number} AP damage actually dealt
   */
  function apHit(eventId, amount, attackerActorData) {
    const charData = ABS.Character.getEnemyCharData(eventId);
    if (!charData || !(charData.maxAp > 0) || !(amount > 0)) return 0;
    return ABS.Character.dealApDamage(charData, amount, { attackerActorData });
  }

  //===========================================================================
  // STAGGER — one rule for the player and for every enemy
  //===========================================================================
  // A target is a reference: { actor } for the player's leader, or { eventId }
  // for an enemy. The stagger state is ABS statuses on the target's char data
  // (ABS_Character): STAGGERED freezes it, STAGGER_LOCK is the cooldown.

  function _stagger(obj) {
    return obj ? ABS.Notetag.getNumber(obj, 'stagger', 0) : 0;
  }

  function _enemyDb(enemyId) {
    return $dataEnemies ? $dataEnemies[enemyId] : null;
  }

  function _entityOf(ref) {
    return ref.actor
      ? ABS.Character.getActorData(ref.actor)
      : ABS.Character.getEnemyCharData(ref.eventId);
  }

  // Alive: the player's HP, or an enemy's battle data
  function _alive(ref) {
    if (ref.actor) return ref.actor.hp > 0;
    const d = ABS.Battle.getEnemyData(ref.eventId);
    return !!d && d.hp > 0;
  }

  // The cast under way for this target (ABS_Skill), or null
  function _castOf(ref) {
    if (!ABS.Skill) return null;
    if (ref.actor) return ABS.Skill.castOf(null);
    const ev = $gameMap ? $gameMap.event(ref.eventId) : null;
    return ev ? ABS.Skill.castOf(ev) : null;
  }

  // The guard: the sum of <staggerGuard> the target has on the skill it is
  // casting, its equipment and database states (the player), and the ABS
  // statuses it carries.
  function _guardOf(ref) {
    let guard = 0;
    const cast = _castOf(ref);
    if (cast) guard += ABS.Notetag.getNumber($dataSkills[cast.skillId], 'staggerGuard', 0);
    if (ref.actor) {
      for (const eq of ref.actor.equips()) {
        if (eq) guard += ABS.Notetag.getNumber(eq, 'staggerGuard', 0);
      }
      for (const st of ref.actor.states()) {
        if (st) guard += ABS.Notetag.getNumber(st, 'staggerGuard', 0);
      }
    }
    const entity = _entityOf(ref);
    if (entity && entity.statuses) {
      for (const [, entry] of entity.statuses) {
        guard += Number(entry.def?.staggerGuard ?? 0);
      }
    }
    return guard;
  }

  // Cancel the target's cast (ABS_Skill): the player's, or the enemy's
  function _cancelCast(ref) {
    if (!ABS.Skill) return;
    if (ref.actor) {
      ABS.Skill.cancelCast(null);
    } else {
      const ev = $gameMap ? $gameMap.event(ref.eventId) : null;
      if (ev) ABS.Skill.cancelCast(ev);
    }
  }

  // The stagger itself, with no threshold: frozen for `frames`, the cast
  // cancelled, and the lock set for the frames plus the cooldown.
  // Nothing staggers a locked target.
  function _apply(ref, frames) {
    if (!_alive(ref)) return false;
    const entity = _entityOf(ref);
    if (!entity) return false;
    if (ABS.Character.hasStatus(entity, 'STAGGERED') || ABS.Character.hasStatus(entity, 'STAGGER_LOCK')) return false;
    ABS.Character.applyStatus(entity, 'STAGGERED', frames);
    ABS.Character.applyStatus(entity, 'STAGGER_LOCK', frames + STAGGER_COOLDOWN);
    _cancelCast(ref);
    return true;
  }

  // A hit with stagger n: it staggers when n, less the target's guard, reaches
  // the threshold. A hit with no stagger (n 0) never does.
  function _hit(ref, n) {
    if (!(n > 0)) return false;
    if (Math.max(0, n - _guardOf(ref)) < STAGGER_THRESHOLD) return false;
    return _apply(ref, STAGGER_FRAMES);
  }

  //===========================================================================
  // HITS
  //===========================================================================

  // The stagger of a hit: a skill's <stagger> replaces the weapon's, as its <apDamage> does
  function _staggerOf(weapon, skill) {
    if (skill && ABS.Notetag.has(skill, 'stagger')) return _stagger(skill);
    return _stagger(weapon);
  }

  /**
   * A hit on an enemy, physical or magic alike: AP and stagger from the weapon, or from the
   * skill when the skill sets them. ATTACK passes no skill; a projectile passes no weapon.
   * @param {number} eventId
   * @param {Object|null} weapon            — the primary-hand weapon (melee), or null
   * @param {Object|null} skill             — the skill used, or null
   * @param {Object|null} attackerActorData — the attacking actor's char data
   * @returns {number} AP damage dealt
   */
  function hitEnemy(eventId, weapon, skill, attackerActorData) {
    const dealt = apHit(eventId, apAmount(weapon, skill), attackerActorData);
    _hit({ eventId }, _staggerOf(weapon, skill));
    return dealt;
  }

  /**
   * A melee hit by the player on an enemy: AP from the weapon, and the
   * weapon's stagger.
   * @param {number} eventId
   * @param {Object|null} weapon       — the primary-hand weapon
   * @param {Object} attackerActorData — the attacking actor's char data
   * @returns {number} AP damage dealt
   */
  function meleeHit(eventId, weapon, attackerActorData) {
    return hitEnemy(eventId, weapon, null, attackerActorData);
  }

  /**
   * A Just Guard parry staggers the attacker for `frames` (no threshold).
   * @returns {boolean} true if the enemy was staggered
   */
  function parryStagger(eventId, frames) {
    return _apply({ eventId }, frames);
  }

  /**
   * A melee Just Guard parry: AP damage to the attacker from the player's weapon (as a
   * melee hit), then the stagger for `frames`. The caller nullifies the hit's damage.
   * @param {number} eventId
   * @param {Object|null} weapon           — the player's primary-hand weapon
   * @param {Object} defenderActorData     — the player's char data
   * @param {number} frames
   * @returns {number} AP damage dealt
   */
  function parryHit(eventId, weapon, defenderActorData, frames) {
    const dealt = apHit(eventId, apAmount(weapon, null), defenderActorData);
    parryStagger(eventId, frames);
    return dealt;
  }

  /**
   * An enemy's own projectile comes back to it (Just Guard reflection): it
   * takes the stagger its database entry gives.
   * @returns {boolean} true if the enemy was staggered
   */
  function reflectedHit(eventId) {
    const data = ABS.Battle.getEnemyData(eventId);
    if (!data) return false;
    return _hit({ eventId }, _stagger(_enemyDb(data.enemyId)));
  }

  /**
   * An enemy's shot hits the player: the stagger of the shooter's database
   * entry. The player's guard and armor count against it.
   * @param {Object} enemyData — the shooter's battle data (has enemyId)
   * @returns {boolean} true if the player was staggered
   */
  function enemyHitsPlayer(enemyData) {
    const actor = ABS.getLeader();
    if (!actor || !enemyData) return false;
    return _hit({ actor }, _stagger(_enemyDb(enemyData.enemyId)));
  }

  /**
   * An enemy's element skill hits the player: the skill's <stagger>.
   * @param {number} skillId
   * @returns {boolean} true if the player was staggered
   */
  function skillHitsPlayer(skillId) {
    const actor = ABS.getLeader();
    if (!actor) return false;
    return _hit({ actor }, _stagger($dataSkills ? $dataSkills[skillId] : null));
  }

  //===========================================================================
  // KNOCKBACK AND ENEMY MELEE — the same rules as the player's
  //===========================================================================

  // Tiles a hit pushes its target: the skill's <knockback> when it sets one, else the source's
  // (the weapon for the player, the enemy's database entry for an enemy). Default 1 for both.
  const KNOCKBACK_DEFAULT = 1;

  /**
   * @param {Object|null} source — the weapon (the player) or the enemy's database entry
   * @param {Object|null} skill  — the skill used, or null
   * @returns {number} tiles
   */
  function knockbackOf(source, skill) {
    if (skill && ABS.Notetag.has(skill, 'knockback')) {
      return ABS.Notetag.getNumber(skill, 'knockback', KNOCKBACK_DEFAULT);
    }
    return ABS.Notetag.getNumber(source, 'knockback', KNOCKBACK_DEFAULT);
  }

  /**
   * An enemy's melee skill hits the player: the stagger is the skill's <stagger> when it sets one,
   * else the enemy's database <stagger> (the enemy's part, as the weapon's is the player's). The
   * threshold and the guard are the same as for any hit.
   * @param {number} skillId
   * @param {Object} enemyData  — the attacking enemy's battle data (has enemyId)
   * @returns {boolean} true if the player was staggered
   */
  function enemyMeleeHitsPlayer(skillId, enemyData) {
    const actor = ABS.getLeader();
    if (!actor) return false;
    const skill = $dataSkills ? $dataSkills[skillId] : null;
    const db = enemyData ? _enemyDb(enemyData.enemyId) : null;
    return _hit({ actor }, _staggerOf(db, skill));
  }

  /**
   * The knockback tiles of an enemy's melee hit on the player (see knockbackOf).
   * @param {Object} enemyData  — the attacking enemy's battle data (has enemyId)
   * @param {number} skillId
   * @returns {number} tiles
   */
  function enemyMeleeKnockback(enemyData, skillId) {
    const skill = $dataSkills ? $dataSkills[skillId] : null;
    const db = enemyData ? _enemyDb(enemyData.enemyId) : null;
    return knockbackOf(db, skill);
  }

  return {
    apAmount,
    apHit,
    hitEnemy,
    meleeHit,
    parryStagger,
    parryHit,
    reflectedHit,
    enemyHitsPlayer,
    skillHitsPlayer,
    enemyMeleeHitsPlayer,
    enemyMeleeKnockback,
    knockbackOf,
    STAGGER_THRESHOLD,
    STAGGER_FRAMES,
    STAGGER_COOLDOWN_FRAMES: STAGGER_COOLDOWN,
  };

})();

//=============================================================================
// Confirm load
//=============================================================================
console.log('[ABS] Combat v1.2.0 loaded.');

