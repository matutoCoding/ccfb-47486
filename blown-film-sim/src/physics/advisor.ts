// 风环分区自动调整建议
//
// 核心方向（与现场经验及物理模型一致）：
//   偏厚分区（deviation > 0）→ 该侧冷却过强、FLH 过低 → 关小风量；
//   偏薄分区（deviation < 0）→ 该侧冷却过弱、FLH 过高 → 开大风量。
// 采用迭代固定点求解：每轮对全分区同步施加修正并重算仿真，
// 由模型自身处理全局均值归一化的耦合，保证收敛后偏差单调下降。

import {
  ADVICE_DEADBAND,
  ADVICE_GAIN,
  FLOW_MAX,
  FLOW_MIN,
  TEMP_MAX,
  TEMP_MIN,
  ZONE_COUNT,
} from '../constants.ts';
import type { AdvisorReport, AppState, ZoneSuggestion } from '../types.ts';
import { simulate, zoneRelativeThickness } from './model.ts';

/** 有限差分扰动步长（风量百分点） */
const FD_STEP = 5;
/** 最大迭代轮数 */
const MAX_ITERS = 24;
/** 单轮初始步长增益（保守，防过冲） */
const STEP_GAIN = 0.35;

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/**
 * 生成调整建议并预测调整效果。
 * 迭代结束后若偏差未下降（如全部撞到风量限位），回退为不调整。
 */
export function advise(state: AppState): AdvisorReport {
  const baseline = simulate(state);
  const before = baseline.avgAbsDeviation;

  // 1) 各分区局部灵敏度（未归一化相对厚度对风量的偏导，%/百分点，应为负）
  const sensitivity: number[] = new Array(ZONE_COUNT);
  for (let i = 0; i < ZONE_COUNT; i++) {
    const t0 = zoneRelativeThickness(state, i);
    const t1 = zoneRelativeThickness(
      state,
      i,
      clamp(state.air.flowZone[i] + FD_STEP, FLOW_MIN, FLOW_MAX),
    );
    sensitivity[i] = ((t1 - t0) / t0) * 100 / FD_STEP;
  }

  // 2) 带线搜索的迭代固定点：每轮按当前实测偏差给全分区同步小步修正，
  //    若整轮后平均偏差未下降则减半步长，保证偏差单调不增。
  const flows = state.air.flowZone.slice();
  const trial: AppState = structuredClone(state);
  let curDev = baseline.zones.map((z) => z.deviation);
  let bestAvgAbs = before;
  let bestFlows = flows.slice();
  let gain = STEP_GAIN;
  let stagnant = 0;

  for (let iter = 0; iter < MAX_ITERS; iter++) {
    const candidate = flows.slice();
    let moved = false;
    for (let i = 0; i < ZONE_COUNT; i++) {
      const s = sensitivity[i];
      if (Math.abs(curDev[i]) < ADVICE_DEADBAND || s > -0.02) continue;
      // s<0：厚区 dev>0 → delta<0 关风
      const delta = (curDev[i] / s) * gain;
      const next = clamp(candidate[i] + delta, FLOW_MIN, FLOW_MAX);
      if (Math.abs(next - candidate[i]) >= 0.05) moved = true;
      candidate[i] = next;
    }
    if (!moved) break;

    trial.air.flowZone = candidate;
    const r = simulate(trial);
    if (r.avgAbsDeviation < bestAvgAbs - 1e-4) {
      // 接受该轮
      for (let i = 0; i < ZONE_COUNT; i++) flows[i] = candidate[i];
      bestFlows = flows.slice();
      curDev = r.zones.map((z) => z.deviation);
      bestAvgAbs = r.avgAbsDeviation;
      stagnant = 0;
      gain = Math.min(STEP_GAIN, gain * 1.1);
    } else {
      // 线搜索：步长减半后重试
      gain *= 0.5;
      if (++stagnant >= 4 || gain < 0.02) break;
    }
  }

  // 回到历史最优风量
  for (let i = 0; i < ZONE_COUNT; i++) flows[i] = bestFlows[i];
  trial.air.flowZone = flows.slice();

  const afterResult = simulate(trial);
  let after = afterResult.avgAbsDeviation;

  // 3) 安全兜底：若因限位等原因未改善，则不输出风量调整
  const adjusted = flows.some((f, i) => Math.abs(f - state.air.flowZone[i]) >= 0.25);
  if (after >= before || !adjusted) {
    for (let i = 0; i < ZONE_COUNT; i++) flows[i] = state.air.flowZone[i];
  }

  // 4) 组装建议（基于原始偏差给出解释，附最终建议风量）
  const suggestions: ZoneSuggestion[] = [];
  for (let i = 0; i < ZONE_COUNT; i++) {
    const z = baseline.zones[i];
    const deltaFlow = Math.round((flows[i] - state.air.flowZone[i]) * 2) / 2;
    if (Math.abs(deltaFlow) < 0.25) continue;
    let deltaTemp = 0;
    let reason =
      z.deviation > 0
        ? `偏厚 ${z.deviation.toFixed(2)}%：该侧冷却偏强、冷冻线偏低，关小风量让拉伸吹胀更充分`
        : `偏薄 ${z.deviation.toFixed(2)}%：该侧冷却偏弱、冷冻线偏高，开大风量提前冻结定型`;

    // 风量到限位仍有残余偏差时，辅以风温（升温≈关风、降温≈加风）
    const atLimit = flows[i] >= FLOW_MAX - 0.5 || flows[i] <= FLOW_MIN + 0.5;
    if (atLimit && Math.abs(z.deviation) >= ADVICE_DEADBAND) {
      deltaTemp = clamp(z.deviation * 0.5 * ADVICE_GAIN, -8, 8);
      if (Math.abs(deltaTemp) >= 0.25) reason += '；风量已近限位，辅以风温微调';
    }

    suggestions.push({
      index: i,
      angle: z.angle,
      deviation: z.deviation,
      currentFlow: state.air.flowZone[i],
      suggestedFlow: flows[i],
      deltaFlow,
      deltaTemp: Math.round(deltaTemp * 2) / 2,
      reason,
    });
  }

  // 计入风温辅助后的最终预测
  const withTemp: AppState = structuredClone(trial);
  for (const sg of suggestions) {
    withTemp.air.tempZone[sg.index] = clamp(
      withTemp.air.tempZone[sg.index] + sg.deltaTemp,
      TEMP_MIN,
      TEMP_MAX,
    );
  }
  after = simulate(withTemp).avgAbsDeviation;

  // 5) 口模间隙诊断：均匀风量、关闭扰动后仍存在的固定方位偏差
  let dieGapNote: string | undefined;
  const uniform: AppState = structuredClone(state);
  uniform.air.flowZone = new Array(ZONE_COUNT).fill(100);
  uniform.process.disturbanceOn = false;
  const uniformResult = simulate(uniform);
  const persistent = uniformResult.zones
    .filter((z) => Math.abs(z.deviation) >= 1.0)
    .sort((a, b) => Math.abs(b.deviation) - Math.abs(a.deviation))
    .slice(0, 3);
  if (persistent.length > 0) {
    dieGapNote =
      '风环均风后仍有固定方位偏厚/偏薄，疑似口模间隙不均：' +
      persistent
        .map((z) => `${z.angle.toFixed(0)}° 方位偏差 ${z.deviation.toFixed(1)}%`)
        .join('，') +
      '；建议在口模页微调对向分区间隙。';
  }

  return {
    beforeAvgAbs: before,
    afterAvgAbs: after,
    improvementPct: before - after,
    improvementRelative: before > 0 ? ((before - after) / before) * 100 : 0,
    suggestions: suggestions.sort((a, b) => Math.abs(b.deviation) - Math.abs(a.deviation)),
    dieGapNote,
  };
}

/** 将建议落地到状态（返回新的风环配置，不修改入参） */
export function applyAdvice(state: AppState, report: AdvisorReport): AppState {
  const next: AppState = structuredClone(state);
  for (const sg of report.suggestions) {
    next.air.flowZone[sg.index] = clamp(sg.suggestedFlow, FLOW_MIN, FLOW_MAX);
    next.air.tempZone[sg.index] = clamp(
      next.air.tempZone[sg.index] + sg.deltaTemp,
      TEMP_MIN,
      TEMP_MAX,
    );
  }
  return next;
}
