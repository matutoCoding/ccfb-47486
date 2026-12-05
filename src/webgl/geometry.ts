// ============================================================
// WebGL2 几何构建：泡管网格法线、口模筒体/法兰、风环环体、地面网格
// 坐标约定：Y 轴向上（mm），周向 θ 满足 x=r·cosθ, z=r·sinθ
// ============================================================

export type RGB01 = [number, number, number];

export interface LitGeo {
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  indices: Uint32Array;
}

export interface UnlitGeo {
  positions: Float32Array;
  colors: Float32Array; // RGBA
}

/** 由结构化网格位置计算外法线（行=轴向 y，列=周向 θ，含闭合缝列） */
export function computeGridNormals(positions: Float32Array, rows: number, cols: number): Float32Array {
  const normals = new Float32Array(rows * cols * 3);
  const at = (k: number, j: number): [number, number, number] => {
    const i = (k * cols + j) * 3;
    return [positions[i], positions[i + 1], positions[i + 2]];
  };
  const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross = (a: Vec3, b: Vec3): Vec3 => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
  const norm = (v: Vec3): Vec3 => {
    const l = Math.hypot(v[0], v[1], v[2]) || 1;
    return [v[0] / l, v[1] / l, v[2] / l];
  };
  for (let k = 0; k < rows; k++) {
    for (let j = 0; j < cols; j++) {
      const k0 = Math.max(0, k - 1);
      const k1 = Math.min(rows - 1, k + 1);
      const j0 = (j - 1 + cols) % cols;
      const j1 = (j + 1) % cols;
      const ty = sub(at(k1, j), at(k0, j));     // 轴向切向 ∂P/∂y
      const tt = sub(at(k, j1), at(k, j0));     // 周向切向 ∂P/∂θ
      // 外法线 = cross(∂y, ∂θ)（推导见 renderer 注释）
      const n = norm(cross(ty, tt));
      const i = (k * cols + j) * 3;
      normals[i] = n[0];
      normals[i + 1] = n[1];
      normals[i + 2] = n[2];
    }
  }
  return normals;
}

type Vec3 = [number, number, number];

interface CylinderOpts {
  rTop: number;
  rBottom: number;
  y0: number;
  y1: number;
  seg: number;
  color: RGB01;
  colorFn?: (theta: number, y: number) => RGB01;
  caps?: boolean;
}

/** 圆台/圆柱（侧面 + 可选上下盖） */
export function cylinderGeo(o: CylinderOpts): LitGeo {
  const { seg } = o;
  const cols = seg + 1;
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const rPrime = (o.rTop - o.rBottom) / (o.y1 - o.y0 || 1);

  const pushVert = (x: number, y: number, z: number, nx: number, ny: number, nz: number, c: RGB01) => {
    positions.push(x, y, z);
    normals.push(nx, ny, nz);
    colors.push(c[0], c[1], c[2]);
    return positions.length / 3 - 1;
  };

  // 侧面两圈
  for (let ring = 0; ring < 2; ring++) {
    const y = ring === 0 ? o.y0 : o.y1;
    const r = ring === 0 ? o.rBottom : o.rTop;
    for (let j = 0; j < cols; j++) {
      const theta = (j / seg) * Math.PI * 2;
      const c = o.colorFn ? o.colorFn(theta, y) : o.color;
      // 外法线 ≈ normalize(cosθ, -r', sinθ)
      const nl = Math.hypot(1, rPrime) || 1;
      pushVert(r * Math.cos(theta), y, r * Math.sin(theta), Math.cos(theta) / nl, -rPrime / nl, Math.sin(theta) / nl, c);
    }
  }
  for (let j = 0; j < seg; j++) {
    const a = j;
    const b = j + 1;
    const c = cols + j;
    const d = cols + j + 1;
    indices.push(a, c, b, b, c, d);
  }

  if (o.caps !== false) {
    // 顶盖（+Y）
    const topCenter = pushVert(0, o.y1, 0, 0, 1, 0, o.color);
    const topStart = positions.length / 3;
    for (let j = 0; j < cols; j++) {
      const theta = (j / seg) * Math.PI * 2;
      pushVert(o.rTop * Math.cos(theta), o.y1, o.rTop * Math.sin(theta), 0, 1, 0, o.color);
    }
    for (let j = 0; j < seg; j++) indices.push(topCenter, topStart + j, topStart + j + 1);
    // 底盖（-Y）
    const botCenter = pushVert(0, o.y0, 0, 0, -1, 0, o.color);
    const botStart = positions.length / 3;
    for (let j = 0; j < cols; j++) {
      const theta = (j / seg) * Math.PI * 2;
      pushVert(o.rBottom * Math.cos(theta), o.y0, o.rBottom * Math.sin(theta), 0, -1, 0, o.color);
    }
    for (let j = 0; j < seg; j++) indices.push(botCenter, botStart + j + 1, botStart + j);
  }

  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    colors: new Float32Array(colors),
    indices: new Uint32Array(indices),
  };
}

interface TorusOpts {
  majorR: number;
  tubeR: number;
  y: number;
  radialSeg: number;
  tubeSeg: number;
  zoneCount: number;
  colorForZone: (zone: number, theta: number) => RGB01;
}

/** 水平环体（风环），颜色按周向分区 */
export function torusGeo(o: TorusOpts): LitGeo {
  const { radialSeg: RS, tubeSeg: TS } = o;
  const cols = TS + 1;
  const rows = RS + 1;
  const positions = new Float32Array(rows * cols * 3);
  const normals = new Float32Array(rows * cols * 3);
  const colors = new Float32Array(rows * cols * 3);
  const indices: number[] = [];

  for (let i = 0; i < rows; i++) {
    const theta = (i / RS) * Math.PI * 2;
    const ct = Math.cos(theta);
    const st = Math.sin(theta);
    const zone = Math.min(o.zoneCount - 1, Math.floor((((theta % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) / (Math.PI * 2) * o.zoneCount));
    const col = o.colorForZone(zone, theta);
    for (let j = 0; j < cols; j++) {
      const phi = (j / TS) * Math.PI * 2;
      const cp = Math.cos(phi);
      const sp = Math.sin(phi);
      const rr = o.majorR + o.tubeR * cp;
      const v = (i * cols + j) * 3;
      positions[v] = rr * ct;
      positions[v + 1] = o.y + o.tubeR * sp;
      positions[v + 2] = rr * st;
      normals[v] = cp * ct;
      normals[v + 1] = sp;
      normals[v + 2] = cp * st;
      colors[v] = col[0];
      colors[v + 1] = col[1];
      colors[v + 2] = col[2];
    }
  }
  for (let i = 0; i < RS; i++) {
    for (let j = 0; j < TS; j++) {
      const a = i * cols + j;
      const b = (i + 1) * cols + j;
      const c = i * cols + j + 1;
      const d = (i + 1) * cols + j + 1;
      indices.push(a, b, c, c, b, d);
    }
  }
  return { positions, normals, colors, indices: new Uint32Array(indices) };
}

/** 水平圆环片（口模出口暗色环） */
export function annulusGeo(rIn: number, rOut: number, y: number, seg: number, color: RGB01): LitGeo {
  const cols = seg + 1;
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  for (let ring = 0; ring < 2; ring++) {
    const r = ring === 0 ? rIn : rOut;
    for (let j = 0; j < cols; j++) {
      const theta = (j / seg) * Math.PI * 2;
      positions.push(r * Math.cos(theta), y, r * Math.sin(theta));
      normals.push(0, 1, 0);
      colors.push(color[0], color[1], color[2]);
    }
  }
  for (let j = 0; j < seg; j++) {
    const a = j;
    const b = j + 1;
    const c = cols + j;
    const d = cols + j + 1;
    indices.push(a, c, b, b, c, d);
  }
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    colors: new Float32Array(colors),
    indices: new Uint32Array(indices),
  };
}

/** 地面网格线（XZ 平面） */
export function gridLinesGeo(span: number, step: number, y: number, color: [number, number, number, number]): UnlitGeo {
  const positions: number[] = [];
  const colors: number[] = [];
  const push = (x: number, z: number) => {
    positions.push(x, y, z);
    colors.push(color[0], color[1], color[2], color[3]);
  };
  for (let v = -span; v <= span + 1e-6; v += step) {
    push(v, -span); push(v, span);
    push(-span, v); push(span, v);
  }
  return { positions: new Float32Array(positions), colors: new Float32Array(colors) };
}
