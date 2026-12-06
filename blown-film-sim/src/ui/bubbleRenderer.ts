// WebGL2 泡管渲染器：手工构造泡管网格，按周向厚度偏差着色，叠加冷冻线环与口模
import { ZONE_COUNT } from '../constants.ts';
import type { SimResult } from '../types.ts';

const VERT = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;      // 模型坐标 mm
layout(location=1) in float aDev;    // 厚度偏差 %
layout(location=2) in vec3 aNormal;
uniform mat4 uMVP;
uniform float uDevScale;
out float vDev;
out vec3 vNormal;
out vec3 vPos;
vec3 heatColor(float t) {
  vec3 lo = vec3(0.235, 0.471, 0.863);  // 蓝（薄）
  vec3 mid = vec3(0.353, 0.745, 0.471); // 绿（均）
  vec3 hi = vec3(0.882, 0.314, 0.275);  // 红（厚）
  return t < 0.0 ? mix(lo, mid, t + 1.0) : mix(mid, hi, t);
}
void main() {
  vDev = aDev;
  vNormal = aNormal;
  vPos = aPos;
  gl_Position = uMVP * vec4(aPos, 1.0);
}
`;

const FRAG = `#version 300 es
precision highp float;
in float vDev;
in vec3 vNormal;
in vec3 vPos;
uniform float uDevScale;
uniform vec3 uLightDir;
out vec4 outColor;
vec3 heatColor(float t) {
  vec3 lo = vec3(0.235, 0.471, 0.863);
  vec3 mid = vec3(0.353, 0.745, 0.471);
  vec3 hi = vec3(0.882, 0.314, 0.275);
  return t < 0.0 ? mix(lo, mid, t + 1.0) : mix(mid, hi, t);
}
void main() {
  float t = clamp(vDev / uDevScale, -1.0, 1.0);
  vec3 base = heatColor(t);
  float diff = max(dot(normalize(vNormal), normalize(uLightDir)), 0.0);
  float rim = pow(1.0 - max(dot(normalize(vNormal), vec3(0.0, 0.0, 1.0)), 0.0), 2.0) * 0.25;
  vec3 color = base * (0.45 + 0.55 * diff) + vec3(rim);
  outColor = vec4(color, 1.0);
}
`;

const LINE_VERT = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
uniform mat4 uMVP;
void main() { gl_Position = uMVP * vec4(aPos, 1.0); }
`;

const LINE_FRAG = `#version 300 es
precision highp float;
uniform vec4 uColor;
out vec4 outColor;
void main() { outColor = uColor; }
`;

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type)!;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    throw new Error('着色器编译失败: ' + gl.getShaderInfoLog(sh));
  }
  return sh;
}

function program(gl: WebGL2RenderingContext, vs: string, fs: string): WebGLProgram {
  const p = gl.createProgram()!;
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vs));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    throw new Error('着色器链接失败: ' + gl.getProgramInfoLog(p));
  }
  return p;
}

function mat4Identity(): Float32Array {
  return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
}

function mat4Mul(a: Float32Array, b: Float32Array): Float32Array {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      o[c * 4 + r] =
        a[0 * 4 + r] * b[c * 4 + 0] +
        a[1 * 4 + r] * b[c * 4 + 1] +
        a[2 * 4 + r] * b[c * 4 + 2] +
        a[3 * 4 + r] * b[c * 4 + 3];
    }
  }
  return o;
}

function mat4Perspective(fovy: number, aspect: number, near: number, far: number): Float32Array {
  const f = 1 / Math.tan(fovy / 2);
  const nf = 1 / (near - far);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * nf, -1,
    0, 0, 2 * far * near * nf, 0,
  ]);
}

function mat4RotateX(a: number): Float32Array {
  const c = Math.cos(a), s = Math.sin(a);
  return new Float32Array([1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]);
}

function mat4RotateY(a: number): Float32Array {
  const c = Math.cos(a), s = Math.sin(a);
  return new Float32Array([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]);
}

function mat4Translate(x: number, y: number, z: number): Float32Array {
  const m = mat4Identity();
  m[12] = x; m[13] = y; m[14] = z;
  return m;
}

/** 简单轨道相机控制（拖拽旋转、滚轮缩放） */
class OrbitCamera {
  yaw = 0.6;
  pitch = 0.12;
  distance = 1750;
  targetY = 520;
  private dragging = false;
  private lastX = 0;
  private lastY = 0;

  attach(canvas: HTMLCanvasElement): void {
    canvas.addEventListener('pointerdown', (e) => {
      this.dragging = true;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!this.dragging) return;
      this.yaw += (e.clientX - this.lastX) * 0.01;
      this.pitch = Math.max(-0.6, Math.min(0.8, this.pitch + (e.clientY - this.lastY) * 0.01));
      this.lastX = e.clientX;
      this.lastY = e.clientY;
    });
    canvas.addEventListener('pointerup', () => (this.dragging = false));
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.distance = Math.max(500, Math.min(5000, this.distance * (1 + e.deltaY * 0.001)));
    }, { passive: false });
  }

  viewProj(aspect: number): Float32Array {
    const proj = mat4Perspective((42 * Math.PI) / 180, aspect, 10, 12000);
    const view = mat4Mul(
      mat4Translate(0, -this.targetY, -this.distance),
      mat4Mul(mat4RotateX(this.pitch), mat4RotateY(this.yaw)),
    );
    return mat4Mul(proj, view);
  }
}

export class BubbleRenderer {
  private gl: WebGL2RenderingContext;
  private bubbleProg: WebGLProgram;
  private lineProg: WebGLProgram;
  private vao: WebGLVertexArrayObject | null = null;
  private vbo: WebGLBuffer | null = null;
  private lineVao: WebGLVertexArrayObject | null = null;
  private lineVbo: WebGLBuffer | null = null;
  private lineCount = 0;
  private camera = new OrbitCamera();
  private result: SimResult | null = null;
  private devScale = 5;
  private raf = 0;
  private uLoc: Record<string, WebGLUniformLocation | null> = {};
  private lineULoc: Record<string, WebGLUniformLocation | null> = {};

  constructor(private canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: false });
    if (!gl) throw new Error('当前浏览器不支持 WebGL2');
    this.gl = gl;
    this.bubbleProg = program(gl, VERT, FRAG);
    this.lineProg = program(gl, LINE_VERT, LINE_FRAG);
    this.vao = gl.createVertexArray()!;
    this.vbo = gl.createBuffer()!;
    this.lineVao = gl.createVertexArray()!;
    this.lineVbo = gl.createBuffer()!;
    this.uLoc = {
      mvp: gl.getUniformLocation(this.bubbleProg, 'uMVP'),
      devScale: gl.getUniformLocation(this.bubbleProg, 'uDevScale'),
      light: gl.getUniformLocation(this.bubbleProg, 'uLightDir'),
    };
    this.lineULoc = {
      mvp: gl.getUniformLocation(this.lineProg, 'uMVP'),
      color: gl.getUniformLocation(this.lineProg, 'uColor'),
    };
    this.camera.attach(canvas);
    this.resize();
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.loop();
  }

  setResult(r: SimResult): void {
    const first = !this.result;
    this.result = r;
    if (first) this.autoFrame(r);
    this.uploadBubble(r);
  }

  /** 按泡管高度与直径自动取景，保证口模到定型段完整可见 */
  private autoFrame(r: SimResult): void {
    const topZ = r.zGrid[r.zGrid.length - 1];
    this.camera.targetY = topZ / 2;
    // 按垂直 FOV 反算容纳整个高度所需距离，并留 18% 边距
    const fov = (42 * Math.PI) / 180;
    const distByHeight = ((topZ / 2) / Math.tan(fov / 2)) * 1.18;
    const distByWidth = ((r.bubbleRadius * 2.4) / Math.tan(fov / 2)) * 1.18;
    this.camera.distance = Math.max(1400, distByHeight, distByWidth);
  }

  setDevScale(s: number): void {
    this.devScale = s;
  }

  private resize(): void {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.floor(this.canvas.clientWidth * dpr));
    const h = Math.max(1, Math.floor(this.canvas.clientHeight * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }

  /** 构造泡管网格：z 向上，周向 ZONE_COUNT 段，顶点带厚度偏差与法线 */
  private uploadBubble(r: SimResult): void {
    const gl = this.gl;
    const rows = r.slices.length;
    const cols = ZONE_COUNT;
    const vertCount = rows * cols;
    const data = new Float32Array(vertCount * 7); // xyz + dev + normal xyz
    const devByZone = r.zones.map((z) => z.deviation);

    for (let row = 0; row < rows; row++) {
      const slice = r.slices[row];
      for (let c = 0; c < cols; c++) {
        const ang = (2 * Math.PI * c) / cols;
        const rad = slice.radius[c];
        const idx = (row * cols + c) * 7;
        data[idx] = rad * Math.cos(ang);
        data[idx + 1] = slice.z;
        data[idx + 2] = rad * Math.sin(ang);
        data[idx + 3] = devByZone[c];
        // 近似法线：径向
        data[idx + 4] = Math.cos(ang);
        data[idx + 5] = 0;
        data[idx + 6] = Math.sin(ang);
      }
    }

    const indices: number[] = [];
    for (let row = 0; row < rows - 1; row++) {
      for (let c = 0; c < cols; c++) {
        const a = row * cols + c;
        const b = row * cols + ((c + 1) % cols);
        const d = (row + 1) * cols + c;
        const e = (row + 1) * cols + ((c + 1) % cols);
        indices.push(a, d, b, b, d, e);
      }
    }
    const ibo = gl.createBuffer();
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 28, 12);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 3, gl.FLOAT, false, 28, 16);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(indices), gl.DYNAMIC_DRAW);
    (this as unknown as { indexCount: number }).indexCount = indices.length;

    this.uploadLines(r);
  }

  /** 辅助线：平均冷冻线环、目标冷冻线环、口模圈 */
  private uploadLines(r: SimResult): void {
    const gl = this.gl;
    const pts: number[] = [];
    const ring = (y: number, radius: number) => {
      const seg = 64;
      for (let i = 0; i < seg; i++) {
        const a0 = (2 * Math.PI * i) / seg;
        const a1 = (2 * Math.PI * (i + 1)) / seg;
        pts.push(radius * Math.cos(a0), y, radius * Math.sin(a0));
        pts.push(radius * Math.cos(a1), y, radius * Math.sin(a1));
      }
    };
    ring(r.avgFlh, r.bubbleRadius);          // 实际平均冷冻线
    ring(r.targetFlh, r.bubbleRadius * 1.02); // 目标冷冻线
    ring(0, r.bubbleRadius / r.inputs.bur);  // 口模出口圈
    // 中心线
    pts.push(0, -40, 0, 0, r.zGrid[r.zGrid.length - 1] + 60, 0);

    gl.bindVertexArray(this.lineVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.lineVbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(pts), gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0);
    this.lineCount = pts.length / 3;
  }

  private loop = (): void => {
    this.render();
    this.raf = requestAnimationFrame(this.loop);
  };

  private render(): void {
    const gl = this.gl;
    this.resize();
    gl.viewport(0, 0, gl.canvas.width, gl.canvas.height);
    gl.enable(gl.DEPTH_TEST);
    gl.clearColor(0.075, 0.09, 0.12, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (!this.result) return;

    const aspect = gl.canvas.width / gl.canvas.height;
    const mvp = this.camera.viewProj(aspect);

    // 泡管本体
    gl.useProgram(this.bubbleProg);
    gl.uniformMatrix4fv(this.uLoc.mvp, false, mvp);
    gl.uniform1f(this.uLoc.devScale, this.devScale);
    gl.uniform3f(this.uLoc.light, 0.4, 0.8, 0.5);
    gl.bindVertexArray(this.vao);
    const indexCount = (this as unknown as { indexCount?: number }).indexCount ?? 0;
    if (indexCount > 0) gl.drawElements(gl.TRIANGLES, indexCount, gl.UNSIGNED_INT, 0);

    // 线框辅助
    gl.useProgram(this.lineProg);
    gl.uniformMatrix4fv(this.lineULoc.mvp, false, mvp);
    gl.bindVertexArray(this.lineVao);
    gl.uniform4f(this.lineULoc.color, 1.0, 0.84, 0.25, 1); // 黄：实际冷冻线 64*2 点
    gl.drawArrays(gl.LINES, 0, 128);
    gl.uniform4f(this.lineULoc.color, 0.45, 0.75, 1.0, 1); // 蓝：目标冷冻线
    gl.drawArrays(gl.LINES, 128, 128);
    gl.uniform4f(this.lineULoc.color, 0.75, 0.75, 0.8, 1); // 灰：口模圈
    gl.drawArrays(gl.LINES, 256, 128);
    gl.uniform4f(this.lineULoc.color, 0.5, 0.5, 0.55, 1);
    gl.drawArrays(gl.LINES, 384, 2);
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    const ext = this.gl.getExtension('WEBGL_lose_context');
    ext?.loseContext();
  }
}
