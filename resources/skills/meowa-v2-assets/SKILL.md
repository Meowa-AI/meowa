---
name: meowa-v2-assets
description: Web Canvas asset reuse, local VFX/cutout & Cloud V2 art.
---

# Meowa Local-First Asset, Web Canvas Sync & Exporters Skill

## When to Use
Use this skill whenever reusing the user's historical Meowa Web Canvas projects (sprites, character reskin packs, layered backgrounds, music, SFX, UI), running zero-latency local sprite algorithms (background removal, component splitting, combat VFX, normal maps), or generating new Cloud V2 assets.

## Prerequisites
- Check workspace conventions via `meowa_workspace_info` (`assets/`, `.meowa/sources/`, `.meowa/canvas/`).
- Discover specialized workshop or external tools on demand with `tool_search` and `tool_describe`.

## How to Run
Invoke the registered MCP tools directly (`meowa_list_cloud_projects`, `meowa_import_cloud_assets_to_game`, `meowa_local_remove_background`, `meowa_local_bake_combat_vfx`, `meowa_process_v2_asset`), or batch calls via `tool_call` and `run_game_script`.

## Quick Reference
- **Reuse Web Canvas Projects (Local-First CAS, 0ms when cached)**:
  - `meowa_list_cloud_projects` -> `meowa_inspect_cloud_project` -> `meowa_preview_cloud_asset` -> `meowa_import_cloud_assets_to_game`
- **Zero-Latency Local Algorithms (0 Credits, Instant)**:
  - `meowa_local_remove_background` (smart border flood-fill & chroma-key with `opaqueBounds` hitbox output)
  - `meowa_local_split_sprite_components` (split multi-icon/prop sheets into standalone transparent PNGs)
  - `meowa_local_bake_combat_vfx` (bake `sword-slash`, `hit-flash`, `afterimage`, `outline-glow`, `dissolve` `SpriteFrames`, or `normal-map`)
  - `meowa_check_pixel_art`, `meowa_fix_pixel_art`, `meowa_synth_retro_sfx`
- **Cloud V2 Generative AI**:
  - `meowa_generate_base_image`, `meowa_process_v2_asset`

## Procedure
1. **Reuse Existing Web Assets First**: Before generating paid new assets, check if the user has matching characters, sprites, BGM, or SFX in their Meowa Web Canvas history (`meowa_list_cloud_projects` / `meowa_inspect_cloud_project`). Call `meowa_preview_cloud_asset` to visually confirm sprite facing direction, then materialize into `assets/` via `meowa_import_cloud_assets_to_game` (which automatically builds Godot `SpriteFrames (.tres)`, loop-safe `.import` files, and returns `opaqueBounds` for tight `CollisionShape2D` sizing).
2. **Prefer Instant Local Processing**: For background removal on solid/green-screen sprites, splitting item sheets, adding combat hit-flashes/slashes/afterimages, or generating 2D normal maps, run `meowa_local_remove_background`, `meowa_local_split_sprite_components`, or `meowa_local_bake_combat_vfx` first for instant zero-credit execution.
3. **Generate New Cloud Assets When Needed**: Create base art (`meowa_generate_base_image`) and run `meowa_process_v2_asset` (`pixelate`, `pixel-exact-generate`, `remove-background`, `spine-template`, `spine-reskin`, `sfx-generate`, `music-generate`, `tts-generate`).
4. Keep Spine exports defaulted to stock Godot 4.6 `SpriteFrames (.tres)` unless `addons/godot-spine` is explicitly installed and licensed.
5. Register materialized Godot assets with `godot_import_scan` and place visual cards on the board via `canvas_upsert_elements`.

## Pitfalls
- Never call deprecated synchronous V1 cloud endpoints; always use the V2 idempotent job tools or Local-First CAS import tools.
- Never embed raw PNG/WAV megabytes inline inside `.meowa/canvas/*.json`; store split sources in `.meowa/sources/<assetId>/`.

## Verification
1. Verify `meowa_check_pixel_art` passes grid alignment and alpha cleanliness thresholds.
2. Confirm Godot `.import` registration (`godot_import_scan`) and run `godot_run_headless_check` when assets are referenced by scenes.
