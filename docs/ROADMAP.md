# Roadmap

Directional, not a promise.

## 0.1.x: Foundation + Cover Calculator
- [x] Package foundation, settings, logging, API
- [x] Wall, token and tile cover; center and corner modes; ignore-cover
- [x] Chat report with GM override; debug drawing
- [ ] Manual validation on 13.351 / dnd5e 5.3.3 (see TESTING.md)
- [x] Creature size affecting the cover a creature provides (world setting, on by default)
- [ ] Optional "apply to target" GM action using dnd5e's `coverHalf` / `coverThreeQuarters` / `coverTotal` statuses
- [ ] Automatic application during attack rolls via `dnd5e.preRollAttack` (only if it can be done per-target and per-roll)

## 0.2.x: Creature Aide I
- [ ] Combat transition manager (single `combatTurnChange` listener, active-GM only)
- [ ] Legendary action prompts
- [ ] Lair action prompts (dnd5e `resources.lair.initiative`, with a module override)
- [ ] Recharge integration that works alongside dnd5e's built-in `autoRecharge` rather than duplicating it

## 0.3.x: Creature Aide II
- [ ] Regeneration (explicit configuration first; description parsing only as an opt-in fallback)
- [ ] Undead Fortitude-style resilience, driven by dnd5e damage application hooks

## 0.4.x: Template utilities
- [ ] Template scaling for alternative diagonal rules

## 0.5.x: Wild Magic utilities
- [ ] Wild Magic Surge prompts on spell activity use

## 1.0.0
- [ ] Stable feature set and documented API
