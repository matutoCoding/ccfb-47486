// 配方混合属性：按质量配比加权
import type { Material, Recipe } from '../types.ts';

export interface BlendProps {
  density: number;       // g/cm³
  freezeTemp: number;    // ℃ 凝固温度
  mfi: number;           // g/10min（对数混合）
  cp: number;            // J/(kg·K)
  valid: boolean;
  ratioSum: number;
  missing: string[];
}

/**
 * 计算配方的混合物性。
 * - 密度、凝固温度、比热容按质量分数线性加权
 * - 熔指按对数加权（混炼后 MI 的常用工程近似：log MI 可加）
 */
export function blendProperties(recipe: Recipe | undefined, materials: Material[]): BlendProps {
  const matMap = new Map(materials.map((m) => [m.id, m]));
  const comps = (recipe?.components ?? []).filter((c) => c.ratio > 0);
  const ratioSum = comps.reduce((s, c) => s + c.ratio, 0);
  const missing = comps.filter((c) => !matMap.has(c.materialId)).map((c) => c.materialId);

  if (!recipe || comps.length === 0 || Math.abs(ratioSum - 100) > 0.01 || missing.length > 0) {
    return { density: 0.92, freezeTemp: 110, mfi: 2, cp: 2300, valid: false, ratioSum, missing };
  }

  let density = 0;
  let freezeTemp = 0;
  let cp = 0;
  let logMfi = 0;
  for (const c of comps) {
    const m = matMap.get(c.materialId)!;
    const w = c.ratio / 100;
    density += m.density * w;
    freezeTemp += m.freezeTemp * w;
    cp += m.cp * w;
    logMfi += Math.log(Math.max(m.mfi, 0.01)) * w;
  }
  return {
    density,
    freezeTemp,
    mfi: Math.exp(logMfi),
    cp,
    valid: true,
    ratioSum,
    missing,
  };
}
