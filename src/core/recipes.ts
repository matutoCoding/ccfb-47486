// ============================================================
// 内置测试配方（8 种）+ 原料牌号库 + 配方工厂
// 八种配方覆盖：标准基准 / 换料漂移 / 风环失衡 / 冷风过强 /
//             HDPE 高熔点 / PP 高牵引 / EVA 低熔点宽幅 / 超薄偏磨堵塞
// ============================================================

import type { Recipe, Material, AirRingConfig, DieConfig, ProcessConfig } from './types';
import { ZONE_COUNT } from './types';

/** 内置配方固定时间戳，保证 IndexedDB 种子与测试可复现 */
export const BUILTIN_TS = 1764000000000; // 2026-11-25 附近

/** 由口模直径推导单分区额定风量 m³/h（总风量约 8×qRef，工程经验量级） */
export function flowRefForDiameter(diameterMm: number): number {
  return Math.round(2.4 * diameterMm);
}

function z8(v: number[]): number[] {
  if (v.length !== ZONE_COUNT) throw new Error(`需要 ${ZONE_COUNT} 个分区值，收到 ${v.length}`);
  return v.slice();
}

/** 常用树脂牌号库（原料页“快速添加”） */
export const MATERIAL_LIBRARY: Array<Omit<Material, 'id' | 'ratio'> & { ratio?: number }> = [
  { name: 'LDPE 2426H', grade: 'LDPE', mfr: 2.0, density: 0.922, meltDensityFactor: 0.92 },
  { name: 'LDPE 2100TN00', grade: 'LDPE', mfr: 0.35, density: 0.921, meltDensityFactor: 0.92 },
  { name: 'LLDPE 7042', grade: 'LLDPE', mfr: 1.0, density: 0.918, meltDensityFactor: 0.92 },
  { name: 'LLDPE 7050', grade: 'LLDPE', mfr: 2.0, density: 0.92, meltDensityFactor: 0.92 },
  { name: 'mLLDPE 1018FA', grade: 'mPE', mfr: 1.0, density: 0.912, meltDensityFactor: 0.92 },
  { name: 'HDPE 5000S', grade: 'HDPE', mfr: 0.9, density: 0.952, meltDensityFactor: 0.9 },
  { name: 'HDPE 5200B', grade: 'HDPE', mfr: 0.35, density: 0.958, meltDensityFactor: 0.9 },
  { name: 'PP T30S', grade: 'PP', mfr: 3.0, density: 0.905, meltDensityFactor: 0.9 },
  { name: 'EVA V1810', grade: 'EVA', mfr: 2.5, density: 0.935, meltDensityFactor: 0.93 },
  { name: 'EVA V2825', grade: 'EVA', mfr: 2.8, density: 0.94, meltDensityFactor: 0.93 },
];

let matSeq = 0;
export function makeMaterial(partial: Partial<Material> & { name: string }): Material {
  matSeq += 1;
  return {
    id: `mat-${Date.now().toString(36)}-${matSeq}-${Math.floor(Math.random() * 1e4).toString(36)}`,
    mfr: 2.0,
    density: 0.92,
    ratio: 50,
    ...partial,
  };
}

interface RecipeSeed {
  id: string;
  name: string;
  note: string;
  materials: Array<Omit<Material, 'id'> & { id?: string }>;
  die: { diameterMm: number; gapMm: number; zoneGapDeltaMm: number[] };
  air: { zoneFlow: number[]; zoneTempC: number[]; heightMm: number; slotMm: number };
  process: ProcessConfig;
}

function buildRecipe(seed: RecipeSeed): Recipe {
  const materials: Material[] = seed.materials.map((m, i) => ({
    id: m.id ?? `${seed.id}-mat-${i}`,
    name: m.name,
    grade: m.grade,
    mfr: m.mfr,
    density: m.density,
    ratio: m.ratio,
    meltDensityFactor: m.meltDensityFactor ?? 0.92,
  }));
  const die: DieConfig = {
    diameterMm: seed.die.diameterMm,
    gapMm: seed.die.gapMm,
    zoneGapDeltaMm: z8(seed.die.zoneGapDeltaMm),
  };
  const air: AirRingConfig = {
    zoneFlow: z8(seed.air.zoneFlow),
    zoneTempC: z8(seed.air.zoneTempC),
    heightMm: seed.air.heightMm,
    slotMm: seed.air.slotMm,
  };
  return {
    id: seed.id,
    name: seed.name,
    note: seed.note,
    builtin: true,
    createdAt: BUILTIN_TS,
    updatedAt: BUILTIN_TS,
    materials,
    die,
    air,
    process: seed.process,
  };
}

const P = (p: Partial<ProcessConfig> & Pick<ProcessConfig, 'bur' | 'tur'>): ProcessConfig => ({
  throughputKgh: 160,
  meltTempC: 200,
  ambientC: 25,
  nipHeightMm: 6000,
  targetThicknessUm: 40,
  ...p,
});

/** 八种测试配方（顺序即工艺卡/配方选择器中的顺序） */
export const BUILTIN_RECIPES: Recipe[] = [
  buildRecipe({
    id: 'r01-ldpe-standard',
    name: 'R01 LDPE 通用包装膜·标准工况',
    note: '70% LDPE 2426H + 30% LLDPE 7042。模隙与风环基本均衡，作为均匀性基准（CV 应很低）。',
    materials: [
      { name: 'LDPE 2426H', grade: 'LDPE', mfr: 2.0, density: 0.922, ratio: 70 },
      { name: 'LLDPE 7042', grade: 'LLDPE', mfr: 1.0, density: 0.918, ratio: 30 },
    ],
    die: {
      diameterMm: 250,
      gapMm: 1.2,
      zoneGapDeltaMm: [0.015, -0.01, 0.005, 0.0, -0.015, 0.01, 0.005, -0.005],
    },
    air: {
      zoneFlow: [600, 595, 605, 600, 590, 610, 600, 600],
      zoneTempC: [28, 28, 27, 28, 29, 27, 28, 28],
      heightMm: 220,
      slotMm: 1.6,
    },
    process: P({ bur: 2.5, tur: 12, throughputKgh: 160, meltTempC: 195, targetThicknessUm: 40 }),
  }),

  buildRecipe({
    id: 'r02-mfr-shift',
    name: 'R02 换料熔指漂移·厚薄道',
    note: '【核心场景】原 LDPE 用尽，换入高熔指 LDPE 4.5 并提高 LLDPE 比例后，模具有偏磨（2 个厚道/薄道），风环仍按旧配方设定，3/4 区风大温低、0/7 区风小温高，厚度周向明显不均，收卷松紧不一。',
    materials: [
      { name: 'LDPE 高熔指 2426H-改', grade: 'LDPE', mfr: 4.5, density: 0.923, ratio: 55 },
      { name: 'LLDPE 7042', grade: 'LLDPE', mfr: 0.8, density: 0.918, ratio: 45 },
    ],
    die: {
      diameterMm: 250,
      gapMm: 1.15,
      zoneGapDeltaMm: [0.06, 0.02, -0.03, -0.07, -0.06, -0.02, 0.03, 0.07],
    },
    air: {
      zoneFlow: [520, 560, 640, 700, 680, 620, 560, 500],
      zoneTempC: [30, 28, 24, 20, 22, 26, 30, 32],
      heightMm: 220,
      slotMm: 1.6,
    },
    process: P({ bur: 2.8, tur: 14, throughputKgh: 170, meltTempC: 205, targetThicknessUm: 29 }),
  }),

  buildRecipe({
    id: 'r03-air-imbalance',
    name: 'R03 风环分区失衡·收卷一边松一边紧',
    note: '【风环故障典型】口模状态良好，但风环 3/4 区风量过小且风温偏高（冷却不足→偏薄），7/0 区风量过大且冷风强（冷却过度→偏厚）。正是老师傅调一下午的那种周向偏差，可用自动建议直接拉平。',
    materials: [
      { name: 'LLDPE 7042', grade: 'LLDPE', mfr: 1.0, density: 0.918, ratio: 80 },
      { name: 'mLLDPE 1018FA', grade: 'mPE', mfr: 1.5, density: 0.912, ratio: 20 },
    ],
    die: {
      diameterMm: 300,
      gapMm: 1.25,
      zoneGapDeltaMm: [0.01, -0.005, 0.0, 0.005, -0.01, 0.005, 0.0, -0.005],
    },
    air: {
      zoneFlow: [760, 700, 560, 480, 520, 640, 820, 880],
      zoneTempC: [24, 26, 32, 38, 36, 30, 22, 20],
      heightMm: 240,
      slotMm: 1.7,
    },
    process: P({ bur: 2.4, tur: 11, throughputKgh: 200, meltTempC: 210, targetThicknessUm: 47 }),
  }),

  buildRecipe({
    id: 'r04-cold-highflow',
    name: 'R04 低温大风·冷冻线偏低',
    note: '重包装 LDPE（MFR 0.35）高吹胀比工况。风环整体风量偏大、风温低至 6~14℃，冷冻线明显偏低且周向有差异；重点观察冷冻线高度与厚度着色，再用分区建议消除周向差。',
    materials: [
      { name: 'LDPE 2100TN00', grade: 'LDPE', mfr: 0.35, density: 0.921, ratio: 100 },
    ],
    die: {
      diameterMm: 200,
      gapMm: 1.3,
      zoneGapDeltaMm: [0.03, -0.02, 0.01, 0.0, -0.03, 0.02, 0.0, 0.01],
    },
    air: {
      zoneFlow: [560, 580, 540, 520, 540, 560, 590, 600],
      zoneTempC: [8, 10, 12, 14, 12, 10, 8, 6],
      heightMm: 200,
      slotMm: 1.5,
    },
    process: P({ bur: 3.2, tur: 9, throughputKgh: 120, meltTempC: 190, targetThicknessUm: 45 }),
  }),

  buildRecipe({
    id: 'r05-hdpe-highmelt',
    name: 'R05 HDPE 高强膜·高熔点高产量',
    note: 'HDPE 5000S 65% + LLDPE 35%，熔体温度 230℃、产量 260kg/h、宽口模 Φ350。冷冻线高（HDPE 结晶温度高），模具有轻微微偏磨，风温偏高且风量呈梯度。',
    materials: [
      { name: 'HDPE 5000S', grade: 'HDPE', mfr: 0.9, density: 0.952, ratio: 65 },
      { name: 'LLDPE 7042', grade: 'LLDPE', mfr: 1.0, density: 0.918, ratio: 35 },
    ],
    die: {
      diameterMm: 350,
      gapMm: 1.4,
      zoneGapDeltaMm: [0.04, 0.01, -0.02, -0.05, -0.04, -0.01, 0.02, 0.05],
    },
    air: {
      zoneFlow: [820, 860, 900, 940, 920, 880, 840, 800],
      zoneTempC: [35, 38, 40, 42, 40, 38, 36, 34],
      heightMm: 260,
      slotMm: 1.8,
    },
    process: P({ bur: 2.2, tur: 16, throughputKgh: 260, meltTempC: 230, targetThicknessUm: 40 }),
  }),

  buildRecipe({
    id: 'r06-pp-thin',
    name: 'R06 PP/LDPE 吹膜·高牵引薄规格',
    note: 'PP T30S 70% + LDPE 30% 改善泡管稳定性，Φ180 小口模、高牵引比 22，目标膜厚约 23μm。PP 结晶温度高，风环分区差异在高牵引下被放大。',
    materials: [
      { name: 'PP T30S', grade: 'PP', mfr: 3.0, density: 0.905, ratio: 70 },
      { name: 'LDPE 2426H', grade: 'LDPE', mfr: 2.0, density: 0.922, ratio: 30 },
    ],
    die: {
      diameterMm: 180,
      gapMm: 0.95,
      zoneGapDeltaMm: [0.04, 0.01, -0.02, -0.05, -0.04, -0.01, 0.02, 0.04],
    },
    air: {
      zoneFlow: [460, 420, 380, 360, 400, 460, 500, 480],
      zoneTempC: [26, 30, 34, 36, 32, 28, 24, 22],
      heightMm: 180,
      slotMm: 1.4,
    },
    process: P({ bur: 1.9, tur: 22, throughputKgh: 110, meltTempC: 225, nipHeightMm: 5500, targetThicknessUm: 23 }),
  }),

  buildRecipe({
    id: 'r07-eva-wide',
    name: 'R07 EVA 农膜·低熔点宽幅泡管',
    note: 'EVA(VA18%) 60% + LDPE 40%，Φ400 宽口模、BUR 3.0，泡管直径达 1200mm。EVA 熔点低，冷风温度低；风环风量沿周向有渐变，观察宽泡管上的厚度色带。',
    materials: [
      { name: 'EVA V1810', grade: 'EVA', mfr: 2.5, density: 0.935, ratio: 60 },
      { name: 'LDPE 2426H', grade: 'LDPE', mfr: 1.8, density: 0.922, ratio: 40 },
    ],
    die: {
      diameterMm: 400,
      gapMm: 1.5,
      zoneGapDeltaMm: [0.02, -0.02, 0.01, 0.03, 0.02, -0.01, -0.02, 0.01],
    },
    air: {
      zoneFlow: [900, 940, 980, 1020, 1000, 960, 920, 880],
      zoneTempC: [18, 20, 22, 24, 22, 20, 18, 16],
      heightMm: 280,
      slotMm: 1.8,
    },
    process: P({ bur: 3.0, tur: 10, throughputKgh: 300, meltTempC: 175, targetThicknessUm: 50 }),
  }),

  buildRecipe({
    id: 'r08-ultrathin-worn-blocked',
    name: 'R08 超薄膜·口模偏磨叠加风环堵塞',
    note: '【最恶劣工况】LLDPE/mPE 超薄约 10μm，高吹胀 3.4、高牵引 24；口模 2/3/4 区偏磨间隙偏小，风环 2/3 区滤网堵塞风量仅 260~300，两处缺陷叠加形成明显薄带，CV 最高。自动调优应把 CV 砍掉一半以上。',
    materials: [
      { name: 'LLDPE 7042', grade: 'LLDPE', mfr: 1.2, density: 0.918, ratio: 90 },
      { name: 'mLLDPE 1018FA', grade: 'mPE', mfr: 2.0, density: 0.912, ratio: 10 },
    ],
    die: {
      diameterMm: 200,
      gapMm: 0.85,
      zoneGapDeltaMm: [0.05, 0.02, -0.03, -0.06, -0.05, -0.02, 0.03, 0.06],
    },
    air: {
      zoneFlow: [500, 480, 300, 260, 420, 500, 520, 490],
      zoneTempC: [26, 26, 30, 32, 28, 25, 24, 25],
      heightMm: 200,
      slotMm: 1.5,
    },
    process: P({ bur: 3.4, tur: 24, throughputKgh: 130, meltTempC: 215, targetThicknessUm: 10 }),
  }),
];

/** 新建空白配方（以 R01 为模板的均衡初值） */
export function createCustomRecipe(name = '我的新配方'): Recipe {
  const t = Date.now();
  const base = BUILTIN_RECIPES[0];
  const r: Recipe = structuredClone(base);
  r.id = `custom-${t.toString(36)}`;
  r.name = name;
  r.note = '用户自建配方';
  r.builtin = false;
  r.createdAt = t;
  r.updatedAt = t;
  r.materials = base.materials.map((m) => ({ ...m, id: `${r.id}-mat-${Math.random().toString(36).slice(2, 8)}` }));
  return r;
}

export function cloneRecipe(r: Recipe): Recipe {
  return structuredClone(r);
}
