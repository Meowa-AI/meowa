---
name: web-game
description: HTML5 Canvas/WebGL games, live tuning, and playtest.
---

# Web & HTML5 Game Development Skill

## When to Use
Use this skill when building, styling, tuning, or verifying zero-build HTML5 Canvas, WebGL, or Vite/TypeScript web games inside Meowa Studio.

## Prerequisites
- Inspect project layout via `meowa_workspace_info` and file lineage via `meowa_query_context_graph`.
- Keep entry `index.html` runnable offline on loopback (`127.0.0.1`) without mandatory external CDN scripts.

## How to Run
- Start or inspect the loopback preview proxy with `web_preview_start` and `web_preview_diagnostics`.
- Drive automated browser interactions and assertions via `game_use`.

## Quick Reference
- Preview lifecycle: `web_preview_start`, `web_preview_stop`, `web_preview_diagnostics`
- Automated playtest: `game_use`
- Design & balance sync: `canvas_read_document`, `canvas_read_table`, `canvas_write_table`

## Procedure
1. Render on responsive `<canvas>` (`devicePixelRatio` aware, `image-rendering: pixelated` for pixel-art games).
2. Expose `window.__meowaPlaytest = { getState: () => ({ status, score, hp, ... }), applyTuning?: (vals) => void }` for deterministic `game_use` evaluation and live feel tuning.
3. Declare feel parameters (gravity, speed, spawn rate, toggles) in `public/tuning.json` (or `tuning.json` for flat static roots) and listen to `window.addEventListener("meowa:tuning", (e) => ...)` or `applyTuning`.
4. Synchronize enemy/weapon stats with `data/*.table.json` via `canvas_write_table`.

## Pitfalls
- Never register persistent `navigator.serviceWorker` caches in published web builds (sandbox origin rules reject ServiceWorker hijacking).
- Never assume headless HTTP HTML fetches prove interactive gameplay; always verify zero runtime/console errors after `game_use` steps.

## Verification
1. Execute `game_use` with input steps (`click`, `key`, `wait`, `evaluate`) and inspect `window.__meowaPlaytest.getState()`.
2. Confirm `web_preview_diagnostics` reports zero `runtime-error`, `console-error`, or `network-error` entries and verify visual framing.
