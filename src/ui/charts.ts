// ============================================================
// 手写 Canvas 图表：周向厚度曲线（彩色分段）+ 极坐标厚度分布图
// 与 WebGL 共用 colormap；支持 DPR、ResizeObserver、悬停读数、基线对比
// ============================================================

import type { SimResult } from '../core/types';
import { thicknessColor, thicknessDomain, rgba } from '../core/colormap';

interface PlotGeom {
  w: number; h: number; dpr: number;
  padL: number; padR: number; padT: number; padB: number;
  plotW: number; plotH: number;
  yMin: number; yMax: number;
}

function fitCanvas(canvas: HTMLCanvasElement, cssHeight: number): { ctx: CanvasRenderingContext2D; g: PlotGeom } | null {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = canvas.clientWidth || canvas.parentElement?.clientWidth || 600;
  const h = cssHeight;
  if (canvas.style.height !== `${h}px`) canvas.style.height = `${h}px`;
  const pw = Math.round(w * dpr);
  const ph = Math.round(h * dpr);
  if (canvas.width !== pw || canvas.height !== ph) {
    canvas.width = pw;
    canvas.height = ph;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return {
    ctx,
    g: { w, h, dpr, padL: 58, padR: 18, padT: 30, padB: 38, plotW: w - 58 - 18, plotH: h - 30 - 38, yMin: 0, yMax: 1 },
  };
}

function niceTicks(min: number, max: number, count = 5): number[] {
  const span = max - min || 1;
  const step0 = span / count;
  const mag = Math.pow(10, Math.floor(Math.log10(step0)));
  const norm = step0 / mag;
  const step = (norm >= 5 ? 10 : norm >= 2 ? 5 : norm >= 1 ? 2 : 1) * mag;
  const lo = Math.floor(min / step) * step;
  const ticks: number[] = [];
  for (let v = lo; v <= max + step * 0.5; v += step) ticks.push(Math.round(v * 100) / 100);
  return ticks;
}

// ------------------------------------------------------------
// 周向厚度曲线
// ------------------------------------------------------------
export class ThicknessChart {
  private canvas: HTMLCanvasElement;
  private ro: ResizeObserver;
  private result: SimResult | null = null;
  private baseline: SimResult | null = null;
  private hover = -1;
  private raf = 0;
  private onHover?: (i: number | null) => void;

  constructor(canvas: HTMLCanvasElement, onHover?: (i: number | null) => void) {
    this.canvas = canvas;
    this.onHover = onHover;
    this.ro = new ResizeObserver(() => this.scheduleDraw());
    this.ro.observe(canvas);
    canvas.addEventListener('pointermove', this.handleMove);
    canvas.addEventListener('pointerleave', this.handleLeave);
  }

  setData(result: SimResult | null, baseline: SimResult | null = null): void {
    this.result = result;
    this.baseline = baseline;
    this.draw();
  }

  destroy(): void {
    this.ro.disconnect();
    this.canvas.removeEventListener('pointermove', this.handleMove);
    this.canvas.removeEventListener('pointerleave', this.handleLeave);
    if (this.raf) cancelAnimationFrame(this.raf);
  }

  private scheduleDraw(): void {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.draw();
    });
  }

  private handleMove = (e: PointerEvent): void => {
    if (!this.result) return;
    const rect = this.canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const N = this.result.samples.length;
    const padL = 58;
    const plotW = rect.width - padL - 18;
    const frac = (x - padL) / plotW;
    const i = Math.round(frac * (N - 1));
    const idx = Math.max(0, Math.min(N - 1, i));
    if (idx !== this.hover) {
      this.hover = idx;
      this.onHover?.(idx);
      this.draw();
    }
  };

  private handleLeave = (): void => {
    if (this.hover !== -1) {
      this.hover = -1;
      this.onHover?.(null);
      this.draw();
    }
  };

  draw(): void {
    const fit = fitCanvas(this.canvas, 340);
    if (!fit) return;
    const { ctx, g } = fit;
    const W = g.w;
    ctx.clearRect(0, 0, W, g.h);
    if (!this.result) {
      ctx.fillStyle = 'rgba(148,163,184,0.7)';
      ctx.font = '13px system-ui';
      ctx.textAlign = 'center';
      ctx.fillText('等待仿真数据…', W / 2, g.h / 2);
      return;
    }
    const r = this.result;
    const m = r.metrics;
    // 曲线彩色分段使用统一固定色标域（与 3D 泡管一致），不随残余偏差拉伸
    const dom = thicknessDomain(m.theoreticalMeanUm || m.meanThicknessUm);

    // y 域：纳入当前/基线/目标/均值
    let yMin = Math.min(m.minThicknessUm, m.maxThicknessUm, m.targetThicknessUm, m.meanThicknessUm);
    let yMax = Math.max(m.minThicknessUm, m.maxThicknessUm, m.targetThicknessUm, m.meanThicknessUm);
    if (this.baseline) {
      yMin = Math.min(yMin, this.baseline.metrics.minThicknessUm);
      yMax = Math.max(yMax, this.baseline.metrics.maxThicknessUm);
    }
    const pad = (yMax - yMin) * 0.12 || 1;
    yMin -= pad;
    yMax += pad;
    g.yMin = yMin;
    g.yMax = yMax;

    const xOfDeg = (deg: number) => g.padL + (deg / 360) * g.plotW;
    const yOfT = (t: number) => g.padT + g.plotH - ((t - yMin) / (yMax - yMin)) * g.plotH;

    // 分区背景带 + 区号
    const zoneW = g.plotW / 8;
    for (let z = 0; z < 8; z++) {
      ctx.fillStyle = z % 2 === 0 ? 'rgba(56,189,248,0.055)' : 'rgba(148,163,184,0.04)';
      ctx.fillRect(g.padL + z * zoneW, g.padT, zoneW, g.plotH);
      ctx.strokeStyle = 'rgba(148,163,184,0.18)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(g.padL + z * zoneW, g.padT);
      ctx.lineTo(g.padL + z * zoneW, g.padT + g.plotH);
      ctx.stroke();
      ctx.fillStyle = 'rgba(203,213,225,0.75)';
      ctx.font = '600 10px system-ui';
      ctx.textAlign = 'center';
      ctx.fillText(`Z${z + 1}`, g.padL + z * zoneW + zoneW / 2, g.padT - 10);
    }
    // 右边界
    ctx.beginPath();
    ctx.moveTo(g.padL + g.plotW, g.padT);
    ctx.lineTo(g.padL + g.plotW, g.padT + g.plotH);
    ctx.stroke();

    // y 网格 + 刻度
    const ticks = niceTicks(yMin, yMax, 5);
    ctx.font = '11px ui-monospace, monospace';
    ctx.textAlign = 'right';
    for (const tv of ticks) {
      const y = yOfT(tv);
      ctx.strokeStyle = 'rgba(148,163,184,0.14)';
      ctx.beginPath();
      ctx.moveTo(g.padL, y);
      ctx.lineTo(g.padL + g.plotW, y);
      ctx.stroke();
      ctx.fillStyle = 'rgba(148,163,184,0.9)';
      ctx.fillText(tv.toFixed(tv < 10 ? 1 : 0), g.padL - 8, y + 3.5);
    }
    ctx.save();
    ctx.translate(14, g.padT + g.plotH / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillStyle = 'rgba(148,163,184,0.8)';
    ctx.textAlign = 'center';
    ctx.font = '11px system-ui';
    ctx.fillText('膜厚 μm', 0, 0);
    ctx.restore();

    // x 刻度
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(148,163,184,0.9)';
    for (let deg = 0; deg <= 360; deg += 45) {
      const x = xOfDeg(deg);
      ctx.strokeStyle = 'rgba(148,163,184,0.25)';
      ctx.beginPath();
      ctx.moveTo(x, g.padT + g.plotH);
      ctx.lineTo(x, g.padT + g.plotH + 5);
      ctx.stroke();
      ctx.fillText(`${deg}°`, x, g.padT + g.plotH + 20);
    }

    // 目标线
    if (m.targetThicknessUm >= yMin && m.targetThicknessUm <= yMax) {
      ctx.setLineDash([6, 5]);
      ctx.strokeStyle = 'rgba(245,158,11,0.85)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(g.padL, yOfT(m.targetThicknessUm));
      ctx.lineTo(g.padL + g.plotW, yOfT(m.targetThicknessUm));
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(245,158,11,0.95)';
      ctx.textAlign = 'left';
      ctx.font = '11px system-ui';
      ctx.fillText(`目标 ${m.targetThicknessUm.toFixed(0)}μm`, g.padL + 8, yOfT(m.targetThicknessUm) - 6);
    }

    // 均值线
    ctx.setLineDash([3, 4]);
    ctx.strokeStyle = 'rgba(226,232,240,0.5)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(g.padL, yOfT(m.meanThicknessUm));
    ctx.lineTo(g.padL + g.plotW, yOfT(m.meanThicknessUm));
    ctx.stroke();
    ctx.setLineDash([]);

    // 基线（应用建议前）
    if (this.baseline) {
      const b = this.baseline;
      ctx.strokeStyle = 'rgba(148,163,184,0.8)';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([2, 3]);
      ctx.beginPath();
      b.samples.forEach((s, i) => {
        const x = xOfDeg(s.deg);
        const y = yOfT(s.thicknessUm);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(148,163,184,0.95)';
      ctx.textAlign = 'right';
      ctx.fillText(`调整前 CV ${b.metrics.cvPct.toFixed(2)}%`, g.padL + g.plotW - 8, yOfT(b.metrics.meanThicknessUm) + 16);
    }

    // 当前曲线：彩色分段（颜色与 3D 泡管一致，按当前 min/max 归一）
    const N = r.samples.length;
    ctx.lineWidth = 2.6;
    ctx.lineJoin = 'round';
    for (let i = 0; i < N - 1; i++) {
      const s0 = r.samples[i];
      const s1 = r.samples[i + 1];
      const c = thicknessColor((s0.thicknessUm + s1.thicknessUm) / 2, dom.min, dom.max);
      ctx.strokeStyle = rgba(c, 0.95);
      ctx.beginPath();
      ctx.moveTo(xOfDeg(s0.deg), yOfT(s0.thicknessUm));
      ctx.lineTo(xOfDeg(s1.deg), yOfT(s1.thicknessUm));
      ctx.stroke();
    }
    // 闭合到 360
    {
      const s0 = r.samples[N - 1];
      const s1 = r.samples[0];
      const c = thicknessColor((s0.thicknessUm + s1.thicknessUm) / 2, dom.min, dom.max);
      ctx.strokeStyle = rgba(c, 0.95);
      ctx.beginPath();
      ctx.moveTo(xOfDeg(s0.deg), yOfT(s0.thicknessUm));
      ctx.lineTo(xOfDeg(360), yOfT(s1.thicknessUm));
      ctx.stroke();
    }

    // 悬停十字 + 提示
    if (this.hover >= 0 && this.hover < N) {
      const s = r.samples[this.hover];
      const x = xOfDeg(s.deg);
      const y = yOfT(s.thicknessUm);
      ctx.strokeStyle = 'rgba(255,255,255,0.5)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, g.padT);
      ctx.lineTo(x, g.padT + g.plotH);
      ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.arc(x, y, 4, 0, Math.PI * 2);
      ctx.fill();
      const txt = `${s.deg.toFixed(1)}° · Z${s.zone + 1} · ${s.thicknessUm.toFixed(1)}μm (${s.deviationPct >= 0 ? '+' : ''}${s.deviationPct.toFixed(1)}%) · 冷冻线 ${s.frostHeightMm.toFixed(0)}mm`;
      ctx.font = '12px system-ui';
      const tw = ctx.measureText(txt).width + 18;
      let tx = x + 12;
      if (tx + tw > W - 4) tx = x - tw - 12;
      const ty = g.padT + 8;
      ctx.fillStyle = 'rgba(15,23,42,0.92)';
      ctx.strokeStyle = 'rgba(56,189,248,0.5)';
      ctx.lineWidth = 1;
      roundRect(ctx, tx, ty, tw, 26, 6);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#e2e8f0';
      ctx.textAlign = 'left';
      ctx.fillText(txt, tx + 9, ty + 17);
    }
  }
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// ------------------------------------------------------------
// 极坐标周向厚度分布图
// ------------------------------------------------------------
export class PolarChart {
  private canvas: HTMLCanvasElement;
  private ro: ResizeObserver;
  private result: SimResult | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ro = new ResizeObserver(() => this.draw());
    this.ro.observe(canvas);
  }

  setData(result: SimResult | null): void {
    this.result = result;
    this.draw();
  }

  draw(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const size = Math.min(this.canvas.clientWidth || 360, 460);
    if (this.canvas.style.height !== `${size}px`) this.canvas.style.height = `${size}px`;
    const pw = Math.round(size * dpr);
    if (this.canvas.width !== pw) {
      this.canvas.width = pw;
      this.canvas.height = pw;
    }
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size, size);
    if (!this.result) return;
    const r = this.result;
    const m = r.metrics;
    const cx = size / 2;
    const cy = size / 2;
    const R = size / 2 - 52;

    // 分区底色
    for (let z = 0; z < 8; z++) {
      const a0 = ((z * 45 - 90 - 22.5) * Math.PI) / 180; // 区号中心对齐？用标准极角：0° 在右，我们的 theta=0 在 +X；让 theta 直接映射
      const aStart = ((z * 45) * Math.PI) / 180 - Math.PI / 2;
      const aEnd = (((z + 1) * 45) * Math.PI) / 180 - Math.PI / 2;
      void a0;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, R * 1.02, aStart, aEnd);
      ctx.closePath();
      ctx.fillStyle = z % 2 === 0 ? 'rgba(56,189,248,0.05)' : 'rgba(148,163,184,0.035)';
      ctx.fill();
    }

    // 参考圆
    ctx.strokeStyle = 'rgba(148,163,184,0.18)';
    ctx.lineWidth = 1;
    for (const rr of [R * 0.3, R * 0.55, R * 0.78, R * 1.0]) {
      ctx.beginPath();
      ctx.arc(cx, cy, rr, 0, Math.PI * 2);
      ctx.stroke();
    }

    // 统一固定色标域 + 固定偏差径向尺度（±12%），均匀膜显示为近绿色圆环/近圆轮廓
    const dom = thicknessDomain(m.theoreticalMeanUm || m.meanThicknessUm);
    const devHalf = (dom.center * 12) / 100;
    const radOf = (t: number) => {
      const k = Math.max(-1, Math.min(1, (t - dom.center) / (devHalf || 1)));
      return R * 0.5 + k * R * 0.28;
    };

    // 外层彩色环：192 个周向采样
    const ringIn = R * 0.8;
    const ringOut = R * 1.0;
    const N = r.samples.length;
    for (let i = 0; i < N; i++) {
      const s = r.samples[i];
      const a0 = (s.theta - Math.PI / N) - Math.PI / 2;
      const a1 = (s.theta + Math.PI / N) - Math.PI / 2;
      const c = thicknessColor(s.thicknessUm, dom.min, dom.max);
      ctx.beginPath();
      ctx.arc(cx, cy, (ringIn + ringOut) / 2, a0, a1);
      ctx.lineWidth = ringOut - ringIn;
      ctx.strokeStyle = rgba(c, 0.95);
      ctx.stroke();
    }

    // 径向厚度轮廓（半径随相对偏差）
    ctx.beginPath();
    r.samples.forEach((s, i) => {
      const a = s.theta - Math.PI / 2;
      const rr = radOf(s.thicknessUm);
      const x = cx + rr * Math.cos(a);
      const y = cy + rr * Math.sin(a);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.closePath();
    ctx.fillStyle = 'rgba(56,189,248,0.14)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(125,211,252,0.95)';
    ctx.lineWidth = 1.8;
    ctx.stroke();

    // 均值圆
    const rMean = radOf(m.meanThicknessUm);
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = 'rgba(226,232,240,0.55)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(cx, cy, rMean, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    // 区号标签
    ctx.font = '700 12px system-ui';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let z = 0; z < 8; z++) {
      const a = ((z + 0.5) * 45 * Math.PI) / 180 - Math.PI / 2;
      const lr = R * 1.12;
      const x = cx + lr * Math.cos(a);
      const y = cy + lr * Math.sin(a);
      ctx.fillStyle = 'rgba(15,23,42,0.85)';
      ctx.beginPath();
      ctx.arc(x, y, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(56,189,248,0.6)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = '#bae6fd';
      ctx.fillText(`${z + 1}`, x, y + 0.5);
    }

    // 中心 CV
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#e2e8f0';
    ctx.font = '700 22px ui-monospace, monospace';
    ctx.fillText(`CV ${m.cvPct.toFixed(2)}%`, cx, cy - 2);
    ctx.fillStyle = 'rgba(148,163,184,0.9)';
    ctx.font = '11px system-ui';
    ctx.fillText(`均厚 ${m.meanThicknessUm.toFixed(1)} μm`, cx, cy + 18);
  }

  destroy(): void {
    this.ro.disconnect();
  }
}
