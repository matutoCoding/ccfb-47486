// 全局类型定义

/** 原料（树脂 / 母料） */
export interface Material {
  id: string;
  name: string;
  kind: 'LDPE' | 'LLDPE' | 'HDPE' | 'mLLDPE' | 'PP' | '母料';
  /** 熔融指数 MI，g/10min (190℃/2.16kg，PP 为 230℃) */
  mfi: number;
  /** 密度，g/cm³ */
  density: number;
  /** 结晶/凝固温度，℃ */
  freezeTemp: number;
  /** 比热容，J/(kg·K) */
  cp: number;
  note?: string;
}

/** 配方中的一种原料及配比（百分比，合计 100） */
export interface RecipeComponent {
  materialId: string;
  ratio: number;
}

/** 配方 */
export interface Recipe {
  id: string;
  name: string;
  components: RecipeComponent[];
  updatedAt: number;
}

/** 口模参数（24 分区） */
export interface DieConfig {
  /** 口模直径 D0，mm */
  diameter: number;
  /** 平均口模间隙 g0，mm */
  gap: number;
  /** 各区间隙相对偏差，1.0 = 与平均间隙一致；长度 = ZONE_COUNT */
  gapZone: number[];
}

/** 风环参数（24 分区） */
export interface AirRingConfig {
  /** 风环内径，mm（展示用） */
  diameter: number;
  /** 各区风量（相对值，% 标称）；长度 = ZONE_COUNT */
  flowZone: number[];
  /** 各区风温，℃；长度 = ZONE_COUNT */
  tempZone: number[];
}

/** 工艺 / 仿真输入参数 */
export interface ProcessConfig {
  /** 吹胀比 BUR = 泡管直径 / 口模直径 */
  bur: number;
  /** 牵引比 DDR = 口模间隙 / 名义膜厚 */
  ddr: number;
  /** 目标冷冻线高度 FLH，mm（平均工况下的标称高度） */
  targetFlh: number;
  /** 挤出量 Q，kg/h */
  throughput: number;
  /** 挤出熔体温度，℃ */
  meltTemp: number;
  /** 环境/进风温度，℃ */
  ambientTemp: number;
  /** 启用风环分区扰动（演示初始厚薄不均） */
  disturbanceOn: boolean;
  disturbanceAmplitude: number;
}

/** 原料页/口模页/风环页共用的应用状态 */
export interface AppState {
  materials: Material[];
  recipes: Recipe[];
  activeRecipeId: string;
  die: DieConfig;
  air: AirRingConfig;
  process: ProcessConfig;
}

/** 单个周向分区的仿真结果 */
export interface ZoneResult {
  /** 分区序号 0..ZONE_COUNT-1 */
  index: number;
  /** 角度，度 */
  angle: number;
  /** 局部口模间隙，mm */
  gap: number;
  /** 局部风量，% */
  flow: number;
  /** 局部风温，℃ */
  airTemp: number;
  /** 局部实际冷冻线高度，mm */
  flh: number;
  /** 局部膜厚，μm */
  thickness: number;
  /** 相对名义膜厚偏差，% */
  deviation: number;
}

/** 泡管轴向一个高度切片上的周向几何（供 WebGL 渲染） */
export interface BubbleSlice {
  /** 高度 z，mm（相对口模出口） */
  z: number;
  /** 每分区该高度处的半径，mm */
  radius: number[];
}

/** 一次完整仿真结果 */
export interface SimResult {
  /** 名义（平均）膜厚，μm */
  nominalThickness: number;
  /** 平均膜厚，μm */
  avgThickness: number;
  /** 最大膜厚，μm */
  maxThickness: number;
  /** 最小膜厚，μm */
  minThickness: number;
  /** 平均绝对偏差，% */
  avgAbsDeviation: number;
  /** 极差 (max-min)/avg，% */
  rangePct: number;
  /** 标准差相对均值，% */
  sigmaPct: number;
  /** 平均实际冷冻线高度，mm */
  avgFlh: number;
  /** 目标冷冻线高度，mm */
  targetFlh: number;
  /** 名义牵引线速度，m/min */
  lineSpeed: number;
  /** 泡管最大（冻结）半径，mm */
  bubbleRadius: number;
  /** 各分区结果 */
  zones: ZoneResult[];
  /** 轴向泡管几何 */
  slices: BubbleSlice[];
  /** 轴向高度网格，mm */
  zGrid: number[];
  /** 名义径向外形 r(z)，mm（对称基准） */
  rProfile: number[];
  /** 本次仿真使用的有效风量（含扰动），% */
  effectiveFlow: number[];
  /** 输入快照，用于结果溯源 */
  inputs: {
    recipeName: string;
    bur: number;
    ddr: number;
    throughput: number;
    meltTemp: number;
    blendDensity: number;
    blendFreezeTemp: number;
    blendMfi: number;
  };
  /** 计算耗时，ms */
  elapsedMs: number;
}

/** 单条风环调整建议 */
export interface ZoneSuggestion {
  index: number;
  angle: number;
  /** 当前厚度偏差，%（正=偏厚） */
  deviation: number;
  /** 当前风量，% */
  currentFlow: number;
  /** 建议风量，% */
  suggestedFlow: number;
  /** 建议调整量，百分点（负=关小） */
  deltaFlow: number;
  /** 建议风温调整，℃（可选辅助手段） */
  deltaTemp: number;
  reason: string;
}

/** 完整调整建议报告 */
export interface AdvisorReport {
  /** 调整前平均绝对偏差，% */
  beforeAvgAbs: number;
  /** 按建议调整后的预测平均绝对偏差，% */
  afterAvgAbs: number;
  /** 预测偏差下降幅度（百分比点） */
  improvementPct: number;
  /** 相对改善比例，% */
  improvementRelative: number;
  suggestions: ZoneSuggestion[];
  /** 口模间隙修正建议（长期偏差才需要） */
  dieGapNote?: string;
}

/** Worker 通信消息 */
export interface SimRequest {
  seq: number;
  state: AppState;
}

export interface SimResponse {
  seq: number;
  result: SimResult;
  error?: string;
}
