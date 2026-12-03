# Meowa Desktop Studio

Lightweight, AI-native dual-engine (**Godot 4.6** + **Web / HTML5**) game & asset creation studio built with **Electron**, **Node Fastify Daemon** (100% pure JS/TS, zero native C++ `sharp` / Rust build dependencies), **React 19**, and **Canonical InfiniteCanvas**.

## Core Capabilities

- **BYOS + BYOK Multi-Agent Engine**: Built-in `Pi` agent (42+ BYOK providers & custom OpenAI / Anthropic / Gemini gateways) + first-class local CLI drivers (**Claude Code**, **Codex**, **Antigravity CLI (`agy acp`)**, **OpenCode**) unified behind a session-isolated local `MeowaMcpHub`.
- **Dual-Engine Live Preview & Playtesting**:
  - **Godot 4.6**: Precompiled `<20KB` `meowa-win32-host.exe` dual-HWND viewport embedding with still-frame stand-in overlay avoidance, automatic WebSocket RGBA/JPEG stream fallback, dual-channel `.tscn` conflict guard, and headless 60-frame smoke check.
  - **Web / WebGL**: Local loopback `PreviewStaticServer` (`.pck` / `.wasm` HTTP 206 byte-ranges, opt-in `COOP/COEP` isolation) + diagnostic & `game_use` automated playtest proxy.
- **Canonical InfiniteCanvas & Creative Workshops (`@meowa/canvas-workbench` + `@meowa/godot-exporters`)**:
  - 100% compatible with Meowa Cloud Canonical 13 node contracts + game-dev `document` (`design/*.md` GDD), `table` (`data/*.table.json` + derived CSV), and `scene-entry` cards.
  - Built-in **Pixel Art Editor** (2D-FFT grid snapper & quality checker), **Sprite & VFX Frame Workshop**, **Spine 2D Rig Workshop** (defaulting to stock Godot 4.6 `SpriteFrames`), **8-bit Retro Audio Studio**, **UI Layout Exporter**, and **Dual-Grid Tilemap Workshop**.
- **Meowa Cloud V2 Pipeline**: RFC 8252 Loopback `127.0.0.1` + `S256` PKCE sign-in (`safeStorage` encrypted vault), SHA-256 deduplicated `/api/v2/*` async job recovery, and `/cloud-media/:assetId` local media gateway.
- **Starter Templates, Game SDK & Isolated Sandbox Community Showcase**:
  - 4 playable Godot 4.6 & Web genre starter templates with automatic `SKILL.md` injection.
  - `@meowa/game-sdk` & `MeowaSDK.gd` supporting short-lived `postMessage` player tickets, `ifVersion` optimistic-concurrency cloud saves, guest save merge, and rate-limited arcade leaderboards on isolated `https://<buildHash32>.meowaplay.com/` sandbox origins.

## Quick Start

```bash
bun install
bun run check:brand
bun run typecheck
bun run test
bun run build
```

### Run Desktop Studio

```bash
# Development mode (Vite HMR + Electron + Local Fastify Daemon)
bun run dev:desktop

# Production build mode
bun run start:desktop
```

## Architecture & Security Review

- Architecture Plan: [docs/architecture-plan.md](./docs/architecture-plan.md)
- Tri-Agent Architecture & Security Review: [docs/architecture-review-report.md](./docs/architecture-review-report.md)
