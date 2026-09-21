/**
 * Cover levels and the rules that turn ray results into a cover level.
 *
 * This file must stay free of Foundry globals so it can be unit tested in Node.
 */

/** Cover levels. Ordered: a higher number is more protective. */
export const COVER = Object.freeze({
  NONE: 0,
  HALF: 1,
  THREE_QUARTERS: 2,
  TOTAL: 3
});

export const COVER_LEVELS = Object.freeze(Object.values(COVER));

/** Localization keys for each level. */
export const COVER_LABELS = Object.freeze({
  [COVER.NONE]: "PHEEDER.Cover.Level.None",
  [COVER.HALF]: "PHEEDER.Cover.Level.Half",
  [COVER.THREE_QUARTERS]: "PHEEDER.Cover.Level.ThreeQuarters",
  [COVER.TOTAL]: "PHEEDER.Cover.Level.Total"
});

/** The dnd5e 5.3.3 status effect ID for each level (reserved for future rules application). */
export const COVER_STATUS_IDS = Object.freeze({
  [COVER.HALF]: "coverHalf",
  [COVER.THREE_QUARTERS]: "coverThreeQuarters",
  [COVER.TOTAL]: "coverTotal"
});

/**
 * Coerce an arbitrary stored value into a cover level.
 * @param {unknown} value
 * @param {number|null} [fallback=null]  Returned for unset or invalid values.
 * @returns {number|null}
 */
export function normalizeCoverLevel(value, fallback = null) {
  if ( (value === null) || (value === undefined) || (value === "") ) return fallback;
  const n = Number(value);
  if ( !Number.isInteger(n) || (n < COVER.NONE) || (n > COVER.TOTAL) ) return fallback;
  return n;
}

/**
 * Map a count of blocked lines to a cover level:
 * none blocked is no cover, up to half is half cover, more than half is three-quarters, and all is total.
 * With four corners this gives: 0 = none, 1-2 = half, 3 = three-quarters, 4 = total.
 * @param {number} blocked
 * @param {number} total
 * @returns {number}
 */
export function levelFromBlockedCount(blocked, total) {
  if ( (total <= 0) || (blocked <= 0) ) return COVER.NONE;
  if ( blocked >= total ) return COVER.TOTAL;
  return (blocked / total) <= 0.5 ? COVER.HALF : COVER.THREE_QUARTERS;
}

/**
 * Cover from one origin point to one target cell, given the level of each line to the cell's corners.
 * A line's level is the highest cover value among the obstructions it crosses.
 *
 * A line only counts toward level L if it is blocked by something that can provide at least L. So four lines
 * blocked by a half-cover wall give half cover, not total. Obstructions of different strengths do not stack
 * past the strongest single tier.
 * @param {number[]} rayLevels
 * @returns {number}
 */
export function pairCoverLevel(rayLevels) {
  const n = rayLevels.length;
  let result = COVER.NONE;
  for ( const level of [COVER.HALF, COVER.THREE_QUARTERS, COVER.TOTAL] ) {
    const count = rayLevels.filter(r => r >= level).length;
    result = Math.max(result, Math.min(level, levelFromBlockedCount(count, n)));
  }
  return result;
}

/**
 * Apply an attacker's ignore-cover threshold.
 * @param {number} detected  The physically detected cover level.
 * @param {number} ignore    The highest level the attacker ignores (0 = ignores nothing).
 * @returns {number}         The effective cover level.
 */
export function applyIgnore(detected, ignore) {
  const threshold = normalizeCoverLevel(ignore, COVER.NONE);
  return detected <= threshold ? COVER.NONE : detected;
}

/**
 * @typedef {object} RayTestResult
 * @property {number} level        Highest cover level among obstructions crossed.
 * @property {object[]} blockers   Descriptors of the obstructions crossed.
 */

/**
 * @typedef {object} TestedRay
 * @property {{x:number,y:number}} a
 * @property {{x:number,y:number}} b
 * @property {number} level
 * @property {object[]} blockers
 * @property {number} origin   Index into the origins array.
 * @property {number} cell     Index into the cells array.
 */

/**
 * Evaluate cover for every (origin, target cell) pair and keep the one best for the attacker.
 * The attacker picks one origin point and one cell of the target, and all lines go to that cell's corners.
 * The attacker gets the least cover of any pair.
 *
 * @param {object} config
 * @param {{x:number,y:number}[]} config.origins                 Candidate attacker origin points.
 * @param {{points:{x:number,y:number}[]}[]} config.cells        Target cells, each with the corner points to test.
 * @param {(a:object, b:object) => RayTestResult} config.testRay Tests one line for obstructions.
 * @param {boolean} [config.stopAtNone=true]                     Stop once a pair with no cover is found.
 * @returns {{level:number|null, best:{origin:number, cell:number, rays:TestedRay[]}|null, rays:TestedRay[]}}
 */
export function evaluateCover({ origins, cells, testRay, stopAtNone = true }) {
  const rays = [];
  let best = null;
  outer: for ( let oi = 0; oi < origins.length; oi++ ) {
    for ( let ci = 0; ci < cells.length; ci++ ) {
      const pairRays = cells[ci].points.map(b => {
        const r = testRay(origins[oi], b);
        const ray = { a: origins[oi], b, level: r.level, blockers: r.blockers, origin: oi, cell: ci };
        rays.push(ray);
        return ray;
      });
      const level = pairCoverLevel(pairRays.map(r => r.level));
      if ( !best || (level < best.level) ) best = { level, origin: oi, cell: ci, rays: pairRays };
      if ( stopAtNone && (level === COVER.NONE) ) break outer;
    }
  }
  return { level: best?.level ?? null, best, rays };
}

/**
 * Collect the unique obstructions on the blocked lines of the chosen pair, strongest first.
 * @param {TestedRay[]} rays
 * @returns {object[]}  Blocker descriptors, each with at least `id` and `level`.
 */
export function collectBlockers(rays) {
  const byId = new Map();
  for ( const ray of rays ) {
    for ( const blocker of ray.blockers ) {
      if ( !byId.has(blocker.id) ) byId.set(blocker.id, blocker);
    }
  }
  return [...byId.values()].sort((a, b) => b.level - a.level);
}
