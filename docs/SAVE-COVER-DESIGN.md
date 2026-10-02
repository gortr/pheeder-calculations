# Dexterity Save Cover Design (not yet implemented)

Status: design for review. Nothing here is implemented. Findings are from the installed **dnd5e 5.3.3** source (`systems/dnd5e/dnd5e.mjs`) and **Midi-QOL 13.0.65** (`midi-qol.js.map`). Line numbers refer to those files.

## The rule

Core rules (2014 and 2024): half cover gives **+2**, and three-quarters cover **+5**, to AC **and Dexterity saving throws**. For a Dex save the cover is measured from the effect's **point of origin**, not from the caster:

- Fireball explodes at a point. A goblin crouched behind a low wall between that point and itself gets +2 on its Dex save, even if the caster can see it clearly.
- An area spreads in straight lines from its point of origin. A creature with **total cover** from that point is not in the area at all, so it is **not affected**.
- A Dex save with no area (a single-target spell) is measured from the caster, like an attack.
- Cover-ignoring features (Sharpshooter, Spell Sniper) apply to **attack rolls only**. The attacker's `cover.ignore` therefore does not apply to saves. Some effects say the target "gains no benefit from cover" for the save (Sacred Flame); see *Open decisions*.

Cover helps the **creature making the save**, so everything is per saving creature and per save roll. As with attacks, nothing is written to actors and no statuses are applied.

## dnd5e 5.3.3 findings

### Save activity and its card

| Topic | Where | Finding |
|---|---|---|
| Save activity | `SaveActivity` (31356) | `save.ability` is a set (a save can offer several abilities), `save.dc.value`. `_usageChatButtons` adds one **"Dexterity Save DC 15"** button per ability (`data-action="rollSave"`, `data-ability`, `data-dc`), plus Damage |
| Who rolls | `SaveActivity.#rollSave` (31455) | Rolls for **`getSceneTargets()`**: the clicking user's **controlled** tokens (or their assigned character), **not** the card's targets. Each roll: `actor.rollSavingThrow({event, ability, target: dc}, {}, {data: {speaker}})`, with the token in `speaker` |
| Card targets | `Activity#messageFlags` | `flags.dnd5e.targets` = `getTargetDescriptors()` from the user's targets **at use**. With an area spell these are usually empty, because the template is placed after the card |
| Damage on save | `SaveActivity#rollDamage`, `ChatMessage5e` (69571) | `flags.dnd5e.roll.damageOnSave` ("half" / "none") is a **display label only**. dnd5e never connects save results to damage application |

### Templates

| Topic | Where | Finding |
|---|---|---|
| Use order | `Activity#use` (16822) | consumption → **`_createUsageMessage` (card created)** → `_finalizeUsage` (**template placed**, if the use dialog's "place template" is checked) → **`dnd5e.postUseActivity(activity, usageConfig, results)`** with `results.message` **and** `results.templates` |
| Later placement | `_usageChatButtons` (17379), action `placeTemplate` (17669) | The card's **Place Template** button places it after the fact. No hook links that template to the card |
| Template data | `AbilityTemplate.fromActivity` (16218) | `flags.dnd5e = {origin: activity.uuid, item: item.uuid, dimensions, spellLevel}`. **No message ID.** `target.count` can place several templates. Hooks: `dnd5e.preCreateActivityTemplate`, `dnd5e.createActivityTemplate` (preview objects, before placement) |
| Auto-targeting | — | **None.** dnd5e never targets the tokens inside a template; users target or select them by hand. (Midi-QOL does, with its *Auto Target on Template Draw* setting.) |

Area types (`CONFIG.DND5E.areaTargetTypes`) and the Foundry shape each one uses:

| dnd5e area | Template shape | Document `x, y` is |
|---|---|---|
| sphere, cylinder, circle | `circle` | the center |
| radius (2024 **Emanation**) | `circle`, `adjustedSize` (grows with the creature's size) | the center of the emanating creature |
| cone | `cone` | the apex |
| line, wall | `ray` | the start of the line |
| cube | `rect` with *Grid-Aligned Square Templates* on; otherwise a `ray` with `width = size` | `rect`: a **corner**. `ray`: the middle of one face |
| square | `rect` | a corner |

### The saving throw roll

| Topic | Where | Finding |
|---|---|---|
| Entry | `Actor5e#rollSavingThrow` (37440) → `#rollD20Test("save")` | `hookNames = ["SavingThrow", "d20Test"]`, then `BasicRoll.buildConfigure` → **`dnd5e.preRollSavingThrowV2(config, dialog, message)`**, synchronous, before the dialog and dice. Returning `false` cancels the roll (same mechanism as attacks) |
| Existing cover term | `#rollD20Test` | The roll parts already include **`@cover`** for Dex saves: `cover: system.attributes.ac.cover`, which is dnd5e's status cover (`Actor5e#coverBonus`, 36100: `coverHalf` → 2, `coverThreeQuarters` → 5). `constructParts` keeps a value of 0 and skips only null |
| Roll config at hook time | `config.rolls[0] = {parts, data, options}` | Plain config objects (Roll instances are built after the hook), so `data.cover` can still be changed |
| Success/failure | `config.target` = the DC → `roll.options.target` | `D20Roll#isSuccess` and the check/cross on the save card use the total, so a changed `@cover` term is judged automatically |
| Card link | `BasicRoll.buildPost` | `originatingMessage` from `config.event`'s `[data-message-id]`, as for attacks. `#rollSave` passes the click event |
| Other callers | sheet, `[[/save]]` enrichers, death saves (`hookNames` starts with `deathSave`, no ability) | No card, or not Dex: ignored |

**Status cover is already counted.** A creature with dnd5e's Half Cover status already gets `@cover = 2`. Pheeder must **raise** that term to the stronger of the two, never add a second term: the same "stronger applies, no double counting" rule as AC (`reconcileTargetAC`).

## Midi-QOL 13.0.65 findings

- Saves are rolled through dnd5e's own `actor.rollSavingThrow` (`Workflow.ts` ~5867, `GMAction.ts` 971/983, sometimes on another client through Midi's socket), so **`dnd5e.preRollSavingThrowV2` fires under Midi too**. `config.midiOptions.itemCardUuid` is the **usage card**, which is where the Cover Context lives.
- Midi's own save cover is `Workflow#calculateCoverSaveBonus` (5348), a protected method with **no hook**. Its origin is `workflowOptions.coverOrigin`, else the template center (a `rect` is shifted to its center), else the caster. It uses the hard-coded provider list. With *Calculate Cover: None* the provider bonus is 0 and the method returns `max(0 − status, 0) = 0`, so nothing is added on top of a cover term already in the roll. **Pheeder's raised `@cover` term would be the only cover, with no double counting**, while Midi judges success from the roll total.
- `processTargetSaveResult` (6065) treats provider **total** cover as an automatic **save success** (half damage under "half on save"), not as "not affected". With Pheeder as the source, Midi never sees total cover from Pheeder. In practice Midi's *Auto Target on Template Draw: walls block* already leaves out creatures behind walls. That is the recommended Midi setup.

## Proposed design

### 1. Cover engine: cover from a point

Add `calculateCoverFromPoint(origin, target, {user})` beside `calculateCover`, reusing the same rules and blockers:

- **Origins:** the single point (no attacker token, no Center/Corner mode). **Target cells:** unchanged (every occupied cell, inset corners).
- **Blockers:** unchanged walls, tiles, creatures, eligibility, size rule and visibility. Existing rules already cover the edge cases: a token containing an end of a line is ignored (the caster of a cone or emanation stands on the origin), and a tile containing the origin is ignored (a Fireball bursting inside brush).
- **Ignore-cover:** none (0). Attack-only features do not apply to saves.
- **Result:** the same `CoverResult` shape, so debug drawing, diagnostics and hidden-creature masking work unchanged. API: `api.cover.calculateFromPoint(point, target, options)`.

**Point of origin per shape** (pure function, unit tested):

| Shape | Origin |
|---|---|
| circle (sphere, cylinder, circle) | the template center |
| circle, emanation (`radius`) | the template center, which is the emanating creature's center. That creature is excluded as a blocker because its token contains the origin |
| cone | the apex (`x, y`) |
| ray (line, wall) | the start (`x, y`) |
| ray-mode cube | `x, y`, which is already the middle of a face (rules-accurate) |
| rect (grid-aligned cube, square) | see *Open decisions* (face toward the caster vs. center) |
| no template (single-target save) | the caster's token, using the token-to-token engine (center/corner mode as for attacks) |

### 2. Save Cover Context on the usage card

Extend the Cover Context (`flags.pheeder-calculations.coverContext`) with a kind and an origin. Version 2; stored version-1 contexts read as `kind: "attack"`.

```text
{ version: 2, kind: "save", activityUuid, ability: "dex",
  origin: { type: "template", templateUuids: [...] } | { type: "token", tokenUuid },
  targets: [{ targetTokenUuid, targetActorUuid, detected, existingCoverBonus, override }] }

resolve: basis = override ?? detected   (no ignore-cover)
         level  = basis
         save bonus = max(pheederBonus(level) − existingCoverBonus, 0) added to dnd5e's @cover
         total  → "not affected"
```

Same principles as the attack context: one engine, no blocker identities in flags, GM overrides kept on refresh, written only by the owner of the card.

**When it is written:**

| Moment | Hook | Action |
|---|---|---|
| Use | `dnd5e.preCreateUsageMessage` | Save activity whose `save.ability` includes `dex`: create the context. Origin = the caster token until a template exists. Entries for the user's targets, if any |
| Template placed during use | `dnd5e.postUseActivity` (`results.message`, `results.templates`) | Link the template UUIDs, set the origin, and recalculate for the current targets. This is the exact pairing, with no guessing |
| Template placed later from the card | click listener on the card's **Place Template** button records a pending card, then `createMeasuredTemplate` with `flags.dnd5e.origin === activityUuid` from this user completes the link | Same as above |
| Template moved | `updateMeasuredTemplate` of a linked template, on the card owner's client | Recalculate automatic values (overrides kept) |
| Save rolled | `dnd5e.preRollSavingThrowV2` | See section 3 |

### 3. Applying cover to the save roll

On `dnd5e.preRollSavingThrowV2(config, dialog, message)`, when `config.ability === "dex"` and the hook names are not a death save:

1. **Find the card:** `config.event` → `[data-message-id]`, else `message.data.flags.dnd5e.originatingMessage`, else `config.midiOptions.itemCardUuid` (Midi). No card, or no save context, means do nothing (sheet rolls, `[[/save]]` links).
2. **Find the saving token:** `message.data.speaker` (scene and token). `#rollSave` sets this for each controlled token.
3. **Level:** the context entry for that token (override or automatic). If the token is not on the card (it was selected, not targeted), calculate it now from the context's origin and add it to the card. The calculation runs on the rolling user's client with that user's knowledge (`visibility.js`), as attacks do.
4. **Apply:** `config.rolls[0].data.cover = max(existing @cover, Pheeder bonus)`, adding `@cover` to the parts if it is missing. The roll tooltip then shows one "cover" term, the success/failure icon judges against the DC automatically, and Midi reads the same total.
5. **Total cover from the origin:** see *Open decisions*. Recommended: cancel that creature's save (`return false`) with a notification ("Goblin has Total Cover from the point of origin and is not affected"), and show **Not affected** on the card row.

Never changed: the DC, the actor, statuses, damage rolls, and the targets list. Errors are logged and the save continues without Pheeder cover.

### 4. Card display

The same section as attack cards, above the buttons. For a save context, each row reads, for example, *Goblin · Half Cover · +2 Dex save*, or *Goblin · Total Cover · Not affected*. There is no AC line. Rows are the caster's targets at template placement, plus any creature that has rolled its save. GM overrides work exactly as on attack cards. A small note shows the origin ("from the template's point of origin" / "from the caster").

### 5. Settings

| Setting | Scope | Default | Notes |
|---|---|---|---|
| Show Cover on Save Cards | world | on | Or rename the existing *Show Cover on Attack Cards* to *Show Cover on Activity Cards* |
| Native Dexterity Save Cover | world | on? | Without Midi: apply the bonus to Dex save rolls and handle total cover. Off: display only. Ask before choosing the default, given the native attack setting's default-off confusion |
| Midi-QOL Integration (existing) | world | on | Also covers saves through the same hook, when Midi's Calculate Cover is None |

### 6. Midi-QOL path

- Requires Midi's *Calculate Cover: None* (the existing conflict check also applies to saves).
- The same `preRollSavingThrowV2` handler applies the bonus, found through `midiOptions.itemCardUuid`.
- Template link: Midi calls dnd5e's `use`, so `postUseActivity` still pairs card and template. Fallback: Midi's `workflow.template`.
- Total cover: Midi's auto-targeting (walls block) normally keeps such creatures out. If one is targeted anyway, Pheeder can only add +5, not make Midi treat it as "not affected". Document this as a limitation.
- Midi rolls saves on whichever client it chooses (the player's or the GM's), and that client's knowledge applies.

## Delivery phases

1. **Engine:** `calculateCoverFromPoint`, origin-per-shape function, unit tests (shapes, single origin, caster on the origin, tile at the origin, size rule).
2. **Native save roll:** `preRollSavingThrowV2` handler, `@cover` reconciliation, the total-cover decision, unit tests for the pure parts (bonus reconciliation, plan).
3. **Save Cover Context and card:** context v2, template linking (use, later placement, moves), card rows and GM override.
4. **Midi-QOL:** the same handler through `itemCardUuid`, conflict check, Midi limitation notes.
5. **Docs and manual tests:** README, COVER-DESIGN (replace *Dexterity saves (deferred)*), ARCHITECTURE hooks and flags, TESTING cases S1…, CHANGELOG.

## Open decisions (for the user)

1. **Total cover from the point of origin.** Recommended: cancel that creature's save with a notification, and show *Not affected* on the card. Alternative: let the roll happen and only label it.
2. **Cube and square origin (`rect` templates).** The rules put a cube's point of origin on a face. Recommended: the middle of the face nearest the caster (ray-mode cubes already are). Alternative: the cube's center, as Midi does.
3. **"No benefit from cover" saves** (Sacred Flame). Recommended: an item-level *Ignores Cover* checkbox for its saves, stored as a flag on the item (an activity-sheet field is more work).
4. **Several templates** (`target.count > 1`). Recommended: use the template whose area contains the creature. If it is in several, use the one giving the least cover (the creature is hit by each effect).
5. **Native Dexterity Save Cover default:** on or off.
6. **Card rows:** targets at template placement, plus creatures as they roll. Alternatively Pheeder could target the tokens inside the template itself, which dnd5e does not do. Recommended: no, leave targeting to users (and Midi).
