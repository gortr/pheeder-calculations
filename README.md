# The Pheeder Codex

**Combat Tools & Creature Aides for D&D 5e**

The Pheeder Codex is a Foundry Virtual Tabletop module of GM and combat utilities for the D&D Fifth Edition system. It is a modern reimplementation inspired by Simbul's Cover Calculator, Creature Aide, Template Scaling and Wild Surges. It is written from scratch against current Foundry and dnd5e APIs and ships as one package with no library dependency.

## Supported versions

| | Version |
|---|---|
| Foundry VTT | 13.351 (minimum and verified) |
| dnd5e system | 5.3.3 (minimum and verified) |

Other versions may work but are untested.

## Current features (0.1.0)

### Cover Calculator

- Calculates cover (none, half, three-quarters, total) from one or more attackers to one or more targets.
- **Walls** use Foundry's own collision test, so open doors, one-way walls, limited (terrain/window) walls, and proximity thresholds behave exactly as they do for vision.
- **Creatures** between attacker and target provide cover (half by default, configurable per token). Dead or defeated creatures never provide cover, and by default a creature smaller than the target does not either (a Tiny pixie gives a Medium target no cover).
- **Tiles** provide cover only when you give them a cover level.
- **Two modes**:
  - **Center**: lines from the center of the attacker's space. This is the faster default.
  - **Corner**: every corner of the attacker's space is tried and the best is used, which rewards leaning around corners.
- Handles Tiny through Gargantuan attackers and targets, on square, hex and gridless scenes.
- **Ignore cover**: creatures can ignore cover up to a given level (for example, for a Sharpshooter-style feature), from a token setting or an actor Active Effect.
- **Chat report** listing each attacker/target pair, the result, and what caused it.
- **GM override**: GMs can replace the calculated result directly on the chat report.
- **Debug view**: draws every tested line on the canvas, colored by what blocked it.
- **Scripting API** for macros and other modules.

- **Cover on attack cards**: when an attack activity is used with targets, its dnd5e activity card (with the Attack and Damage buttons) shows each target's cover, for example *Goblin · Half Cover · +2 AC*. GMs get a compact per-target override. Cover is recalculated when the attack is rolled, unless the GM has overridden it. Works with and without Midi-QOL.

The calculator never changes attack rolls or actor data. Cover reaches hit checking only through the Midi-QOL integration, or through the opt-in dnd5e attack-result setting. See *Known limitations*.

## Installation

Manifest URL: *to be published*.

The module ID is `pheeder-calculations`, matching the repository folder, because Foundry requires the ID to equal the folder name.

For development, link the repository into your Foundry data folder under the module ID:

```bash
ln -s /path/to/pheeder-calculations /path/to/FoundryVTT/Data/modules/pheeder-calculations
```

The folder name inside `Data/modules` must be `pheeder-calculations`.

## Using the Cover Calculator

1. Select (control) the token you are attacking from. Players without a selection use their assigned character's token.
2. Target one or more tokens (`T`, or double right-click).
3. Press **V** (rebindable under *Configure Controls → The Pheeder Codex*).

If nothing is targeted, **V** checks the token under your mouse cursor. With the *Check When Targeting* client setting on, targeting a token runs the check automatically.

### Configuring walls, tiles and tokens

Each of these configuration sheets gets a **Cover (The Pheeder Codex)** section:

| Object | Where | Default |
|---|---|---|
| Wall | bottom of the Wall configuration | Total cover (if the wall blocks the configured restriction) |
| Tile | *Overhead* tab | No cover |
| Token / Prototype Token | *Identity* tab | World setting (half cover) |

Setting a token's **Provides Cover** to *No Cover* excludes it entirely, which is useful for decorative corpse tokens. A creature never provides cover, whatever its setting, if it:

- has the **Dead** status (token HUD or Combat Tracker; works outside combat),
- is marked **Defeated** in any combat encounter, or
- has three failed death saves at 0 HP.

**Creature size.** With *Creature Size Limits Cover* on (the default), a creature only provides cover to targets of its own size or smaller, using each actor's dnd5e size. A Tiny pixie gives a Medium target no cover, a Small halfling gives a Medium human none, and a Medium human gives a Large ogre none. Creatures never provide more than their configured level because they are larger: a Huge creature in front of a Medium target still gives half cover. Choosing a cover level on the token itself (anything except *Default*) is a ruling that overrides the size rule. Turn the setting off for the core rule, where any creature provides cover.

Only the **active** combat encounter counts for "Defeated". A defeated entry left over in an old encounter does not keep a revived creature out. Zero hit points, Unconscious, Prone and similar conditions do **not** exclude a creature.

**GM-hidden creatures** still occupy space. They block in the GM's checks, and in reports that players can read they appear only as a generic *Obstruction*. A player's own check leaves them out entirely, as if they were not there, so nothing about them leaks. The GM can correct the player's result with the override buttons.

Tokens also have an **Ignores Cover** field. To grant it from a feature instead, add an Active Effect to the actor with key `flags.pheeder-calculations.cover.ignore`, mode *Upgrade*, value `1` (ignores half), `2` (ignores half and three-quarters), or `3` (ignores all).

### Cover on attack cards

Each attack usage card carries a **Cover Context**: per target token, the automatic (detected) cover, any GM override, and the attacker's ignore-cover. The effective cover is:

```text
automatic detection  or  GM override (a ruling on the physical cover)
        → attacker's ignore-cover
        → effective cover
```

- **Players** see each target's cover and bonus. The target's AC ("AC 15 → 17") appears only where dnd5e's attack card would show it: to GMs, to owners of the target, or to everyone if dnd5e's *Attack Roll Visibility* is set to show AC.
- **GMs** get a small selector per target: *Automatic*, *No Cover*, *Half*, *Three-Quarters*, *Total*. An override applies to that attack only. *Automatic* removes it and recalculates immediately.
- **When the attack is rolled**, automatic cover is recalculated for the current targets (tokens may have moved). GM overrides are kept.
- **Used without a target**, the card shows no cover section. Targeting and then clicking Attack adds it.
- **Without Midi-QOL**, see *Native dnd5e attack evaluation* below.

### Native dnd5e attack evaluation (without Midi-QOL)

*Experimental: total cover handling is not yet validated in play.*

The world setting **Native dnd5e Attack Evaluation** (off by default; ignored while Midi-QOL is active):

- **Hit/miss:** both places dnd5e shows a result (the check or cross on the attack total, and its targets list on the attack roll card) judge each target against its cover-adjusted AC (for example AC 12 + half cover → 14). It uses dnd5e's own rules: a critical hits, a natural 1 misses, and the kept die counts with advantage or disadvantage. dnd5e's *Attack Roll Visibility* still decides who sees results and AC. The roll, attack bonus and actors are never changed.
- **Total cover:** if **every** target has effective total cover, the attack is stopped before any dice are rolled or ammunition is spent, with a notification (for example "Goblin has Total Cover. The attack cannot be made."). In a mixed attack, the roll goes ahead for the other targets, and targets with total cover are shown as **Blocked by Total Cover** in dnd5e's list, never as hit.
- **The card** says *Attack blocked by cover* for total cover while this is on. With Midi-QOL it says *Attacks automatically miss*.
- **Unaffected:** Damage is never changed or blocked.

With the setting off, cover is only displayed.

### Settings

| Setting | Scope | Default |
|---|---|---|
| Cover Calculator: Enable | world | on (reload required) |
| Calculation Mode | world | Center |
| Walls That Block | world | Sight |
| Creatures Provide Cover | world | on |
| Default Creature Cover | world | Half |
| Creature Size Limits Cover | world | on |
| Tiles Provide Cover | world | on |
| Show Cover on Attack Cards | world | on |
| Show No Cover on Attack Cards | world | on |
| GM Cover Overrides (cards and reports) | world | on |
| Native dnd5e Attack Evaluation | world | off (no effect while Midi-QOL is active) |
| Report Visibility | client | Me and the GM |
| Check When Targeting | client | off |
| Draw Cover Lines | client | off |
| Midi-QOL Integration (Experimental) | world | on (only acts when Midi-QOL is active; reload required) |
| Debug Logging | client | off |

### API

```js
const api = game.modules.get("pheeder-calculations").api;
const result = api.cover.calculate(attackerToken, targetToken, { mode: "corner" });
result.level;       // effective cover (0-3)
result.detected;    // physical cover before ignore-cover
result.blockers;    // what caused it
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#public-api) for the full API.

## Experimental Midi-QOL Integration

*Experimental: not yet validated in play. Built against Midi-QOL 13.0.65.*

When Midi-QOL is active, The Pheeder Codex can add the attack card's Cover Context (the same cover shown on the card, including GM overrides) to Midi's attack hit checks: +2 or +5 AC per target (dnd5e's configured values), and total cover as an automatic miss. Cover appears as the dnd5e cover icon in Midi's hit display, with a "The Pheeder Codex" tooltip. The cover key and reports keep working without Midi.

Setup:

1. **The Pheeder Codex → Midi-QOL Integration (Experimental)**: on (default; reload required).
2. **Midi-QOL → Workflow Settings → Workflow tab → Calculate Cover: None.** If Midi is set to another cover module, The Pheeder Codex stays out of Midi attacks and warns the GM once, so cover never stacks.
   Recommended as well: **Walls block ranged attacks: None**. Midi's separate wall check can disagree with Pheeder's geometry; the GM gets a one-time notice if it is on.
3. For Sharpshooter-style features, use The Pheeder Codex's **Ignores Cover** (token setting or the `flags.pheeder-calculations.cover.ignore` Active Effect). Midi's own `sharpShooter` / `ignoreCover` flags do not remove Pheeder cover.

Limitations: attack rolls only; Dexterity-save cover is not integrated yet. Nothing is written to actors: cover is applied per attack and per target.

## Known limitations

- **2D only.** Token and wall elevation are ignored. Wall-height style modules are not integrated.
- **Native dnd5e evaluation is opt-in and experimental.** dnd5e 5.3.3 has one roll per attack and no per-target exclusion, so in a mixed attack a total-cover target is marked *Blocked* in dnd5e's list rather than removed from the attack. Dexterity saves are not integrated anywhere yet. See [docs/COVER-DESIGN.md](docs/COVER-DESIGN.md).
- The report is a snapshot: moving tokens afterwards does not update it.

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Cover design](docs/COVER-DESIGN.md)
- [Creature Aide design](docs/CREATURE-AIDE-DESIGN.md)
- [Manual test plan](docs/TESTING.md)
- [Roadmap](docs/ROADMAP.md)

## How it was built

The Pheeder Codex was built with Claude Code (Anthropic's AI coding agent, used in VS Code) working under my direction. I defined the features and rules interpretations, reviewed the changes, and test the module against the [manual test plan](docs/TESTING.md) and in my own games. Issues and pull requests are read and answered by me.

## Credits

Inspired by the Simbul's modules maintained by [VTT Lair](https://github.com/vtt-lair), originally part of DnD5e Helpers. No source code from those modules is included; behavior was studied and reimplemented.

## License

[MIT](LICENSE) © Rigoberto Gort
