extends Node2D
# 2D 横版平台跳跃核心脚本（含重力、土狼时间跳跃、平台碰撞、金币收集与终点旗帜）

var pos: Vector2 = Vector2(64.0, 260.0)
var vel: Vector2 = Vector2.ZERO
var coyote_timer: float = 0.0
var coins_collected: int = 0
var stage_cleared: bool = false

var platforms: Array[Rect2] = [
	Rect2(0, 310, 640, 50),
	Rect2(150, 245, 120, 16),
	Rect2(320, 190, 130, 16),
	Rect2(490, 140, 120, 16),
]

var coins: Array[Vector2] = [
	Vector2(210, 220),
	Vector2(385, 165),
	Vector2(545, 112),
]

func _process(delta: float) -> void:
	var move_x := 0.0
	if Input.is_key_pressed(KEY_A) or Input.is_key_pressed(KEY_LEFT):
		move_x -= 1.0
	if Input.is_key_pressed(KEY_D) or Input.is_key_pressed(KEY_RIGHT):
		move_x += 1.0
	vel.x = move_x * 190.0
	vel.y += 760.0 * delta

	if coyote_timer > 0.0:
		coyote_timer -= delta
	if (Input.is_key_pressed(KEY_SPACE) or Input.is_key_pressed(KEY_W) or Input.is_key_pressed(KEY_UP)) and coyote_timer > 0.0:
		vel.y = -330.0
		coyote_timer = 0.0

	pos += vel * delta
	pos.x = clampf(pos.x, 12.0, 628.0)

	# 简易 AABB 平台着陆检测
	for plat in platforms:
		if pos.x >= plat.position.x - 8.0 and pos.x <= plat.end.x + 8.0:
			if vel.y >= 0.0 and pos.y + 12.0 >= plat.position.y and pos.y - vel.y * delta + 12.0 <= plat.position.y + 8.0:
				pos.y = plat.position.y - 12.0
				vel.y = 0.0
				coyote_timer = 0.12

	for i in range(coins.size() - 1, -1, -1):
		if pos.distance_to(coins[i]) < 18.0:
			coins.remove_at(i)
			coins_collected += 1

	if pos.distance_to(Vector2(580, 112)) < 22.0:
		stage_cleared = true

	queue_redraw()

func _draw() -> void:
	draw_rect(Rect2(0, 0, 640, 360), Color(0.1, 0.13, 0.2, 1.0), true)
	for plat in platforms:
		draw_rect(plat, Color(0.22, 0.72, 0.39, 1.0), true)
	for c in coins:
		draw_circle(c, 6.0, Color(1.0, 0.82, 0.35, 1.0))
	# 终点旗帜
	draw_rect(Rect2(576, 88, 8, 52), Color(0.95, 0.45, 0.35, 1.0), true)
	# 玩家角色方块
	draw_rect(Rect2(pos.x - 10, pos.y - 12, 20, 24), Color(0.26, 0.65, 0.96, 1.0), true)

func get_playtest_snapshot() -> Dictionary:
	return {
		"coins": coins_collected,
		"cleared": stage_cleared,
		"pos": [pos.x, pos.y],
	}
