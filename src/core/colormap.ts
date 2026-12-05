// ============================================================
// 厚度色标：低厚(蓝) → 青 → 绿 → 黄 → 红(高厚)
// WebGL2 顶点着色与 Canvas 厚度分布图共用同一套色带，保证所见即所得
// ============================================================

export type RGB = [number, number, number];

/** 色标节点（位置 0..1，RGB 0..255），仿工业厚度热力图 */
const STOPS: Array<{ p: number; c: RGB }> = [
  { p: 0.0, c: [30, 64, 175] }, // 深蓝 #1e40af 偏薄
  { p: 0.18, c: [14, 165, 233] }, // 天蓝 #0ea5e9
  { p: 0.38, c: [34, 211, 238] }, // 青 #22d3ee
  { p: 0.52, c: [34, 197, 94] }, // 绿 #22c55e 基准
  { p: 0.68, c: [234, 179, 8] }, // 黄 #eab308
  { p: 0.84, c: [249, 115, 22] }, // 橙 #f97316
  { p: 1.0, c: [220, 38, 38] }, // 红 #dc2626 偏厚
];

function mix(a: RGB, b: RGB, t: number): RGB {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}

/** 输入归一化位置 t∈[0,1]，返回 0..255 RGB */
export function thicknessColorAt(t: number): RGB {
  const x = Math.min(1, Math.max(0, t));
  for (let i = 0; i < STOPS.length - 1; i++) {
    const s0 = STOPS[i];
    const s1 = STOPS[i + 1];
    if (x >= s0.p && x <= s1.p) {
      const local = (x - s0.p) / (s1.p - s0.p);
      return mix(s0.c, s1.c, local);
    }
  }
  return STOPS[STOPS.length - 1].c;
}

/** 任意厚度值 → RGB（按 min/max 归一化） */
export function thicknessColor(value: number, min: number, max: number): RGB {
  if (max - min < 1e-6) return thicknessColorAt(0.5);
  return thicknessColorAt((value - min) / (max - min));
}

/** 0..1 浮点 RGB（WebGL 顶点色用） */
export function thicknessColor01(value: number, min: number, max: number): [number, number, number] {
  const [r, g, b] = thicknessColor(value, min, max);
  return [r / 255, g / 255, b / 255];
}

/** 生成 CSS 线性渐变字符串（图例用） */
export function thicknessGradientCss(direction = 'to right'): string {
  const parts = STOPS.map((s) => `rgb(${s.c[0]},${s.c[1]},${s.c[2]}) ${(s.p * 100).toFixed(0)}%`);
  return `linear-gradient(${direction}, ${parts.join(', ')})`;
}

/** 把 RGB 转成 css rgba 字符串 */
export function rgba(c: RGB, alpha = 1): string {
  return `rgba(${c[0]},${c[1]},${c[2]},${alpha})`;
}

/**
 * 统一厚度色标域：以理论/平均膜厚为中心的固定相对带宽 ±12%。
 * 这样调优后残余 <1% 的偏差不会被 per-result min/max 拉伸成“彩虹”，
 * 均匀膜应整体呈中段绿色；跨配方（10μm~50μm）也用同一相对口径。
 */
export const THICKNESS_FULL_SCALE_PCT = 12;

export function thicknessDomain(centerUm: number): { min: number; max: number; center: number } {
  const c = centerUm > 0 ? centerUm : 1;
  const half = (c * THICKNESS_FULL_SCALE_PCT) / 100;
  return { min: c - half, max: c + half, center: c };
}

/** 按相对偏差 % 直接取色（devPct=0 → 色标中段），用于极坐标径向映射等 */
export function thicknessColorByDeviation(devPct: number): RGB {
  const u = 0.5 + devPct / (THICKNESS_FULL_SCALE_PCT * 2);
  return thicknessColorAt(Math.max(0, Math.min(1, u)));
}
