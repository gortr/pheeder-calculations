import { KEYBINDINGS, MODULE_ID, SETTINGS } from "../constants.js";
import { getSetting } from "../settings.js";
import { log } from "../core/logger.js";
import { onRenderChatMessage, reportCover } from "./chat.js";
import { onRenderTileConfig, onRenderTokenConfig, onRenderWallConfig } from "./config-ui.js";
import { clearCoverDebug } from "./debug-draw.js";

/**
 * The tokens the current user is attacking from: controlled tokens, or failing that, the user's assigned
 * character's tokens on this scene.
 * @returns {Token[]}
 */
function currentAttackers() {
  const controlled = canvas.tokens?.controlled ?? [];
  if ( controlled.length ) return [...controlled];
  return game.user.character?.getActiveTokens(true) ?? [];
}

/**
 * Keybinding handler: attackers against the user's targets, or the hovered token if nothing is targeted.
 * @returns {boolean}  True to consume the key event.
 */
function onCoverKey() {
  if ( !canvas?.ready ) return false;
  let targets = [...game.user.targets];
  if ( !targets.length && canvas.tokens.hover ) targets = [canvas.tokens.hover];
  reportCover(currentAttackers(), targets);
  return true;
}

/** Keybindings must be registered during `init`. */
export function registerCoverKeybindings() {
  game.keybindings.register(MODULE_ID, KEYBINDINGS.COVER_CHECK, {
    name: "PHEEDER.Keybindings.CoverCheck.Name",
    hint: "PHEEDER.Keybindings.CoverCheck.Hint",
    editable: [{ key: "KeyV" }],
    onDown: onCoverKey,
    precedence: CONST.KEYBINDING_PRECEDENCE.NORMAL
  });
  game.keybindings.register(MODULE_ID, KEYBINDINGS.COVER_CLEAR_DEBUG, {
    name: "PHEEDER.Keybindings.CoverClearDebug.Name",
    hint: "PHEEDER.Keybindings.CoverClearDebug.Hint",
    editable: [],
    onDown: () => {
      clearCoverDebug();
      return true;
    }
  });
}

/**
 * `targetToken` hook: optionally check cover automatically when the current user targets a token.
 * Only acts on the user's own targeting, and only when a single target is being added.
 */
function onTargetToken(user, token, targeted) {
  if ( !targeted || (user !== game.user) || !getSetting(SETTINGS.COVER_CHECK_ON_TARGET) ) return;
  const attackers = currentAttackers();
  if ( !attackers.length ) return;
  reportCover(attackers, [token]).catch(err => log.error("automatic cover check failed", err));
}

export function registerCoverHooks() {
  Hooks.on("targetToken", onTargetToken);
  Hooks.on("renderChatMessageHTML", onRenderChatMessage);
  Hooks.on("renderWallConfig", onRenderWallConfig);
  Hooks.on("renderTileConfig", onRenderTileConfig);
  Hooks.on("renderTokenConfig", onRenderTokenConfig);
  Hooks.on("renderPrototypeTokenConfig", onRenderTokenConfig);
  Hooks.on("canvasTearDown", clearCoverDebug);
}
