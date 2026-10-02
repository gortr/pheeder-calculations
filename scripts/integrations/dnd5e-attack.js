/**
 * Native dnd5e 5.3.3 attack adapter (no Midi-QOL).
 *
 * Lifecycle (dnd5e 5.3.3 `AttackActivity#rollAttack`):
 *   Attack button / auto-trigger after use
 *   → build roll message config: `data.flags.dnd5e.targets = getTargetDescriptors()` (targets at roll time,
 *     `{name, img, uuid: actor UUID, ac}`), plus `flags.dnd5e.originatingMessage` for the usage card
 *   → `BasicRoll.buildConfigure`: `Hooks.call("dnd5e.preRollAttackV2", config, dialog, message)`; returning
 *     `false` stops everything: no dialog, no dice, and `rollAttack` returns before ammunition is consumed
 *   → dialog → evaluate → `dnd5e.postRollConfiguration` → roll message created
 *   → `dnd5e.rollAttackV2(rolls, {subject, ammoUpdate})` → ammunition → `dnd5e.postRollAttack`
 *   → `ChatMessage5e#_enrichAttackTargets` renders the targets tray: per descriptor,
 *     `isMiss = !isCritical && (total < ac || isFumble)`, with visibility from `attackRollVisibility`.
 *
 * This adapter, on `dnd5e.preRollAttackV2`:
 * 1. Always: refresh the usage card's Cover Context for the attack's current targets (GM overrides kept).
 * 2. When native evaluation is active (world setting on, Midi-QOL not active):
 *    - every current target has effective total cover → cancel the roll (return false) and notify;
 *    - otherwise set BOTH places dnd5e judges an attack from, to the reconciled effective AC:
 *      (a) `message.data.flags.dnd5e.targets[].ac`, read by the targets tray (`_enrichAttackTargets`), and
 *      (b) `config.target` → `roll.options.target`, read by `D20Roll#isSuccess`/`isFailure` for the check/cross on
 *          the attack total (`_highlightCriticalSuccessFailure`). dnd5e captures (b) from the target's AC *before*
 *          this hook and only for a single target, and the tray is collapsed by default, so (b) is what a GM
 *          normally sees. Setting only (a) left the visible result wrong;
 *    - total-cover targets in a mixed attack keep their real AC and are listed in
 *      `flags.<module>.nativeAttack.blocked`. On render their tray row shows "Blocked by total cover" instead of
 *      dnd5e's hit/miss. No fake or infinite AC is ever written.
 * The roll, attack bonus, actor, statuses, and effects are never changed.
 */
import { MODULE_ID, SETTINGS } from "../constants.js";
import { getSetting } from "../settings.js";
import { log } from "../core/logger.js";
import { COVER } from "../cover/rules.js";
import { resolveCoverContext } from "../cover/cover-context.js";
import { getCoverLabel } from "../cover/cover-service.js";
import {
  attackResolutionOwner, coverBonuses, getCoverContext, refreshMessageCoverContext, resolveAttackerToken,
  setTotalCoverEnforcer, TOTAL_COVER_ENFORCEMENT
} from "../cover/context-service.js";
import {
  applyCoverToAttackMessage, ATTACK_RESULT, evaluateAttackAgainstTarget, nativeAttackActive, planNativeAttack,
  targetResultView
} from "./dnd5e-attack-rules.js";

const RESULT_FLAG = "nativeAttack";
const LOG = "Native Attack |";

/** Midi-QOL is active in this world (fixed for the session; module activation requires a reload). */
let midiActive = false;

/**
 * Debug-only: what was decided before a roll, keyed by activity UUID, to log the evaluation once the roll exists.
 * @type {Map<string, object[]>}
 */
const pendingDebug = new Map();

function isActive() {
  return nativeAttackActive({ settingEnabled: getSetting(SETTINGS.NATIVE_ATTACK_COVER), midiActive });
}

function attackRollVisibility() {
  try {
    return game.settings.get("dnd5e", "attackRollVisibility");
  } catch {
    return "none";
  }
}

/**
 * The usage card this attack roll came from, or null: the same lookup dnd5e's `BasicRoll.buildPost` uses.
 * @param {object} config
 * @param {object} message
 * @returns {ChatMessage|null}
 */
function originatingCard(config, message) {
  const data = message?.data ?? {};
  const id = foundry.utils.getProperty(data, "flags.dnd5e.originatingMessage")
    ?? data["flags.dnd5e.originatingMessage"]
    ?? config?.event?.target?.closest?.("[data-message-id]")?.dataset?.messageId;
  return id ? (game.messages.get(id) ?? null) : null;
}

/** The name the current user may see for a target, for notifications and logs. */
function targetName(resolved) {
  const doc = fromUuidSync(resolved.targetTokenUuid, { strict: false });
  if ( !doc ) return game.i18n.localize("PHEEDER.Cover.UnknownCreature");
  if ( game.user.isGM || doc.isOwner ) return doc.name;
  const modes = CONST.TOKEN_DISPLAY_MODES;
  return !doc.hidden && [modes.ALWAYS, modes.HOVER].includes(doc.displayName)
    ? doc.name
    : game.i18n.localize("PHEEDER.Cover.UnknownCreature");
}

/**
 * Apply cover to the **pending attack roll message** (`message.data.flags.dnd5e.targets`) and, when dnd5e would
 * set one, to the roll's target AC (`config.target`). Both are what dnd5e later judges the attack against.
 * The usage card is a different message and is never used for this.
 * @returns {{changes: object[], rollTargetAC: number|null}|null}
 */
function applyCoverToRoll(config, message, resolvedList, blockedActorUuids) {
  const descriptors = foundry.utils.getProperty(message, "data.flags.dnd5e.targets");
  if ( !Array.isArray(descriptors) ) {
    log.debug(`${LOG} pending attack message has no dnd5e target descriptors; nothing to adjust.`);
    return null;
  }
  const actorFor = uuid => fromUuidSync(uuid, { strict: false });
  const applied = applyCoverToAttackMessage({
    descriptors,
    resolved: resolvedList,
    blockedActorUuids,
    // dnd5e captured `config.target` from the target's AC before this hook (`rollAttack`), and it drives the
    // success/failure icon on the attack total. Without it, that icon would still use the uncovered AC.
    rollConfig: config,
    existingCoverBonusFor: uuid => actorFor(uuid)?.system?.attributes?.ac?.cover ?? 0,
    hasStatusTotalFor: uuid => !!actorFor(uuid)?.statuses?.has("coverTotal")
  });
  return applied;
}

/**
 * Debug trace of the whole hand-off: the Cover Context values, and the pending attack message before and after.
 * AC figures are logged only for viewers allowed to see them.
 */
function logPreRoll(resolvedList, applied, config) {
  if ( !log.isDebug ) return;
  const visibility = attackRollVisibility();
  const lines = [`${LOG} preRollAttackV2`];
  for ( const r of resolvedList ) {
    const owner = fromUuidSync(r.targetActorUuid ?? "", { strict: false })?.isOwner;
    const view = targetResultView({ result: ATTACK_RESULT.UNKNOWN, effectiveAC: r.effectiveAC,
      viewer: { isGM: game.user.isGM, attackRollVisibility: visibility, ownsTarget: !!owner } });
    lines.push(`Cover Context | Target: ${targetName(r)} | Effective cover: ${getCoverLabel(r.level)}`
      + (view.effectiveAC === null ? "" : ` | Base AC: ${r.baseAC} | Existing cover: ${r.existingCoverBonus}`
        + ` | Additional cover: ${r.additionalCoverBonus} | Effective AC: ${r.effectiveAC}`));
  }
  if ( !applied ) lines.push("Pending attack message: no target descriptors");
  else {
    for ( const c of applied.changes ) {
      lines.push(`Pending attack message | ${c.uuid} | flags.dnd5e.targets[].ac: ${c.before} -> ${c.after}`
        + (c.blocked ? " (blocked by total cover; AC left alone)" : ""));
    }
    lines.push(`Pending attack roll target option (success/failure icon): ${applied.rollTargetAC ?? "none"}`
      + ` | config.target now: ${config.target ?? "none"}`);
  }
  log.debug(lines.join("\n"));
}

/* -------------------------------------------- */
/*  Hooks                                       */
/* -------------------------------------------- */

/**
 * `dnd5e.preRollAttackV2` (synchronous; `Hooks.call`). Returns false only to cancel an attack in which every
 * target has effective total cover.
 */
function onPreRollAttack(config, dialog, message) {
  let cancel = false;
  try {
    const activity = config?.subject;
    if ( (activity?.type !== "attack") || attackResolutionOwner() ) return;
    const card = originatingCard(config, message);
    // Keep the card's attacker if it has a context; otherwise (sheet roll, or card used without a target) resolve it.
    const { context } = refreshMessageCoverContext(card, {
      attacker: getCoverContext(card) ? null : resolveAttackerToken(activity),
      targets: [...(game.user.targets ?? [])],
      activityUuid: activity.uuid
    });
    if ( !context || !isActive() ) return;

    const resolvedList = [...resolveCoverContext(context, coverBonuses()).values()];
    const plan = planNativeAttack(resolvedList);
    if ( log.isDebug ) pendingDebug.set(activity.uuid, resolvedList);

    if ( plan.cancel ) {
      const names = resolvedList.map(targetName);
      ui.notifications.warn(game.i18n.format(
        names.length === 1 ? "PHEEDER.Native.BlockedOne" : "PHEEDER.Native.BlockedAll",
        { name: names[0], names: names.join(", ") }
      ));
      log.debug(`${LOG} ${names.join(", ")} | Effective cover: ${getCoverLabel(COVER.TOTAL)}`
        + ` | Result: ${ATTACK_RESULT.BLOCKED_TOTAL_COVER} | Attack roll cancelled: true`);
      pendingDebug.delete(activity.uuid);
      cancel = true;
      return;
    }
    const applied = applyCoverToRoll(config, message, resolvedList, plan.blockedActorUuids);
    logPreRoll(resolvedList, applied, config);
    if ( plan.blockedActorUuids.length ) {
      foundry.utils.setProperty(message, `data.flags.${MODULE_ID}.${RESULT_FLAG}`,
        { blocked: plan.blockedActorUuids });
    }
  } catch(err) {
    // Never block a roll because of an error: the attack proceeds without Pheeder evaluation.
    log.error("Cover | native attack evaluation failed; the attack continues without it.", err);
  }
  if ( cancel ) return false;
}

/**
 * `dnd5e.rollAttackV2` (debug only): log each target's evaluation with dnd5e's own roll semantics.
 * AC figures are logged only for viewers allowed to see them.
 */
function onRollAttack(rolls, { subject } = {}) {
  const resolvedList = subject ? pendingDebug.get(subject.uuid) : null;
  if ( !resolvedList ) return;
  pendingDebug.delete(subject.uuid);
  const roll = rolls?.[0];
  if ( !roll || !log.isDebug ) return;
  const visibility = attackRollVisibility();
  for ( const r of resolvedList ) {
    const result = evaluateAttackAgainstTarget({
      level: r.level, effectiveAC: r.effectiveAC, total: roll.total, isCritical: roll.isCritical, isFumble: roll.isFumble
    });
    const owner = fromUuidSync(r.targetActorUuid ?? "", { strict: false })?.isOwner;
    const view = targetResultView({ result, effectiveAC: r.effectiveAC,
      viewer: { isGM: game.user.isGM, attackRollVisibility: visibility, ownsTarget: !!owner } });
    const lines = [`${LOG} Target: ${targetName(r)}`, `Effective cover: ${getCoverLabel(r.level)}`];
    if ( view.effectiveAC !== null ) {
      lines.push(`Base AC: ${r.baseAC} | Existing cover: ${r.existingCoverBonus} | Additional AC: `
        + `${r.additionalCoverBonus} | Effective AC: ${r.effectiveAC}`);
    }
    if ( view.result !== null ) {
      lines.push(`Roll total: ${roll.total} (critical: ${!!roll.isCritical}, fumble: ${!!roll.isFumble}) | Result: ${view.result}`);
    }
    log.debug(lines.join("\n"));
  }
}

/**
 * Debug trace of what the created attack roll message actually holds, and what dnd5e will therefore render.
 */
function logFinalMessage(message) {
  if ( !log.isDebug || (message.getFlag("dnd5e", "roll.type") !== "attack") ) return;
  const descriptors = message.getFlag("dnd5e", "targets");
  const roll = message.rolls?.[0];
  if ( !Array.isArray(descriptors) || !roll ) return;
  const blocked = message.getFlag(MODULE_ID, RESULT_FLAG)?.blocked ?? [];
  const visibility = attackRollVisibility();
  const lines = [`${LOG} Final roll message`];
  for ( const d of descriptors ) {
    const result = blocked.includes(d.uuid) ? ATTACK_RESULT.BLOCKED_TOTAL_COVER : evaluateAttackAgainstTarget({
      level: COVER.NONE, effectiveAC: d.ac, total: roll.total, isCritical: roll.isCritical, isFumble: roll.isFumble
    });
    const owner = fromUuidSync(d.uuid, { strict: false })?.isOwner;
    const view = targetResultView({ result, effectiveAC: d.ac,
      viewer: { isGM: game.user.isGM, attackRollVisibility: visibility, ownsTarget: !!owner } });
    lines.push(`${d.name ?? d.uuid} | flags.dnd5e.targets[].ac = ${view.effectiveAC ?? "hidden"}`
      + ` | Roll total = ${roll.total} | dnd5e expected result = ${view.result ?? "hidden"}`);
  }
  lines.push(`Roll target option (success/failure icon) = ${roll.options?.target ?? "none"}`);
  log.debug(lines.join("\n"));
}

/**
 * `dnd5e.renderChatMessage`: on attack roll messages with blocked targets, show those rows of dnd5e's targets tray
 * as blocked by total cover. dnd5e only builds the tray for viewers allowed to see results, and the row gets no AC,
 * so nothing is revealed beyond dnd5e's own visibility.
 */
function onRenderChatMessage(message, html) {
  logFinalMessage(message);
  const blocked = message.getFlag(MODULE_ID, RESULT_FLAG)?.blocked;
  if ( !Array.isArray(blocked) || !blocked.length ) return;
  for ( const li of html.querySelectorAll(".targets-tray li.target") ) {
    if ( !blocked.includes(li.dataset.uuid) ) continue;
    li.classList.remove("hit");
    li.classList.add("miss", "pheeder-blocked");
    li.dataset.miss = "true";
    li.querySelector(":scope > i")?.setAttribute("class", "fas fa-ban");
    li.querySelector(".ac")?.remove();
    const label = document.createElement("div");
    label.className = "pheeder-blocked-label";
    label.textContent = game.i18n.localize("PHEEDER.Native.BlockedRow");
    li.append(label);
  }
}

/* -------------------------------------------- */
/*  Registration                                */
/* -------------------------------------------- */

export const Dnd5eAttackIntegration = Object.freeze({
  registerSettings() {
    // Key and Boolean type kept from the earlier experimental setting so existing worlds keep their choice.
    game.settings.register(MODULE_ID, SETTINGS.NATIVE_ATTACK_COVER, {
      name: "PHEEDER.Settings.NativeAttackCover.Name",
      hint: "PHEEDER.Settings.NativeAttackCover.Hint",
      scope: "world",
      config: true,
      type: Boolean,
      default: false
    });
  },

  /**
   * @param {object} options
   * @param {boolean} options.midiActive  Midi-QOL is active: native evaluation and total-cover blocking stay off.
   */
  register({ midiActive: midi }) {
    midiActive = midi;
    Hooks.on("dnd5e.preRollAttackV2", onPreRollAttack);
    Hooks.on("dnd5e.rollAttackV2", onRollAttack);
    Hooks.on("dnd5e.renderChatMessage", onRenderChatMessage);
    if ( !attackResolutionOwner() ) {
      setTotalCoverEnforcer(() => (isActive() ? TOTAL_COVER_ENFORCEMENT.BLOCK : null));
    }
  }
});
