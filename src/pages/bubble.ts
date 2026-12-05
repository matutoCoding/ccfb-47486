// ============================================================
// 页面 4 · 泡管仿真：WebGL2 舞台 + BUR/TUR 实时变形 + 着色/视角
// ============================================================
import { store } from '../state/store';
import { h, btn, card, sliderRow, segmented, type SliderRow } from '../ui/dom';
import { BubbleRenderer, type ColorMode, type ViewPreset } from '../webgl/BubbleRenderer';
import { thicknessGradientCss, thicknessDomain, THICKNESS_FULL_SCALE_PCT } from '../core/colormap';
import type { SimResult } from '../core/types';

export function mountBubblePage(root: HTMLElement): () => void {
  let activeId = store.current?.id ?? '';
  const unsubs: Array<() => void> = [];
  let mode: ColorMode = 'thickness';
  let view: ViewPreset = 'form';
  let autoRotate = true;

  root.appendChild(h('div', { class: 'page-head' },
    h('div', {},
      h('h1', { class: 'page-title' }, '泡管成形与冷却仿真', h('span', { class: 'badge badge-good' }, 'WebGL2 手写渲染')),
      h('p', { class: 'page-desc' }, '左侧为口模→风环→泡管→冷冻线的实时 3D 视图，表面颜色为周向膜厚（可切换温度/冷却）。拖动 BUR 泡管直径即时变化，拖动 TUR 膜厚与冷冻线响应；所有计算在 Web Worker，参数改动 90ms 防抖后刷新。'),
    ),
    h('div', { class: 'flex gap-8 flex-wrap no-print' },
      btn({ label: '去风环自动调优', variant: 'accent', icon: 'M12 3v3M12 18v3M3 12h3M18 12h3', onClick: () => { window.location.hash = '#/airring'; } }),
      btn({ label: '厚度分析', variant: 'primary', icon: 'M4 20V4M4 20h16M8 16l3-4 3 2.5L19 8', onClick: () => { window.location.hash = '#/analysis'; } }),
    ),
  ));

  const layout = h('div', { class: 'bubble-layout' });
  root.appendChild(layout);

  // ---------------- 3D 舞台 ----------------
  const stageCard = card({ class: 'stage-card', bodyClass: '' });
  const wrap = h('div', { class: 'stage-wrap' });
  const canvas = h('canvas', { class: 'stage-canvas', 'aria-label': '吹膜泡管三维仿真视图' }) as HTMLCanvasElement;
  wrap.appendChild(canvas);

  // HUD
  const diamV = h('span', { class: 'hud-v' }, '—');
  const frostV = h('span', { class: 'hud-v' }, '—');
  const cvV = h('span', { class: 'hud-v' }, '—');
  const hud = h('div', { class: 'stage-hud' },
    h('div', { class: 'hud-chip' }, h('span', { class: 'hud-k' }, '泡管直径'), diamV),
    h('div', { class: 'hud-chip' }, h('span', { class: 'hud-k' }, '冷冻线(均值)'), frostV),
    h('div', { class: 'hud-chip' }, h('span', { class: 'hud-k' }, '厚度 CV'), cvV),
  );
  wrap.appendChild(hud);

  const frostLabel = h('div', { class: 'frost-label', style: { display: 'none' } }, '冷冻线 —');
  wrap.appendChild(frostLabel);

  // 舞台右上控制
  const modeSeg = segmented<ColorMode>(
    [
      { value: 'thickness', label: '厚度' },
      { value: 'temperature', label: '温度' },
      { value: 'cooling', label: '冷却' },
    ],
    mode,
    (v) => {
      mode = v;
      renderer?.setColorMode(v);
    },
  );
  const viewSeg = segmented<ViewPreset>(
    [
      { value: 'form', label: '成形区' },
      { value: 'full', label: '全景塔' },
    ],
    view,
    (v) => {
      view = v;
      renderer?.setView(v);
    },
  );
  const rotateBtn = btn({
    label: '自动旋转：开', size: 'sm', variant: 'primary',
    icon: 'M21 12a9 9 0 1 1-2.6-6.4M21 3v6h-6',
    onClick: (e) => {
      autoRotate = !autoRotate;
      renderer?.setAutoRotate(autoRotate);
      const b = e.currentTarget as HTMLButtonElement;
      b.textContent = '';
      b.appendChild(makeRotateIcon());
      b.appendChild(document.createTextNode(`自动旋转：${autoRotate ? '开' : '关'}`));
      b.classList.toggle('btn-primary', autoRotate);
      b.classList.toggle('btn-ghost', !autoRotate);
    },
  });
  const resetBtn = btn({ label: '重置视角', size: 'sm', variant: 'ghost', icon: 'M3 12a9 9 0 1 0 3-6.7M3 4v5h5', onClick: () => renderer?.resetView() });
  const stageControls = h('div', { class: 'stage-controls' },
    h('div', { class: 'segments-row' }, modeSeg),
    h('div', { class: 'segments-row' }, viewSeg),
    h('div', { class: 'segments-row' }, rotateBtn, resetBtn),
  );
  wrap.appendChild(stageControls);

  wrap.appendChild(h('div', { class: 'stage-hint' }, '左键拖拽旋转 · 滚轮/双指缩放 · 颜色=膜厚（蓝薄红厚） · 青色环=冷冻线'));

  stageCard.body.appendChild(wrap);
  layout.appendChild(stageCard.root);

  // WebGL 渲染器
  let renderer: BubbleRenderer | null = null;
  let lastLabelMm = -1;
  try {
    renderer = new BubbleRenderer(canvas, (info) => {
      if (!info.visible) {
        frostLabel.style.display = 'none';
        return;
      }
      frostLabel.style.display = 'block';
      frostLabel.style.left = `${info.x}px`;
      frostLabel.style.top = `${info.y}px`;
      const mm = Math.round(info.frostMm);
      if (mm !== lastLabelMm) {
        lastLabelMm = mm;
        frostLabel.textContent = `冷冻线 Hf ≈ ${mm} mm`;
      }
    });
  } catch (e) {
    renderer = null;
    wrap.appendChild(h('div', { class: 'stage-fallback' }, `WebGL2 初始化失败：${e instanceof Error ? e.message : String(e)}`));
  }
  if (renderer && !renderer.gl) {
    wrap.appendChild(h('div', { class: 'stage-fallback' }, `当前浏览器/环境不支持 WebGL2（${renderer.error ?? ''}）。请使用最新版 Chrome/Edge 并启用硬件加速。仿真与其他页面仍可正常使用。`));
  }

  if (renderer && store.current) renderer.setRecipe(store.current);
  if (renderer && store.result) renderer.setResult(store.result, mode);

  // ---------------- 右侧控制面板 ----------------
  const side = h('div', { class: 'grid gap-16' });
  layout.appendChild(side);

  const formCard = card({ title: '成形工艺参数（实时）', subtitle: 'BUR/TUR 改变后泡管与厚度即刻重算' });
  const formBody = formCard.body;
  side.appendChild(formCard.root);

  let burSl: SliderRow | null = null;
  let turSl: SliderRow | null = null;
  let qSl: SliderRow | null = null;
  let meltSl: SliderRow | null = null;

  function buildFormControls(): void {
    formBody.innerHTML = '';
    const r = store.current;
    if (!r) return;
    burSl = sliderRow({
      label: '吹胀比 BUR（泡管直径 / 口模直径）', value: r.process.bur, min: 1.5, max: 4.5, step: 0.05, decimals: 2,
      accent: '#38bdf8',
      hint: `泡管直径 ≈ ${(r.die.diameterMm * r.process.bur).toFixed(0)} mm`,
      onChange: (v) => store.mutate((rr) => { rr.process.bur = v; }),
    });
    turSl = sliderRow({
      label: '牵引比 TUR（牵引速度 / 口模出线速度）', value: r.process.tur, min: 3, max: 30, step: 0.5, decimals: 1,
      accent: '#22d3ee',
      hint: 'TUR 越大膜越薄、线速度越快、冷冻线略升高',
      onChange: (v) => store.mutate((rr) => { rr.process.tur = v; }),
    });
    qSl = sliderRow({
      label: '挤出产量', value: r.process.throughputKgh, min: 60, max: 400, step: 5, unit: 'kg/h', decimals: 0,
      accent: '#818cf8',
      onChange: (v) => store.mutate((rr) => { rr.process.throughputKgh = v; }),
    });
    meltSl = sliderRow({
      label: '熔体温度', value: r.process.meltTempC, min: 160, max: 250, step: 1, unit: '℃', decimals: 0,
      accent: '#fb923c',
      onChange: (v) => store.mutate((rr) => { rr.process.meltTempC = v; }),
    });
    formBody.appendChild(burSl.root);
    formBody.appendChild(turSl.root);
    formBody.appendChild(qSl.root);
    formBody.appendChild(meltSl.root);
  }
  buildFormControls();

  // 厚度色标图例
  const legendCard = card({ title: '厚度色标（与 3D 表面一致）' });
  const legendMin = h('span', { style: { fontFamily: 'var(--mono)' } }, '—');
  const legendMax = h('span', { style: { fontFamily: 'var(--mono)' } }, '—');
  legendCard.body.appendChild(h('div', { class: 'legend-bar' },
    h('span', {}, '薄'),
    h('div', { class: 'legend-gradient', style: { background: thicknessGradientCss('to right') } }),
    h('span', {}, '厚'),
  ));
  legendCard.body.appendChild(h('div', { class: 'legend-ticks', style: { display: 'flex', justifyContent: 'space-between', marginTop: '6px' } }, legendMin, legendMax));
  side.appendChild(legendCard.root);

  // 当前配方与引导
  const recipeCard = card({ title: '当前配方' });
  const recipeName = h('div', { style: { fontWeight: 800, fontSize: '15px', marginBottom: '6px' } }, store.current?.name ?? '—');
  const recipeNote = h('div', { class: 'small muted', style: { lineHeight: 1.7 } }, store.current?.note ?? '');
  const goAir = btn({ label: '打开风环自动调优 →', variant: 'primary', onClick: () => { window.location.hash = '#/airring'; } });
  recipeCard.body.appendChild(recipeName);
  recipeCard.body.appendChild(recipeNote);
  recipeCard.body.appendChild(h('div', { class: 'mt-12' }, goAir));
  side.appendChild(recipeCard.root);

  // ---------------- 数据刷新 ----------------
  function updateHud(): void {
    const res = store.result;
    const r = store.current;
    if (!res || !r) return;
    diamV.textContent = `${(res.mesh.bubbleRadiusMm * 2).toFixed(0)} mm`;
    frostV.textContent = `${res.metrics.frostMeanMm.toFixed(0)} mm`;
    cvV.textContent = `${res.metrics.cvPct.toFixed(2)}%`;
    cvV.style.color = res.metrics.cvPct < 2 ? 'var(--good)' : res.metrics.cvPct < 5 ? 'var(--warn)' : 'var(--bad)';
    const dom = thicknessDomain(res.metrics.theoreticalMeanUm || res.metrics.meanThicknessUm);
    legendMin.textContent = `${dom.min.toFixed(1)}`;
    legendMax.textContent = `${dom.max.toFixed(1)} μm（±${THICKNESS_FULL_SCALE_PCT}% 色标）`;
    recipeName.textContent = r.name;
    recipeNote.textContent = r.note ?? '';
    // 同步 BUR 滑块 hint（直径）
    if (burSl) {
      const hintEl = burSl.root.querySelector('.slider-hint');
      if (hintEl) hintEl.textContent = `泡管直径 ≈ ${(r.die.diameterMm * r.process.bur).toFixed(0)} mm`;
    }
  }

  unsubs.push(store.on('result', (payload) => {
    const res = payload as SimResult | undefined;
    if (!renderer || !res) return;
    // 结果到达时用最新配方重建硬件（BUR 影响风环/口模尺度），再上传泡管
    if (store.current) renderer.setRecipe(store.current);
    renderer.setResult(res, mode);
    updateHud();
  }));
  unsubs.push(store.on('recipe', () => {
    if (!store.current) return;
    if (store.current.id !== activeId) {
      activeId = store.current.id;
      buildFormControls();
      updateHud();
      if (renderer) renderer.setRecipe(store.current);
    }
  }));
  updateHud();

  function makeRotateIcon(): Node {
    // 与按钮初始图标一致的小 SVG（切换文字时重建）
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '15');
    svg.setAttribute('height', '15');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.8');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', 'M21 12a9 9 0 1 1-2.6-6.4M21 3v6h-6');
    svg.appendChild(p);
    return svg;
  }

  return () => {
    unsubs.forEach((u) => u());
    renderer?.dispose();
  };
}
