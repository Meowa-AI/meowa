---
name: godot-game
description: Godot 4.6 scenes, GDScript, and headless verification.
---

# Godot 4.6 Game Development Skill

## When to Use
Use this skill whenever creating, modifying, wiring, or playtesting Godot 4.6 2D/3D scenes (`.tscn`), resources (`.tres`), GDScript (`scripts/*.gd`), or live gameplay feel parameters (`data/tuning.json`).

## Prerequisites
- Confirm workspace metadata with `meowa_workspace_info` and lineage dependencies with `meowa_query_context_graph`.
- Ensure `.meowa/.gdignore` remains intact so studio artifacts never pollute Godot imports.

## How to Run
- Inspect existing scene trees safely via `godot_inspect_scene` before mutating nodes.
- Mutate `.tscn` scenes deterministically with `godot_scene_txn` (13 operations) or batch multi-scene edits via `run_game_script`.
- Register newly created sprites, audio, or CSV tables via `godot_import_scan`.

## Quick Reference
- Scene transactions: `godot_scene_txn`, `godot_mutate_scene`, `godot_inspect_scene`
- Asset import registration: `godot_import_scan`
- Verification & assertions: `godot_run_headless_check`, `godot_assert_playtest`, `godot_get_diagnostics`
- Batch assembly: `run_game_script`

## Procedure
1. Read `design/gdd.md` and `data/*.table.json` (`canvas_read_document`, `canvas_read_table`) and inspect cross-file references with `meowa_query_context_graph`.
2. Author typed Godot 4.6 GDScript (`@export`, `@onready`, `Array[Node2D]`, `CharacterBody2D.move_and_slide()`).
3. Assemble or update scenes via `godot_scene_txn` (using `connect_signal` with persistent flags and `create_inherited_scene` for enemy/item variants).
4. Expose `apply_tuning(values: Dictionary)` or matching `@export` scalar properties on root scene controllers so `data/tuning.json` sliders hot-update without restarting.
5. Expose `get_meowa_playtest_snapshot() -> Dictionary` on root controllers so `$custom` assertions inspect HP, score, and state deterministically.

## Pitfalls
- Never hand-corrupt UID/ext_resource headers in `.tscn` or `.tres` when `godot_scene_txn` is available.
- Never omit `importer="keep"` `.csv.import` companions on gameplay CSV tables (otherwise Godot treats CSVs as `Translation` files).
- Do not introduce `@tool` scripts unless explicitly requested and trusted by the user.

## Verification
1. Run `godot_run_headless_check` (60 frames headless) after any `.gd` or `.tscn` change and verify zero parse/runtime errors via `godot_get_diagnostics`.
2. Run `godot_assert_playtest` with seeded deterministic inputs and verify non-blank screenshots plus `$custom` gameplay state transitions.
