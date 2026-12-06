// 仿真引擎：封装 Worker 通信；Worker 不可用时回退主线程计算
import { advise as adviseMain } from '../physics/advisor.ts';
import { simulate as simulateMain } from '../physics/model.ts';
import type { AdvisorReport, AppState, SimResult } from '../types.ts';
import SimWorker from './simWorker?worker';
import type { WorkerRequest, WorkerResponse } from './simWorker.ts';

interface Pending {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
}

class SimEngine {
  private worker: Worker | null = null;
  private seq = 0;
  private pending = new Map<number, Pending>();
  readonly workerSupported: boolean;

  constructor() {
    try {
      this.worker = new SimWorker();
      this.worker.onmessage = (e: MessageEvent<WorkerResponse>) => this.onMessage(e.data);
      this.worker.onerror = (err) => this.failAll(err.message || 'Worker 运行错误');
      this.workerSupported = true;
    } catch (err) {
      console.warn('Web Worker 初始化失败，回退主线程计算', err);
      this.worker = null;
      this.workerSupported = false;
    }
  }

  private onMessage(resp: WorkerResponse): void {
    const p = this.pending.get(resp.seq);
    if (!p) return;
    this.pending.delete(resp.seq);
    if (resp.error) {
      p.reject(new Error(resp.error));
    } else {
      p.resolve(resp.kind === 'sim' ? resp.result : resp.report);
    }
  }

  private failAll(message: string): void {
    for (const p of this.pending.values()) p.reject(new Error(message));
    this.pending.clear();
  }

  private send<T>(kind: WorkerRequest['kind'], state: AppState): Promise<T> {
    const seq = ++this.seq;
    if (!this.worker) {
      // 主线程兜底：用 setTimeout 让 UI 先完成一帧渲染
      return new Promise<T>((resolve, reject) => {
        setTimeout(() => {
          try {
            const out = kind === 'sim' ? simulateMain(state) : adviseMain(state);
            resolve(out as T);
          } catch (err) {
            reject(err instanceof Error ? err : new Error(String(err)));
          }
        }, 0);
      });
    }
    return new Promise<T>((resolve, reject) => {
      this.pending.set(seq, { resolve: resolve as (v: unknown) => void, reject });
      const req: WorkerRequest = { seq, kind, state: structuredClone(state) };
      this.worker!.postMessage(req);
    });
  }

  runSim(state: AppState): Promise<SimResult> {
    return this.send<SimResult>('sim', state);
  }

  runAdvise(state: AppState): Promise<AdvisorReport> {
    return this.send<AdvisorReport>('advise', state);
  }
}

let engine: SimEngine | null = null;

export function getEngine(): SimEngine {
  if (!engine) engine = new SimEngine();
  return engine;
}
