import { LOG_PREFIX, MODULE_ID, SETTINGS } from "../constants.js";

/**
 * Prefixed console logging. `debug` output is suppressed unless the client "Debug Logging" setting is on,
 * so normal play stays quiet. Warnings and errors always print.
 */

function debugEnabled() {
  // Settings are unavailable before `init`; treat that window as "off".
  try {
    return game.settings.get(MODULE_ID, SETTINGS.DEBUG) === true;
  } catch {
    return false;
  }
}

export const log = Object.freeze({
  debug(...args) {
    if ( debugEnabled() ) console.debug(LOG_PREFIX, ...args);
  },
  info(...args) {
    console.info(LOG_PREFIX, ...args);
  },
  warn(...args) {
    console.warn(LOG_PREFIX, ...args);
  },
  error(...args) {
    console.error(LOG_PREFIX, ...args);
  },
  get isDebug() {
    return debugEnabled();
  }
});
