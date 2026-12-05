// ============================================================
// 核心模型自检（Node 运行，与浏览器 Worker 调用同一份 model.ts）
// 验证：
//  1) 8 个内置配方全部可仿真，平均膜厚锚定质量守恒理论值
//  2) 符号方向：单区加大风量 → 该区偏差增大（冷却越强越厚）
//  3) 自动建议应用后实测 CV 严格下降，且与预测一致
//  4) 恶劣配方 CV 相对改善 ≥ 45%
//  5) 单次仿真 / 调优耗时在预算内
// 运行：npm run selftest （esbuild 打包后 node 执行）
// ============================================================
import { BUILTIN_RECIPES, flowRefForDiameter } from '../src/core/recipes';
import { simulate, tuneAirRing } from '../src/core/model';
import type { Recipe } from '../src/core/types';

let failures = 0;
let checks = 0;
function assert(cond: boolean, msg: string): void {
  checks++;
  if (!cond) {
    failures++;
    console.error(`   ✗ FAIL: ${msg}`);
  } else {
    console.log(`   ✓ ${msg}`);
  }
}

const tStart = Date.now();
console.log('================ 吹膜仿真核心自检 ================');
console.log(`内置配方数: ${BUILTIN_RECIPES.length}`);

for (const r of BUILTIN_RECIPES) {
  console.log(`\n■ ${r.id}  ${r.name}`);
  const t0 = Date.now();
  const before = simulate(r);
  const simMs = Date.now() - t0;
  const m = before.metrics;
  console.log(
    `   CV=${m.cvPct.toFixed(2)}%  mean=${m.meanThicknessUm.toFixed(1)}μm ` +
      `theory=${m.theoreticalMeanUm.toFixed(1)}μm  Hf=${m.frostMeanMm.toFixed(0)}mm ` +
      `[${m.frostMinMm.toFixed(0)}~${m.frostMaxMm.toFixed(0)}]  ` +
      `speed=${m.takeupSpeedMpm.toFixed(1)}m/min  sim=${simMs}ms`,
  );

  assert(
    Math.abs(m.meanThicknessUm - m.theoreticalMeanUm) / m.theoreticalMeanUm < 0.02,
    `质量守恒锚定：均厚 ${m.meanThicknessUm.toFixed(1)} ≈ 理论 ${m.theoreticalMeanUm.toFixed(1)} μm`,
  );
  assert(simMs < 500, `单次完整仿真（含 1.9 万顶点网格）< 500ms（实测 ${simMs}ms）`);
  assert(Number.isFinite(m.cvPct) && m.cvPct >= 0, `CV 数值有效（${m.cvPct.toFixed(2)}%）`);
  assert(before.mesh.positions.length === 97 * 193 * 3, '网格顶点数正确（97×193）');

  // ---- 符号方向探针：Z4（索引3）风量 +30% → Z4 相对偏差必须增大 ----
  const qRef = flowRefForDiameter(r.die.diameterMm);
  const probe: Recipe = structuredClone(r);
  probe.air.zoneFlow[3] = Math.min(probe.air.zoneFlow[3] * 1.3, qRef * 1.8);
  const probeRes = simulate(probe);
  const d0 = before.zones[3].deviationPct;
  const d1 = probeRes.zones[3].deviationPct;
  assert(
    d1 > d0 + 0.5,
    `方向正确：Z4 加风后该区偏差 ${d0.toFixed(2)}% → ${d1.toFixed(2)}%（冷却增强→膜变厚）`,
  );

  // 反向探针：Z4 减风 30% → 偏差减小
  const probe2: Recipe = structuredClone(r);
  probe2.air.zoneFlow[3] = Math.max(probe2.air.zoneFlow[3] * 0.7, qRef * 0.3);
  const probe2Res = simulate(probe2);
  const d2 = probe2Res.zones[3].deviationPct;
  assert(
    d2 < d0 - 0.5,
    `方向正确：Z4 减风后该区偏差 ${d0.toFixed(2)}% → ${d2.toFixed(2)}%（冷却减弱→膜变薄）`,
  );

  // ---- 自动调优闭环 ----
  const tt0 = Date.now();
  const sug = tuneAirRing(r);
  const tuneMs = Date.now() - tt0;
  const applied: Recipe = { ...r, air: structuredClone(sug.suggestedAir) };
  const after = simulate(applied);
  console.log(
    `   调优 ${tuneMs}ms / ${sug.iterations} 轮: CV ${sug.before.cvPct.toFixed(2)} → 预测 ${sug.predicted.cvPct.toFixed(2)} → 实测 ${after.metrics.cvPct.toFixed(2)}%`,
  );
  assert(tuneMs < 4000, `自动调优耗时 < 4s（实测 ${tuneMs}ms）`);
  assert(
    after.metrics.cvPct < before.metrics.cvPct - 0.01,
    `应用建议后 CV 严格下降：${before.metrics.cvPct.toFixed(2)}% → ${after.metrics.cvPct.toFixed(2)}%`,
  );
  assert(
    Math.abs(after.metrics.cvPct - sug.predicted.cvPct) < 0.05,
    `实测 CV 与调优预测一致（${after.metrics.cvPct.toFixed(2)} vs ${sug.predicted.cvPct.toFixed(2)}）`,
  );
  const rel = (before.metrics.cvPct - after.metrics.cvPct) / Math.max(before.metrics.cvPct, 1e-6);
  if (before.metrics.cvPct > 1.5) {
    assert(rel >= 0.45, `中高偏差配方 CV 相对改善 ≥45%（实际 ${(rel * 100).toFixed(0)}%）`);
  } else {
    assert(after.metrics.cvPct <= before.metrics.cvPct + 0.2, `低偏差基准配方调优不恶化（${before.metrics.cvPct.toFixed(2)}→${after.metrics.cvPct.toFixed(2)}）`);
  }

  // ---- 建议方向与偏差符号一致（R03 重点核对，且两个执行量方向都自洽） ----
  if (r.id === 'r03-air-imbalance') {
    const z3 = sug.zones[3]; // 原本偏薄（欠冷却）
    const z7 = sug.zones[7]; // 原本偏厚（过冷却）
    console.log(`   R03 建议 Z4: Δ风=${z3.flowDelta} Δ温=${z3.tempDeltaC} 偏差 ${z3.beforeDeviationPct}→${z3.predictedDeviationPct}`);
    console.log(`   R03 建议 Z8: Δ风=${z7.flowDelta} Δ温=${z7.tempDeltaC} 偏差 ${z7.beforeDeviationPct}→${z7.predictedDeviationPct}`);
    assert(z3.flowDelta > 0 && z3.tempDeltaC <= 0.05, `R03 薄区 Z4 两执行量同向增强冷却（加风/不升温）：Δ风=${z3.flowDelta}, Δ温=${z3.tempDeltaC}`);
    assert(z7.flowDelta < 0 && z7.tempDeltaC >= -0.05, `R03 厚区 Z8 两执行量同向减弱冷却（减风/不降温）：Δ风=${z7.flowDelta}, Δ温=${z7.tempDeltaC}`);
    assert(after.metrics.cvPct < 2.0, `R03 调优后 CV < 2%（实测 ${after.metrics.cvPct.toFixed(2)}%）`);
  }
  if (r.id === 'r08-ultrathin-worn-blocked') {
    assert(after.metrics.cvPct < before.metrics.cvPct * 0.5, `R08 最恶劣工况 CV 减半以上（${before.metrics.cvPct.toFixed(2)}→${after.metrics.cvPct.toFixed(2)}）`);
  }
}

console.log(`\n================ 自检结束：${checks} 项检查，${failures} 项失败，总耗时 ${Date.now() - tStart}ms ================`);
if (failures > 0) {
  console.error('❌ 核心模型自检未通过');
  process.exit(1);
}
console.log('✅ 全部核心自检通过：方向正确、调优有效、性能达标');
