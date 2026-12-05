// ============================================================
// Worker 客户端：Promise 化的仿真 / 调优请求
// ============================================================
import type {
  Recipe, SimResult, TuneSuggestion, TuneOptions, WorkerRequest, WorkerResponse,
} from './types';

interface Pending<T> {
  resolve: (v: T) => void;
  reject: (e: Error) => void;
}

export class SimWorkerClient {
  private worker: Worker;
  private seq = 0;
  private pending = new Map<number, Pending<SimResult | TuneSuggestion>>();

  constructor() {
    this.worker = new Worker(new URL('../workers/sim.worker.ts', import.meta.url), {
      type: 'module',
      name: 'blown-film-sim',
    });
    this.worker.onmessage = (ev: MessageEvent<WorkerResponse>) => {
      const msg = ev.data;
      const p = this.pending.get(msg.reqId);
      if (!p) return;
      this.pending.delete(msg.reqId);
      if (msg.kind === 'error') {
        p.reject(new Error(msg.error));
      } else if (msg.kind === 'simulate') {
        (p as Pending<SimResult>).resolve(msg.result);
      } else {
        (p as Pending<TuneSuggestion>).resolve(msg.suggestion);
      }
    };
    this.worker.onerror = (ev) => {
      const err = new Error(`Worker 运行错误: ${ev.message ?? 'unknown'}`);
      for (const [, p] of this.pending) p.reject(err);
      this.pending.clear();
    };
  }

  private post<T>(req:
    | { kind: 'simulate'; recipe: Recipe }
    | { kind: 'tune'; recipe: Recipe; options?: TuneOptions },
  ): Promise<T> {
    const reqId = ++this.seq;
    const full = { ...req, reqId } as WorkerRequest;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(reqId, { resolve: resolve as (v: SimResult | TuneSuggestion) => void, reject });
      this.worker.postMessage(full);
    });
  }

  simulate(recipe: Recipe): Promise<SimResult> {
    return this.post<SimResult>({ kind: 'simulate', recipe });
  }

  tune(recipe: Recipe, options?: TuneOptions): Promise<TuneSuggestion> {
    return this.post<TuneSuggestion>({ kind: 'tune', recipe, options });
  }

  terminate(): void {
    this.worker.terminate();
    this.pending.clear();
  }
}
