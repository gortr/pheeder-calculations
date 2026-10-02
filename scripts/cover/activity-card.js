/**
 * Cover on the dnd5e activity (usage) card: the Attack/Damage card becomes the visible Cover Context of the attack.
 *
 * - `dnd5e.preCreateUsageMessage(activity, messageConfig)`: for attack activities with targets, compute the
 *   context and put it in the new message's data. The card is created with it, so there is no extra message and
 *   no follow-up update.
 * - `dnd5e.renderChatMessage(message, html)`: fires after dnd5e (and Midi-QOL, whose chat class extends dnd5e's)
 *   renders a message. If the message has a context, insert a compact cover section above the card buttons. Only
 *   reads; never writes, so re-renders cannot loop.
 */
import { FLAGS, MODULE_ID, SETTINGS } from "../constants.js";
import { getSetting } from "../settings.js";
import { log } from "../core/logger.js";
import { COVER, COVER_LABELS } from "./rules.js";
import { canSeeTargetAc, presentEntry } from "./cover-context.js";
import {
  buildCoverContext, dnd5eTargetAC, getCoverContext, getResolvedCover, resolveAttackerToken, setCardOverride,
  totalCoverEnforcement, TOTAL_COVER_ENFORCEMENT
} from "./context-service.js";

const SECTION_CLASS = "pheeder-calculations-cover";

const LEVEL_CLASS = Object.freeze({
  [COVER.NONE]: "none",
  [COVER.HALF]: "half",
  [COVER.THREE_QUARTERS]: "three-quarters",
  [COVER.TOTAL]: "total"
});

const LEVEL_ICON = Object.freeze({
  [COVER.NONE]: "fa-regular fa-circle",
  [COVER.HALF]: "fa-solid fa-shield-halved",
  [COVER.THREE_QUARTERS]: "fa-solid fa-shield-halved",
  [COVER.TOTAL]: "fa-solid fa-shield"
});

const label = level => game.i18n.localize(COVER_LABELS[level]);

/**
 * The name the current user may see for a token document. The target was legitimately targeted, but the
 * nameplate and hidden rules still apply.
 * @param {TokenDocument|null} doc
 * @returns {string}
 */
function displayTokenName(doc) {
  const unknown = game.i18n.localize("PHEEDER.Cover.UnknownCreature");
  if ( !doc ) return unknown;
  if ( game.user.isGM || doc.isOwner ) return doc.name;
  if ( doc.hidden ) return unknown;
  const modes = CONST.TOKEN_DISPLAY_MODES;
  return [modes.ALWAYS, modes.HOVER].includes(doc.displayName) ? doc.name : unknown;
}

/* -------------------------------------------- */
/*  Creation                                    */
/* -------------------------------------------- */

/**
 * `dnd5e.preCreateUsageMessage`: attach the initial Cover Context to attack usage cards that have targets.
 * Without targets no context is created, so the card shows no cover section rather than a bogus result.
 * @param {Activity} activity
 * @param {object} messageConfig
 */
function onPreCreateUsageMessage(activity, messageConfig) {
  try {
    if ( (activity?.type !== "attack") || !messageConfig?.data ) return;
    const targets = [...(game.user.targets ?? [])];
    if ( !targets.length ) return;
    // Starting AC comes from the descriptors dnd5e (or Midi's messageFlags) put on this very message.
    const descriptors = foundry.utils.getProperty(messageConfig.data, "flags.dnd5e.targets");
    const context = buildCoverContext({ activity, attacker: resolveAttackerToken(activity), targets, descriptors });
    if ( !context ) return;
    foundry.utils.setProperty(messageConfig.data, `flags.${MODULE_ID}.${FLAGS.COVER_CONTEXT}`, context);
    log.debug("Cover | Cover Context attached to activity card", context);
    if ( log.isDebug ) {
      let attackRollVisibility = "none";
      try { attackRollVisibility = game.settings.get("dnd5e", "attackRollVisibility"); } catch { /* keep "none" */ }
      for ( const entry of context.targets ) {
        const actor = fromUuidSync(entry.targetActorUuid ?? "", { strict: false });
        if ( !canSeeTargetAc({ isGM: game.user.isGM, attackRollVisibility, ownsTarget: !!actor?.isOwner }) ) continue;
        const actorAC = dnd5eTargetAC(actor);
        if ( actorAC !== entry.baseAC ) {
          log.debug(`Cover | Card AC | creation descriptor AC ${entry.baseAC} differs from dnd5e actor AC ${actorAC}`);
        }
      }
    }
  } catch(err) {
    // Never block the activity: the card is simply created without cover.
    log.error("Cover | could not create the Cover Context for the activity card", err);
  }
}

/* -------------------------------------------- */
/*  Rendering                                   */
/* -------------------------------------------- */

function el(tag, className, text) {
  const node = document.createElement(tag);
  if ( className ) node.className = className;
  if ( text !== undefined ) node.textContent = text;
  return node;
}

function overrideSelect(message, targetTokenUuid, override) {
  const select = el("select", "pheeder-cover-override");
  select.dataset.tooltip = game.i18n.localize("PHEEDER.Cover.Card.OverrideTooltip");
  select.ariaLabel = game.i18n.localize("PHEEDER.Cover.Card.OverrideTooltip");
  const options = [["", game.i18n.localize("PHEEDER.Cover.Card.Automatic")],
    ...Object.keys(COVER_LABELS).map(k => [k, label(Number(k))])];
  for ( const [value, text] of options ) {
    const option = el("option", null, text);
    option.value = value;
    option.selected = (override === null) ? (value === "") : (value === String(override));
    select.append(option);
  }
  select.addEventListener("change", event => {
    event.stopPropagation();
    const value = select.value === "" ? null : Number(select.value);
    select.disabled = true;
    setCardOverride(message, targetTokenUuid, value);
  });
  return select;
}

/**
 * One target as a compact stacked block, sized for the narrow chat sidebar:
 *
 *   Goblin Minion                (only when the card has several targets)
 *   🛡 Half Cover       +2 AC
 *      AC 12 → 14               (only for viewers allowed to see the AC)
 *      <ignore-cover note>      (only when the attacker's ignore-cover reduced it)
 *      [ Automatic ▼ ]          (GM only)
 */
function buildTarget(message, resolved, display, { gmControls, showName, name }) {
  const item = el("li", `pheeder-cover-target level-${LEVEL_CLASS[display.level]}`);
  if ( showName ) item.append(el("div", "pheeder-cover-name", name));

  const line = el("div", "pheeder-cover-line");
  const icon = el("i", `pheeder-cover-icon ${LEVEL_ICON[display.level]}`);
  icon.inert = true;
  line.append(icon, el("span", "pheeder-cover-level", label(display.level)));
  if ( display.overridden ) {
    const tag = el("span", "pheeder-cover-tag", game.i18n.localize("PHEEDER.Cover.Card.GMTag"));
    tag.dataset.tooltip = game.i18n.format("PHEEDER.Cover.Card.Calculated", { level: label(display.detected) });
    line.append(tag);
  }
  if ( display.bonusText ) {
    line.append(el("span", "pheeder-cover-bonus",
      game.i18n.format("PHEEDER.Cover.Card.Bonus", { bonus: display.bonusText })));
  }
  item.append(line);

  if ( display.totalCoverState ) {
    const key = display.totalCoverState === TOTAL_COVER_ENFORCEMENT.BLOCK
      ? "PHEEDER.Cover.Card.AttackBlocked"
      : "PHEEDER.Cover.Card.AutoMiss";
    item.append(el("div", "pheeder-cover-sub pheeder-cover-blocked", game.i18n.localize(key)));
  }
  else if ( display.ac && (display.ac.effective !== null) && (display.ac.effective !== display.ac.base) ) {
    item.append(el("div", "pheeder-cover-sub pheeder-cover-ac",
      game.i18n.format("PHEEDER.Cover.Card.AC", { base: display.ac.base, effective: display.ac.effective })));
  }
  if ( display.ignoreApplied ) {
    item.append(el("div", "pheeder-cover-sub pheeder-cover-note", game.i18n.format("PHEEDER.Cover.Card.IgnoreNote", {
      basis: label(display.basis), ignored: label(resolved.ignored)
    })));
  }
  if ( gmControls ) {
    const control = el("div", "pheeder-cover-sub pheeder-cover-control");
    control.append(overrideSelect(message, resolved.targetTokenUuid, resolved.override));
    item.append(control);
  }
  return item;
}

/**
 * Debug-only trace of the AC arithmetic for one target. AC numbers are logged only for viewers allowed to see
 * them. The usage card's current dnd5e descriptor AC is logged for comparison only: integrations may have
 * written the cover-adjusted value there (Midi does, through its workflow), which is why the card never reads it.
 */
function logCardAC(message, resolved, name, showAc) {
  if ( !log.isDebug ) return;
  const lines = [`Card AC | ${name}`, `Detected cover: ${label(resolved.detected)}`
    + (resolved.override === null ? "" : ` | GM override: ${label(resolved.override)}`)
    + ` | Effective: ${label(resolved.level)}`];
  if ( showAc ) {
    const cardDescriptor = message.getFlag("dnd5e", "targets")?.find(d => d.uuid === resolved.targetActorUuid);
    lines.push(`Base (dnd5e target) AC: ${resolved.baseAC ?? "unknown"}`
      + ` | Existing status cover: ${resolved.existingCoverBonus}`
      + ` | Pheeder bonus: ${resolved.pheederCoverBonus}`
      + ` | Additional applied: ${resolved.additionalCoverBonus}`
      + ` | Displayed: ${resolved.baseAC ?? "?"} -> ${resolved.effectiveAC ?? "?"}`);
    lines.push(`(Usage-card descriptor AC now: ${cardDescriptor?.ac ?? "none"}; not used for display)`);
  }
  log.debug(lines.join("\n"));
}

/**
 * `dnd5e.renderChatMessage`: insert the cover section into activity cards that carry a Cover Context.
 * All AC figures come from the context (captured from dnd5e's own target AC), never from descriptors that
 * integrations may have adjusted since.
 * @param {ChatMessage} message
 * @param {HTMLElement} html
 */
function onRenderChatMessage(message, html) {
  try {
    if ( !getSetting(SETTINGS.COVER_CARD_ENABLED) ) return;
    const context = getCoverContext(message);
    if ( !context?.targets.length ) return;
    html.querySelector(`.${SECTION_CLASS}`)?.remove();

    const showNone = getSetting(SETTINGS.COVER_CARD_SHOW_NONE);
    let attackRollVisibility = "none";
    try { attackRollVisibility = game.settings.get("dnd5e", "attackRollVisibility"); } catch { /* keep "none" */ }
    const gmControls = game.user.isGM && getSetting(SETTINGS.COVER_OVERRIDE_CONTROLS);
    const showName = context.targets.length > 1;
    const enforcement = totalCoverEnforcement();
    const list = el("ul", "pheeder-cover-targets unlist");
    for ( const resolved of getResolvedCover(message).values() ) {
      const targetActor = fromUuidSync(resolved.targetActorUuid ?? "", { strict: false });
      const showAc = canSeeTargetAc({ isGM: game.user.isGM, attackRollVisibility, ownsTarget: !!targetActor?.isOwner });
      const name = displayTokenName(fromUuidSync(resolved.targetTokenUuid, { strict: false }));
      logCardAC(message, resolved, name, showAc);
      const display = presentEntry(resolved, { showNone: showNone || gmControls, showAc, totalCoverEnforcement: enforcement });
      if ( display ) list.append(buildTarget(message, resolved, display, { gmControls, showName, name }));
    }
    if ( !list.childElementCount ) return;

    const section = el("section", SECTION_CLASS);
    section.dataset.tooltipDirection = "LEFT";
    section.append(list);
    const buttons = html.querySelector(".card-buttons");
    if ( buttons ) buttons.before(section);
    else (html.querySelector(".chat-card") ?? html.querySelector(".message-content") ?? html).append(section);
  } catch(err) {
    log.error("Cover | could not render cover on the activity card", err);
  }
}

/* -------------------------------------------- */

export function registerActivityCardHooks() {
  Hooks.on("dnd5e.preCreateUsageMessage", onPreCreateUsageMessage);
  Hooks.on("dnd5e.renderChatMessage", onRenderChatMessage);
}
