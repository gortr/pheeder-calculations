import { test } from "node:test";
import assert from "node:assert/strict";
import {
  canSeeTargetAc, COVER_SOURCES, createCoverContext, createEntry, presentEntry, refreshCoverContext, resolveCoverContext, resolveEntry,
  sameCoverContext, sanitizeCoverContext, setEntryOverride
} from "../scripts/cover/cover-context.js";
import { COVER } from "../scripts/cover/rules.js";
import { computeDescriptorAdjustment, reconcileTargetAC } from "../scripts/cover/provider.js";
import { hasMidiWallsBlockRange } from "../scripts/integrations/midi-qol-rules.js";

const BONUSES = { half: 2, threeQuarters: 5 };
const GOBLIN = "Scene.s.Token.goblin";
const ORC = "Scene.s.Token.orc";
const TROLL = "Scene.s.Token.troll";

const entry = (targetTokenUuid, detected, o = {}) => ({
  targetTokenUuid, targetActorUuid: `${targetTokenUuid}.Actor.a`, detected, ignored: 0, baseAC: null,
  existingCoverBonus: 0, ...o
});
const context = entries => createCoverContext({
  activityUuid: "Actor.x.Item.bow.Activity.atk", attackerTokenUuid: "Scene.s.Token.archer", entries
});

/* -------------------------------------------- */
/*  Creation & sanitization                     */
/* -------------------------------------------- */

test("context creation keeps token identity and automatic levels", () => {
  const c = context([entry(GOBLIN, COVER.HALF)]);
  assert.equal(c.version, 1);
  assert.equal(c.attackerTokenUuid, "Scene.s.Token.archer");
  assert.deepEqual(c.targets[0], {
    targetTokenUuid: GOBLIN, targetActorUuid: `${GOBLIN}.Actor.a`, detected: COVER.HALF, ignored: 0,
    baseAC: null, existingCoverBonus: 0, override: null
  });
});

test("sanitization drops unknown fields such as blocker identities", () => {
  const dirty = {
    activityUuid: "a", attackerTokenUuid: "b", secret: "Hidden Assassin",
    targets: [{ ...entry(GOBLIN, 1), blockers: [{ id: "assassin", name: "Hidden Assassin" }], rays: [1, 2] }, { junk: 1 }]
  };
  const clean = sanitizeCoverContext(dirty);
  const text = JSON.stringify(clean);
  assert.ok(!text.includes("Assassin") && !text.includes("assassin") && !text.includes("rays"));
  assert.equal(clean.targets.length, 1);
  assert.equal(sanitizeCoverContext(null), null);
  assert.equal(sanitizeCoverContext({ targets: "nope" }), null);
});

test("invalid stored levels are normalized", () => {
  const e = createEntry({ targetTokenUuid: GOBLIN, detected: 9, ignored: "x", override: 7 });
  assert.equal(e.detected, COVER.NONE);
  assert.equal(e.ignored, COVER.NONE);
  assert.equal(e.override, null);
});

/* -------------------------------------------- */
/*  Resolution: override → ignore → effective   */
/* -------------------------------------------- */

test("automatic detected level is used without an override", () => {
  const r = resolveEntry(createEntry(entry(GOBLIN, COVER.HALF)), BONUSES);
  assert.equal(r.source, COVER_SOURCES.AUTOMATIC);
  assert.equal(r.level, COVER.HALF);
  assert.equal(r.pheederCoverBonus, 2);
});

test("GM override takes precedence over automatic detection", () => {
  const { context: c } = setEntryOverride(context([entry(GOBLIN, COVER.HALF)]), GOBLIN, COVER.THREE_QUARTERS);
  const r = resolveCoverContext(c, BONUSES).get(GOBLIN);
  assert.equal(r.source, COVER_SOURCES.OVERRIDE);
  assert.equal(r.detected, COVER.HALF);
  assert.equal(r.basis, COVER.THREE_QUARTERS);
  assert.equal(r.level, COVER.THREE_QUARTERS);
  assert.equal(r.pheederCoverBonus, 5);
});

test("ignore-cover is applied AFTER the override", () => {
  // Override Three-Quarters; attacker ignores up to Three-Quarters → effective None.
  const c = context([entry(GOBLIN, COVER.HALF, { ignored: COVER.THREE_QUARTERS })]);
  const r = resolveEntry(setEntryOverride(c, GOBLIN, COVER.THREE_QUARTERS).context.targets[0], BONUSES);
  assert.equal(r.basis, COVER.THREE_QUARTERS);
  assert.equal(r.level, COVER.NONE);
  assert.equal(r.ignoreApplied, true);
  // Override Total; ignoring up to Three-Quarters leaves Total.
  const t = resolveEntry(setEntryOverride(c, GOBLIN, COVER.TOTAL).context.targets[0], BONUSES);
  assert.equal(t.level, COVER.TOTAL);
  assert.equal(t.pheederCoverBonus, Infinity);
});

test("reset to automatic clears the override", () => {
  const c = context([entry(GOBLIN, COVER.HALF)]);
  const overridden = setEntryOverride(c, GOBLIN, COVER.TOTAL).context;
  const reset = setEntryOverride(overridden, GOBLIN, null);
  assert.equal(reset.context.targets[0].override, null);
  assert.equal(reset.changed, true);
  assert.equal(resolveEntry(reset.context.targets[0], BONUSES).level, COVER.HALF);
});

test("status cover: only the excess over existing cover is added", () => {
  const r = resolveEntry(createEntry(entry(GOBLIN, COVER.THREE_QUARTERS, { existingCoverBonus: 2 })), BONUSES);
  assert.equal(r.pheederCoverBonus, 5);
  assert.equal(r.additionalCoverBonus, 3);
  assert.equal(resolveEntry(createEntry(entry(GOBLIN, COVER.HALF, { existingCoverBonus: 5 })), BONUSES)
    .additionalCoverBonus, 0);
});

test("legacy stored statusBonus is read as existingCoverBonus", () => {
  const e = createEntry({ targetTokenUuid: GOBLIN, detected: 1, statusBonus: 2 });
  assert.equal(e.existingCoverBonus, 2);
  assert.ok(!("statusBonus" in e));
});

/* -------------------------------------------- */
/*  Multiple targets                            */
/* -------------------------------------------- */

test("per-target independence of levels and overrides", () => {
  const c = context([entry(GOBLIN, COVER.NONE), entry(ORC, COVER.HALF), entry(TROLL, COVER.THREE_QUARTERS)]);
  const { context: o } = setEntryOverride(c, ORC, COVER.TOTAL);
  const r = resolveCoverContext(o, BONUSES);
  assert.deepEqual([GOBLIN, ORC, TROLL].map(u => r.get(u).level), [COVER.NONE, COVER.TOTAL, COVER.THREE_QUARTERS]);
  assert.deepEqual([GOBLIN, ORC, TROLL].map(u => r.get(u).override), [null, COVER.TOTAL, null]);
});

test("two tokens of the same linked actor keep separate entries (token-keyed)", () => {
  const shared = "Actor.linkedWolf";
  const c = context([
    entry("Scene.s.Token.wolf1", COVER.NONE, { targetActorUuid: shared }),
    entry("Scene.s.Token.wolf2", COVER.HALF, { targetActorUuid: shared })
  ]);
  const r = resolveCoverContext(c, BONUSES);
  assert.equal(r.size, 2);
  assert.equal(r.get("Scene.s.Token.wolf1").level, COVER.NONE);
  assert.equal(r.get("Scene.s.Token.wolf2").level, COVER.HALF);
});

/* -------------------------------------------- */
/*  Refresh / staleness                         */
/* -------------------------------------------- */

test("refresh recalculates automatic cover (target moved out of cover)", () => {
  const c = context([entry(GOBLIN, COVER.HALF)]);
  const { context: next, changed } = refreshCoverContext(c, { entries: [entry(GOBLIN, COVER.NONE)] });
  assert.equal(changed, true);
  assert.equal(resolveEntry(next.targets[0], BONUSES).level, COVER.NONE);
});

test("refresh keeps a GM override even if geometry changed", () => {
  const c = setEntryOverride(context([entry(GOBLIN, COVER.HALF)]), GOBLIN, COVER.THREE_QUARTERS).context;
  const { context: next } = refreshCoverContext(c, { entries: [entry(GOBLIN, COVER.NONE)] });
  const r = resolveEntry(next.targets[0], BONUSES);
  assert.equal(r.detected, COVER.NONE);
  assert.equal(r.level, COVER.THREE_QUARTERS);
  assert.equal(r.source, COVER_SOURCES.OVERRIDE);
});

test("refresh with identical results reports no change (no update loop)", () => {
  const c = context([entry(GOBLIN, COVER.HALF), entry(ORC, COVER.NONE)]);
  const { changed } = refreshCoverContext(c, { entries: [entry(GOBLIN, COVER.HALF), entry(ORC, COVER.NONE)] });
  assert.equal(changed, false);
});

test("refresh follows the attack's targets: new targets added, untargeted dropped", () => {
  const c = setEntryOverride(context([entry(GOBLIN, COVER.HALF), entry(ORC, COVER.NONE)]), ORC, COVER.TOTAL).context;
  const { context: next } = refreshCoverContext(c, { entries: [entry(ORC, COVER.NONE), entry(TROLL, COVER.HALF)] });
  assert.deepEqual(next.targets.map(t => t.targetTokenUuid), [ORC, TROLL]);
  assert.equal(next.targets[0].override, COVER.TOTAL);
  assert.equal(next.targets[1].override, null);
});

test("refresh creates a context when the card had none (used without a target)", () => {
  const { context: next, changed } = refreshCoverContext(null, {
    attackerTokenUuid: "Scene.s.Token.archer", activityUuid: "act", entries: [entry(GOBLIN, COVER.HALF)]
  });
  assert.equal(changed, true);
  assert.equal(next.targets.length, 1);
  assert.equal(next.attackerTokenUuid, "Scene.s.Token.archer");
});

test("no mutation: card and integration resolutions never change the stored context", () => {
  const c = setEntryOverride(context([entry(GOBLIN, COVER.HALF)]), GOBLIN, COVER.THREE_QUARTERS).context;
  const snapshot = JSON.stringify(c);
  const r1 = resolveCoverContext(c, BONUSES);  // card rendering
  const r2 = resolveCoverContext(c, BONUSES);  // Midi / native adapter
  r1.get(GOBLIN).level = 99;
  assert.equal(JSON.stringify(c), snapshot);
  assert.equal(r2.get(GOBLIN).level, COVER.THREE_QUARTERS);
  refreshCoverContext(c, { entries: [entry(GOBLIN, COVER.NONE)] });
  setEntryOverride(c, GOBLIN, null);
  assert.equal(JSON.stringify(c), snapshot);
  assert.ok(sameCoverContext(c, JSON.parse(snapshot)));
});

/* -------------------------------------------- */
/*  Presentation & AC visibility                */
/* -------------------------------------------- */

const present = (lvl, opts = {}, e = {}) =>
  presentEntry(resolveEntry(createEntry(entry(GOBLIN, lvl, { baseAC: opts.baseAC ?? null, ...e })), BONUSES),
    { showNone: true, showAc: false, ...opts });

test("no-cover presentation follows the Show No Cover setting", () => {
  assert.equal(present(COVER.NONE).level, COVER.NONE);
  assert.equal(present(COVER.NONE).bonusText, null);
  assert.equal(present(COVER.NONE, { showNone: false }), null);
  // Still shown when cover was ignored, so the reduction is understandable.
  assert.notEqual(present(COVER.HALF, { showNone: false }, { ignored: COVER.HALF }), null);
});

test("bonus text for half, three-quarters; none for total", () => {
  assert.equal(present(COVER.HALF).bonusText, "+2");
  assert.equal(present(COVER.THREE_QUARTERS).bonusText, "+5");
  const total = present(COVER.TOTAL);
  assert.equal(total.total, true);
  assert.equal(total.bonusText, null);
});

test("AC is only presented when the viewer may see it", () => {
  assert.equal(present(COVER.HALF, { showAc: false, baseAC: 15 }).ac, null);
  assert.deepEqual(present(COVER.HALF, { showAc: true, baseAC: 15 }).ac, { base: 15, effective: 17 });
  assert.deepEqual(present(COVER.TOTAL, { showAc: true, baseAC: 15 }).ac, { base: 15, effective: null });
  // Status half already inside AC 17; Pheeder three-quarters adds 3 → 20.
  assert.deepEqual(present(COVER.THREE_QUARTERS, { showAc: true, baseAC: 17 }, { existingCoverBonus: 2 }).ac,
    { base: 17, effective: 20 });
  assert.equal(present(COVER.HALF, { showAc: true }).ac, null);
});

test("AC visibility mirrors dnd5e's attackRollVisibility rule", () => {
  assert.equal(canSeeTargetAc({ isGM: true, attackRollVisibility: "none", ownsTarget: false }), true);
  assert.equal(canSeeTargetAc({ isGM: false, attackRollVisibility: "none", ownsTarget: false }), false);
  assert.equal(canSeeTargetAc({ isGM: false, attackRollVisibility: "hideAC", ownsTarget: false }), false);
  assert.equal(canSeeTargetAc({ isGM: false, attackRollVisibility: "all", ownsTarget: false }), true);
  assert.equal(canSeeTargetAc({ isGM: false, attackRollVisibility: "none", ownsTarget: true }), true);
});

test("presentation carries no identities", () => {
  const p = present(COVER.HALF, { showAc: true, baseAc: 15 });
  assert.deepEqual(Object.keys(p).sort(),
    ["ac", "basis", "bonusText", "detected", "ignoreApplied", "level", "overridden", "total", "totalCoverState"]);
});

/* -------------------------------------------- */
/*  Integration consistency                     */
/* -------------------------------------------- */

test("card and descriptor adjustment agree on the effective AC", () => {
  const r = resolveEntry(createEntry(entry(GOBLIN, COVER.THREE_QUARTERS, { baseAC: 17, existingCoverBonus: 2 })),
    BONUSES);
  const card = presentEntry(r, { showNone: true, showAc: true });
  const adj = computeDescriptorAdjustment({ descriptorAc: 17, statusCoverBonus: 2, hasStatusTotal: false,
    providerBonus: r.pheederCoverBonus });
  assert.equal(card.ac.effective, adj.ac);
});

/* -------------------------------------------- */
/*  Initial card construction (AC display bug)  */
/* -------------------------------------------- */

/** Build the card display exactly as creation does: entry from dnd5e's descriptor AC, then resolve + present. */
function initialCard({ nativeAC, existing = 0, detected }) {
  const c = context([entry(GOBLIN, detected, { baseAC: nativeAC, existingCoverBonus: existing })]);
  const resolved = resolveCoverContext(c, BONUSES).get(GOBLIN);
  return { c, resolved, display: presentEntry(resolved, { showNone: true, showAc: true }) };
}

test("Initial Card Test A: native 12, no existing cover, Half → 12 → 14", () => {
  const { resolved, display } = initialCard({ nativeAC: 12, detected: COVER.HALF });
  assert.equal(resolved.baseAC, 12);
  assert.equal(resolved.existingCoverBonus, 0);
  assert.equal(resolved.pheederCoverBonus, 2);
  assert.equal(resolved.additionalCoverBonus, 2);
  assert.deepEqual(display.ac, { base: 12, effective: 14 });
  assert.equal(display.bonusText, "+2");
});

test("Initial Card Test B: native 12, Three-Quarters → 12 → 17", () => {
  assert.deepEqual(initialCard({ nativeAC: 12, detected: COVER.THREE_QUARTERS }).display.ac, { base: 12, effective: 17 });
});

test("Existing Status Test: native 14 (Half status), Pheeder Half → 14, additional 0", () => {
  const { resolved, display } = initialCard({ nativeAC: 14, existing: 2, detected: COVER.HALF });
  assert.equal(resolved.additionalCoverBonus, 0);
  assert.equal(resolved.effectiveAC, 14);
  assert.deepEqual(display.ac, { base: 14, effective: 14 });
});

test("Stronger Pheeder Test: native 14 (Half status), Pheeder Three-Quarters → additional 3, 17", () => {
  const { resolved } = initialCard({ nativeAC: 14, existing: 2, detected: COVER.THREE_QUARTERS });
  assert.equal(resolved.additionalCoverBonus, 3);
  assert.equal(resolved.effectiveAC, 17);
});

test("reconcileTargetAC is the single shared rule", () => {
  assert.deepEqual(reconcileTargetAC({ baseAC: 12, existingCoverBonus: 0, pheederCoverBonus: 2 }),
    { additionalCoverBonus: 2, effectiveAC: 14 });
  assert.deepEqual(reconcileTargetAC({ baseAC: 14, existingCoverBonus: 2, pheederCoverBonus: 2 }),
    { additionalCoverBonus: 0, effectiveAC: 14 });
  assert.deepEqual(reconcileTargetAC({ baseAC: 14, existingCoverBonus: 2, pheederCoverBonus: 5 }),
    { additionalCoverBonus: 3, effectiveAC: 17 });
  assert.deepEqual(reconcileTargetAC({ baseAC: 12, existingCoverBonus: 0, pheederCoverBonus: Infinity }),
    { additionalCoverBonus: Infinity, effectiveAC: Infinity });
  assert.deepEqual(reconcileTargetAC({ baseAC: null, existingCoverBonus: 0, pheederCoverBonus: 2 }),
    { additionalCoverBonus: 2, effectiveAC: null });
});

test("Live regression: Goblin Minion AC 12, Half. Card is 12 → 14, never 14 → 16", () => {
  // 1. Usage card created: dnd5e/Midi descriptor AC is 12.
  const usageCardDescriptors = [{ uuid: `${GOBLIN}.Actor.a`, name: "Goblin Minion", ac: 12 }];
  const { c, display } = initialCard({ nativeAC: usageCardDescriptors[0].ac, detected: COVER.HALF });
  assert.deepEqual(display.ac, { base: 12, effective: 14 });

  // 2. Midi's adapter raises the SAME usage-card descriptor to the effective AC (its workflow descriptors are the
  //    card's flags.dnd5e.targets). This is the value that used to be re-read as the "base" AC.
  const midi = computeDescriptorAdjustment({ descriptorAc: usageCardDescriptors[0].ac, statusCoverBonus: 0,
    hasStatusTotal: false, providerBonus: 2 });
  usageCardDescriptors[0].ac = midi.ac;
  assert.equal(usageCardDescriptors[0].ac, 14); // Midi evaluates 14. Mechanically correct.

  // 3. The card re-renders. Its AC comes from the context, not from the mutated descriptor.
  const rerender = presentEntry(resolveCoverContext(c, BONUSES).get(GOBLIN), { showNone: true, showAc: true });
  assert.deepEqual(rerender.ac, { base: 12, effective: 14 });
  assert.notDeepEqual(rerender.ac, { base: 14, effective: 16 });

  // 4. Attack-time refresh re-captures dnd5e's AC for the attack (the actor's AC, still 12), not the descriptor.
  const { context: refreshed } = refreshCoverContext(c, { entries: [entry(GOBLIN, COVER.HALF, { baseAC: 12 })] });
  const afterAttack = presentEntry(resolveCoverContext(refreshed, BONUSES).get(GOBLIN), { showNone: true, showAc: true });
  assert.deepEqual(afterAttack.ac, { base: 12, effective: 14 });
});

test("Midi 'Walls block ranged attacks' recommendation", () => {
  assert.equal(hasMidiWallsBlockRange("none"), false);
  assert.equal(hasMidiWallsBlockRange("center"), true);
  assert.equal(hasMidiWallsBlockRange(undefined), false);
});
