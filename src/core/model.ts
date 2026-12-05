// ============================================================
// 吹膜泡管厚度 / 冷却 / 成形 仿真核心（纯函数，可在 Worker 与 Node 自检中运行）
//
// 模型因果链（方向约定，UI 与自检均以此为准）：
//   风环分区风量↑ / 风温↓ → 分区冷却指数 C↑
//     → 对流冷却速率 β↑、冷冻线高度 hf↓（熔体更早固化）
//     → 该区周向+轴向拉伸在更低的固化程度下被冻结，拉伸比利用不足
//     → 局部膜厚 K_cool = exp(α·(C-1)) ↑（冷却越强 → 膜越厚）
//   口模分区间隙 g↑ → 出料截面更大 → 局部基准厚度 g/(BUR·TUR) ↑
//   最后按质量守恒把全场均值归一到公称理论膜厚 g0·1000/(BUR·TUR)，
//   因此风环分区调节本质上是在“重新分配”周向厚度，可抵消口模分区缺陷。
//
// 调优器 tuneAirRing：以本仿真器为目标函数，先用解析增益做反馈初值，
// 再做逐分区坐标下降（真实 evaluateProfile 接受/拒绝），保证 CV 单调不增。
// ============================================================

import type {
  Recipe, SimResult, SimMetrics, ThicknessSample, ZoneStat, BubbleMesh,
  TuneSuggestion, ZoneSuggestion, AirRingConfig, TuneOptions, Material,
} from './types';
import { ZONE_COUNT, THETA_SAMPLES } from './types';
import { flowRefForDiameter } from './recipes';

export const MODEL_VERSION = 3;

// ---- 校准常数（量级参考真实 PE 吹膜线） ----
const ALPHA_COOL = 0.42;          // 厚度对冷却指数的灵敏度
const BETA0 = 5.6e-4;            // 基准轴向冷却速率 1/mm（C=1、标准工况）
const T_AIR_REF = 25;            // 风温归一化基准 ℃
const GROWTH_K = 3.2;            // 泡管径向生长曲线陡度
const RIPPLE_AMP = 0.012;        // 厚度不均引起的泡管半径微波纹幅度（相对）
const TARGET_BAND = 0.1;         // 达标判定 ±10%

export const clamp = (x: number, lo: number, hi: number): number =>
  x < lo ? lo : x > hi ? hi : x;

export const mean = (xs: ArrayLike<number> | number[]): number => {
  let s = 0;
  const n = xs.length;
  for (let i = 0; i < n; i++) s += xs[i];
  return n ? s / n : 0;
};

/** djb2 指纹：参数变化 → 指纹变化（主线程用于丢弃过期结果） */
export function fingerprint(recipe: Recipe): string {
  const json = JSON.stringify([
    recipe.materials.map((m) => [m.name, m.mfr, m.density, m.ratio]),
    recipe.die.diameterMm, recipe.die.gapMm, recipe.die.zoneGapDeltaMm,
    recipe.air.zoneFlow, recipe.air.zoneTempC, recipe.air.heightMm, recipe.air.slotMm,
    recipe.process.bur, recipe.process.tur, recipe.process.throughputKgh,
    recipe.process.meltTempC, recipe.process.ambientC, recipe.process.nipHeightMm,
    recipe.process.targetThicknessUm,
  ]);
  let h = 5381;
  for (let i = 0; i < json.length; i++) {
    h = ((h << 5) + h + json.charCodeAt(i)) | 0;
  }
  return `fp${(h >>> 0).toString(16)}_${json.length}`;
}

// ------------------------------------------------------------
// 原料配比 → 混合物性
// ------------------------------------------------------------
export interface BlendProps {
  density: number;       // g/cm³（质量加权）
  mfr: number;           // g/10min（对数加权，适合共混）
  meltDensity: number;   // g/cm³（熔体密度）
  meltDensityKgM3: number;
}

export function blendMaterials(materials: Material[]): BlendProps {
  const total = materials.reduce((s, m) => s + Math.max(m.ratio, 0), 0) || 100;
  let rho = 0;
  let logMfr = 0;
  let factor = 0;
  for (const m of materials) {
    const w = Math.max(m.ratio, 0) / total;
    rho += w * m.density;
    logMfr += w * Math.log(Math.max(m.mfr, 0.05));
    factor += w * (m.meltDensityFactor ?? 0.92);
  }
  const meltDensity = rho * factor;
  return {
    density: rho,
    mfr: Math.exp(logMfr),
    meltDensity,
    meltDensityKgM3: meltDensity * 1000,
  };
}

/** 由树脂类别/密度推断结晶（冻结）温度 ℃ */
export function deriveFreezeTempC(materials: Material[], density: number): number {
  const text = materials.map((m) => `${m.grade ?? ''} ${m.name}`).join(' ').toUpperCase();
  if (/PP|聚丙烯|POLYPROPYLENE/.test(text)) return 132;
  if (/EVA|乙烯-醋酸乙烯/.test(text)) return 86;
  if (/HDPE|高密度/.test(text)) return 126;
  if (/MPE|茂金属|METALLOCENE/.test(text)) return 102;
  if (/LLDPE|线性低密度/.test(text)) return 104;
  if (/LDPE|低密度/.test(text)) return 98;
  return clamp(92 + (density - 0.915) * 900, 80, 140);
}

// ------------------------------------------------------------
// 周期余弦插值：8 个分区锚点值 → 任意周向角
// 锚点 z 位于 θ=(z+0.5)*45°；θ=0 是 7/0 区分界
// ------------------------------------------------------------
export function interpZones(values: number[], theta: number): number {
  const Z = values.length;
  const u = (theta / (Math.PI * 2)) * Z - 0.5;
  const uw = ((u % Z) + Z) % Z;
  const i0 = Math.floor(uw) % Z;
  const f = uw - Math.floor(uw);
  const s = 0.5 - 0.5 * Math.cos(Math.PI * f); // 余弦平滑
  return values[i0] * (1 - s) + values[(i0 + 1) % Z] * s;
}

/** 口模/风环速度量级（用于冷却的速度修正与工艺卡显示） */
export function computeSpeeds(recipe: Recipe, blend: BlendProps): {
  dieExitSpeedMpm: number;
  takeupSpeedMpm: number;
  dieAreaMm2: number;
} {
  const { diameterMm: D, gapMm: g } = recipe.die;
  const dieAreaMm2 = Math.PI * D * g;
  const qKgPerS = recipe.process.throughputKgh / 3600;
  const qM3PerS = qKgPerS / blend.meltDensityKgM3;
  const qMm3PerS = qM3PerS * 1e9;
  const vDieMmPerS = qMm3PerS / dieAreaMm2;
  const dieExitSpeedMpm = (vDieMmPerS * 60) / 1000;
  const takeupSpeedMpm = dieExitSpeedMpm * recipe.process.tur;
  return { dieExitSpeedMpm, takeupSpeedMpm, dieAreaMm2 };
}

// ------------------------------------------------------------
// 剖面计算（不含网格，供调优器高频调用）
// ------------------------------------------------------------
export interface Profile {
  samples: ThicknessSample[];
  zones: ZoneStat[];
  metrics: SimMetrics;
  /** 每采样点对流冷却速率 1/mm（网格温度场用） */
  beta: Float64Array;
  /** 每采样点风温 ℃（网格温度场用） */
  tAirTheta: Float64Array;
  /** 每分区冷却指数锚点 */
  cZone: number[];
  qRef: number;
  freezeTempC: number;
  blend: BlendProps;
  speeds: { dieExitSpeedMpm: number; takeupSpeedMpm: number };
}

export function evaluateProfile(recipe: Recipe): Profile {
  const { die, air, process } = recipe;
  const Z = ZONE_COUNT;
  const N = THETA_SAMPLES;
  const blend = blendMaterials(recipe.materials);
  const freezeTempC = deriveFreezeTempC(recipe.materials, blend.density);
  const speeds = computeSpeeds(recipe, blend);
  const qRef = flowRefForDiameter(die.diameterMm);

  // ---- 分区冷却指数锚点 ----
  const flowFactorZone: number[] = [];
  const tempFactorZone: number[] = [];
  const cZone: number[] = [];
  const dTRef = Math.max(process.meltTempC - T_AIR_REF, 40);
  for (let z = 0; z < Z; z++) {
    const q = air.zoneFlow[z];
    const tAir = air.zoneTempC[z];
    const ff = Math.pow(clamp(q / qRef, 0.15, 2.2), 0.8);
    const tf = clamp((process.meltTempC - tAir) / dTRef, 0.25, 2.0);
    flowFactorZone.push(ff);
    tempFactorZone.push(tf);
    cZone.push(ff * tf);
  }
  const slotFactor = Math.pow(1.5 / Math.max(air.slotMm, 0.4), 0.5);
  const speedCoolFactor = clamp(Math.pow(40 / Math.max(speeds.takeupSpeedMpm, 1), 0.6), 0.45, 2.0);
  const burCoolFactor = Math.pow(process.bur / 2.5, 0.5);

  const theoryMeanUm = (die.gapMm * 1000) / (process.bur * process.tur);

  // ---- 逐周向采样 ----
  const raw = new Float64Array(N);
  const gapTheta = new Float64Array(N);
  const cTheta = new Float64Array(N);
  const beta = new Float64Array(N);
  const tAirTheta = new Float64Array(N);
  const frost = new Float64Array(N);

  for (let i = 0; i < N; i++) {
    const theta = (i / N) * Math.PI * 2;
    const gTheta = die.gapMm + interpZones(die.zoneGapDeltaMm, theta);
    const c = interpZones(cZone, theta);
    const ffTheta = interpZones(flowFactorZone, theta);
    const tAir = interpZones(air.zoneTempC, theta);

    gapTheta[i] = gTheta;
    cTheta[i] = c;
    tAirTheta[i] = tAir;

    // 冷却速率（对流主项只随风量/几何/速度变化，风温进入对数驱动力）
    const b = BETA0 * ffTheta * slotFactor * speedCoolFactor * burCoolFactor;
    beta[i] = b;

    const dTMelt = Math.max(process.meltTempC - tAir, 1);
    const dTFreeze = Math.max(freezeTempC - tAir, 1);
    const logRatio = clamp(Math.log(dTMelt / dTFreeze), 0.15, 3.0);
    frost[i] = air.heightMm + logRatio / b;

    // 厚度：模隙基准 × 冷却固化修正（冷却越强越厚）
    const gapDrivenUm = (gTheta * 1000) / (process.bur * process.tur);
    raw[i] = gapDrivenUm * Math.exp(ALPHA_COOL * (c - 1));
  }

  // ---- 质量守恒归一：全场均值锚定公称理论膜厚 ----
  const rawMean = mean(raw);
  const scale = theoryMeanUm / rawMean;
  const thickness = new Float64Array(N);
  let sumT = 0;
  for (let i = 0; i < N; i++) {
    thickness[i] = raw[i] * scale;
    sumT += thickness[i];
  }
  const meanT = sumT / N;

  const samples: ThicknessSample[] = new Array(N);
  let sq = 0;
  let tMax = -Infinity;
  let tMin = Infinity;
  let fMax = -Infinity;
  let fMin = Infinity;
  let fSum = 0;
  let hit = 0;
  for (let i = 0; i < N; i++) {
    const t = thickness[i];
    const dev = (t / meanT - 1) * 100;
    sq += (t - meanT) * (t - meanT);
    if (t > tMax) tMax = t;
    if (t < tMin) tMin = t;
    const f = frost[i];
    fSum += f;
    if (f > fMax) fMax = f;
    if (f < fMin) fMin = f;
    if (Math.abs(t - process.targetThicknessUm) / process.targetThicknessUm <= TARGET_BAND) hit++;
    samples[i] = {
      theta: (i / N) * Math.PI * 2,
      deg: (i / N) * 360,
      zone: Math.floor(i / (N / Z)),
      thicknessUm: t,
      deviationPct: dev,
      frostHeightMm: f,
      coolingIndex: cTheta[i],
      dieGapMm: gapTheta[i],
    };
  }
  const stdT = Math.sqrt(sq / N);
  const frostMean = fSum / N;
  let fSq = 0;
  for (let i = 0; i < N; i++) fSq += (frost[i] - frostMean) ** 2;
  const frostStd = Math.sqrt(fSq / N);

  // ---- 分区统计 ----
  const zones: ZoneStat[] = [];
  const perZone = N / Z;
  for (let z = 0; z < Z; z++) {
    let zSum = 0;
    let zSq = 0;
    let fzSum = 0;
    for (let i = z * perZone; i < (z + 1) * perZone; i++) {
      zSum += thickness[i];
      zSq += thickness[i] * thickness[i];
      fzSum += frost[i];
    }
    const zMean = zSum / perZone;
    const zStd = Math.sqrt(Math.max(0, zSq / perZone - zMean * zMean));
    zones.push({
      zone: z,
      centerDeg: (z + 0.5) * (360 / Z),
      meanThicknessUm: zMean,
      stdThicknessUm: zStd,
      deviationPct: (zMean / meanT - 1) * 100,
      frostHeightMm: fzSum / perZone,
      coolingIndex: cZone[z],
      flow: air.zoneFlow[z],
      airTempC: air.zoneTempC[z],
      gapDeltaMm: die.zoneGapDeltaMm[z],
    });
  }

  const metrics: SimMetrics = {
    meanThicknessUm: meanT,
    stdThicknessUm: stdT,
    cvPct: (stdT / meanT) * 100,
    maxThicknessUm: tMax,
    minThicknessUm: tMin,
    rangeUm: tMax - tMin,
    rangePct: ((tMax - tMin) / meanT) * 100,
    frostMeanMm: frostMean,
    frostStdMm: frostStd,
    frostMinMm: fMin,
    frostMaxMm: fMax,
    theoreticalMeanUm: theoryMeanUm,
    dieExitSpeedMpm: speeds.dieExitSpeedMpm,
    takeupSpeedMpm: speeds.takeupSpeedMpm,
    blendDensity: blend.density,
    blendMfr: blend.mfr,
    targetHitPct: (hit / N) * 100,
    targetThicknessUm: process.targetThicknessUm,
  };

  return {
    samples, zones, metrics, beta, tAirTheta, cZone, qRef,
    freezeTempC, blend, speeds,
  };
}

// ------------------------------------------------------------
// WebGL2 泡管网格（轴向 96 段 × 周向 192 段 + 闭合缝）
// ------------------------------------------------------------
export function buildMesh(recipe: Recipe, prof: Profile): BubbleMesh {
  const AX = 96;
  const RD = THETA_SAMPLES;
  const cols = RD + 1;
  const rows = AX + 1;
  const vertexCount = rows * cols;

  const positions = new Float32Array(vertexCount * 3);
  const thickness = new Float32Array(vertexCount);
  const temperature = new Float32Array(vertexCount);
  const cooling = new Float32Array(vertexCount);
  const frostRingY = new Float32Array(cols);
  const frostRingR = new Float32Array(cols);

  const Rdie = recipe.die.diameterMm / 2;
  const Rb = Rdie * recipe.process.bur;
  const nip = recipe.process.nipHeightMm;
  const hfNom = Math.max(prof.metrics.frostMeanMm, 200);
  const meltT = recipe.process.meltTempC;

  const radiusAt = (y: number, devNorm: number): number => {
    const s = 1 - Math.exp((-GROWTH_K * y) / hfNom);
    const ripple = 1 + RIPPLE_AMP * clamp(devNorm, -1, 1) * s;
    return (Rdie + (Rb - Rdie) * s) * ripple;
  };

  for (let k = 0; k < rows; k++) {
    const y = (nip * k) / AX;
    for (let j = 0; j < cols; j++) {
      const theta = (j / RD) * Math.PI * 2;
      const si = j % RD;
      const smp = prof.samples[si];
      const r = radiusAt(y, smp.deviationPct / 10);
      const v = k * cols + j;
      const p3 = v * 3;
      positions[p3] = r * Math.cos(theta);
      positions[p3 + 1] = y;
      positions[p3 + 2] = r * Math.sin(theta);
      thickness[v] = smp.thicknessUm;
      cooling[v] = smp.coolingIndex;
      const tAir = prof.tAirTheta[si];
      temperature[v] = tAir + (meltT - tAir) * Math.exp(-prof.beta[si] * y);
    }
  }

  for (let j = 0; j < cols; j++) {
    const si = j % RD;
    const yF = prof.samples[si].frostHeightMm;
    frostRingY[j] = yF;
    frostRingR[j] = radiusAt(yF, prof.samples[si].deviationPct / 10);
  }

  return {
    axialSegments: AX,
    radialSegments: RD,
    positions,
    thickness,
    temperature,
    cooling,
    frostRingY,
    frostRingR,
    dieRadiusMm: Rdie,
    bubbleRadiusMm: Rb,
    nipHeightMm: nip,
  };
}

/** 完整仿真（Worker 调用；含网格） */
export function simulate(recipe: Recipe): SimResult {
  const t0 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
  const prof = evaluateProfile(recipe);
  const mesh = buildMesh(recipe, prof);
  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return {
    id: `sim-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`,
    computeMs: Math.round((t1 - t0) * 100) / 100,
    at: Date.now(),
    samples: prof.samples,
    zones: prof.zones,
    metrics: prof.metrics,
    mesh,
    fingerprint: fingerprint(recipe),
    modelVersion: MODEL_VERSION,
  };
}

// ------------------------------------------------------------
// 自动调优：风环 8 分区 × (风量 + 风温)
// 反馈初值 + 坐标下降，目标 = 厚度 CV（真实仿真剖面）
// ------------------------------------------------------------
export function tuneAirRing(recipe: Recipe, options: TuneOptions = {}): TuneSuggestion {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const Z = ZONE_COUNT;
  const before = simulate(recipe);

  const qRef = flowRefForDiameter(recipe.die.diameterMm);
  const flowLo = qRef * 0.35;
  const flowHi = qRef * 1.75;
  const tempLo = 5;
  const tempHi = 55;
  const maxFlowStep = options.maxFlowStep ?? Math.max(40, qRef * 0.16);
  const maxTempStepC = options.maxTempStepC ?? 3;
  const maxIter = options.maxIter ?? 26;

  const cvOf = (air: AirRingConfig): number =>
    evaluateProfile({ ...recipe, air }).metrics.cvPct;

  let air: AirRingConfig = structuredClone(recipe.air);
  let bestCV = before.metrics.cvPct;
  let iterations = 0;
  const GAIN = ALPHA_COOL * 100 * (1 - 1 / Z); // 偏差% / 冷却指数单位（解析灵敏度）

  // ---- Phase 1：分区反馈迭代（主杠杆=风量；每轮按真实偏差反推，阻尼+限幅+保留最优） ----
  let damp = 0.75;
  for (let round = 0; round < 12; round++) {
    iterations += 1;
    const prof = evaluateProfile({ ...recipe, air });
    const cand = structuredClone(air);
    let moved = false;
    for (let z = 0; z < Z; z++) {
      const d = prof.zones[z].deviationPct;
      const c = Math.max(prof.zones[z].coolingIndex, 0.25);
      // 厚区 d>0 → 需要降低冷却 → deltaC<0 → 减风；符号天然正确
      const deltaC = clamp((-d / GAIN) * damp, -0.22, 0.22);
      // C ≈ (q/qRef)^0.8 · tempFactor，风温不变时 dlnC ≈ 0.8·dlnq
      const dLnQ = clamp(deltaC / (0.8 * c), -0.32, 0.32);
      const nq = Math.round(clamp(cand.zoneFlow[z] * Math.exp(dLnQ), flowLo, flowHi));
      if (nq !== cand.zoneFlow[z]) {
        cand.zoneFlow[z] = nq;
        moved = true;
      }
    }
    const cv = cvOf(cand);
    if (cv < bestCV) {
      air = cand;
      bestCV = cv;
    }
    if (!moved || bestCV < 0.5) break;
    damp *= 0.85;
  }

  // ---- Phase 2：风量坐标下降精修（逐区 ±步长，真实 CV 接受，步长衰减） ----
  let stepF = maxFlowStep;
  for (let iter = 0; iter < maxIter; iter++) {
    iterations += 1;
    let roundImproved = false;
    for (let z = 0; z < Z; z++) {
      const curCV = cvOf(air);
      let bestTrial: AirRingConfig | null = null;
      let bestTrialCV = curCV;
      for (const df of [stepF, -stepF]) {
        const trial = structuredClone(air);
        const nq = clamp(Math.round(trial.zoneFlow[z] + df), Math.round(flowLo), Math.round(flowHi));
        if (nq === air.zoneFlow[z]) continue;
        trial.zoneFlow[z] = nq;
        const cv = cvOf(trial);
        if (cv < bestTrialCV - 1e-7) {
          bestTrialCV = cv;
          bestTrial = trial;
        }
      }
      if (bestTrial) {
        air = bestTrial;
        roundImproved = true;
        if (bestTrialCV < bestCV) bestCV = bestTrialCV;
      }
    }
    if (bestCV < 0.45) break;
    if (!roundImproved) {
      stepF *= 0.5;
      if (stepF < 10) break;
    }
  }

  // ---- Phase 3：风温同向补充（只允许沿该区偏差的纠正方向移动，保证建议方向自洽） ----
  // 厚区 d>0：提风温（减弱冷却）；薄区 d<0：降风温（增强冷却）；贪心接受 CV 改善
  let stepT = maxTempStepC;
  for (let pass = 0; pass < 4; pass++) {
    iterations += 1;
    const prof = evaluateProfile({ ...recipe, air });
    let improved = false;
    for (let z = 0; z < Z; z++) {
      const d = prof.zones[z].deviationPct;
      if (Math.abs(d) < 0.8) continue;
      const dir = d > 0 ? 1 : -1;
      const trial = structuredClone(air);
      const nt = Math.round(clamp(trial.zoneTempC[z] + dir * stepT, tempLo, tempHi) * 10) / 10;
      if (nt === air.zoneTempC[z]) continue;
      trial.zoneTempC[z] = nt;
      const cv = cvOf(trial);
      if (cv < bestCV - 1e-7) {
        air = trial;
        bestCV = cv;
        improved = true;
      }
    }
    if (!improved) {
      stepT *= 0.5;
      if (stepT < 0.8) break;
    }
  }

  const suggestedRecipe: Recipe = { ...recipe, air: structuredClone(air) };
  const after = simulate(suggestedRecipe);

  // ---- 分区建议明细 ----
  const zoneSuggestions: ZoneSuggestion[] = [];
  for (let z = 0; z < Z; z++) {
    const flowFrom = recipe.air.zoneFlow[z];
    const flowTo = air.zoneFlow[z];
    const tempFrom = recipe.air.zoneTempC[z];
    const tempTo = air.zoneTempC[z];
    const beforeDev = before.zones[z].deviationPct;
    const afterDev = after.zones[z].deviationPct;
    const flowDelta = Math.round(flowTo - flowFrom);
    const tempDelta = Math.round((tempTo - tempFrom) * 10) / 10;

    const acts: string[] = [];
    if (flowDelta <= -1) acts.push(`风量下调 ${Math.abs(flowDelta)} m³/h`);
    if (flowDelta >= 1) acts.push(`风量上调 ${flowDelta} m³/h`);
    if (tempDelta >= 0.3) acts.push(`风温上调 ${tempDelta.toFixed(1)}℃`);
    if (tempDelta <= -0.3) acts.push(`风温下调 ${Math.abs(tempDelta).toFixed(1)}℃`);

    let direction: string;
    if (beforeDev > 0.5) {
      direction = '偏厚区：冷却偏强、过早冻结、拉伸不足';
    } else if (beforeDev < -0.5) {
      direction = '偏薄区：冷却不足、拉伸过度（或模隙偏小）';
    } else {
      direction = '该区已接近均值，做小幅均衡';
    }
    const outcome =
      Math.abs(afterDev) < Math.abs(beforeDev)
        ? `预测偏差 ${beforeDev > 0 ? '+' : ''}${beforeDev.toFixed(1)}% → ${afterDev > 0 ? '+' : ''}${afterDev.toFixed(1)}%`
        : `预测偏差 ${beforeDev > 0 ? '+' : ''}${beforeDev.toFixed(1)}% → ${afterDev > 0 ? '+' : ''}${afterDev.toFixed(1)}%`;

    zoneSuggestions.push({
      zone: z,
      centerDeg: (z + 0.5) * (360 / Z),
      flowDelta,
      tempDeltaC: tempDelta,
      suggestedFlow: Math.round(flowTo),
      suggestedTempC: Math.round(tempTo * 10) / 10,
      beforeDeviationPct: Math.round(beforeDev * 100) / 100,
      predictedDeviationPct: Math.round(afterDev * 100) / 100,
      rationale: `${direction}；${acts.length ? acts.join('，') : '无需调整'}。${outcome}。`,
    });
  }

  const cvBefore = before.metrics.cvPct;
  const cvAfter = after.metrics.cvPct;
  const dropPoints = Math.round((cvBefore - cvAfter) * 100) / 100;
  const dropRel = cvBefore > 1e-6 ? Math.round(((cvBefore - cvAfter) / cvBefore) * 1000) / 10 : 0;
  const adjustedZones = zoneSuggestions.filter(
    (s) => Math.abs(s.flowDelta) >= 1 || Math.abs(s.tempDeltaC) >= 0.3,
  ).length;
  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();

  const summary =
    cvBefore < 0.8
      ? `当前周向均匀性已很好（CV ${cvBefore.toFixed(2)}%），建议仅做微调；应用后预测 CV ${cvAfter.toFixed(2)}%。`
      : `自动调优完成：厚度 CV 由 ${cvBefore.toFixed(2)}% 降至 ${cvAfter.toFixed(2)}%（下降 ${dropPoints.toFixed(2)} 个百分点，相对改善 ${dropRel.toFixed(0)}%），共调整 ${adjustedZones}/${Z} 个风环分区。应用后请在「泡管仿真」查看厚度色带与冷冻线变化，并可在「厚度分析」导出曲线。`;

  return {
    id: `tune-${Date.now().toString(36)}`,
    at: Date.now(),
    suggestedAir: structuredClone(air),
    zones: zoneSuggestions,
    before: before.metrics,
    predicted: after.metrics,
    cvDropPctPoints: dropPoints,
    cvDropRelativePct: dropRel,
    iterations,
    computeMs: Math.round((t1 - t0) * 100) / 100,
    summary,
  };
}
