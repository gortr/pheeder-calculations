import { SETTINGS } from "../constants.js";
import { getSetting } from "../settings.js";
import { log } from "../core/logger.js";
import { applyIgnore, collectBlockers, COVER, COVER_LABELS, evaluateCover } from "./rules.js";
import { dedupePoints, insetToward, perimeterPoints, rectCenter, rectCells, rectCorners } from "./geometry.js";
import { CoverBlockers, getIgnoreValue } from "./blockers.js";
import { COVER_MODES } from "./settings.js";
import { coverBonusesFromConfig, toProviderCover } from "./provider.js";

/**
 * How far (as a fraction of grid size) each test point is pulled inside its token or cell. This keeps points off
 * the grid lines where walls are usually drawn, so a wall along a token's edge is correctly on one side of it.
 */
const POINT_INSET = 0.05;

/**
 * @typedef {object} CoverParticipant
 * @property {Token} token
 * @property {string} id
 * @property {string} uuid
 * @property {string} name
 */

/**
 * @typedef {object} CoverResult
 * @property {boolean} valid          False if the calculation could not run; see `error`.
 * @property {string} [error]         Localization key describing why the calculation could not run.
 * @property {CoverParticipant} attacker
 * @property {CoverParticipant} target
 * @property {"center"|"corner"} mode
 * @property {number} detected        Physical cover level found by geometry.
 * @property {number} ignored         Highest level the attacker ignores.
 * @property {number} level           Effective cover level after ignore-cover.
 * @property {object[]} blockers      Obstructions on the blocked lines of the chosen origin/cell pair, strongest first.
 * @property {number} raysTested
 * @property {number} raysBlocked
 * @property {object[]} rays          Every line tested, for diagnostics and debug drawing.
 * @property {object|null} best       The origin/cell pair that gave the attacker the least cover.
 * @property {{origins:object[], cells:object[]}} points
 * @property {string} reason          Short human-readable explanation.
 * @property {{excludedCreatures: object[]}} [diagnostics]  Only when debug logging is on: nearby creatures that
 *                                    were not used as blockers, each `{id, name, reason}`.
 * @property {number} durationMs
 */

/**
 * Resolve a Token placeable on the currently viewed scene from a Token, TokenDocument, or UUID.
 * @param {Token|TokenDocument|string} ref
 * @returns {Token|null}
 */
export function resolveToken(ref) {
  if ( !ref || !canvas?.ready ) return null;
  if ( typeof ref === "string" ) ref = fromUuidSync(ref, { strict: false });
  if ( ref instanceof foundry.canvas.placeables.Token ) return ref;
  if ( ref?.documentName === "Token" ) return ref.object ?? null;
  return null;
}

function participant(token) {
  return { token, id: token.document.id, uuid: token.document.uuid, name: token.name };
}

function failure(error, attacker, target) {
  return {
    valid: false,
    error,
    attacker: attacker ? participant(attacker) : null,
    target: target ? participant(target) : null
  };
}

/* -------------------------------------------- */
/*  Point construction                          */
/* -------------------------------------------- */

/**
 * Target cells: each occupied grid space, with its corners pulled slightly inward.
 * Square and gridless scenes split the token's rectangle into grid-sized cells. Hex scenes use the hexes the token
 * occupies and each hex's six vertices.
 * @param {Token} token
 * @returns {{points:{x:number,y:number}[]}[]}
 */
function targetCells(token) {
  const grid = canvas.grid;
  const inset = grid.size * POINT_INSET;
  if ( grid.isHexagonal ) {
    return token.document.getOccupiedGridSpaceOffsets().map(offset => {
      const center = grid.getCenterPoint(offset);
      return { points: grid.getVertices(offset).map(v => insetToward(v, center, inset)) };
    });
  }
  return rectCells(token.bounds, grid.size).map(cell => {
    const center = rectCenter(cell);
    return { points: rectCorners(cell).map(p => insetToward(p, center, inset)) };
  });
}

/**
 * Attacker origin points. Center mode uses only the token center. Corner mode uses the vertices of the attacker's
 * space (perimeter vertices on square and gridless scenes, all hex vertices on hex scenes), pulled slightly inward.
 * @param {Token} token
 * @param {"center"|"corner"} mode
 * @returns {{x:number,y:number}[]}
 */
function attackerOrigins(token, mode) {
  const center = token.center;
  if ( mode === COVER_MODES.CENTER ) return [{ x: center.x, y: center.y }];
  const grid = canvas.grid;
  const inset = grid.size * POINT_INSET;
  let points;
  if ( grid.isHexagonal ) {
    points = dedupePoints(token.document.getOccupiedGridSpaceOffsets().flatMap(o => grid.getVertices(o)));
  }
  else points = perimeterPoints(token.bounds, grid.size);
  return points.map(p => insetToward(p, center, inset));
}

/* -------------------------------------------- */
/*  Calculation                                 */
/* -------------------------------------------- */

/**
 * Calculate the cover a target has against an attacker on the current scene. Synchronous and side-effect free:
 * it reads the canvas and returns a result object.
 * @param {Token|TokenDocument|string} attackerRef
 * @param {Token|TokenDocument|string} targetRef
 * @param {object} [options]
 * @param {"center"|"corner"} [options.mode]       Defaults to the world setting.
 * @param {boolean} [options.ignoreCover=true]     Apply the attacker's ignore-cover flags.
 * @param {User} [options.user=game.user]          Whose knowledge the calculation uses. For a non-GM, GM-hidden
 *                                                 tokens they do not own are left out entirely, so the result
 *                                                 never reveals them. For a GM, hidden living creatures block.
 * @returns {CoverResult}
 */
export function calculateCover(attackerRef, targetRef, options = {}) {
  const start = performance.now();
  if ( !canvas?.ready || !canvas.scene ) return failure("PHEEDER.Cover.Error.NoCanvas");
  const attacker = resolveToken(attackerRef);
  const target = resolveToken(targetRef);
  if ( !attacker ) return failure("PHEEDER.Cover.Error.NoAttacker", null, target);
  if ( !target ) return failure("PHEEDER.Cover.Error.NoTarget", attacker, null);
  if ( attacker === target ) return failure("PHEEDER.Cover.Error.SameToken", attacker, target);

  const mode = Object.values(COVER_MODES).includes(options.mode) ? options.mode : getSetting(SETTINGS.COVER_MODE);
  const origins = attackerOrigins(attacker, mode);
  const cells = targetCells(target);
  const blockers = new CoverBlockers({
    attacker,
    target,
    user: options.user ?? game.user,
    points: [...origins, ...cells.flatMap(c => c.points)]
  });

  const evaluation = evaluateCover({ origins, cells, testRay: (a, b) => blockers.testRay(a, b) });
  const detected = evaluation.level ?? COVER.NONE;
  const ignored = options.ignoreCover === false ? COVER.NONE : getIgnoreValue(attacker);
  const level = applyIgnore(detected, ignored);
  const bestRays = evaluation.best?.rays ?? [];

  const result = {
    valid: true,
    attacker: participant(attacker),
    target: participant(target),
    mode,
    detected,
    ignored,
    level,
    blockers: collectBlockers(bestRays.filter(r => r.level > COVER.NONE)),
    raysTested: evaluation.rays.length,
    raysBlocked: evaluation.rays.filter(r => r.level > COVER.NONE).length,
    rays: evaluation.rays,
    best: evaluation.best,
    points: { origins, cells },
    reason: explain(detected, ignored, level),
    durationMs: Math.round((performance.now() - start) * 100) / 100
  };
  if ( log.isDebug ) result.diagnostics = { excludedCreatures: blockers.excludedCreatures };
  log.debug(`cover ${attacker.name} -> ${target.name}`, {
    mode, detected, ignored, level,
    raysTested: result.raysTested, raysBlocked: result.raysBlocked,
    blockers: result.blockers, durationMs: result.durationMs
  });
  return result;
}

function explain(detected, ignored, level) {
  const label = l => game.i18n.localize(COVER_LABELS[l]);
  if ( detected === level ) return game.i18n.format("PHEEDER.Cover.Reason.Detected", { level: label(detected) });
  return game.i18n.format("PHEEDER.Cover.Reason.Ignored", { detected: label(detected), ignored: label(ignored) });
}

/**
 * Localized label for a cover level.
 * @param {number} level
 * @returns {string}
 */
export function getCoverLabel(level) {
  return game.i18n.localize(COVER_LABELS[level] ?? COVER_LABELS[COVER.NONE]);
}

/**
 * Cover in the stable external-provider shape (`provider.js`): effective level, detected level, ignored level,
 * and the AC bonus from dnd5e's configured cover bonuses (`Infinity` for total cover). It has no blocker identities,
 * so it is safe to hand to other modules. The same visibility rules as `calculateCover` apply, via `options.user`.
 * @param {Token|TokenDocument|string} attacker
 * @param {Token|TokenDocument|string} target
 * @param {object} [options]  Same as `calculateCover`.
 * @returns {import("./provider.js").ProviderCover}
 */
export function getCover(attacker, target, options = {}) {
  return toProviderCover(calculateCover(attacker, target, options), coverBonusesFromConfig(CONFIG.DND5E?.statusEffects));
}
