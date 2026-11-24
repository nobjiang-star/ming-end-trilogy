export type EventListener<T> = (payload: T) => void;

/**
 * 轻量强类型事件总线，解耦引擎核、仿真状态同步、音效与 HUD 更新。
 */
export class TypedEventBus<TEventMap extends Record<string, unknown>> {
  private readonly listeners = new Map<keyof TEventMap, Set<EventListener<unknown>>>();

  public on<K extends keyof TEventMap>(
    event: K,
    listener: EventListener<TEventMap[K]>,
  ): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(listener as EventListener<unknown>);
    return () => this.off(event, listener);
  }

  public once<K extends keyof TEventMap>(
    event: K,
    listener: EventListener<TEventMap[K]>,
  ): () => void {
    const wrapped: EventListener<TEventMap[K]> = (payload) => {
      this.off(event, wrapped);
      listener(payload);
    };
    return this.on(event, wrapped);
  }

  public off<K extends keyof TEventMap>(
    event: K,
    listener: EventListener<TEventMap[K]>,
  ): void {
    const set = this.listeners.get(event);
    if (!set) return;
    set.delete(listener as EventListener<unknown>);
    if (set.size === 0) {
      this.listeners.delete(event);
    }
  }

  public emit<K extends keyof TEventMap>(event: K, payload: TEventMap[K]): void {
    const set = this.listeners.get(event);
    if (!set || set.size === 0) return;
    for (const listener of Array.from(set)) {
      (listener as EventListener<TEventMap[K]>)(payload);
    }
  }

  public clear(event?: keyof TEventMap): void {
    if (event !== undefined) {
      this.listeners.delete(event);
    } else {
      this.listeners.clear();
    }
  }
}
