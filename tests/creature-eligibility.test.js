import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CREATURE_EXCLUSIONS as X, evaluateCreatureBlocker, isDefeatedInActiveCombat, sizeRank
} from "../scripts/cover/creature-eligibility.js";
import { COVER, evaluateCover } from "../scripts/cover/rules.js";
import { insetRect, insetToward, rectCells, rectCenter, rectCorners, segmentPolygonTest } from "../scripts/cover/geometry.js";

/** A living, visible, unconfigured creature with the default (half) creature cover. */
const living = (overrides = {}) => ({
  isAttacker: false,
  isTarget: false,
  configuredLevel: null,
  defaultLevel: COVER.HALF,
  hasDeadStatus: false,
  combatantDefeated: false,
  deathSavesFailed: false,
  ...overrides
});

test("living creature is eligible at the default level", () => {
  assert.deepEqual(evaluateCreatureBlocker(living()), { eligible: true, level: COVER.HALF });
});

test("configured level is used for living creatures", () => {
  assert.deepEqual(evaluateCreatureBlocker(living({ configuredLevel: 2 })), { eligible: true, level: 2 });
});

test("attacker and target are never blockers", () => {
  assert.equal(evaluateCreatureBlocker(living({ isAttacker: true })).reason, X.ATTACKER);
  assert.equal(evaluateCreatureBlocker(living({ isTarget: true })).reason, X.TARGET);
});

test("configured No Cover excludes the token", () => {
  assert.equal(evaluateCreatureBlocker(living({ configuredLevel: 0 })).reason, X.CONFIGURED_NONE);
});

test("world default of No Cover excludes unconfigured tokens", () => {
  assert.equal(evaluateCreatureBlocker(living({ defaultLevel: 0 })).reason, X.CONFIGURED_NONE);
});

test("dead status excludes the creature", () => {
  assert.equal(evaluateCreatureBlocker(living({ hasDeadStatus: true })).reason, X.DEAD_STATUS);
});

test("defeated combatant excludes the creature", () => {
  assert.equal(evaluateCreatureBlocker(living({ combatantDefeated: true })).reason, X.DEFEATED_COMBATANT);
});

test("three failed death saves exclude the creature", () => {
  assert.equal(evaluateCreatureBlocker(living({ deathSavesFailed: true })).reason, X.DEATH_SAVES);
});

test("restoring a defeated creature makes it eligible again", () => {
  const state = living({ combatantDefeated: true });
  assert.equal(evaluateCreatureBlocker(state).eligible, false);
  state.combatantDefeated = false;
  assert.equal(evaluateCreatureBlocker(state).eligible, true);
});

test("an explicit cover level can never resurrect a dead or defeated creature", () => {
  for ( const level of [1, 2, 3] ) {
    assert.equal(evaluateCreatureBlocker(living({ configuredLevel: level, hasDeadStatus: true })).eligible, false);
    assert.equal(evaluateCreatureBlocker(living({ configuredLevel: level, combatantDefeated: true })).eligible, false);
    assert.equal(evaluateCreatureBlocker(living({ configuredLevel: level, deathSavesFailed: true })).eligible, false);
  }
});

test("hidden is not a physical exclusion", () => {
  assert.equal(X.HIDDEN, undefined);
  // Even if a caller passes a hidden marker, the physical rule ignores it.
  assert.deepEqual(evaluateCreatureBlocker(living({ hidden: true })), { eligible: true, level: COVER.HALF });
});

test("hidden dead creature: death wins", () => {
  assert.equal(evaluateCreatureBlocker(living({ hidden: true, hasDeadStatus: true })).reason, X.DEAD_STATUS);
});

test("state has no HP or condition inputs: 0 HP, unconscious, and prone creatures stay eligible", () => {
  // The rule only consumes explicit death/defeat signals. A living creature at 0 HP (not three failed saves),
  // unconscious, or prone is represented by the default living state and remains a blocker.
  assert.equal(evaluateCreatureBlocker(living()).eligible, true);
  assert.equal(evaluateCreatureBlocker(living({ deathSavesFailed: false })).eligible, true);
});

/* -------------------------------------------- */
/*  Combat relevance (E19-E21)                  */
/* -------------------------------------------- */

const TOKEN = { tokenId: "tok1", sceneId: "sceneA" };
const combat = (active, combatants) => ({ active, combatants });
const cb = (isDefeated, o = {}) => ({ tokenId: "tok1", sceneId: "sceneA", isDefeated, ...o });

test("E19: an old, inactive combat with a defeated Combatant does not exclude a restored token", () => {
  const combats = [combat(false, [cb(true)]), combat(true, [cb(false, { tokenId: "other" })])];
  const defeated = isDefeatedInActiveCombat(combats, TOKEN);
  assert.equal(defeated, false);
  assert.equal(evaluateCreatureBlocker(living({ combatantDefeated: defeated })).eligible, true);
});

test("E19b: an inactive combat alone (none active) does not exclude", () => {
  assert.equal(isDefeatedInActiveCombat([combat(false, [cb(true)])], TOKEN), false);
});

test("E20: a defeated Combatant in the active combat excludes the token", () => {
  const combats = [combat(false, [cb(false)]), combat(true, [cb(true)])];
  const defeated = isDefeatedInActiveCombat(combats, TOKEN);
  assert.equal(defeated, true);
  assert.equal(evaluateCreatureBlocker(living({ combatantDefeated: defeated })).reason, X.DEFEATED_COMBATANT);
});

test("E20b: the active combat must match both the token and the scene", () => {
  assert.equal(isDefeatedInActiveCombat([combat(true, [cb(true, { sceneId: "sceneB" })])], TOKEN), false);
  assert.equal(isDefeatedInActiveCombat([combat(true, [cb(true, { tokenId: "tok2" })])], TOKEN), false);
});

test("E21: Dead status excludes with no relevant combat at all", () => {
  const defeated = isDefeatedInActiveCombat([], TOKEN);
  assert.equal(defeated, false);
  assert.equal(evaluateCreatureBlocker(living({ hasDeadStatus: true, combatantDefeated: defeated })).reason, X.DEAD_STATUS);
});

/* -------------------------------------------- */
/*  End-to-end: only eligible creatures reach the geometry                                */
/* -------------------------------------------- */

const G = 100;
const tokenRect = (col, row) => ({ x: col * G, y: row * G, width: G, height: G });

/** Mirrors CoverBlockers: filter by eligibility first, then build geometry from what remains. */
function creatureTester(creatures) {
  const blockers = creatures
    .map(c => ({ ...c, verdict: evaluateCreatureBlocker(c.state) }))
    .filter(c => c.verdict.eligible)
    .map(c => ({ id: c.id, level: c.verdict.level, polygon: rectCorners(insetRect(c.rect, G * 0.1)) }));
  const tester = (a, b) => {
    const hit = blockers.filter(bl => {
      const t = segmentPolygonTest(a, b, bl.polygon);
      return t.intersects && !t.containsA && !t.containsB;
    });
    return { level: hit.reduce((m, h) => Math.max(m, h.level), 0), blockers: hit };
  };
  return { tester, blockerIds: blockers.map(b => b.id) };
}

function runCenter(attacker, target, creatures) {
  const { tester, blockerIds } = creatureTester(creatures);
  const cells = rectCells(target, G).map(cell => {
    const c = rectCenter(cell);
    return { points: rectCorners(cell).map(p => insetToward(p, c, 5)) };
  });
  return { ...evaluateCover({ origins: [rectCenter(attacker)], cells, testRay: tester }), blockerIds };
}

test("scenario: living creature between gives half cover", () => {
  const r = runCenter(tokenRect(0, 0), tokenRect(2, 0), [{ id: "goblin", rect: tokenRect(1, 0), state: living() }]);
  assert.equal(r.level, COVER.HALF);
});

test("scenario: defeated creature between gives no cover", () => {
  const r = runCenter(tokenRect(0, 0), tokenRect(2, 0),
    [{ id: "goblin", rect: tokenRect(1, 0), state: living({ combatantDefeated: true }) }]);
  assert.equal(r.level, COVER.NONE);
  assert.deepEqual(r.blockerIds, []);
});

test("scenario: dead and living creatures between; the dead one never reaches the geometry", () => {
  const creatures = [
    { id: "corpse", rect: tokenRect(1, 0), state: living({ hasDeadStatus: true, configuredLevel: 3 }) },
    { id: "orc", rect: tokenRect(2, 0), state: living() }
  ];
  const r = runCenter(tokenRect(0, 0), tokenRect(3, 0), creatures);
  assert.deepEqual(r.blockerIds, ["orc"]);
  assert.equal(r.level, COVER.HALF); // the corpse's stale total-cover flag has no effect
  assert.ok(r.rays.every(ray => ray.blockers.every(b => b.id !== "corpse")));
});

/* -------------------------------------------- */
/*  Creature size                               */
/* -------------------------------------------- */

/** dnd5e 5.3.3 `Object.keys(CONFIG.DND5E.actorSizes)`, smallest first. */
const SIZES = ["tiny", "sm", "med", "lg", "huge", "grg"];
const sized = (blocker, target, overrides = {}) => living({
  sizeRule: true, blockerSize: sizeRank(blocker, SIZES), targetSize: sizeRank(target, SIZES), ...overrides
});

test("sizeRank follows dnd5e's size order; unknown sizes are null", () => {
  assert.equal(sizeRank("tiny", SIZES), 0);
  assert.equal(sizeRank("grg", SIZES), 5);
  assert.equal(sizeRank("colossal", SIZES), null);
  assert.equal(sizeRank(undefined, SIZES), null);
});

test("size: a Tiny pixie gives a Medium target no cover", () => {
  assert.equal(evaluateCreatureBlocker(sized("tiny", "med")).reason, X.SMALLER_THAN_TARGET);
});

test("size: any smaller creature gives no cover (Small vs Medium, Medium vs Large)", () => {
  assert.equal(evaluateCreatureBlocker(sized("sm", "med")).reason, X.SMALLER_THAN_TARGET);
  assert.equal(evaluateCreatureBlocker(sized("med", "lg")).reason, X.SMALLER_THAN_TARGET);
});

test("size: same size or larger covers, still capped at the default (half)", () => {
  assert.deepEqual(evaluateCreatureBlocker(sized("med", "med")), { eligible: true, level: COVER.HALF });
  assert.deepEqual(evaluateCreatureBlocker(sized("tiny", "tiny")), { eligible: true, level: COVER.HALF });
  assert.deepEqual(evaluateCreatureBlocker(sized("huge", "med")), { eligible: true, level: COVER.HALF });
});

test("size: a cover level configured on the token overrides the size rule", () => {
  assert.deepEqual(evaluateCreatureBlocker(sized("tiny", "med", { configuredLevel: COVER.HALF })),
    { eligible: true, level: COVER.HALF });
});

test("size: configured No Cover still wins, with its own reason", () => {
  assert.equal(evaluateCreatureBlocker(sized("tiny", "med", { configuredLevel: 0 })).reason, X.CONFIGURED_NONE);
});

test("size: death and defeat are reported before size", () => {
  assert.equal(evaluateCreatureBlocker(sized("tiny", "med", { hasDeadStatus: true })).reason, X.DEAD_STATUS);
});

test("size: setting off restores the core rule (any creature covers)", () => {
  assert.deepEqual(evaluateCreatureBlocker(sized("tiny", "grg", { sizeRule: false })),
    { eligible: true, level: COVER.HALF });
});

test("size: unknown blocker or target size never excludes", () => {
  assert.equal(evaluateCreatureBlocker(sized(undefined, "med")).eligible, true);
  assert.equal(evaluateCreatureBlocker(sized("tiny", undefined)).eligible, true);
});

test("scenario: pixie and orc between a Medium attacker and target; only the orc blocks", () => {
  const creatures = [
    { id: "pixie", rect: tokenRect(1, 0), state: sized("tiny", "med") },
    { id: "orc", rect: tokenRect(2, 0), state: sized("med", "med") }
  ];
  const r = runCenter(tokenRect(0, 0), tokenRect(3, 0), creatures);
  assert.deepEqual(r.blockerIds, ["orc"]);
  assert.equal(r.level, COVER.HALF);
});

test("scenario: pixie alone between gives no cover", () => {
  const r = runCenter(tokenRect(0, 0), tokenRect(2, 0), [{ id: "pixie", rect: tokenRect(1, 0), state: sized("tiny", "med") }]);
  assert.equal(r.level, COVER.NONE);
  assert.deepEqual(r.blockerIds, []);
});
