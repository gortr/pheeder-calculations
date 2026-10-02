import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyCoverToAttackMessage, ATTACK_RESULT as R, evaluateAttackAgainstTarget, nativeAttackActive, planNativeAttack,
  targetResultView
} from "../scripts/integrations/dnd5e-attack-rules.js";
import { createCoverContext, presentEntry, resolveCoverContext, setEntryOverride } from "../scripts/cover/cover-context.js";
import { COVER } from "../scripts/cover/rules.js";

const BONUSES = { half: 2, threeQuarters: 5 };
const T = (id) => `Scene.s.Token.${id}`;

/** Build and resolve a context exactly like the adapter does before a roll. */
function resolve(targets, overrides = {}) {
  let c = createCoverContext({
    activityUuid: "act", attackerTokenUuid: T("archer"),
    entries: targets.map(t => ({ targetTokenUuid: T(t.id), targetActorUuid: `Actor.${t.id}`, detected: t.detected,
      ignored: t.ignored ?? 0, baseAC: t.baseAC ?? 12, existingCoverBonus: t.existing ?? 0 }))
  });
  for ( const [id, level] of Object.entries(overrides) ) c = setEntryOverride(c, T(id), level).context;
  return resolveCoverContext(c, BONUSES);
}
const one = (target, overrides) => resolve([{ id: "goblin", ...target }], overrides).get(T("goblin"));
const judge = (r, total, crit = {}) => evaluateAttackAgainstTarget({
  level: r.level, effectiveAC: r.effectiveAC, total, isCritical: !!crit.isCritical, isFumble: !!crit.isFumble
});

test("N1 no cover: AC 12, roll 12 → HIT", () => {
  const r = one({ detected: COVER.NONE });
  assert.equal(r.effectiveAC, 12);
  assert.equal(judge(r, 12), R.HIT);
  assert.equal(judge(r, 11), R.MISS);
});

test("N2 half: 12 → 14; 13 misses, 14 hits", () => {
  const r = one({ detected: COVER.HALF });
  assert.equal(r.effectiveAC, 14);
  assert.equal(judge(r, 13), R.MISS);
  assert.equal(judge(r, 14), R.HIT);
});

test("N3 three-quarters: 12 → 17; 16 misses, 17 hits", () => {
  const r = one({ detected: COVER.THREE_QUARTERS });
  assert.equal(r.effectiveAC, 17);
  assert.equal(judge(r, 16), R.MISS);
  assert.equal(judge(r, 17), R.HIT);
});

test("N4 total cover: BLOCKED regardless of total", () => {
  const r = one({ detected: COVER.TOTAL });
  for ( const total of [1, 14, 40, 999] ) assert.equal(judge(r, total), R.BLOCKED_TOTAL_COVER);
});

test("N5 natural 20: hit through cover, but never through total cover", () => {
  assert.equal(judge(one({ detected: COVER.THREE_QUARTERS }), 9, { isCritical: true }), R.HIT);
  assert.equal(judge(one({ detected: COVER.TOTAL }), 30, { isCritical: true }), R.BLOCKED_TOTAL_COVER);
});

test("N6 natural 1: miss even if the total would beat the AC", () => {
  assert.equal(judge(one({ detected: COVER.NONE }), 25, { isFumble: true }), R.MISS);
});

test("AC 14: 13 → MISS, 14 → HIT (explicit threshold check)", () => {
  const r = one({ detected: COVER.NONE, baseAC: 14 });
  assert.equal(judge(r, 13), R.MISS);
  assert.equal(judge(r, 14), R.HIT);
});

test("N7 existing dnd5e half status: no double count", () => {
  const half = one({ detected: COVER.HALF, baseAC: 14, existing: 2 });
  assert.equal(half.effectiveAC, 14);
  assert.equal(judge(half, 14), R.HIT);
  const threeQ = one({ detected: COVER.THREE_QUARTERS, baseAC: 14, existing: 2 });
  assert.equal(threeQ.effectiveAC, 17);
  assert.equal(judge(threeQ, 16), R.MISS);
});

test("N8 ignore half: detected half, effective none, base AC used", () => {
  const r = one({ detected: COVER.HALF, ignored: COVER.HALF });
  assert.equal(r.level, COVER.NONE);
  assert.equal(r.effectiveAC, 12);
  assert.equal(judge(r, 12), R.HIT);
});

test("N9 GM override: automatic half, override three-quarters → +5", () => {
  const r = one({ detected: COVER.HALF }, { goblin: COVER.THREE_QUARTERS });
  assert.equal(r.effectiveAC, 17);
  assert.equal(judge(r, 16), R.MISS);
});

test("N10 total override: attack blocked (single target cancels)", () => {
  const map = resolve([{ id: "goblin", detected: COVER.NONE }], { goblin: COVER.TOTAL });
  assert.equal(judge(map.get(T("goblin")), 20, { isCritical: true }), R.BLOCKED_TOTAL_COVER);
  assert.equal(planNativeAttack([...map.values()]).cancel, true);
});

test("N11 override total but attacker ignores total: effective none, not blocked", () => {
  const map = resolve([{ id: "goblin", detected: COVER.HALF, ignored: COVER.TOTAL }], { goblin: COVER.TOTAL });
  const r = map.get(T("goblin"));
  assert.equal(r.level, COVER.NONE);
  assert.equal(judge(r, 12), R.HIT);
  assert.equal(planNativeAttack([...map.values()]).cancel, false);
});

test("N12 multiple targets: none / half / total are independent", () => {
  const map = resolve([
    { id: "a", detected: COVER.NONE }, { id: "b", detected: COVER.HALF }, { id: "c", detected: COVER.TOTAL }
  ]);
  assert.deepEqual(["a", "b", "c"].map(id => judge(map.get(T(id)), 13)), [R.HIT, R.MISS, R.BLOCKED_TOTAL_COVER]);
  const plan = planNativeAttack([...map.values()]);
  assert.equal(plan.cancel, false);                       // valid attacks against a and b are preserved
  assert.deepEqual(plan.blockedActorUuids, ["Actor.c"]);  // c is reported as blocked, never hit
});

test("N13 all targets total: cancel", () => {
  const map = resolve([{ id: "a", detected: COVER.TOTAL }, { id: "b", detected: COVER.HALF }], { b: COVER.TOTAL });
  assert.equal(planNativeAttack([...map.values()]).cancel, true);
});

test("N14 no target: nothing to cancel or block", () => {
  assert.deepEqual(planNativeAttack([]), { cancel: false, blockedActorUuids: [] });
});

test("linked actor: descriptor blocked only if its strongest cover is total", () => {
  const plan = planNativeAttack([
    { targetActorUuid: "Actor.wolf", level: COVER.TOTAL },
    { targetActorUuid: "Actor.wolf", level: COVER.HALF },
    { targetActorUuid: "Actor.orc", level: COVER.HALF }
  ]);
  assert.deepEqual(plan.blockedActorUuids, ["Actor.wolf"]);
  assert.equal(plan.cancel, false);
});

test("N15 Midi active: native evaluator abstains (setting on or off)", () => {
  assert.equal(nativeAttackActive({ settingEnabled: true, midiActive: true }), false);
  assert.equal(nativeAttackActive({ settingEnabled: false, midiActive: true }), false);
  assert.equal(nativeAttackActive({ settingEnabled: true, midiActive: false }), true);
  assert.equal(nativeAttackActive({ settingEnabled: false, midiActive: false }), false);
});

test("N16 visibility: player-facing result never carries forbidden AC", () => {
  const base = { result: R.MISS, effectiveAC: 14 };
  const player = v => targetResultView({ ...base, viewer: { isGM: false, attackRollVisibility: v } });
  assert.deepEqual(player("all"), { result: R.MISS, effectiveAC: 14 });
  assert.deepEqual(player("hideAC"), { result: R.MISS, effectiveAC: null });
  assert.deepEqual(player("none"), { result: null, effectiveAC: null });
  assert.deepEqual(targetResultView({ ...base, viewer: { isGM: true, attackRollVisibility: "none" } }),
    { result: R.MISS, effectiveAC: 14 });
  assert.deepEqual(targetResultView({ ...base, viewer: { isGM: false, attackRollVisibility: "hideAC", ownsTarget: true } }),
    { result: R.MISS, effectiveAC: 14 });
  // Blocked results never carry an AC.
  assert.equal(targetResultView({ result: R.BLOCKED_TOTAL_COVER, effectiveAC: Infinity,
    viewer: { isGM: true, attackRollVisibility: "all" } }).effectiveAC, null);
});

test("unknown AC yields UNKNOWN, not a guess", () => {
  assert.equal(evaluateAttackAgainstTarget({ level: COVER.HALF, effectiveAC: null, total: 15 }), R.UNKNOWN);
});

test("card: total cover shows the enforcement state instead of an AC line", () => {
  const r = one({ detected: COVER.TOTAL });
  const shown = presentEntry(r, { showNone: true, showAc: true, totalCoverEnforcement: "block" });
  assert.equal(shown.totalCoverState, "block");
  assert.equal(shown.ac.effective, null);   // never "AC 12 → Infinity"
  assert.equal(presentEntry(r, { showNone: true, showAc: true }).totalCoverState, null); // nothing enforces it
  const half = presentEntry(one({ detected: COVER.HALF }), { showNone: true, showAc: true, totalCoverEnforcement: "block" });
  assert.equal(half.totalCoverState, null);
});

/* -------------------------------------------- */
/*  Live regression: the attack ROLL message     */
/* -------------------------------------------- */

/**
 * Models the two separate ChatMessages of a native dnd5e attack, and the two independent places dnd5e 5.3.3
 * judges the attack from:
 *   usage card  → flags.dnd5e.targets (Pheeder's Cover Context lives here; NOT what the roll is judged against)
 *   attack roll → message.data.flags.dnd5e.targets  (targets tray, `_enrichAttackTargets`)
 *               → config.target → roll.options.target (check/cross on the total, `_highlightCriticalSuccessFailure`)
 */
function attackLifecycle({ actorAC, cover, existing = 0, targets = 1 }) {
  const usageCard = { flags: { dnd5e: { targets: [{ uuid: "Actor.goblin", name: "Goblin Minion", ac: actorAC }] } } };
  const descriptors = [{ uuid: "Actor.goblin", name: "Goblin Minion", ac: actorAC }];
  if ( targets > 1 ) descriptors.push({ uuid: "Actor.orc", name: "Orc", ac: 13 });
  // dnd5e captures the roll target BEFORE preRollAttackV2, and only for a single target (rollAttack line ~28466).
  const config = { target: descriptors.length === 1 ? descriptors[0].ac : undefined };
  const message = { data: { flags: { dnd5e: { targets: descriptors, originatingMessage: "card1" } } } };
  return { usageCard, config, message, descriptors };
}

/** dnd5e's own rendering decisions, from the created message. */
const trayResult = (descriptor, roll) => evaluateAttackAgainstTarget({
  level: COVER.NONE, effectiveAC: descriptor.ac, total: roll.total, isCritical: !!roll.isCritical,
  isFumble: !!roll.isFumble
});
const totalIconResult = (config, roll) => (Number.isFinite(config.target)
  ? (roll.total >= config.target ? R.HIT : R.MISS) : R.UNKNOWN);

test("NR2 regression: AC 12 + three-quarters, roll 16 → MISS in BOTH dnd5e result paths", () => {
  const { usageCard, config, message, descriptors } = attackLifecycle({ actorAC: 12 });
  const resolved = [...resolve([{ id: "goblin", detected: COVER.THREE_QUARTERS, baseAC: 12 }]).values()]
    .map(r => ({ ...r, targetActorUuid: "Actor.goblin" }));
  assert.equal(resolved[0].effectiveAC, 17);

  applyCoverToAttackMessage({ descriptors, resolved, blockedActorUuids: [], rollConfig: config });

  // The ATTACK ROLL message must carry the effective AC...
  assert.equal(message.data.flags.dnd5e.targets[0].ac, 17);
  // ...and the roll target option too (this is the icon that was showing HIT).
  assert.equal(config.target, 17);
  // The usage card is untouched by this step: changing only it would not affect the roll.
  assert.equal(usageCard.flags.dnd5e.targets[0].ac, 12);

  const roll = { total: 16 };
  assert.equal(trayResult(message.data.flags.dnd5e.targets[0], roll), R.MISS);
  assert.equal(totalIconResult(config, roll), R.MISS);
});

test("NR2 regression fails if only the usage card is changed", () => {
  const { usageCard, config, message } = attackLifecycle({ actorAC: 12 });
  usageCard.flags.dnd5e.targets[0].ac = 17;   // the old, wrong behaviour
  const roll = { total: 16 };
  assert.equal(message.data.flags.dnd5e.targets[0].ac, 12);
  assert.equal(trayResult(message.data.flags.dnd5e.targets[0], roll), R.HIT);   // wrong
  assert.equal(totalIconResult(config, roll), R.HIT);                            // wrong
});

test("NR1 half cover: 13 misses, 14 hits in both paths", () => {
  const { config, message, descriptors } = attackLifecycle({ actorAC: 12 });
  const resolved = [{ targetActorUuid: "Actor.goblin", level: COVER.HALF, pheederCoverBonus: 2 }];
  applyCoverToAttackMessage({ descriptors, resolved, blockedActorUuids: [], rollConfig: config });
  assert.equal(message.data.flags.dnd5e.targets[0].ac, 14);
  assert.equal(config.target, 14);
  assert.equal(trayResult(descriptors[0], { total: 13 }), R.MISS);
  assert.equal(totalIconResult(config, { total: 13 }), R.MISS);
  assert.equal(trayResult(descriptors[0], { total: 14 }), R.HIT);
  assert.equal(totalIconResult(config, { total: 14 }), R.HIT);
});

test("NR3 no cover: AC and roll target are untouched; 12 hits", () => {
  const { config, message, descriptors } = attackLifecycle({ actorAC: 12 });
  const resolved = [{ targetActorUuid: "Actor.goblin", level: COVER.NONE, pheederCoverBonus: 0 }];
  const applied = applyCoverToAttackMessage({ descriptors, resolved, blockedActorUuids: [] });
  assert.equal(message.data.flags.dnd5e.targets[0].ac, 12);
  assert.equal(applied.rollTargetAC, 12);
  assert.equal(trayResult(descriptors[0], { total: 12 }), R.HIT);
});

test("NR4 existing dnd5e cover status: no double counting in either path", () => {
  // Actor AC 14 already includes a half-cover status (+2).
  const { config, descriptors } = attackLifecycle({ actorAC: 14 });
  const same = applyCoverToAttackMessage({
    descriptors, resolved: [{ targetActorUuid: "Actor.goblin", level: COVER.HALF, pheederCoverBonus: 2 }],
    blockedActorUuids: [], existingCoverBonusFor: () => 2
  });
  assert.equal(descriptors[0].ac, 14);
  assert.equal(same.rollTargetAC, 14);

  const { descriptors: d2 } = attackLifecycle({ actorAC: 14 });
  const stronger = applyCoverToAttackMessage({
    descriptors: d2, resolved: [{ targetActorUuid: "Actor.goblin", level: COVER.THREE_QUARTERS, pheederCoverBonus: 5 }],
    blockedActorUuids: [], existingCoverBonusFor: () => 2
  });
  assert.equal(d2[0].ac, 17);
  assert.equal(stronger.rollTargetAC, 17);
});

test("NR5 total cover: blocked descriptors keep their real AC and never become the roll target", () => {
  const { descriptors } = attackLifecycle({ actorAC: 12 });
  const applied = applyCoverToAttackMessage({
    descriptors, resolved: [{ targetActorUuid: "Actor.goblin", level: COVER.TOTAL, pheederCoverBonus: Infinity }],
    blockedActorUuids: ["Actor.goblin"]
  });
  assert.equal(descriptors[0].ac, 12);            // no fake or infinite AC
  assert.equal(applied.rollTargetAC, null);
  assert.equal(applied.changes[0].blocked, true);
});

test("NR6 mixed targets: each descriptor gets its own AC; no roll target with several targets", () => {
  const { config, descriptors } = attackLifecycle({ actorAC: 12, targets: 2 });
  descriptors.push({ uuid: "Actor.troll", name: "Troll", ac: 15 });
  const applied = applyCoverToAttackMessage({
    descriptors,
    rollConfig: config,
    resolved: [
      { targetActorUuid: "Actor.goblin", level: COVER.NONE, pheederCoverBonus: 0 },
      { targetActorUuid: "Actor.orc", level: COVER.HALF, pheederCoverBonus: 2 },
      { targetActorUuid: "Actor.troll", level: COVER.TOTAL, pheederCoverBonus: Infinity }
    ],
    blockedActorUuids: ["Actor.troll"]
  });
  assert.deepEqual(descriptors.map(d => d.ac), [12, 15, 15]);
  assert.equal(applied.rollTargetAC, null);       // dnd5e sets no roll target for multiple targets
  assert.equal(config.target, undefined);
  const roll = { total: 13 };
  assert.equal(trayResult(descriptors[0], roll), R.HIT);
  assert.equal(trayResult(descriptors[1], roll), R.MISS);
  assert.equal(applied.changes[2].blocked, true);
});

test("the roll target is only set where dnd5e itself sets one (exactly one target)", () => {
  const single = applyCoverToAttackMessage({
    descriptors: [{ uuid: "Actor.a", ac: 12 }],
    resolved: [{ targetActorUuid: "Actor.a", level: COVER.HALF, pheederCoverBonus: 2 }], blockedActorUuids: []
  });
  assert.equal(single.rollTargetAC, 14);
  const many = applyCoverToAttackMessage({
    descriptors: [{ uuid: "Actor.a", ac: 12 }, { uuid: "Actor.b", ac: 12 }],
    resolved: [{ targetActorUuid: "Actor.a", level: COVER.HALF, pheederCoverBonus: 2 }], blockedActorUuids: []
  });
  assert.equal(many.rollTargetAC, null);
  const unknown = applyCoverToAttackMessage({
    descriptors: [{ uuid: "Actor.a", ac: null }],
    resolved: [{ targetActorUuid: "Actor.a", level: COVER.HALF, pheederCoverBonus: 2 }], blockedActorUuids: []
  });
  assert.equal(unknown.rollTargetAC, null);
});
