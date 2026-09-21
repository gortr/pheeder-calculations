# Creature Aide Design (not yet implemented)

These are findings from the installed dnd5e 5.3.3 and Foundry 13.351 source that shape the design. Nothing here is implemented yet.

## What dnd5e 5.3.3 already does

This matters most: the module must not duplicate these behaviors.

| Behavior | Where | Notes |
|---|---|---|
| Legendary action pool | `NPCData.resources.legact {max, spent}`; `value` derived | +1 max when `resources.lair.value && inside` (2024 rules) |
| **Legendary action reset** | `NPCData#recoverCombatUses`: `legact.spent = 0` on `encounter` or `turnEnd` | Already automatic |
| Legendary resistance | `resources.legres {max, spent}` | |
| Lair | `resources.lair {value: bool, initiative: number, inside: bool}` | Initiative is already stored per actor |
| Activation types | `CONFIG.DND5E.activityActivationTypes.legendary` (consumes `resources.legact`, `scalar`: cost = `activation.value`), `mythic`, `lair` | Structured detection by `activity.activation.type` |
| Recharge | `uses.recovery[].period === "recharge"`, `formula` = minimum roll; `UsesField.rollRecharge` | On items and activities |
| **Auto recharge** | `ItemDataModel#recoverUses`: on `turnStart` for NPCs when the `dnd5e.autoRecharge` world setting is `silent` or `yes` (default `no`) | Already automatic when enabled |
| Combat recovery | `Combat5e#_onStartTurn/_onEndTurn/_onStartRound` → `Combatant5e#recoverCombatUses` | Skips defeated combatants; fires `dnd5e.preCombatRecovery` / `dnd5e.combatRecovery` |

Consequences:

- **Recharge:** do not roll recharge ourselves when `dnd5e.autoRecharge !== "no"`. The module's value is surfacing the setting and optionally prompting. A roll of our own is only needed if we add behavior dnd5e lacks, such as end-of-turn timing. Duplicate rolls are the main risk.
- **Legendary reset:** already handled. The module adds the prompts.

## Turn processing in Foundry 13

- `Combat#_onStartTurn` / `_onEndTurn` / `_onStartRound` run only on the client where `game.user.isActiveGM` (via `#triggerTurnEvents`).
- `combatTurnChange(combat, previous, current)` then fires on every client.

## Proposed architecture

```text
CombatManager            one "combatTurnChange" listener; returns immediately unless game.user.isActiveGM
  builds TurnTransition  {combat, previous, current, roundChanged, direction (forward/back), key}
  dedupe by key          `${combat.id}:${round}:${turn}:${combatantId}`, kept in memory
  dispatch in order:
    LairActionService      prompt when the transition passes the lair initiative count (ties: lair acts after
                           combatants with the same initiative, like the "loses ties" convention; configurable)
    LegendaryActionService after each other creature's turn ends: list legendary activities with
                           cost <= legact.value for each eligible creature (not defeated, not the current one)
    RechargeService        defers to dnd5e autoRecharge; optional prompt/report only
```

- Backward transitions (rewinding) never trigger prompts.
- Deleting combatants, changing scenes, and ending combat clear state. No fake combatants for lair turns.
- Lair initiative: `actor.system.resources.lair.initiative`, overridable with `flags.pheeder-calculations.creature.lairInitiative`.

## Open questions to verify before implementing

- Exact shape of `activity.activation` (`type`, `value`) on 2024 Monster Manual legendary actions in compendium data.
- Whether 2024 "Legendary Action Uses" appear as an item with uses as well as `resources.legact`. `NPCData` references a `legendaryResistanceItem`, so the synthetic item behavior needs checking.
- The prompt UI: an ApplicationV2 dialog, or a GM-whispered chat card with activity buttons (buttons can call `activity.use()`).
