// 共享仿真上下文：参数变更后防抖触发 Worker 计算，向页面分发最新结果
import { getEngine } from '../workers/engine.ts';
import type { AppState, SimResult } from '../types.ts';
import { useStore } from '../store.ts';

type ResultListener = (r: SimResult, state: AppState) => void;
type StatusListener = (busy: boolean, latencyMs: number | null) => void;

class SimController {
  private resultListeners = new Set<ResultListener>();
  private statusListeners = new Set<StatusListener>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private seq = 0;
  private latest: SimResult | null = null;
  private lastLatency: number | null = null;

  constructor() {
    useStore().subscribe(() => this.schedule());
  }

  get result(): SimResult | null {
    return this.latest;
  }

  onResult(fn: ResultListener): () => void {
    this.resultListeners.add(fn);
    if (this.latest) fn(this.latest, useStore().getState());
    return () => this.resultListeners.delete(fn);
  }

  onStatus(fn: StatusListener): () => void {
    this.statusListeners.add(fn);
    return () => this.statusListeners.delete(fn);
  }

  /** 立即重算（跳过防抖） */
  async invalidate(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    await this.run();
  }

  private schedule(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.run(), 150);
  }

  private async run(): Promise<void> {
    const seq = ++this.seq;
    const state = useStore().getState();
    this.setBusy(true);
    const t0 = performance.now();
    try {
      const result = await getEngine().runSim(state);
      if (seq !== this.seq) return; // 已有更新的请求
      this.latest = result;
      this.lastLatency = performance.now() - t0;
      for (const fn of this.resultListeners) fn(result, state);
    } catch (err) {
      console.error('仿真失败', err);
    } finally {
      if (seq === this.seq) this.setBusy(false);
    }
  }

  private setBusy(busy: boolean): void {
    for (const fn of this.statusListeners) fn(busy, this.lastLatency);
  }
}

let controller: SimController | null = null;

export function getSimController(): SimController {
  if (!controller) controller = new SimController();
  return controller;
}
