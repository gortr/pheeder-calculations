# Architecture

## Layout

The module ID is `pheeder-calculations`, the same as the folder and repository name, as Foundry requires. It is permanent: world flags and settings are stored under it. "The Pheeder Codex" is the display title only.

```text
module.json
lang/en.json
styles/pheeder-calculations.css
templates/cover-report.hbs
scripts/
  main.js              entry point (init lifecycle)
  constants.js         module ID, flag keys, setting keys, template paths
  settings.js          package-wide settings + getSetting()
  api.js               public API object
  core/
    logger.js          prefixed logging; debug output gated by setting
    compatibility.js   system/version check
  cover/
    rules.js           PURE: cover levels, thresholds, ignore-cover, pair evaluation
    geometry.js        PURE: points, rectangles, polygons, intersection tests
    creature-eligibility.js  PURE: whether a creature physically acts as cover (dead/defeated/active-combat rules)
    visibility.js      PURE: what a user may know about a blocker; report masking
    blockers.js        Foundry: walls/tokens/tiles along a line; configured values; creature state adapter
    cover-service.js   Foundry: token resolution, point construction, calculateCover()
    chat.js            request flow, chat report, GM override
    config-ui.js       Wall/Tile/Token config sheet fields
    debug-draw.js      canvas line visualization
    hooks.js           hook + keybinding registration for the subsystem
    settings.js        cover settings
    provider.js        PURE: external-provider shape (level → AC bonus from CONFIG.DND5E, Infinity = total),
                       dnd5e target-descriptor AC adjustment (shared by all integrations)
    cover-context.js   PURE: Cover Context model: override → ignore-cover → effective; refresh; presentation
    context-service.js Foundry: build/refresh/persist Cover Contexts on usage cards; GM override; attack ownership
    activity-card.js   Foundry: create the context with the usage card; render it on the card; GM override select
  integrations/
    dnd5e-attack-rules.js PURE: native result states, dnd5e hit/miss rule, total-cover plan, visibility view
    dnd5e-attack.js    Foundry: native dnd5e attack adapter (refresh, cancel all-total attacks, hit/miss descriptors,
                       blocked rows)
    midi-qol-rules.js  PURE: Midi version support, conflict detection, descriptor AC adjustment
    midi-qol.js        Foundry: optional Midi-QOL adapter (hooks only; uses the cover API, never the reverse)
tests/                 node:test unit tests for the pure files
```

Files marked **PURE** must not reference Foundry globals. `npm test` runs them in Node.

## Initialization lifecycle

Everything happens in `Hooks.once("init")` (`scripts/main.js`):

1. `checkCompatibility()`: if the system is not `dnd5e`, log an error and register nothing. Other version differences only warn.
2. Register core settings, then each subsystem's settings. Settings are always registered so they remain visible and changeable.
3. For each **enabled** subsystem (`cover.enabled`, which requires a reload), register keybindings (must happen during `init`), hooks, and templates. A disabled subsystem registers no hooks, so it does nothing.
   Optional integrations register after their subsystem, and only when their setting is on, the other module is active, and its version is supported. `MidiQOLIntegration.register()` does nothing, silently, when Midi-QOL is not active.
4. Assign `game.modules.get("pheeder-calculations").api`.

No `setup`/`ready` work is needed yet.

## Hooks

| Hook | Handler | Purpose |
|---|---|---|
| `targetToken` | `cover/hooks.js` | Optional automatic check (client setting) |
| `renderChatMessageHTML` | `cover/chat.js` | GM override buttons; strip GM-only parts for players |
| `renderWallConfig`, `renderTileConfig`, `renderTokenConfig`, `renderPrototypeTokenConfig` | `cover/config-ui.js` | Cover fields |
| `canvasTearDown` | `cover/debug-draw.js` | Remove debug drawing |
| `dnd5e.preCreateUsageMessage` | `cover/activity-card.js` | Attach the initial Cover Context to attack usage cards |
| `dnd5e.renderChatMessage` | `cover/activity-card.js` | Render the context on the card (read-only) |
| `dnd5e.preRollAttackV2` | `integrations/dnd5e-attack.js` | Refresh the context before a native roll. With native evaluation: cancel all-total attacks (`return false`), raise non-total descriptor AC, flag blocked targets |
| `dnd5e.rollAttackV2` | `integrations/dnd5e-attack.js` | Debug-only evaluation log |
| `dnd5e.renderChatMessage` | `integrations/dnd5e-attack.js` | Mark blocked targets in dnd5e's targets tray |
| `midi-qol.preCheckHits` | `integrations/midi-qol.js` | Refresh the context, then per-target cover → target descriptor AC (only when the integration is active) |
| `midi-qol.hitsChecked` | `integrations/midi-qol.js` | dnd5e cover icon in Midi's hit display |

ApplicationV2 fires `render<ClassName>` for every class in the inheritance chain, so dnd5e's `TokenConfig5e` and `PrototypeTokenConfig5e` trigger the core hook names.

## Flags

All flags live under `flags.pheeder-calculations`. Keys are defined once in `constants.js` (`FLAGS`, `FLAG_PATHS`).

| Key | Document | Values | Meaning |
|---|---|---|---|
| `cover.value` | Wall, Tile, Token (and prototype token) | 0-3 or unset | Cover this object provides. Unset = default (wall: total, tile: none, token: world setting). On tokens, 0 also excludes the creature from cover, and any explicit level overrides the creature size rule. It can never make a dead or defeated creature provide cover |
| `cover.ignore` | Token, Actor | 0-3 or unset | Highest cover level ignored when this creature attacks. The effective value is the max of token and actor |
| `coverReport` | ChatMessage | object | Serialized report entries (names, levels, override) |
| `nativeAttack` | ChatMessage (dnd5e attack roll) | `{blocked: [actorUuid]}` | Targets of that roll blocked by effective total cover (native evaluation only). Actor UUIDs are already in `flags.dnd5e.targets`; no AC or blocker data |
| `coverContext` | ChatMessage (dnd5e usage card) | object | Cover Context: `{version, activityUuid, attackerTokenUuid, targets: [{targetTokenUuid, targetActorUuid, detected, ignored, baseAC, existingCoverBonus, override}]}`. No blocker identities |

Nothing is written to `system` data.

## Settings

See the README table. Keys are in `constants.js` (`SETTINGS`). World settings govern rules, and client settings govern personal presentation.

## Cover calculation flow

```text
keybinding / targetToken / api.cover.report
   └─ chat.reportCover(attackers, targets)
        ├─ for each pair: cover-service.calculateCover(attacker, target)
        │     ├─ resolveToken()                 Token | TokenDocument | UUID → Token
        │     ├─ attackerOrigins(mode)          center, or inset perimeter/hex vertices
        │     ├─ targetCells()                  inset corners of each occupied cell
        │     ├─ new CoverBlockers(...)         quadtree-filtered tokens & tiles in the bounding box;
        │     │                                 tokens: concealed-from-user skipped silently, then
        │     │                                 isEligibleCreatureBlocker() (physics)
        │     ├─ rules.evaluateCover(origins, cells, blockers.testRay)
        │     │     └─ testRay(a, b): walls via CONFIG.Canvas.polygonBackends[type].testCollision,
        │     │                       tokens/tiles via geometry.segmentPolygonTest
        │     └─ rules.applyIgnore(detected, ignore)
        ├─ debug-draw.drawCoverDebug(results)   if "Draw Cover Lines"
        └─ ChatMessage with flags.pheeder-calculations.coverReport (hidden blockers masked if players can read it)
```

`calculateCover` is synchronous and has no side effects. Only `reportCover` writes (a chat message).

## Cover Context flow

```text
                       PHEEDER COVER CORE (calculateCover: geometry, eligibility, visibility, ignore-cover)
                                    │
                        Cover Context (cover-context.js / context-service.js)
                                    │  flags.<module>.coverContext on the dnd5e usage card
                           Chat activity card (activity-card.js)
                             /                          \
          Native dnd5e adapter (dnd5e-attack.js)    Midi-QOL adapter (midi-qol.js)
          dnd5e.preRollAttackV2                      midi-qol.preCheckHits
```

1. **Use:** `dnd5e.preCreateUsageMessage` → `buildCoverContext` (attacker token, `game.user.targets`, engine per target) → written into the new message's data. No extra message, no update.
2. **Render:** `dnd5e.renderChatMessage` → `resolveCoverContext` → `presentEntry` → section above `.card-buttons`. Read-only.
3. **GM override:** select → `setCardOverride` → `message.update(flag)` → re-render. "Automatic" clears the override and recalculates as the card's author.
4. **Attack:** the native adapter (`preRollAttackV2`), or the Midi adapter (`preCheckHits`, which claims attack resolution), calls `refreshMessageCoverContext` for the attack's targets (overrides kept) and persists only when changed. The adapter then applies the resolved *effective* cover.

Nothing but these four points writes the context, and rendering never writes, so there are no update loops.

## Public API

`game.modules.get("pheeder-calculations").api.cover`:

| Member | Description |
|---|---|
| `LEVELS` | `{NONE: 0, HALF: 1, THREE_QUARTERS: 2, TOTAL: 3}` |
| `enabled` | Whether the Cover Calculator is enabled in this world |
| `calculate(attacker, target, {mode?, ignoreCover?, user?})` | Returns a `CoverResult` (see `cover-service.js`). Accepts Token, TokenDocument, or UUID. Never throws for invalid input; returns `{valid: false, error}` |
| `report(attackers[], targets[], {mode?, chat?})` | Calculate all pairs and post one chat report. Returns results |
| `getCover(attacker, target, {mode?, ignoreCover?, user?})` | Provider shape `{valid, level, detected, ignored, bonus, total}`. `bonus` is dnd5e's configured AC bonus for the **effective** level; `Infinity` for total. No blocker identities |
| `getLabel(level)` | Localized level name |
| `getCoverValue(document)` | Configured cover a Wall/Tile/Token document provides, with defaults applied. For tokens this ignores death and defeat; use `isEligibleCreatureBlocker` to find out whether a creature will actually block |
| `setCoverValue(document, level \| null)` | Set, or with `null` clear, the cover flag |
| `getIgnoreValue(token)` | Effective ignore-cover level of a token |
| `isEligibleCreatureBlocker(token, {attacker?, target?})` | `{eligible: true, level}` or `{eligible: false, reason}` (reason codes in `creature-eligibility.js`) |
| `setOverride(message, index, level \| null)` | GM only: override one report entry |
| `drawDebug(result \| results[])`, `clearDebug()` | Canvas visualization |
| `context.get(message)` | The Cover Context on a usage card (sanitized) or null |
| `context.resolve(message)` | Resolved per-target cover: `{targetTokenUuid, source, detected, override, basis, ignored, level, ignoreApplied, pheederCoverBonus, existingCoverBonus, additionalCoverBonus, baseAC, effectiveAC}` |
| `context.setOverride(message, targetTokenUuid, level \| null)` | GM only: override one target on one card; `null` = Automatic |

Anything not listed is internal and may change.

## Combat flow (planned, Creature Aide)

See [CREATURE-AIDE-DESIGN.md](CREATURE-AIDE-DESIGN.md). In summary, one `combatTurnChange` listener, gated on `game.user.isActiveGM`, dispatches a single transition object to each creature service in a fixed order.

## Adding a feature group

1. `scripts/<group>/settings.js` with a `<group>.enabled` world setting (`requiresReload: true`).
2. `scripts/<group>/hooks.js` exporting `register<Group>Hooks()`.
3. Wire both into `main.js` behind the enabled check, and expose the group's API in `api.js`.
4. Add keys to `constants.js`, strings to `lang/en.json`, tests for pure logic, and a section in `docs/TESTING.md`.
