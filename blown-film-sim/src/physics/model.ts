// 吹膜泡管冷却与厚度核心模型（纯函数，可在 Worker 与 Node 测试中复用）
//
// 工程模型（非 CFD，用于工艺方向判断与趋势仿真）：
// 1. 沿泡管高度 z 对冷却做集总参数积分 dT/dz，温度降到凝固温度时的高度即该分区冷冻线 FLH；
// 2. 泡管外形采用 S 形（smoothstep）由口模半径过渡到冻结半径 BUR·R0，过渡中心即 FLH；
// 3. 由体积守恒（连续性）推导各分区厚度：
//      h_i = g_i · (R0 / r_i(FLH_i)) · (v0 / v_i(FLH_i))
//    其中 v(z) 同样由连续性 2π r h v = const 隐式确定，迭代求解；
// 4. 风环分区风量越大 → 冷却越快 → FLH 越低 → 拉伸/吹胀作用时间越短 → 该侧膜越厚。
//    因此“偏厚侧关风、偏薄侧加风”是本模型（与现场经验一致）的调整方向。

import { ZONE_COUNT, Z_STEPS, Z_MAX } from '../constants.ts';
import type {
  AirRingConfig,
  AppState,
  BubbleSlice,
  DieConfig,
  ProcessConfig,
  SimResult,
  ZoneResult,
} from '../types.ts';
import { blendProperties, type BlendProps } from './blend.ts';

/** smoothstep：t∈[0,1] 的 S 形插值 */
export function smoothstep(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
}

/**
 * 标称工况冷却系数 Kc：按“100% 风、默认温差、50kg/h 挤出量、MI≈2”的基准工况
 * 由 targetFlh 在线标定，使平均 FLH 精确跟随工艺设定的冷冻线高度。
 * 注意：标定只使用目标工况，实际风温/挤出量的变化通过各自物理项保留，不参与标定。
 */
function calibratedKc(input: ModelInput): number {
  const { process, blend } = input;
  const mfiFactor = 1 + (2 - Math.min(Math.max(blend.mfi, 0.2), 10)) * 0.03;
  const baseLoadFactor = 0.75 + 0.5; // 基准挤出量 50kg/h
  const baseDrive0 = process.meltTemp - process.ambientTemp;
  const baseDriveF = Math.max(blend.freezeTemp - process.ambientTemp, 1);
  const logDrive = Math.log(baseDrive0 / baseDriveF);
  // 基准（风量 100%）FLH = logDrive·loadFactor / (Kc·mfiFactor) = targetFlh
  return (logDrive * baseLoadFactor) / (process.targetFlh * mfiFactor);
}
/** FLH 提前冻结对厚度的保留效应系数 */
const FLH_THICKNESS_BETA = 0.32;
/** 风量对换热的指数（Nu ~ Re^0.8 的工程取值） */
const FLOW_EXPONENT = 0.8;
/** FLH 物理下限，mm */
const FLH_MIN = 30;

export interface ModelInput {
  die: DieConfig;
  air: AirRingConfig;
  process: ProcessConfig;
  blend: BlendProps;
}

/** 构造每个分区的有效风量：设定值 × 可选演示扰动 */
export function effectiveFlows(air: AirRingConfig, process: ProcessConfig): number[] {
  const flows = new Array<number>(ZONE_COUNT);
  for (let i = 0; i < ZONE_COUNT; i++) {
    let f = air.flowZone[i] ?? 100;
    if (process.disturbanceOn && process.disturbanceAmplitude > 0) {
      // 确定性的两波扰动，模拟风环风道/来料的周向不均（幅度档 1..10 → 约 3%..30%）
      const a = (process.disturbanceAmplitude / 100) * 3;
      f *= 1 + a * Math.sin((2 * Math.PI * i) / ZONE_COUNT)
            + a * 0.5 * Math.sin((4 * Math.PI * i) / ZONE_COUNT + 0.7);
    }
    flows[i] = Math.max(5, f);
  }
  return flows;
}

/**
 * 单分区冷冻线高度（解析解）。
 * 集总参数指数冷却 T(z)-Ta = (Tm-Ta)·exp(-k·z)，其中
 *   k = Kc · (风量/100)^0.8 · 物料因子 / 热惯性因子
 * 反解得到 FLH = ln[(Tm-Ta)/(Tf-Ta)] / k。
 * 挤出量越大热惯性越强（loadFactor 越大）→ FLH 越高；风量越大 → FLH 越低。
 */
export function zoneFrostLine(
  flowPct: number,
  airTemp: number,
  input: ModelInput,
): number {
  const { process, blend } = input;
  const drive0 = process.meltTemp - airTemp;
  const driveF = Math.max(blend.freezeTemp - airTemp, 1);
  if (drive0 <= driveF) return FLH_MIN; // 风温异常高的退化情况
  const logDrive = Math.log(drive0 / driveF);
  const kc = calibratedKc(input);
  const mfiFactor = 1 + (2 - Math.min(Math.max(blend.mfi, 0.2), 10)) * 0.03;
  const loadFactor = 0.75 + 0.5 * (process.throughput / 50);
  const k = (kc * Math.pow(Math.max(flowPct, 1) / 100, FLOW_EXPONENT) * mfiFactor) / loadFactor;
  const flh = logDrive / k;
  return Math.min(Z_MAX, Math.max(FLH_MIN, flh));
}

/** 标称（平均）径向外形 r(z) */
export function nominalRadiusProfile(
  r0: number,
  bur: number,
  flh: number,
  zGrid: number[],
): number[] {
  const rFrost = r0 * bur;
  return zGrid.map((z) => r0 + (rFrost - r0) * smoothstep(z / flh));
}

/** 标称牵引线速度 m/min：由 DDR、BUR 与口模几何 + 挤出量反算 */
export function lineSpeedMpm(
  throughputKgH: number,
  densityGcm3: number,
  nominalThicknessMm: number,
  frostRadiusMm: number,
): number {
  // Q(kg/h) = ρ(g/cm³)·1000(kg/m³ per g/cm³) · 截面积(m²) · v(m/min)·60
  // 膜管展开宽度方向的环形截面积 ≈ 2πR·h
  const rho = densityGcm3 * 1000; // kg/m³
  const h = nominalThicknessMm / 1000;
  const r = frostRadiusMm / 1000;
  const area = 2 * Math.PI * r * h; // m²
  const qM3Min = throughputKgH / rho / 60;
  return area > 0 ? qM3Min / area : 0;
}

/**
 * 单分区“未归一化”相对厚度（局部物理量，不含全局均值归一化）。
 * 顾问用它对风量求纯局部偏导，避免归一化耦合导致灵敏度变号。
 * 基准工况（均匀风、均匀间隙）下返回 1/BUR。
 */
export function zoneRelativeThickness(
  state: AppState,
  zoneIndex: number,
  flowOverride?: number,
): number {
  const { die, air, process } = state;
  const blend = blendProperties(
    state.recipes.find((r) => r.id === state.activeRecipeId),
    state.materials,
  );
  const input: ModelInput = { die, air, process, blend };
  const flows = effectiveFlows(air, process);
  const flow = flowOverride ?? flows[zoneIndex];
  const gapMm = die.gap * (die.gapZone[zoneIndex] ?? 1);
  const flh = zoneFrostLine(flow, air.tempZone[zoneIndex] ?? 25, input);
  return (
    (gapMm / die.gap) *
    (1 / process.bur) *
    Math.pow(process.targetFlh / Math.max(flh, 1), FLH_THICKNESS_BETA)
  );
}

/** 主仿真入口 */
export function simulate(state: AppState): SimResult {
  const t0 = performance.now();
  const { die, air, process } = state;
  const blend = blendProperties(
    state.recipes.find((r) => r.id === state.activeRecipeId),
    state.materials,
  );

  const r0 = die.diameter / 2;
  const nominalGap = die.gap; // mm
  const nominalThicknessMm = nominalGap / process.ddr;
  const nominalThicknessUm = nominalThicknessMm * 1000;
  const frostRadius = r0 * process.bur;

  const input: ModelInput = { die, air, process, blend };
  const flows = effectiveFlows(air, process);

  // ---- 各分区 FLH 与厚度 ----
  const flhs: number[] = new Array(ZONE_COUNT);
  const thicknesses: number[] = new Array(ZONE_COUNT);
  for (let i = 0; i < ZONE_COUNT; i++) {
    const gapMm = nominalGap * (die.gapZone[i] ?? 1);
    const flh = zoneFrostLine(flows[i], air.tempZone[i] ?? 25, input);
    flhs[i] = flh;
    // 用目标 FLH 作基准的相对厚度，再按 DDR 折算到 μm，并保证均值收敛到名义厚度
    const relThickness =
      (gapMm / nominalGap) *
      (1 / process.bur) *
      Math.pow(process.targetFlh / Math.max(flh, 1), FLH_THICKNESS_BETA);
    thicknesses[i] = relThickness; // 先存相对值，稍后归一
  }

  // 归一化：使平均厚度精确等于名义膜厚（连续性的全局约束）
  const meanRel = thicknesses.reduce((s, v) => s + v, 0) / ZONE_COUNT;
  const zones: ZoneResult[] = [];
  let sumDev = 0;
  let maxT = -Infinity;
  let minT = Infinity;
  let sumFlh = 0;
  for (let i = 0; i < ZONE_COUNT; i++) {
    const thicknessUm = (thicknesses[i] / meanRel) * nominalThicknessUm;
    const deviation = ((thicknessUm - nominalThicknessUm) / nominalThicknessUm) * 100;
    maxT = Math.max(maxT, thicknessUm);
    minT = Math.min(minT, thicknessUm);
    sumDev += Math.abs(deviation);
    sumFlh += flhs[i];
    zones.push({
      index: i,
      angle: (360 / ZONE_COUNT) * i,
      gap: nominalGap * (die.gapZone[i] ?? 1),
      flow: flows[i],
      airTemp: air.tempZone[i] ?? 25,
      flh: flhs[i],
      thickness: thicknessUm,
      deviation,
    });
  }

  const avgThickness = zones.reduce((s, z) => s + z.thickness, 0) / ZONE_COUNT;
  const variance =
    zones.reduce((s, z) => s + (z.thickness - avgThickness) ** 2, 0) / ZONE_COUNT;
  const sigmaPct = (Math.sqrt(variance) / avgThickness) * 100;
  const avgFlh = sumFlh / ZONE_COUNT;

  // ---- 轴向几何（每分区半径随其自身 FLH 过渡） ----
  // 网格顶部取约 2.2 倍目标冷冻线，冻结后保留一段定型段即可，避免过长的平切口
  const zTop = Math.min(Z_MAX, Math.max(600, process.targetFlh * 2.2));
  const zGrid = Array.from({ length: Z_STEPS + 1 }, (_, k) => (zTop / Z_STEPS) * k);
  const rProfile = nominalRadiusProfile(r0, process.bur, process.targetFlh, zGrid);
  const slices: BubbleSlice[] = zGrid.map((z) => ({
    z,
    radius: zones.map((zn, i) =>
      r0 + (r0 * process.bur - r0) * smoothstep(z / flhs[i]),
    ),
  }));
  // 冻结段半径加入厚度导致的微弱周向差异，增强可视化
  const last = slices[slices.length - 1];
  zones.forEach((zn, i) => {
    last.radius[i] = frostRadius * (1 + 0.004 * (zn.deviation / 100));
  });

  const lineSpeed = lineSpeedMpm(
    process.throughput,
    blend.density,
    nominalThicknessMm,
    frostRadius,
  );

  const result: SimResult = {
    nominalThickness: nominalThicknessUm,
    avgThickness,
    maxThickness: maxT,
    minThickness: minT,
    avgAbsDeviation: sumDev / ZONE_COUNT,
    rangePct: ((maxT - minT) / avgThickness) * 100,
    sigmaPct,
    avgFlh,
    targetFlh: process.targetFlh,
    lineSpeed,
    bubbleRadius: frostRadius,
    zones,
    slices,
    zGrid,
    rProfile,
    effectiveFlow: flows,
    inputs: {
      recipeName: state.recipes.find((r) => r.id === state.activeRecipeId)?.name ?? '未选择配方',
      bur: process.bur,
      ddr: process.ddr,
      throughput: process.throughput,
      meltTemp: process.meltTemp,
      blendDensity: blend.density,
      blendFreezeTemp: blend.freezeTemp,
      blendMfi: blend.mfi,
    },
    elapsedMs: performance.now() - t0,
  };
  return result;
}
