/**
 * Native dnd5e 5.3.3 attack adapter (no Midi-QOL).
 *
 * `dnd5e.preRollAttackV2(config, dialog, message)` fires before every attack roll, and `config.subject` is the
 * attack activity. The originating usage card is `message.data.flags.dnd5e.originatingMessage` (set when an attack
 * is triggered right after use) or the card whose button was clicked (`config.event`), the same lookup dnd5e's
 * `BasicRoll.buildPost` uses.
 *
 * 1. Refresh the card's Cover Context for the attack's current targets (GM overrides kept) and update the card if
 *    anything changed.
 * 2. Optionally (world setting, off by default), adjust the target descriptors of *this attack roll's* message
 *    (`message.data.flags.dnd5e.targets[].ac`). dnd5e's attack card evaluates hit/miss per target against exactly
 *    those values (`ChatMessage5e#_enrichAttackTargets`), so its own targets tray then accounts for cover. The roll,
 *    the actor, and the usage card are not changed.
 *
 * Midi-QOL resolves attacks itself: while its Pheeder integration is active it claims attack resolution and this
 * adapter steps aside. Step 2 never runs while Midi-QOL is active at all, because Midi copies these descriptors
 * into its workflow and the cover would otherwise be counted twice.
 */
import { MODULE_ID, SETTINGS } from "../constants.js";
import { getSetting } from "../settings.js";
import { log } from "../core/logger.js";
import { COVER } from "../cover/rules.js";
import { computeDescriptorAdjustment, TOTAL_COVER_BONUS } from "../cover/provider.js";
import { resolveCoverContext } from "../cover/cover-context.js";
import {
  attackResolutionOwner, coverBonuses, getCoverContext, refreshMessageCoverContext, resolveAttackerToken
} from "../cover/context-service.js";

let applyToRolls = false;

/**
 * The usage card this attack roll came from, or null.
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

/**
 * Raise each target descriptor of this attack roll's message by its effective cover, over any status cover.
 * Total cover becomes `null`, dnd5e's own descriptor value for total cover.
 */
function adjustRollTargets(message, context) {
  const descriptors = foundry.utils.getProperty(message, "data.flags.dnd5e.targets");
  if ( !Array.isArray(descriptors) ) return;
  const resolved = [...resolveCoverContext(context, coverBonuses()).values()];
  for ( const descriptor of descriptors ) {
    // Descriptors are actor-keyed; tokens of one linked actor share one, so the strongest cover applies.
    const cover = resolved.filter(r => r.targetActorUuid === descriptor.uuid)
      .reduce((best, r) => (!best || (r.level > best.level) ? r : best), null);
    if ( !cover || (cover.level <= COVER.NONE) ) continue;
    const actor = fromUuidSync(descriptor.uuid, { strict: false });
    const adjustment = computeDescriptorAdjustment({
      descriptorAc: descriptor.ac,
      statusCoverBonus: actor?.system?.attributes?.ac?.cover ?? 0,
      hasStatusTotal: !!actor?.statuses?.has("coverTotal"),
      providerBonus: cover.pheederCoverBonus
    });
    if ( !adjustment.apply ) continue;
    descriptor.ac = adjustment.ac === TOTAL_COVER_BONUS ? null : adjustment.ac;
    log.debug(`Cover | dnd5e attack: ${descriptor.name} AC ${adjustment.baseAc} → ${descriptor.ac ?? "∞"}`);
  }
}

/** `dnd5e.preRollAttackV2` */
function onPreRollAttack(config, dialog, message) {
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
    if ( context && applyToRolls && getSetting(SETTINGS.NATIVE_ATTACK_COVER) ) adjustRollTargets(message, context);
  } catch(err) {
    // Never block the roll.
    log.error("Cover | dnd5e attack refresh failed; the attack continues without it.", err);
  }
}

export const Dnd5eAttackIntegration = Object.freeze({
  registerSettings() {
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
   * @param {boolean} options.adjustRollTargets  False when Midi-QOL is active (Midi reads these descriptors).
   */
  register({ adjustRollTargets: adjust }) {
    applyToRolls = adjust;
    Hooks.on("dnd5e.preRollAttackV2", onPreRollAttack);
  }
});
