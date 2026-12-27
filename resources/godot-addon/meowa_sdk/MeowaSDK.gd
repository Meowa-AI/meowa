extends Node
class_name MeowaSDK
# Godot 4.6 客户端云存档与排行榜 SDK（对接短期玩家票据、ifVersion 乐观锁存档与街机排行榜）

var api_base_url: String = ""
var game_id: String = "local_game"
var player_ticket: String = ""

func configure(p_game_id: String, p_api_base_url: String, p_ticket: String = "") -> void:
	game_id = p_game_id
	api_base_url = p_api_base_url.trim_suffix("/")
	player_ticket = p_ticket

# 申请单游戏短期游客票据
func acquire_guest_ticket() -> Dictionary:
	if api_base_url.is_empty():
		return {"error": "meowa_sdk_unconfigured", "message": "Call MeowaSDK.configure(game_id, api_base_url) first."}
	var res := await _request_json(
		HTTPClient.METHOD_POST,
		"%s/api/v2/game-auth/guest-ticket" % api_base_url,
		{"gameId": game_id}
	)
	if res.has("ticket"):
		player_ticket = String(res["ticket"])
	return res

# 读取指定槽位云存档
func get_save(slot_key: String) -> Dictionary:
	if player_ticket.is_empty():
		await acquire_guest_ticket()
	return await _request_json(
		HTTPClient.METHOD_GET,
		"%s/v1/games/%s/saves/%s" % [api_base_url, game_id.uri_encode(), slot_key.uri_encode()],
		null
	)

# 带 ifVersion 乐观锁保存云存档（冲突时返回 status=409 与 currentVersion）
func put_save(slot_key: String, data: Variant, if_version: int = -1) -> Dictionary:
	if player_ticket.is_empty():
		await acquire_guest_ticket()
	var body := {"data": data}
	if if_version >= 0:
		body["ifVersion"] = if_version
	return await _request_json(
		HTTPClient.METHOD_PUT,
		"%s/v1/games/%s/saves/%s" % [api_base_url, game_id.uri_encode(), slot_key.uri_encode()],
		body
	)

# 上报非权威街机排行榜分数
func submit_score(board: String, score: int, player_name: String = "Player") -> Dictionary:
	if player_ticket.is_empty():
		await acquire_guest_ticket()
	return await _request_json(
		HTTPClient.METHOD_POST,
		"%s/v1/games/%s/leaderboards/%s/scores" % [api_base_url, game_id.uri_encode(), board.uri_encode()],
		{"score": score, "playerName": player_name}
	)

# 拉取指定排行榜前 N 名榜单
func list_top_scores(board: String, limit: int = 20) -> Dictionary:
	if api_base_url.is_empty():
		return {"error": "meowa_sdk_unconfigured"}
	return await _request_json(
		HTTPClient.METHOD_GET,
		"%s/v1/games/%s/leaderboards/%s/scores?limit=%d" % [api_base_url, game_id.uri_encode(), board.uri_encode(), clampi(limit, 1, 100)],
		null
	)

# 将游客存档无损合并至已登录玩家账号
func merge_guest_saves(guest_player_id: String, guest_ticket: String = "") -> Dictionary:
	if player_ticket.is_empty():
		return {"error": "missing_player_ticket"}
	var body := {"guestPlayerId": guest_player_id}
	if not guest_ticket.is_empty():
		body["guestTicket"] = guest_ticket
	return await _request_json(
		HTTPClient.METHOD_POST,
		"%s/v1/games/%s/saves/merge-guest" % [api_base_url, game_id.uri_encode()],
		body
	)

func _request_json(method: HTTPClient.Method, url: String, payload: Variant) -> Dictionary:
	var req := HTTPRequest.new()
	add_child(req)
	var headers := PackedStringArray(["Content-Type: application/json"])
	if not player_ticket.is_empty():
		headers.append("Authorization: Bearer %s" % player_ticket)
	var body_str := "" if payload == null else JSON.stringify(payload)
	var err := req.request(url, headers, method, body_str)
	if err != OK:
		req.queue_free()
		return {"error": "request_failed", "code": err}
	var completed: Array = await req.request_completed
	req.queue_free()
	var response_code: int = completed[1]
	var raw_bytes: PackedByteArray = completed[3]
	var parsed: Variant = JSON.parse_string(raw_bytes.get_string_from_utf8())
	if typeof(parsed) == TYPE_DICTIONARY:
		parsed["_httpStatus"] = response_code
		return parsed
	return {"_httpStatus": response_code}
