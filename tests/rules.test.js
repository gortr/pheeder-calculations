import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyIgnore, collectBlockers, COVER, evaluateCover, levelFromBlockedCount, normalizeCoverLevel, pairCoverLevel
} from "../scripts/cover/rules.js";
import { insetToward, perimeterPoints, rectCells, rectCenter, rectCorners, segmentsCross } from "../scripts/cover/geometry.js";

const G = 100;
const INSET = 5;

test("normalizeCoverLevel", () => {
  assert.equal(normalizeCoverLevel(2), 2);
  assert.equal(normalizeCoverLevel("3"), 3);
  assert.equal(normalizeCoverLevel(null), null);
  assert.equal(normalizeCoverLevel(""), null);
  assert.equal(normalizeCoverLevel(7, 0), 0);
  assert.equal(normalizeCoverLevel(1.5, 0), 0);
});

test("levelFromBlockedCount follows the four-corner thresholds", () => {
  assert.deepEqual([0, 1, 2, 3, 4].map(n => levelFromBlockedCount(n, 4)), [0, 1, 1, 2, 3]);
  // Hex cells have six corners
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6].map(n => levelFromBlockedCount(n, 6)), [0, 1, 1, 1, 2, 2, 3]);
});

test("pairCoverLevel caps by the strength of the obstruction", () => {
  assert.equal(pairCoverLevel([3, 3, 3, 3]), COVER.TOTAL);
  assert.equal(pairCoverLevel([1, 1, 1, 1]), COVER.HALF); // low wall across everything
  assert.equal(pairCoverLevel([2, 2, 2, 2]), COVER.THREE_QUARTERS);
  assert.equal(pairCoverLevel([3, 3, 3, 0]), COVER.THREE_QUARTERS);
  assert.equal(pairCoverLevel([3, 0, 0, 0]), COVER.HALF);
  assert.equal(pairCoverLevel([3, 3, 1, 1]), COVER.HALF); // different sources do not stack past a tier
  assert.equal(pairCoverLevel([0, 0, 0, 0]), COVER.NONE);
});

test("applyIgnore", () => {
  assert.equal(applyIgnore(COVER.HALF, 0), COVER.HALF);
  assert.equal(applyIgnore(COVER.HALF, 1), COVER.NONE);
  assert.equal(applyIgnore(COVER.THREE_QUARTERS, 1), COVER.THREE_QUARTERS);
  assert.equal(applyIgnore(COVER.THREE_QUARTERS, 2), COVER.NONE);
  assert.equal(applyIgnore(COVER.TOTAL, 2), COVER.TOTAL);
  assert.equal(applyIgnore(COVER.TOTAL, 3), COVER.NONE);
  assert.equal(applyIgnore(COVER.TOTAL, "garbage"), COVER.TOTAL);
});

/* -------------------------------------------- */
/*  Scenario harness                            */
/* -------------------------------------------- */

/** Build test points like the Foundry service does, for square grids. */
function tokenRect(col, row, size = 1) {
  return { x: col * G, y: row * G, width: size * G, height: size * G };
}
function origins(rect, mode) {
  const c = rectCenter(rect);
  if ( mode === "center" ) return [c];
  return perimeterPoints(rect, G).map(p => insetToward(p, c, INSET));
}
function cells(rect) {
  return rectCells(rect, G).map(cell => {
    const c = rectCenter(cell);
    return { points: rectCorners(cell).map(p => insetToward(p, c, INSET)) };
  });
}
/** A ray tester over simple wall segments `{a, b, level, id}`. */
function wallTester(walls) {
  return (a, b) => {
    const blockers = walls.filter(w => segmentsCross(a, b, w.a, w.b));
    return { level: blockers.reduce((m, w) => Math.max(m, w.level), 0), blockers };
  };
}
function run(attacker, target, walls, mode = "center") {
  return evaluateCover({ origins: origins(attacker, mode), cells: cells(target), testRay: wallTester(walls) });
}
const wall = (x0, y0, x1, y1, level = COVER.TOTAL, id = `${x0},${y0},${x1},${y1}`) => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, level, id });

test("scenario: open ground gives no cover", () => {
  assert.equal(run(tokenRect(0, 0), tokenRect(5, 0), []).level, COVER.NONE);
  assert.equal(run(tokenRect(0, 0), tokenRect(1, 0), []).level, COVER.NONE); // adjacent
});

test("scenario: solid wall completely between gives total cover", () => {
  const w = [wall(300, -500, 300, 500)];
  assert.equal(run(tokenRect(0, 0), tokenRect(5, 0), w, "center").level, COVER.TOTAL);
  assert.equal(run(tokenRect(0, 0), tokenRect(5, 0), w, "corner").level, COVER.TOTAL);
});

test("scenario: wall along the target's own edge only blocks from the far side", () => {
  // Wall on the grid line x=500, the left edge of the target's square.
  const w = [wall(500, -500, 500, 500)];
  assert.equal(run(tokenRect(0, 0), tokenRect(5, 0), w).level, COVER.TOTAL);
  // Attacker on the same side as the target: no cover.
  assert.equal(run(tokenRect(8, 0), tokenRect(5, 0), w).level, COVER.NONE);
});

test("scenario: target partly behind a wall end", () => {
  // Wall ending at y=50, halfway down the row the target occupies.
  const w = [wall(300, -500, 300, 50)];
  assert.equal(run(tokenRect(0, 0), tokenRect(5, 0), w, "center").level, COVER.HALF);
  assert.equal(run(tokenRect(0, 0), tokenRect(5, 0), w, "corner").level, COVER.NONE);
});

test("scenario: low wall gives only half cover", () => {
  const w = [wall(300, -500, 300, 500, COVER.HALF)];
  assert.equal(run(tokenRect(0, 0), tokenRect(5, 0), w).level, COVER.HALF);
});

test("scenario: corner mode lets the attacker lean around a corner", () => {
  // Wall from the top ending at y=100 (bottom of the attacker's row), between attacker and target.
  // The target is one row below and to the right.
  const w = [wall(150, -500, 150, 98)];
  assert.equal(run(tokenRect(0, 0), tokenRect(3, 1), w, "center").level, COVER.THREE_QUARTERS);
  assert.equal(run(tokenRect(0, 0), tokenRect(3, 1), w, "corner").level, COVER.NONE);
});

test("scenario: large target partly exposed uses the best cell", () => {
  // Gargantuan target at (5,0); wall hides only its top row.
  const w = [wall(400, -500, 400, 100)];
  const r = run(tokenRect(0, 3), tokenRect(5, 0, 4), w, "corner");
  assert.equal(r.level, COVER.NONE);
});

test("scenario: large attacker versus large target, fully walled", () => {
  const w = [wall(350, -1000, 350, 1000)];
  assert.equal(run(tokenRect(0, 0, 2), tokenRect(5, 0, 2), w, "corner").level, COVER.TOTAL);
});

test("evaluateCover stops early once a pair has no cover", () => {
  const r = run(tokenRect(0, 0), tokenRect(5, 0, 4), [], "corner");
  assert.equal(r.level, COVER.NONE);
  assert.equal(r.rays.length, 4); // one origin, one cell
});

test("collectBlockers deduplicates and sorts strongest first", () => {
  const rays = [
    { blockers: [{ id: "a", level: 1 }, { id: "b", level: 3 }] },
    { blockers: [{ id: "a", level: 1 }] }
  ];
  assert.deepEqual(collectBlockers(rays).map(b => b.id), ["b", "a"]);
});
