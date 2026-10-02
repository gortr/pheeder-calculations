/**
 * Rules for the native dnd5e 5.3.3 attack integration (no Midi-QOL): when it is active, how a finished attack is
 * judged against a target's cover-adjusted AC, when total cover cancels an attack, and what a viewer may see.
 *
 * This file must stay free of Foundry globals so it can be unit tested in Node.
 */
import { COVER } from "../cover/rules.js";
import { computeDescriptorAdjustment } from "../cover/provider.js";

/** Explicit per-target results, so total cover is never confused with an ordinary miss. */
export const ATTACK_RESULT = Object.freeze({
  HIT: "hit",
  MISS: "miss",
  BLOCKED_TOTAL_COVER: "blockedTotalCover",
  UNKNOWN: "unknown"
});

/**
 * Is native evaluation active? Never while Midi-QOL is active, whatever its Pheeder integration setting: Midi runs
 * its own workflow and copies dnd5e's target descriptors into it, so a second modification would double-count.
 * @param {{settingEnabled: boolean, midiActive: boolean}} state
 * @returns {boolean}
 */
export function nativeAttackActive({ settingEnabled, midiActive }) {
  return !!settingEnabled && !midiActive;
}

/**
 * Judge one attack roll against one target, exactly as dnd5e 5.3.3 does in `ChatMessage5e#_enrichAttackTargets`:
 * `isMiss = !isCritical && ((total < ac) || isFumble)`. A critical hits and a fumble misses, whatever the AC.
 * `isCritical`/`isFumble` are dnd5e's `D20Roll` getters, which read the kept d20 (after advantage or disadvantage)
 * against the activity's critical threshold. `total` is `D20Roll#total`.
 *
 * Total cover is decided first: the target cannot be attacked, so even a critical is BLOCKED_TOTAL_COVER.
 * @param {object} args
 * @param {number} args.level             Effective cover level (after override and ignore-cover).
 * @param {number|null} args.effectiveAC  Cover-adjusted AC (`reconcileTargetAC`), or null if unknown.
 * @param {number} args.total
 * @param {boolean} args.isCritical
 * @param {boolean} args.isFumble
 * @returns {string}  One of ATTACK_RESULT.
 */
export function evaluateAttackAgainstTarget({ level, effectiveAC, total, isCritical, isFumble }) {
  if ( level === COVER.TOTAL ) return ATTACK_RESULT.BLOCKED_TOTAL_COVER;
  if ( !Number.isFinite(total) || !Number.isFinite(effectiveAC) ) return ATTACK_RESULT.UNKNOWN;
  const isMiss = !isCritical && ((total < effectiveAC) || !!isFumble);
  return isMiss ? ATTACK_RESULT.MISS : ATTACK_RESULT.HIT;
}

/**
 * Before the roll: decide what to do about total cover for the attack's current targets.
 * - No targets: nothing to decide; the roll proceeds normally.
 * - Every target has effective total cover: cancel the roll.
 * - Some do: the roll proceeds for the others. The total-cover targets are reported as blocked, by dnd5e target
 *   descriptor key (actor UUID). One dnd5e roll serves all targets and dnd5e 5.3.3 has no per-target exclusion,
 *   so this is the most precise option that does not change the user's targets.
 * Tokens of one linked actor share a descriptor, which is blocked only if its strongest cover is total, the same
 * "strongest cover" rule the AC adjustment uses.
 * @param {{targetActorUuid: string|null, level: number}[]} resolved  Effective cover per current target.
 * @returns {{cancel: boolean, blockedActorUuids: string[]}}
 */
export function planNativeAttack(resolved) {
  if ( !resolved.length ) return { cancel: false, blockedActorUuids: [] };
  const cancel = resolved.every(r => r.level === COVER.TOTAL);
  const strongest = new Map();
  for ( const r of resolved ) {
    if ( !r.targetActorUuid ) continue;
    strongest.set(r.targetActorUuid, Math.max(strongest.get(r.targetActorUuid) ?? COVER.NONE, r.level));
  }
  const blockedActorUuids = [...strongest].filter(([, level]) => level === COVER.TOTAL).map(([uuid]) => uuid);
  return { cancel, blockedActorUuids };
}

/**
 * What a viewer may see of a target's attack result, following dnd5e 5.3.3's `attackRollVisibility`
 * (`ChatMessage5e#_enrichAttackTargets`): results are shown to GMs, or to everyone unless the setting is "none";
 * AC is shown to GMs, or to everyone only when it is "all". Owners of the target also know its AC (the card rule).
 * @param {object} args
 * @param {string} args.result
 * @param {number|null} args.effectiveAC
 * @param {{isGM: boolean, attackRollVisibility: string, ownsTarget?: boolean}} args.viewer
 * @returns {{result: string|null, effectiveAC: number|null}}
 */
export function targetResultView({ result, effectiveAC, viewer }) {
  const { isGM, attackRollVisibility, ownsTarget = false } = viewer;
  const showResult = isGM || (attackRollVisibility !== "none");
  const showAC = isGM || (attackRollVisibility === "all") || ownsTarget;
  const blocked = result === ATTACK_RESULT.BLOCKED_TOTAL_COVER;
  return {
    result: showResult ? result : null,
    effectiveAC: showResult && showAC && !blocked && Number.isFinite(effectiveAC) ? effectiveAC : null
  };
}

/**
 * Apply cover to the **pending attack roll message** (not the usage card) and work out the roll's target AC.
 *
 * dnd5e 5.3.3 judges an attack against a target in two independent places, and both must agree with Pheeder:
 * 1. `message.data.flags.dnd5e.targets[].ac` → the targets tray (`ChatMessage5e#_enrichAttackTargets`), which is
 *    rendered collapsed by default.
 * 2. `rollConfig.target` → `roll.options.target` (`BasicRoll.fromConfig`: `config.options.target ??= process.target`)
 *    → `D20Roll#isSuccess`/`isFailure` → the green check / red cross on the attack total
 *    (`ChatMessage5e#_highlightCriticalSuccessFailure`, which gates on the d20's mirrored `options.target`).
 *    dnd5e sets it in `rollAttack` from `getTargetDescriptors()[0].ac` **before** `preRollAttackV2` runs, and only
 *    when there is exactly one target.
 *
 * Descriptors are mutated in place (they belong to the pending message). Blocked (total cover) descriptors keep
 * their real AC and are never used as the roll target.
 *
 * @param {object} args
 * @param {{uuid: string, ac: number|null}[]} args.descriptors  `message.data.flags.dnd5e.targets`.
 * @param {object[]} args.resolved                              Resolved cover per target token.
 * @param {string[]} args.blockedActorUuids
 * @param {object} [args.rollConfig]  The roll process config. Its `target` is set to the effective AC whenever
 *                                    dnd5e would have set one, so both result paths agree.
 * @param {(actorUuid: string) => number} [args.existingCoverBonusFor]
 * @param {(actorUuid: string) => boolean} [args.hasStatusTotalFor]
 * @returns {{changes: {uuid: string, before: number|null, after: number|null, blocked: boolean}[],
 *            rollTargetAC: number|null}}  `rollTargetAC` is null when dnd5e would not set one (not exactly one
 *            target, a blocked target, or an unknown AC).
 */
export function applyCoverToAttackMessage({ descriptors, resolved, blockedActorUuids, rollConfig = null,
  existingCoverBonusFor = () => 0, hasStatusTotalFor = () => false }) {
  const changes = [];
  for ( const descriptor of descriptors ) {
    const before = descriptor.ac;
    const blocked = blockedActorUuids.includes(descriptor.uuid);
    if ( !blocked ) {
      // Descriptors are actor-keyed; tokens of one linked actor share one, so the strongest cover applies.
      const cover = resolved.filter(r => r.targetActorUuid === descriptor.uuid)
        .reduce((best, r) => (!best || (r.level > best.level) ? r : best), null);
      if ( cover && (cover.level > COVER.NONE) ) {
        const adjustment = computeDescriptorAdjustment({
          descriptorAc: descriptor.ac,
          statusCoverBonus: existingCoverBonusFor(descriptor.uuid),
          hasStatusTotal: hasStatusTotalFor(descriptor.uuid),
          providerBonus: cover.pheederCoverBonus
        });
        if ( adjustment.apply && Number.isFinite(adjustment.ac) ) descriptor.ac = adjustment.ac;
      }
    }
    changes.push({ uuid: descriptor.uuid, before, after: descriptor.ac, blocked });
  }
  const only = (descriptors.length === 1) ? descriptors[0] : null;
  const rollTargetAC = only && !blockedActorUuids.includes(only.uuid) && Number.isFinite(only.ac) ? only.ac : null;
  if ( rollConfig && (rollTargetAC !== null) ) rollConfig.target = rollTargetAC;
  return { changes, rollTargetAC };
}
