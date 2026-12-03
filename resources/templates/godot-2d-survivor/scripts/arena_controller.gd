extends Node2D
# 像素割草幸存者核心战斗控制器（支持 WASD 移动、自动环绕飞刃、波次刷怪与自动化试玩快照）

var player_pos: Vector2 = Vector2(320.0, 180.0)
var player_speed: float = 155.0
var player_hp: int = 100
var score: int = 0
var wave: int = 1
var blade_angle: float = 0.0
var spawn_timer: float = 0.0
var enemies: Array[Dictionary] = []

func _ready() -> void:
	# 开局生成初始史莱姆波次
	for i in range(4):
		_spawn_enemy(i * 1.57)

func _process(delta: float) -> void:
	var dir := Vector2.ZERO
	if Input.is_key_pressed(KEY_W) or Input.is_key_pressed(KEY_UP):
		dir.y -= 1.0
	if Input.is_key_pressed(KEY_S) or Input.is_key_pressed(KEY_DOWN):
		dir.y += 1.0
	if Input.is_key_pressed(KEY_A) or Input.is_key_pressed(KEY_LEFT):
		dir.x -= 1.0
	if Input.is_key_pressed(KEY_D) or Input.is_key_pressed(KEY_RIGHT):
		dir.x += 1.0
	if dir.length_squared() > 0.0:
		player_pos += dir.normalized() * player_speed * delta
		player_pos.x = clampf(player_pos.x, 24.0, 616.0)
		player_pos.y = clampf(player_pos.y, 24.0, 336.0)

	blade_angle += delta * 4.2
	spawn_timer += delta
	if spawn_timer >= 1.8:
		spawn_timer = 0.0
		_spawn_enemy(blade_angle)

	var blade_pos := player_pos + Vector2(cos(blade_angle), sin(blade_angle)) * 46.0
	for i in range(enemies.size() - 1, -1, -1):
		var e: Dictionary = enemies[i]
		var epos: Vector2 = e["pos"]
		var to_player := (player_pos - epos).normalized()
		epos += to_player * float(e["speed"]) * delta
		e["pos"] = epos

		if epos.distance_to(blade_pos) < 18.0:
			enemies.remove_at(i)
			score += 10
			if score % 50 == 0:
				wave += 1
		elif epos.distance_to(player_pos) < 14.0:
			player_hp = maxi(0, player_hp - 5)
			enemies.remove_at(i)

	queue_redraw()

func _spawn_enemy(angle: float) -> void:
	var offset := Vector2(cos(angle), sin(angle)) * 210.0
	enemies.append({
		"pos": player_pos + offset,
		"speed": 48.0 + float(wave) * 6.0,
	})

func _draw() -> void:
	# 绘制竞技场深色背景与网格
	draw_rect(Rect2(0, 0, 640, 360), Color(0.08, 0.1, 0.15, 1.0), true)
	draw_circle(player_pos, 10.0, Color(0.25, 0.65, 0.96, 1.0))
	var blade_pos := player_pos + Vector2(cos(blade_angle), sin(blade_angle)) * 46.0
	draw_circle(blade_pos, 7.0, Color(1.0, 0.8, 0.45, 1.0))
	for e in enemies:
		draw_circle(e["pos"], 8.0, Color(0.9, 0.32, 0.38, 1.0))

# 供 Meowa 自动化试玩探针读取当前帧核心游戏状态
func get_playtest_snapshot() -> Dictionary:
	return {
		"hp": player_hp,
		"score": score,
		"wave": wave,
		"enemyCount": enemies.size(),
		"playerPos": [player_pos.x, player_pos.y],
	}
