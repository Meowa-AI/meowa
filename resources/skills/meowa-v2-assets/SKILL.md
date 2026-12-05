---
name: meowa-v2-assets
description: Cloud V2 art, pixel snapping, Spine baking, and SFX.
---

# Meowa V2 Asset & Exporters Skill

## When to Use
Use this skill when generating sprites, tilesets, UI components, Spine 2D animations, retro 8-bit SFX, or cloud audio/music, and syncing them onto the InfiniteCanvas.

## Prerequisites
- Check workspace conventions via `meowa_workspace_info` (`assets/`, `.meowa/sources/`, `.meowa/canvas/`).
- Discover specialized workshop or external tools on demand with `tool_search` and `tool_describe`.

## How to Run
- Generate base images with `meowa_generate_base_image`, then run async V2 pipelines via `meowa_process_v2_asset`.
- Synthesize instant zero-latency 16-bit PCM retro SFX via `meowa_synth_retro_sfx`.

## Quick Reference
- Cloud & base art: `meowa_generate_base_image`, `meowa_process_v2_asset`
- Pixel quality gate: `meowa_check_pixel_art`, `meowa_fix_pixel_art`
- Instant procedural SFX: `meowa_synth_retro_sfx`
- Engine & canvas sync: `godot_import_scan`, `canvas_upsert_elements`

## Procedure
1. Create base artwork (`meowa_generate_base_image`) and process via `meowa_process_v2_asset` (`pixelate`, `pixel-exact-generate`, `remove-background`, `spine-template`, `spine-reskin`, `sfx-generate`, `music-generate`, `tts-generate`).
2. Run `meowa_check_pixel_art` and `meowa_fix_pixel_art` on pixel sprites to snap logical grids and strip alpha fringes.
3. Keep Spine exports defaulted to stock Godot 4.6 `SpriteFrames (.tres)` (`stock-spriteframes`) unless `addons/godot-spine` is explicitly installed and licensed.
4. Register materialized Godot assets with `godot_import_scan` and place visual cards on the board via `canvas_upsert_elements`.

## Pitfalls
- Never call deprecated synchronous V1 cloud endpoints; always use the V2 idempotent job tools.
- Never embed raw PNG/WAV megabytes inline inside `.meowa/canvas/*.canvas.json`; store split sources in `.meowa/sources/<assetId>/`.

## Verification
1. Verify `meowa_check_pixel_art` passes grid alignment and alpha cleanliness thresholds.
2. Confirm Godot `.import` registration (`godot_import_scan`) and run `godot_run_headless_check` when assets are referenced by scenes.
