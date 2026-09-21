import { test } from "node:test";
import assert from "node:assert/strict";
import {
  boundsOfPoints, dedupePoints, insetRect, insetToward, perimeterPoints, pointInPolygon, rectCells, rectCorners,
  rotatedRectPolygon, segmentPolygonTest, segmentsCross
} from "../scripts/cover/geometry.js";

const G = 100;
const approx = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

test("rectCells splits tokens into grid cells", () => {
  assert.equal(rectCells({ x: 0, y: 0, width: 100, height: 100 }, G).length, 1); // Medium
  assert.equal(rectCells({ x: 0, y: 0, width: 200, height: 200 }, G).length, 4); // Large
  assert.equal(rectCells({ x: 0, y: 0, width: 300, height: 300 }, G).length, 9); // Huge
  assert.equal(rectCells({ x: 0, y: 0, width: 400, height: 400 }, G).length, 16); // Gargantuan
  assert.equal(rectCells({ x: 0, y: 0, width: 50, height: 50 }, G).length, 1); // Tiny
  const cells = rectCells({ x: 100, y: 200, width: 200, height: 100 }, G);
  assert.deepEqual(cells.map(c => [c.x, c.y]), [[100, 200], [200, 200]]);
});

test("perimeterPoints returns only perimeter vertices", () => {
  assert.equal(perimeterPoints({ x: 0, y: 0, width: 100, height: 100 }, G).length, 4);
  assert.equal(perimeterPoints({ x: 0, y: 0, width: 200, height: 200 }, G).length, 8);
  assert.equal(perimeterPoints({ x: 0, y: 0, width: 300, height: 300 }, G).length, 12);
  assert.equal(perimeterPoints({ x: 0, y: 0, width: 400, height: 400 }, G).length, 16);
  const pts = perimeterPoints({ x: 0, y: 0, width: 200, height: 200 }, G);
  assert.ok(!pts.some(p => (p.x === 100) && (p.y === 100)), "interior vertex excluded");
});

test("insetToward moves toward the center without passing it", () => {
  assert.deepEqual(insetToward({ x: 0, y: 0 }, { x: 50, y: 50 }, 5), { x: 5, y: 5 });
  assert.deepEqual(insetToward({ x: 50, y: 0 }, { x: 50, y: 50 }, 5), { x: 50, y: 5 });
  assert.deepEqual(insetToward({ x: 0, y: 0 }, { x: 2, y: 2 }, 5), { x: 2, y: 2 });
});

test("insetRect shrinks and never inverts", () => {
  assert.deepEqual(insetRect({ x: 0, y: 0, width: 100, height: 100 }, 10), { x: 10, y: 10, width: 80, height: 80 });
  assert.deepEqual(insetRect({ x: 0, y: 0, width: 10, height: 10 }, 10), { x: 5, y: 5, width: 0, height: 0 });
});

test("rotatedRectPolygon rotates about the center", () => {
  const poly = rotatedRectPolygon({ x: 0, y: 0, width: 200, height: 100 }, 90);
  // A 200x100 rectangle rotated 90 degrees about (100, 50) spans x 50..150, y -50..150.
  const b = boundsOfPoints(poly);
  approx(b.x, 50); approx(b.y, -50); approx(b.width, 100); approx(b.height, 200);
  assert.deepEqual(rotatedRectPolygon({ x: 0, y: 0, width: 10, height: 10 }, 0), rectCorners({ x: 0, y: 0, width: 10, height: 10 }));
});

test("segmentsCross ignores touching and collinear segments", () => {
  assert.equal(segmentsCross({ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }, { x: 10, y: 0 }), true);
  assert.equal(segmentsCross({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }), false);
  assert.equal(segmentsCross({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 5, y: 0 }, { x: 20, y: 0 }), false);
});

test("pointInPolygon and segmentPolygonTest", () => {
  const sq = rectCorners({ x: 10, y: 10, width: 10, height: 10 });
  assert.equal(pointInPolygon({ x: 15, y: 15 }, sq), true);
  assert.equal(pointInPolygon({ x: 25, y: 15 }, sq), false);
  assert.equal(segmentPolygonTest({ x: 0, y: 15 }, { x: 30, y: 15 }, sq).intersects, true);
  assert.equal(segmentPolygonTest({ x: 0, y: 0 }, { x: 30, y: 0 }, sq).intersects, false);
  // Exactly through two opposite vertices
  assert.equal(segmentPolygonTest({ x: 0, y: 0 }, { x: 30, y: 30 }, sq).intersects, true);
  const inside = segmentPolygonTest({ x: 15, y: 15 }, { x: 50, y: 15 }, sq);
  assert.equal(inside.containsA, true);
  assert.equal(inside.containsB, false);
});

test("dedupePoints merges near-identical points", () => {
  assert.equal(dedupePoints([{ x: 0, y: 0 }, { x: 0.2, y: 0.1 }, { x: 5, y: 5 }]).length, 2);
});
