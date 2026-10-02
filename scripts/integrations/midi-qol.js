/**
 * Experimental Midi-QOL integration: supplies The Pheeder Codex's effective cover to Midi's attack hit checking.
 *
 * Dependency direction: this adapter uses the core cover API. The core never imports anything from here or from
 * Midi. Nothing in Midi is patched or wrapped; only its public hooks and workflow properties are used:
 *
 * - `midi-qol.preCheckHits` (awaited by Midi immediately before `recordTargetACModifiers()` → `checkHits()`):
 *   refresh the attack's shared Cover Context on its usage card (`workflow.itemCardUuid`): automatic cover is
 *   recalculated for the workflow's targets, and GM overrides are kept. Then, for each target, raise that target's
 *   dnd5e target-descriptor AC (`workflow.targetDescriptors`, stored in
 *   `flags.dnd5e.targets` on this attack's chat message) by Pheeder's cover. Midi turns the difference into a
 *   per-target AC modifier, so every target gets its own cover and nothing touches the actor.
 *   The descriptors are never mutated in place: Midi warns they are shared with chat message data, and its getter
 *   may return a clone. A new array is assigned through Midi's `targetDescriptors` setter, which stages it in
 *   Midi's update cache for the chat card. The very next read (`recordTargetACModifiers`) sees it.
 * - `midi-qol.hitsChecked` (after `checkHits()`, before `displayHits()`): add the dnd5e cover icon to Midi's hit
 *   display for targets where Pheeder added cover.
 *
 * Attack rolls only. Dexterity-save cover is deferred (see docs/COVER-DESIGN.md).
 */
import { MODULE_ID, MODULE_TITLE, SETTINGS } from "../constants.js";
import { getSetting } from "../settings.js";
import { log } from "../core/logger.js";
import { getCoverLabel } from "../cover/cover-service.js";
import { resolveCoverContext } from "../cover/cover-context.js";
import {
  claimAttackResolution, coverBonuses, refreshMessageCoverContext, setTotalCoverEnforcer, TOTAL_COVER_ENFORCEMENT
} from "../cover/context-service.js";
import { COVER } from "../cover/rules.js";
import {
  checkMidiSupport, computeDescriptorAdjustment, hasConflictingMidiCover, hasMidiWallsBlockRange, MIDI_MODULE_ID,
  MIDI_VERIFIED_VERSION
} from "./midi-qol-rules.js";

const LOG = "Midi-QOL |";

/** dnd5e cover icons, the same ones Midi uses for its own cover display. */
const COVER_ICONS = Object.freeze({
  [COVER.HALF]: "systems/dnd5e/icons/svg/statuses/cover-half.svg",
  [COVER.THREE_QUARTERS]: "systems/dnd5e/icons/svg/statuses/cover-three-quarters.svg",
  [COVER.TOTAL]: "systems/dnd5e/icons/svg/statuses/cover-total.svg"
});
const ICON_CLASS = "midi-qol-ac-icon pheeder-cover-icon";

/**
 * What Pheeder applied to each workflow, for idempotency and for the hit display. Keyed by the workflow object,
 * so the state is released with the workflow and cannot leak into another attack.
 * @type {WeakMap<object, Map<string, {baseAc: number, ac: number, level: number, delta: number}>>}
 */
const applied = new WeakMap();

let conflictWarned = false;

/* -------------------------------------------- */

function midiModule() {
  return game.modules.get(MIDI_MODULE_ID);
}

/** Midi's optional rules, read through Midi's public API, falling back to its stored setting. */
function midiOptionalRules() {
  try {
    const config = globalThis.MidiQOL?.configSettings?.() ?? game.settings.get(MIDI_MODULE_ID, "ConfigSettings");
    return config?.optionalRules ?? {};
  } catch {
    return {};
  }
}

/** Midi's "Calculate Cover" option. */
function midiCoverCalculation() {
  return midiOptionalRules().coverCalculation;
}

function warnConflictOnce(value) {
  if ( conflictWarned || !game.user.isActiveGM ) return;
  conflictWarned = true;
  ui.notifications.warn(game.i18n.format("PHEEDER.Midi.Conflict", { value }), { permanent: true });
}

/* -------------------------------------------- */
/*  Hooks                                       */
/* -------------------------------------------- */

/**
 * `midi-qol.preCheckHits`: adjust each target's descriptor AC by Pheeder's effective cover.
 * @param {object} workflow  Midi Workflow
 */
async function onPreCheckHits(workflow) {
  try {
    await applyCover(workflow);
  } catch(err) {
    // Never break Midi's workflow: log and let the attack resolve without Pheeder cover.
    log.error(`${LOG} cover could not be applied; the attack continues without it.`, err);
  }
}

async function applyCover(workflow) {
  const coverCalculation = midiCoverCalculation();
  if ( hasConflictingMidiCover(coverCalculation) ) {
    log.debug(`${LOG} Midi "Calculate Cover" is "${coverCalculation}"; Pheeder abstains to avoid stacked cover.`);
    warnConflictOnce(coverCalculation);
    return;
  }
  const attacker = workflow?.token;
  if ( !attacker || !workflow.activity?.attack || (workflow.activity?.target?.affects?.type === "self") ) return;
  const current = workflow.targetDescriptors;
  if ( !Array.isArray(current) ) {
    log.debug(`${LOG} workflow ${workflow.id} has no target descriptors; skipping.`);
    return;
  }

  const record = applied.get(workflow) ?? new Map();
  applied.set(workflow, record);
  log.debug(`${LOG} Attack workflow ${workflow.id}`, `| Attacker: ${attacker.name}`);

  // The shared Cover Context of this attack's usage card is the single source of cover. Refresh it for the
  // workflow's targets (overrides kept) and update the card before Midi displays the hits.
  const card = workflow.itemCardUuid ? fromUuidSync(workflow.itemCardUuid, { strict: false }) : null;
  const targets = [...(workflow.targets ?? [])];
  const { context, persisted } = refreshMessageCoverContext(card, {
    attacker, targets, activityUuid: workflow.activity?.uuid ?? null
  });
  if ( persisted ) await persisted;
  const resolved = resolveCoverContext(context, coverBonuses());

  // Midi keys AC modifiers by actor UUID. Tokens of the same linked actor share a descriptor; they get the
  // strongest cover among them, because one descriptor cannot hold two values. The Cover Context itself stays
  // token-keyed.
  const byActor = new Map();
  for ( const target of targets ) {
    const actorUuid = target.actor?.uuid;
    if ( !actorUuid || (target === attacker) ) continue;
    const cover = resolved.get(target.document?.uuid);
    if ( !cover ) continue;
    log.debug(`${LOG} Target: ${target.name} | Detected cover: ${getCoverLabel(cover.detected)}`
      + ` | ${cover.override === null ? "Automatic" : `GM override: ${getCoverLabel(cover.override)}`}`
      + ` | Effective cover: ${getCoverLabel(cover.level)}`);
    const prior = byActor.get(actorUuid);
    if ( !prior || (cover.level > prior.cover.level) ) byActor.set(actorUuid, { target, cover });
  }

  const descriptors = current.map(d => ({ ...d }));
  let changed = false;
  for ( const [actorUuid, { target, cover }] of byActor ) {
    const descriptor = descriptors.find(d => d.uuid === actorUuid);
    if ( !descriptor ) {
      log.debug(`${LOG} no dnd5e target descriptor for ${target.name}; cover not applied.`);
      continue;
    }
    const actor = target.actor;
    const previous = record.get(actorUuid);
    const adjustment = computeDescriptorAdjustment({
      descriptorAc: descriptor.ac,
      applied: previous ?? null,
      statusCoverBonus: actor.system?.attributes?.ac?.cover ?? 0,
      hasStatusTotal: !!actor.statuses?.has("coverTotal"),
      providerBonus: cover.pheederCoverBonus
    });
    if ( !adjustment.apply ) {
      if ( previous && ((descriptor.ac === previous.ac) || (descriptor.ac == null)) ) {
        descriptor.ac = previous.baseAc; // Restore our earlier change before abstaining.
        record.delete(actorUuid);
        changed = true;
      }
      log.debug(`${LOG} ${target.name}: not applied (${adjustment.reason}).`);
      continue;
    }
    descriptor.ac = adjustment.ac;
    record.set(actorUuid, { baseAc: adjustment.baseAc, ac: adjustment.ac, level: cover.level, delta: adjustment.delta });
    changed = true;
    log.debug(`${LOG} ${target.name}: Applied via: target descriptor AC ${adjustment.baseAc} → ${adjustment.ac}`
      + ` (+${adjustment.delta})`);
  }
  // Stage through Midi's setter, the same path Midi uses for its own descriptor changes.
  if ( changed ) workflow.targetDescriptors = descriptors;
}

/**
 * `midi-qol.hitsChecked`: show the dnd5e cover icon in Midi's hit display for targets where Pheeder added
 * cover beyond any status cover. Midi's own icon already covers status cover.
 * @param {object} workflow
 */
function onHitsChecked(workflow) {
  try {
    const record = applied.get(workflow);
    if ( !record?.size || !workflow.hitDisplayData ) return;
    for ( const target of workflow.targets ?? [] ) {
      const entry = record.get(target.actor?.uuid);
      if ( !entry || (entry.delta <= 0) || (entry.level <= COVER.NONE) ) continue;
      const display = workflow.hitDisplayData[target.document.uuid];
      if ( !display ) continue;
      display.acIcons ??= [];
      if ( display.acIcons.some(i => i.cssClass === ICON_CLASS) ) continue;
      const bonus = Number.isFinite(entry.delta) ? `+${entry.delta}: ` : "";
      display.acIcons.push({
        img: COVER_ICONS[entry.level],
        tooltip: `${bonus}${getCoverLabel(entry.level)} (${MODULE_TITLE})`,
        cssClass: ICON_CLASS,
        useDnd5eIcon: true
      });
    }
  } catch(err) {
    log.error(`${LOG} could not add the cover icon to Midi's hit display.`, err);
  }
}

/* -------------------------------------------- */
/*  Registration                                */
/* -------------------------------------------- */

export const MidiQOLIntegration = Object.freeze({
  /** Register the integration's world setting. Always registered; ignored when Midi is not active. */
  registerSettings() {
    game.settings.register(MODULE_ID, SETTINGS.MIDI_INTEGRATION, {
      name: "PHEEDER.Settings.MidiIntegration.Name",
      hint: "PHEEDER.Settings.MidiIntegration.Hint",
      scope: "world",
      config: true,
      type: Boolean,
      default: true,
      requiresReload: true
    });
  },

  /** Midi is installed and active in this world. */
  isActive() {
    return !!midiModule()?.active;
  },

  /** Support for the active Midi version. */
  support() {
    return checkMidiSupport(midiModule()?.version);
  },

  /**
   * Register the Midi hooks if the setting is on, Midi is active, and its version is supported. Call during
   * `init`, after settings are registered. Does nothing, silently, when Midi is not active.
   * @returns {boolean}  Whether the hooks were registered.
   */
  register() {
    if ( !getSetting(SETTINGS.MIDI_INTEGRATION) || !this.isActive() ) return false;
    const version = midiModule().version;
    if ( !this.support().supported ) {
      Hooks.once("ready", () => {
        if ( game.user.isActiveGM ) {
          ui.notifications.warn(game.i18n.format("PHEEDER.Midi.Unsupported", { version }));
        }
      });
      log.warn(`Midi-QOL version ${version} is not supported by this integration.`);
      return false;
    }
    claimAttackResolution(MIDI_MODULE_ID);
    // Midi turns total cover (Infinity AC) into an automatic miss, even on a critical. The conflict check can still
    // make Pheeder abstain, in which case Midi's own provider decides.
    setTotalCoverEnforcer(() => (hasConflictingMidiCover(midiCoverCalculation()) ? null : TOTAL_COVER_ENFORCEMENT.AUTO_MISS));
    Hooks.on("midi-qol.preCheckHits", onPreCheckHits);
    Hooks.on("midi-qol.hitsChecked", onHitsChecked);
    Hooks.once("ready", () => {
      log.debug(`Midi-QOL integration enabled (version ${version}`
        + `${version === MIDI_VERIFIED_VERSION ? "" : `; verified ${MIDI_VERIFIED_VERSION}`})`);
      const value = midiCoverCalculation();
      if ( hasConflictingMidiCover(value) ) warnConflictOnce(value);
      const walls = midiOptionalRules().wallsBlockRange;
      if ( hasMidiWallsBlockRange(walls) && game.user.isActiveGM ) {
        ui.notifications.info(game.i18n.format("PHEEDER.Midi.WallsBlockRange", { value: walls }));
      }
    });
    return true;
  }
});
