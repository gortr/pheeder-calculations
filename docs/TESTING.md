# Testing

## Automated (pure logic)

```bash
npm test
```

This runs `tests/*.test.js` with Node's built-in test runner and needs no dependencies. It covers creature-cover eligibility (dead, defeated, death saves, precedence, dead + living scenario), geometry (cells, perimeter points, insets, rotation, intersection), cover thresholds, ignore-cover, and wall scenarios on a simulated grid.

## Manual (Foundry 13.351 + dnd5e 5.3.3)

### Setup

1. Link the repo: `ln -s <repo> <FoundryData>/modules/pheeder-calculations`, start Foundry, and enable **The Pheeder Codex** in a dnd5e world.
2. Open the console (F12). Loading should produce **no** `The Pheeder Codex |` output except version warnings, if any.
3. Create a test scene: square grid, 100 px, no fog. Add PC token **A** (Medium), NPC tokens **T** (Medium), **L** (Large, 2x2), **G** (Gargantuan, 4x4), and a spare Medium NPC **B**.
4. In the client settings, turn **Draw Cover Lines** and **Debug Logging** on.

"Check" means: control the attacker, target the target (`T`), press `V`. Each check posts a *Cover Check* chat card.

### Cover matrix

| # | Case | Setup | Expected |
|---|---|---|---|
| 1 | Adjacent, no obstruction | A next to T | No Cover. One short green line set |
| 2 | Open ground at range | A 6 squares from T | No Cover |
| 3 | Wall between | Long wall on the grid line between them | Total Cover. Source: Wall |
| 4 | Open door | Replace the wall with a door, open it | No Cover |
| 5 | Closed door | Close the door | Total Cover |
| 6 | Secret door (closed) | Door type Secret | Total Cover |
| 7 | Partly behind a wall | Wall ends halfway along T's square | Center: Half. Corner: usually No Cover |
| 8 | Mostly behind a wall | Wall covers about 85% of T's square | Center: Three-Quarters or Total. Corner: lower or equal |
| 9 | Completely behind a wall | Wall extends well past T | Total |
| 10 | Wall on T's own edge | Wall on T's near grid line; attack from both sides | Far side: Total. Same side: No Cover |
| 11 | Limited (window) wall, one | Sight = Limited | No Cover (one limited wall is transparent) |
| 12 | Two limited walls | Two parallel limited walls between | Total |
| 13 | Terrain wall, movement mode | Set *Walls That Block* = Movement, wall with sight None, move Normal | Total. Back in Sight mode: No Cover |
| 14 | One-way wall | Direction Left/Right | Blocks from one side only, matching vision |
| 15 | Low wall | Wall config → Provides Cover: Half | Half Cover (never higher) |
| 16 | Wall set to No Cover | Provides Cover: No Cover | No Cover through it |
| 17 | Creature between | B directly between A and T | Center: Half. Source: Creature: B |
| 18 | Multiple creatures | Two tokens partly between | Half (does not stack past half at default) |
| 19 | Creature configured 3/4 | B's token → Provides Cover: Three-Quarters | Up to Three-Quarters |
| 20 | Hidden creature | Hide B (GM) | B ignored |
| 21 | Defeated creature | See the *Creature cover eligibility* section | |
| 22 | Tile cover | Tile between with Overhead tab → Provides Cover: Three-Quarters | Three-Quarters. Source: Tile |
| 23 | Unconfigured tile | Same tile, Default | No Cover |
| 24 | Rotated tile | Rotate the tile 45° | Rays follow the rotated shape (check the debug lines) |
| 25 | Hidden tile | Hide it | Ignored |
| 26 | Large attacker | L attacks T past a wall corner | Corner mode shows 8 origin dots (blue) |
| 27 | Large target | A attacks L, one of L's squares exposed | Best (exposed) cell is used |
| 28 | Large vs large | L vs G separated by a wall | Total. G shows 16 cells of white dots |
| 29 | Diagonal | A and T diagonal with a wall corner between | Plausible result. Compare Center and Corner |
| 30 | Attacker hugging a wall | A's square edge touches a long wall; T on the far side | Total (the attacker's inset corners must not see through the wall) |

### Creature cover eligibility

Setup: A, B and T in a straight line (`A B T`), Center mode, **Debug Logging** on. B is an NPC, left at default Provides Cover unless stated. For each case press `V` with A controlled and T targeted.

| # | Case | Steps | Expected |
|---|---|---|---|
| E1 | Living | none | Half Cover. Source: Creature: B |
| E2 | Defeated combatant | Add A, B, T to an **active** combat; Combat Tracker → B → *Defeated* | No Cover. Console: `Skipping B as creature blocker: dead status` (the tracker toggle also applies the Dead status) |
| E3 | Defeated flag only | Macro: `game.combat.combatants.find(c => c.tokenId === "<B id>").update({defeated: true})` (no status) | No Cover. Console: `…: combatant defeated` |
| E4 | Restored | Toggle Defeated off again (and E3's flag back to `false`) | Next check: Half Cover again, no reload |
| E5 | Dead status | Token HUD → status effects → **Dead** (skull) on B, no combat | No Cover. Console: `…: dead status` |
| E6 | Dead status removed | Remove Dead from B | Half Cover again |
| E7 | Zero HP, not dead | Set B's HP to 0; no Dead status; not defeated | **Half Cover** (0 HP alone does not exclude) |
| E8 | Three failed death saves | Use a **character** actor as B at 0 HP; set death save failures to 3 | No Cover. Console: `…: three failed death saves`. Heal to 1 HP (dnd5e resets the saves) → Half Cover |
| E9 | Unconscious | Apply Unconscious to B | Half Cover (still a blocker) |
| E10 | Prone | Apply Prone to B | Half Cover (no prone reduction) |
| E11 | Corpse outside combat | B not in any combat; apply Dead via the token HUD | No Cover |
| E12 | Override: No Cover | B token config → Provides Cover: No Cover (living) | No Cover. Console: `…: configured to provide no cover` |
| E13 | Stale flag on a corpse | B → Provides Cover: Three-Quarters, then apply Dead | No Cover (death wins) |
| E14 | Dead + living | Line `A C B T`, where C has Dead and B is living | Half Cover, source lists **only** B. With *Draw Cover Lines*, no line is colored because of C |
| E15 | (replaced by E19) | | |
| E16 | Maximum exhaustion | Set B's exhaustion to the maximum level | No Cover (dnd5e's max exhaustion implies Dead) |
| E17 | Diagnostics | `api.cover.calculate(A, T).diagnostics` with debug on | `excludedCreatures` lists C or B with reason codes. Absent with debug off |
| E18 | API | `api.cover.isEligibleCreatureBlocker(B, {attacker: A, target: T})` | `{eligible: false, reason: "deadStatus"}` etc. |

| E19 | Old combat does not poison a restored token | Encounter 1: B defeated via the tracker (this also adds Dead). Remove the Dead status from B (token HUD). Create encounter 2 (it becomes active; encounter 1 stays stored with B defeated) | **Half Cover**. B is eligible. `game.combats.filter(c => c.active).length === 1` |
| E20 | Current defeated combatant | Add B to the active encounter 2; tracker → B → Defeated | No Cover. Toggle it off and remove Dead → Half again |
| E21 | Dead status, no relevant combat | No active combat (or B not in it); apply Dead via the token HUD | No Cover |
| E22 | Macro-only defeated flag in the active combat | As E3, in the active encounter, without the Dead status | No Cover (`combatant defeated`) |

With Debug Logging **off**, none of these cases may print anything to the console.

### Hidden creatures (physics vs. knowledge)

You need a GM account and a **player** account (a second browser or private window). The player owns A. B is an NPC token the GM **hides** (right-click → Toggle Visibility). Line `A B T`. Turn on *Draw Cover Lines* and *Debug Logging* on both clients.

| # | Case | Steps | Expected |
|---|---|---|---|
| H1 | Hidden living creature: GM | GM controls A, targets T, `V`, Report Visibility *Me and the GM* | **Half Cover**. Source: `Creature: B [hidden] (Half Cover)` |
| H2 | Hidden living creature: player | Player controls A, targets T, `V` | **No Cover** (what the player can know). The player's chat, debug lines, and console show nothing about B. `api.cover.calculate(A, T)` on the player client has no B in `blockers`, `rays`, or `diagnostics`. The GM sees the same player-computed card; the GM overrides if needed |
| H3 | GM report readable by players | GM sets Report Visibility *Everyone*, repeats H1 | Half Cover. Source: `Obstruction (Half Cover)`. No B name. `game.messages.contents.at(-1).flags["pheeder-calculations"]` has no B ID, UUID, or name |
| H4 | Two hidden blockers, player-readable | Hide two creatures between, GM report *Everyone* | A single `Obstruction` source (count not revealed) |
| H5 | Hidden attacker in a player-readable report | GM hides a GM-owned attacker, report *Everyone* | Attacker shown as "a creature". Flags have `attacker.uuid: null` |
| H6 | Hidden dead creature | B hidden **and** Dead | No cover for both GM and player. The GM's debug console shows `Skipping B …: dead status`. The player's console shows nothing |
| H7 | Hidden, owned by the player | B is hidden but owned by the player | Player's check includes B (the owner knows it exists) |
| H8 | Unhide | GM reveals B, player repeats H2 | Half Cover, `Creature: B` |

### Experimental Midi-QOL integration

Setup:

- **Settings:** Midi-QOL 13.0.65 active. *Midi-QOL Integration (Experimental)* on (reload). Midi → Workflow Settings → Workflow tab → **Calculate Cover: None**. Midi auto-check hits on (`Check hits`: any value but None).
- **Consoles:** *Debug Logging* on in The Pheeder Codex. Every applied attack logs `The Pheeder Codex | Midi-QOL | Attack workflow …`, `Target: …`, detected/effective cover, and `Applied via: target descriptor AC 15 → 17 (+2)`.
- **Tokens:** a target **T** with a known AC (e.g. 15), a ranged weapon on attacker **A**, and a wall for half cover (Wall config → Provides Cover: Half, or a partial wall). Before each Midi attack, press `V` to confirm what Pheeder reports.

| # | Case | Steps | Expected |
|---|---|---|---|
| M1 | No cover | A attacks T in the open | Midi AC shows 15. No Pheeder icon. Log shows `+0` |
| M2 | Half cover | T behind a half-cover source | Midi AC 17 (tooltip `17 = 15 +2`). dnd5e half-cover icon with tooltip `+2: Half Cover (The Pheeder Codex)`. A roll of 16 misses, 17 hits |
| M3 | Three-quarters | T mostly behind a wall | AC 20, three-quarters icon |
| M4 | Total cover | T fully behind a wall | Automatic miss, even on a natural 20. Total-cover icon. AC shown as infinite, as for Midi's own total cover |
| M5 | Ignore cover | A → Ignores Cover: Half (token config or the `flags.pheeder-calculations.cover.ignore` AE), T behind half cover | `V` shows detected Half, effective No Cover. Midi AC 15, no icon |
| M6 | Different angles | A has half cover to T; B has a clear line. A attacks, then B attacks | A: AC 17. B: AC 15. T's actor has no cover status afterwards |
| M7 | Sequential targets | A attacks T1 (half), then T2 (none) | T1: 17. T2: its base AC. Nothing carried over |
| M8 | Dead creature | Dead creature between A and T | No cover from the corpse (same as `V`) |
| M9 | Living creature | Living creature between | Half cover applied |
| M10 | Existing dnd5e status | Give T the dnd5e **Half Cover** status. Then (a) Pheeder half → AC 17, no extra (one Midi icon). (b) Pheeder three-quarters → AC 20 (+3 over status). (c) **Total Cover** status → Midi auto-misses on its own; Pheeder logs `not applied (statusTotal)` | No double counting |
| M11 | Conflicting provider | Set Midi Calculate Cover to e.g. Simbul or Simple Cover. Reload | Active GM gets one permanent warning. Midi attacks get **only** Midi's provider cover. Log: `Pheeder abstains to avoid stacked cover`. Set back to None: Pheeder applies again |
| M12 | Player attack | A player attacks with their own token | Same results as the GM, no permission errors (the player's client runs the workflow and updates its own card) |
| M13 | Hidden creature | GM-hidden living creature between A and T. (a) GM attacks: half cover applied. (b) Player attacks: no cover from it (the player's knowledge). In both cases the Midi card and flags hold only levels/AC; the player's console shows no hidden name. `game.messages.contents.at(-1).flags.dnd5e.targets` has no hidden ID |
| M14 | Multiple targets | An activity with several targets (or Midi's target confirmation): T1 open, T2 half, T3 three-quarters, T4 total | 15 / 17 / 20 / auto-miss per target. Each row has its own icon |
| M15 | Midi disabled | Disable Midi-QOL, reload | No errors or warnings. `V` still works |
| M16 | Integration off | Pheeder *Midi-QOL Integration* off, reload | Midi attacks ignore Pheeder cover |

### Cover on attack cards (Cover Context)

Setup: *Show Cover on Attack Cards* and *Show No Cover on Attack Cards* on. Attacker **A** with a ranged weapon (an Attack activity), target **T** (AC 15), and a half-cover wall. Midi-QOL **disabled** for C1–C8 and C12–C16, **enabled** (Calculate Cover: None) for C9–C11. *Debug Logging* on.

| # | Case | Steps | Expected |
|---|---|---|---|
| C1 | Vanilla, no cover | Target T in the open; use the attack (activity card appears) | Above Attack/Damage: `○ T · No Cover`. No extra chat message. With *Show No Cover* off, players see no row (GM still does) |
| C2 | Vanilla, half | T behind half cover | `🛡 T · Half Cover · +2 AC`. As GM: also `AC 15 → 17` |
| C3 | Vanilla, three-quarters | | `Three-Quarters Cover · +5 AC` |
| C4 | Vanilla, total | T fully behind a wall | `Total Cover` (no bonus, no AC) |
| C5 | GM override | Automatic says Half; GM selects **Three-Quarters** on the card | Card updates at once with a `GM` tag (tooltip: `Calculated: Half Cover`). Click Attack: the context keeps Three-Quarters. With the experimental dnd5e setting on, dnd5e's target list shows AC 20 |
| C6 | Reset override | GM selects **Automatic** | Override removed; cover recalculated now (as the card's author) |
| C7 | Movement before attack | Card says Half; move T into the open; click Attack | Card changes to No Cover before/with the roll |
| C8 | Movement with override | Automatic Half; GM overrides Three-Quarters; move T into the open; click Attack | Stays Three-Quarters (override locked). The tooltip shows the new calculated value |
| C9 | Midi card | Midi on. Use the attack | Card shows Half **before** Attack. Click Attack: Midi AC 17 (`17 = 15 +2`), Midi cover icon, no Pheeder message |
| C10 | Midi, moved before roll | Card Half; move T into the open; Attack | Card changes to No Cover; Midi uses AC 15 |
| C11 | Midi, GM override | GM overrides Three-Quarters; Attack | Midi AC 20. Repeat with A ignoring up to Three-Quarters: card shows the ignore note and Midi AC 15 |
| C12 | Midi disabled | Disable Midi-QOL, reload | C1–C8 still work. No errors |
| C13 | Damage only | Click Damage without Attack | Damage roll unchanged. No cover update, no roll-target changes |
| C14 | Multiple targets | Target Goblin (open), Orc (half), Troll (three-quarters) | Three rows with independent levels. Overriding Orc changes only Orc |
| C15 | Player card | Player uses an attack against an NPC, with dnd5e *Attack Roll Visibility* at its default (not "all") | Player sees level and bonus, **no AC** (`AC 15 → 17` absent). GM sees AC. With Attack Roll Visibility = all, the player sees AC too |
| C16 | Hidden blocker | GM-hidden creature between A and T; player uses the attack | The player's card shows cover without that creature (as H2). `game.messages.contents.at(-1).flags["pheeder-calculations"].coverContext` holds only attacker/target UUIDs and levels. The DOM and console show nothing about the hidden token |
| C17 | No target | Use the attack with nothing targeted | No cover section. Target T, then click Attack: the section appears |
| C19 | AC regression (live bug) | Midi on. Goblin Minion (AC 12) behind half cover; *Debug Logging* on; use the Shortbow | **Before Attack**: card shows `Half Cover +2 AC` and `AC 12 → 14`, **never** `14 → 16`. Console: `Card AC | Goblin Minion`, `Base (dnd5e target) AC: 12 … Additional applied: 2 … Displayed: 12 -> 14`. Click Attack: Midi evaluates AC 14; the card still shows `12 → 14`. Console then reports `Usage-card descriptor AC now: 14; not used for display` (the value that caused the bug) |
| C20 | Existing status + Pheeder | Give the goblin the dnd5e Half Cover status (AC shows 14); Pheeder half | Card `AC 14 → 14` is hidden (no change); Midi AC 14. With Pheeder three-quarters: `AC 14 → 17`, Midi 17 |
| C21 | Layout | 1 target, then 3 targets; GM and player views | Level and bonus on one line; AC on its own line; GM select on its own full-width row (players: no empty row); several targets stack with names and a divider |
| C18 | Experimental dnd5e results | Midi off; setting *Apply Cover to dnd5e Attack Results* on; T behind half cover; roll 16 | dnd5e's target list on the roll card: **miss**, AC 17. With the setting off: hit, AC 15 |

### Workflow matrix

| # | Case | Expected |
|---|---|---|
| 31 | No controlled token (GM) | Warning: select the token you are attacking from |
| 32 | No controlled token (player with assigned character) | Uses the character's token on the scene |
| 33 | No target, hovering over a token | Checks the hovered token |
| 34 | No target, not hovering | Warning: target a token |
| 35 | Multiple targets | One chat card with one entry per target |
| 36 | Multiple controlled attackers | One card, one entry per attacker/target pair |
| 37 | Attacker also targeted | That pair is skipped |
| 38 | Check When Targeting | Targeting a token posts a card automatically; untargeting does nothing |
| 39 | Report visibility | *Me and the GM* / *Only me* / *Everyone* whisper as described |
| 40 | Player report | Player sees no override buttons and no Details section. GM sees both |
| 41 | GM override | Click *Half* → card shows Half with a "GM override" tag and "Calculated: …". Click again → reverts |
| 42 | Override persistence | Reload the page: the override is still shown |
| 43 | NPC name masking | NPC nameplate display "Owner" or "None": player's report says "a creature" |
| 44 | Ignore cover (token) | A token config → Ignores Cover: Three-Quarters; A behind a 3/4 source → "No Cover", detail line shows detected level |
| 45 | Ignore cover (Active Effect) | AE on A's actor: `flags.pheeder-calculations.cover.ignore`, Upgrade, 1 → Half becomes No Cover, Three-Quarters stays |
| 46 | Prototype token | Set Provides Cover on an actor's prototype token, drop a new token → inherited |
| 47 | Multi-wall edit | Select several walls, open config, set Half → all updated |
| 48 | Debug lines | Lines drawn; `V` again replaces them; *Clear Cover Lines* key or turning the setting off removes them; changing scene removes them |
| 49 | Scene reload | Reload with a scene active: no errors; checks work |
| 50 | Disable subsystem | *Cover Calculator: Enable* off → reload: no key action, no config fields, old cards still display |
| 51 | Module disable/re-enable | No errors. Flags remain on documents and work again when re-enabled |

### Grid types

| # | Case | Expected |
|---|---|---|
| 52 | Gridless scene | Works. Cells are grid-size pieces of the token rectangle |
| 53 | Hex scene | Works. Target cells show 6 dots each (hex vertices); thresholds use 6 corners |

## Console helpers

```js
const api = game.modules.get("pheeder-calculations").api;
const [a] = canvas.tokens.controlled; const [t] = game.user.targets;

api.cover.calculate(a, t);                       // full result object
api.cover.calculate(a, t, { mode: "corner" });
api.cover.drawDebug(api.cover.calculate(a, t));  // draw without chat
api.cover.clearDebug();
api.cover.getCoverValue(canvas.walls.controlled[0]?.document);
await api.cover.setCoverValue(canvas.tiles.controlled[0].document, api.cover.LEVELS.HALF);
api.cover.getIgnoreValue(a);
api.cover.getCover(a, t);                         // provider shape {level, detected, bonus, ...}
const card = game.messages.contents.at(-1);
api.cover.context.get(card);                      // stored Cover Context
api.cover.context.resolve(card);                  // effective cover per target (what Midi / dnd5e use)
api.cover.isEligibleCreatureBlocker(canvas.tokens.hover, { attacker: a, target: t });
canvas.tokens.hover.actor.statuses;               // what the eligibility rule sees

CONFIG.debug.polygons = true;                    // Foundry's own collision visualization
```
