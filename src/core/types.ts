// ============================================================
// 吹膜仿真系统 · 领域数据类型（主线程 / Worker / IndexedDB 共用）
// ============================================================

/** 周向分区数：口模与风环都按 8 个周向分区（每区 45°） */
export const ZONE_COUNT = 8;
/** 周向采样点数（厚度曲线 / 着色网格用），每区 24 点 */
export const THETA_SAMPLES = ZONE_COUNT * 24; // 192

/** 原料（一种树脂组分） */
export interface Material {
  id: string;
  name: string;
  /** 熔指 MFR，g/10min（190℃/2.16kg） */
  mfr: number;
  /** 密度 g/cm³ */
  density: number;
  /** 配比质量分数 %（配方内合计应≈100） */
  ratio: number;
  /** 牌号/类别，如 LDPE / LLDPE / HDPE / mPE / EVA */
  grade?: string;
  /** 熔体密度修正系数（固体密度→熔体密度，默认 0.92） */
  meltDensityFactor?: number;
}

/** 口模：直径 + 公称间隙 + 8 分区间隙偏差 */
export interface DieConfig {
  /** 口模直径 mm */
  diameterMm: number;
  /** 公称模隙 mm */
  gapMm: number;
  /**
   * 各分区相对公称间隙的偏差 mm，长度 ZONE_COUNT。
   * 正值 = 该区模隙更大 → 出料更厚。
   */
  zoneGapDeltaMm: number[];
}

/** 风环：8 分区风量与风温 */
export interface AirRingConfig {
  /** 各分区风量 m³/h（额定风量附近） */
  zoneFlow: number[];
  /** 各分区风温 ℃ */
  zoneTempC: number[];
  /** 风环距口模高度 mm（风环安装高度） */
  heightMm: number;
  /** 风环出口环缝宽度 mm（影响换热系数） */
  slotMm: number;
}

/** 工艺参数 */
export interface ProcessConfig {
  /** 吹胀比 BUR = 泡管直径 / 口模直径 */
  bur: number;
  /** 牵引比 TUR = 牵引线速度 / 口模出料线速度 */
  tur: number;
  /** 挤出产量 kg/h */
  throughputKgh: number;
  /** 熔体温度 ℃（口模出口） */
  meltTempC: number;
  /** 环境温度 ℃ */
  ambientC: number;
  /** 牵引辊/夹辊高度 mm（泡管仿真上界） */
  nipHeightMm: number;
  /** 目标平均膜厚 μm（仅用于工艺卡与达标判定，不强制反算） */
  targetThicknessUm: number;
}

/** 一个完整配方/工艺方案（IndexedDB 持久化的最小文档） */
export interface Recipe {
  id: string;
  name: string;
  /** 备注 / 工况描述 */
  note?: string;
  /** 是否内置测试配方 */
  builtin?: boolean;
  createdAt: number;
  updatedAt: number;
  materials: Material[];
  die: DieConfig;
  air: AirRingConfig;
  process: ProcessConfig;
}

/** 单个周向采样点的仿真结果 */
export interface ThicknessSample {
  /** 周向角 rad，0..2π，0 对应 0 号分区中心 */
  theta: number;
  /** 角度 ° */
  deg: number;
  /** 所属分区 0..7 */
  zone: number;
  /** 该点最终膜厚 μm */
  thicknessUm: number;
  /** 相对目标/均值的偏差 %（相对平均膜厚） */
  deviationPct: number;
  /** 该点冷冻线高度 mm */
  frostHeightMm: number;
  /** 该点冷却强度指数（无量纲，1=基准） */
  coolingIndex: number;
  /** 该点口模实际模隙 mm */
  dieGapMm: number;
}

/** 分区统计 */
export interface ZoneStat {
  zone: number;
  /** 分区中心角 ° */
  centerDeg: number;
  /** 分区平均膜厚 μm */
  meanThicknessUm: number;
  /** 分区膜厚标准差 μm */
  stdThicknessUm: number;
  /** 分区相对全局均值偏差 % */
  deviationPct: number;
  /** 分区平均冷冻线 mm */
  frostHeightMm: number;
  /** 分区冷却指数 */
  coolingIndex: number;
  /** 分区风量 m³/h */
  flow: number;
  /** 分区风温 ℃ */
  airTempC: number;
  /** 分区模隙偏差 mm */
  gapDeltaMm: number;
}

/** 泡管几何网格（供 WebGL2 建网格） */
export interface BubbleMesh {
  /** 轴向层数（从口模到夹辊） */
  axialSegments: number;
  /** 周向段数 = THETA_SAMPLES */
  radialSegments: number;
  /** 顶点位置 Float32Array，length = (axial+1)*(radial+1)*3 */
  positions: Float32Array;
  /** 每顶点膜厚 μm（用于着色），length = 顶点数 */
  thickness: Float32Array;
  /** 每顶点温度 ℃（冷却着色/可选） */
  temperature: Float32Array;
  /** 每顶点冷却指数 */
  cooling: Float32Array;
  /** 冷冻线环上各周向点的 y(mm)，length = radial+1（闭合重复首点） */
  frostRingY: Float32Array;
  /** 冷冻线处泡管半径 mm（用于画冷冻线环） */
  frostRingR: Float32Array;
  /** 口模处半径 mm */
  dieRadiusMm: number;
  /** 最大泡管半径 mm（= BUR*D/2，成形后） */
  bubbleRadiusMm: number;
  /** 夹辊高度 mm */
  nipHeightMm: number;
}

/** 汇总指标 */
export interface SimMetrics {
  /** 平均膜厚 μm */
  meanThicknessUm: number;
  /** 膜厚标准差 μm（周向采样） */
  stdThicknessUm: number;
  /** 厚度变异系数 CV % = std/mean*100 —— 核心均匀性指标 */
  cvPct: number;
  /** 最大膜厚 μm */
  maxThicknessUm: number;
  /** 最小膜厚 μm */
  minThicknessUm: number;
  /** 极差 μm */
  rangeUm: number;
  /** 周向总偏差幅度 % = (max-min)/mean*100 */
  rangePct: number;
  /** 平均冷冻线高度 mm */
  frostMeanMm: number;
  /** 冷冻线高度标准差 mm（周向不均） */
  frostStdMm: number;
  /** 冷冻线最低/最高 mm */
  frostMinMm: number;
  frostMaxMm: number;
  /** 理论平均膜厚（质量守恒）μm，用于校验 */
  theoreticalMeanUm: number;
  /** 口模出料线速度 m/min */
  dieExitSpeedMpm: number;
  /** 牵引线速度 m/min */
  takeupSpeedMpm: number;
  /** 熔体密度 g/cm³（配比加权） */
  blendDensity: number;
  /** 加权熔指 */
  blendMfr: number;
  /** 厚度达标率 %（落在 target ±10% 内的采样占比） */
  targetHitPct: number;
  /** 目标膜厚 μm（来自工艺参数，图表目标线用） */
  targetThicknessUm: number;
}

/** 一次完整仿真结果 */
export interface SimResult {
  id: string;
  /** 计算耗时 ms（Worker 内） */
  computeMs: number;
  /** 时间戳 */
  at: number;
  samples: ThicknessSample[];
  zones: ZoneStat[];
  metrics: SimMetrics;
  mesh: BubbleMesh;
  /** 输入配方的精简指纹（参数哈希），用于主线程判断结果是否过期 */
  fingerprint: string;
  /** 模型版本，便于后续校准 */
  modelVersion: number;
}

/** 单个分区的调优建议 */
export interface ZoneSuggestion {
  zone: number;
  centerDeg: number;
  /** 建议风量调整量 m³/h（正=加大风量/加强冷却） */
  flowDelta: number;
  /** 建议风温调整量 ℃（负=降低风温/加强冷却） */
  tempDeltaC: number;
  /** 建议后的风量 */
  suggestedFlow: number;
  /** 建议后的风温 */
  suggestedTempC: number;
  /** 建议前该分区平均厚度偏差 % */
  beforeDeviationPct: number;
  /** 预测建议后该分区平均厚度偏差 % */
  predictedDeviationPct: number;
  /** 调整方向的人类可读说明 */
  rationale: string;
}

/** 自动调优结果 */
export interface TuneSuggestion {
  id: string;
  at: number;
  /** 建议的完整风环配置（可直接应用） */
  suggestedAir: AirRingConfig;
  /** 分区建议明细 */
  zones: ZoneSuggestion[];
  /** 调优前指标 */
  before: SimMetrics;
  /** 预测调优后指标（在 Worker 内用同一模型实算） */
  predicted: SimMetrics;
  /** 预测 CV 下降百分点 */
  cvDropPctPoints: number;
  /** 预测 CV 相对下降 % */
  cvDropRelativePct: number;
  /** 优化迭代次数 */
  iterations: number;
  /** 计算耗时 ms */
  computeMs: number;
  /** 给用户的总结论 */
  summary: string;
}

// ---------------- Worker 消息协议 ----------------

export type WorkerRequest =
  | { kind: 'simulate'; reqId: number; recipe: Recipe }
  | { kind: 'tune'; reqId: number; recipe: Recipe; options?: TuneOptions };

export interface TuneOptions {
  /** 风量单分区调整步长上限 m³/h */
  maxFlowStep?: number;
  /** 风温单分区调整步长上限 ℃ */
  maxTempStepC?: number;
  /** 迭代上限 */
  maxIter?: number;
}

export type WorkerResponse =
  | { kind: 'simulate'; reqId: number; ok: true; result: SimResult }
  | { kind: 'tune'; reqId: number; ok: true; suggestion: TuneSuggestion }
  | { kind: 'error'; reqId: number; error: string };

// ---------------- 应用层状态 ----------------

export type PageId = 'materials' | 'die' | 'airring' | 'bubble' | 'analysis' | 'card';

export interface PageDef {
  id: PageId;
  label: string;
  short: string;
  icon: string; // 内联 SVG path 数据（24x24）
  desc: string;
}
