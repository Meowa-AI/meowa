// 基于操作系统级安全加密（Windows DPAPI / macOS Keychain）的桌面凭证保险箱
// 修复三方评审 P0-3：严禁将 Meowa 云端设备凭证以明文 JSON 写入磁盘

import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { safeStorage } from "electron";
import type { CredentialVaultProvider } from "../shared/credential-vault.js";

interface EncryptedVaultFile {
  readonly version: 1;
  readonly entries: Record<string, string>;
}

export class DesktopSafeCredentialVault implements CredentialVaultProvider {
  readonly isPersistent = true;
  readonly #vaultPath: string;
  /** 串行化读写修改队列，防止并发 saveSecret / deleteSecret 相互覆盖丢失密钥 */
  #queue: Promise<unknown> = Promise.resolve();

  constructor(userDataDir: string) {
    this.#vaultPath = path.join(userDataDir, "secure-vault.json");
  }

  #runSerialized<T>(task: () => Promise<T>): Promise<T> {
    const next = this.#queue.catch(() => undefined).then(task);
    this.#queue = next.catch(() => undefined);
    return next;
  }

  /** 将敏感凭证经系统级 safeStorage 加密后保存至本机安全存储文件 */
  async saveSecret(key: string, plainSecret: string): Promise<void> {
    return this.#runSerialized(async () => {
      if (!safeStorage.isEncryptionAvailable()) {
        throw new Error("当前系统环境不支持操作系统级密钥加密存储 (safeStorage unavailable)");
      }
      const encryptedBase64 = safeStorage.encryptString(plainSecret).toString("base64");
      const current = await this.#readVault();
      current.entries[key] = encryptedBase64;
      await this.#writeVault(current);
    });
  }

  /** 解密并读取指定键的敏感凭证 */
  async readSecret(key: string): Promise<string | null> {
    return this.#runSerialized(async () => {
      const current = await this.#readVault();
      const encoded = current.entries[key];
      if (!encoded) return null;
      if (!safeStorage.isEncryptionAvailable()) {
        throw new Error("当前系统环境不支持解密存储凭证");
      }
      return safeStorage.decryptString(Buffer.from(encoded, "base64"));
    });
  }

  /** 从保险箱彻底移除指定凭证 */
  async deleteSecret(key: string): Promise<void> {
    return this.#runSerialized(async () => {
      const current = await this.#readVault();
      if (!(key in current.entries)) return;
      delete current.entries[key];
      await this.#writeVault(current);
    });
  }

  async #readVault(): Promise<EncryptedVaultFile> {
    try {
      const raw = await readFile(this.#vaultPath, "utf8");
      const parsed = JSON.parse(raw) as Partial<EncryptedVaultFile>;
      if (parsed.version === 1 && parsed.entries && typeof parsed.entries === "object") {
        return { version: 1, entries: { ...parsed.entries } };
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
        throw err;
      }
    }
    return { version: 1, entries: {} };
  }

  async #writeVault(vault: EncryptedVaultFile): Promise<void> {
    await mkdir(path.dirname(this.#vaultPath), { recursive: true });
    const tempPath = `${this.#vaultPath}.${randomUUID()}.tmp`;
    await writeFile(tempPath, JSON.stringify(vault, null, 2), { encoding: "utf8", mode: 0o600 });
    await rename(tempPath, this.#vaultPath);
  }
}
