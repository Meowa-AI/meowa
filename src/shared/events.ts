// 守护进程实时事件总线：支持多客户端 SSE 订阅与短线重连增量重放
import type { RuntimeSseEvent } from "./contracts.js";

export interface SequencedRuntimeEvent {
  readonly seq: number;
  readonly event: RuntimeSseEvent;
}

const MAX_REPLAY_BUFFER = 256;

export class RuntimeEventBus {
  #seq = 0;
  readonly #buffer: SequencedRuntimeEvent[] = [];
  readonly #listeners = new Set<(item: SequencedRuntimeEvent) => void>();

  /** 发布一条新运行时事件，写入环形重放队列并广播给所有在线订阅者 */
  publish(event: RuntimeSseEvent): SequencedRuntimeEvent {
    const item: SequencedRuntimeEvent = {
      seq: ++this.#seq,
      event,
    };
    this.#buffer.push(item);
    if (this.#buffer.length > MAX_REPLAY_BUFFER) {
      this.#buffer.shift();
    }
    for (const listener of this.#listeners) {
      listener(item);
    }
    return item;
  }

  /** 获取指定序号之后的历史事件（用于前端 SSE 断线重连补偿） */
  eventsAfter(afterSeq: number): readonly SequencedRuntimeEvent[] {
    return this.#buffer.filter((item) => item.seq > afterSeq);
  }

  /** 订阅实时事件，返回取消订阅清理函数 */
  subscribe(listener: (item: SequencedRuntimeEvent) => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }
}
