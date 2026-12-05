---
name: meowa-v2-assets
description: End-to-end AI game art, pixel snapping, SpriteFrames baking, Spine 2D rigging, and 8-bit/cloud audio generation in Meowa Studio.
---

# Meowa V2 Asset & Exporters Skill

1. **Base Image & Pixel Pipeline**:
   - Generate base concepts or sprites with `meowa_generate_base_image`, then run `meowa_process_v2_asset` (`pixelate`, `pixel-exact-generate`, `remove-background`, `spine-template`, `spine-reskin`, `sfx-generate`, `music-generate`, `tts-generate`) to materialize assets into `assets/`.
   - Always run `meowa_check_pixel_art` and `meowa_fix_pixel_art` on AI-generated pixel sprites to eliminate semi-transparent fringes and snap pixels to a clean logical grid.
2. **Headless Godot Resource Baking**:
   - Synthesize instant retro game SFX (`jump`, `laser`, `coin`, `explosion`, `hit`, `powerup`) via `meowa_synth_retro_sfx` (outputs 16-bit PCM `.wav` + `.tscn`).
   - Keep Spine 2D exports defaulted to `stock-spriteframes` unless the project explicitly installs the `godot-spine` GDExtension.
3. **InfiniteCanvas Sync**:
   - Register newly created sprites, audio, UI scenes, and GDD/table bindings onto the project board with `canvas_upsert_elements`.
