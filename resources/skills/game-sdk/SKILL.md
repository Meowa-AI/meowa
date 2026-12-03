---
name: game-sdk
description: Cloud saves with optimistic concurrency (ifVersion), guest merge, and leaderboards using @meowa/game-sdk and MeowaSDK.gd.
---

# Meowa Game SDK Skill (Saves & Leaderboards)

1. **Security & Sandbox Origin**:
   - Published web builds run on isolated credential-free origins (`https://<buildHash32>.meowaplay.com`). Never read host cookies; acquire short-lived player tickets via `@meowa/game-sdk` (`postMessage` handshake) or local dev loopback endpoints.
2. **Cloud & Local Saves (`ifVersion`)**:
   - Always pass `ifVersion` when updating save slots (`PUT /v1/games/:gameId/saves/:key`) to prevent multi-tab or multi-device silent overwrites.
3. **Leaderboards**:
   - Submit scores via `sdk.leaderboard.submitScore(board, score, metadata)` (Web) or `MeowaSDK.submit_score(board, score)` (Godot 4.6). Treat client-submitted scores as non-authoritative arcade leaderboards.
