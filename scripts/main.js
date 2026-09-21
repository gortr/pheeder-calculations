/**
 * The Pheeder Codex: entry point.
 *
 * During `init`: register settings, then keybindings, templates, and hooks for each enabled subsystem, then
 * expose the API. Subsystem enable settings require a reload, so a disabled subsystem registers nothing.
 */
import { MODULE_ID, SETTINGS, TEMPLATES } from "./constants.js";
import { registerCoreSettings, getSetting } from "./settings.js";
import { checkCompatibility } from "./core/compatibility.js";
import { log } from "./core/logger.js";
import { registerCoverSettings } from "./cover/settings.js";
import { registerCoverHooks, registerCoverKeybindings } from "./cover/hooks.js";
import { buildApi } from "./api.js";
import { MidiQOLIntegration } from "./integrations/midi-qol.js";
import { Dnd5eAttackIntegration } from "./integrations/dnd5e-attack.js";
import { registerActivityCardHooks } from "./cover/activity-card.js";

Hooks.once("init", () => {
  if ( !checkCompatibility() ) return;

  registerCoreSettings();
  registerCoverSettings();
  Dnd5eAttackIntegration.registerSettings();
  MidiQOLIntegration.registerSettings();

  const coverEnabled = getSetting(SETTINGS.COVER_ENABLED);
  if ( coverEnabled ) {
    registerCoverKeybindings();
    registerCoverHooks();
    foundry.applications.handlebars.loadTemplates([TEMPLATES.COVER_REPORT]);
    registerActivityCardHooks();
    // Integrations depend on the cover engine and Cover Context, never the other way round. The Midi adapter
    // claims attack resolution when active; the native adapter then only refreshes when Midi is not handling it,
    // and never adjusts roll targets while Midi-QOL is active (Midi copies them into its workflow).
    MidiQOLIntegration.register();
    Dnd5eAttackIntegration.register({ adjustRollTargets: !MidiQOLIntegration.isActive() });
  }

  game.modules.get(MODULE_ID).api = buildApi({ coverEnabled });
  log.debug("initialized", { coverEnabled });
});
