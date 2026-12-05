// 编排 Godot 运行时离屏帧流广播、实时键鼠转发、防卡键回收与 AI 试玩断言
import { randomUUID } from "node:crypto";
import type {
  GodotPlaytestAssertion,
  GodotPlaytestAssertionResult,
  GodotPlaytestResult,
  GodotPlaytestStep,
  GodotRuntimeNodeState,
  GodotRuntimeSnapshot,
} from "../../shared/godot.js";
import { WS_OPEN, type MinimalWebSocket } from "./ws-connection.js";

const VIEWER_WS_BACKPRESSURE_BYTES = 2 * 1024 * 1024;
const PROBE_INPUT_BACKPRESSURE_BYTES = 256 * 1024;

interface PendingPlaytestReply {
  readonly resolve: (data: Record<string, unknown>) => void;
  readonly reject: (error: Error) => void;
}

interface ViewerSessionState {
  active: boolean;
  targetFps: number;
  preferRawPixel: boolean;
}

function delayMs(ms: number): Promise<void> {
  const clamped = Math.max(0, Math.min(15_000, Math.round(ms)));
  if (clamped === 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, clamped));
}

interface PropertyLookupResult {
  readonly found: boolean;
  readonly value: unknown;
}

/** 精确读取节点或自定义快照属性，显式区分“属性不存在”与实际属性值，杜绝 undefined != expected 假阳性 */
function lookupNodePropertyValue(
  node: GodotRuntimeNodeState | undefined,
  customSnapshot: Readonly<Record<string, unknown>> | undefined,
  nodePath: string,
  property: string,
): PropertyLookupResult {
  if (nodePath === "$custom" || nodePath === "customSnapshot") {
    if (!customSnapshot || !Object.prototype.hasOwnProperty.call(customSnapshot, property)) {
      return { found: false, value: undefined };
    }
    return { found: true, value: customSnapshot[property] };
  }
  if (!node) return { found: false, value: undefined };
  if (property === "globalPosition.x" || property === "position.x") {
    return node.globalPosition
      ? { found: true, value: node.globalPosition.x }
      : { found: false, value: undefined };
  }
  if (property === "globalPosition.y" || property === "position.y") {
    return node.globalPosition
      ? { found: true, value: node.globalPosition.y }
      : { found: false, value: undefined };
  }
  if (property === "velocity.x") {
    return node.velocity
      ? { found: true, value: node.velocity.x }
      : { found: false, value: undefined };
  }
  if (property === "velocity.y") {
    return node.velocity
      ? { found: true, value: node.velocity.y }
      : { found: false, value: undefined };
  }
  if (property === "visible") {
    return typeof node.visible === "boolean"
      ? { found: true, value: node.visible }
      : { found: false, value: undefined };
  }
  if (property === "currentAnimation" || property === "animation") {
    return typeof node.currentAnimation === "string"
      ? { found: true, value: node.currentAnimation }
      : { found: false, value: undefined };
  }
  if (property === "type") {
    return typeof node.type === "string"
      ? { found: true, value: node.type }
      : { found: false, value: undefined };
  }
  if (node.properties && Object.prototype.hasOwnProperty.call(node.properties, property)) {
    return { found: true, value: node.properties[property] };
  }
  return { found: false, value: undefined };
}

function compareValues(
  actual: unknown,
  operator: GodotPlaytestAssertion["operator"],
  expected: number | string | boolean,
): boolean {
  // 强制要求实际值类型与期望标量类型兼容，防止 null/对象与数字做不等比较时假通过
  if (typeof actual !== typeof expected) {
    return false;
  }
  if (operator === "==") return actual === expected;
  if (operator === "!=") return actual !== expected;
  if (typeof actual !== "number" || typeof expected !== "number") return false;
  if (operator === ">") return actual > expected;
  if (operator === ">=") return actual >= expected;
  if (operator === "<") return actual < expected;
  if (operator === "<=") return actual <= expected;
  return false;
}

/** 评估试玩结束后的场景节点属性断言列表，供 AI 回归测试自动判定玩法逻辑是否达标 */
export function evaluatePlaytestAssertions(
  snapshot: GodotRuntimeSnapshot | null,
  assertions: readonly GodotPlaytestAssertion[],
): readonly GodotPlaytestAssertionResult[] {
  if (assertions.length === 0) return [];
  return assertions.map((assertion) => {
    if (!snapshot) {
      return {
        assertion,
        passed: false,
        actualValue: null,
        detail: "Runtime snapshot unavailable.",
      };
    }

    const normalizedTarget = assertion.nodePath.trim() || ".";
    let targetNode: GodotRuntimeNodeState | undefined;

    if (normalizedTarget !== "$custom" && normalizedTarget !== "customSnapshot") {
      const exactMatches = snapshot.nodes.filter((n) => n.path === normalizedTarget);
      if (exactMatches.length === 1) {
        targetNode = exactMatches[0];
      } else if (exactMatches.length > 1) {
        return {
          assertion,
          passed: false,
          actualValue: null,
          detail: `Ambiguous node path "${normalizedTarget}" matched ${String(exactMatches.length)} nodes.`,
        };
      } else {
        const suffixMatches = snapshot.nodes.filter((n) =>
          n.path.endsWith(`/${normalizedTarget}`),
        );
        if (suffixMatches.length === 0) {
          return {
            assertion,
            passed: false,
            actualValue: null,
            detail: `Target node "${normalizedTarget}" does not exist in runtime scene tree.`,
          };
        }
        if (suffixMatches.length > 1) {
          return {
            assertion,
            passed: false,
            actualValue: null,
            detail: `Ambiguous relative node path "${normalizedTarget}" matched ${String(suffixMatches.length)} nodes (${suffixMatches.map((m) => m.path).join(", ")}).`,
          };
        }
        targetNode = suffixMatches[0];
      }
    }

    const lookup = lookupNodePropertyValue(
      targetNode,
      snapshot.customSnapshot,
      normalizedTarget,
      assertion.property,
    );
    if (!lookup.found) {
      return {
        assertion,
        passed: false,
        actualValue: null,
        detail: `Property "${assertion.property}" does not exist on "${normalizedTarget}".`,
      };
    }

    const actualValue = lookup.value;
    const passed = compareValues(actualValue, assertion.operator, assertion.expected);
    return {
      assertion,
      passed,
      actualValue: actualValue ?? null,
      detail: passed
        ? `Assertion passed: ${assertion.nodePath}.${assertion.property} (${String(actualValue)}) ${assertion.operator} ${String(assertion.expected)}`
        : `Assertion failed: expected ${assertion.nodePath}.${assertion.property} ${assertion.operator} ${String(assertion.expected)}, got ${String(actualValue)}`,
    };
  });
}

/** 统一管理运行中 Godot 预览进程的 playtest_probe.gd 会话、Canvas 帧流广播与实时输入中继 */
export class PlaytestController {
  #socket: MinimalWebSocket | null = null;
  #ready = false;
  #readyWaiters: Array<() => void> = [];
  readonly #pendingReplies = new Map<string, PendingPlaytestReply>();
  readonly #viewers = new Map<MinimalWebSocket, ViewerSessionState>();
  #latestFramePacket: Buffer | null = null;
  #latestMetaJson: string | null = null;
  #windowHandle: number | null = null;
  #agentControlling = false;

  isConnected(): boolean {
    return this.#socket !== null && this.#socket.readyState === WS_OPEN && this.#ready;
  }

  getWindowHandle(): number | null {
    return this.#windowHandle;
  }

  attachSocket(ws: MinimalWebSocket): void {
    this.detachSocket();
    this.#socket = ws;
    this.#ready = true;
    this.#flushReadyWaiters();

    ws.on("message", (rawData, isBinary) => {
      if (isBinary) {
        this.#latestFramePacket = rawData;
        this.#broadcastFrameToViewers(rawData);
        return;
      }

      try {
        const text = rawData.toString("utf8");
        const parsed = JSON.parse(text) as {
          event?: string;
          request_id?: string;
          ok?: boolean;
          data?: Record<string, unknown>;
          windowWidth?: number;
          windowHeight?: number;
          windowHandle?: number;
          contentScaleMode?: number;
          mouseCaptured?: boolean;
          focused?: boolean;
        };
        if (parsed.event === "playtest_ready" || parsed.event === "stream_meta") {
          this.#ready = true;
          if (typeof parsed.windowHandle === "number" && parsed.windowHandle > 0) {
            this.#windowHandle = parsed.windowHandle;
          }
          this.#flushReadyWaiters();
          const metaPayload = JSON.stringify({
            event: "stream_meta",
            windowWidth: parsed.windowWidth ?? 1280,
            windowHeight: parsed.windowHeight ?? 720,
            windowHandle: this.#windowHandle,
            contentScaleMode: parsed.contentScaleMode ?? 0,
            mouseCaptured: parsed.mouseCaptured === true,
          });
          this.#latestMetaJson = metaPayload;
          this.#broadcastTextToViewers(metaPayload);
          if (parsed.event === "playtest_ready") {
            this.#syncDesiredStreamToProbe();
          }
          return;
        }
        if (parsed.event === "embed_release_focus") {
          this.#broadcastTextToViewers(JSON.stringify({ event: "embed_release_focus" }));
          return;
        }
        if (parsed.event === "embed_focus_changed") {
          this.#broadcastTextToViewers(
            JSON.stringify({ event: "embed_focus_changed", focused: parsed.focused === true }),
          );
          return;
        }
        if (parsed.event === "playtest_reply" && parsed.request_id) {
          const waiter = this.#pendingReplies.get(parsed.request_id);
          if (waiter) {
            this.#pendingReplies.delete(parsed.request_id);
            if (parsed.ok !== false) {
              waiter.resolve(parsed.data ?? {});
            } else {
              waiter.reject(
                new Error(String(parsed.data?.error ?? "Godot playtest probe command failed.")),
              );
            }
          }
        }
      } catch {
        // 忽略异常控制报文
      }
    });

    ws.on("close", () => {
      if (this.#socket === ws) {
        this.detachSocket();
      }
    });
  }

  attachViewerSocket(viewerWs: MinimalWebSocket): void {
    this.#viewers.set(viewerWs, {
      active: true,
      targetFps: 60,
      preferRawPixel: false,
    });

    if (this.#latestMetaJson && viewerWs.readyState === WS_OPEN) {
      viewerWs.send(this.#latestMetaJson, { binary: false });
    }
    if (this.#agentControlling && viewerWs.readyState === WS_OPEN) {
      viewerWs.send(JSON.stringify({ event: "agent_control", active: true }), { binary: false });
    }
    if (this.#latestFramePacket && viewerWs.readyState === WS_OPEN) {
      viewerWs.send(this.#latestFramePacket, { binary: true });
    }
    this.#syncDesiredStreamToProbe();

    viewerWs.on("message", (rawData, isBinary) => {
      if (isBinary) return;
      try {
        const msg = JSON.parse(rawData.toString("utf8")) as Record<string, unknown>;
        this.#handleViewerMessage(viewerWs, msg);
      } catch {
        // 忽略格式错误消息
      }
    });

    const cleanup = () => {
      if (!this.#viewers.has(viewerWs)) return;
      this.#viewers.delete(viewerWs);
      this.#syncDesiredStreamToProbe();
      if (!this.#hasActiveViewer()) {
        this.#sendFireAndForgetToProbe({ cmd: "live_input", kind: "release_all" });
      }
    };

    viewerWs.on("close", cleanup);
    viewerWs.on("error", cleanup);
  }

  #hasActiveViewer(): boolean {
    for (const state of this.#viewers.values()) {
      if (state.active) return true;
    }
    return false;
  }

  #handleViewerMessage(viewerWs: MinimalWebSocket, msg: Record<string, unknown>): void {
    const state = this.#viewers.get(viewerWs);
    if (!state) return;

    const msgType = typeof msg.type === "string" ? msg.type : "";
    switch (msgType) {
      case "set_stream": {
        state.active = msg.active !== false;
        if (typeof msg.targetFps === "number") {
          state.targetFps = Math.max(10, Math.min(60, Math.round(msg.targetFps)));
        }
        if (typeof msg.preferRawPixel === "boolean") {
          state.preferRawPixel = msg.preferRawPixel;
        }
        this.#syncDesiredStreamToProbe();
        if (!state.active && !this.#hasActiveViewer()) {
          this.#sendFireAndForgetToProbe({ cmd: "live_input", kind: "release_all" });
        }
        return;
      }
      case "resize": {
        const width = typeof msg.width === "number" ? Math.round(msg.width) : 0;
        const height = typeof msg.height === "number" ? Math.round(msg.height) : 0;
        if (width >= 64 && height >= 64) {
          void this.#sendProbeCommand("resize_viewport", { width, height }).catch(() => {});
        }
        return;
      }
      case "escape_focus": {
        this.#sendFireAndForgetToProbe({
          cmd: "escape_focus",
          forward_esc: msg.forwardEsc !== false,
        });
        return;
      }
      case "mouse_motion":
      case "mouse_button":
      case "key":
      case "release_all": {
        if (this.#agentControlling && msgType !== "release_all") {
          return;
        }
        this.#sendFireAndForgetToProbe({
          ...msg,
          cmd: "live_input",
          kind: msgType,
        });
        return;
      }
      default:
        return;
    }
  }

  #syncDesiredStreamToProbe(): void {
    if (!this.isConnected()) return;
    let anyActive = false;
    let maxFps = 30;
    let preferRawPixel = false;
    for (const [ws, st] of this.#viewers.entries()) {
      if (ws.readyState === WS_OPEN && st.active) {
        anyActive = true;
        if (st.targetFps > maxFps) maxFps = st.targetFps;
        if (st.preferRawPixel) preferRawPixel = true;
      }
    }
    void this.#sendProbeCommand("set_stream", {
      active: anyActive,
      target_fps: maxFps,
      prefer_raw_pixel: preferRawPixel,
    }).catch(() => {});
  }

  #sendFireAndForgetToProbe(payload: Record<string, unknown>): void {
    const ws = this.#socket;
    if (!ws || ws.readyState !== WS_OPEN) return;
    if (ws.bufferedAmount > PROBE_INPUT_BACKPRESSURE_BYTES && payload.kind === "mouse_motion") {
      return;
    }
    ws.send(JSON.stringify(payload), { binary: false });
  }

  #broadcastFrameToViewers(packet: Buffer): void {
    for (const [viewerWs, state] of this.#viewers.entries()) {
      if (!state.active || viewerWs.readyState !== WS_OPEN) continue;
      if (viewerWs.bufferedAmount > VIEWER_WS_BACKPRESSURE_BYTES) continue;
      viewerWs.send(packet, { binary: true });
    }
  }

  #broadcastTextToViewers(jsonText: string): void {
    for (const viewerWs of this.#viewers.keys()) {
      if (viewerWs.readyState === WS_OPEN) {
        viewerWs.send(jsonText, { binary: false });
      }
    }
  }

  detachSocket(): void {
    for (const waiter of this.#pendingReplies.values()) {
      waiter.reject(new Error("Godot playtest probe disconnected."));
    }
    this.#pendingReplies.clear();
    if (this.#socket && this.#socket.readyState === WS_OPEN) {
      this.#socket.close();
    }
    this.#socket = null;
    this.#ready = false;
    this.#latestFramePacket = null;
    this.#latestMetaJson = null;
    this.#windowHandle = null;
  }

  closeAllViewers(): void {
    for (const viewerWs of this.#viewers.keys()) {
      if (viewerWs.readyState === WS_OPEN) {
        viewerWs.close();
      }
    }
    this.#viewers.clear();
  }

  #flushReadyWaiters(): void {
    const waiters = this.#readyWaiters.splice(0, this.#readyWaiters.length);
    for (const fn of waiters) fn();
  }

  async waitForConnection(timeoutMs = 5000): Promise<boolean> {
    if (this.isConnected()) return true;
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        this.#readyWaiters = this.#readyWaiters.filter((fn) => fn !== onReady);
        resolve(this.isConnected());
      }, timeoutMs);
      const onReady = () => {
        clearTimeout(timer);
        resolve(true);
      };
      this.#readyWaiters.push(onReady);
    });
  }

  #sendProbeCommand(
    cmd: string,
    payload: Record<string, unknown> = {},
    timeoutMs = 6000,
  ): Promise<Record<string, unknown>> {
    const ws = this.#socket;
    if (!ws || ws.readyState !== WS_OPEN) {
      return Promise.reject(
        new Error(
          "Godot runtime playtest probe is not connected. Start preview first via godot_run_preview.",
        ),
      );
    }
    const requestId = randomUUID();
    return new Promise<Record<string, unknown>>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pendingReplies.delete(requestId);
        reject(new Error(`Timed out waiting for Godot playtest probe (${cmd}).`));
      }, timeoutMs);
      this.#pendingReplies.set(requestId, {
        resolve: (data) => {
          clearTimeout(timer);
          resolve(data);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
      ws.send(JSON.stringify({ ...payload, cmd, request_id: requestId }), { binary: false });
    });
  }

  async capturePngBase64(): Promise<string | null> {
    const connected = await this.waitForConnection(3000);
    if (!connected) return null;
    try {
      const raw = await this.#sendProbeCommand("capture_png", {}, 5000);
      return typeof raw.png_base64 === "string" && raw.png_base64.length > 0
        ? raw.png_base64
        : null;
    } catch {
      return null;
    }
  }

  async captureJpegBuffer(quality = 0.82): Promise<Buffer | null> {
    const connected = await this.waitForConnection(1200);
    if (!connected) return null;
    try {
      const raw = await this.#sendProbeCommand("capture_jpeg", { quality }, 1500);
      if (typeof raw.jpeg_base64 === "string" && raw.jpeg_base64.length > 0) {
        return Buffer.from(raw.jpeg_base64, "base64");
      }
      return null;
    } catch {
      return null;
    }
  }

  /** 向已连接的 Godot 预览探针推送实时手感标量字典（仅接受 number / boolean） */
  async pushLiveTuning(values: Readonly<Record<string, number | boolean>>): Promise<boolean> {
    if (!this.isConnected()) return false;
    try {
      await this.#sendProbeCommand("apply_tuning", { values }, 1500);
      return true;
    } catch {
      return false;
    }
  }

  async inspectState(
    options: {
      readonly nodePath?: string;
      readonly maxDepth?: number;
    } = {},
  ): Promise<GodotRuntimeSnapshot> {
    const connected = await this.waitForConnection(3000);
    if (!connected) {
      throw new Error("Godot runtime playtest probe is not connected.");
    }
    const raw = await this.#sendProbeCommand("inspect_state", {
      ...(options.nodePath ? { node_path: options.nodePath } : {}),
      max_depth: options.maxDepth ?? 4,
    });
    return {
      frame: typeof raw.frame === "number" ? raw.frame : 0,
      fps: typeof raw.fps === "number" ? raw.fps : 0,
      scenePath: typeof raw.scenePath === "string" ? raw.scenePath : "",
      nodes: Array.isArray(raw.nodes) ? (raw.nodes as GodotRuntimeNodeState[]) : [],
      ...(raw.customSnapshot && typeof raw.customSnapshot === "object"
        ? { customSnapshot: raw.customSnapshot as Record<string, unknown> }
        : {}),
    };
  }

  async executePlaytestSteps(input: {
    readonly steps: readonly GodotPlaytestStep[];
    readonly assertions?: readonly GodotPlaytestAssertion[];
    readonly captureFrameFn?: () => Promise<string | null>;
    readonly getErrorSnapshotFn?: () => readonly string[];
  }): Promise<GodotPlaytestResult> {
    const connected = await this.waitForConnection(5000);
    if (!connected) {
      throw new Error(
        "Godot runtime playtest probe is not connected. Run godot_run_preview before sending playtest inputs.",
      );
    }

    const errorsBefore = new Set(input.getErrorSnapshotFn?.() ?? []);
    let stepsExecuted = 0;
    this.#agentControlling = true;
    this.#broadcastTextToViewers(JSON.stringify({ event: "agent_control", active: true }));
    void this.#sendProbeCommand("set_agent_control", { active: true }).catch(() => {});

    try {
      await this.#sendProbeCommand("release_all").catch(() => {});
      for (const step of input.steps) {
        if (step.kind === "wait") {
          await delayMs(step.durationMs);
          stepsExecuted += 1;
          continue;
        }

        await this.#sendProbeCommand("input_step", { step });
        if (step.durationMs && step.durationMs > 0) {
          await delayMs(step.durationMs);
          if (step.kind === "action" && step.pressed !== false) {
            await this.#sendProbeCommand("input_step", {
              step: { kind: "action", action: step.action, pressed: false },
            });
          } else if (step.kind === "key" && step.pressed !== false) {
            await this.#sendProbeCommand("input_step", {
              step: { kind: "key", keycode: step.keycode, pressed: false },
            });
          }
        }
        stepsExecuted += 1;
      }
    } finally {
      this.#agentControlling = false;
      this.#broadcastTextToViewers(JSON.stringify({ event: "agent_control", active: false }));
      void this.#sendProbeCommand("set_agent_control", { active: false }).catch(() => {});
      await this.#sendProbeCommand("release_all").catch(() => {});
    }

    const snapshot = await this.inspectState().catch(() => null);
    const capturedFramePngBase64 = input.captureFrameFn ? await input.captureFrameFn() : null;
    const currentErrors = input.getErrorSnapshotFn?.() ?? [];
    const newErrors = currentErrors.filter((msg) => !errorsBefore.has(msg));
    const assertionResults = evaluatePlaytestAssertions(snapshot, input.assertions ?? []);
    const assertionsOk = assertionResults.every((item) => item.passed);

    return {
      ok: newErrors.length === 0 && assertionsOk,
      stepsExecuted,
      snapshot,
      capturedFramePngBase64,
      newErrors,
      assertionResults,
    };
  }
}
