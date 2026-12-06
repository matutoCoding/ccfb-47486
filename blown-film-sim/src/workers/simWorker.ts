// 仿真 Worker：泡管厚度/冷却计算与建议生成都在后台线程
import { advise } from '../physics/advisor.ts';
import { simulate } from '../physics/model.ts';
import type { AdvisorReport, SimResult } from '../types.ts';

export interface WorkerRequest {
  seq: number;
  kind: 'sim' | 'advise';
  // 结构化克隆承载完整应用状态
  state: unknown;
}

export interface WorkerResponse {
  seq: number;
  kind: 'sim' | 'advise';
  result?: SimResult;
  report?: AdvisorReport;
  error?: string;
}

self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const { seq, kind, state } = e.data;
  try {
    if (kind === 'sim') {
      const result = simulate(state as Parameters<typeof simulate>[0]);
      const resp: WorkerResponse = { seq, kind, result };
      self.postMessage(resp);
    } else {
      const report = advise(state as Parameters<typeof advise>[0]);
      const resp: WorkerResponse = { seq, kind, report };
      self.postMessage(resp);
    }
  } catch (err) {
    const resp: WorkerResponse = {
      seq,
      kind,
      error: err instanceof Error ? err.message : String(err),
    };
    self.postMessage(resp);
  }
};
