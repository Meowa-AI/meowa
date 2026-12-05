# Meowa 运行时离屏帧推流、实时键鼠交互与 AI 主动试玩探针（仅在 Debug 预览态且携带握手环境变量时激活）
extends Node

# Vulkan/D3D12 texture_get_data_async 需跨越 2~3 帧交换链 Fence 才会回调（期间零 CPU 开销），
# 因此显存异步读回流水线深度（6）与后台 CPU 编码并发数（3）必须独立计量，避免触发吞吐限流
const MAX_RD_ASYNC_IN_FLIGHT := 6
const MAX_ENCODE_IN_FLIGHT := 3
const MAX_OUTBOUND_QUEUE := 4
const WS_OUTBOUND_BACKPRESSURE_LIMIT := 2 * 1024 * 1024
const PIXEL_RAW_MAX_AREA := 640 * 360
const STREAM_MAX_AREA := 1280 * 720
const STREAM_JPEG_QUALITY := 0.75

var _ws := WebSocketPeer.new()
var _connected := false
var _offscreen_mode := false
var _embed_hwnd_mode := false
var _probe_suspended_capture := false
var _embed_user_engaged := false
var _embed_agent_controlling := false
var _embed_hud_fade_sec := 0.0
var _embed_hud_panel: PanelContainer = null
var _embed_hud_label: Label = null
var _embed_is_zh := false

var _held_actions: Dictionary = {}
var _held_keys: Dictionary = {}
var _held_mouse_buttons: Dictionary = {}

var _stream_active := false
var _target_fps := 60
var _prefer_raw_pixel := false
var _last_capture_usec := 0
var _capture_seq := 0
var _design_size := Vector2i(1152, 648)
var _last_reported_size := Vector2i.ZERO
var _last_reported_captured := false
var _last_reported_hwnd := 0

var _mutex := Mutex.new()
var _rd_async_in_flight := 0
var _encode_in_flight := 0
var _last_enqueued_seq := 0
var _outbound_queue: Array[Dictionary] = []

func _init() -> void:
	if not OS.is_debug_build():
		return
	if OS.get_environment("MEOWA_PREVIEW_OFFSCREEN") == "1":
		_offscreen_mode = true
		DisplayServer.window_set_flag(DisplayServer.WINDOW_FLAG_BORDERLESS, true)
		DisplayServer.window_set_flag(DisplayServer.WINDOW_FLAG_NO_FOCUS, true)
		DisplayServer.window_set_position(Vector2i(-32000, -32000))
		DisplayServer.window_set_vsync_mode(DisplayServer.VSYNC_DISABLED)
		OS.low_processor_usage_mode = false
		Engine.max_fps = 60
	elif OS.get_environment("MEOWA_PREVIEW_EMBED_HWND") == "1":
		_embed_hwnd_mode = true
		_embed_is_zh = OS.get_environment("MEOWA_PREVIEW_LOCALE").to_lower().begins_with("zh")
		if OS.get_environment("MEOWA_PREVIEW_DISABLE_VSYNC") == "1":
			DisplayServer.window_set_vsync_mode(DisplayServer.VSYNC_DISABLED)
		OS.low_processor_usage_mode = false

func _ready() -> void:
	# 正式导出包或非预览进程在第 0 帧立即销毁自身，确保零网络监听与零内存残留
	if not OS.is_debug_build() or not OS.has_environment("MEOWA_PLAYTEST_WS_URL"):
		queue_free()
		return
	var ws_url := OS.get_environment("MEOWA_PLAYTEST_WS_URL").strip_edges()
	var token := OS.get_environment("MEOWA_PLAYTEST_TOKEN").strip_edges()
	if ws_url == "" or token == "":
		queue_free()
		return

	if OS.has_environment("MEOWA_PLAYTEST_SEED"):
		seed(int(OS.get_environment("MEOWA_PLAYTEST_SEED")))

	process_mode = Node.PROCESS_MODE_ALWAYS
	_ws.outbound_buffer_size = 8 * 1024 * 1024
	_ws.inbound_buffer_size = 1 * 1024 * 1024

	var cfg_w := maxi(64, int(ProjectSettings.get_setting("display/window/size/viewport_width", 1152)))
	var cfg_h := maxi(64, int(ProjectSettings.get_setting("display/window/size/viewport_height", 648)))
	_design_size = Vector2i(cfg_w, cfg_h)

	if (_offscreen_mode or _embed_hwnd_mode) and get_tree() != null and get_tree().root != null:
		_lock_project_design_scale_mode(get_tree().root)
		get_tree().root.propagate_notification(NOTIFICATION_APPLICATION_FOCUS_IN)
		get_tree().root.propagate_notification(NOTIFICATION_WM_WINDOW_FOCUS_IN)

	if _embed_hwnd_mode:
		_setup_embed_native_hud()
		call_deferred("_defer_guard_initial_mouse_capture")

	if not RenderingServer.frame_post_draw.is_connected(_on_frame_post_draw):
		RenderingServer.frame_post_draw.connect(_on_frame_post_draw)

	var sep := "&" if ws_url.contains("?") else "?"
	_ws.connect_to_url("%s%stoken=%s" % [ws_url, sep, token.uri_encode()])

func _exit_tree() -> void:
	_stream_active = false
	if RenderingServer.frame_post_draw.is_connected(_on_frame_post_draw):
		RenderingServer.frame_post_draw.disconnect(_on_frame_post_draw)
	_release_all_inputs()
	Input.flush_buffered_events()
	if _ws.get_ready_state() == WebSocketPeer.STATE_OPEN:
		_ws.close()

func _process(delta: float) -> void:
	_ws.poll()
	var state := _ws.get_ready_state()
	if state == WebSocketPeer.STATE_OPEN:
		if not _connected:
			_connected = true
			_send_stream_meta("playtest_ready")
		var had_input_events := false
		while _ws.get_available_packet_count() > 0:
			var raw_text := _ws.get_packet().get_string_from_utf8()
			var parsed: Variant = JSON.parse_string(raw_text)
			if typeof(parsed) == TYPE_DICTIONARY:
				if _handle_command(parsed):
					had_input_events = true
		if had_input_events:
			Input.flush_buffered_events()
		_check_and_emit_meta_change()
		_flush_encoded_frames()
	elif _connected and state == WebSocketPeer.STATE_CLOSED:
		_connected = false
		_stream_active = false
		_release_all_inputs()
		Input.flush_buffered_events()
	if _embed_hwnd_mode:
		_update_embed_hud(delta)

func _setup_embed_native_hud() -> void:
	var layer := CanvasLayer.new()
	layer.layer = 127
	layer.process_mode = Node.PROCESS_MODE_ALWAYS

	var root_ctrl := Control.new()
	root_ctrl.set_anchors_preset(Control.PRESET_FULL_RECT)
	root_ctrl.mouse_filter = Control.MOUSE_FILTER_IGNORE

	var margin := MarginContainer.new()
	margin.set_anchors_preset(Control.PRESET_BOTTOM_WIDE)
	margin.mouse_filter = Control.MOUSE_FILTER_IGNORE
	margin.add_theme_constant_override("margin_bottom", 14)

	var center := CenterContainer.new()
	center.mouse_filter = Control.MOUSE_FILTER_IGNORE

	var panel := PanelContainer.new()
	panel.mouse_filter = Control.MOUSE_FILTER_IGNORE
	var style := StyleBoxFlat.new()
	style.bg_color = Color(0.08, 0.08, 0.1, 0.78)
	style.border_color = Color(1.0, 1.0, 1.0, 0.14)
	style.set_border_width_all(1)
	style.set_corner_radius_all(999)
	style.content_margin_left = 12.0
	style.content_margin_right = 12.0
	style.content_margin_top = 4.0
	style.content_margin_bottom = 4.0
	panel.add_theme_stylebox_override("panel", style)

	var label := Label.new()
	label.mouse_filter = Control.MOUSE_FILTER_IGNORE
	label.add_theme_font_size_override("font_size", 12)
	label.add_theme_color_override("font_color", Color(0.95, 0.96, 0.98, 0.95))
	panel.add_child(label)
	center.add_child(panel)
	margin.add_child(center)
	root_ctrl.add_child(margin)
	layer.add_child(root_ctrl)
	add_child(layer)

	_embed_hud_panel = panel
	_embed_hud_label = label

func _defer_guard_initial_mouse_capture() -> void:
	if Input.mouse_mode == Input.MOUSE_MODE_CAPTURED:
		_probe_suspended_capture = true
		Input.mouse_mode = Input.MOUSE_MODE_VISIBLE

func _perform_embed_focus_release() -> void:
	_embed_user_engaged = false
	_embed_hud_fade_sec = 0.0
	if Input.mouse_mode == Input.MOUSE_MODE_CAPTURED:
		_probe_suspended_capture = true
		Input.mouse_mode = Input.MOUSE_MODE_VISIBLE
	_release_all_inputs()
	Input.flush_buffered_events()
	if _ws.get_ready_state() == WebSocketPeer.STATE_OPEN:
		_ws.send_text(JSON.stringify({ "event": "embed_release_focus" }))
		_ws.poll()

func _input(event: InputEvent) -> void:
	if not _embed_hwnd_mode:
		return
	if event is InputEventKey:
		var kev := event as InputEventKey
		var is_esc := kev.keycode == KEY_ESCAPE or kev.physical_keycode == KEY_ESCAPE
		if kev.pressed and not kev.echo and is_esc and not kev.ctrl_pressed and not kev.alt_pressed and not kev.meta_pressed:
			if kev.shift_pressed:
				get_viewport().set_input_as_handled()
				_perform_embed_focus_release()
				return
			call_deferred("_perform_embed_focus_release")
			return
	if event is InputEventMouseButton:
		var bev := event as InputEventMouseButton
		if bev.pressed and bev.button_index == MOUSE_BUTTON_LEFT and not _embed_agent_controlling:
			var was_engaged := _embed_user_engaged
			_embed_user_engaged = true
			if not was_engaged:
				_embed_hud_fade_sec = 2.4
			if _ws.get_ready_state() == WebSocketPeer.STATE_OPEN:
				_ws.send_text(JSON.stringify({ "event": "embed_focus_changed", "focused": true }))
				_ws.poll()
			if _probe_suspended_capture:
				_probe_suspended_capture = false
				if Input.mouse_mode != Input.MOUSE_MODE_CAPTURED:
					Input.mouse_mode = Input.MOUSE_MODE_CAPTURED

func _notification(what: int) -> void:
	if not _embed_hwnd_mode:
		return
	if what == NOTIFICATION_WM_WINDOW_FOCUS_OUT or what == NOTIFICATION_APPLICATION_FOCUS_OUT:
		_embed_user_engaged = false
		_embed_hud_fade_sec = 0.0
		if Input.mouse_mode == Input.MOUSE_MODE_CAPTURED:
			_probe_suspended_capture = true
			Input.mouse_mode = Input.MOUSE_MODE_VISIBLE
		_release_all_inputs()
		Input.flush_buffered_events()
		if _ws.get_ready_state() == WebSocketPeer.STATE_OPEN:
			_ws.send_text(JSON.stringify({ "event": "embed_focus_changed", "focused": false }))
			_ws.poll()

func _update_embed_hud(delta: float) -> void:
	if _embed_hud_panel == null or _embed_hud_label == null:
		return
	if _embed_agent_controlling:
		_embed_hud_label.text = "Agent 正在自动试玩验证中…" if _embed_is_zh else "Agent is playtesting the game…"
		_embed_hud_panel.visible = true
		_embed_hud_panel.modulate.a = 1.0
		return
	if not _embed_user_engaged:
		_embed_hud_label.text = (
			"点击画面操控 · 按 Esc 释放鼠标与焦点"
			if _embed_is_zh
			else "Click viewport to play · Press Esc to release focus"
		)
		_embed_hud_panel.visible = true
		_embed_hud_panel.modulate.a = 1.0
		return
	if _embed_hud_fade_sec > 0.0:
		_embed_hud_fade_sec = maxf(0.0, _embed_hud_fade_sec - delta)
		_embed_hud_label.text = (
			"按 Esc 释放鼠标与焦点"
			if _embed_is_zh
			else "Press Esc to release mouse & focus"
		)
		_embed_hud_panel.visible = _embed_hud_fade_sec > 0.02
		_embed_hud_panel.modulate.a = clampf(_embed_hud_fade_sec / 0.6, 0.0, 1.0)
	else:
		_embed_hud_panel.visible = false

func _on_frame_post_draw() -> void:
	if not _connected or _ws.get_ready_state() != WebSocketPeer.STATE_OPEN:
		return
	_flush_encoded_frames()
	if _stream_active:
		_schedule_frame_capture()

func _send_stream_meta(event_name: String) -> void:
	if _ws.get_ready_state() != WebSocketPeer.STATE_OPEN:
		return
	var win_size := DisplayServer.window_get_size()
	var is_captured := Input.mouse_mode == Input.MOUSE_MODE_CAPTURED
	var hwnd := int(DisplayServer.window_get_native_handle(DisplayServer.WINDOW_HANDLE))
	var root_win := get_tree().root if get_tree() != null else null
	var scale_mode := root_win.content_scale_mode if root_win != null else Window.CONTENT_SCALE_MODE_DISABLED
	_last_reported_size = win_size
	_last_reported_captured = is_captured
	_last_reported_hwnd = hwnd
	_ws.send_text(JSON.stringify({
		"event": event_name,
		"windowWidth": win_size.x,
		"windowHeight": win_size.y,
		"windowHandle": hwnd,
		"contentScaleMode": scale_mode,
		"mouseCaptured": is_captured,
	}))

func _check_and_emit_meta_change() -> void:
	var win_size := DisplayServer.window_get_size()
	var is_captured := Input.mouse_mode == Input.MOUSE_MODE_CAPTURED
	var hwnd := int(DisplayServer.window_get_native_handle(DisplayServer.WINDOW_HANDLE))
	if win_size != _last_reported_size or is_captured != _last_reported_captured or hwnd != _last_reported_hwnd:
		_send_stream_meta("stream_meta")

func _flush_encoded_frames() -> void:
	if _ws.get_ready_state() != WebSocketPeer.STATE_OPEN:
		return
	var packets: Array[PackedByteArray] = []
	_mutex.lock()
	while not _outbound_queue.is_empty():
		var item: Dictionary = _outbound_queue.pop_front()
		packets.append(item["pkt"])
	_mutex.unlock()
	if packets.is_empty():
		return
	var sent_any := false
	for i in range(packets.size()):
		if _ws.get_current_outbound_buffered_amount() > WS_OUTBOUND_BACKPRESSURE_LIMIT:
			continue
		_ws.send(packets[i], WebSocketPeer.WRITE_MODE_BINARY)
		sent_any = true
	if sent_any:
		_ws.poll()

func _should_use_raw_rgba(w: int, h: int) -> bool:
	if w * h > PIXEL_RAW_MAX_AREA:
		return false
	if _prefer_raw_pixel:
		return true
	var root_win := get_tree().root if get_tree() != null else null
	return root_win != null and root_win.content_scale_mode == Window.CONTENT_SCALE_MODE_VIEWPORT

func _schedule_frame_capture() -> void:
	var fps := clampi(_target_fps, 10, 60)
	var now_usec := Time.get_ticks_usec()
	if not (_offscreen_mode and fps >= 60):
		var min_gap_usec := maxi(0, int(1000000.0 / float(fps)) - 1500)
		if _last_capture_usec > 0 and (now_usec - _last_capture_usec) < min_gap_usec:
			return
	_last_capture_usec = now_usec

	_mutex.lock()
	var rd_busy := _rd_async_in_flight
	var enc_busy := _encode_in_flight
	_mutex.unlock()
	if rd_busy >= MAX_RD_ASYNC_IN_FLIGHT or enc_busy >= MAX_ENCODE_IN_FLIGHT:
		return

	var vp := get_viewport()
	if vp == null:
		return
	var flags := 1 if Input.mouse_mode == Input.MOUSE_MODE_CAPTURED else 0

	var rd := RenderingServer.get_rendering_device()
	var vp_tex := vp.get_texture()
	if vp_tex == null:
		return
	if rd != null:
		var rd_tex_rid := RenderingServer.texture_get_rd_texture(vp_tex.get_rid())
		if rd_tex_rid.is_valid():
			var tex_fmt := rd.texture_get_format(rd_tex_rid)
			var w := int(tex_fmt.width)
			var h := int(tex_fmt.height)
			var is_rgba8 := (
				tex_fmt.format == RenderingDevice.DATA_FORMAT_R8G8B8A8_UNORM
				or tex_fmt.format == RenderingDevice.DATA_FORMAT_R8G8B8A8_SRGB
			)
			if w > 0 and h > 0 and is_rgba8:
				var use_raw := _should_use_raw_rgba(w, h)
				_capture_seq += 1
				var seq := _capture_seq
				_mutex.lock()
				_rd_async_in_flight += 1
				_mutex.unlock()
				var err := rd.texture_get_data_async(
					rd_tex_rid,
					0,
					_on_async_rd_bytes.bind(w, h, use_raw, flags, seq)
				)
				if err != OK:
					_mutex.lock()
					_rd_async_in_flight = maxi(0, _rd_async_in_flight - 1)
					_mutex.unlock()
				return

	var img := vp_tex.get_image()
	if img == null or img.is_empty():
		return
	var use_raw_gl := _should_use_raw_rgba(img.get_width(), img.get_height())
	_capture_seq += 1
	var seq_gl := _capture_seq
	_mutex.lock()
	_encode_in_flight += 1
	_mutex.unlock()
	WorkerThreadPool.add_task(_encode_image_worker.bind(img, use_raw_gl, flags, seq_gl))

func _on_async_rd_bytes(
	raw_bytes: PackedByteArray,
	w: int,
	h: int,
	use_raw: bool,
	flags: int,
	seq: int
) -> void:
	_mutex.lock()
	_rd_async_in_flight = maxi(0, _rd_async_in_flight - 1)
	if raw_bytes.size() < w * h * 4 or _encode_in_flight >= MAX_ENCODE_IN_FLIGHT:
		_mutex.unlock()
		return
	_encode_in_flight += 1
	_mutex.unlock()
	WorkerThreadPool.add_task(_encode_rd_raw_worker.bind(raw_bytes, w, h, use_raw, flags, seq))

func _encode_rd_raw_worker(
	raw_bytes: PackedByteArray,
	w: int,
	h: int,
	use_raw: bool,
	flags: int,
	seq: int
) -> void:
	if use_raw:
		_store_encoded_packet(seq, _pack_frame_packet(2, w, h, flags, raw_bytes))
		return
	var img := Image.create_from_data(w, h, false, Image.FORMAT_RGBA8, raw_bytes)
	var jpg := img.save_jpg_to_buffer(STREAM_JPEG_QUALITY)
	_store_encoded_packet(seq, _pack_frame_packet(1, w, h, flags, jpg))

func _encode_image_worker(img: Image, use_raw: bool, flags: int, seq: int) -> void:
	var w := img.get_width()
	var h := img.get_height()
	if use_raw:
		if img.get_format() != Image.FORMAT_RGBA8:
			img.convert(Image.FORMAT_RGBA8)
		_store_encoded_packet(seq, _pack_frame_packet(2, w, h, flags, img.get_data()))
		return
	var jpg := img.save_jpg_to_buffer(STREAM_JPEG_QUALITY)
	_store_encoded_packet(seq, _pack_frame_packet(1, w, h, flags, jpg))

func _pack_frame_packet(fmt: int, w: int, h: int, flags: int, payload: PackedByteArray) -> PackedByteArray:
	var pkt := PackedByteArray()
	pkt.resize(8)
	pkt[0] = 0x4D
	pkt[1] = fmt & 0xFF
	pkt[2] = w & 0xFF
	pkt[3] = (w >> 8) & 0xFF
	pkt[4] = h & 0xFF
	pkt[5] = (h >> 8) & 0xFF
	pkt[6] = flags & 0xFF
	pkt[7] = (flags >> 8) & 0xFF
	pkt.append_array(payload)
	return pkt

func _store_encoded_packet(seq: int, pkt: PackedByteArray) -> void:
	_mutex.lock()
	_encode_in_flight = maxi(0, _encode_in_flight - 1)
	if seq > _last_enqueued_seq:
		_last_enqueued_seq = seq
		_outbound_queue.append({ "seq": seq, "pkt": pkt })
		while _outbound_queue.size() > MAX_OUTBOUND_QUEUE:
			_outbound_queue.pop_front()
	_mutex.unlock()

func _resolve_keycode(raw_key_name: String) -> Key:
	var key_name := raw_key_name.strip_edges()
	if key_name == "Meta" or key_name.to_upper() == "META":
		return KEY_META
	if key_name == "Capslock" or key_name == "CapsLock" or key_name.to_upper() == "CAPSLOCK":
		return KEY_CAPSLOCK
	return OS.find_keycode_from_string(key_name)

func _handle_command(cmd: Dictionary) -> bool:
	var action_type := String(cmd.get("cmd", ""))
	var req_id := String(cmd.get("request_id", ""))
	match action_type:
		"set_stream":
			_stream_active = bool(cmd.get("active", false))
			if cmd.has("target_fps"):
				_target_fps = clampi(int(cmd.get("target_fps", 60)), 10, 60)
			if cmd.has("prefer_raw_pixel"):
				_prefer_raw_pixel = bool(cmd.get("prefer_raw_pixel", false))
			if _stream_active:
				if _offscreen_mode:
					var render_size := _clamp_stream_window_size(_design_size.x, _design_size.y)
					if DisplayServer.window_get_size() != render_size:
						DisplayServer.window_set_size(render_size)
				_send_stream_meta("stream_meta")
			_reply(req_id, true, { "active": _stream_active })
			return false
		"resize_viewport":
			_handle_resize_viewport(int(cmd.get("width", 0)), int(cmd.get("height", 0)))
			_reply(req_id, true, {
				"windowWidth": DisplayServer.window_get_size().x,
				"windowHeight": DisplayServer.window_get_size().y,
			})
			return false
		"live_input":
			_apply_live_input(cmd)
			return true
		"capture_png":
			var png_res := _capture_clean_png()
			_reply(req_id, png_res.get("ok", false), png_res)
			return false
		"capture_jpeg":
			var jpg_res := _capture_fast_jpeg(float(cmd.get("quality", 0.82)))
			_reply(req_id, jpg_res.get("ok", false), jpg_res)
			return false
		"set_agent_control":
			_embed_agent_controlling = bool(cmd.get("active", false))
			_reply(req_id, true, { "active": _embed_agent_controlling })
			return false
		"escape_focus":
			if bool(cmd.get("forward_esc", true)):
				var press_esc := InputEventKey.new()
				press_esc.keycode = KEY_ESCAPE
				press_esc.physical_keycode = KEY_ESCAPE
				press_esc.key_label = KEY_ESCAPE
				press_esc.pressed = true
				Input.parse_input_event(press_esc)
				var rel_esc := InputEventKey.new()
				rel_esc.keycode = KEY_ESCAPE
				rel_esc.physical_keycode = KEY_ESCAPE
				rel_esc.key_label = KEY_ESCAPE
				rel_esc.pressed = false
				Input.parse_input_event(rel_esc)
				Input.flush_buffered_events()
			call_deferred("_perform_embed_focus_release")
			_reply(req_id, true, { "released": true })
			return true
		"input_step":
			var step_ok := _apply_input_step(cmd.get("step", {}))
			_reply(req_id, step_ok, { "applied": step_ok })
			return step_ok
		"release_all":
			_release_all_inputs()
			_reply(req_id, true, { "released": true })
			return true
		"inspect_state":
			var max_depth := int(cmd.get("max_depth", 4))
			var target_path := String(cmd.get("node_path", ""))
			var snapshot := _collect_runtime_snapshot(target_path, max_depth)
			_reply(req_id, true, snapshot)
			return false
		"apply_tuning":
			var applied_count := _apply_safe_scalar_tuning(cmd.get("values", {}))
			_reply(req_id, true, { "appliedCount": applied_count })
			return false
		_:
			_reply(req_id, false, { "error": "Unknown playtest command: %s" % action_type })
			return false

func _apply_safe_scalar_tuning(raw_values: Variant) -> int:
	# 严格限定 float / int / bool 有限标量白名单，严禁调用 str_to_var 或 Expression
	if typeof(raw_values) != TYPE_DICTIONARY:
		return 0
	var src: Dictionary = raw_values
	var safe_dict: Dictionary = {}
	for k in src.keys():
		var key_str := String(k)
		var v: Variant = src[k]
		var vt := typeof(v)
		if vt == TYPE_BOOL or vt == TYPE_INT or vt == TYPE_FLOAT:
			safe_dict[key_str] = v
	var tree := get_tree()
	if tree != null and tree.root != null:
		tree.root.set_meta("meowa_tuning", safe_dict)
		if tree.current_scene != null and tree.current_scene.has_method("_on_meowa_tuning_changed"):
			tree.current_scene.call("_on_meowa_tuning_changed", safe_dict)
	return safe_dict.size()

func _lock_project_design_scale_mode(root_win: Window) -> void:
	if root_win.content_scale_mode == Window.CONTENT_SCALE_MODE_DISABLED:
		root_win.content_scale_size = _design_size
		root_win.content_scale_mode = Window.CONTENT_SCALE_MODE_CANVAS_ITEMS
		root_win.content_scale_aspect = Window.CONTENT_SCALE_ASPECT_KEEP
	elif root_win.content_scale_aspect == Window.CONTENT_SCALE_ASPECT_IGNORE:
		root_win.content_scale_aspect = Window.CONTENT_SCALE_ASPECT_KEEP
	if _offscreen_mode and root_win.content_scale_mode != Window.CONTENT_SCALE_MODE_VIEWPORT:
		var render_size := _clamp_stream_window_size(_design_size.x, _design_size.y)
		if DisplayServer.window_get_size() != render_size:
			DisplayServer.window_set_size(render_size)

func _clamp_stream_window_size(req_w: int, req_h: int) -> Vector2i:
	var raw_w := float(maxi(64, req_w))
	var raw_h := float(maxi(64, req_h))
	var scale := minf(
		minf(1.0, 1600.0 / raw_w),
		minf(1080.0 / raw_h, sqrt(float(STREAM_MAX_AREA) / (raw_w * raw_h)))
	)
	var w := maxi(64, int(round(raw_w * scale)))
	var h := maxi(64, int(round(raw_h * scale)))
	if scale < 1.0:
		w = maxi(64, w & ~1)
		h = maxi(64, h & ~1)
	return Vector2i(w, h)

func _handle_resize_viewport(req_w: int, req_h: int) -> void:
	if req_w < 64 or req_h < 64:
		return
	var root_win := get_tree().root if get_tree() != null else null
	if root_win != null and root_win.content_scale_mode == Window.CONTENT_SCALE_MODE_VIEWPORT:
		_send_stream_meta("stream_meta")
		return
	var target_size := _clamp_stream_window_size(_design_size.x, _design_size.y)
	if DisplayServer.window_get_size() != target_size:
		DisplayServer.window_set_size(target_size)
	_send_stream_meta("stream_meta")

func _capture_clean_png() -> Dictionary:
	var vp := get_viewport()
	if vp == null or vp.get_texture() == null:
		return { "ok": false, "error": "Viewport texture unavailable." }
	var img := vp.get_texture().get_image()
	if img == null or img.is_empty():
		return { "ok": false, "error": "Empty viewport image." }
	var png_bytes := img.save_png_to_buffer()
	if png_bytes.is_empty():
		return { "ok": false, "error": "Failed to encode viewport PNG." }
	return {
		"ok": true,
		"png_base64": Marshalls.raw_to_base64(png_bytes),
		"width": img.get_width(),
		"height": img.get_height(),
	}

func _capture_fast_jpeg(quality: float) -> Dictionary:
	var vp := get_viewport()
	if vp == null or vp.get_texture() == null:
		return { "ok": false, "error": "Viewport texture unavailable." }
	var img := vp.get_texture().get_image()
	if img == null or img.is_empty():
		return { "ok": false, "error": "Empty viewport image." }
	var jpg_bytes := img.save_jpg_to_buffer(clampf(quality, 0.4, 0.95))
	if jpg_bytes.is_empty():
		return { "ok": false, "error": "Failed to encode viewport JPEG." }
	return {
		"ok": true,
		"jpeg_base64": Marshalls.raw_to_base64(jpg_bytes),
		"width": img.get_width(),
		"height": img.get_height(),
	}

func _apply_live_input(cmd: Dictionary) -> void:
	var kind := String(cmd.get("kind", ""))
	match kind:
		"mouse_motion":
			var ev := InputEventMouseMotion.new()
			var pos := Vector2(float(cmd.get("x", 0.0)), float(cmd.get("y", 0.0)))
			var rel := Vector2(float(cmd.get("relX", 0.0)), float(cmd.get("relY", 0.0)))
			ev.position = pos
			ev.global_position = pos
			ev.relative = rel
			ev.screen_relative = rel
			ev.button_mask = int(cmd.get("mask", 0)) as MouseButtonMask
			Input.parse_input_event(ev)
		"mouse_button":
			var btn_idx := int(cmd.get("button", MOUSE_BUTTON_LEFT)) as MouseButton
			var pos_btn := Vector2(float(cmd.get("x", 0.0)), float(cmd.get("y", 0.0)))
			var pressed := bool(cmd.get("pressed", false))
			var mask := int(cmd.get("mask", 0)) as MouseButtonMask
			if btn_idx in [MOUSE_BUTTON_LEFT, MOUSE_BUTTON_RIGHT, MOUSE_BUTTON_MIDDLE]:
				if pressed:
					_held_mouse_buttons[btn_idx] = pos_btn
				else:
					_held_mouse_buttons.erase(btn_idx)
			var btn_ev := InputEventMouseButton.new()
			btn_ev.position = pos_btn
			btn_ev.global_position = pos_btn
			btn_ev.button_index = btn_idx
			btn_ev.pressed = pressed
			btn_ev.double_click = bool(cmd.get("doubleClick", false))
			btn_ev.button_mask = mask
			Input.parse_input_event(btn_ev)
			if pressed and btn_idx in [
				MOUSE_BUTTON_WHEEL_UP,
				MOUSE_BUTTON_WHEEL_DOWN,
				MOUSE_BUTTON_WHEEL_LEFT,
				MOUSE_BUTTON_WHEEL_RIGHT,
			]:
				var rel_ev := InputEventMouseButton.new()
				rel_ev.position = pos_btn
				rel_ev.global_position = pos_btn
				rel_ev.button_index = btn_idx
				rel_ev.pressed = false
				rel_ev.button_mask = mask
				Input.parse_input_event(rel_ev)
		"key":
			var key_name := String(cmd.get("godotKey", ""))
			var code := _resolve_keycode(key_name)
			if code == KEY_NONE:
				return
			var key_pressed := bool(cmd.get("pressed", false))
			var is_echo := bool(cmd.get("echo", false))
			if key_pressed:
				_held_keys[code] = true
			else:
				_held_keys.erase(code)
			var key_ev := InputEventKey.new()
			key_ev.keycode = code
			key_ev.physical_keycode = code
			key_ev.key_label = code
			key_ev.unicode = int(cmd.get("unicode", 0))
			key_ev.pressed = key_pressed
			key_ev.echo = is_echo
			key_ev.shift_pressed = bool(cmd.get("shift", false))
			key_ev.ctrl_pressed = bool(cmd.get("ctrl", false))
			key_ev.alt_pressed = bool(cmd.get("alt", false))
			key_ev.meta_pressed = bool(cmd.get("meta", false))
			Input.parse_input_event(key_ev)
		"release_all":
			_release_all_inputs()

func _reply(req_id: String, ok: bool, data: Dictionary) -> void:
	if req_id == "" or _ws.get_ready_state() != WebSocketPeer.STATE_OPEN:
		return
	_ws.send_text(JSON.stringify({
		"event": "playtest_reply",
		"request_id": req_id,
		"ok": ok,
		"data": data,
	}))

func _apply_input_step(raw_step: Variant) -> bool:
	if typeof(raw_step) != TYPE_DICTIONARY:
		return false
	var step: Dictionary = raw_step
	var kind := String(step.get("kind", ""))
	match kind:
		"action":
			var act_name := String(step.get("action", ""))
			var pressed := bool(step.get("pressed", true))
			if act_name == "":
				return false
			if pressed:
				Input.action_press(act_name)
				_held_actions[act_name] = true
			else:
				Input.action_release(act_name)
				_held_actions.erase(act_name)
			var ev := InputEventAction.new()
			ev.action = act_name
			ev.pressed = pressed
			ev.strength = 1.0 if pressed else 0.0
			Input.parse_input_event(ev)
			return true
		"key":
			var key_str := String(step.get("keycode", "")).replace("KEY_", "")
			var code := _resolve_keycode(key_str)
			if code == KEY_NONE:
				return false
			var key_pressed := bool(step.get("pressed", true))
			if key_pressed:
				_held_keys[code] = true
			else:
				_held_keys.erase(code)
			var key_ev := InputEventKey.new()
			key_ev.keycode = code
			key_ev.physical_keycode = code
			key_ev.key_label = code
			key_ev.pressed = key_pressed
			Input.parse_input_event(key_ev)
			return true
		"mouse_click":
			var pos := Vector2(float(step.get("x", 0.0)), float(step.get("y", 0.0)))
			var btn_name := String(step.get("button", "left"))
			var btn_idx := MOUSE_BUTTON_LEFT
			if btn_name == "right":
				btn_idx = MOUSE_BUTTON_RIGHT
			elif btn_name == "middle":
				btn_idx = MOUSE_BUTTON_MIDDLE
			var press_ev := InputEventMouseButton.new()
			press_ev.position = pos
			press_ev.global_position = pos
			press_ev.button_index = btn_idx
			press_ev.pressed = true
			Input.parse_input_event(press_ev)
			var release_ev := InputEventMouseButton.new()
			release_ev.position = pos
			release_ev.global_position = pos
			release_ev.button_index = btn_idx
			release_ev.pressed = false
			Input.parse_input_event(release_ev)
			return true
	return false

func _release_all_inputs() -> void:
	for act_key in _held_actions.keys():
		var act_name := String(act_key)
		Input.action_release(act_name)
		var ev := InputEventAction.new()
		ev.action = act_name
		ev.pressed = false
		ev.strength = 0.0
		Input.parse_input_event(ev)
	_held_actions.clear()

	for key_code in _held_keys.keys():
		var key_ev := InputEventKey.new()
		key_ev.keycode = key_code
		key_ev.physical_keycode = key_code
		key_ev.key_label = key_code
		key_ev.pressed = false
		Input.parse_input_event(key_ev)
	_held_keys.clear()

	for btn_key in _held_mouse_buttons.keys():
		var pos_val: Vector2 = _held_mouse_buttons[btn_key]
		var btn_ev := InputEventMouseButton.new()
		btn_ev.position = pos_val
		btn_ev.global_position = pos_val
		btn_ev.button_index = int(btn_key) as MouseButton
		btn_ev.pressed = false
		Input.parse_input_event(btn_ev)
	_held_mouse_buttons.clear()

func _collect_runtime_snapshot(target_path: String, max_depth: int) -> Dictionary:
	var tree := get_tree()
	var current := tree.current_scene if tree != null else null
	var scene_path := current.scene_file_path if current != null else ""
	var nodes_out: Array = []

	if current != null:
		var start_node: Node = current
		if target_path != "" and target_path != ".":
			var found := current.get_node_or_null(target_path)
			if found != null:
				start_node = found
		_gather_nodes_recursive(current, start_node, 0, max_depth, nodes_out)

	var result := {
		"frame": Engine.get_process_frames(),
		"fps": Engine.get_frames_per_second(),
		"scenePath": scene_path,
		"nodes": nodes_out,
	}
	if current != null and current.has_method("get_meowa_playtest_snapshot"):
		var custom_val: Variant = current.call("get_meowa_playtest_snapshot")
		if typeof(custom_val) == TYPE_DICTIONARY:
			result["customSnapshot"] = custom_val
	return result

func _gather_nodes_recursive(scene_root: Node, node: Node, depth: int, max_depth: int, out_list: Array) -> void:
	if out_list.size() >= 80 or depth > max_depth or node == null:
		return
	if node == self:
		return
	var rel_path := "." if node == scene_root else String(scene_root.get_path_to(node))
	var item := {
		"path": rel_path,
		"type": node.get_class(),
	}
	if "visible" in node:
		item["visible"] = bool(node.get("visible"))
	if "global_position" in node:
		var gp: Variant = node.get("global_position")
		if typeof(gp) == TYPE_VECTOR2:
			item["globalPosition"] = { "x": gp.x, "y": gp.y }
		elif typeof(gp) == TYPE_VECTOR3:
			item["globalPosition"] = { "x": gp.x, "y": gp.y }
	if "velocity" in node:
		var vel: Variant = node.get("velocity")
		if typeof(vel) == TYPE_VECTOR2:
			item["velocity"] = { "x": vel.x, "y": vel.y }
	if node is AnimatedSprite2D:
		item["currentAnimation"] = String((node as AnimatedSprite2D).animation)
	elif node is AnimationPlayer:
		item["currentAnimation"] = String((node as AnimationPlayer).current_animation)

	var extra_props := {}
	var script_obj: Script = node.get_script()
	if script_obj != null:
		for prop_meta in script_obj.get_script_property_list():
			var pname := String(prop_meta.get("name", ""))
			if pname != "" and not pname.begins_with("_"):
				var pval: Variant = node.get(pname)
				if typeof(pval) in [TYPE_BOOL, TYPE_INT, TYPE_FLOAT, TYPE_STRING]:
					extra_props[pname] = pval
	if extra_props.size() > 0:
		item["properties"] = extra_props

	out_list.append(item)
	for child in node.get_children():
		_gather_nodes_recursive(scene_root, child, depth + 1, max_depth, out_list)
