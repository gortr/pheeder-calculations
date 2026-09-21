import { FLAG_PATHS, FLAGS, MODULE_ID, SETTINGS, TEMPLATES } from "../constants.js";
import { getSetting } from "../settings.js";
import { log } from "../core/logger.js";
import { COVER, COVER_LEVELS, normalizeCoverLevel } from "./rules.js";
import { calculateCover, getCoverLabel, resolveToken } from "./cover-service.js";
import { drawCoverDebug } from "./debug-draw.js";
import { CHAT_VISIBILITY } from "./settings.js";
import { audienceIncludesPlayers, maskInReport } from "./visibility.js";

/** Upper bound on attacker/target pairs per request, to keep one keypress from producing a runaway calculation. */
const MAX_PAIRS = 36;

const LEVEL_CSS = Object.freeze({
  [COVER.NONE]: "none",
  [COVER.HALF]: "half",
  [COVER.THREE_QUARTERS]: "three-quarters",
  [COVER.TOTAL]: "total"
});

const BLOCKER_LABELS = Object.freeze({
  wall: "PHEEDER.Cover.Blocker.Wall",
  tile: "PHEEDER.Cover.Blocker.Tile",
  token: "PHEEDER.Cover.Blocker.Token",
  obstruction: "PHEEDER.Cover.Blocker.Obstruction"
});

/* -------------------------------------------- */
/*  Requesting checks                           */
/* -------------------------------------------- */

/** Accept a single reference, an array, or any iterable such as `game.user.targets`. */
function toList(refs) {
  if ( !refs ) return [];
  if ( (typeof refs !== "string") && (typeof refs[Symbol.iterator] === "function") ) return [...refs];
  return [refs];
}

/**
 * Calculate cover for every attacker/target pair, post one chat report, and draw debug rays if enabled.
 * @param {Iterable<Token|TokenDocument|string>|Token|TokenDocument|string} attackerRefs
 * @param {Iterable<Token|TokenDocument|string>|Token|TokenDocument|string} targetRefs
 * @param {object} [options]
 * @param {"center"|"corner"} [options.mode]
 * @param {boolean} [options.chat=true]  Post a chat report.
 * @returns {Promise<import("./cover-service.js").CoverResult[]>}
 */
export async function reportCover(attackerRefs, targetRefs, { mode, chat = true } = {}) {
  const attackers = toList(attackerRefs).map(resolveToken).filter(t => t);
  const targets = toList(targetRefs).map(resolveToken).filter(t => t);
  if ( !attackers.length ) {
    ui.notifications.warn("PHEEDER.Cover.Error.NoAttacker", { localize: true });
    return [];
  }
  if ( !targets.length ) {
    ui.notifications.warn("PHEEDER.Cover.Error.NoTarget", { localize: true });
    return [];
  }

  let pairs = attackers.flatMap(a => targets.filter(t => t !== a).map(t => [a, t]));
  if ( !pairs.length ) {
    ui.notifications.warn("PHEEDER.Cover.Error.SameToken", { localize: true });
    return [];
  }
  if ( pairs.length > MAX_PAIRS ) {
    ui.notifications.warn(game.i18n.format("PHEEDER.Cover.Error.TooManyPairs", { max: MAX_PAIRS }));
    pairs = pairs.slice(0, MAX_PAIRS);
  }

  const results = [];
  for ( const [a, t] of pairs ) {
    try {
      results.push(calculateCover(a, t, { mode }));
    } catch(err) {
      // A geometry failure must never break targeting or the rest of the report.
      log.error(`cover calculation failed for ${a.name} -> ${t.name}`, err);
      ui.notifications.error(game.i18n.format("PHEEDER.Cover.Error.Failed", { attacker: a.name, target: t.name }));
    }
  }
  const valid = results.filter(r => r.valid);

  if ( getSetting(SETTINGS.COVER_DEBUG_DRAW) ) drawCoverDebug(valid);
  if ( chat && valid.length ) await createReportMessage(valid);
  return results;
}

/* -------------------------------------------- */
/*  Report serialization & rendering            */
/* -------------------------------------------- */

/**
 * The name the current user may see for a token. Uses the token's nameplate display mode so a player's report
 * does not reveal names they cannot otherwise see.
 * @param {Token} token
 * @returns {string}
 */
function visibleName(token) {
  const doc = token.document;
  const modes = CONST.TOKEN_DISPLAY_MODES;
  if ( game.user.isGM || doc.isOwner || [modes.ALWAYS, modes.HOVER].includes(doc.displayName) ) return token.name;
  return game.i18n.localize("PHEEDER.Cover.UnknownCreature");
}

/**
 * An attacker or target as stored in a report. GM-hidden tokens without a player owner are anonymized, with no
 * name and no UUID, whenever a player can read the report.
 */
function serializeParticipant(participant, playersCanRead) {
  const token = participant.token;
  const hidden = token.document.hidden && !token.actor?.hasPlayerOwner;
  if ( maskInReport({ hidden }, playersCanRead) ) {
    return { uuid: null, name: game.i18n.localize("PHEEDER.Cover.UnknownCreature") };
  }
  return { uuid: participant.uuid, name: visibleName(token) };
}

/**
 * Report sources. Hidden creature blockers become one generic "obstruction" entry whenever a player can read the
 * report: no name, ID, or UUID, and several hidden blockers are merged so their number is not revealed.
 */
function serializeSources(blockers, playersCanRead) {
  const sources = [];
  let masked = null;
  for ( const b of blockers ) {
    if ( maskInReport(b, playersCanRead) ) {
      masked = { type: "obstruction", level: Math.max(masked?.level ?? 0, b.level), name: null, hidden: false };
      continue;
    }
    const token = b.type === "token" ? canvas.tokens.get(b.id) : null;
    sources.push({ type: b.type, level: b.level, name: token ? visibleName(token) : null, hidden: !!b.hidden });
  }
  if ( masked ) sources.push(masked);
  return sources.sort((a, b) => b.level - a.level);
}

function serializeResult(result, playersCanRead) {
  return {
    attacker: serializeParticipant(result.attacker, playersCanRead),
    target: serializeParticipant(result.target, playersCanRead),
    mode: result.mode,
    detected: result.detected,
    ignored: result.ignored,
    level: result.level,
    override: null,
    sources: serializeSources(result.blockers, playersCanRead),
    raysTested: result.raysTested,
    raysBlocked: result.raysBlocked,
    durationMs: result.durationMs
  };
}

function prepareEntry(entry, index, showControls) {
  const effective = normalizeCoverLevel(entry.override) ?? entry.level;
  const sourceLabel = s => {
    const kind = game.i18n.localize(BLOCKER_LABELS[s.type] ?? BLOCKER_LABELS.wall);
    const name = s.name ? `${kind}: ${s.name}` : kind;
    const tag = s.hidden ? ` [${game.i18n.localize("PHEEDER.Cover.Report.HiddenTag")}]` : "";
    return `${name}${tag} (${getCoverLabel(s.level)})`;
  };
  return {
    index,
    attacker: entry.attacker.name,
    target: entry.target.name,
    effective,
    effectiveLabel: getCoverLabel(effective),
    levelClass: LEVEL_CSS[effective],
    overridden: normalizeCoverLevel(entry.override) !== null,
    calculatedLabel: getCoverLabel(entry.level),
    ignoredCover: entry.detected !== entry.level,
    detectedLabel: getCoverLabel(entry.detected),
    ignoredLabel: getCoverLabel(entry.ignored),
    sources: entry.detected > COVER.NONE ? entry.sources.map(sourceLabel).join(", ") : "",
    modeLabel: game.i18n.localize(`PHEEDER.Cover.Mode.${entry.mode}`),
    raysTested: entry.raysTested,
    raysBlocked: entry.raysBlocked,
    durationMs: entry.durationMs,
    showControls,
    buttons: COVER_LEVELS.map(level => ({
      level,
      label: getCoverLabel(level),
      active: normalizeCoverLevel(entry.override) === level
    }))
  };
}

async function renderReport(report) {
  const showControls = getSetting(SETTINGS.COVER_OVERRIDE_CONTROLS);
  const context = { entries: report.entries.map((e, i) => prepareEntry(e, i, showControls)) };
  return foundry.applications.handlebars.renderTemplate(TEMPLATES.COVER_REPORT, context);
}

function whisperRecipients() {
  switch ( getSetting(SETTINGS.COVER_CHAT_VISIBILITY) ) {
    case CHAT_VISIBILITY.PUBLIC: return [];
    case CHAT_VISIBILITY.SELF: return [game.user.id];
    default: {
      const ids = new Set(ChatMessage.getWhisperRecipients("GM").map(u => u.id));
      ids.add(game.user.id);
      return [...ids];
    }
  }
}

async function createReportMessage(results) {
  const whisper = whisperRecipients();
  const playersCanRead = audienceIncludesPlayers(whisper, id => !!game.users.get(id)?.isGM);
  const report = { entries: results.map(r => serializeResult(r, playersCanRead)) };
  const content = await renderReport(report);
  return ChatMessage.implementation.create({
    content,
    whisper,
    speaker: { alias: game.i18n.localize("PHEEDER.Cover.Report.Title") },
    flags: { [MODULE_ID]: { [FLAGS.COVER_REPORT]: report } }
  });
}

/* -------------------------------------------- */
/*  Manual override                             */
/* -------------------------------------------- */

/**
 * Set or clear the GM override on one entry of a cover report message.
 * @param {ChatMessage} message
 * @param {number} index        Entry index within the report.
 * @param {number|null} level   Cover level, or null to clear the override.
 */
export async function setReportOverride(message, index, level) {
  if ( !game.user.isGM ) return;
  const report = foundry.utils.deepClone(message.getFlag(MODULE_ID, FLAGS.COVER_REPORT));
  const entry = report?.entries?.[index];
  if ( !entry ) return;
  entry.override = normalizeCoverLevel(level);
  const content = await renderReport(report);
  await message.update({ content, [FLAG_PATHS.COVER_REPORT]: report });
}

/**
 * The `renderChatMessageHTML` hook: strip GM-only controls for players and wire up override buttons for GMs.
 * @param {ChatMessage} message
 * @param {HTMLElement} html
 */
export function onRenderChatMessage(message, html) {
  if ( !message.getFlag(MODULE_ID, FLAGS.COVER_REPORT) ) return;
  if ( !game.user.isGM ) {
    html.querySelectorAll(".pheeder-gm-only").forEach(el => el.remove());
    return;
  }
  html.querySelectorAll("[data-pheeder-action='cover-override']").forEach(button => {
    button.addEventListener("click", event => {
      event.preventDefault();
      const { index, level } = button.dataset;
      const current = normalizeCoverLevel(message.getFlag(MODULE_ID, FLAGS.COVER_REPORT)?.entries?.[index]?.override);
      const next = normalizeCoverLevel(level);
      // Clicking the active override again clears it.
      setReportOverride(message, Number(index), next === current ? null : next);
    });
  });
}
