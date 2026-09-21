/**
 * A stable, external-provider view of a cover result, for other modules and integrations.
 *
 * `bonus` follows the numeric convention cover-aware modules already use for AC: 0, the half-cover bonus, the
 * three-quarters bonus, or `Infinity` for total cover (which cannot be hit). The bonuses come from dnd5e's
 * `CONFIG.DND5E.statusEffects.coverHalf/coverThreeQuarters.coverBonus`, not hard-coded values.
 *
 * This file must stay free of Foundry globals so it can be unit tested in Node.
 */
import { COVER } from "./rules.js";

/** Bonus value representing total cover. */
export const TOTAL_COVER_BONUS = Infinity;

/** Fallbacks used only if the system does not configure cover bonuses (dnd5e 5.3.3 uses 2 and 5). */
const DEFAULT_BONUSES = Object.freeze({ half: 2, threeQuarters: 5 });

/**
 * Read cover AC bonuses from a dnd5e-style status effect configuration.
 * @param {object} [statusEffects]  `CONFIG.DND5E.statusEffects`
 * @returns {{half: number, threeQuarters: number}}
 */
export function coverBonusesFromConfig(statusEffects) {
  const half = Number(statusEffects?.coverHalf?.coverBonus);
  const threeQuarters = Number(statusEffects?.coverThreeQuarters?.coverBonus);
  return {
    half: Number.isFinite(half) ? half : DEFAULT_BONUSES.half,
    threeQuarters: Number.isFinite(threeQuarters) ? threeQuarters : DEFAULT_BONUSES.threeQuarters
  };
}

/**
 * The AC bonus for a cover level.
 * @param {number} level
 * @param {{half: number, threeQuarters: number}} bonuses
 * @returns {number}
 */
export function coverLevelToBonus(level, bonuses) {
  switch ( level ) {
    case COVER.HALF: return bonuses.half;
    case COVER.THREE_QUARTERS: return bonuses.threeQuarters;
    case COVER.TOTAL: return TOTAL_COVER_BONUS;
    default: return 0;
  }
}

/**
 * @typedef {object} ProviderCover
 * @property {boolean} valid      False if the calculation could not run.
 * @property {number} level       Effective cover level (after ignore-cover). This is what rules should use.
 * @property {number} detected    Physical cover level before ignore-cover.
 * @property {number} ignored     Highest level the attacker ignores.
 * @property {number} bonus       AC bonus for `level`: 0, half, three-quarters, or Infinity (total).
 * @property {boolean} total      True when `level` is total cover.
 */

/**
 * Normalize a CoverResult for external consumers. It contains levels only, with no blocker identities, so it is
 * safe to pass to other modules.
 * @param {{valid: boolean, level?: number, detected?: number, ignored?: number}} result
 * @param {{half: number, threeQuarters: number}} bonuses
 * @returns {ProviderCover}
 */
export function toProviderCover(result, bonuses) {
  if ( !result?.valid ) {
    return { valid: false, level: COVER.NONE, detected: COVER.NONE, ignored: COVER.NONE, bonus: 0, total: false };
  }
  return {
    valid: true,
    level: result.level,
    detected: result.detected,
    ignored: result.ignored,
    bonus: coverLevelToBonus(result.level, bonuses),
    total: result.level === COVER.TOTAL
  };
}

/**
 * THE rule for a target's effective AC under Pheeder cover, shared by the attack card, the Midi-QOL adapter, and
 * the native dnd5e adapter.
 *
 * Terms:
 * - `baseAC`: the target AC as dnd5e produces it (`system.attributes.ac.value`, which is what dnd5e's target
 *   descriptors hold). It already includes any existing dnd5e cover status. Never "naked" AC.
 * - `existingCoverBonus`: the cover already inside `baseAC` from a dnd5e cover status (`system.attributes.ac.cover`).
 * - `pheederCoverBonus`: the bonus for Pheeder's effective cover level (0, half, three-quarters, Infinity = total).
 * - `additionalCoverBonus = max(pheederCoverBonus − existingCoverBonus, 0)`: the stronger cover applies, and only the
 *   excess over what dnd5e already counted is added.
 * - `effectiveAC = baseAC + additionalCoverBonus` (Infinity for total cover).
 *
 * @param {object} args
 * @param {number|null} args.baseAC
 * @param {number} args.existingCoverBonus
 * @param {number} args.pheederCoverBonus
 * @returns {{additionalCoverBonus: number, effectiveAC: number|null}}  `effectiveAC` is null if `baseAC` is unknown.
 */
export function reconcileTargetAC({ baseAC, existingCoverBonus, pheederCoverBonus }) {
  const existing = Number.isFinite(existingCoverBonus) ? existingCoverBonus : 0;
  const additionalCoverBonus = pheederCoverBonus === TOTAL_COVER_BONUS
    ? TOTAL_COVER_BONUS
    : Math.max((Number(pheederCoverBonus) || 0) - existing, 0);
  const effectiveAC = Number.isFinite(baseAC) ? baseAC + additionalCoverBonus : null;
  return { additionalCoverBonus, effectiveAC };
}

/**
 * Compute the adjusted AC of a dnd5e target descriptor (`flags.dnd5e.targets[]`, `{uuid, name, img, ac}`) for one
 * target. The stronger of status cover and provider cover applies; status cover is already part of the actor's AC
 * (and so of the descriptor), so only the excess is added. This mirrors both dnd5e (status sets `ac.cover`) and
 * Midi-QOL (`computeTargetAC`: `max(status, provider)`).
 *
 * Total cover is returned as `Infinity` (Midi's own convention; an infinite AC is an automatic miss there).
 * Callers writing dnd5e message data should convert it to `null`, dnd5e's own descriptor value for total cover.
 *
 * The function is idempotent. Pass what Pheeder applied earlier in the same workflow (`applied`). If the
 * descriptor still holds that value (or `null`, which is how an applied `Infinity` looks after Midi persists the
 * card), the recorded base is reused, so cover is never added twice. If Midi has since replaced the descriptor
 * with fresh dnd5e data (for example on an attack re-roll), the fresh value becomes the base.
 *
 * @param {object} args
 * @param {number|null} args.descriptorAc    Current descriptor AC (dnd5e uses null for a coverTotal status).
 * @param {{baseAc: number, ac: number}|null} [args.applied]  Pheeder's earlier adjustment in this workflow.
 * @param {number} args.statusCoverBonus     `actor.system.attributes.ac.cover` (already inside ac.value).
 * @param {boolean} args.hasStatusTotal      Target has the dnd5e `coverTotal` status.
 * @param {number} args.providerBonus        Pheeder bonus for the effective level (0, 2, 5, or Infinity).
 * @returns {{apply: false, reason: string} | {apply: true, baseAc: number, ac: number, delta: number}}
 */
export function computeDescriptorAdjustment({ descriptorAc, applied = null, statusCoverBonus, hasStatusTotal,
  providerBonus }) {
  // Midi already treats a coverTotal status as an automatic miss; there is nothing stronger to add.
  if ( hasStatusTotal ) return { apply: false, reason: "statusTotal" };
  const stillOurs = !!applied && ((descriptorAc === applied.ac)
    || ((applied.ac === TOTAL_COVER_BONUS) && (descriptorAc == null)));
  const baseAc = stillOurs ? applied.baseAc : descriptorAc;
  if ( !Number.isFinite(baseAc) ) return { apply: false, reason: "noDescriptorAc" };
  const { additionalCoverBonus, effectiveAC } = reconcileTargetAC({
    baseAC: baseAc, existingCoverBonus: statusCoverBonus, pheederCoverBonus: providerBonus
  });
  return { apply: true, baseAc, ac: effectiveAC, delta: additionalCoverBonus };
}
