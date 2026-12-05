---
name: godot-game
description: Build, edit, verify, and preview Godot 4.6 games.
---

# Godot 4.6 Game Development Skill

## When to Use
Use this skill whenever creating a new Godot 4 game from scratch in an empty workspace, or editing, wiring, and playtesting Godot 4.6 scenes (`.tscn`), resources (`.tres`), GDScript (`scripts/*.gd`), or feel parameters (`data/tuning.json`).

## Prerequisites
- Confirm workspace metadata via `meowa_workspace_info` and lineage references via `meowa_query_context_graph`.
- Keep `.meowa/.gdignore` intact so studio metadata never pollutes Godot imports.

## How to Run
- If `project.godot` does not exist yet, create `project.godot` (`config_version=5`, `run/main_scene="res://main.tscn"`, viewport size, and input mappings), `main.tscn` (`[gd_scene format=3]`), and `scripts/*.gd`.
- Inspect existing scene trees with `godot_inspect_scene` and mutate scenes via `godot_scene_txn`, `godot_mutate_scene`, or clean `[gd_scene format=3]` edits.
- Register new raster, audio, or CSV files with `godot_import_scan`.

## Quick Reference
- Scene tools: `godot_scene_txn`, `godot_mutate_scene`, `godot_inspect_scene`
- Asset registration: `godot_import_scan`, `run_game_script`
- Verification & preview: `godot_run_headless_check`, `godot_assert_playtest`, `godot_run_preview`, `godot_get_diagnostics`

## Procedure
1. Read `design/gdd.md` and `data/*.table.json` if present, or bootstrap `project.godot` + `main.tscn` directly for blank workspaces.
2. Render self-contained visuals procedurally (`_draw()`, `Polygon2D`, `Line2D`, `ColorRect`, `CPUParticles2D`, or runtime `ImageTexture`) whenever image assets are not yet on disk, and include a clear `CanvasLayer` HUD with score, state, and instant restart.
3. Write typed Godot 4.6 GDScript (`@export`, `@onready`, zero-arg `CharacterBody2D.move_and_slide()`, `Callable`).
4. Expose `get_meowa_playtest_snapshot() -> Dictionary` for `$custom` runtime assertions and `apply_tuning(values: Dictionary)` when `data/tuning.json` exists.

## Pitfalls
- Never reference non-existent `res://*.png` files; ensure every `ExtResource` / `SubResource` ID matches its header.
- Avoid `:=` type inference on `Variant` or `Dictionary` values where Godot 4 strict parser raises inference errors; declare explicit types (`var x: float = ...`).
- Never omit `importer="keep"` `.csv.import` companions on gameplay CSV tables, and do not add `@tool` scripts unless requested.

## Verification
1. Always run `godot_run_headless_check` (60 frames) after creating or editing `project.godot`, `.tscn`, or `.gd` files and fix any `SCRIPT ERROR` or `Parse Error` until `ok: true`.
2. Optionally run `godot_assert_playtest` for input assertions, then call `godot_run_preview` so the game launches in the live studio viewport.
