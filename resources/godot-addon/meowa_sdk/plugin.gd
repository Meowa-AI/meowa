@tool
extends EditorPlugin
# Meowa Game SDK Godot 4.6 编辑器插件入口：自动注册 MeowaSDK 为全局 Autoload 单例

const AUTOLOAD_NAME := "MeowaSDK"
const AUTOLOAD_PATH := "res://addons/meowa_sdk/MeowaSDK.gd"

func _enter_tree() -> void:
	add_autoload_singleton(AUTOLOAD_NAME, AUTOLOAD_PATH)

func _exit_tree() -> void:
	remove_autoload_singleton(AUTOLOAD_NAME)
