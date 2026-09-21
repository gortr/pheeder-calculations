import { test } from "node:test";
import assert from "node:assert/strict";
import { audienceIncludesPlayers, isConcealedFromUser, maskInReport } from "../scripts/cover/visibility.js";
import { evaluateCreatureBlocker } from "../scripts/cover/creature-eligibility.js";
import { COVER, evaluateCover } from "../scripts/cover/rules.js";
import { insetRect, insetToward, rectCells, rectCenter, rectCorners, segmentPolygonTest } from "../scripts/cover/geometry.js";

const GM = { isGM: true };
const PLAYER = { isGM: false };

test("hidden tokens are concealed from players but not GMs or owners", () => {
  assert.equal(isConcealedFromUser({ hidden: true, userOwnsToken: false }, PLAYER), true);
  assert.equal(isConcealedFromUser({ hidden: true, userOwnsToken: false }, GM), false);
  assert.equal(isConcealedFromUser({ hidden: true, userOwnsToken: true }, PLAYER), false);
  assert.equal(isConcealedFromUser({ hidden: false, userOwnsToken: false }, PLAYER), false);
});

test("audienceIncludesPlayers", () => {
  const isGM = id => id === "gm1" || id === "gm2";
  assert.equal(audienceIncludesPlayers([], isGM), true); // public
  assert.equal(audienceIncludesPlayers(["gm1", "gm2"], isGM), false);
  assert.equal(audienceIncludesPlayers(["gm1", "p1"], isGM), true);
});

test("maskInReport only masks hidden blockers when players can read", () => {
  assert.equal(maskInReport({ hidden: true }, true), true);
  assert.equal(maskInReport({ hidden: true }, false), false);
  assert.equal(maskInReport({ hidden: false }, true), false);
});

/* -------------------------------------------- */
/*  End-to-end: knowledge filter, then physics, then geometry                            */
/* -------------------------------------------- */

const G = 100;
const tokenRect = (col, row) => ({ x: col * G, y: row * G, width: G, height: G });
const living = (o = {}) => ({
  isAttacker: false, isTarget: false, configuredLevel: null, defaultLevel: COVER.HALF,
  hasDeadStatus: false, combatantDefeated: false, deathSavesFailed: false, ...o
});

/** Mirrors CoverBlockers#collectTokens: concealment first, then eligibility, then geometry. */
function calculate(creatures, user) {
  const blockers = creatures
    .filter(c => !isConcealedFromUser({ hidden: c.hidden, userOwnsToken: false }, user))
    .map(c => ({ ...c, verdict: evaluateCreatureBlocker(c.state) }))
    .filter(c => c.verdict.eligible)
    .map(c => ({ id: c.id, level: c.verdict.level, polygon: rectCorners(insetRect(c.rect, G * 0.1)) }));
  const testRay = (a, b) => {
    const hit = blockers.filter(bl => segmentPolygonTest(a, b, bl.polygon).intersects);
    return { level: hit.reduce((m, h) => Math.max(m, h.level), 0), blockers: hit };
  };
  const cells = rectCells(tokenRect(2, 0), G).map(cell => {
    const c = rectCenter(cell);
    return { points: rectCorners(cell).map(p => insetToward(p, c, 5)) };
  });
  const r = evaluateCover({ origins: [rectCenter(tokenRect(0, 0))], cells, testRay });
  return { level: r.level, ids: [...new Set(r.rays.flatMap(ray => ray.blockers.map(b => b.id)))] };
}

test("hidden living creature blocks in a GM calculation", () => {
  const r = calculate([{ id: "assassin", hidden: true, rect: tokenRect(1, 0), state: living() }], GM);
  assert.equal(r.level, COVER.HALF);
  assert.deepEqual(r.ids, ["assassin"]);
});

test("hidden living creature is absent from a player calculation: no level change, no identity", () => {
  const r = calculate([{ id: "assassin", hidden: true, rect: tokenRect(1, 0), state: living() }], PLAYER);
  assert.equal(r.level, COVER.NONE);
  assert.deepEqual(r.ids, []);
});

test("hidden dead creature never blocks, for GM or player", () => {
  const corpse = [{ id: "corpse", hidden: true, rect: tokenRect(1, 0), state: living({ hasDeadStatus: true }) }];
  assert.equal(calculate(corpse, GM).level, COVER.NONE);
  assert.equal(calculate(corpse, PLAYER).level, COVER.NONE);
});
