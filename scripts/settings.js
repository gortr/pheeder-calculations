import { MODULE_ID, SETTINGS } from "./constants.js";

/**
 * Register package-wide settings. Subsystems register their own settings (see `cover/settings.js`).
 */
export function registerCoreSettings() {
  game.settings.register(MODULE_ID, SETTINGS.DEBUG, {
    name: "PHEEDER.Settings.Debug.Name",
    hint: "PHEEDER.Settings.Debug.Hint",
    scope: "client",
    config: true,
    type: Boolean,
    default: false
  });
}

/**
 * Read a setting from this module.
 * @param {string} key  One of SETTINGS.
 * @returns {*}
 */
export function getSetting(key) {
  return game.settings.get(MODULE_ID, key);
}
