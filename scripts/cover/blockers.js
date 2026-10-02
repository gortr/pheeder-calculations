import { FLAGS, MODULE_ID, SETTINGS } from "../constants.js";
import { getSetting } from "../settings.js";
import { log } from "../core/logger.js";
import { COVER, normalizeCoverLevel } from "./rules.js";
import {
  CREATURE_EXCLUSIONS, CREATURE_EXCLUSION_TEXT, evaluateCreatureBlocker, isDefeatedInActiveCombat, sizeRank
} from "./creature-eligibility.js";
import { isConcealedFromUser } from "./visibility.js";
import { boundsOfPoints, insetRect, rectCorners, rotatedRectPolygon, segmentPolygonTest } from "./geometry.js";

/**
 * How far (as a fraction of grid size) a token's blocking rectangle is shrunk, so lines that only graze the edge
 * of a neighbouring creature's square do not count as blocked.
 */
const TOKEN_BLOCKER_INSET = 0.1;

/** Edge types other than walls that must not count as physical cover (darkness, scene bounds). */
const COLLISION_EDGE_OPTIONS = Object.freeze({ darkness: false, innerBounds: false, outerBounds: false });

export const BLOCKER_TYPES = Object.freeze({
  WALL: "wall",
  TILE: "tile",
  TOKEN: "token"
});

/* -------------------------------------------- */
/*  Configured cover values                     */
/* -------------------------------------------- */

/**
 * The cover level a Wall, Tile, or Token document provides, applying defaults when no flag is set.
 * - Walls default to Total: any wall that blocks the configured restriction type is solid cover.
 * - Tiles default to None: only tiles explicitly configured provide cover.
 * - Tokens default to the "Default Creature Cover" world setting.
 * @param {WallDocument|TileDocument|TokenDocument} document
 * @returns {number}
 */
export function getCoverValue(document) {
  const flag = normalizeCoverLevel(document?.getFlag?.(MODULE_ID, FLAGS.COVER_VALUE));
  if ( flag !== null ) return flag;
  switch ( document?.documentName ) {
    case "Wall": return COVER.TOTAL;
    case "Token": return normalizeCoverLevel(getSetting(SETTINGS.COVER_TOKEN_DEFAULT), COVER.HALF);
    default: return COVER.NONE;
  }
}

/**
 * The highest cover level an attacking token ignores: the greater of the token flag and the actor flag.
 * The actor flag can be granted by an Active Effect (key `flags.pheeder-calculations.cover.ignore`, mode Upgrade).
 * @param {Token} token
 * @returns {number}
 */
export function getIgnoreValue(token) {
  const fromToken = normalizeCoverLevel(token?.document?.getFlag(MODULE_ID, FLAGS.COVER_IGNORE), COVER.NONE);
  const fromActor = normalizeCoverLevel(token?.actor?.getFlag(MODULE_ID, FLAGS.COVER_IGNORE), COVER.NONE);
  return Math.max(fromToken, fromActor);
}

/* -------------------------------------------- */
/*  Blocker set                                 */
/* -------------------------------------------- */

/**
 * A blocker descriptor. `hidden` marks a GM-hidden token so reports readable by players can anonymize it. It is
 * only ever true in a GM's calculation, because hidden tokens never enter a player's calculation.
 */
function describe(type, placeable, level) {
  const doc = placeable.document;
  const isToken = type === BLOCKER_TYPES.TOKEN;
  return {
    type,
    id: doc.id,
    uuid: doc.uuid,
    name: isToken ? placeable.name : null,
    hidden: isToken && !!doc.hidden,
    level
  };
}

/* -------------------------------------------- */
/*  Creature blocker eligibility                */
/* -------------------------------------------- */

/**
 * Whether this token's Combatant in the **active** encounter is defeated.
 *
 * Relevance rule: only combats with `Combat#active === true` count. The server keeps at most one active combat per
 * world: activating one, including through the tracker's create and cycle buttons and a token's combat toggle,
 * deactivates the rest. So this is the encounter being run now, and it is the same on every client.
 * Deliberately not used:
 * - `game.combat` / `CombatEncounters#viewed`: per-user UI state, so a GM and a player could get different results.
 * - `CombatEncounters#active`: filters by `game.scenes.current` (the active scene), not the scene being calculated.
 * - `Combat#started`: an active encounter that has not started yet is still the current one.
 * Inactive encounters are ignored, so an old defeated Combatant cannot keep a restored creature out. Persistent
 * death is represented only by the actor's Dead status, which is checked separately.
 * The Combatant must match both the token ID and the token's scene.
 * @param {Token} token
 * @returns {boolean}
 */
function hasDefeatedCombatant(token) {
  const { id, parent } = token.document;
  return isDefeatedInActiveCombat(game.combats, { tokenId: id, sceneId: parent?.id });
}

/**
 * A token's creature size rank: its actor's `system.traits.size` within dnd5e's ordered `CONFIG.DND5E.actorSizes`
 * (tiny → gargantuan). The actor size is used, not the token's dimensions, because Small and Medium tokens are both
 * one square. Null when the token has no actor or an unknown size.
 * @param {Token|null|undefined} token
 * @returns {number|null}
 */
function creatureSizeRank(token) {
  return sizeRank(token?.actor?.system?.traits?.size, Object.keys(CONFIG.DND5E?.actorSizes ?? {}));
}

/**
 * Read the Foundry and dnd5e state relevant to creature-cover eligibility.
 * - Dead status: `CONFIG.specialStatusEffects.DEFEATED` ("dead" in dnd5e 5.3.3) in `actor.statuses`. This works
 *   out of combat, and also catches maximum exhaustion, whose effect implies the dead status.
 * - Death saves: `system.attributes.death.failure >= 3` while HP is 0. dnd5e records the failures but applies no
 *   status. HP is only a guard against stale counters here, never a death test by itself.
 * - Sizes: this creature's and the target's (`creatureSizeRank`). Without a target the size rule cannot apply.
 * @param {Token} token
 * @param {{attacker?: Token, target?: Token}} [context]
 * @returns {import("./creature-eligibility.js").CreatureBlockerState}
 */
export function getCreatureBlockerState(token, { attacker, target } = {}) {
  const doc = token.document;
  const actor = token.actor;
  const death = actor?.system?.attributes?.death;
  const hp = actor?.system?.attributes?.hp?.value;
  return {
    isAttacker: !!attacker && (attacker.document.id === doc.id),
    isTarget: !!target && (target.document.id === doc.id),
    configuredLevel: normalizeCoverLevel(doc.getFlag(MODULE_ID, FLAGS.COVER_VALUE)),
    defaultLevel: normalizeCoverLevel(getSetting(SETTINGS.COVER_TOKEN_DEFAULT), COVER.HALF),
    hasDeadStatus: !!actor?.statuses?.has(CONFIG.specialStatusEffects.DEFEATED),
    combatantDefeated: hasDefeatedCombatant(token),
    deathSavesFailed: ((death?.failure ?? 0) >= 3) && Number.isFinite(hp) && (hp <= 0),
    sizeRule: !!getSetting(SETTINGS.COVER_CREATURE_SIZE),
    blockerSize: creatureSizeRank(token),
    targetSize: creatureSizeRank(target)
  };
}

/**
 * Whether a token's existence is concealed from a user (see `visibility.js`).
 * @param {Token} token
 * @param {User} user
 * @returns {boolean}
 */
export function isTokenConcealedFrom(token, user) {
  return isConcealedFromUser(
    { hidden: token.document.hidden, userOwnsToken: token.document.testUserPermission(user, "OWNER") },
    { isGM: user.isGM }
  );
}

/**
 * The single entry point for "can this token physically act as creature cover?". It does not consider
 * visibility; a GM-hidden living creature is eligible.
 * @param {Token} token
 * @param {{attacker?: Token, target?: Token}} [context]
 * @returns {{eligible: true, level: number} | {eligible: false, reason: string}}
 */
export function isEligibleCreatureBlocker(token, context = {}) {
  return evaluateCreatureBlocker(getCreatureBlockerState(token, context));
}

/**
 * The obstructions relevant to one attacker/target pair. Token and tile candidates are gathered once from the
 * layer quadtrees within the bounding box of all test points, then each line is tested against them.
 * Wall collision is delegated to Foundry's own polygon backend, which already handles door state, wall
 * direction, limited walls, and proximity thresholds.
 */
export class CoverBlockers {
  /**
   * @param {object} config
   * @param {Token} config.attacker
   * @param {Token} config.target
   * @param {{x:number,y:number}[]} config.points  Every origin and destination point that will be tested.
   * @param {User} [config.user]  The user the calculation is for (default: current user). Tokens concealed from
   *                              this user are left out of the calculation.
   */
  constructor({ attacker, target, points, user = game.user }) {
    this.attacker = attacker;
    this.target = target;
    this.user = user;
    this.wallType = getSetting(SETTINGS.COVER_WALL_RESTRICTION);
    const b = boundsOfPoints(points, 1);
    this.searchRect = new PIXI.Rectangle(b.x, b.y, b.width, b.height);
    /** Debug-only: nearby creatures that were not used as blockers, with the reason. */
    this.excludedCreatures = [];
    this.tokens = getSetting(SETTINGS.COVER_TOKENS) ? this.#collectTokens() : [];
    this.tiles = getSetting(SETTINGS.COVER_TILES) ? this.#collectTiles() : [];
  }

  /* -------------------------------------------- */

  #queryLayer(layer) {
    const found = layer.quadtree?.getObjects(this.searchRect);
    if ( found ) return [...found];
    return layer.placeables.filter(p => p.bounds.intersects(this.searchRect));
  }

  /* -------------------------------------------- */

  #collectTokens() {
    const inset = canvas.grid.size * TOKEN_BLOCKER_INSET;
    const context = { attacker: this.attacker, target: this.target };
    const out = [];
    for ( const token of this.#queryLayer(canvas.tokens) ) {
      // Knowledge before physics: a token this user may not know about is skipped silently (no log, no
      // diagnostics), exactly as if it were not on the scene.
      if ( isTokenConcealedFrom(token, this.user) ) continue;
      const verdict = isEligibleCreatureBlocker(token, context);
      if ( !verdict.eligible ) {
        this.#recordExclusion(token, verdict.reason);
        continue;
      }
      out.push({
        descriptor: describe(BLOCKER_TYPES.TOKEN, token, verdict.level),
        polygon: rectCorners(insetRect(token.bounds, inset))
      });
    }
    return out;
  }

  /**
   * Record why a nearby token was not used as a blocker. Only in debug mode, and never for the attacker or
   * target, which are always excluded.
   */
  #recordExclusion(token, reason) {
    if ( !log.isDebug ) return;
    if ( (reason === CREATURE_EXCLUSIONS.ATTACKER) || (reason === CREATURE_EXCLUSIONS.TARGET) ) return;
    const text = CREATURE_EXCLUSION_TEXT[reason] ?? reason;
    this.excludedCreatures.push({ id: token.document.id, name: token.name, reason });
    log.debug(`Cover | Skipping ${token.name} as creature blocker: ${text}`);
  }

  /* -------------------------------------------- */

  #collectTiles() {
    const out = [];
    for ( const tile of this.#queryLayer(canvas.tiles) ) {
      const doc = tile.document;
      if ( doc.hidden ) continue;
      const level = normalizeCoverLevel(doc.getFlag(MODULE_ID, FLAGS.COVER_VALUE), COVER.NONE);
      if ( level <= COVER.NONE ) continue;
      const rect = { x: doc.x, y: doc.y, width: doc.width, height: doc.height };
      out.push({
        descriptor: describe(BLOCKER_TYPES.TILE, tile, level),
        polygon: rotatedRectPolygon(rect, doc.rotation)
      });
    }
    return out;
  }

  /* -------------------------------------------- */

  /**
   * Walls crossed by the line from `a` to `b`, according to Foundry's collision test.
   * @returns {object[]}  Blocker descriptors.
   */
  #testWalls(a, b) {
    const backend = CONFIG.Canvas.polygonBackends[this.wallType];
    const collisions = backend.testCollision(a, b, {
      type: this.wallType,
      mode: "all",
      useThreshold: true,
      edgeOptions: COLLISION_EDGE_OPTIONS
    });
    const out = [];
    const seen = new Set();
    for ( const vertex of collisions ?? [] ) {
      for ( const edge of vertex.edges ) {
        const wall = edge.object;
        if ( (edge.type !== "wall") || (wall?.document?.documentName !== "Wall") || seen.has(wall.id) ) continue;
        seen.add(wall.id);
        const level = getCoverValue(wall.document);
        if ( level > COVER.NONE ) out.push(describe(BLOCKER_TYPES.WALL, wall, level));
      }
    }
    return out;
  }

  /* -------------------------------------------- */

  /**
   * Test one line for obstructions.
   * - Tokens that contain either end of the line are ignored (overlapping or stacked tokens).
   * - Tiles that contain the attacker's origin are ignored, so a creature can attack out of the terrain it stands
   *   in. Tiles that contain the target point do count: a target standing inside configured terrain gets its cover.
   * @param {{x:number,y:number}} a  Origin point.
   * @param {{x:number,y:number}} b  Destination point.
   * @returns {import("./rules.js").RayTestResult}
   */
  testRay(a, b) {
    const blockers = this.#testWalls(a, b);
    for ( const { descriptor, polygon } of this.tokens ) {
      const t = segmentPolygonTest(a, b, polygon);
      if ( t.intersects && !t.containsA && !t.containsB ) blockers.push(descriptor);
    }
    for ( const { descriptor, polygon } of this.tiles ) {
      const t = segmentPolygonTest(a, b, polygon);
      if ( t.intersects && !t.containsA ) blockers.push(descriptor);
    }
    const level = blockers.reduce((max, d) => Math.max(max, d.level), COVER.NONE);
    return { level, blockers };
  }
}
