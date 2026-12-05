---
name: godot-game
description: Godot 4.6 2D/3D game architecture, scene safety, GDScript conventions, and automated smoke/playtest workflows in Meowa Studio.
---

# Godot 4.6 Game Development Skill

1. **Engine Target**: Always write Godot 4.6 compatible GDScript (`@export`, `@onready`, typed arrays `Array[Node2D]`, `CharacterBody2D.move_and_slide()`).
2. **Dual-Channel Scene Safety**:
   - Prefer `godot_mutate_scene` or clean `.tscn` edits through workspace tools; never corrupt `.godot/` import caches.
   - Keep `.meowa/` ignored via `.meowa/.gdignore`.
3. **Playable Verification**:
   - Run `godot_run_headless_check` (60 frames headless) after modifying GDScript or `.tscn` files to catch parse or null-reference errors immediately.
   - Expose a `get_meowa_playtest_snapshot() -> Dictionary` method on your root scene controller so `godot_assert_playtest` assertions (via `$custom`) can inspect HP, score, wave, and player position deterministically.
4. **Data-Driven Design**:
   - Read balance parameters from `data/*.csv` (derived from `data/*.table.json` on the InfiniteCanvas, accompanied by `importer="keep"` `.csv.import`) and keep design rules aligned with `design/gdd.md`.
