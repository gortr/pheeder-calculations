# Changelog

## 0.1.0 (unreleased)

### Added
- Package foundation for Foundry 13.351 and dnd5e 5.3.3: manifest, settings, localization, logger, compatibility check, public API.
- Cover Calculator:
  - Center and Corner calculation modes.
  - Wall cover via Foundry's collision backend (door state, direction, limited walls, thresholds).
  - Creature and tile cover, configurable per object with `flags.pheeder-calculations.cover.value`.
  - Ignore-cover support through `flags.pheeder-calculations.cover.ignore` on tokens or actors.
  - Chat report with GM override buttons.
  - "Check Cover" keybinding (default `V`) and optional check-on-target.
  - Debug line drawing and debug logging.
- Unit tests for cover geometry and rules (`npm test`).
- Creature-cover eligibility rule (`creature-eligibility.js`): dead (status `CONFIG.specialStatusEffects.DEFEATED`), defeated-combatant, and three-failed-death-save creatures never provide cover, regardless of token configuration. Debug logging reports skipped creatures, and debug-mode results include `diagnostics.excludedCreatures`.
- `api.cover.isEligibleCreatureBlocker(token, {attacker, target})`.

- Only the **active** combat encounter's defeated state counts. Old or inactive encounters no longer exclude a creature.
- GM-hidden living creatures are physical blockers. Players' checks leave them out entirely. Player-readable reports anonymize them as a single "Obstruction" and drop hidden participants' UUIDs. New pure module `visibility.js`; `calculate()` accepts `{user}`.

- **Experimental Midi-QOL integration** (`scripts/integrations/`). On `midi-qol.preCheckHits` it raises each target's dnd5e target-descriptor AC for that attack by Pheeder's effective cover: dnd5e's configured bonuses, with `Infinity` for total cover (Midi's own auto-miss convention). On `midi-qol.hitsChecked` it adds the dnd5e cover icon to Midi's hit display. Status cover is reconciled like Midi's (the stronger applies; no double counting). Pheeder abstains, and warns the GM once, when Midi's own "Calculate Cover" is set. No Midi code is patched. World setting "Midi-QOL Integration (Experimental)".
- `api.cover.getCover(attacker, target, options)`: stable provider shape `{valid, level, detected, ignored, bonus, total}`, with no blocker identities.

- **Cover Context and attack-card cover.** Each attack usage card carries `flags.pheeder-calculations.coverContext`: per target token, the detected level, ignore-cover, status cover, and any GM override. No blocker identities are stored. It is created in `dnd5e.preCreateUsageMessage`, shown in `dnd5e.renderChatMessage` above the Attack/Damage buttons with a per-target GM override, and refreshed on `dnd5e.preRollAttackV2`, or `midi-qol.preCheckHits` under Midi (overrides kept). The Midi adapter now consumes this context instead of calculating separately.
- Native dnd5e attack results (experimental, off by default): adjusts only the attack roll message's target descriptors so dnd5e's own hit/miss list includes cover. Never while Midi-QOL is active.
- Settings: Show Cover on Attack Cards, Show No Cover on Attack Cards, Apply Cover to dnd5e Attack Results. "GM Override Buttons" became "GM Cover Overrides" (cards and reports).
- Midi: one-time GM notice recommending "Walls block ranged attacks: None".
- API: `api.cover.context.get(message)`, `.resolve(message)`, `.setOverride(message, targetTokenUuid, level|null)`.

### Fixed (pre-release)
- Attack card AC shown as "14 → 16" for an AC 12 target with half cover. The card re-read the usage card's dnd5e target descriptors, which the Midi-QOL adapter had raised to the effective AC, so cover was counted twice. The Cover Context now owns `baseAC` (captured from dnd5e's descriptor at creation and from dnd5e's AC rule at attack time), and one shared rule, `reconcileTargetAC`, computes `effectiveAC` for the card, Midi, and native dnd5e. The context field `statusBonus` is renamed `existingCoverBonus` (old cards still read).
- Attack card layout: stacked per-target blocks (level and bonus, AC line, ignore note, GM override on its own row).

### Removed (pre-release)
- The "Defeated Creatures Provide Cover" setting. Dead or defeated creatures never provide cover.
