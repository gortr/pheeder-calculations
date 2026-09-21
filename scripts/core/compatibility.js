import { TARGET } from "../constants.js";
import { log } from "./logger.js";

/**
 * Check the running environment against the release target.
 * Returns false only when the package cannot work at all (wrong game system); version mismatches warn but
 * continue, since the manifest already enforces the minimum versions.
 * @returns {boolean}
 */
export function checkCompatibility() {
  if ( game.system.id !== TARGET.system ) {
    log.error(`requires the ${TARGET.system} system; the active system is "${game.system.id}". All features are disabled.`);
    return false;
  }

  const core = game.version;
  const system = game.system.version;
  if ( foundry.utils.isNewerVersion(core, TARGET.core) ) {
    log.warn(`Foundry ${core} is newer than the verified version ${TARGET.core}.`);
  }
  if ( system !== TARGET.systemVersion ) {
    log.warn(`${TARGET.system} ${system} has not been verified (verified: ${TARGET.systemVersion}).`);
  }
  return true;
}
