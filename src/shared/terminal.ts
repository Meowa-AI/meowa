// 内嵌终端会话共享契约（100% 纯 JS/TS 跨平台实现，零原生 C++ 编译依赖）

/** 终端会话运行状态 */
export type TerminalSessionStatus = "running" | "exited";

/** 终端流来源通道 */
export type TerminalOutputStream = "stdout" | "stderr" | "system";

/** 终端会话列表项摘要 */
export interface TerminalSessionSummary {
  readonly id: string;
  readonly projectId: string;
  readonly title: string;
  readonly shell: string;
  readonly cwd: string;
  readonly status: TerminalSessionStatus;
  readonly exitCode: number | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** 终端会话完整详情（含最近滚动缓冲区，便于重开面板或切页签后无损恢复输出） */
export interface TerminalSessionDetail extends TerminalSessionSummary {
  readonly buffer: string;
}

/** 创建终端会话请求 */
export interface CreateTerminalSessionRequest {
  readonly title?: string;
  /** 可选项目内子目录相对路径，省略时默认项目根目录 */
  readonly cwd?: string;
}

/** 向终端发送命令、原始输入或中断信号 */
export interface SendTerminalInputRequest {
  /** 结构化命令行（自动回显提示符并追加换行执行） */
  readonly command?: string;
  /** 原始标准输入内容（不自动追加换行，适合交互式 y/n 确认） */
  readonly data?: string;
  /** 发送中断（Ctrl+C）：终止当前前台阻塞命令并恢复可用提示符 */
  readonly interrupt?: boolean;
}
