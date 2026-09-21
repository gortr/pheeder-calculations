import { FLAGS, MODULE_ID } from "./constants.js";
import { COVER, normalizeCoverLevel } from "./cover/rules.js";
import { calculateCover, getCover, getCoverLabel } from "./cover/cover-service.js";
import { getCoverValue, getIgnoreValue, isEligibleCreatureBlocker } from "./cover/blockers.js";
import { reportCover, setReportOverride } from "./cover/chat.js";
import { clearCoverDebug, drawCoverDebug } from "./cover/debug-draw.js";
import { getCoverContext, getResolvedCover, setCardOverride } from "./cover/context-service.js";

const COVER_DOCUMENTS = new Set(["Wall", "Tile", "Token"]);

/**
 * Set or clear the cover level a Wall, Tile, or Token provides.
 * @param {WallDocument|TileDocument|TokenDocument} document
 * @param {number|null} value  0-3, or null to restore the default.
 * @returns {Promise<Document>}
 */
async function setCoverValue(document, value) {
  if ( !COVER_DOCUMENTS.has(document?.documentName) ) {
    throw new Error(`${MODULE_ID} | setCoverValue expects a Wall, Tile, or Token document.`);
  }
  const level = normalizeCoverLevel(value);
  if ( level === null ) return document.unsetFlag(MODULE_ID, FLAGS.COVER_VALUE);
  return document.setFlag(MODULE_ID, FLAGS.COVER_VALUE, level);
}

/**
 * Build the public API exposed at `game.modules.get("pheeder-calculations").api`.
 * Only functions documented in docs/ARCHITECTURE.md are supported; everything else is internal.
 * @param {{coverEnabled:boolean}} state
 */
export function buildApi({ coverEnabled }) {
  const cover = {
    /** Cover level constants: NONE, HALF, THREE_QUARTERS, TOTAL. */
    LEVELS: COVER,
    enabled: coverEnabled,
    calculate: calculateCover,
    getCover,
    report: reportCover,
    getLabel: getCoverLabel,
    getCoverValue: document => getCoverValue(document),
    setCoverValue,
    getIgnoreValue: token => getIgnoreValue(token?.object ?? token),
    isEligibleCreatureBlocker: (token, context = {}) => isEligibleCreatureBlocker(token?.object ?? token, context),
    setOverride: setReportOverride,
    drawDebug: results => drawCoverDebug(Array.isArray(results) ? results : [results]),
    clearDebug: clearCoverDebug,
    /** Cover Context of an attack usage card (ChatMessage). */
    context: Object.freeze({
      get: getCoverContext,
      resolve: message => [...getResolvedCover(message).values()],
      setOverride: setCardOverride
    })
  };
  return Object.freeze({ cover: Object.freeze(cover) });
}
