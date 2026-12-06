// 物理模型方向性测试（零依赖，node --test 直接运行 TS）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDefaultState } from '../src/data/seed.ts';
import { simulate } from '../src/physics/model.ts';
import { advise, applyAdvice } from '../src/physics/advisor.ts';
import { FLOW_MAX, FLOW_MIN, ZONE_COUNT } from '../src/constants.ts';
import type { AppState } from '../src/types.ts';

function clone(s: AppState): AppState {
  return structuredClone(s);
}

test('均匀工况下厚度偏差应接近零', () => {
  const state = buildDefaultState();
  state.process.disturbanceOn = false;
  state.air.flowZone = new Array(ZONE_COUNT).fill(100);
  state.air.tempZone = new Array(ZONE_COUNT).fill(25);
  state.die.gapZone = new Array(ZONE_COUNT).fill(1);
  const r = simulate(state);
  assert.ok(r.avgAbsDeviation < 0.01, `平均绝对偏差应≈0，实际 ${r.avgAbsDeviation}`);
  assert.ok(r.rangePct < 0.01, `极差应≈0，实际 ${r.rangePct}`);
  // 名义膜厚 = 口模间隙 / DDR，单位 μm
  const expected = (state.die.gap / state.process.ddr) * 1000;
  assert.ok(Math.abs(r.avgThickness - expected) < 0.01);
});

test('核心方向：单区加大风量 → 该侧膜变厚（FLH 降低，保留厚度）', () => {
  const base = buildDefaultState();
  base.process.disturbanceOn = false;
  const high = clone(base);
  high.air.flowZone[0] = 130;
  const rb = simulate(base);
  const rh = simulate(high);
  assert.ok(rh.zones[0].flh < rb.zones[0].flh, '加风后 FLH 应降低');
  assert.ok(rh.zones[0].thickness > rb.zones[0].thickness, '加风侧应偏厚');
  assert.ok(rh.zones[0].deviation > 0, '加风侧偏差应为正');
});

test('核心方向：单区关小风量 → 该侧膜变薄', () => {
  const base = buildDefaultState();
  base.process.disturbanceOn = false;
  const low = clone(base);
  low.air.flowZone[0] = 70;
  const rb = simulate(base);
  const rl = simulate(low);
  assert.ok(rl.zones[0].flh > rb.zones[0].flh, '关风后 FLH 应升高');
  assert.ok(rl.zones[0].thickness < rb.zones[0].thickness, '关风侧应偏薄');
});

test('风温升高（冷却变弱）→ FLH 升高、膜变薄', () => {
  const base = buildDefaultState();
  base.process.disturbanceOn = false;
  const hot = clone(base);
  hot.air.tempZone[0] = 45;
  const rb = simulate(base);
  const rh = simulate(hot);
  assert.ok(rh.zones[0].flh > rb.zones[0].flh);
  assert.ok(rh.zones[0].thickness < rb.zones[0].thickness);
});

test('口模间隙局部偏大 → 该侧固定偏厚（与风环无关）', () => {
  const state = buildDefaultState();
  state.process.disturbanceOn = false;
  state.die.gapZone[6] = 1.08;
  const r = simulate(state);
  assert.ok(r.zones[6].deviation > 3, `该侧应明显偏厚，实际 ${r.zones[6].deviation}%`);
  // 均风后依然偏厚 → 顾问应给出口模诊断
  const report = advise(state);
  assert.ok(report.dieGapNote && report.dieGapNote.includes('口模间隙'));
});

test('自动建议应用后：厚度平均绝对偏差必须下降', () => {
  const state = buildDefaultState(); // 默认带周向扰动
  const before = simulate(state).avgAbsDeviation;
  assert.ok(before > 1, '扰动工况应存在可观测偏差');
  const report = advise(state);
  assert.ok(report.suggestions.length > 0, '应产出调整建议');
  const fixed = applyAdvice(state, report);
  const after = simulate(fixed).avgAbsDeviation;
  assert.ok(
    after < before,
    `调整后偏差必须下降：before=${before.toFixed(3)}% after=${after.toFixed(3)}%`,
  );
  assert.ok(
    report.improvementRelative > 40,
    `改善幅度应超过 40%，实际 ${report.improvementRelative.toFixed(1)}%`,
  );
});

test('建议方向：偏厚分区关风、偏薄分区加风', () => {
  const state = buildDefaultState();
  const result = simulate(state);
  const report = advise(state);
  for (const sg of report.suggestions) {
    const dev = result.zones[sg.index].deviation;
    if (dev > 0) assert.ok(sg.deltaFlow < 0, `${sg.angle}° 偏厚却建议加风`);
    if (dev < 0) assert.ok(sg.deltaFlow > 0, `${sg.angle}° 偏薄却建议关风`);
    assert.ok(sg.suggestedFlow >= FLOW_MIN && sg.suggestedFlow <= FLOW_MAX);
  }
});

test('BUR 增大 → 泡管半径增大；DDR 增大 → 膜厚减小', () => {
  const base = buildDefaultState();
  base.process.disturbanceOn = false;
  const r0 = simulate(base);
  const wide = clone(base);
  wide.process.bur = base.process.bur + 0.6;
  const rw = simulate(wide);
  assert.ok(rw.bubbleRadius > r0.bubbleRadius);

  const thin = clone(base);
  thin.process.ddr = base.process.ddr * 1.5;
  const rt = simulate(thin);
  assert.ok(rt.nominalThickness < r0.nominalThickness);
  assert.ok(Math.abs(rt.nominalThickness - r0.nominalThickness / 1.5) < 0.01);
});

test('挤出量增大 → FLH 升高（热惯性增强）', () => {
  const base = buildDefaultState();
  base.process.disturbanceOn = false;
  const heavy = clone(base);
  heavy.process.throughput = base.process.throughput * 1.5;
  assert.ok(simulate(heavy).avgFlh > simulate(base).avgFlh);
});

test('仿真在 24 分区下计算耗时远低于 1 秒', () => {
  const state = buildDefaultState();
  const r = simulate(state);
  assert.ok(r.elapsedMs < 500, `单次仿真耗时 ${r.elapsedMs}ms`);
  assert.equal(r.zones.length, ZONE_COUNT);
  assert.equal(r.slices.length, r.zGrid.length);
});
