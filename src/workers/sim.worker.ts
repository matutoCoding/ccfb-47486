// ============================================================
// 仿真 Web Worker：所有计算（仿真 + 自动调优）都在这里跑，不阻塞 UI
// 说明：不引入 webworker lib（避免与 DOM lib 全局冲突），用最小结构化类型
// ============================================================
import { simulate, tuneAirRing } from '../core/model';
import type { WorkerRequest, WorkerResponse } from '../core/types';

interface WorkerScope {
  onmessage: ((ev: MessageEvent<WorkerRequest>) => void) | null;
  postMessage(message: WorkerResponse): void;
}

const scope = self as unknown as WorkerScope;

scope.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  const req = ev.data;
  try {
    if (req.kind === 'simulate') {
      const result = simulate(req.recipe);
      scope.postMessage({ kind: 'simulate', reqId: req.reqId, ok: true, result });
    } else if (req.kind === 'tune') {
      const suggestion = tuneAirRing(req.recipe, req.options ?? {});
      scope.postMessage({ kind: 'tune', reqId: req.reqId, ok: true, suggestion });
    }
  } catch (err) {
    scope.postMessage({
      kind: 'error',
      reqId: req.reqId,
      error: err instanceof Error ? `${err.name}: ${err.message}` : String(err),
    });
  }
};

export {};
