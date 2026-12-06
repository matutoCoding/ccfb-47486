// Canvas 2D 图表：周向厚度极坐标图 + 直角坐标厚度曲线 + 分区柱状条
import { devColor, fmt } from './dom.ts';
import type { SimResult, ZoneResult } from '../types.ts';

function setup(canvas: HTMLCanvasElement): { ctx: CanvasRenderingContext2D; w: number; h: number } | null {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.max(1, canvas.clientWidth);
  const h = Math.max(1, canvas.clientHeight);
  if (canvas.clientWidth < 10 || canvas.clientHeight < 10) return null;
  canvas.width = Math.max(1, Math.floor(w * dpr));
  canvas.height = Math.max(1, Math.floor(h * dpr));
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h };
}

/** 周向厚度极坐标（玫瑰图）：角度=周向位置，半径=偏差，颜色=厚度色带 */
export function drawPolar(canvas: HTMLCanvasElement, r: SimResult, devScale: number): void {
  const s = setup(canvas);
  if (!s) return;
  const { ctx, w, h } = s;
  const cx = w / 2;
  const cy = h / 2;
  const R = Math.max(20, Math.min(w, h) / 2 - 34);
  ctx.clearRect(0, 0, w, h);

  // 网格圈
  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  ctx.fillStyle = 'rgba(255,255,255,0.55)';
  ctx.font = '11px system-ui';
  for (const ring of [0.25, 0.5, 0.75, 1]) {
    ctx.beginPath();
    ctx.arc(cx, cy, R * ring, 0, Math.PI * 2);
    ctx.stroke();
  }
  // 角度刻度
  for (let a = 0; a < 360; a += 45) {
    const rad = ((a - 90) * Math.PI) / 180;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + R * Math.cos(rad), cy + R * Math.sin(rad));
    ctx.stroke();
    ctx.fillText(`${a}°`, cx + (R + 16) * Math.cos(rad) - 10, cy + (R + 16) * Math.sin(rad) + 4);
  }

  // 偏差多边形
  ctx.beginPath();
  r.zones.forEach((z, i) => {
    const ang = ((z.angle - 90) * Math.PI) / 180;
    const rr = R * (0.5 + 0.5 * Math.max(-1, Math.min(1, z.deviation / devScale)));
    const x = cx + rr * Math.cos(ang);
    const y = cy + rr * Math.sin(ang);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.closePath();
  ctx.fillStyle = 'rgba(120,180,255,0.18)';
  ctx.strokeStyle = 'rgba(180,210,255,0.85)';
  ctx.lineWidth = 1.5;
  ctx.fill();
  ctx.stroke();

  // 分区点（厚度着色）
  for (const z of r.zones) {
    const ang = ((z.angle - 90) * Math.PI) / 180;
    const rr = R * (0.5 + 0.5 * Math.max(-1, Math.min(1, z.deviation / devScale)));
    ctx.beginPath();
    ctx.arc(cx + rr * Math.cos(ang), cy + rr * Math.sin(ang), 4, 0, Math.PI * 2);
    ctx.fillStyle = devColor(z.deviation, devScale);
    ctx.fill();
  }

  // 中心标注
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.textAlign = 'center';
  ctx.font = '12px system-ui';
  ctx.fillText(`平均绝对偏差 ${fmt(r.avgAbsDeviation, 2)}%`, cx, cy - 4);
  ctx.fillText(`σ ${fmt(r.sigmaPct, 2)}%`, cx, cy + 14);
  ctx.textAlign = 'start';
}

/** 直角坐标厚度曲线（0–360°），含名义厚度参考线 */
export function drawThicknessCurve(canvas: HTMLCanvasElement, r: SimResult, devScale: number): void {
  const s = setup(canvas);
  if (!s) return;
  const { ctx, w, h } = s;
  const padL = 52;
  const padR = 16;
  const padT = 18;
  const padB = 34;
  const cw = w - padL - padR;
  const ch = h - padT - padB;
  ctx.clearRect(0, 0, w, h);

  const vals = r.zones.map((z) => z.thickness);
  const lo = Math.min(r.nominalThickness * (1 - devScale / 100), ...vals) - 1;
  const hi = Math.max(r.nominalThickness * (1 + devScale / 100), ...vals) + 1;
  const x = (i: number) => padL + (cw * i) / (r.zones.length - 1);
  const y = (v: number) => padT + ch * (1 - (v - lo) / (hi - lo));

  // 网格与 y 轴标签
  ctx.strokeStyle = 'rgba(255,255,255,0.1)';
  ctx.fillStyle = 'rgba(255,255,255,0.55)';
  ctx.font = '11px system-ui';
  for (let g = 0; g <= 4; g++) {
    const v = lo + ((hi - lo) * g) / 4;
    const yy = y(v);
    ctx.beginPath();
    ctx.moveTo(padL, yy);
    ctx.lineTo(w - padR, yy);
    ctx.stroke();
    ctx.fillText(fmt(v, 1), 6, yy + 4);
  }
  // x 轴角度
  for (let a = 0; a <= 360; a += 90) {
    const xx = padL + (cw * a) / 360;
    ctx.fillText(`${a}°`, xx - 8, h - 10);
  }

  // 名义厚度参考线
  ctx.setLineDash([6, 5]);
  ctx.strokeStyle = 'rgba(255,220,120,0.9)';
  ctx.beginPath();
  ctx.moveTo(padL, y(r.nominalThickness));
  ctx.lineTo(w - padR, y(r.nominalThickness));
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = 'rgba(255,220,120,0.9)';
  ctx.fillText(`名义 ${fmt(r.nominalThickness, 1)}μm`, padL + 6, y(r.nominalThickness) - 5);

  // 厚度曲线（分段按偏差着色）
  for (let i = 0; i < r.zones.length - 1; i++) {
    ctx.strokeStyle = devColor(r.zones[i].deviation, devScale);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x(i), y(vals[i]));
    ctx.lineTo(x(i + 1), y(vals[i + 1]));
    ctx.stroke();
  }
  // 数据点
  for (let i = 0; i < r.zones.length; i++) {
    ctx.fillStyle = devColor(r.zones[i].deviation, devScale);
    ctx.beginPath();
    ctx.arc(x(i), y(vals[i]), 2.5, 0, Math.PI * 2);
    ctx.fill();
  }
}

/** 通用分区柱状条（用于风环/口模页的 24 区可视化） */
export function drawZoneBars(
  canvas: HTMLCanvasElement,
  zones: ZoneResult[],
  accessor: (z: ZoneResult) => number,
  colorFn: (v: number) => string,
  labelFn: (v: number) => string,
): void {
  const s = setup(canvas);
  if (!s) return;
  const { ctx, w, h } = s;
  const vals = zones.map(accessor);
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const span = Math.max(1e-6, hi - lo);
  const barW = w / zones.length;
  ctx.clearRect(0, 0, w, h);
  zones.forEach((z, i) => {
    const v = vals[i];
    const frac = (v - lo) / span;
    const bh = Math.max(3, (h - 26) * frac);
    ctx.fillStyle = colorFn(v);
    ctx.fillRect(i * barW + 1, h - 18 - bh, barW - 2, bh);
    if (i % 4 === 0) {
      ctx.fillStyle = 'rgba(255,255,255,0.5)';
      ctx.font = '10px system-ui';
      ctx.fillText(`${z.angle}°`, i * barW, h - 5);
    }
  });
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.font = '11px system-ui';
  ctx.fillText(labelFn(lo), 4, 12);
}
