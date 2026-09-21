/**
 * Plane geometry helpers for cover calculation.
 *
 * This file must stay free of Foundry globals so it can be unit tested in Node.
 * Points are plain `{x, y}` objects; rectangles are `{x, y, width, height}`; polygons are arrays of points.
 */

const EPSILON = 1e-9;

/**
 * Split a rectangle into grid-sized cells. Each dimension is divided into `round(size / cellSize)` cells, with a
 * minimum of one, so a 2x2 token gives four cells and a Tiny (0.5x0.5) token gives one.
 * @param {{x:number,y:number,width:number,height:number}} rect
 * @param {number} cellSize
 * @returns {{x:number,y:number,width:number,height:number}[]}
 */
export function rectCells(rect, cellSize) {
  const cols = Math.max(1, Math.round(rect.width / cellSize));
  const rows = Math.max(1, Math.round(rect.height / cellSize));
  const w = rect.width / cols;
  const h = rect.height / rows;
  const cells = [];
  for ( let c = 0; c < cols; c++ ) {
    for ( let r = 0; r < rows; r++ ) {
      cells.push({ x: rect.x + (c * w), y: rect.y + (r * h), width: w, height: h });
    }
  }
  return cells;
}

/**
 * The four corners of a rectangle, clockwise from the top-left.
 * @param {{x:number,y:number,width:number,height:number}} rect
 * @returns {{x:number,y:number}[]}
 */
export function rectCorners({ x, y, width, height }) {
  return [
    { x, y },
    { x: x + width, y },
    { x: x + width, y: y + height },
    { x, y: y + height }
  ];
}

/**
 * The center point of a rectangle.
 * @param {{x:number,y:number,width:number,height:number}} rect
 * @returns {{x:number,y:number}}
 */
export function rectCenter({ x, y, width, height }) {
  return { x: x + (width / 2), y: y + (height / 2) };
}

/**
 * Grid vertices along the perimeter of a rectangle, spaced as in `rectCells`. For a 1x1 token these are its four
 * corners; for a 2x2 token, the eight perimeter vertices. Interior vertices are omitted because an interior point
 * never gives a better line than the perimeter.
 * @param {{x:number,y:number,width:number,height:number}} rect
 * @param {number} cellSize
 * @returns {{x:number,y:number}[]}
 */
export function perimeterPoints(rect, cellSize) {
  const cols = Math.max(1, Math.round(rect.width / cellSize));
  const rows = Math.max(1, Math.round(rect.height / cellSize));
  const w = rect.width / cols;
  const h = rect.height / rows;
  const points = [];
  for ( let c = 0; c <= cols; c++ ) {
    for ( let r = 0; r <= rows; r++ ) {
      const onEdge = (c === 0) || (c === cols) || (r === 0) || (r === rows);
      if ( onEdge ) points.push({ x: rect.x + (c * w), y: rect.y + (r * h) });
    }
  }
  return points;
}

/**
 * Move a point toward a center by up to `distance` along each axis, never passing the center.
 * Used to pull test points slightly inside a token so lines ending exactly on a grid line (where walls usually
 * lie) are not treated as crossing that wall.
 * @param {{x:number,y:number}} point
 * @param {{x:number,y:number}} center
 * @param {number} distance
 * @returns {{x:number,y:number}}
 */
export function insetToward(point, center, distance) {
  const step = (from, to) => {
    const d = to - from;
    if ( Math.abs(d) < EPSILON ) return from;
    return from + (Math.sign(d) * Math.min(distance, Math.abs(d)));
  };
  return { x: step(point.x, center.x), y: step(point.y, center.y) };
}

/**
 * Shrink a rectangle by `distance` on every side (never below zero size).
 * @param {{x:number,y:number,width:number,height:number}} rect
 * @param {number} distance
 * @returns {{x:number,y:number,width:number,height:number}}
 */
export function insetRect({ x, y, width, height }, distance) {
  const dx = Math.min(distance, width / 2);
  const dy = Math.min(distance, height / 2);
  return { x: x + dx, y: y + dy, width: width - (2 * dx), height: height - (2 * dy) };
}

/**
 * The corners of a rectangle rotated about its center.
 * @param {{x:number,y:number,width:number,height:number}} rect
 * @param {number} [rotation=0]  Degrees, clockwise (Foundry's convention on a y-down canvas).
 * @returns {{x:number,y:number}[]}
 */
export function rotatedRectPolygon(rect, rotation = 0) {
  const corners = rectCorners(rect);
  if ( !rotation ) return corners;
  const c = rectCenter(rect);
  const rad = (rotation * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return corners.map(({ x, y }) => {
    const dx = x - c.x;
    const dy = y - c.y;
    return { x: c.x + (dx * cos) - (dy * sin), y: c.y + (dx * sin) + (dy * cos) };
  });
}

/**
 * Axis-aligned bounding box of a set of points, padded on every side.
 * @param {{x:number,y:number}[]} points
 * @param {number} [pad=0]
 * @returns {{x:number,y:number,width:number,height:number}}
 */
export function boundsOfPoints(points, pad = 0) {
  let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
  for ( const { x, y } of points ) {
    minX = Math.min(minX, x); minY = Math.min(minY, y);
    maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
  }
  return { x: minX - pad, y: minY - pad, width: (maxX - minX) + (2 * pad), height: (maxY - minY) + (2 * pad) };
}

/**
 * Remove duplicate points, treating points within `tolerance` on both axes as equal.
 * @param {{x:number,y:number}[]} points
 * @param {number} [tolerance=0.5]
 * @returns {{x:number,y:number}[]}
 */
export function dedupePoints(points, tolerance = 0.5) {
  const out = [];
  for ( const p of points ) {
    if ( !out.some(q => (Math.abs(q.x - p.x) <= tolerance) && (Math.abs(q.y - p.y) <= tolerance)) ) out.push(p);
  }
  return out;
}

function orient(a, b, c) {
  return ((b.x - a.x) * (c.y - a.y)) - ((b.y - a.y) * (c.x - a.x));
}

/**
 * Whether segments AB and CD properly cross (touching at an endpoint or collinear overlap does not count).
 * @returns {boolean}
 */
export function segmentsCross(a, b, c, d) {
  const o1 = orient(a, b, c);
  const o2 = orient(a, b, d);
  const o3 = orient(c, d, a);
  const o4 = orient(c, d, b);
  return (((o1 > EPSILON) && (o2 < -EPSILON)) || ((o1 < -EPSILON) && (o2 > EPSILON)))
    && (((o3 > EPSILON) && (o4 < -EPSILON)) || ((o3 < -EPSILON) && (o4 > EPSILON)));
}

/**
 * Even-odd point-in-polygon test. Points exactly on the boundary may go either way.
 * @param {{x:number,y:number}} p
 * @param {{x:number,y:number}[]} polygon
 * @returns {boolean}
 */
export function pointInPolygon(p, polygon) {
  let inside = false;
  for ( let i = 0, j = polygon.length - 1; i < polygon.length; j = i++ ) {
    const a = polygon[i];
    const b = polygon[j];
    if ( ((a.y > p.y) !== (b.y > p.y)) && (p.x < (((b.x - a.x) * (p.y - a.y)) / (b.y - a.y)) + a.x) ) inside = !inside;
  }
  return inside;
}

/**
 * Test a segment against a (convex or simple) polygon.
 * @param {{x:number,y:number}} a
 * @param {{x:number,y:number}} b
 * @param {{x:number,y:number}[]} polygon
 * @returns {{intersects:boolean, containsA:boolean, containsB:boolean}}
 *   `intersects` is true when any part of the segment lies inside the polygon.
 */
export function segmentPolygonTest(a, b, polygon) {
  const containsA = pointInPolygon(a, polygon);
  const containsB = pointInPolygon(b, polygon);
  if ( containsA || containsB ) return { intersects: true, containsA, containsB };
  for ( let i = 0; i < polygon.length; i++ ) {
    if ( segmentsCross(a, b, polygon[i], polygon[(i + 1) % polygon.length]) ) {
      return { intersects: true, containsA, containsB };
    }
  }
  // A segment passing exactly through two vertices has no proper crossings; for convex shapes its midpoint is inside.
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  return { intersects: pointInPolygon(mid, polygon), containsA, containsB };
}
