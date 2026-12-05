---
name: game-sdk
description: Sandbox cloud saves (ifVersion) and leaderboards.
---

# Meowa Game SDK Skill (Saves & Leaderboards)

## When to Use
Use this skill when integrating player guest/authenticated session tickets, optimistic-concurrency cloud saves (`ifVersion`), arcade leaderboards, or packaging builds for isolated sandbox publishing.

## Prerequisites
- Inspect engine target (`godot`, `web`, or `hybrid`) via `meowa_workspace_info`.
- Scaffold the official client library into the workspace using `game_sdk_setup`.

## How to Run
- Run `game_sdk_setup` to install `sdk/meowa-game-sdk.js` (Web) or `addons/meowa_sdk/MeowaSDK.gd` (Godot 4.6).
- Package verified artifacts with `game_export_package` (`web-zip`, `godot-web`, or `godot-desktop-archive`).

## Quick Reference
- SDK scaffolding: `game_sdk_setup`
- Verified packaging: `game_export_package`
- Runtime inspection: `web_preview_diagnostics`, `godot_run_headless_check`

## Procedure
1. Scaffold SDK files via `game_sdk_setup` rather than hand-rolling HTTP auth headers.
2. Acquire short-lived player tickets via `@meowa/game-sdk` (`postMessage` parent handshake in `https://<buildHash32>.meowaplay.com` sandbox, or loopback `/api/v2/game-auth/guest-ticket` in local preview).
3. Always pass `ifVersion` when writing save slots (`PUT /v1/games/:gameId/saves/:key`) and handle `409 Conflict` by prompting or merging state rather than silently overwriting.
4. Submit scores via `sdk.leaderboard.submitScore(board, score, metadata)` or `MeowaSDK.submit_score(board, score)`.

## Pitfalls
- Never read host cookies or embed studio/cloud credentials inside client game bundles.
- Treat client-submitted scores as non-authoritative arcade leaderboards; never store secrets in save payloads.

## Verification
1. Test save/load round-trips and `ifVersion` conflict handling in local preview (`game_use` or `godot_assert_playtest`).
2. Run `game_export_package` and verify `exportMode` provenance (`release_build` vs `source_archive`) with zero credential leakage.
