---
name: web-game
description: HTML5 Canvas, WebGL, and zero-build/Vite web game patterns with deterministic playtest hooks for Meowa Studio.
---

# Web & HTML5 Game Development Skill

1. **Instant Playability**:
   - Keep entry `index.html` immediately runnable via the built-in loopback `WebPreviewManager` without requiring external network CDNs when offline.
   - Use responsive `<canvas>` scaling (`devicePixelRatio` aware) and crisp `image-rendering: pixelated` for pixel-art titles.
2. **Automated Playtest Contract (`window.__meowaPlaytest`)**:
   - Expose `window.__meowaPlaytest = { getState: () => ({ status, score, hp, wave, ... }), step?: (ms) => void }` so `game_use` and `web_preview_diagnostics` can deterministically verify gameplay loops and zero console errors.
3. **Canvas & Balance Integration**:
   - Keep gameplay balance synchronized with `data/*.table.json` / `data/*.csv` and document controls in `design/gdd.md`.
