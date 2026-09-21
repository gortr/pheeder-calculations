import { COVER } from "./rules.js";

/**
 * Temporary canvas visualization of the lines tested by a cover calculation. Only drawn when the client
 * "Draw Cover Rays" setting is on. Cleared by the next check, the "Clear Cover Rays" keybinding, turning the
 * setting off, or leaving the scene.
 */

const RAY_COLORS = Object.freeze({
  [COVER.NONE]: 0x33cc33,
  [COVER.HALF]: 0xffcc00,
  [COVER.THREE_QUARTERS]: 0xff7700,
  [COVER.TOTAL]: 0xdd2222
});

let graphics = null;

export function clearCoverDebug() {
  if ( !graphics ) return;
  if ( !graphics.destroyed ) {
    graphics.parent?.removeChild(graphics);
    graphics.destroy();
  }
  graphics = null;
}

/**
 * Draw the rays of one or more cover results. Rays of the chosen (best) pair are drawn thick and opaque; all
 * other rays are thin and faint.
 * @param {import("./cover-service.js").CoverResult[]} results
 */
export function drawCoverDebug(results) {
  clearCoverDebug();
  if ( !canvas?.ready ) return;
  graphics = new PIXI.Graphics();
  graphics.eventMode = "none";
  canvas.controls.addChild(graphics);
  const size = canvas.grid.size;

  for ( const result of results ) {
    if ( !result.valid ) continue;
    const bestRays = new Set(result.best?.rays ?? []);
    for ( const ray of result.rays ) {
      const isBest = bestRays.has(ray);
      graphics.lineStyle(isBest ? 3 : 1, RAY_COLORS[ray.level], isBest ? 0.95 : 0.3);
      graphics.moveTo(ray.a.x, ray.a.y).lineTo(ray.b.x, ray.b.y);
    }
    // Origin points (blue), target corners (white)
    graphics.lineStyle(0);
    for ( const p of result.points.origins ) {
      graphics.beginFill(0x3399ff, 0.9).drawCircle(p.x, p.y, Math.max(3, size * 0.04)).endFill();
    }
    for ( const cell of result.points.cells ) {
      for ( const p of cell.points ) {
        graphics.beginFill(0xffffff, 0.9).drawCircle(p.x, p.y, Math.max(2, size * 0.03)).endFill();
      }
    }
  }
}
