/**
 * The single rule deciding whether a creature (token) may act as a cover blocker.
 *
 * This file must stay free of Foundry globals so it can be unit tested in Node. The Foundry-side adapter that
 * reads token, actor, and combat state lives in `blockers.js` (`getCreatureBlockerState`).
 */
import { COVER, normalizeCoverLevel } from "./rules.js";

/** Why a creature was excluded. Values double as stable diagnostic codes. */
export const CREATURE_EXCLUSIONS = Object.freeze({
  ATTACKER: "attacker",
  TARGET: "target",
  CONFIGURED_NONE: "configuredNone",
  DEAD_STATUS: "deadStatus",
  DEFEATED_COMBATANT: "defeatedCombatant",
  DEATH_SAVES: "deathSaves"
});

/** Developer-facing descriptions for debug logging (not localized). */
export const CREATURE_EXCLUSION_TEXT = Object.freeze({
  [CREATURE_EXCLUSIONS.ATTACKER]: "attacker",
  [CREATURE_EXCLUSIONS.TARGET]: "target",
  [CREATURE_EXCLUSIONS.CONFIGURED_NONE]: "configured to provide no cover",
  [CREATURE_EXCLUSIONS.DEAD_STATUS]: "dead status",
  [CREATURE_EXCLUSIONS.DEFEATED_COMBATANT]: "combatant defeated",
  [CREATURE_EXCLUSIONS.DEATH_SAVES]: "three failed death saves"
});

/**
 * @typedef {object} CreatureBlockerState
 * @property {boolean} isAttacker
 * @property {boolean} isTarget
 * @property {number|null} configuredLevel   The token's `cover.value` flag, or null if unset.
 * @property {number} defaultLevel           The world default creature cover.
 * @property {boolean} hasDeadStatus         The actor has the configured DEFEATED status ("dead" in dnd5e).
 * @property {boolean} combatantDefeated     This token's Combatant in the active encounter is defeated.
 * @property {boolean} deathSavesFailed      Three failed death saves while at 0 HP.
 *
 * Whether the token is GM-hidden is deliberately not part of this state. A hidden creature still occupies space.
 * What a user may *know* about it is decided separately in `visibility.js`.
 */

/**
 * Decide whether a creature may block. Checks run in precedence order and the first exclusion wins:
 *
 * 1. attacker or target
 * 2. explicitly configured "No Cover" on the token
 * 3. dead status
 * 4. defeated combatant
 * 5. three failed death saves
 * 6. otherwise eligible, at the configured level or the world default
 *
 * Death and defeat are checked before the configured level is used, so a stale cover flag on a corpse can never
 * make it block. Hit points alone never exclude a creature: 0 HP is not death in dnd5e.
 *
 * @param {CreatureBlockerState} state
 * @returns {{eligible: true, level: number} | {eligible: false, reason: string}}
 */
export function evaluateCreatureBlocker(state) {
  const exclude = reason => ({ eligible: false, reason });
  if ( state.isAttacker ) return exclude(CREATURE_EXCLUSIONS.ATTACKER);
  if ( state.isTarget ) return exclude(CREATURE_EXCLUSIONS.TARGET);

  const configured = normalizeCoverLevel(state.configuredLevel);
  if ( configured === COVER.NONE ) return exclude(CREATURE_EXCLUSIONS.CONFIGURED_NONE);

  if ( state.hasDeadStatus ) return exclude(CREATURE_EXCLUSIONS.DEAD_STATUS);
  if ( state.combatantDefeated ) return exclude(CREATURE_EXCLUSIONS.DEFEATED_COMBATANT);
  if ( state.deathSavesFailed ) return exclude(CREATURE_EXCLUSIONS.DEATH_SAVES);

  const level = configured ?? normalizeCoverLevel(state.defaultLevel, COVER.NONE);
  if ( level <= COVER.NONE ) return exclude(CREATURE_EXCLUSIONS.CONFIGURED_NONE);
  return { eligible: true, level };
}

/**
 * Whether the token's Combatant in a *relevant* encounter is defeated. Only active encounters are relevant
 * (`Combat#active`; the server keeps at most one per world). Combatants in inactive or historical encounters are
 * ignored, and the Combatant must match both the token ID and the scene ID.
 * @param {Iterable<{active: boolean, combatants: Iterable<{tokenId: string, sceneId: string, isDefeated: boolean}>}>} combats
 * @param {{tokenId: string, sceneId: string}} token
 * @returns {boolean}
 */
export function isDefeatedInActiveCombat(combats, { tokenId, sceneId }) {
  for ( const combat of combats ) {
    if ( !combat.active ) continue;
    for ( const c of combat.combatants ) {
      if ( (c.tokenId === tokenId) && (c.sceneId === sceneId) && c.isDefeated ) return true;
    }
  }
  return false;
}
