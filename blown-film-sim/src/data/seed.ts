// 种子数据：8 种原料 + 8 套测试配方 + 默认口模/风环/工艺
import { ZONE_COUNT } from '../constants.ts';
import type { AppState, Material, ProcessConfig, Recipe } from '../types.ts';

export const SEED_MATERIALS: Material[] = [
  { id: 'm-ldpe-2426', name: 'LDPE 2426H', kind: 'LDPE', mfi: 2.0, density: 0.924, freezeTemp: 108, cp: 2300, note: '薄膜级高压料，泡管稳定性好' },
  { id: 'm-ldpe-1810', name: 'LDPE 1810D', kind: 'LDPE', mfi: 0.3, density: 0.921, freezeTemp: 106, cp: 2300, note: '重包装膜料，熔体强度高' },
  { id: 'm-lldpe-7042', name: 'LLDPE 7042', kind: 'LLDPE', mfi: 2.0, density: 0.918, freezeTemp: 116, cp: 2350, note: '吹膜通用线性料，拉伸强度高' },
  { id: 'm-lldpe-7050', name: 'LLDPE 7050', kind: 'LLDPE', mfi: 1.0, density: 0.920, freezeTemp: 118, cp: 2350, note: '高挺度线性料' },
  { id: 'm-mll-3518', name: 'mLLDPE 3518CB', kind: 'mLLDPE', mfi: 3.5, density: 0.918, freezeTemp: 117, cp: 2380, note: '茂金属，热封性能优' },
  { id: 'm-hdpe-5000s', name: 'HDPE 5000S', kind: 'HDPE', mfi: 0.9, density: 0.950, freezeTemp: 130, cp: 2250, note: '低压高密料，背心袋用' },
  { id: 'm-pp-t03', name: 'PP T03 (拉丝级)', kind: 'PP', mfi: 3.0, density: 0.900, freezeTemp: 152, cp: 2100, note: 'CPP/吹膜 PP，凝固温度高' },
  { id: 'm-master-white', name: '白色母料 TiO₂ 60%', kind: '母料', mfi: 8.0, density: 1.650, freezeTemp: 110, cp: 1800, note: '高浓度白色母，添加量 3–8%' },
];

/** 每套配方附带的典型工艺窗口（切换配方时载入） */
export interface RecipeProcess {
  bur: number;
  ddr: number;
  targetFlh: number;
  throughput: number;
  meltTemp: number;
  ambientTemp: number;
}

export const SEED_RECIPES: Array<Recipe & { process: RecipeProcess; descr: string }> = [
  {
    id: 'r-pe-shopping',
    name: '普通背心袋膜 (LDPE/LLDPE)',
    descr: '超市背心袋，厚度 20μm',
    components: [
      { materialId: 'm-ldpe-2426', ratio: 40 },
      { materialId: 'm-lldpe-7042', ratio: 55 },
      { materialId: 'm-master-white', ratio: 5 },
    ],
    process: { bur: 2.2, ddr: 25, targetFlh: 420, throughput: 45, meltTemp: 185, ambientTemp: 25 },
    updatedAt: 0,
  },
  {
    id: 'r-heavy-duty',
    name: '重包装膜 (LDPE 厚膜)',
    descr: '化工原料 25kg 袋，80μm 厚膜',
    components: [
      { materialId: 'm-ldpe-1810', ratio: 70 },
      { materialId: 'm-lldpe-7050', ratio: 25 },
      { materialId: 'm-master-white', ratio: 5 },
    ],
    process: { bur: 1.8, ddr: 12.5, targetFlh: 520, throughput: 60, meltTemp: 195, ambientTemp: 25 },
    updatedAt: 0,
  },
  {
    id: 'r-stretch-like',
    name: '内衬膜 (LLDPE 高牵引)',
    descr: '箱体内衬薄模 15μm，高 DDR',
    components: [
      { materialId: 'm-lldpe-7042', ratio: 80 },
      { materialId: 'm-ldpe-2426', ratio: 17 },
      { materialId: 'm-master-white', ratio: 3 },
    ],
    process: { bur: 2.5, ddr: 53, targetFlh: 380, throughput: 38, meltTemp: 200, ambientTemp: 28 },
    updatedAt: 0,
  },
  {
    id: 'r-metallocene',
    name: '茂金属热封膜',
    descr: '复合膜热封层 25μm',
    components: [
      { materialId: 'm-mll-3518', ratio: 60 },
      { materialId: 'm-lldpe-7042', ratio: 35 },
      { materialId: 'm-master-white', ratio: 5 },
    ],
    process: { bur: 2.3, ddr: 32, targetFlh: 450, throughput: 42, meltTemp: 205, ambientTemp: 25 },
    updatedAt: 0,
  },
  {
    id: 'r-hdpe-shirt',
    name: 'HDPE 低压背心袋',
    descr: '高挺度薄袋 12μm，小模泡',
    components: [
      { materialId: 'm-hdpe-5000s', ratio: 85 },
      { materialId: 'm-ldpe-2426', ratio: 12 },
      { materialId: 'm-master-white', ratio: 3 },
    ],
    process: { bur: 1.5, ddr: 67, targetFlh: 300, throughput: 35, meltTemp: 215, ambientTemp: 25 },
    updatedAt: 0,
  },
  {
    id: 'r-pp-blown',
    name: 'PP 吹膜 (下吹水冷工艺参照)',
    descr: '高透明 PP 膜 30μm，凝固温度高',
    components: [
      { materialId: 'm-pp-t03', ratio: 92 },
      { materialId: 'm-master-white', ratio: 8 },
    ],
    process: { bur: 1.6, ddr: 27, targetFlh: 560, throughput: 30, meltTemp: 225, ambientTemp: 22 },
    updatedAt: 0,
  },
  {
    id: 'r-shrink',
    name: '交联收缩包装膜',
    descr: '托盘集合包装 50μm',
    components: [
      { materialId: 'm-ldpe-1810', ratio: 55 },
      { materialId: 'm-lldpe-7050', ratio: 40 },
      { materialId: 'm-master-white', ratio: 5 },
    ],
    process: { bur: 2.0, ddr: 16, targetFlh: 480, throughput: 50, meltTemp: 190, ambientTemp: 26 },
    updatedAt: 0,
  },
  {
    id: 'r-multilayer-core',
    name: '共挤芯层配方 (LLDPE/mLL)',
    descr: '三层共挤中间层 20μm',
    components: [
      { materialId: 'm-lldpe-7042', ratio: 50 },
      { materialId: 'm-mll-3518', ratio: 30 },
      { materialId: 'm-ldpe-2426', ratio: 15 },
      { materialId: 'm-master-white', ratio: 5 },
    ],
    process: { bur: 2.4, ddr: 40, targetFlh: 430, throughput: 48, meltTemp: 200, ambientTemp: 25 },
    updatedAt: 0,
  },
];

/** 构造默认状态（首次启动写入 IndexedDB） */
export function buildDefaultState(): AppState {
  const recipes: Recipe[] = SEED_RECIPES.map(({ process: _p, descr: _d, ...r }) => ({
    ...r,
    updatedAt: Date.now(),
  }));
  const first = SEED_RECIPES[0].process;
  const process: ProcessConfig = {
    ...first,
    disturbanceOn: true,
    disturbanceAmplitude: 6,
  };
  return {
    materials: SEED_MATERIALS.map((m) => ({ ...m })),
    recipes,
    activeRecipeId: recipes[0].id,
    die: {
      diameter: 200,
      gap: 0.5,
      gapZone: new Array(ZONE_COUNT).fill(1),
    },
    air: {
      diameter: 420,
      flowZone: new Array(ZONE_COUNT).fill(100),
      tempZone: new Array(ZONE_COUNT).fill(25),
    },
    process,
  };
}

/** 切换配方时取该配方的典型工艺参数 */
export function recipeProcess(recipeId: string): RecipeProcess | undefined {
  return SEED_RECIPES.find((r) => r.id === recipeId)?.process;
}

export function recipeDescr(recipeId: string): string {
  return SEED_RECIPES.find((r) => r.id === recipeId)?.descr ?? '';
}
