/**
 * Foundry side of the Cover Context (`cover-context.js`): builds entries with the one cover engine, reads and
 * writes the context on a usage ChatMessage, and applies GM overrides. Integrations (native dnd5e, Midi-QOL) call
 * into this module; it never imports them.
 */
import { FLAG_PATHS, FLAGS, MODULE_ID } from "../constants.js";
import { log } from "../core/logger.js";
import { calculateCover, resolveToken } from "./cover-service.js";
import { coverBonusesFromConfig } from "./provider.js";
import {
  createCoverContext, refreshCoverContext, resolveCoverContext, sanitizeCoverContext, setEntryOverride
} from "./cover-context.js";

/* -------------------------------------------- */
/*  Attack resolution ownership                 */
/* -------------------------------------------- */

let attackOwner = null;

/**
 * An integration that resolves attacks itself (Midi-QOL) claims attack-time refresh, so the native dnd5e adapter
 * steps aside. There is still only one refresh per attack and one place where cover reaches the hit check.
 * @param {string} owner
 */
export function claimAttackResolution(owner) {
  attackOwner = owner;
}

/** @returns {string|null} */
export function attackResolutionOwner() {
  return attackOwner;
}

/** How total cover is enforced for attacks: "block" (native dnd5e), "autoMiss" (Midi-QOL), or null (not). */
export const TOTAL_COVER_ENFORCEMENT = Object.freeze({ BLOCK: "block", AUTO_MISS: "autoMiss" });

let totalCoverEnforcer = () => null;

/**
 * The active attack integration registers how it enforces total cover, so the card can say so truthfully
 * without importing any integration.
 * @param {() => (string|null)} enforcer
 */
export function setTotalCoverEnforcer(enforcer) {
  totalCoverEnforcer = enforcer;
}

/** @returns {string|null} */
export function totalCoverEnforcement() {
  try {
    return totalCoverEnforcer() ?? null;
  } catch {
    return null;
  }
}

/* -------------------------------------------- */
/*  Reading                                     */
/* -------------------------------------------- */

/** dnd5e's configured cover AC bonuses. */
export function coverBonuses() {
  return coverBonusesFromConfig(CONFIG.DND5E?.statusEffects);
}

/**
 * The Cover Context stored on a message, re-validated, or null.
 * @param {ChatMessage|null} message
 * @returns {import("./cover-context.js").CoverContext|null}
 */
export function getCoverContext(message) {
  return sanitizeCoverContext(message?.getFlag?.(MODULE_ID, FLAGS.COVER_CONTEXT));
}

/**
 * Resolved (effective) cover per target token for a message's context.
 * @param {ChatMessage|null} message
 * @returns {Map<string, import("./cover-context.js").ResolvedCover>}
 */
export function getResolvedCover(message) {
  return resolveCoverContext(getCoverContext(message), coverBonuses());
}

/**
 * The token an activity is used from: the actor's own token if it is a token actor, otherwise a controlled token
 * of the actor, otherwise its first token on the viewed scene.
 * @param {Activity} activity
 * @returns {Token|null}
 */
export function resolveAttackerToken(activity) {
  const actor = activity?.actor;
  if ( !actor || !canvas?.ready ) return null;
  if ( actor.isToken ) return actor.token?.object ?? null;
  return canvas.tokens.controlled.find(t => t.actor === actor) ?? actor.getActiveTokens()[0] ?? null;
}

/* -------------------------------------------- */
/*  Building                                    */
/* -------------------------------------------- */

/**
 * A target's AC exactly as dnd5e 5.3.3 puts it in a target descriptor (`getTargetDescriptors`):
 * `system.attributes.ac.value`, or null when the actor has the `coverTotal` status.
 * @param {Actor|null} actor
 * @returns {number|null}
 */
export function dnd5eTargetAC(actor) {
  if ( !actor || actor.statuses?.has("coverTotal") ) return null;
  const ac = actor.system?.attributes?.ac?.value;
  return Number.isFinite(ac) ? ac : null;
}

/**
 * Automatic entries for an attacker against its targets, from the cover engine.
 * @param {Token} attacker
 * @param {Iterable<Token|TokenDocument|string>} targets
 * @param {object} [options]
 * @param {User} [options.user]  Whose knowledge to calculate with (see visibility.js). Default: current user.
 * @param {object[]} [options.descriptors]  dnd5e target descriptors of the message being created. When given,
 *                                          each target's starting AC is taken from them, so the card and dnd5e
 *                                          agree exactly.
 * @returns {object[]}
 */
export function computeEntries(attacker, targets, { user, descriptors } = {}) {
  const entries = [];
  for ( const ref of targets ?? [] ) {
    const target = resolveToken(ref);
    if ( !target || (target === attacker) ) continue;
    try {
      const result = calculateCover(attacker, target, { user });
      if ( !result.valid ) continue;
      const actor = target.actor;
      const descriptor = Array.isArray(descriptors) ? descriptors.find(d => d?.uuid === actor?.uuid) : undefined;
      entries.push({
        targetTokenUuid: target.document.uuid,
        targetActorUuid: actor?.uuid ?? null,
        detected: result.detected,
        ignored: result.ignored,
        baseAC: descriptor ? descriptor.ac : dnd5eTargetAC(actor),
        existingCoverBonus: actor?.system?.attributes?.ac?.cover ?? 0
      });
    } catch(err) {
      log.error(`Cover | context calculation failed for ${attacker.name} -> ${target.name}`, err);
    }
  }
  return entries;
}

/**
 * A new context for an activity's attacker and targets, or null if there are no valid targets.
 * @param {object} args
 * @param {Activity} args.activity
 * @param {Token|null} args.attacker
 * @param {Iterable<Token>} args.targets
 * @param {object[]} [args.descriptors]  dnd5e target descriptors of the usage message being created.
 * @returns {import("./cover-context.js").CoverContext|null}
 */
export function buildCoverContext({ activity, attacker, targets, descriptors }) {
  if ( !attacker ) return null;
  const entries = computeEntries(attacker, targets, { descriptors });
  if ( !entries.length ) return null;
  return createCoverContext({ activityUuid: activity?.uuid ?? null, attackerTokenUuid: attacker.document.uuid, entries });
}

/* -------------------------------------------- */
/*  Writing                                     */
/* -------------------------------------------- */

/**
 * Write a context to its message if the current user may update the message. Errors are logged, never thrown.
 * @param {ChatMessage} message
 * @param {import("./cover-context.js").CoverContext} context
 * @returns {Promise<void>|null}
 */
function persist(message, context) {
  if ( !message?.isOwner ) return null;
  return message.update({ [FLAG_PATHS.COVER_CONTEXT]: context })
    .then(() => undefined)
    .catch(err => log.error("Cover | could not update the Cover Context on the activity card", err));
}

/**
 * Refresh a message's Cover Context for an attack: recalculate automatic cover for the attack's current targets,
 * keep GM overrides, and persist only if something changed (so re-renders and repeat calls never loop).
 * Works without a message too (for example, an attack rolled from a sheet), in which case nothing is persisted.
 * @param {ChatMessage|null} message
 * @param {object} args
 * @param {Token|null} [args.attacker]         Defaults to the context's attacker.
 * @param {Iterable<Token>} args.targets        The attack's current targets.
 * @param {string|null} [args.activityUuid]
 * @param {User} [args.user]                    Whose knowledge to calculate with.
 * @returns {{context: object|null, changed: boolean, persisted: Promise<void>|null}}
 */
export function refreshMessageCoverContext(message, { attacker, targets, activityUuid = null, user } = {}) {
  const current = getCoverContext(message);
  attacker ??= resolveToken(current?.attackerTokenUuid);
  if ( !attacker ) return { context: current, changed: false, persisted: null };
  const entries = computeEntries(attacker, targets, { user });
  if ( !current && !entries.length ) return { context: null, changed: false, persisted: null };
  const { context, changed } = refreshCoverContext(current, {
    attackerTokenUuid: attacker.document.uuid,
    activityUuid,
    entries
  });
  if ( changed ) log.debug("Cover | Cover Context refreshed", context);
  return { context, changed, persisted: changed ? persist(message, context) : null };
}

/**
 * GM only: set or clear the override for one target on a card. Clearing it ("Automatic") also recalculates that
 * card's cover now, using the knowledge of the card's author, so a player's card never gains cover from creatures
 * hidden from that player.
 * @param {ChatMessage} message
 * @param {string} targetTokenUuid
 * @param {number|null} level
 * @returns {Promise<void>}
 */
export async function setCardOverride(message, targetTokenUuid, level) {
  if ( !game.user.isGM ) return;
  const current = getCoverContext(message);
  if ( !current ) return;
  let { context } = setEntryOverride(current, targetTokenUuid, level);
  if ( level === null ) {
    const attacker = resolveToken(context.attackerTokenUuid);
    if ( attacker ) {
      ({ context } = refreshCoverContext(context, {
        entries: computeEntries(attacker, context.targets.map(e => e.targetTokenUuid), { user: message.author ?? game.user })
      }));
    }
  }
  await persist(message, context);
}
