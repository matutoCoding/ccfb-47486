// ============================================================
// BubbleRenderer —— 手写 WebGL2 泡管渲染器
//  - 泡管成形网格（位置来自仿真 mesh）+ 厚度/温度/冷却顶点色 + 手写光照
//  - 口模 / 法兰 / 风环 8 分区环体（按风量着色）/ 地面网格
//  - 冷冻线波浪光环（丝带）+ 风环气流线动画
//  - 轨道相机：拖拽旋转、滚轮缩放、双指捏合、自动旋转、视角预设
// ============================================================

import type { Recipe, SimResult } from '../core/types';
import { ZONE_COUNT, THETA_SAMPLES } from '../core/types';
import { thicknessColorAt, thicknessDomain } from '../core/colormap';
import { perspective, lookAt, multiply, projectPoint, type Mat4, type Vec3 } from './mat4';
import {
  cylinderGeo, torusGeo, annulusGeo, gridLinesGeo, computeGridNormals,
  type LitGeo, type RGB01, type UnlitGeo,
} from './geometry';

export type ColorMode = 'thickness' | 'temperature' | 'cooling';
export type ViewPreset = 'form' | 'full';

export interface OverlayInfo {
  x: number;
  y: number;
  visible: boolean;
  frostMm: number;
  cv: number;
}

interface LitDrawable {
  vao: WebGLVertexArrayObject;
  indexCount: number;
  dispose: () => void;
}

interface UnlitDrawable {
  vao: WebGLVertexArrayObject;
  count: number;
  dispose: () => void;
}

interface JetSpec {
  zone: number;
  phase: number;
  speed: number;
  color: [number, number, number, number];
  r0: number;
  r1: number;
  y0: number;
  y1: number;
  theta: number;
}

const LIT_VS = `#version 300 es
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNormal;
layout(location=2) in vec3 aColor;
uniform mat4 uVP;
out vec3 vN; out vec3 vC; out vec3 vW;
void main(){ vN=aNormal; vC=aColor; vW=aPos; gl_Position=uVP*vec4(aPos,1.0); }`;

const LIT_FS = `#version 300 es
precision highp float;
in vec3 vN; in vec3 vC; in vec3 vW;
uniform vec3 uCam;
out vec4 o;
void main(){
  vec3 N = normalize(vN);
  vec3 V = normalize(uCam - vW);
  vec3 L1 = normalize(vec3(0.45, 0.85, 0.55));
  vec3 L2 = normalize(vec3(-0.65, 0.30, -0.45));
  float d1 = max(dot(N, L1), 0.0);
  float d2 = max(dot(N, L2), 0.0);
  vec3 H = normalize(L1 + V);
  float spec = pow(max(dot(N, H), 0.0), 56.0) * 0.42;
  float fres = pow(1.0 - max(dot(N, V), 0.0), 3.0) * 0.22;
  vec3 col = vC * (0.30 + 0.66 * d1 + 0.16 * d2)
           + vec3(1.0, 0.97, 0.90) * spec
           + vec3(0.35, 0.75, 1.0) * fres;
  o = vec4(col, 1.0);
}`;

const UNLIT_VS = `#version 300 es
layout(location=0) in vec3 aPos;
layout(location=1) in vec4 aColor;
uniform mat4 uVP;
out vec4 vC;
void main(){ vC = aColor; gl_Position = uVP * vec4(aPos, 1.0); }`;

const UNLIT_FS = `#version 300 es
precision highp float;
in vec4 vC; out vec4 o;
void main(){ o = vC; }`;

const clampN = (x: number, lo: number, hi: number) => (x < lo ? lo : x > hi ? hi : x);

function flowColor(flow: number, qRef: number): RGB01 {
  const t = clampN((flow / qRef - 0.45) / 1.15, 0, 1);
  const stops: Array<[number, RGB01]> = [
    [0, [0.13, 0.24, 0.40]],
    [0.5, [0.05, 0.62, 0.90]],
    [1, [0.62, 0.92, 1.0]],
  ];
  for (let i = 0; i < stops.length - 1; i++) {
    if (t >= stops[i][0] && t <= stops[i + 1][0]) {
      const k = (t - stops[i][0]) / (stops[i + 1][0] - stops[i][0]);
      const a = stops[i][1];
      const b = stops[i + 1][1];
      return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
    }
  }
  return stops[2][1];
}

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type)!;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh) ?? 'unknown';
    gl.deleteShader(sh);
    throw new Error(`Shader 编译失败: ${log}\n${src.slice(0, 200)}`);
  }
  return sh;
}

function program(gl: WebGL2RenderingContext, vs: string, fs: string): WebGLProgram {
  const p = gl.createProgram()!;
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vs));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    throw new Error(`Program 链接失败: ${gl.getProgramInfoLog(p)}`);
  }
  return p;
}

export class BubbleRenderer {
  readonly canvas: HTMLCanvasElement;
  gl: WebGL2RenderingContext | null = null;
  error: string | null = null;
  private onOverlay?: (info: OverlayInfo) => void;

  private litProg: WebGLProgram | null = null;
  private unlitProg: WebGLProgram | null = null;
  private litVP: WebGLUniformLocation | null = null;
  private litCam: WebGLUniformLocation | null = null;
  private unlitVP: WebGLUniformLocation | null = null;

  private recipe: Recipe | null = null;
  private result: SimResult | null = null;
  private mode: ColorMode = 'thickness';

  private hwDrawables: LitDrawable[] = [];
  private gridDrawable: UnlitDrawable | null = null;
  private bubble: LitDrawable | null = null;
  private frostWide: UnlitDrawable | null = null;
  private frostCore: UnlitDrawable | null = null;
  private jets: { vao: WebGLVertexArrayObject; posBuf: WebGLBuffer; colBuf: WebGLBuffer; vertexCount: number } | null = null;
  private jetSpecs: JetSpec[] = [];

  private raf = 0;
  private ro: ResizeObserver | null = null;
  private lastT = 0;
  private time = 0;
  private disposed = false;

  // 相机
  private target: Vec3 = [0, 1050, 0];
  private goalTarget: Vec3 = [0, 1050, 0];
  private dist = 3800;
  private goalDist = 3800;
  private az = 0.85;
  private pol = 1.22;
  autoRotate = true;
  view: ViewPreset = 'form';

  // 交互
  private pointers = new Map<number, { x: number; y: number }>();
  private dragging = false;
  private lastX = 0;
  private lastY = 0;
  private pinchD = 0;

  constructor(canvas: HTMLCanvasElement, onOverlay?: (info: OverlayInfo) => void) {
    this.canvas = canvas;
    this.onOverlay = onOverlay;
    try {
      this.gl = canvas.getContext('webgl2', {
        antialias: true,
        alpha: false,
        powerPreference: 'high-performance',
      }) as WebGL2RenderingContext | null;
    } catch (e) {
      this.error = e instanceof Error ? e.message : String(e);
      this.gl = null;
    }
    if (!this.gl) {
      this.error = this.error ?? '当前浏览器不支持 WebGL2';
      return;
    }
    this.initGL();
    this.bindEvents();
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas);
    this.resize();
    this.lastT = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  // ---------------------------------------------------------- GL 初始化
  private initGL(): void {
    const gl = this.gl!;
    this.litProg = program(gl, LIT_VS, LIT_FS);
    this.unlitProg = program(gl, UNLIT_VS, UNLIT_FS);
    this.litVP = gl.getUniformLocation(this.litProg, 'uVP');
    this.litCam = gl.getUniformLocation(this.litProg, 'uCam');
    this.unlitVP = gl.getUniformLocation(this.unlitProg, 'uVP');
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.disable(gl.CULL_FACE);
    gl.clearColor(0.035, 0.055, 0.10, 1);

    // 气流动态线缓冲
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    const posBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    const colBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, colBuf);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    this.jets = { vao, posBuf, colBuf, vertexCount: 0 };
  }

  private resize(): void {
    if (!this.gl) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(this.canvas.clientWidth * dpr));
    const h = Math.max(1, Math.round(this.canvas.clientHeight * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }

  // ---------------------------------------------------------- 资源上传
  private uploadLit(geo: LitGeo): LitDrawable {
    const gl = this.gl!;
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    const mk = (data: Float32Array, loc: number, size: number) => {
      const b = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
      return b;
    };
    const pb = mk(geo.positions, 0, 3);
    const nb = mk(geo.normals, 1, 3);
    const cb = mk(geo.colors, 2, 3);
    const ib = gl.createBuffer()!;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, geo.indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    return {
      vao,
      indexCount: geo.indices.length,
      dispose: () => {
        gl.deleteBuffer(pb); gl.deleteBuffer(nb); gl.deleteBuffer(cb); gl.deleteBuffer(ib);
        gl.deleteVertexArray(vao);
      },
    };
  }

  private uploadUnlit(positions: Float32Array, colors: Float32Array, drawCount?: number): UnlitDrawable {
    const gl = this.gl!;
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    const pb = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, pb);
    gl.bufferData(gl.ARRAY_BUFFER, positions, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    const cb = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, cb);
    gl.bufferData(gl.ARRAY_BUFFER, colors, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    return {
      vao,
      count: drawCount ?? positions.length / 3,
      dispose: () => {
        gl.deleteBuffer(pb); gl.deleteBuffer(cb); gl.deleteVertexArray(vao);
      },
    };
  }

  private disposeDrawable(d: { dispose: () => void } | null): void {
    d?.dispose();
  }

  // ---------------------------------------------------------- 外部数据
  setRecipe(recipe: Recipe): void {
    this.recipe = recipe;
    if (!this.gl) return;
    // 重建硬件（口模/法兰/风环/底座/网格）
    this.hwDrawables.forEach((d) => d.dispose());
    this.hwDrawables = [];
    this.disposeDrawable(this.gridDrawable);
    this.gridDrawable = null;

    const D = recipe.die.diameterMm;
    const Rdie = D / 2;
    const Rb = Rdie * recipe.process.bur;
    const airY = recipe.air.heightMm;
    const Ar = Rdie + Math.max(120, Rb * 0.3);
    const qRef = Math.round(2.4 * D);

    const metal: RGB01 = [0.55, 0.62, 0.72];
    const metalDark: RGB01 = [0.28, 0.34, 0.44];
    const metalBright: RGB01 = [0.78, 0.84, 0.92];

    // 地面网格 + 底座
    this.gridDrawable = this.uploadUnlit(
      gridLinesGeo(2200, 250, -260, [0.22, 0.62, 0.9, 0.10]).positions,
      gridLinesGeo(2200, 250, -260, [0.22, 0.62, 0.9, 0.10]).colors,
    );
    this.hwDrawables.push(this.uploadLit(cylinderGeo({
      rTop: Rdie + 170, rBottom: Rdie + 190, y0: -300, y1: -250, seg: 72, color: [0.10, 0.13, 0.20],
    })));
    // 口模主体
    this.hwDrawables.push(this.uploadLit(cylinderGeo({
      rTop: Rdie + 42, rBottom: Rdie + 58, y0: -250, y1: -12, seg: 96, color: metal,
    })));
    // 法兰
    this.hwDrawables.push(this.uploadLit(cylinderGeo({
      rTop: Rdie + 96, rBottom: Rdie + 96, y0: -96, y1: -60, seg: 96, color: metalDark,
    })));
    // 口模唇口（亮）
    this.hwDrawables.push(this.uploadLit(cylinderGeo({
      rTop: Rdie + 20, rBottom: Rdie + 26, y0: -14, y1: 8, seg: 96, color: metalBright,
    })));
    // 出口环缝（深色示意）
    this.hwDrawables.push(this.uploadLit(annulusGeo(Rdie - 5, Rdie + 3, 9, 96, [0.02, 0.03, 0.06])));

    // 风环 8 分区环体（按风量着色）
    this.hwDrawables.push(this.uploadLit(torusGeo({
      majorR: Ar, tubeR: 17, y: airY, radialSeg: 128, tubeSeg: 14, zoneCount: ZONE_COUNT,
      colorForZone: (z) => flowColor(recipe.air.zoneFlow[z] ?? qRef, qRef),
    })));
    // 风环上沿 8 段亮色分区标识（细环）
    this.hwDrawables.push(this.uploadLit(torusGeo({
      majorR: Ar, tubeR: 5, y: airY + 15, radialSeg: 128, tubeSeg: 8, zoneCount: ZONE_COUNT,
      colorForZone: (z) => {
        const c = flowColor(recipe.air.zoneFlow[z] ?? qRef, qRef);
        return [Math.min(1, c[0] * 1.25 + 0.1), Math.min(1, c[1] * 1.2 + 0.15), Math.min(1, c[2] * 1.15 + 0.2)];
      },
    })));

    // 气流线规格
    this.jetSpecs = [];
    const perZone = 7;
    for (let z = 0; z < ZONE_COUNT; z++) {
      const thetaC = (z + 0.5) * ((Math.PI * 2) / ZONE_COUNT);
      const flow = recipe.air.zoneFlow[z];
      const fc = flowColor(flow, qRef);
      const strength = clampN(flow / qRef, 0.3, 1.8);
      for (let k = 0; k < perZone; k++) {
        const jitter = ((k * 37) % 10) / 10 - 0.5; // 确定性伪随机
        this.jetSpecs.push({
          zone: z,
          phase: (k / perZone + z * 0.13) % 1,
          speed: 0.25 + 0.55 * strength,
          color: [fc[0], fc[1], fc[2], 0.55 + 0.3 * clampN(strength - 0.4, 0, 1)],
          r0: Ar - 20 + jitter * 6,
          r1: Math.max(Rdie + 14, Ar * 0.52) + jitter * 10,
          y0: airY + 6 + jitter * 8,
          y1: airY + 130 + jitter * 30,
          theta: thetaC + jitter * 0.16,
        });
      }
    }
  }

  setColorMode(mode: ColorMode): void {
    this.mode = mode;
    if (this.result) this.uploadBubble(this.result);
  }

  setResult(result: SimResult, mode?: ColorMode): void {
    this.result = result;
    if (mode) this.mode = mode;
    if (!this.gl) return;
    this.uploadBubble(result);
    this.uploadFrost(result);
  }

  private bubbleColors(result: SimResult): Float32Array {
    const mesh = result.mesh;
    const n = mesh.thickness.length;
    const colors = new Float32Array(n * 3);
    if (this.mode === 'thickness') {
      // 统一固定相对色标（均值 ±12%），避免调优后残余偏差被自动拉伸
      const dom = thicknessDomain(result.metrics.theoreticalMeanUm || result.metrics.meanThicknessUm);
      for (let v = 0; v < n; v++) {
        const [r, g, b] = thicknessColorAt((mesh.thickness[v] - dom.min) / (dom.max - dom.min));
        colors[v * 3] = r / 255; colors[v * 3 + 1] = g / 255; colors[v * 3 + 2] = b / 255;
      }
    } else if (this.mode === 'temperature') {
      const lo = this.recipe?.process.ambientC ?? 20;
      const hi = this.recipe?.process.meltTempC ?? 210;
      for (let v = 0; v < n; v++) {
        const [r, g, b] = thicknessColorAt((mesh.temperature[v] - lo) / (hi - lo || 1));
        colors[v * 3] = r / 255; colors[v * 3 + 1] = g / 255; colors[v * 3 + 2] = b / 255;
      }
    } else {
      for (let v = 0; v < n; v++) {
        const [r, g, b] = thicknessColorAt((mesh.cooling[v] - 0.55) / 1.0);
        colors[v * 3] = r / 255; colors[v * 3 + 1] = g / 255; colors[v * 3 + 2] = b / 255;
      }
    }
    return colors;
  }

  private uploadBubble(result: SimResult): void {
    const gl = this.gl!;
    const mesh = result.mesh;
    const rows = mesh.axialSegments + 1;
    const cols = mesh.radialSegments + 1;
    const normals = computeGridNormals(mesh.positions, rows, cols);
    const colors = this.bubbleColors(result);
    // 索引
    const idx: number[] = [];
    for (let k = 0; k < mesh.axialSegments; k++) {
      for (let j = 0; j < mesh.radialSegments; j++) {
        const a = k * cols + j;
        const b = a + 1;
        const c = a + cols;
        const d = c + 1;
        idx.push(a, c, b, b, c, d);
      }
    }
    const geo: LitGeo = {
      positions: mesh.positions,
      normals,
      colors,
      indices: new Uint32Array(idx),
    };
    this.disposeDrawable(this.bubble);
    this.bubble = this.uploadLit(geo);
    void gl;
  }

  private frostStrip(result: SimResult, halfW: number, alpha: number): UnlitGeo {
    const cols = result.mesh.radialSegments + 1;
    const positions = new Float32Array(cols * 2 * 3);
    const colors = new Float32Array(cols * 2 * 4);
    for (let j = 0; j < cols; j++) {
      const theta = (j / result.mesh.radialSegments) * Math.PI * 2;
      const yF = result.mesh.frostRingY[j];
      const rF = result.mesh.frostRingR[j] + 3; // 外移避免与泡管 z-fight
      const ct = Math.cos(theta);
      const st = Math.sin(theta);
      // 每点上下两个顶点 → TRIANGLE_STRIP  ribbon
      const vTop = j * 2;
      const vBot = j * 2 + 1;
      positions[vTop * 3] = rF * ct; positions[vTop * 3 + 1] = yF + halfW; positions[vTop * 3 + 2] = rF * st;
      positions[vBot * 3] = rF * ct; positions[vBot * 3 + 1] = yF - halfW; positions[vBot * 3 + 2] = rF * st;
      // 冷冻线：青白色
      for (const v of [vTop, vBot]) {
        colors[v * 4] = 0.45; colors[v * 4 + 1] = 0.95; colors[v * 4 + 2] = 1.0; colors[v * 4 + 3] = alpha;
      }
    }
    return { positions, colors };
  }

  private uploadFrost(result: SimResult): void {
    this.disposeDrawable(this.frostWide);
    this.disposeDrawable(this.frostCore);
    const wide = this.frostStrip(result, 22, 0.16);
    this.frostWide = this.uploadUnlit(wide.positions, wide.colors, (result.mesh.radialSegments + 1) * 2);
    const core = this.frostStrip(result, 6, 0.95);
    this.frostCore = this.uploadUnlit(core.positions, core.colors, (result.mesh.radialSegments + 1) * 2);
  }

  // ---------------------------------------------------------- 视角
  setView(v: ViewPreset): void {
    this.view = v;
    if (v === 'form') {
      this.goalTarget = [0, 1050, 0];
      this.goalDist = 3800;
      this.pol = 1.22;
    } else {
      this.goalTarget = [0, 2700, 0];
      this.goalDist = 9800;
      this.pol = 1.42;
    }
  }

  resetView(): void {
    this.az = 0.85;
    this.setView(this.view);
  }

  setAutoRotate(b: boolean): void {
    this.autoRotate = b;
  }

  // ---------------------------------------------------------- 事件
  private bindEvents(): void {
    const c = this.canvas;
    c.addEventListener('pointerdown', this.onPointerDown);
    c.addEventListener('pointermove', this.onPointerMove);
    c.addEventListener('pointerup', this.onPointerUp);
    c.addEventListener('pointercancel', this.onPointerUp);
    c.addEventListener('wheel', this.onWheel, { passive: false });
  }

  private onPointerDown = (e: PointerEvent): void => {
    this.canvas.setPointerCapture?.(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointers.size === 1) {
      this.dragging = true;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
    } else if (this.pointers.size === 2) {
      this.dragging = false;
      this.pinchD = this.currentPinch();
    }
  };

  private currentPinch(): number {
    const pts = [...this.pointers.values()];
    if (pts.length < 2) return 0;
    return Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
  }

  private onPointerMove = (e: PointerEvent): void => {
    if (!this.pointers.has(e.pointerId)) return;
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointers.size >= 2) {
      const d = this.currentPinch();
      if (this.pinchD > 0 && d > 0) this.goalDist = clampN(this.goalDist * (this.pinchD / d), 800, 18000);
      this.pinchD = d;
      return;
    }
    if (!this.dragging) return;
    const dx = e.clientX - this.lastX;
    const dy = e.clientY - this.lastY;
    this.lastX = e.clientX;
    this.lastY = e.clientY;
    this.az -= dx * 0.0052;
    this.pol = clampN(this.pol - dy * 0.0052, 0.18, 1.62);
  };

  private onPointerUp = (e: PointerEvent): void => {
    this.pointers.delete(e.pointerId);
    if (this.pointers.size < 2) this.pinchD = 0;
    if (this.pointers.size === 0) this.dragging = false;
    else if (this.pointers.size === 1) {
      const p = [...this.pointers.values()][0];
      this.lastX = p.x;
      this.lastY = p.y;
      this.dragging = true;
    }
  };

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    this.goalDist = clampN(this.goalDist * Math.exp(e.deltaY * 0.0011), 800, 18000);
  };

  // ---------------------------------------------------------- 帧循环
  private frame = (now: number): void => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.frame);
    const gl = this.gl;
    if (!gl || !this.litProg || !this.unlitProg) return;
    const dt = Math.min(0.05, (now - this.lastT) / 1000);
    this.lastT = now;
    this.time += dt;

    if (this.autoRotate && !this.dragging && this.pointers.size === 0) {
      this.az += dt * 0.16;
    }
    // 视角平滑
    for (let i = 0; i < 3; i++) this.target[i] += (this.goalTarget[i] - this.target[i]) * Math.min(1, dt * 6);
    this.dist += (this.goalDist - this.dist) * Math.min(1, dt * 8);

    this.resize();
    const aspect = this.canvas.width / Math.max(1, this.canvas.height);
    const proj = perspective((42 * Math.PI) / 180, aspect, 20, 40000);
    const eye: Vec3 = [
      this.target[0] + this.dist * Math.sin(this.pol) * Math.cos(this.az),
      this.target[1] + this.dist * Math.cos(this.pol),
      this.target[2] + this.dist * Math.sin(this.pol) * Math.sin(this.az),
    ];
    const view = lookAt(eye, this.target, [0, 1, 0]);
    const vp = multiply(proj, view);

    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    // ---- 受光网格 ----
    gl.useProgram(this.litProg);
    gl.uniformMatrix4fv(this.litVP, false, vp);
    gl.uniform3fv(this.litCam, eye);
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    for (const d of this.hwDrawables) this.drawLit(d);
    if (this.bubble) this.drawLit(this.bubble);

    // ---- 不受光：网格线 / 冷冻线 / 气流 ----
    gl.useProgram(this.unlitProg);
    gl.uniformMatrix4fv(this.unlitVP, false, vp);
    gl.enable(gl.BLEND);
    gl.depthMask(false);

    if (this.gridDrawable) {
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      this.drawUnlitLines(this.gridDrawable);
    }
    if (this.frostWide) {
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
      this.drawStrip(this.frostWide);
    }
    if (this.frostCore) {
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
      this.drawStrip(this.frostCore);
    }
    this.updateAndDrawJets(vp);

    gl.depthMask(true);
    gl.disable(gl.BLEND);

    // ---- overlay 锚点（朝向相机一侧的冷冻线点） ----
    if (this.onOverlay && this.result) {
      const N = THETA_SAMPLES;
      const thetaA = ((this.az % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
      const j = Math.round((thetaA / (Math.PI * 2)) * N) % N;
      const yF = this.result.mesh.frostRingY[j];
      const rF = this.result.mesh.frostRingR[j] + 3;
      const p: Vec3 = [rF * Math.cos(thetaA), yF, rF * Math.sin(thetaA)];
      const sp = projectPoint(vp, p, this.canvas.clientWidth, this.canvas.clientHeight);
      this.onOverlay({ x: sp.x, y: sp.y, visible: sp.visible, frostMm: yF, cv: this.result.metrics.cvPct });
    }
  };

  private drawLit(d: LitDrawable): void {
    const gl = this.gl!;
    gl.bindVertexArray(d.vao);
    gl.drawElements(gl.TRIANGLES, d.indexCount, gl.UNSIGNED_INT, 0);
  }

  private drawUnlitLines(d: UnlitDrawable): void {
    const gl = this.gl!;
    gl.bindVertexArray(d.vao);
    gl.drawArrays(gl.LINES, 0, d.count);
  }

  private drawStrip(d: UnlitDrawable): void {
    const gl = this.gl!;
    gl.bindVertexArray(d.vao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, d.count);
  }

  /** 每帧更新气流线（沿路径运动的短划线） */
  private updateAndDrawJets(_vp: Mat4): void {
    const gl = this.gl;
    const jets = this.jets;
    if (!gl || !jets || this.jetSpecs.length === 0) return;
    const specCount = this.jetSpecs.length;
    const verts = specCount * 2;
    const pos = new Float32Array(verts * 3);
    const col = new Float32Array(verts * 4);
    for (let k = 0; k < specCount; k++) {
      const s = this.jetSpecs[k];
      const p = (this.time * s.speed + s.phase) % 1;
      // 头部沿路径，尾部滞后
      const pHead = p;
      const pTail = Math.max(0, p - 0.10);
      const path = (pp: number): Vec3 => {
        const rr = s.r0 + (s.r1 - s.r0) * pp + Math.sin(pp * Math.PI) * 14;
        const yy = s.y0 + (s.y1 - s.y0) * pp;
        return [rr * Math.cos(s.theta), yy, rr * Math.sin(s.theta)];
      };
      const head = path(pHead);
      const tail = path(pTail);
      const vi = k * 2;
      pos[vi * 3] = tail[0]; pos[vi * 3 + 1] = tail[1]; pos[vi * 3 + 2] = tail[2];
      pos[vi * 3 + 3] = head[0]; pos[vi * 3 + 4] = head[1]; pos[vi * 3 + 5] = head[2];
      // 头部更亮
      col[vi * 4] = s.color[0]; col[vi * 4 + 1] = s.color[1]; col[vi * 4 + 2] = s.color[2]; col[vi * 4 + 3] = s.color[3] * 0.25;
      col[vi * 4 + 4] = s.color[0]; col[vi * 4 + 5] = s.color[1]; col[vi * 4 + 6] = s.color[2]; col[vi * 4 + 7] = s.color[3];
    }
    gl.bindVertexArray(jets.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, jets.posBuf);
    gl.bufferData(gl.ARRAY_BUFFER, pos, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, jets.colBuf);
    gl.bufferData(gl.ARRAY_BUFFER, col, gl.DYNAMIC_DRAW);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.drawArrays(gl.LINES, 0, verts);
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.ro?.disconnect();
    const c = this.canvas;
    c.removeEventListener('pointerdown', this.onPointerDown);
    c.removeEventListener('pointermove', this.onPointerMove);
    c.removeEventListener('pointerup', this.onPointerUp);
    c.removeEventListener('pointercancel', this.onPointerUp);
    c.removeEventListener('wheel', this.onWheel);
    this.hwDrawables.forEach((d) => d.dispose());
    this.disposeDrawable(this.gridDrawable);
    this.disposeDrawable(this.bubble);
    this.disposeDrawable(this.frostWide);
    this.disposeDrawable(this.frostCore);
    if (this.gl && this.jets) {
      this.gl.deleteVertexArray(this.jets.vao);
      this.gl.deleteBuffer(this.jets.posBuf);
      this.gl.deleteBuffer(this.jets.colBuf);
    }
  }
}
