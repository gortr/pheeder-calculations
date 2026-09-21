import { FLAG_PATHS } from "../constants.js";
import { COVER_LABELS } from "./rules.js";

/**
 * Adds a "Cover" fieldset to the Wall, Tile, Token, and Prototype Token configuration sheets. The fields are
 * ordinary named form inputs, so each sheet's own submit handler saves them as module flags. That includes the
 * multi-wall editor, which applies the value to every selected wall.
 */

const MARKER = "data-pheeder-cover";

function levelOptions(defaultLabel) {
  return [
    { value: "", label: game.i18n.localize(defaultLabel) },
    ...Object.entries(COVER_LABELS).map(([value, label]) => ({ value, label: game.i18n.localize(label) }))
  ];
}

function selectGroup({ name, value, label, hint, defaultLabel, rootId }) {
  const { createFormGroup, createSelectInput } = foundry.applications.fields;
  const input = createSelectInput({
    name,
    value: (value === null) || (value === undefined) ? "" : String(value),
    options: levelOptions(defaultLabel)
  });
  input.dataset.dtype = "Number";
  return createFormGroup({ input, label, hint, rootId, localize: true });
}

function buildFieldset(groups) {
  const fieldset = document.createElement("fieldset");
  fieldset.setAttribute(MARKER, "");
  const legend = document.createElement("legend");
  legend.innerText = game.i18n.localize("PHEEDER.Cover.Config.Legend");
  fieldset.append(legend, ...groups);
  return fieldset;
}

function flagValue(source, path) {
  return foundry.utils.getProperty(source, path);
}

/* -------------------------------------------- */

/** @param {WallConfig} app @param {HTMLElement} element */
export function onRenderWallConfig(app, element) {
  // The window content also carries `.standard-form`; target the scrollable body part so the fields sit above the footer.
  const container = element.querySelector(".window-content div.standard-form.scrollable");
  if ( !container || container.querySelector(`[${MARKER}]`) ) return;
  container.append(buildFieldset([selectGroup({
    name: FLAG_PATHS.COVER_VALUE,
    value: flagValue(app.document, FLAG_PATHS.COVER_VALUE),
    label: "PHEEDER.Cover.Config.Provides",
    hint: "PHEEDER.Cover.Config.WallHint",
    defaultLabel: "PHEEDER.Cover.Config.DefaultWall",
    rootId: app.id
  })]));
}

/** @param {TileConfig} app @param {HTMLElement} element */
export function onRenderTileConfig(app, element) {
  const tab = element.querySelector(".tab[data-tab='overhead']");
  if ( !tab || tab.querySelector(`[${MARKER}]`) ) return;
  tab.append(buildFieldset([selectGroup({
    name: FLAG_PATHS.COVER_VALUE,
    value: flagValue(app.document, FLAG_PATHS.COVER_VALUE),
    label: "PHEEDER.Cover.Config.Provides",
    hint: "PHEEDER.Cover.Config.TileHint",
    defaultLabel: "PHEEDER.Cover.Config.DefaultTile",
    rootId: app.id
  })]));
}

/**
 * Handles both TokenConfig (placed tokens) and PrototypeTokenConfig. Both expose the token data as `app.token`.
 * @param {TokenConfig|PrototypeTokenConfig} app
 * @param {HTMLElement} element
 */
export function onRenderTokenConfig(app, element) {
  const tab = element.querySelector(".tab[data-tab='identity']");
  if ( !tab || tab.querySelector(`[${MARKER}]`) ) return;
  const token = app.token;
  tab.append(buildFieldset([
    selectGroup({
      name: FLAG_PATHS.COVER_VALUE,
      value: flagValue(token, FLAG_PATHS.COVER_VALUE),
      label: "PHEEDER.Cover.Config.Provides",
      hint: "PHEEDER.Cover.Config.TokenHint",
      defaultLabel: "PHEEDER.Cover.Config.DefaultToken",
      rootId: app.id
    }),
    selectGroup({
      name: FLAG_PATHS.COVER_IGNORE,
      value: flagValue(token, FLAG_PATHS.COVER_IGNORE),
      label: "PHEEDER.Cover.Config.Ignores",
      hint: "PHEEDER.Cover.Config.IgnoreHint",
      defaultLabel: "PHEEDER.Cover.Config.DefaultIgnore",
      rootId: app.id
    })
  ]));
}
