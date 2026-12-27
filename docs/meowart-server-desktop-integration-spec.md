# Meowa Desktop Studio（Windows Beta）后端对接开发规格书 v3.1（Project-First 跨端统一对齐版）

> **版本状态**：**v3.1 跨端项目组织统一版**（在 v3.0 基础上合入 Project-First 跨端对齐增量，经 Claude Opus 独立交叉复审与双端源码逐行核查定稿）  
> **目标受众**：`meowart-server` & `nano-banana-webapp` 后端/全栈维护 Agent  
> **对应客户端仓库**：`D:\develop\meowa`（Meowa Desktop Studio `v0.1.0` Windows Beta，已完成 Project-First 跨端统一组织架构对齐）  
> **发布节点**：Windows 公开 Beta 与跨端项目组织统一演进

---

## 0. 已锁定最终拍板与生产防雷红线

### 0.1 四项最终拍板（已锁定，直接按此开发）
1. **拍板 1（登录回跳 — Redis 短 `request_id` + 精确单路径白名单）**：
   - `GET /api/auth/desktop/authorize` 校验完 PKCE 参数后，将其暂存 Redis（TTL 10 分钟）生成短 `request_id`；未登录时 `302` 跳转至**同域名族**前端登录页：
     `https://meowa.ai/login?return_to=https%3A%2F%2Fapi.meowa.ai%2Fapi%2Fauth%2Fdesktop%2Fauthorize%3Frequest_id%3D<short_id>&locale=<locale>`（远小于 Google OAuth `frontend_path` 的 `max_length=256` 限制）。
   - `nano-banana-webapp`（`loginRedirect.ts` + `App.tsx` 已登录态拦截放行）与 `meowart_server`（`auth.py` Google OAuth 回调）均**仅精确放行 `<API_ORIGIN>/api/auth/desktop/authorize` 这一条路径**（不把整个 API 域名加入前端源白名单）；授权端点自动忽略新用户注册回跳附带的 `?signup_survey=1`。
2. **拍板 2（资产双通道复用现有永久接口 — 零新建冗余上传路由）**：
   - **云画布资产上传与同步**：直接复用现有永久保留接口 **`POST /api/project-assets`**（客户端传 `file`、`project_id`、`source_kind="user_upload"`、`asset_kind`、`sha256`，落 `ProjectMediaAsset` 得 `asset_<32hex>` 与 `/download` / `/thumbnail`）、**`PATCH /api/projects/{id}/canvas/elements`** 与 **`POST /api/projects/{id}/canvas/outputs/materialize`**；仅新增 **`GET /api/projects/sync-manifest`** 与 **`POST /api/project-assets/check-sha256`**（按 `(user_id, project_id)` 隔离）。
   - **非画布本地文件走 V2 异步管线**：桌面端直接复用现有 **`POST /api/v2/assets`**（得 `pfile_*`），无 `asset_id` 的任务输出二次加工复用现有 **`POST /api/v2/assets/from-output`**。**不再要求新建 `POST /api/v2/assets/upload`，严禁放开 `resolve_v2_media_source` 在 `project_id=None` 下消费 `asset_*`（维护协作者隔离）**。
3. **拍板 3（桌面扩展节点安全脱敏存储于 `data.desktopElements`）**：
   - 桌面专属节点（`document` / `table` / `scene-entry`）统一存入正交顶层键 **`data.desktopElements`**（不进 `data.canvasElements`，不改 `nano-banana-webapp` 渲染器，网页打开零裂图）。
   - **公开分享防泄密铁律**：桌面端写入 `data.desktopElements` 时已强制剥离 `readonlyPreviewExcerpt`（不传大段私密 GDD 正文）并拦截所有宿主机绝对路径（如 `C:\Users\...`、`/Users/...`、`..`），仅保留不透明 ID、坐标尺寸、标题与安全相对路径；后端空项目过滤 `_canvas_has_elements_clause` 同步纳入 `desktopElements`（可选在匿名公开浏览时剥离 `desktopElements` 作纵深防御）。
4. **拍板 4（凭证生命周期与设备上限策略）**：
   - 网页端普通「退出登录」**不吊销**桌面端凭证；仅在**重置密码**、**账号停用/封禁（`deactivated_at`）**、**桌面主动登出（`/api/auth/desktop/revoke`）**或**用户在设备管理主动撤销**时吊销。
   - 单账号活跃桌面设备凭证上限 **10 台**；签发第 11 台时**自动淘汰（吊销）最久未使用的旧设备凭证**（按 `COALESCE(last_used_at, created_at) ASC`），兼顾安全上限与多机切换体验。

### 0.2 本周末上线范围
- **本期必达（P0）**：模块一 ~ 模块六（PKCE 授权与统一 Scope/鉴权防线、积分与健康探针、云画布同步与 `POST /api/project-assets` 闭环、V2 与策划 Agent 鉴权对齐、静态分发基建）。
- **二期延后（本周末客户端已隐藏下线）**：`*.meowaplay.com`/`.cn` 沙箱发布、社区游戏广场、社区 Remix、玩家票据（`/api/v2/game-auth/*`）、云存档与排行榜（`/v1/games/*`）。

### 0.3 后端深层 P0 安全与工程红线（必查！）
1. **`auth_mode` 必须保持为 `"api_key"`（防计费穿透）**：
   - `logging_context.py` 的 `normalize_auth_mode` 仅认 `{"session", "api_key", "dev_key", "anonymous"}`，`token_billing.py` 仅对 `auth_mode in {"session", "api_key"}` 扣费。
   - **铁律**：桌面凭证的 `auth_mode` **必须固定为 `"api_key"`**（严禁设为 `"desktop"` 导致策划 Agent 免费白跑），桌面类型标识独立存于 `request.state.api_key_client_type = "desktop"`（及 `AuthPrincipal` 独立字段）。
2. **强制剥离特权标志（防开发者/部署者权限逃逸）**：
   - 凡 `client_type == "desktop"` 的请求，构造 `AuthPrincipal` 与一切权限判定时**强制设置 `is_developer = False`、`is_deployer = False`、`is_finance_viewer = False`**，彻底阻断桌面 Token 越权调 `/api/develop/*` 或跨用户读取他人私有项目。
3. **禁止无效 Bearer 降级匿名（防 404 误删数据）**：
   - 过期、吊销与 Scope 校验必须下沉到**统一 API Key 解析层**（覆盖 `require_auth`、`get_optional_auth_user`、`AuthPrincipal` 及 `monitor.py` 独立查 Key 逻辑）。
   - 只要请求显式携带了 `Authorization: Bearer ...` 且校验失败/过期/已吊销，**包括 `get_optional_auth_user`（`GET /api/projects/{id}` 与 `/canvas`）在内的全部入口必须立即返 `401`**，严禁静默降级为匿名导致私有项目返 `404`。
4. **`public_http_error` 白名单登记与 `create_app()` 验收**：
   - 所有新增桌面错误码（`token_expired`、`invalid_token`、`insufficient_scope`、`invalid_grant`、`game_designer_run_already_active`）以及画布冲突 `409` 的 `expectedRevision` 字段，**必须同步登记至 `app/services/public_api_policy.py` 白名单**，并使用完整 `create_app()`（而非跳过清洗的独立 V2 router）运行验收测试。
5. **单一认证头 + 短事务 + 发布门禁**：
   - 客户端已收敛为**仅发送 `Authorization: Bearer <token>`**（不发 `X-API-Key`）。
   - 外部对象存储 I/O 期间不持有 DB 事务；`UserApiKey.last_used_at` 改为 **>= 60s 节流更新**。
   - 所有新增路径/模块/测试必须登记 `app/release_safety/catalog.json`，并通过 `PYTHONPATH=. .venv/bin/pytest -q tests/test_async_session_rollback_safety.py`。

---

## 1. 模块一（P0）：桌面端 RFC 8252 PKCE 授权与统一 Scope 门禁

> **客户端对应源码**：`src/daemon/meowa-cloud/pkce-auth.ts`、`src/shared/cloud-v2-contract.ts`

### 1.1 凭证模型与一期 7 项最小权限 Scope 白名单
扩展 `UserApiKey`（或独立设备凭证字段）：`client_type` (`"desktop"`), `device_name` (<=120), `scopes` (`string[]`), `expires_at` (默认 90 天), `revoked_at`。

**桌面 Scope 白名单（共 8 项：一期 7 项基础能力 + v3.1 独立高危删除权限 `projects:delete`）**：
```json
[
  "account:credits:read",
  "projects:read",
  "projects:sync",
  "projects:delete",
  "v2:assets:write",
  "v2:jobs:run",
  "v2:media:read",
  "game-designer:run"
]
```

**Scope 与路由映射铁律（Deny-by-default）**：
- `client_type == "desktop"` 默认拒绝一切未显式放行的路由（含 `/api/auth/api-keys` 全部方法、密码/账号设置、`/api/develop/*`、`monitor.py` 管理路由等），统一返回 `403 {"error_code": "insufficient_scope", "detail": "...", "error_id": "..."}`。
- 各 Scope 放行范围：
  - `account:credits:read`：`GET /api/v2/account/credits`、`GET /api/v2/account/me`
  - `projects:read`：`GET /api/projects`、`GET /api/projects/sync-manifest`、`GET /api/projects/{id}`、`GET /api/projects/{id}/canvas`、`GET /api/projects/{id}/threads`、`GET /api/projects/{id}/threads/{threadId}/messages`、`GET /api/projects/{id}/canvas/outputs/pending`
  - `projects:sync`：
    - `POST /api/projects`、`PATCH /api/projects/{id}`（仅允许修改 `title`、`projectTitleSource`、`pinnedAt`）
    - `PUT /api/projects/{id}/canvas`、`PATCH /api/projects/{id}/canvas/elements`、`POST /api/projects/{id}/canvas/outputs/materialize`、`POST /api/projects/{id}/canvas/outputs/restore`
    - `POST /api/projects/{id}/threads`（当 `api_key_client_type == "desktop"` 时限制 `kind in {"global", "game-designer"}`）
    - `POST /api/projects/{id}/threads/{threadId}/messages`（**当 `api_key_client_type == "desktop"` 时强制校验 `role == "user"` 且 `jobId is None`**；禁止桌面客户端伪造 `role == "model"` 消息，终态模型回复 100% 由服务端 `TerminalMessageOutbox` 自动写入）
  - `projects:delete`（**v3.1 新增第 8 个独立高危 Scope，严禁合并进 `projects:sync`**）：
    - `DELETE /api/projects/{id}`（仅项目 `owner` 可删；旧版 7-scope 桌面 Token 调用此接口必须返回 `403 insufficient_scope`，驱动客户端引导用户完成 PKCE 升级重授权）
    - **防滥用限流与审计**：对 `api_key_client_type == "desktop"` 施加独立删除限流（每凭证每 10 分钟最多删除 10 个云项目），审计日志记录 `api_key_id`、`device_name`、`user_id`、`project_id`、`client_ip`
    - **活跃运行保护**：若项目下存在活跃 V2 任务或策划 Agent 运行，返回 `409`（错误码如 `project_has_active_run` / `game_designer_run_active` 须登记 `public_api_policy.py`）
  - `v2:assets:write`：`POST /api/project-assets`、`POST /api/project-assets/check-sha256`、`POST /api/v2/assets`、`GET /api/v2/assets/{id}`、`POST /api/v2/assets/from-output`
  - `v2:jobs:run`：全部现有 V2 异步生成/加工路由 + `POST /api/v2/pricing/estimate` + `GET /api/v2/jobs/{id}` + `/wait` + `/cancel`
  - `v2:media:read`：`POST /api/v2/media/access`、`POST /api/v2/media/access/batch`，**以及所有 `proxy` 回退时的字节下载路由**（`/api/project-assets/*/download`、`/api/project-assets/*/thumbnail`、`/api/media/content`、`/api/animate/jobs/*/outputs/*/download`、`/api/spine-agent/jobs/*/download` 等）
  - `game-designer:run`：`POST /api/v2/game-designer/runs`、`GET /api/v2/game-designer/active-run`、`GET /api/v2/game-designer/runs/{jobId}/events`、`GET /api/v2/game-designer/projects/{id}/docs`、`GET /api/v2/game-designer/projects/{id}/docs/file`（取消复用 `POST /api/v2/jobs/{id}/cancel`）

### 1.2 `GET /api/auth/desktop/authorize` & `POST /api/auth/desktop/authorize/approve`
- **首次进入 Query 校验**：
  - `redirect_uri`：严格仅允许 `http://127.0.0.1:<port>/auth/callback` 或 `http://[::1]:<port>/auth/callback`（端口 `1024..65535`）；非法参数直返 `400` 错误页，**严禁重定向**。
  - `state`：长度 `16..256`，仅 `[A-Za-z0-9._~-]`。
  - `code_challenge`：43..128 位 Base64URL；`code_challenge_method` 仅允许 `"S256"`。
  - `device_name`：默认 `"Meowa Desktop"`，截断 <=120 字符并 HTML 转义。
  - `scope`：空格分隔，与 §1.1 7 项白名单取交集。
  - `locale`：经 `resolve_request_locale` 解析，**支持 5 语种 `en` / `zh-CN` / `zh-TW` / `vi` / `ja`**。
- **未登录跳转（Redis 短 `request_id` 方案）**：
  - 将已校验的 `{ redirect_uri, state, code_challenge, device_name, scopes, locale }` 写入 Redis（TTL 10 分钟）得到短 `request_id`。
  - 返回 `302` 至**与当前 API 同域名族**的前端登录页：`https://meowa.ai/login?return_to=<encodeURIComponent("https://api.meowa.ai/api/auth/desktop/authorize?request_id=<short_id>")>&locale=<locale>`（确保总长远低于 Google OAuth `frontend_path` `max_length=256`）。
  - 登录后回跳 `/api/auth/desktop/authorize?request_id=<short_id>`（自动忽略附带的 `signup_survey=1`）。
- **已登录渲染 5 语种确认页（严禁静默 302）**：
  - 服务端生成单次 `csrf_token` 绑定 `{ user_id, session_version, redirect_uri, state, code_challenge, device_name, scopes }` 存入 Redis/DB（表单仅含 `csrf_token` 与操作选择，**绝不信任隐藏字段回传参数**）。
  - 确认页与 `/approve` 响应头必带：`Cache-Control: no-store`、`Referrer-Policy: no-referrer`、`X-Frame-Options: DENY`、`Content-Security-Policy: frame-ancestors 'none'`。
  - `/approve` 校验 `csrf_token` 与当前 Cookie Session `user_id` + `session_version` 一致：
    - 批准：生成高熵 `code`（>=32 字节），存 Redis（TTL 60 秒，兑换时原子 `GETDEL`），`302` 到 `${redirect_uri}?code=${code}&state=${state}`。
    - 取消：`302` 到 `${redirect_uri}?error=access_denied&state=${state}`。

### 1.3 `POST /api/auth/desktop/token`（兑换凭证）与 `POST /api/auth/desktop/revoke`（登出吊销）
- **兑换校验**：Redis `GETDEL` 原子消费 `code` -> 核查 `user.deactivated_at is None` 且 `session_version` 未变更 -> `redirect_uri` 逐字节一致 -> 常量时间验证 `S256(code_verifier) == code_challenge` -> 若该用户活跃桌面凭证已达 **10 台**，自动吊销最旧未用设备 -> 签发新桌面凭证（`ma_desk_...`）。
- **兑换响应 `200 OK`**：
  ```json
  {
    "accessToken": "ma_desk_xxxxxxxxxxxxxxxxxxxx",
    "keyPrefix": "ma_desk_xxxx",
    "userId": 12345,
    "email": "creator@example.com",
    "scopes": [
      "account:credits:read",
      "projects:read",
      "projects:sync",
      "v2:assets:write",
      "v2:jobs:run",
      "v2:media:read",
      "game-designer:run"
    ],
    "expiresAt": "2027-03-24T16:00:00Z"
  }
  ```
- **吊销 `POST /api/auth/desktop/revoke`**：凭当前 `Authorization: Bearer <desktop_token>` 将该凭证标记 `revoked_at = now()` 并清缓存，幂等返回 `200 { "ok": true }`。重置密码与账号停用同步吊销名下全部桌面凭证。

---

## 2. 模块二（P0）：账号积分与健康探针

1. **`GET /api/v2/account/credits`**（`account:credits:read`）：保持现有 `CreditBalanceResponse`（`credits`、`trial_credits`、`total_credits`），向后兼容补齐 `user_id` 与 `email`；客户端已优先读取 `total_credits`。
2. **`GET /health`**：保持线上 `200 {"status": "healthy"}` 不变（桌面端已统一发 `GET`）。

---

## 3. 模块三（P0）：网页版云画布双向同步与复用 `POST /api/project-assets`

### 3.1 `GET /api/projects/sync-manifest`（新增，scope: `projects:read`）
- **严禁照搬 `list_projects` 含 `public_view_enabled` 的 CTE**：仅返回当前用户 `owner` 或已接受邀请的 `ProjectCollaborator` 且 `system_scope IS NULL` 的项目；空项目判定 `_canvas_has_elements_clause` 同步纳入 `desktopElements`。
- **Response `200 OK`**：`{ "items": [...], "total": <int> }`，封面统一返回 `/api/project-assets/<asset_id>/thumbnail`。

### 3.2 画布读写、墓碑删除与产物物化（均复用现有接口）
- `POST /api/projects`（`projects:sync`）：供桌面端立项前创建独立云项目及本地工程首次上云。
- `GET /api/projects/{id}` & `GET /api/projects/{id}/canvas`（`projects:read`）：携带失效 Bearer 时严禁降级匿名返 `404`，必须返 `401`。
- `PUT /api/projects/{id}/canvas`（`projects:sync`）：兼容 `data: null, dataOmitted: true`；`409` 冲突的 `expectedRevision` 须登记至 `public_api_policy.py` 避免被清洗；原样持久化脱敏后的 `data.desktopElements`。
- `PATCH /api/projects/{id}/canvas/elements`（`projects:sync`）：用于桌面端删除节点写入 `ProjectCanvasElementTombstone`，避免 `PUT /canvas` 将省略节点复活（请在交付回执中给出确切请求体 Schema）。
- `POST /api/projects/{id}/canvas/outputs/materialize`（`projects:sync`）：放行桌面 Bearer，供后续直接将带 `project_id` 的任务产物挂载到画布。

### 3.3 画布资产上传与秒传去重（复用 `POST /api/project-assets` + 新增 `check-sha256`）
1. **复用现有 `POST /api/project-assets`**（`v2:assets:write`）：
   - 客户端同步画布新资产时调用 `POST /api/project-assets`（multipart：`file`、`project_id`、`source_kind="user_upload"`、`asset_kind`、`sha256`），使用服务端返回的权威 `url`（`/api/project-assets/<id>/download`）与 `thumbUrl`（`/api/project-assets/<id>/thumbnail`）。
2. **新增 `POST /api/project-assets/check-sha256`**（`v2:assets:write`）：
   - Request：`{ "project_id": "proj_abc123", "items": [{ "sha256": "<64hex>", "kind": "image" }] }`（最多 100 条；按 `user_id` + `project_id` 严格隔离）。
   - Response：`{ "matches": { "<64hex>": { "asset_id": "asset_...", "url": "/api/project-assets/asset_.../download", "thumb_url": "/api/project-assets/asset_.../thumbnail", "mime_type": "image/png" } } }`。
3. **非画布本地文件走 V2 异步管线**：桌面端 `AssetMaterializer` 已直接改用现有 **`POST /api/v2/assets`**（得 `pfile_*`），不跨表访问 `ProjectMediaAsset`。

---

## 4. 模块四（P0）：现有 V2 异步管线与媒体签名（零破坏现有契约）

保持线上所有现有 `/api/v2/*` 路径、扁平错误信封、`extra="forbid"` 字段模型与任务/媒体响应结构不变，确认放行对应桌面 Scope：
- **输入资产上传**：`POST /api/v2/assets`、`POST /api/v2/assets/from-output`（`v2:assets:write`）
- **生成与加工**（`v2:jobs:run`）：
  - `POST /api/v2/general-image/generate`（`prompt`, `resolution`, `aspect_ratio`, 可选 `reference_asset_ids`）
  - `POST /api/v2/pixel/pixelate`（`source_asset_id`）
  - `POST /api/v2/pixel/exact-size-generate`（`prompt`, `width`, `height`, 可选 `reference_asset_ids`）
  - `POST /api/v2/tools/remove-background`（`source_asset_id`）
  - `POST /api/v2/spine/template-generate`（`prompt`, 可选 `template_id`, `reference_asset_ids`）
  - `POST /api/v2/spine/full-reskin`（`source_asset_id`, `prompt`, 可选 `reference_asset_ids`）
  - `POST /api/v2/sfx/generate`（`prompt`）
  - `POST /api/v2/music/generate`（`prompt`, 可选 `reference_asset_ids`）
  - `POST /api/v2/tts/generate`（`text`）
  - `GET /api/v2/jobs/{id}`、`GET /api/v2/jobs/{id}/wait?timeout=20`、`POST /api/v2/jobs/{id}/cancel`
- **媒体签名与回退下载**（`v2:media:read`）：`POST /api/v2/media/access`、`POST /api/v2/media/access/batch` 及所有 `proxy` 回退字节端点。客户端已先判 `status`（`error`/`pending`）与 `delivery`（`proxy` vs `oss`/`cdn`/`gcs`）再按 `source_url` 映射。

---

## 5. 模块五（P0）：策划 Agent（立项）独立项目隔离与单并发处理

- Scope 归属 **`game-designer:run`**（取消复用 `POST /api/v2/jobs/{id}/cancel`）。
- **多项目防串线（客户端已实现）**：桌面端对尚未绑定云项目的本地工程，首次立项前自动调用 **`POST /api/projects`** 创建独立普通云项目，随后每次 `POST /api/v2/game-designer/runs` 均显式传 `project_id` 与 `thread_id`，不再落入共享隐藏的 `api_game_designer` 项目。
- **全账号单活跃运行限制**：后端超出并发返回 `429 {"error_code": "game_designer_run_already_active", "detail": {"activeProjectId": "...", "activeJobId": "..."}}`（须登记 `public_api_policy.py`）；桌面端已兼容 `429` 与 dict `detail`。

---

## 6. 模块六（P0）：静态分发基建与官网现状

- **生产 API 根地址**：`https://api.meowa.ai`（媒体按区域自动签发 `media-cn.meowjito.com` OSS/CDN 或 `media.meowa.ai` GCS/CDN）。
- **运维需新建 `downloads.meowa.ai`**：
  - `https://downloads.meowa.ai/desktop/win/`：`latest.yml`（`Cache-Control: no-cache, max-age=60`）、`Meowa-Studio-Setup-0.1.0-x64.exe`、`.blockmap`。
  - `https://downloads.meowa.ai/mirrors/godot/4.6-stable/`：`Godot_v4.6-stable_win64.exe.zip`、`Godot_v4.6-stable_export_templates.tpz`（**必开 `Accept-Ranges: bytes`**）、`SHA512-SUMS.txt`。
- **官网外链**：桌面端已仅保留已上线的 `/privacy`、`/terms`、`/tutorial`、`/workflows` 与真实 QQ/Discord 官方社群链接。

---

## 7. 后端 `create_app()` 验收清单（全部必过）

- [ ] **Google OAuth + 邮箱登录回跳闭环**：未登录 `/api/auth/desktop/authorize` -> Redis 短 `request_id` -> `meowa.ai/login?return_to=...`（长度 < 256）-> 登录完成（含 `?signup_survey=1`）准确回到 5 语种确认页；不信任表单隐藏字段；响应头齐全。
- [ ] **计费与特权隔离**：桌面 Token `auth_mode == "api_key"`（策划 Agent 正常计费不白跑）；开发者账号签发的桌面 Token `is_developer = is_deployer = is_finance_viewer = False`，访问 `/api/develop/*` 返 `403 insufficient_scope`。
- [ ] **无匿名降级**：携带已吊销/过期桌面 Bearer 访问 `GET /api/projects/{id}` 与 `/canvas` 必须返 **`401`**（绝不返 `404`）。
- [ ] **设备上限与吊销矩阵**：网页普通登出不吊销桌面 Token；重置密码/封禁/桌面登出立即吊销；第 11 台设备自动淘汰最旧未用设备。
- [ ] **`public_http_error` 白名单全生效**：通过完整 `create_app()` 验证 `token_expired` / `invalid_token` / `insufficient_scope` / `invalid_grant` / `game_designer_run_already_active` 及 `409 expectedRevision` 均未被清洗丢失。
- [ ] **画布与双上传闭环**：`sync-manifest` 排除公开与系统项目；`POST /api/project-assets/check-sha256` 严格隔离；`POST /api/project-assets` + `PUT /canvas`（含 `data.desktopElements`）+ `POST /api/v2/assets` + 全部 `v2:media:read` proxy 字节路由贯通；`catalog.json` 已登记且 `test_async_session_rollback_safety.py` 全绿。

---

## 8. 联调契约最终锁定回执（前后端已 100% 闭环对齐）

1. **`POST /api/project-assets`（201 Created，已锁定）**：
   - Request multipart：`file`（<=80MB）、`project_id`、`source_kind`（`"user_upload" | "canvas_drop"` 等）、`asset_kind`（**仅允许 `"image" | "audio" | "video"`**）、`sha256`（服务端校验一致并幂等去重）。
   - Response `ProjectAssetResponse`（`camelCase`）：`assetId`, `assetKind`, `url`（`/api/project-assets/{assetId}/download`）, `thumbUrl`（`/thumbnail`）, `mimeType`, `fileName`, `width`, `height`, `durationSeconds`, `byteSize`, `sha256`。
   - `POST /api/project-assets/check-sha256` 同时返回 `camelCase` 与 `snake_case` 字段。
2. **`PATCH /api/projects/{projectId}/canvas/elements`（200 OK / 409 `canvas_revision_conflict`，已锁定并接入桌面端）**：
   - Request JSON（`camelCase`）：`{ operationId, baseRevision, deletedElementIds }`（单次最多 2000 个 ID；重放同 `operationId` 幂等返回最新画布）。
   - 仅用于 `data.canvasElements` 写墓碑；桌面正交数组 `data.desktopElements` 由 `PUT /api/projects/{projectId}/canvas` 直接覆盖更新。
   - 桌面端 `LocalFirstCloudSyncEngine.syncBoardToCloudNow` 已完成对接（含 409 冲突拉取最新版本号后自动重试墓碑删除并保留远端并发新增节点）。

---

## 9. v3.1 跨端 Project-First 组织对齐后端五项增量清单（`meowart-server`）

为支撑网页端（`nano-banana-webapp`）与桌面端（`Meowa Desktop Studio`）完全共享「以 `Project` 为一级锚点的画布、策划立项与双轨生成对话记录」，`meowart-server` 仅需补齐以下 **5 项最小非破坏性增量**：

1. **`GET /api/projects/sync-manifest` 摘要字段补齐**：
   - 在现有每个项目摘要条目上新增返回：
     - `accessRole`: `"owner" | "editor" | "viewer" | "developer"`
     - `projectTitleSource`: `"default" | "manual" | "ai"`（防桌面离线旧标题覆盖网页端人工改名）
     - `pinnedAt`: `int | null`（毫秒时间戳，跨端置顶排序一致）
     - `activeThreadId`: `str | null`
     - `lastMessageAt`: `int | null`（毫秒时间戳）
     - `coverRenderingMode`: `"pixelated" | "smooth"`（像素风项目封面强制 `image-rendering: pixelated` 邻近采样）
2. **第 8 个桌面独立高危 Scope `projects:delete` 与删项审计/限流**：
   - 在 PKCE 5 语种授权确认页对请求包含 `projects:delete` 的授权单独高亮提示「允许删除你名下的云端项目」；
   - `DELETE /api/projects/{id}` 严格绑定 `projects:delete`（旧 7-scope 桌面凭证返回 `403 insufficient_scope`），并增加按凭证的删除速率限制与审计日志；存在运行中任务时返回已登记 `public_api_policy.py` 的 `409` 错误码。
3. **桌面主画布 V2 生图写云端 `ChatThread` 与原子闭账本的路由放行**：
   - 放行 `projects:read` 访问 `GET /api/projects/{id}/threads`、`GET /api/projects/{id}/threads/{threadId}/messages`；
   - 放行 `projects:sync` 访问 `PATCH /api/projects/{id}`、`POST /api/projects/{id}/threads`（限 `global` / `game-designer`）以及 `POST /api/projects/{id}/threads/{threadId}/messages`（**桌面凭证仅允许 `role == "user"` 且 `jobId is None`**）；
   - 放行 `game-designer:run` 访问 `GET /api/v2/game-designer/active-run`（供桌面端无缝接力网页端正在运行的策划 Agent 任务）。
   - **客户端配合约定**：客户端仅在 `main` 主画布发起 V2 生图时写入 `role="user"` 消息并携带 `project_id`、`thread_id`、`source_message_id`（及 `X-Meowa-Request-Message-Id`）提交 V2 任务，随后直接调用 `POST /api/projects/{id}/canvas/outputs/materialize` 一步原子追加画布节点并闭合 `ProjectCanvasJobOutput` 账本（不二次调用 `/api/project-assets` 上传产物）；客户端非 `main` 子画布生图保持 `project_id = null` 纯本地隔离。
4. **`PUT /api/projects/{id}/canvas` 并发删项防 500 保护**：
   - 当某端执行 `DELETE /api/projects/{id}` 与另一端在途 `PUT /api/projects/{id}/canvas` 并发交错时，在 `_lock_or_init_project_canvas` 捕获父项目不存在或外键冲突，干净返回 `404 {"error_code": "project_not_found"}` 而非 `500 IntegrityError`。
5. **V2 全工作流 `TerminalMessageOutbox` 集成回归测试**：
   - 在 `create_app()` 测试套件中验证：桌面 Bearer 提交带 `(project_id, thread_id, source_message_id)` 的全部 V2 工作流（`general-image/generate`、`pixel/pixelate`、`pixel/exact-size-generate`、`tools/remove-background`、`spine/*`、`sfx/*`、`music/*`、`tts/*`）终态后，`TerminalMessageOutbox` 均稳定生成唯一一条 `role="model"` 回复消息并产出待 `outputs/materialize` 消费的 `ProjectCanvasJobOutput` 记录。


