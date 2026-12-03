// 简体中文界面词典（与 en.ts 严格保持 1:1 键对齐，禁止组件内硬编码展示文案）
export const zhCN = {
  appName: "Meowa Studio",
  nav: {
    projects: "游戏项目",
    templates: "官方模板",
    community: "游戏广场",
    settings: "模型与设置",
    newProject: "新建空白工程",
    openFolder: "打开本地工程",
  },
  theme: {
    dark: "深色",
    light: "浅色",
    eyecare: "护眼",
  },
  locale: {
    switchLabel: "EN",
  },
  home: {
    welcomeTitle: "用 AI 与双引擎打造你的游戏",
    welcomeSubtitle: "支持 Godot 4.6 原生预览、Web 游戏热重载、多模型 BYOS/BYOK 对话以及 Meowa 同源无限画布。",
    projectNamePlaceholder: "输入新游戏工程名称（如：像素幸存者）...",
    createButton: "立即创建工程",
    recentProjects: "本地工程列表",
    emptyProjects: "暂无本地工程，可在上方新建或打开已有 Godot / Web 目录。",
    engineGodot: "Godot 工程",
    engineWeb: "Web 游戏",
    engineHybrid: "双引擎混合",
    trustedBadge: "已授权运行",
    untrustedBadge: "外部导入（首次运行需确认）",
  },
  chat: {
    conversationsTitle: "对话列表",
    newConversation: "新对话",
    emptyTimeline: "描述你想实现的玩法、场景节点或数值规则，Agent 会直接读写工作区并自动记录可回滚快照。",
    inputPlaceholder: "输入指令（Enter 发送，Shift+Enter 换行）...",
    send: "发送",
    cancel: "停止",
    modeDefault: "执行模式",
    modePlan: "规划模式 (只读)",
    noModelConfigured: "未配置模型（点击配置）",
    thinkingLabel: "推理过程",
    filesChanged: "本轮变更文件",
    undoButton: "撤回此轮修改",
    undoneLabel: "已撤回",
    runningStatus: "思考与执行中...",
  },
  workbench: {
    tabCanvas: "无限画布",
    tabPreview: "实时预览",
    tabCode: "文件与代码",
    maximize: "一键铺满工作台 (85%)",
    restoreWidth: "恢复分屏比例",
    refreshFiles: "刷新目录树",
    emptyFileSelect: "从左侧目录树选择文件以审阅源码或配置。",
    truncatedNotice: "文件较大，仅展示前 256 KB 内容。",
    canvasReadyTitle: "Meowa Canonical 同源画布底座已就绪",
    canvasReadyDesc: "已初始化 .meowa/canvas 与 .gdignore 隔离规则，M4 阶段将直接挂载同源 InfiniteCanvas、策划案 (.md)、数值表 (.table.json) 与四大美术子工坊。",
    previewReadyTitle: "双引擎实时预览槽位已就绪",
    previewReadyDesc: "当前工程类型已自动识别，M2 阶段将在此槽位挂载 Godot 4.6 原生嵌入视口与 Web 游戏热重载试玩器。",
  },
  providers: {
    modalTitle: "模型服务商与自定义 API 网关",
    close: "关闭",
    builtInSection: "内置模型服务商 (BYOK)",
    customSection: "添加自定义兼容网关 (OpenAI / Anthropic / Gemini)",
    configuredTag: "已连接",
    unconfiguredTag: "未配置",
    apiKeyPlaceholder: "粘贴 API Key...",
    connectBtn: "保存连接",
    disconnectBtn: "断开",
    customNamePlaceholder: "网关名称（如 OpenRouter / DeepSeek / 本地 Ollama）",
    customBaseUrlPlaceholder: "Base URL（如 https://api.openai.com/v1）",
    customModelsPlaceholder: "模型 ID 列表，逗号分隔（如 gpt-4.1, claude-sonnet-4-5）",
    protocolOpenAIChat: "OpenAI Chat Completions",
    protocolOpenAIResponses: "OpenAI Responses",
    protocolAnthropic: "Anthropic Messages",
    protocolGoogle: "Google Generative AI",
    saveCustomBtn: "保存自定义网关",
  },
  undoModal: {
    title: "检测到未保存改动或后续文件冲突",
    subtitle: "直接回滚将覆盖以下未提交的修改，请确认是否强制回滚：",
    cancel: "保留当前状态",
    confirmOverwrite: "确认覆盖并回滚",
  },
  placeholderPages: {
    templatesDesc: "官方专供热门游戏类型模板库（幸存者肉鸽、2D 平台动作、HD-2D、卡牌构筑等）将在 M5 阶段挂载。",
    communityDesc: "独立无凭证沙箱域名托管与双端同源游戏社区广场将在 M6 阶段开放。",
  },
} as const;

/** 递归将叶子字面量放宽为 string，以便英文词典严格对齐结构 */
type WidenLeaves<T> = {
  readonly [K in keyof T]: T[K] extends string ? string : WidenLeaves<T[K]>;
};

export type TranslationDictionary = WidenLeaves<typeof zhCN>;
