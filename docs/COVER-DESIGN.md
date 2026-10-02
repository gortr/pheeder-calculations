# Cover Calculator Design

## Levels

`rules.js` defines `COVER = {NONE: 0, HALF: 1, THREE_QUARTERS: 2, TOTAL: 3}`. Higher is more protective. Labels come from `COVER_LABELS`. No other code uses raw numbers.

## Geometry

For each **attacker origin** and each **target cell**, draw a line to each corner of the cell. The attacker gets the **least** cover over all (origin, cell) pairs, meaning they pick the best corner and the most exposed cell.

| | Center mode | Corner mode |
|---|---|---|
| Origins | attacker token center | perimeter grid vertices of the attacker's space (4 for 1x1, 8 for 2x2, ...); all hex vertices on hex grids |
| Target | every occupied cell, 4 corners (6 on hex) | same |

Points are pulled **5% of a grid square** toward their token/cell center. Walls are normally drawn on grid lines, and a point exactly on a wall is ambiguous: Foundry treats a wall collinear with the ray origin as not blocking. Insetting puts each point unambiguously on one side of such a wall.

Cells come from splitting the token's actual rectangle into grid-sized pieces, so off-grid tokens and gridless scenes work. Hex scenes use `TokenDocument#getOccupiedGridSpaceOffsets()` and `grid.getVertices()`.

### Lines → level (per pair)

A line's level is the highest `cover.value` among the obstructions it crosses. For the pair:

```text
for L in HALF, THREE_QUARTERS, TOTAL:
    k = number of lines blocked by something providing ≥ L
    candidate = min(L, threshold(k / corners))
level = max(candidates)

threshold: 0 → none, ≤ ½ → half, < all → three-quarters, all → total
```

With 4 corners, 1-2 blocked lines give half cover, 3 give three-quarters, and 4 give total. A low wall (`cover.value = 1`) across every line gives only half cover. Different obstructions do not combine into a higher tier than the strongest one justifies.

**Early exit:** once any pair has no cover, evaluation stops, because nothing can improve on it.

## Obstructions

### Walls

Walls go through `CONFIG.Canvas.polygonBackends[type].testCollision(a, b, {type, mode: "all", useThreshold: true, edgeOptions: {darkness: false, innerBounds: false, outerBounds: false}})`. Verified in the 13.351 source:

- **Open doors:** `Wall#initializeEdge` sets every restriction to NONE while a door is open, so the edge is skipped.
- **Closed and secret doors** block like walls.
- **One-way walls** are evaluated from the attacker's side (`wallDirectionMode` NORMAL).
- **Limited walls:** the first limited collision along a line is dropped (`_testCollision` shifts it). One window or terrain wall does not block; two do.
- **Proximity/distance walls** follow their thresholds relative to the attacker.
- **Darkness sources and scene bounds** are excluded; they are not physical cover.

`type` is the *Walls That Block* setting: `sight` (default, where windows are transparent) or `move` (anything you cannot walk through is solid).

Each collision vertex carries its edges, and `edge.object` is the `Wall`. That tells us which wall blocked the line. A wall's `cover.value` flag of 0 removes it from cover entirely, and 1 or 2 makes it a low wall or arrow slit.

### Tokens

- Candidates come from `canvas.tokens.quadtree.getObjects(bbox)` over the bounding box of every test point.
- Each candidate goes through **one eligibility rule** before any geometry is built (see *Creature eligibility* below). Ineligible creatures never reach ray testing, so they cannot influence any line, the level, or the report.
- The blocking shape is the token rectangle shrunk by 10% of a grid square, so lines grazing a neighbour's square do not count.
- A token containing either end of the line is ignored (stacked or overlapping tokens).

### Tiles

- Only tiles with `cover.value > 0` participate, and hidden tiles are skipped.
- The shape is the tile rectangle rotated by `rotation` about its center.
- A tile containing the **attacker's** point is ignored, so you can attack out of the brush you stand in. A tile containing the **target's** point counts, so a target inside configured terrain gets that terrain's cover (capped by the tile's level).

### Creature eligibility

Design rule: **a dead creature, defeated combatant, or corpse never provides creature cover.**

The decision is `evaluateCreatureBlocker(state)` in `creature-eligibility.js`, a pure and unit-tested function. `getCreatureBlockerState(token, {attacker, target})` in `blockers.js` is the only place that reads Foundry and dnd5e state for it. `isEligibleCreatureBlocker(token, context)` combines the two and is also exposed in the API. The first matching rule wins:

| # | Condition | Result |
|---|---|---|
| 1 | Token is the attacker or target | excluded |
| 2 | Token `cover.value` flag = No Cover (0) | excluded (manual override for corpse tokens and the like) |
| 3 | Actor has the `CONFIG.specialStatusEffects.DEFEATED` status (`"dead"` in dnd5e 5.3.3) | excluded |
| 4 | This token's Combatant (same token and scene ID) in the **active** encounter has `isDefeated` | excluded |
| 5 | `system.attributes.death.failure >= 3` and HP is 0 | excluded |
| 6 | *Creature Size Limits Cover* on, **no** `cover.value` flag set, and the creature's size is smaller than the target's | excluded (`smallerThanTarget`) |
| 7 | Otherwise (including GM-hidden living creatures) | eligible at the flag level (1-3), or the world default |

**Relevant combat.** Only a combat with `Combat#active === true` counts (`isDefeatedInActiveCombat`, pure and tested). The server keeps at most one active combat per world (`dist/database/documents/combat.mjs` deactivates the others on create and update). The tracker's create and cycle buttons and a token's combat toggle all activate the encounter they touch. So "active" means the encounter being run now, and it is the same on every client. Not used:

- `game.combat` / `CombatEncounters#viewed`: per-user UI state, so a GM and a player could disagree.
- `CombatEncounters#active`: filters by `game.scenes.current` (the active scene), not the scene being calculated.
- `Combat#started`: an active encounter at round 0 is still the current one.

A defeated Combatant left over in an inactive or old encounter therefore has **no** effect. Persistent death is the actor's Dead status, which rule 3 checks regardless of combat.

Death and defeat are checked before a configured level is used, so an old "Three-Quarters" flag on a corpse cannot bring it back as cover.

**Creature size (rule 6).** A creature only shields targets of its own size or smaller. The core rules (2014 and 2024) let any creature provide half cover, so this is a world setting, *Creature Size Limits Cover* (`cover.creatureSize`, default on).

- **Sizes** are the actors' `system.traits.size`, ranked by position in `CONFIG.DND5E.actorSizes` (tiny, sm, med, lg, huge, grg), which is how dnd5e compares sizes itself. Token dimensions are not used, because Small and Medium tokens are both one square.
- **Compared with the target**, the creature the cover protects, not the attacker.
- **A configured `cover.value` overrides it.** Any explicit level on the token (or its prototype) is a GM ruling, so the rule applies only to tokens left at *Default*. An explicit *No Cover* still excludes the token under rule 2.
- **No size bonus.** A larger creature never provides more than its level: a Huge creature in front of a Medium target still gives the default half cover.
- **Unknown sizes** (no actor, or a size key dnd5e does not list) never exclude. Without a target (`isEligibleCreatureBlocker(token)` with no context) the rule cannot apply.
- Death and defeat are reported first, so a dead pixie is logged as dead, not as too small.

Signals that are deliberately **not** used:

- **HP ≤ 0 on its own.** dnd5e does not treat 0 HP as dead. A PC at 0 HP is making death saves, and nonlethal knockouts exist. HP appears only as a guard in rule 5, so a stale death-save counter on a healed creature is ignored.
- **Unconscious, Incapacitated, Prone, Stunned, Paralyzed.** These are living creatures. Prone-specific reduction is not implemented.

Verified in the installed source:

- Foundry 13.351 `CONFIG.specialStatusEffects.DEFEATED` defaults to `"dead"`.
- dnd5e 5.3.3 registers `CONFIG.DND5E.statusEffects.dead` with `special: "DEFEATED"`, which sets the same ID. Reading it from `CONFIG` keeps the rule correct if a module remaps the defeated status.
- `Combatant#isDefeated` returns `this.defeated || actor.statuses.has(DEFEATED)`. The Combat Tracker's Defeated toggle sets both.
- `TokenDocument#combatant` only searches `game.combat` (the viewed combat), so `game.combats` is scanned for the active one instead.
- `Actor#statuses` is rebuilt from active effects during data preparation, so it is current on every calculation.
- dnd5e's maximum-exhaustion effect adds `"dead"` to its statuses, so that case is covered by rule 3.
- dnd5e 5.3.3 applies **no** status automatically at 0 HP or after three failed death saves. It only records `death.failure` and posts a chat message, which is why rule 5 exists.

Invalidation: nothing is cached. `CoverBlockers` is rebuilt on every calculation from live document state, so killing, defeating, restoring or reconfiguring a creature takes effect on the next check without a reload.

Diagnostics: with Debug Logging on, each nearby excluded creature is logged (`The Pheeder Codex | Cover | Skipping Goblin as creature blocker: combatant defeated`), and the result carries `diagnostics.excludedCreatures: [{id, name, reason}]`. The attacker and target are not logged.

### Hidden creatures: physics vs. knowledge

Two separate questions, answered in separate places:

| Question | Where | Hidden living creature |
|---|---|---|
| Does it physically block? | `creature-eligibility.js` | Yes. Hidden is not a physical state |
| May this user know it exists? | `visibility.js` → `isConcealedFromUser` | GM or owner: yes. Other players: no |
| How is it shown in a report? | `visibility.js` → `maskInReport`, used by `chat.js` | Anonymized when any non-GM can read the report |

**What Foundry 13.351 sends to players.** The server bundle contains no hidden-token filtering. Hidden TokenDocuments, with names, IDs and actors, are sent to every client and exist in `canvas.tokens.placeables` and the quadtree. `Token#isVisible` returns false for non-GMs, so they are simply not rendered. The data is already in every player's browser, and a determined player can read it from the console. The module cannot change that, but it must not *advertise* hidden tokens.

**Calculation.** `calculateCover(..., {user})` defaults to the current user.

- **GM calculations** include hidden living creatures. This is the true physical result.
- **Non-GM calculations** skip GM-hidden tokens the player does not own. The skip happens before eligibility and without logging, so the token cannot affect the level, lines, debug drawing, `diagnostics.excludedCreatures`, the console, or the report. The player gets exactly the result they would get if the token were absent. Their check can therefore under-report cover compared with the GM's truth, and the GM can correct that with the override buttons.

A player's calculation deliberately does not compute the true level and hide it. Anything the player's client computes or writes to a chat message is readable by that player: authors always see their own whispers (`ChatMessage#visible`), and flags travel with the message. A true result that includes hidden creatures, computed on the GM's client and sent to GMs only, would need a socket request to the active GM. That is deferred.

**Reports.** Recipients are resolved before serialization. If any non-GM can read the message (public, or a whisper including a player):

- hidden creature blockers become one merged `Obstruction` source at the highest level, with no name, ID or UUID, and no count;
- a hidden attacker or target without a player owner is shown as "a creature", and its UUID is dropped.

In a GM-only report, hidden blockers are named and tagged `[hidden]`.

**Unavoidable inference.** When a GM posts a player-visible report and the level comes from a hidden creature, players see cover with no visible source. That reveals that *something* is there. This only happens when the GM chooses a player-visible report; the default *Me and the GM* is GM-only for a GM. Hidden **tiles** are still excluded from all calculations as before; this pass only changes tokens.

**Historical note: Simbul's Cover Calculator.** Its `Token#coverValue` patch sent dead or unconscious tokens to a separate "dead" flag that defaulted to `1`, so corpses gave half cover unless each token was reconfigured. Its effect-name test, `eff.name ?? eff.label === setting`, parses as `eff.name ?? (…)`, so any token with a named effect took that branch. The Pheeder Codex does not reproduce either behavior.

### Priority

There is no strict wall > tile > token priority. Every obstruction on a line is recorded, and the line's level is the maximum. The report lists the obstructions on the chosen pair's blocked lines, strongest first, which answers "what caused this?".

## Ignore cover

`effective = detected <= ignore ? NONE : detected`, where `ignore = max(token flag, actor flag)`. Both `detected` and `level` (effective) are kept in the result and the report.

## Elevation

Not modeled. Foundry 13 core walls have no height, and token elevation alone cannot reliably determine line of effect. The service keeps geometry separate from document retrieval, so an elevation-aware ray tester can be added later without changing the rules.

## Rules application (deferred)

The calculator reports cover and does not apply it. Findings in dnd5e 5.3.3 for later work:

- Cover is modeled on the **target**: statuses `coverHalf` (+2), `coverThreeQuarters` (+5) and `coverTotal` feed `system.attributes.ac.cover` and Dexterity saves (`Actor5e#coverBonus`). `coverTotal` makes the attack-roll target AC display null.
- Cover is relative to each attacker, so a persistent target status is wrong for everyone else. It is only acceptable as an explicit GM action.
- Attack rolls fire `dnd5e.preRollAttack` (generic `dnd5e.preRoll${hookName}` with hookNames `["attack", "d20Test"]`) and `dnd5e.postRollAttack`. A per-roll modifier there (−2/−5 when rolling against exactly one target) would be temporary and would not leak into later attacks. That is the preferred approach once validated.

## Performance

The worst case is a Gargantuan attacker against a Gargantuan target in corner mode: 16 origins × 16 cells × 4 corners = 1,024 lines. Each wall test uses Foundry's edge quadtree, and token/tile candidates are gathered once per pair. The early exit makes open-ground checks cheap. Nothing is cached, because checks are on demand and scene state changes between them.

## Experimental Midi-QOL integration

Audited against the installed **Midi-QOL 13.0.65** (compatibility: Foundry 13 minimum, 13.351 verified, 13.999 maximum; dnd5e 5.2.0 to 5.3.99, which covers 5.3.3). Its TypeScript source was read from the bundled `midi-qol.js.map`. Nothing in Midi's folder is modified.

### How Midi's cover providers work (source findings)

- **Selection:** `ConfigSettings.optionalRules.coverCalculation`, one of `none`, `levelsautocover`, `simbuls-cover-calculator`, `simplecover5e`, `tokencover`. The list is hard-coded (`settings.ts` `coverCalculationOptions`). There is **no provider-registration API**.
- **`computeCoverBonus(attacker, target, activity)`** (`utils.ts`) is a hard-coded `switch` that returns an AC bonus: 0, `HALF_COVER`, `THREE_QUARTERS_COVER`, or `TOTAL_COVER = Infinity`. The first two are read from `CONFIG.DND5E.statusEffects.coverHalf/coverThreeQuarters.coverBonus`. Each case also requires `installedModules.get(<module id>)`.
  - **Simbul:** `globalThis.CoverCalculator.Cover(attacker, target)`, reading `data.results.cover` (3 → total) and `data.results.value` (a negative AC value). Saves use `CoverCalculator.checkCoverViaCoordinates(x, y, false, "AoE", false, target)`.
  - **Simple Cover 5e:** `game.modules.get("simplecover5e").api.getCover({attacker, target, scene, losCheck: true, activity})` → `{bonus}` (null → total), after a wall line-of-sight pre-check.
  - **Levels Auto Cover:** `AutoCover.calculateCover(attacker, target)` percentages, mapped against `AutoCover.getCoverData()`. Requires its `apiMode` setting.
  - **Alternative Token Cover (`tokencover`):** `calcTokenCover(attacker, target)` → 1/2/3-4, mapped to half, three-quarters, total.
- **`computeTargetAC`** reconciles the dnd5e cover status (already in `ac.value`) with the provider as `max(status, provider)`, adding only the excess. It then applies Midi's own reductions (`ignoreFullCover`, Sharpshooter, Spell Sniper, the `ignoreCover` flag) and returns `Infinity` AC for total cover. `checkHits` sets `isHit = false` whenever `!isFinite(targetAC)`, including on criticals.

Plugging into `computeCoverBonus` would require pretending to be one of those modules, so it is not done. No global `CoverCalculator` is defined, and no `game.modules` entry is touched. If Midi ever adds a Pheeder case, `api.cover.getCover(attacker, target).bonus` already matches the numeric contract `computeCoverBonus` returns.

### Integration point

The last public hook before hit checking is **`midi-qol.preCheckHits`**. Midi awaits it, then runs `recordTargetACModifiers()` → `checkHits()`. `recordTargetACModifiers` rebuilds `workflow.targetACModifiers` from scratch as `descriptor.ac - actor.ac.value` for each dnd5e target descriptor (`workflow.targetDescriptors`, the attack message's `flags.dnd5e.targets`, keyed by actor UUID). Midi documents that map as the per-target AC modifier "used for active defences", and `checkHits` adds it to that target's effective AC. So the map cannot be written directly (it is rebuilt), but the descriptors are the intended input.

For each target of an attack workflow:

1. `api.cover.getCover(workflow.token, target)` runs the **same engine as the V key**: same eligibility, visibility, ignore-cover, and **effective** level.
2. `computeDescriptorAdjustment`: `delta = max(bonus − status cover, 0)` (Midi's reconciliation), or `Infinity` for total. The result is `descriptor.ac = base + delta`.
3. A **new** descriptor array is assigned through Midi's `targetDescriptors` setter. Midi warns that `td.ac` is "a shared reference with the chat message data", and its getter may return a clone of the chat card with cached updates applied. After use, the workflow ID is the chat card UUID, so the setter's update cache is what the getter reads next.

Then `midi-qol.hitsChecked` (after `checkHits`, before `displayHits`) pushes a dnd5e cover icon into `workflow.hitDisplayData[targetTokenUuid].acIcons`. That is the structure Midi's own `hits.html` renders for its native cover icons; ours has a "(The Pheeder Codex)" tooltip. Midi's AC tooltip already shows the added amount (`15 +2`) through `targetACMod`.

### Decisions

- **Effective cover only.** The adapter never evaluates ignore-cover itself. Midi's own `sharpShooter` / `spellSniper` / `ignoreCover` / `ignoreFullCover` reductions apply only to Midi's status/module cover, so they do **not** remove Pheeder cover. Use Pheeder's `cover.ignore`.
- **Existing dnd5e cover status:** status acts as a minimum, as in Midi, and only the excess is added. A `coverTotal` status is left to Midi, which auto-misses. No double counting.
- **Conflicting provider:** if Midi's `coverCalculation` is not `none`, Pheeder abstains for Midi attacks and warns the active GM once. It never stacks with Simbul, Simple Cover, Levels Auto Cover, or Token Cover. Midi's separate "Walls Block Range" option is a range/line-of-sight check, not cover, and is not treated as a conflict.
- **Per target, per attack:** nothing is written to actors and no statuses or effects are created. What was applied is remembered in a `WeakMap` keyed by the workflow object (released with it). This makes a second `preCheckHits` in the same workflow idempotent. If the descriptor still holds our value, the recorded base is reused; if Midi refreshed it (re-roll), the fresh value becomes the base.
- **Tokens of one linked actor** share a descriptor (Midi keys by actor UUID), so they get the strongest cover among them.
- **Total cover:** `Infinity`, Midi's own `TOTAL_COVER` value (not exported, so mirrored in `provider.js`). When Midi persists the card, JSON turns it into `null`, which is also dnd5e's own descriptor representation of total cover.
- **Hidden tokens:** the workflow runs on the attacking user's client, so `getCover` uses that user's knowledge (`visibility.js`). A player's attack never includes GM-hidden creatures; a GM's attack does. The adapter passes only a level to Midi, never blocker identities. As with player-visible reports, the level of a GM attack shown on a public Midi card can reveal that *something* is there.
- **Failure safety:** any exception is logged and the attack resolves without Pheeder cover. Midi is never interrupted.
- **Versions:** all Midi assumptions live in `integrations/`. Midi 13.x is accepted (13.0.65 verified). Any other major version is refused with one GM warning.

### Dexterity saves (deferred)

Midi computes save cover inside `Workflow#calculateCoverSaveBonus` (only for `dex` saves, when the activity has a save). The origin is `workflowOptions.coverOrigin`, else the template center (with a rectangle offset), else the caster token. It calls the same hard-coded provider switch; Simbul uses `checkCoverViaCoordinates`. It returns the delta over status cover, `Infinity` for total (downgraded to three-quarters by `ignoreFullCover`), and honours Spell Sniper. It runs per save target, after `midi-qol.preCheckSaves`, and there is no descriptor-style seam or per-target save hook to feed. Integrating would need cover **from a point** (Pheeder only does token to token) and a supported injection point. Deferred.

## Cover Context and attack cards

### dnd5e 5.3.3 activity flow (source findings)

1. **Use:** `Activity#use` builds `messageConfig = {create: true, data: {flags: {dnd5e: activity.messageFlags}, ...}}`. `messageFlags` = `{activity: {type, id, uuid}, item: {...}, targets: getTargetDescriptors()}`. Hooks fire in this order:
   - `dnd5e.preUseActivity(activity, usageConfig, dialogConfig, messageConfig)`
   - consumption
   - `_createUsageMessage(messageConfig)`
   - `dnd5e.postUseActivity(activity, usageConfig, results)` (`results.message`)
2. **Usage message:** `_createUsageMessage` fills `data.content`, `speaker` (`ChatMessage.getSpeaker({actor})`) and `system` (type `usage`), then fires **`dnd5e.preCreateUsageMessage(activity, messageConfig)`** before `ChatMessage.create(messageConfig.data)`, then `dnd5e.postCreateUsageMessage(activity, card)`.
3. **Source and targets:** the actor comes from the speaker. Targets are `flags.dnd5e.targets = getTargetDescriptors()`: `[{name, img, uuid: actor UUID, ac}]` from `game.user.targets`, with `ac = null` for a `coverTotal` status. They are **actor-keyed** (linked tokens of one actor collapse to one descriptor), so the Cover Context stores target **token** UUIDs itself, taken from `game.user.targets` at use.
4. **Buttons:** `templates/chat/activity-card.hbs` renders `.chat-card.activation-card` → `.card-header` → `.card-buttons` (Attack, Damage) → supplements → footer. Usage messages render through `UsageMessageData#getHTML`. `ChatMessage5e#renderHTML` then fires **`dnd5e.renderChatMessage(message, html)`**. Midi-QOL's `ChatMessageMidi` extends `ChatMessage5e`, so the hook fires with Midi too.
5. **Attack roll:** `AttackActivity#rollAttack(config, dialog, message)` builds a new roll message with `flags.dnd5e.targets = getTargetDescriptors()` (targets *at roll time*). It fires `dnd5e.preRollAttack`/**`dnd5e.preRollAttackV2(config, dialog, message)`** (synchronous; `config.subject` is the activity), then `dnd5e.postRollConfiguration`, evaluation, `dnd5e.rollAttack`/`rollAttackV2(rolls, {subject, ammoUpdate})`, and `dnd5e.postRollAttack(rolls, {subject})`.
6. **Card ↔ roll link:** `flags.dnd5e.originatingMessage` on the roll message. It is passed explicitly when the attack auto-triggers after use (`rollAttack({event}, {}, {data: {"flags.dnd5e.originatingMessage": id}})`), or read by `BasicRoll.buildPost` from the clicked card (`config.event.target.closest("[data-message-id]")`). The native adapter uses the same lookup.
7. **dnd5e hit/miss:** `ChatMessage5e#_enrichAttackTargets` evaluates each descriptor on the *roll* message: `isMiss = !crit && (total < ac || fumble)`. AC is shown per `attackRollVisibility`. For `ac === null` it shows ∞ but `total < null` is false, so dnd5e itself reports a **hit** against total cover.
8. **Midi-QOL** calls `super.use()` and dnd5e's `_createUsageMessage`, so the same hooks fire. It captures the roll message's descriptors in `dnd5e.postRollConfiguration` "after all other modules have had a chance to modify AC (e.g. cover)". That is why the native roll-descriptor adjustment must never run while Midi is active.

### Model

`cover-context.js`, stored at `flags.<module>.coverContext`:

```text
{ version, activityUuid, attackerTokenUuid,
  targets: [{ targetTokenUuid, targetActorUuid, detected, ignored, baseAC, existingCoverBonus, override }] }

resolve: basis = override ?? detected → level = applyIgnore(basis, ignored) → pheederCoverBonus (Infinity = total)
         reconcileTargetAC (provider.js, shared by card, Midi and native dnd5e):
           additionalCoverBonus = max(pheederCoverBonus − existingCoverBonus, 0)
           effectiveAC          = baseAC + additionalCoverBonus

baseAC             dnd5e's target AC for this attack (descriptor value = ac.value; includes any dnd5e cover status).
                   Captured into the context: at creation from the new message's own dnd5e descriptors, at
                   attack refresh from the actor by dnd5e's getTargetDescriptors rule (null under coverTotal).
existingCoverBonus dnd5e status cover already inside baseAC (system.attributes.ac.cover). Never Pheeder's cover.
                   (Stored cards written before this change used the name statusBonus; still read.)
```

- **One engine:** `detected` and `ignored` come only from `calculateCover`. The context adds no geometry.
- **Override** is a GM ruling on the *physical* cover. Ignore-cover still applies, and the card explains it ("Three-Quarters Cover, ignored: …").
- **Refresh** (`refreshCoverContext`): targets follow the attack's current targets; overrides of still-targeted tokens are kept; automatic values are always recalculated. It reports `changed` so a message is updated only when something differs.
- **Security:** entries are whitelisted by `createEntry`/`sanitizeCoverContext`. Only the attacker and target token/actor UUIDs, levels, status bonus and override are stored, never blockers. Calculations use the acting user's knowledge (`visibility.js`): the using player at creation, the rolling user at attack. The GM's "Automatic" recalculates **as the card's author**, so a GM action cannot put hidden-creature cover on a player's card.
- **AC display:** the target AC is the context's own `baseAC`, never the usage card's *current* `flags.dnd5e.targets`. Under Midi-QOL those descriptors are the workflow's `targetDescriptors`, and the Midi adapter raises them to the effective AC. Re-reading them made the card count cover twice (AC 12 + 2 displayed as "14 → 16"; fixed). The starting AC comes from dnd5e's own usage descriptors. It is shown only where dnd5e's attack card would show it (`canSeeTargetAc`): to GMs, to everyone if dnd5e's `attackRollVisibility` is `all` (default `none`), and to the owner of the target. Otherwise only level and bonus are shown. dnd5e already stores descriptor ACs in every usage card's `flags.dnd5e.targets`; the Cover Context stores no AC.
- **Names:** target names follow the viewer's nameplate/hidden rules ("a creature" otherwise).

### Integrations

- **Native dnd5e** (`dnd5e-attack.js`, `dnd5e.preRollAttackV2`): always refreshes the context. Evaluation is described in *Native dnd5e attack evaluation* below.
- **Midi-QOL** (`midi-qol.js`): claims attack resolution, so the native adapter steps aside. At `preCheckHits` it refreshes the context of `workflow.itemCardUuid` for `workflow.targets` and awaits the card update, then applies each target's resolved **effective** cover to Midi's descriptors as before. Card, Midi and native all read the same context.
- **Damage:** nothing listens to damage rolls. Clicking Damage without Attack changes nothing.

## Native dnd5e attack evaluation

### dnd5e 5.3.3 attack lifecycle (source findings)

| Step | Where | Notes |
|---|---|---|
| Attack button / auto-trigger after use | `AttackActivity#_triggerSubsequentActions` → `rollAttack({event}, {}, {data: {"flags.dnd5e.originatingMessage": id}})`; button click → `rollAttack({event})` | The activity's own consumption (uses, slots) already happened in `Activity#use` |
| Roll message config | `rollAttack` | `data.flags.dnd5e = {...messageFlags, messageType: "roll", roll: {type: "attack"}}`. `messageFlags.targets = getTargetDescriptors()` for the targets **at roll time**: `[{name, img, uuid: actor UUID, ac}]`, one per actor (a Map), `ac = ac.value`, or `null` under a `coverTotal` status |
| `dnd5e.preRollAttack` / **`dnd5e.preRollAttackV2`**`(config, dialog, message)` | `BasicRoll.buildConfigure` (`Hooks.call`, synchronous) | Returning `false` makes `buildConfigure` return `[]`. `rollAttack` then `return null`s **before** ammunition, the `last` flag, `rollAttackV2`, or any message. No dice are rolled |
| Dialog → `dnd5e.postRollConfiguration` → evaluate | `buildConfigure` / `buildEvaluate` | Midi captures descriptors here (irrelevant natively) |
| Message | `buildPost` → `D20Roll.toMessage` | `originatingMessage` from `config.event`'s `[data-message-id]` if not given |
| `dnd5e.rollAttack` / **`dnd5e.rollAttackV2`**`(rolls, {subject, ammoUpdate})` | `rollAttack` | Then ammunition, then `dnd5e.postRollAttack(rolls, {subject})` |
| Hit/miss (1): targets tray | `ChatMessage5e#_enrichAttackTargets` | Tray built only if `isGM \|\| attackRollVisibility !== "none"`. Per descriptor `isMiss = !attackRoll.isCritical && ((attackRoll.total < ac) \|\| attackRoll.isFumble)`. AC blanked unless `isGM \|\| visibility === "all"`. `null` AC shows ∞ but counts as **hit** (`total < null` is false) |
| Hit/miss (2): the icon on the total | `rollAttack` line ~28466 → `rollConfig.target` → `BasicRoll.fromConfig` (`config.options.target ??= process.target`) → `D20Roll#isSuccess`/`isFailure` → `ChatMessage5e#_highlightCriticalSuccessFailure` (gates on the d20's mirrored `options.target`, line ~78991) | **Captured before `preRollAttackV2`**, and only when there is exactly one target. The tray is rendered collapsed, so this check/cross is the result a GM normally sees |
| Critical / fumble | `D20Roll#isCritical`/`isFumble` → `d20.isCriticalSuccess`/`isCriticalFailure` | `D20Die#total` (the **kept** die after `kh`/`kl`) vs `options.criticalSuccess` (activity `criticalThreshold`) / `criticalFailure` (1) |
| `attackRollVisibility` | world setting, default `"none"` | `all`: results and AC to everyone. `hideAC`: results, no AC. `none`: GM only |
| Damage | `DamageApplicationElement` | Uses `flags.dnd5e.targets` for membership only; hit/miss is display-only in 5.3.3 |

### Behavior (setting on, Midi-QOL not active)

On `preRollAttackV2`, after refreshing the Cover Context for the current targets (overrides kept, ignore-cover applied, no second calculation):

1. `planNativeAttack(resolved)`:
   - **no targets:** nothing (a normal roll);
   - **every target effective Total:** `return false` (cancel) plus a notification;
   - **otherwise:** the actor UUIDs whose strongest cover is Total are listed as blocked.
2. `applyCoverToAttackMessage` sets **both** result paths on this roll (never the usage card, which is a different
   message): each non-blocked descriptor of `message.data.flags.dnd5e.targets` gets `ac = reconcileTargetAC(...)`
   via `computeDescriptorAdjustment` (the rule shared with the card and Midi), and `config.target` gets the same
   effective AC whenever dnd5e would set one (exactly one, non-blocked target with a known AC). dnd5e then judges
   hit/miss itself in both places.

   > **Fixed defect:** originally only the descriptors were set. Because the targets tray is collapsed by default,
   > the visible result came from `options.target`, which dnd5e had already captured from the *uncovered* AC. An
   > AC 12 target with three-quarters cover showed `AC 12 → 17` on the card while a 16 still displayed as a hit.
3. Blocked descriptors keep their real AC. `flags.<module>.nativeAttack.blocked` lists them, and on render (`dnd5e.renderChatMessage`) their tray row becomes **Blocked by Total Cover**: no AC, a ban icon, `miss` styling. Because dnd5e builds the tray only for permitted viewers, this never shows more than dnd5e would.

`evaluateAttackAgainstTarget` is dnd5e's rule with total cover decided first (so a critical cannot pierce it). It gives HIT / MISS / BLOCKED_TOTAL_COVER / UNKNOWN and is used for tests and debug logging. dnd5e's own tray remains the display, so there is no second result card.

**Limitation:** dnd5e 5.3.3 has one roll per attack and no supported per-target exclusion. In a mixed attack, the total-cover target stays in the roll's `flags.dnd5e.targets` (for example, for the damage tray's "targeted" list), and "Blocked" is presentational. The user's targets are never changed.

**Never with Midi-QOL:** `nativeAttackActive` is false whenever Midi-QOL is active, whatever its Pheeder integration setting, because Midi copies these descriptors into its workflow. When the Midi integration is active it also claims attack resolution, so this adapter does not even refresh.
