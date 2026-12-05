# 自动注入游戏工程 res://addons/meowa_bridge/ 的轻量编辑器协同插件
# 负责一键置顶跳转、美术落盘零延迟重扫、未保存脏场景检测（配合 Meowa Undo 协商），以及通道 A 内存级 UndoRedo 修改 .tscn 防覆盖冲突
@tool
extends EditorPlugin

var _ws := WebSocketPeer.new()
var _connected := false
var _report_timer := 0.0
var _last_status_signature := ""
# 记录每个已打开场景上次落盘时的 UndoRedo 历史版本号，用于精确判断场景是否存在未保存修改
var _saved_scene_versions: Dictionary = {}

func _enter_tree() -> void:
	# 优先读取守护进程环境变量，外部手动打开编辑器时从 .meowa/local/godot-bridge.json 读取（被快照系统排除，零污染）
	var port_num := 0
	var token_str := OS.get_environment("MEOWA_BRIDGE_TOKEN").strip_edges()
	var port_text := OS.get_environment("MEOWA_BRIDGE_PORT").strip_edges()
	if port_text.is_valid_int():
		port_num = int(port_text)
	for bridge_cfg_path in ["res://.meowa/local/godot-bridge.json", "res://.meowa/bridge.json"]:
		if port_num > 0 and token_str != "":
			break
		if FileAccess.file_exists(bridge_cfg_path):
			var raw_cfg := FileAccess.get_file_as_string(bridge_cfg_path)
			var parsed_cfg: Variant = JSON.parse_string(raw_cfg)
			if typeof(parsed_cfg) == TYPE_DICTIONARY:
				if port_num <= 0:
					port_num = int(parsed_cfg.get("port", 0))
				if token_str == "":
					token_str = String(parsed_cfg.get("token", "")).strip_edges()
	if port_num > 0 and token_str != "":
		_ws.connect_to_url(
			"ws://127.0.0.1:%d/godot-bridge?token=%s" % [port_num, token_str.uri_encode()]
		)
	scene_changed.connect(_on_scene_changed)
	scene_closed.connect(_on_scene_closed)
	scene_saved.connect(_on_scene_saved)
	_snapshot_current_scene_version()

func _exit_tree() -> void:
	if scene_changed.is_connected(_on_scene_changed):
		scene_changed.disconnect(_on_scene_changed)
	if scene_closed.is_connected(_on_scene_closed):
		scene_closed.disconnect(_on_scene_closed)
	if scene_saved.is_connected(_on_scene_saved):
		scene_saved.disconnect(_on_scene_saved)
	if _ws.get_ready_state() == WebSocketPeer.STATE_OPEN:
		_ws.close()

func _get_scene_history_version(scene_root: Node) -> int:
	if scene_root == null:
		return 0
	var ur := get_undo_redo()
	if ur == null:
		return 0
	var hid := ur.get_object_history_id(scene_root)
	var hist := ur.get_history_undo_redo(hid)
	return hist.get_version() if hist != null else 0

func _snapshot_current_scene_version() -> void:
	var root := EditorInterface.get_edited_scene_root()
	if root != null and root.scene_file_path != "":
		if not _saved_scene_versions.has(root.scene_file_path):
			_saved_scene_versions[root.scene_file_path] = _get_scene_history_version(root)

func _on_scene_changed(scene_root: Node) -> void:
	if scene_root != null and scene_root.scene_file_path != "":
		if not _saved_scene_versions.has(scene_root.scene_file_path):
			_saved_scene_versions[scene_root.scene_file_path] = _get_scene_history_version(scene_root)
	_report_open_scenes()

func _on_scene_closed(filepath: String) -> void:
	_saved_scene_versions.erase(filepath)
	_report_open_scenes()

func _on_scene_saved(filepath: String) -> void:
	var root := EditorInterface.get_edited_scene_root()
	if root != null and root.scene_file_path == filepath:
		_saved_scene_versions[filepath] = _get_scene_history_version(root)
	_report_open_scenes(true)

func _collect_dirty_scenes() -> Array:
	var dirty: Array = []
	var root := EditorInterface.get_edited_scene_root()
	if root != null and root.scene_file_path != "":
		var cur_ver := _get_scene_history_version(root)
		var saved_ver := int(_saved_scene_versions.get(root.scene_file_path, cur_ver))
		if cur_ver != saved_ver:
			dirty.append(root.scene_file_path)
	return dirty

func _process(delta: float) -> void:
	_ws.poll()
	if _ws.get_ready_state() == WebSocketPeer.STATE_OPEN:
		if not _connected:
			_connected = true
			_report_open_scenes(true)
		_report_timer += delta
		if _report_timer >= 1.2:
			_report_timer = 0.0
			_report_open_scenes(false)
		while _ws.get_available_packet_count() > 0:
			var packet_text := _ws.get_packet().get_string_from_utf8()
			var parsed: Variant = JSON.parse_string(packet_text)
			if typeof(parsed) == TYPE_DICTIONARY:
				_dispatch_command(parsed)
	elif _connected and _ws.get_ready_state() == WebSocketPeer.STATE_CLOSED:
		_connected = false

func _report_open_scenes(force := false) -> void:
	if _ws.get_ready_state() != WebSocketPeer.STATE_OPEN:
		return
	var scenes := Array(EditorInterface.get_open_scenes())
	var dirty := _collect_dirty_scenes()
	var payload := {
		"event": "editor_scenes_status",
		"open_scenes": scenes,
		"dirty_scenes": dirty,
	}
	var sig := JSON.stringify(payload)
	if not force and sig == _last_status_signature:
		return
	_last_status_signature = sig
	_ws.send_text(sig)

func _dispatch_command(cmd: Dictionary) -> void:
	var action: String = cmd.get("action", "")
	var request_id: String = String(cmd.get("request_id", ""))
	match action:
		"focus_and_open":
			# 将原生 Godot 编辑器窗口置顶，并打开指定场景或脚本目标行
			DisplayServer.window_move_to_foreground()
			if cmd.has("scene_path") and String(cmd["scene_path"]) != "":
				EditorInterface.open_scene_from_path(String(cmd["scene_path"]))
				_snapshot_current_scene_version()
			if cmd.has("script_path") and String(cmd["script_path"]) != "":
				var script_res := load(String(cmd["script_path"])) as Script
				if script_res:
					EditorInterface.edit_script(script_res, int(cmd.get("line", 1)))
			_report_open_scenes(true)
			_send_ack(request_id, true, "Focused external Godot editor.")
		"rescan_assets":
			# 资源变更落盘后立刻重扫导入系统
			EditorInterface.get_resource_filesystem().scan()
			_send_ack(request_id, true, "Triggered EditorFileSystem scan.")
		"mutate_open_scene":
			# 通道 A：在已打开的场景内存实例上通过 UndoRedo 执行修改并立刻落盘，杜绝脏缓存冲掉 AI 代码
			var target_scene := String(cmd.get("scene_path", ""))
			var operations: Variant = cmd.get("operations", [])
			var result_msg := _apply_node_operations_with_undo(
				target_scene,
				operations if typeof(operations) == TYPE_ARRAY else []
			)
			_report_open_scenes(true)
			_send_ack(request_id, result_msg.begins_with("OK:"), result_msg)
		"reload_clean_scene":
			# 快照回滚后热刷新已打开的目标场景；若存在未保存修改且未显式 force=true，则拒绝覆盖以保护用户编辑
			var scene_path: String = cmd.get("scene_path", "")
			var force_reload := bool(cmd.get("force", false))
			var dirty_list := _collect_dirty_scenes()
			if scene_path in dirty_list and not force_reload:
				_send_ack(request_id, false, "ERR_DIRTY: Scene %s has unsaved modifications in Godot editor." % scene_path)
				return
			if scene_path in EditorInterface.get_open_scenes():
				EditorInterface.reload_scene_from_path(scene_path)
				var root := EditorInterface.get_edited_scene_root()
				if root != null and root.scene_file_path == scene_path:
					_saved_scene_versions[scene_path] = _get_scene_history_version(root)
			_report_open_scenes(true)
			_send_ack(request_id, true, "Reloaded scene from disk.")

func _send_ack(request_id: String, ok: bool, message: String) -> void:
	if request_id == "" or _ws.get_ready_state() != WebSocketPeer.STATE_OPEN:
		return
	_ws.send_text(JSON.stringify({
		"event": "command_ack",
		"request_id": request_id,
		"ok": ok,
		"message": message,
	}))

# 安全白名单解析属性值（支持 Vector2/3/4、Color、Rect2、NodePath 与基础标量，严禁调用可执行任意对象实例化的 str_to_var）
func _parse_safe_property_value(raw_val: Variant) -> Variant:
	if typeof(raw_val) != TYPE_STRING:
		return raw_val
	var s := String(raw_val).strip_edges()
	var inner := ""
	if s.begins_with("Vector2(") and s.ends_with(")"):
		inner = s.substr(8, s.length() - 9)
		var parts := inner.split(",")
		if parts.size() == 2:
			return Vector2(float(parts[0].strip_edges()), float(parts[1].strip_edges()))
	elif s.begins_with("Vector2i(") and s.ends_with(")"):
		inner = s.substr(9, s.length() - 10)
		var parts := inner.split(",")
		if parts.size() == 2:
			return Vector2i(int(parts[0].strip_edges()), int(parts[1].strip_edges()))
	elif s.begins_with("Vector3(") and s.ends_with(")"):
		inner = s.substr(8, s.length() - 9)
		var parts := inner.split(",")
		if parts.size() == 3:
			return Vector3(float(parts[0].strip_edges()), float(parts[1].strip_edges()), float(parts[2].strip_edges()))
	elif s.begins_with("Color(") and s.ends_with(")"):
		inner = s.substr(6, s.length() - 7)
		var parts := inner.split(",")
		if parts.size() == 4:
			return Color(float(parts[0].strip_edges()), float(parts[1].strip_edges()), float(parts[2].strip_edges()), float(parts[3].strip_edges()))
		elif parts.size() == 3:
			return Color(float(parts[0].strip_edges()), float(parts[1].strip_edges()), float(parts[2].strip_edges()), 1.0)
	elif s.begins_with("Rect2(") and s.ends_with(")"):
		inner = s.substr(6, s.length() - 7)
		var parts := inner.split(",")
		if parts.size() == 4:
			return Rect2(float(parts[0].strip_edges()), float(parts[1].strip_edges()), float(parts[2].strip_edges()), float(parts[3].strip_edges()))
	elif s.begins_with("NodePath(") and s.ends_with(")"):
		inner = s.substr(9, s.length() - 10).strip_edges().trim_prefix("\"").trim_suffix("\"")
		return NodePath(inner)
	return raw_val

func _apply_node_operations_with_undo(scene_path: String, operations: Array) -> String:
	if scene_path != "":
		var cur_root := EditorInterface.get_edited_scene_root()
		if cur_root == null or cur_root.scene_file_path != scene_path:
			EditorInterface.open_scene_from_path(scene_path)
	var root := EditorInterface.get_edited_scene_root()
	if root == null:
		return "ERR: No edited scene root available."
	# 强制核对打开后的场景路径精确等于目标 scene_path，防止加载失败时误改当前停留在编辑器中的其他场景
	if scene_path != "" and root.scene_file_path != scene_path:
		return "ERR: Failed to switch edited scene to %s (active is %s)." % [scene_path, root.scene_file_path]

	# 预检全部操作的目标节点与类名合法性，避免提交半截操作谎报成功
	for raw_op in operations:
		if typeof(raw_op) != TYPE_DICTIONARY:
			return "ERR: Invalid scene operation entry."
		var check_op: Dictionary = raw_op
		var check_kind := String(check_op.get("op", ""))
		match check_kind:
			"add_node":
				var p_path := String(check_op.get("parent_path", "."))
				var p_node := root if p_path == "." else root.get_node_or_null(p_path)
				var n_type := String(check_op.get("node_type", "Node2D"))
				if p_node == null:
					return "ERR: Parent node '%s' not found." % p_path
				if not ClassDB.can_instantiate(n_type):
					return "ERR: Class '%s' cannot be instantiated." % n_type
			"remove_node":
				var r_path := String(check_op.get("node_path", ""))
				var r_node := root.get_node_or_null(r_path)
				if r_node == null or r_node == root or r_node.get_parent() == null:
					return "ERR: Removable target node '%s' not found." % r_path
			"set_property":
				var sp_path := String(check_op.get("node_path", "."))
				var sp_node := root if sp_path == "." else root.get_node_or_null(sp_path)
				if sp_node == null or String(check_op.get("property", "")) == "":
					return "ERR: Target node '%s' or property name invalid." % sp_path
			"attach_script":
				var as_path := String(check_op.get("node_path", "."))
				var as_node := root if as_path == "." else root.get_node_or_null(as_path)
				var script_file := String(check_op.get("script_path", ""))
				if as_node == null or script_file == "" or not ResourceLoader.exists(script_file):
					return "ERR: Target node '%s' or script '%s' not found." % [as_path, script_file]
			_:
				return "ERR: Unsupported operation kind '%s'." % check_kind

	var undo_redo := get_undo_redo()
	undo_redo.create_action("Meowa AI Scene Mutation")
	for raw_op in operations:
		var op: Dictionary = raw_op
		var kind := String(op.get("op", ""))
		match kind:
			"add_node":
				var parent_path := String(op.get("parent_path", "."))
				var parent_node := root if parent_path == "." else root.get_node_or_null(parent_path)
				var node_type := String(op.get("node_type", "Node2D"))
				var node_name := String(op.get("node_name", "NewNode"))
				var created := ClassDB.instantiate(node_type) as Node
				created.name = node_name
				var props_dict: Variant = op.get("properties", {})
				if typeof(props_dict) == TYPE_DICTIONARY:
					for prop_key in (props_dict as Dictionary).keys():
						created.set(String(prop_key), _parse_safe_property_value((props_dict as Dictionary)[prop_key]))
				undo_redo.add_do_method(parent_node, "add_child", created)
				undo_redo.add_do_property(created, "owner", root)
				undo_redo.add_do_reference(created)
				undo_redo.add_undo_method(parent_node, "remove_child", created)
			"remove_node":
				var target_path := String(op.get("node_path", ""))
				var target_node := root.get_node_or_null(target_path)
				var parent_ref := target_node.get_parent()
				undo_redo.add_do_method(parent_ref, "remove_child", target_node)
				undo_redo.add_undo_method(parent_ref, "add_child", target_node)
				undo_redo.add_undo_property(target_node, "owner", root)
			"set_property":
				var prop_node_path := String(op.get("node_path", "."))
				var prop_node := root if prop_node_path == "." else root.get_node_or_null(prop_node_path)
				var prop_name := String(op.get("property", ""))
				var old_val: Variant = prop_node.get(prop_name)
				var new_val: Variant = _parse_safe_property_value(op.get("value"))
				undo_redo.add_do_property(prop_node, prop_name, new_val)
				undo_redo.add_undo_property(prop_node, prop_name, old_val)
			"attach_script":
				var script_node_path := String(op.get("node_path", "."))
				var script_node := root if script_node_path == "." else root.get_node_or_null(script_node_path)
				var script_res_path := String(op.get("script_path", ""))
				var loaded_script := load(script_res_path)
				undo_redo.add_do_method(script_node, "set_script", loaded_script)
				undo_redo.add_undo_method(script_node, "set_script", script_node.get_script())

	undo_redo.commit_action()
	var save_err := EditorInterface.save_scene()
	if save_err != OK:
		return "ERR: EditorInterface.save_scene() failed with error code %d." % save_err
	if root.scene_file_path != "":
		_saved_scene_versions[root.scene_file_path] = _get_scene_history_version(root)
	return "OK: Applied %d scene operation(s) in memory and saved." % operations.size()
