/**
 * Knowledge rules: what a user is allowed to know about a creature blocker. These are separate from physical
 * eligibility (`creature-eligibility.js`). A hidden living creature is physically present, but a player may not
 * learn about it.
 *
 * This file must stay free of Foundry globals so it can be unit tested in Node.
 */

/**
 * Is this token's existence concealed from the user running a calculation?
 * GM-hidden tokens are concealed from every non-GM who does not own them. A concealed token is left out of that
 * user's calculation entirely, so it cannot affect the level, lines, logs, diagnostics, or report they receive.
 * The result is exactly what they would get if the token were not there.
 * @param {{hidden: boolean, userOwnsToken: boolean}} token
 * @param {{isGM: boolean}} user
 * @returns {boolean}
 */
export function isConcealedFromUser({ hidden, userOwnsToken }, { isGM }) {
  return !isGM && !!hidden && !userOwnsToken;
}

/**
 * Must a hidden blocker be anonymized in a chat report? Yes whenever any non-GM can read the message: a public
 * report, or a whisper that includes a player.
 * @param {{hidden: boolean}} blocker
 * @param {boolean} audienceIncludesPlayers
 * @returns {boolean}
 */
export function maskInReport({ hidden }, audienceIncludesPlayers) {
  return !!hidden && audienceIncludesPlayers;
}

/**
 * Whether a report with these whisper recipients can be read by a non-GM.
 * @param {string[]} whisperIds         Empty means public.
 * @param {(id: string) => boolean} isGM
 * @returns {boolean}
 */
export function audienceIncludesPlayers(whisperIds, isGM) {
  if ( !whisperIds.length ) return true;
  return whisperIds.some(id => !isGM(id));
}
