/**
 * Package-wide constants. Every module ID, flag path, setting key, and template path lives here so string
 * literals are not scattered across the codebase.
 */

export const MODULE_ID = "pheeder-calculations";
export const MODULE_TITLE = "The Pheeder Codex";
export const LOG_PREFIX = `${MODULE_TITLE} |`;
export const MODULE_PATH = `modules/${MODULE_ID}`;

/** Target environment for this release. Used for compatibility warnings only. */
export const TARGET = Object.freeze({
  core: "13.351",
  system: "dnd5e",
  systemVersion: "5.3.3"
});

/**
 * Flag keys, relative to the module scope (use with `document.getFlag(MODULE_ID, key)`).
 * The full stored path is `flags.pheeder-calculations.<key>`.
 */
export const FLAGS = Object.freeze({
  /** Wall, Tile, or Token: the cover level this object provides (0-3). Unset means "use the default". */
  COVER_VALUE: "cover.value",
  /** Actor or Token: the highest cover level the creature ignores when attacking (0-3). */
  COVER_IGNORE: "cover.ignore",
  /** ChatMessage: serialized cover report data. */
  COVER_REPORT: "coverReport",
  /** ChatMessage (dnd5e activity usage card): the attack's Cover Context. */
  COVER_CONTEXT: "coverContext"
});

/** Fully qualified flag paths, for form field names and update data. */
export const FLAG_PATHS = Object.freeze(Object.fromEntries(
  Object.entries(FLAGS).map(([k, v]) => [k, `flags.${MODULE_ID}.${v}`])
));

/** Setting keys (the second argument to `game.settings.get(MODULE_ID, key)`). */
export const SETTINGS = Object.freeze({
  DEBUG: "debug",
  COVER_ENABLED: "cover.enabled",
  COVER_MODE: "cover.mode",
  COVER_WALL_RESTRICTION: "cover.wallRestriction",
  COVER_TOKENS: "cover.tokens",
  COVER_TOKEN_DEFAULT: "cover.tokenDefault",
  COVER_CREATURE_SIZE: "cover.creatureSize",
  COVER_TILES: "cover.tiles",
  COVER_CHECK_ON_TARGET: "cover.checkOnTarget",
  COVER_CHAT_VISIBILITY: "cover.chatVisibility",
  COVER_OVERRIDE_CONTROLS: "cover.overrideControls",
  COVER_DEBUG_DRAW: "cover.debugDraw",
  COVER_CARD_ENABLED: "cover.cardEnabled",
  COVER_CARD_SHOW_NONE: "cover.cardShowNone",
  NATIVE_ATTACK_COVER: "integrations.dnd5eAttackCover",
  MIDI_INTEGRATION: "integrations.midiQol"
});

export const KEYBINDINGS = Object.freeze({
  COVER_CHECK: "coverCheck",
  COVER_CLEAR_DEBUG: "coverClearDebug"
});

export const TEMPLATES = Object.freeze({
  COVER_REPORT: `${MODULE_PATH}/templates/cover-report.hbs`
});
