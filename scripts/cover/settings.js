import { MODULE_ID, SETTINGS } from "../constants.js";
import { COVER, COVER_LABELS } from "./rules.js";
import { clearCoverDebug } from "./debug-draw.js";

export const COVER_MODES = Object.freeze({
  CENTER: "center",
  CORNER: "corner"
});

export const CHAT_VISIBILITY = Object.freeze({
  PUBLIC: "public",
  GM: "gm",
  SELF: "self"
});

export function registerCoverSettings() {
  const register = (key, data) => game.settings.register(MODULE_ID, key, { config: true, ...data });

  register(SETTINGS.COVER_ENABLED, {
    name: "PHEEDER.Settings.CoverEnabled.Name",
    hint: "PHEEDER.Settings.CoverEnabled.Hint",
    scope: "world",
    type: Boolean,
    default: true,
    requiresReload: true
  });

  register(SETTINGS.COVER_MODE, {
    name: "PHEEDER.Settings.CoverMode.Name",
    hint: "PHEEDER.Settings.CoverMode.Hint",
    scope: "world",
    type: String,
    choices: {
      [COVER_MODES.CENTER]: "PHEEDER.Cover.Mode.center",
      [COVER_MODES.CORNER]: "PHEEDER.Cover.Mode.corner"
    },
    default: COVER_MODES.CENTER
  });

  register(SETTINGS.COVER_WALL_RESTRICTION, {
    name: "PHEEDER.Settings.CoverWallRestriction.Name",
    hint: "PHEEDER.Settings.CoverWallRestriction.Hint",
    scope: "world",
    type: String,
    choices: {
      sight: "PHEEDER.Settings.CoverWallRestriction.Sight",
      move: "PHEEDER.Settings.CoverWallRestriction.Move"
    },
    default: "sight"
  });

  register(SETTINGS.COVER_TOKENS, {
    name: "PHEEDER.Settings.CoverTokens.Name",
    hint: "PHEEDER.Settings.CoverTokens.Hint",
    scope: "world",
    type: Boolean,
    default: true
  });

  register(SETTINGS.COVER_TOKEN_DEFAULT, {
    name: "PHEEDER.Settings.CoverTokenDefault.Name",
    hint: "PHEEDER.Settings.CoverTokenDefault.Hint",
    scope: "world",
    type: Number,
    choices: { ...COVER_LABELS },
    default: COVER.HALF
  });

  register(SETTINGS.COVER_CREATURE_SIZE, {
    name: "PHEEDER.Settings.CoverCreatureSize.Name",
    hint: "PHEEDER.Settings.CoverCreatureSize.Hint",
    scope: "world",
    type: Boolean,
    default: true
  });

  register(SETTINGS.COVER_TILES, {
    name: "PHEEDER.Settings.CoverTiles.Name",
    hint: "PHEEDER.Settings.CoverTiles.Hint",
    scope: "world",
    type: Boolean,
    default: true
  });

  register(SETTINGS.COVER_CARD_ENABLED, {
    name: "PHEEDER.Settings.CoverCardEnabled.Name",
    hint: "PHEEDER.Settings.CoverCardEnabled.Hint",
    scope: "world",
    type: Boolean,
    default: true
  });

  register(SETTINGS.COVER_CARD_SHOW_NONE, {
    name: "PHEEDER.Settings.CoverCardShowNone.Name",
    hint: "PHEEDER.Settings.CoverCardShowNone.Hint",
    scope: "world",
    type: Boolean,
    default: true
  });

  register(SETTINGS.COVER_OVERRIDE_CONTROLS, {
    name: "PHEEDER.Settings.CoverOverrideControls.Name",
    hint: "PHEEDER.Settings.CoverOverrideControls.Hint",
    scope: "world",
    type: Boolean,
    default: true
  });

  register(SETTINGS.COVER_CHAT_VISIBILITY, {
    name: "PHEEDER.Settings.CoverChatVisibility.Name",
    hint: "PHEEDER.Settings.CoverChatVisibility.Hint",
    scope: "client",
    type: String,
    choices: {
      [CHAT_VISIBILITY.GM]: "PHEEDER.Settings.CoverChatVisibility.GM",
      [CHAT_VISIBILITY.SELF]: "PHEEDER.Settings.CoverChatVisibility.Self",
      [CHAT_VISIBILITY.PUBLIC]: "PHEEDER.Settings.CoverChatVisibility.Public"
    },
    default: CHAT_VISIBILITY.GM
  });

  register(SETTINGS.COVER_CHECK_ON_TARGET, {
    name: "PHEEDER.Settings.CoverCheckOnTarget.Name",
    hint: "PHEEDER.Settings.CoverCheckOnTarget.Hint",
    scope: "client",
    type: Boolean,
    default: false
  });

  register(SETTINGS.COVER_DEBUG_DRAW, {
    name: "PHEEDER.Settings.CoverDebugDraw.Name",
    hint: "PHEEDER.Settings.CoverDebugDraw.Hint",
    scope: "client",
    type: Boolean,
    default: false,
    onChange: value => { if ( !value ) clearCoverDebug(); }
  });
}
