// ============================================================
// ZoneDial —— 8 分区环形圆盘（口模偏差 / 风环风量共用）
// 角度映射与 PolarChart / WebGL 一致：θ=0 对应圆盘顶部偏右 22.5°
// ============================================================

export interface DialZone {
  /** 0..255 RGB */
  color: [number, number, number];
  /** 环内主标签（通常 Z1..Z8） */
  label: string;
  /** 外侧数值文本（可选） */
  value?: string;
}

export class ZoneDial {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D | null;
  private ro: ResizeObserver;
  private zones: DialZone[] = [];
  private selected = -1;
  private onSelect?: (z: number) => void;

  constructor(canvas: HTMLCanvasElement, onSelect?: (z: number) => void) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.onSelect = onSelect;
    this.ro = new ResizeObserver(() => this.draw());
    this.ro.observe(canvas);
    canvas.addEventListener('pointerdown', this.handleClick);
  }

  setZones(zones: DialZone[], selected?: number): void {
    this.zones = zones;
    if (selected !== undefined) this.selected = selected;
    this.draw();
  }

  setSelected(z: number): void {
    this.selected = z;
    this.draw();
  }

  destroy(): void {
    this.ro.disconnect();
    this.canvas.removeEventListener('pointerdown', this.handleClick);
  }

  private handleClick = (e: PointerEvent): void => {
    const z = this.pickZone(e);
    if (z >= 0) {
      this.selected = z;
      this.draw();
      this.onSelect?.(z);
    }
  };

  private pickZone(e: PointerEvent): number {
    const rect = this.canvas.getBoundingClientRect();
    const x = e.clientX - rect.left - rect.width / 2;
    const y = e.clientY - rect.top - rect.height / 2;
    const ang = Math.atan2(y, x); // canvas 约定：0=右，顺时针正
    let theta = ang + Math.PI / 2; // 转回仿真 θ（θ=0 在顶部）
    theta = ((theta % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    return Math.min(7, Math.floor((theta / (Math.PI * 2)) * 8));
  }

  draw(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const size = this.canvas.clientWidth || 230;
    if (this.canvas.clientHeight !== size) this.canvas.style.height = `${size}px`;
    const pw = Math.round(size * dpr);
    if (this.canvas.width !== pw) {
      this.canvas.width = pw;
      this.canvas.height = pw;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size, size);
    const cx = size / 2;
    const cy = size / 2;
    const R = size / 2 - 12;
    const ringR = R * 0.74;
    const ringW = R * 0.34;

    // 底盘
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(11,20,38,0.9)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(36,55,92,0.9)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    if (this.zones.length === 8) {
      for (let z = 0; z < 8; z++) {
        const dz = this.zones[z];
        const a0 = (z * 45 * Math.PI) / 180 - Math.PI / 2 - (Math.PI / 8);
        const a1 = ((z + 1) * 45 * Math.PI) / 180 - Math.PI / 2 - (Math.PI / 8);
        // 弧段
        ctx.beginPath();
        ctx.arc(cx, cy, ringR, a0 + 0.012, a1 - 0.012);
        ctx.lineWidth = ringW;
        ctx.strokeStyle = `rgb(${dz.color[0]},${dz.color[1]},${dz.color[2]})`;
        ctx.lineCap = 'butt';
        ctx.stroke();
        // 选中高亮
        if (z === this.selected) {
          ctx.beginPath();
          ctx.arc(cx, cy, ringR, a0 + 0.012, a1 - 0.012);
          ctx.lineWidth = ringW + 5;
          ctx.strokeStyle = 'rgba(255,255,255,0.85)';
          ctx.globalAlpha = 0.35;
          ctx.stroke();
          ctx.globalAlpha = 1;
          ctx.beginPath();
          ctx.arc(cx, cy, ringR + ringW / 2 + 3, a0 + 0.012, a1 - 0.012);
          ctx.lineWidth = 2.5;
          ctx.strokeStyle = '#ffffff';
          ctx.stroke();
        }
        // 区号
        const am = (a0 + a1) / 2;
        const lx = cx + ringR * Math.cos(am);
        const ly = cy + ringR * Math.sin(am);
        ctx.font = '800 13px system-ui';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = 'rgba(255,255,255,0.95)';
        ctx.shadowColor = 'rgba(0,0,0,0.6)';
        ctx.shadowBlur = 4;
        ctx.fillText(dz.label, lx, ly);
        ctx.shadowBlur = 0;
      }
    }

    // 中心圆
    ctx.beginPath();
    ctx.arc(cx, cy, ringR - ringW / 2 - 8, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(7,13,26,0.95)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(56,189,248,0.35)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }
}

/** 偏差 → 发散色（负=蓝，0=灰，正=红），用于模隙偏差 */
export function deltaDivergingColor(deltaMm: number, fullScale = 0.12): [number, number, number] {
  const t = Math.max(-1, Math.min(1, deltaMm / fullScale));
  if (t >= 0) {
    // 灰蓝 → 红
    const k = t;
    return [Math.round(120 + (220 - 120) * k), Math.round(134 + (38 - 134) * k), Math.round(156 + (38 - 156) * k)];
  }
  const k = -t;
  return [Math.round(120 + (37 - 120) * k), Math.round(134 + (99 - 134) * k), Math.round(156 + (235 - 156) * k)];
}
