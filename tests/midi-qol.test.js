import { test } from "node:test";
import assert from "node:assert/strict";
import { coverBonusesFromConfig, coverLevelToBonus, toProviderCover, TOTAL_COVER_BONUS } from "../scripts/cover/provider.js";
import { COVER } from "../scripts/cover/rules.js";
import {
  checkMidiSupport, computeDescriptorAdjustment, hasConflictingMidiCover, MIDI_VERIFIED_VERSION
} from "../scripts/integrations/midi-qol-rules.js";

const DND5E_STATUS = { coverHalf: { coverBonus: 2 }, coverThreeQuarters: { coverBonus: 5 } };
const BONUSES = coverBonusesFromConfig(DND5E_STATUS);

/* -------------------------------------------- */
/*  Provider normalization                      */
/* -------------------------------------------- */

test("cover bonuses come from dnd5e configuration, with fallbacks", () => {
  assert.deepEqual(BONUSES, { half: 2, threeQuarters: 5 });
  assert.deepEqual(coverBonusesFromConfig({ coverHalf: { coverBonus: 3 }, coverThreeQuarters: { coverBonus: 6 } }),
    { half: 3, threeQuarters: 6 });
  assert.deepEqual(coverBonusesFromConfig(undefined), { half: 2, threeQuarters: 5 });
});

test("level → Midi bonus representation", () => {
  assert.equal(coverLevelToBonus(COVER.NONE, BONUSES), 0);
  assert.equal(coverLevelToBonus(COVER.HALF, BONUSES), 2);
  assert.equal(coverLevelToBonus(COVER.THREE_QUARTERS, BONUSES), 5);
  assert.equal(coverLevelToBonus(COVER.TOTAL, BONUSES), Infinity);
  assert.equal(TOTAL_COVER_BONUS, Infinity);
});

test("provider result uses the EFFECTIVE level, not the detected one", () => {
  const ignoredHalf = toProviderCover({ valid: true, detected: COVER.HALF, ignored: 1, level: COVER.NONE }, BONUSES);
  assert.equal(ignoredHalf.bonus, 0);
  assert.equal(ignoredHalf.detected, COVER.HALF);
  const threeQ = toProviderCover({ valid: true, detected: 2, ignored: 1, level: 2 }, BONUSES);
  assert.equal(threeQ.bonus, 5);
  assert.equal(toProviderCover({ valid: true, detected: 3, ignored: 0, level: 3 }, BONUSES).total, true);
  assert.deepEqual(toProviderCover({ valid: false }, BONUSES).bonus, 0);
});

test("provider result carries no blocker identities", () => {
  const p = toProviderCover({ valid: true, detected: 1, ignored: 0, level: 1, blockers: [{ id: "x", name: "Assassin" }] }, BONUSES);
  assert.deepEqual(Object.keys(p).sort(), ["bonus", "detected", "ignored", "level", "total", "valid"]);
});

/* -------------------------------------------- */
/*  Version & conflict handling                 */
/* -------------------------------------------- */

test("Midi version support", () => {
  assert.deepEqual(checkMidiSupport(MIDI_VERIFIED_VERSION), { supported: true, verified: true });
  assert.deepEqual(checkMidiSupport("13.0.70"), { supported: true, verified: false });
  assert.equal(checkMidiSupport("12.4.20").supported, false);
  assert.equal(checkMidiSupport("14.0.0").supported, false);
  assert.equal(checkMidiSupport(undefined).supported, false);
});

test("conflicting Midi cover provider detection", () => {
  assert.equal(hasConflictingMidiCover("none"), false);
  assert.equal(hasConflictingMidiCover(undefined), false);
  for ( const v of ["simbuls-cover-calculator", "simplecover5e", "levelsautocover", "tokencover"] ) {
    assert.equal(hasConflictingMidiCover(v), true, v);
  }
});

/* -------------------------------------------- */
/*  Descriptor adjustment + Midi hit math       */
/* -------------------------------------------- */

/**
 * A copy of the relevant Midi 13.0.65 arithmetic: recordTargetACModifiers() (descriptor.ac - ac.value),
 * computeTargetAC() with no module or status cover (effectiveAC = ac.value + targetACMod), and checkHits()
 * (hit if total >= AC or critical, but never through an infinite AC).
 */
function midiIsHit({ acValue, descriptorAc, attackTotal, isCritical = false }) {
  const targetACMod = descriptorAc != null ? descriptorAc - acValue : 0;
  const targetAC = acValue + targetACMod;
  let isHit = attackTotal >= targetAC || isCritical;
  if ( !isFinite(targetAC) ) isHit = false;
  return { isHit, targetAC };
}

const adjust = (providerBonus, o = {}) => computeDescriptorAdjustment({
  descriptorAc: 15, statusCoverBonus: 0, hasStatusTotal: false, providerBonus, ...o
});

test("M1 no cover: AC unchanged", () => {
  const a = adjust(0);
  assert.deepEqual(a, { apply: true, baseAc: 15, ac: 15, delta: 0 });
});

test("M2 half cover: AC 15 → 17; a 16 misses, a 17 hits", () => {
  const a = adjust(2);
  assert.equal(a.ac, 17);
  assert.equal(midiIsHit({ acValue: 15, descriptorAc: a.ac, attackTotal: 16 }).isHit, false);
  assert.equal(midiIsHit({ acValue: 15, descriptorAc: a.ac, attackTotal: 17 }).isHit, true);
});

test("M3 three-quarters: AC 15 → 20", () => {
  assert.equal(adjust(5).ac, 20);
});

test("M4 total cover: automatic miss, even on a critical", () => {
  const a = adjust(Infinity);
  assert.equal(a.ac, Infinity);
  assert.equal(midiIsHit({ acValue: 15, descriptorAc: a.ac, attackTotal: 40, isCritical: true }).isHit, false);
});

test("M10 existing dnd5e cover status: no double counting (status acts as a minimum)", () => {
  // Half status already baked into ac.value 17 (base 15 + 2). Pheeder half → no extra.
  assert.equal(adjust(2, { descriptorAc: 17, statusCoverBonus: 2 }).delta, 0);
  // Half status, Pheeder three-quarters → only the excess (+3), total 20.
  const a = adjust(5, { descriptorAc: 17, statusCoverBonus: 2 });
  assert.equal(a.delta, 3);
  assert.equal(a.ac, 20);
  // Three-quarters status, Pheeder half → status wins, nothing added.
  assert.equal(adjust(2, { descriptorAc: 20, statusCoverBonus: 5 }).delta, 0);
  // coverTotal status → Midi handles it; Pheeder abstains.
  assert.deepEqual(adjust(2, { descriptorAc: null, hasStatusTotal: true }), { apply: false, reason: "statusTotal" });
});

test("idempotent: re-running the hook for the same workflow never stacks", () => {
  const first = adjust(2);
  const second = adjust(2, { descriptorAc: first.ac, applied: first });
  assert.equal(second.ac, 17);
  // Re-run after the target moved out of cover: restores the base.
  assert.equal(adjust(0, { descriptorAc: first.ac, applied: first }).ac, 15);
});

test("idempotent after total cover was persisted as null", () => {
  const first = adjust(Infinity);
  assert.equal(adjust(Infinity, { descriptorAc: null, applied: first }).ac, Infinity);
  assert.equal(adjust(2, { descriptorAc: null, applied: first }).ac, 17);
});

test("fresh descriptor data (e.g. re-roll) becomes the new base", () => {
  const first = adjust(2); // 15 -> 17
  // Midi refreshed descriptors from dnd5e: AC is now 16 (e.g. a shield spell).
  const again = adjust(2, { descriptorAc: 16, applied: first });
  assert.equal(again.baseAc, 16);
  assert.equal(again.ac, 18);
});

test("M7/M14 multiple targets are independent", () => {
  const targets = [
    { name: "A", ac: 12, bonus: 0 },
    { name: "B", ac: 14, bonus: 2 },
    { name: "C", ac: 16, bonus: 5 },
    { name: "D", ac: 18, bonus: Infinity }
  ].map(t => ({ ...t, adjusted: adjust(t.bonus, { descriptorAc: t.ac }).ac }));
  assert.deepEqual(targets.map(t => t.adjusted), [12, 16, 21, Infinity]);
  const hits = targets.map(t => midiIsHit({ acValue: t.ac, descriptorAc: t.adjusted, attackTotal: 17 }).isHit);
  assert.deepEqual(hits, [true, true, false, false]);
});

test("a missing descriptor AC is never adjusted", () => {
  assert.deepEqual(adjust(2, { descriptorAc: null }), { apply: false, reason: "noDescriptorAc" });
});
