/**
 * Version, conflict, and AC-adjustment rules for the Midi-QOL integration. Every Midi-specific assumption lives
 * here or in `midi-qol.js`.
 *
 * This file must stay free of Foundry and Midi globals so it can be unit tested in Node.
 */

export const MIDI_MODULE_ID = "midi-qol";

/** The Midi-QOL version this integration was built and audited against. */
export const MIDI_VERIFIED_VERSION = "13.0.65";

/** The Midi major version whose hook and workflow shape the adapter relies on. */
const SUPPORTED_MAJOR = 13;

/**
 * Decide whether a Midi-QOL version is supported.
 * The adapter relies on: the `midi-qol.preCheckHits` and `midi-qol.hitsChecked` hooks, `Workflow#targets`,
 * `Workflow#token`, `Workflow#targetDescriptors` (dnd5e `flags.dnd5e.targets`), and `Workflow#hitDisplayData`.
 * These were verified in 13.0.65. Other 13.x releases are allowed (unverified); other majors are refused.
 * @param {string} version
 * @returns {{supported: boolean, verified: boolean}}
 */
export function checkMidiSupport(version) {
  const major = Number.parseInt(String(version ?? "").split(".")[0], 10);
  const supported = major === SUPPORTED_MAJOR;
  return { supported, verified: supported && (version === MIDI_VERIFIED_VERSION) };
}

/**
 * Midi's own "Calculate Cover" option (`ConfigSettings.optionalRules.coverCalculation`). Any value other than
 * "none" means Midi is already adding cover from another module; adding Pheeder cover too would stack.
 * @param {string|undefined} coverCalculation
 * @returns {boolean}
 */
export function hasConflictingMidiCover(coverCalculation) {
  return !!coverCalculation && (coverCalculation !== "none");
}

/**
 * Midi's "Walls block ranged attacks" option (`ConfigSettings.optionalRules.wallsBlockRange`, default "center").
 * It is a separate wall check (center line or another module) that can disagree with Pheeder's geometry. It is not
 * cover and does not stack, but "none" is recommended so Pheeder alone decides.
 * @param {string|undefined} wallsBlockRange
 * @returns {boolean}
 */
export function hasMidiWallsBlockRange(wallsBlockRange) {
  return !!wallsBlockRange && (wallsBlockRange !== "none");
}

/**
 * The descriptor AC rule is shared with the native dnd5e adapter, so it lives in core (`cover/provider.js`).
 * Re-exported here because the Midi adapter and its tests use it.
 */
export { computeDescriptorAdjustment } from "../cover/provider.js";
