// 跨进程安全凭据保险箱契约与进程间 IPC 代理消息定义
// 统一收口守护进程内全部 4 条凭据读写链至 Electron 主进程 safeStorage（Windows DPAPI / macOS Keychain）

/** 统一凭据保险箱提供方接口（主进程 safeStorage IPC 客户端与测试内存保险箱共用） */
export interface CredentialVaultProvider {
  /** 标识当前保险箱是否具备跨进程重启的系统级加密持久化能力 */
  readonly isPersistent: boolean;
  /** 保存或更新指定键的敏感凭据（严禁以明文写入磁盘） */
  saveSecret(key: string, plainSecret: string): Promise<void>;
  /** 读取并解密指定键的敏感凭据，不存在时返回 null */
  readSecret(key: string): Promise<string | null>;
  /** 彻底删除指定键的敏感凭据 */
  deleteSecret(key: string): Promise<void>;
}

/** 守护进程向 Electron 主进程发起的凭据操作 IPC 请求 */
export interface DaemonVaultIpcRequest {
  readonly channel: "meowa:vault-op";
  readonly requestId: string;
  readonly op: "save" | "read" | "delete";
  readonly key: string;
  readonly secret?: string;
}

/** Electron 主进程向守护进程回传的凭据操作 IPC 响应 */
export interface DaemonVaultIpcResponse {
  readonly channel: "meowa:vault-reply";
  readonly requestId: string;
  readonly ok: boolean;
  readonly value?: string | null;
  readonly error?: string;
}

/**
 * 纯内存零落盘凭据保险箱：
 * 用于单元测试或未挂载 Electron 宿主的独立开发态守护进程，保证任何场景下均绝不向磁盘写入明文密钥。
 */
export class InMemoryCredentialVault implements CredentialVaultProvider {
  readonly isPersistent = false;
  readonly #entries = new Map<string, string>();

  async saveSecret(key: string, plainSecret: string): Promise<void> {
    this.#entries.set(key, plainSecret);
  }

  async readSecret(key: string): Promise<string | null> {
    return this.#entries.get(key) ?? null;
  }

  async deleteSecret(key: string): Promise<void> {
    this.#entries.delete(key);
  }
}

/**
 * 执行“写入加密保险箱 -> 回读解密校验 -> 返回确认”的安全迁移辅助函数：
 * 仅在回读校验 100% 匹配后才允许调用方擦除磁盘历史旧凭据文件，杜绝迁移中途丢密钥。
 */
export async function saveAndVerifyVaultSecret(
  vault: CredentialVaultProvider,
  key: string,
  plainSecret: string,
): Promise<void> {
  await vault.saveSecret(key, plainSecret);
  const verified = await vault.readSecret(key);
  if (verified !== plainSecret) {
    throw new Error(`安全保险箱写入回读校验失败 (key=${key})`);
  }
}
