/**
 * Cover Context: the cover state of one attack usage (one dnd5e activity card), per target token.
 *
 * Stored on the usage ChatMessage as `flags.<module>.coverContext`. It is created with the card, refreshed when an
 * attack is rolled, and read by the card display and by every integration (native dnd5e, Midi-QOL). Geometry never
 * happens here: entries hold the results of the one cover engine (`calculateCover`). This file only defines the
 * data and the rules that combine automatic detection, GM override, and ignore-cover.
 *
 * Security: a context holds token UUIDs of the attacker and its legitimate targets, cover levels, and override state.
 * It never holds blocker identities, so it is safe in player-readable message flags.
 *
 * This file must stay free of Foundry globals so it can be unit tested in Node.
 */
import { applyIgnore, COVER, normalizeCoverLevel } from "./rules.js";
import { coverLevelToBonus, reconcileTargetAC } from "./provider.js";

export const CONTEXT_VERSION = 1;

export const COVER_SOURCES = Object.freeze({
  AUTOMATIC: "automatic",
  OVERRIDE: "override"
});

/**
 * @typedef {object} CoverContextEntry
 * @property {string} targetTokenUuid
 * @property {string|null} targetActorUuid  Used to match dnd5e/Midi target descriptors (they are actor-keyed).
 * @property {number} detected              Automatic, physical cover from the engine.
 * @property {number} ignored               Highest level the attacker ignores (from the engine).
 * @property {number|null} baseAC           Target AC as dnd5e produced it for this attack (its target-descriptor
 *                                          value: `system.attributes.ac.value`, null under a dnd5e total-cover
 *                                          status). Already includes any existing dnd5e cover. Owned by the context,
 *                                          so later writes to dnd5e/Midi descriptors can never change it.
 * @property {number} existingCoverBonus    Cover AC bonus already inside `baseAC` from a dnd5e cover status
 *                                          (`system.attributes.ac.cover`). Never Pheeder's own cover.
 * @property {number|null} override         GM ruling on the detected (physical) level, or null.
 */

/**
 * @typedef {object} CoverContext
 * @property {number} version
 * @property {string|null} activityUuid
 * @property {string|null} attackerTokenUuid
 * @property {CoverContextEntry[]} targets
 */

/**
 * Build a clean entry, keeping only known fields, so nothing else (such as blocker data) can be stored.
 * @param {object} data
 * @returns {CoverContextEntry}
 */
export function createEntry({ targetTokenUuid, targetActorUuid = null, detected, ignored = 0, baseAC = null,
  existingCoverBonus, statusBonus, override = null }) {
  // `statusBonus` is the pre-0.1.0 name of `existingCoverBonus`; still accepted from stored cards.
  const existing = Number(existingCoverBonus ?? statusBonus ?? 0);
  const base = ((baseAC === null) || (baseAC === undefined) || (baseAC === "")) ? NaN : Number(baseAC);
  return {
    targetTokenUuid: String(targetTokenUuid),
    targetActorUuid: targetActorUuid ? String(targetActorUuid) : null,
    detected: normalizeCoverLevel(detected, COVER.NONE),
    ignored: normalizeCoverLevel(ignored, COVER.NONE),
    baseAC: Number.isFinite(base) ? base : null,
    existingCoverBonus: Number.isFinite(existing) ? existing : 0,
    override: normalizeCoverLevel(override)
  };
}

/**
 * @param {object} data
 * @param {string|null} data.activityUuid
 * @param {string|null} data.attackerTokenUuid
 * @param {object[]} data.entries
 * @returns {CoverContext}
 */
export function createCoverContext({ activityUuid = null, attackerTokenUuid = null, entries = [] }) {
  return {
    version: CONTEXT_VERSION,
    activityUuid: activityUuid ?? null,
    attackerTokenUuid: attackerTokenUuid ?? null,
    targets: entries.map(createEntry)
  };
}

/**
 * Re-validate stored data (from message flags) into a clean context, or null if it is not a context.
 * @param {unknown} data
 * @returns {CoverContext|null}
 */
export function sanitizeCoverContext(data) {
  if ( !data || (typeof data !== "object") || !Array.isArray(data.targets) ) return null;
  return createCoverContext({
    activityUuid: data.activityUuid,
    attackerTokenUuid: data.attackerTokenUuid,
    entries: data.targets.filter(t => t?.targetTokenUuid)
  });
}

/**
 * Whether two contexts hold the same state (used to avoid needless message updates).
 * @param {CoverContext|null} a
 * @param {CoverContext|null} b
 * @returns {boolean}
 */
export function sameCoverContext(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Refresh a context with fresh automatic results for the attack's current targets.
 * - Targets are those of the current attack, in its order. Targets no longer attacked are dropped (with their
 *   overrides); new targets are added.
 * - A GM override on a target that is still attacked is kept. Movement never discards a ruling.
 * - Detected, ignored, and status values always take the fresh result (the override still wins in resolution).
 * @param {CoverContext|null} context
 * @param {object} fresh
 * @param {string|null} [fresh.attackerTokenUuid]
 * @param {string|null} [fresh.activityUuid]
 * @param {object[]} fresh.entries  Fresh automatic entries (no overrides).
 * @returns {{context: CoverContext, changed: boolean}}
 */
export function refreshCoverContext(context, { attackerTokenUuid, activityUuid, entries }) {
  const previous = new Map((context?.targets ?? []).map(e => [e.targetTokenUuid, e]));
  const next = createCoverContext({
    activityUuid: activityUuid ?? context?.activityUuid ?? null,
    attackerTokenUuid: attackerTokenUuid ?? context?.attackerTokenUuid ?? null,
    entries: entries.map(e => ({ ...e, override: previous.get(e.targetTokenUuid)?.override ?? null }))
  });
  return { context: next, changed: !sameCoverContext(context, next) };
}

/**
 * Set (or with null, clear) the GM override for one target.
 * @param {CoverContext} context
 * @param {string} targetTokenUuid
 * @param {number|null} level
 * @returns {{context: CoverContext, changed: boolean}}
 */
export function setEntryOverride(context, targetTokenUuid, level) {
  const next = createCoverContext({
    ...context,
    entries: context.targets.map(e => (e.targetTokenUuid === targetTokenUuid
      ? { ...e, override: normalizeCoverLevel(level) }
      : e))
  });
  return { context: next, changed: !sameCoverContext(context, next) };
}

/**
 * @typedef {object} ResolvedCover
 * @property {string} targetTokenUuid
 * @property {string|null} targetActorUuid
 * @property {string} source          "automatic" or "override".
 * @property {number} detected        Automatic detection.
 * @property {number|null} override
 * @property {number} basis           The physical level used: override if set, else detected.
 * @property {number} ignored
 * @property {number} level           Effective level after ignore-cover. This is what rules use.
 * @property {boolean} ignoreApplied  The attacker's ignore-cover reduced the basis.
 * @property {number} pheederCoverBonus     AC bonus for `level` (Infinity = total).
 * @property {number} existingCoverBonus    dnd5e status cover already inside `baseAC`.
 * @property {number} additionalCoverBonus  max(pheederCoverBonus − existingCoverBonus, 0): what is added.
 * @property {number|null} baseAC           dnd5e target AC for this attack (see CoverContextEntry).
 * @property {number|null} effectiveAC      baseAC + additionalCoverBonus (Infinity = total; null if unknown).
 */

/**
 * Resolve an entry: (GM override or automatic detection) → attacker ignore-cover → effective level.
 * An override is a ruling on the physical cover, so ignore-cover still applies to it.
 * @param {CoverContextEntry} entry
 * @param {{half: number, threeQuarters: number}} bonuses
 * @returns {ResolvedCover}
 */
export function resolveEntry(entry, bonuses) {
  const override = normalizeCoverLevel(entry.override);
  const basis = override ?? entry.detected;
  const level = applyIgnore(basis, entry.ignored);
  const pheederCoverBonus = coverLevelToBonus(level, bonuses);
  const existingCoverBonus = Number.isFinite(entry.existingCoverBonus) ? entry.existingCoverBonus : 0;
  const { additionalCoverBonus, effectiveAC } = reconcileTargetAC({
    baseAC: entry.baseAC, existingCoverBonus, pheederCoverBonus
  });
  return {
    targetTokenUuid: entry.targetTokenUuid,
    targetActorUuid: entry.targetActorUuid,
    source: override === null ? COVER_SOURCES.AUTOMATIC : COVER_SOURCES.OVERRIDE,
    detected: entry.detected,
    override,
    basis,
    ignored: entry.ignored,
    level,
    ignoreApplied: level < basis,
    pheederCoverBonus,
    existingCoverBonus,
    additionalCoverBonus,
    baseAC: entry.baseAC ?? null,
    effectiveAC
  };
}

/**
 * Resolve every entry of a context, keyed by target token UUID.
 * @param {CoverContext|null} context
 * @param {{half: number, threeQuarters: number}} bonuses
 * @returns {Map<string, ResolvedCover>}
 */
export function resolveCoverContext(context, bonuses) {
  return new Map((context?.targets ?? []).map(e => [e.targetTokenUuid, resolveEntry(e, bonuses)]));
}

/**
 * May the viewer see a target's AC on the card? This mirrors dnd5e's own attack-card rule
 * (`ChatMessage5e#_enrichAttackTargets`: AC is blanked for non-GMs unless the `attackRollVisibility` setting is
 * "all"). The viewer also always knows the AC of a creature they own.
 * @param {{isGM: boolean, attackRollVisibility: string, ownsTarget: boolean}} viewer
 * @returns {boolean}
 */
export function canSeeTargetAc({ isGM, attackRollVisibility, ownsTarget }) {
  return !!isGM || (attackRollVisibility === "all") || !!ownsTarget;
}

/**
 * Display data for one card row. Pure presentation rules: whether the row appears, and what AC detail the viewer
 * may see. Names and labels are passed in already resolved for the viewer.
 * @param {ResolvedCover} resolved
 * @param {object} options
 * @param {boolean} options.showNone   Show rows whose effective cover is None.
 * @param {boolean} options.showAc     The viewer may see the target's AC (`canSeeTargetAc`).
 * @param {string|null} [options.totalCoverEnforcement]  "block", "autoMiss", or null when nothing enforces it.
 * @returns {object|null}  Null if the row should not be shown.
 */
export function presentEntry(resolved, { showNone, showAc, totalCoverEnforcement = null }) {
  if ( (resolved.level === COVER.NONE) && !showNone && !resolved.ignoreApplied && (resolved.override === null) ) {
    return null;
  }
  const total = resolved.level === COVER.TOTAL;
  const bonusText = (resolved.level > COVER.NONE) && !total ? `+${resolved.pheederCoverBonus}` : null;
  let ac = null;
  if ( showAc && Number.isFinite(resolved.baseAC) ) {
    ac = { base: resolved.baseAC, effective: total ? null : resolved.effectiveAC };
  }
  return {
    level: resolved.level,
    basis: resolved.basis,
    total,
    bonusText,
    ac,
    overridden: resolved.source === COVER_SOURCES.OVERRIDE,
    ignoreApplied: resolved.ignoreApplied,
    detected: resolved.detected,
    // Total cover replaces the AC line with a state line, but only when an integration actually enforces it.
    totalCoverState: total ? totalCoverEnforcement : null
  };
}
