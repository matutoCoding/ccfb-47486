// ============================================================
// 页面 1 · 原料：组分熔指 / 密度 / 配比编辑 + 牌号库 + 物性汇总
// ============================================================
import { store } from '../state/store';
import { h, btn, card, badge } from '../ui/dom';
import { MATERIAL_LIBRARY, makeMaterial } from '../core/recipes';
import { blendMaterials, deriveFreezeTempC } from '../core/model';
import type { Material } from '../core/types';

export function mountMaterialsPage(root: HTMLElement): () => void {
  let activeId = store.current?.id ?? '';
  const unsubs: Array<() => void> = [];

  const head = h('div', { class: 'page-head' },
    h('div', {},
      h('h1', { class: 'page-title' }, '原料配方', badge('第 1 步', 'accent')),
      h('p', { class: 'page-desc' }, '录入每种树脂的熔指 MFR（g/10min）、密度（g/cm³）与质量配比（%）。共混物性按配比加权，参与冷却与冷冻线计算；配方自动保存到 IndexedDB。'),
    ),
    h('div', { class: 'flex gap-8 flex-wrap' },
      btn({ label: '添加空白组分', variant: 'primary', icon: 'M12 5v14M5 12h14', onClick: () => addMaterial({ name: `新原料 ${store.current!.materials.length + 1}`, mfr: 2, density: 0.92, ratio: 10 }) }),
      btn({ label: '配比归一化', variant: 'ghost', icon: 'M4 7h16M4 12h16M4 17h10', onClick: normalizeRatios }),
    ),
  );
  root.appendChild(head);

  const layout = h('div', { class: 'grid grid-2', style: { 'grid-template-columns': 'minmax(0,1.5fr) minmax(0,1fr)' } });
  root.appendChild(layout);

  // ---------- 左：配比表 ----------
  const listCard = card({
    title: '配方组分',
    subtitle: '配比合计应为 100%；熔指影响共混流动性与冻结温度估算',
    actions: [badge('自动保存', 'good')],
  });
  const listBody = listCard.body;
  const listWrap = h('div', {});
  listBody.appendChild(listWrap);
  layout.appendChild(listCard.root);

  // ---------- 右：汇总 + 牌号库 ----------
  const rightCol = h('div', { class: 'grid gap-16' });
  layout.appendChild(rightCol);

  const summaryCard = card({ title: '共混物性汇总', subtitle: '由当前配比实时计算' });
  const sumGrid = h('div', { class: 'grid grid-2 gap-12' });
  summaryCard.body.appendChild(sumGrid);
  const freezeLine = h('div', { class: 'info-box mt-12' });
  summaryCard.body.appendChild(freezeLine);
  rightCol.appendChild(summaryCard.root);

  const libCard = card({ title: '常用树脂牌号库', subtitle: '点击追加到当前配方（默认配比 10%，可再调整）' });
  const libChips = h('div', { class: 'flex flex-wrap gap-8' });
  for (const lib of MATERIAL_LIBRARY) {
    const b = btn({
      label: `${lib.name} · MFR ${lib.mfr} · ρ${lib.density}`,
      size: 'sm',
      variant: 'ghost',
      onClick: () => addMaterial({ ...lib, ratio: 10 }),
    });
    libChips.appendChild(b);
  }
  libCard.body.appendChild(libChips);
  rightCol.appendChild(libCard.root);

  const tipCard = card({ title: '调机提示' });
  tipCard.body.appendChild(h('div', { class: 'note-box' },
    '换配方后若膜厚周向变差，通常是新料熔指/结晶行为改变了冷却与拉伸窗口。可先到「口模」核对分区间隙，再到「风环」页运行自动建议——系统会用同一套仿真模型给出分区风量/风温调整量，并预测 CV 改善。'));
  rightCol.appendChild(tipCard.root);

  // ---------- 渲染 ----------
  function addMaterial(partial: Partial<Material> & { name: string }): void {
    if (!store.current) return;
    const m = makeMaterial(partial);
    store.mutate((r) => { r.materials.push(m); });
    renderList();
    updateSummary();
  }

  function removeMaterial(id: string): void {
    store.mutate((r) => { r.materials = r.materials.filter((m) => m.id !== id); });
    renderList();
    updateSummary();
  }

  function normalizeRatios(): void {
    if (!store.current) return;
    const total = store.current.materials.reduce((s, m) => s + Math.max(m.ratio, 0), 0);
    if (total <= 0) return;
    store.mutate((r) => {
      let acc = 0;
      r.materials.forEach((m, i) => {
        if (i === r.materials.length - 1) {
          m.ratio = Math.round((100 - acc) * 10) / 10;
        } else {
          m.ratio = Math.round((m.ratio / total) * 100 * 10) / 10;
          acc += m.ratio;
        }
      });
    });
    renderList();
    updateSummary();
    store.toast('配比已归一化到 100%');
  }

  function renderList(): void {
    listWrap.innerHTML = '';
    const r = store.current;
    if (!r) return;
    if (r.materials.length === 0) {
      listWrap.appendChild(h('div', { class: 'empty-state' }, '暂无原料，请从牌号库添加'));
      return;
    }
    r.materials.forEach((m, idx) => {
      const ratioInput = h('input', { type: 'number', class: 'cell-input', value: m.ratio, min: 0, max: 100, step: 1, 'aria-label': `配比 ${m.name}` }) as HTMLInputElement;
      ratioInput.addEventListener('input', () => {
        const v = parseFloat(ratioInput.value);
        if (Number.isFinite(v)) {
          store.mutate((rr) => { rr.materials[idx].ratio = v; });
          paintBars();
          updateSummary();
        }
      });
      const mfrInput = h('input', { type: 'number', class: 'cell-input', value: m.mfr, min: 0.05, max: 100, step: 0.1, 'aria-label': `熔指 ${m.name}` }) as HTMLInputElement;
      mfrInput.addEventListener('input', () => {
        const v = parseFloat(mfrInput.value);
        if (Number.isFinite(v)) store.mutate((rr) => { rr.materials[idx].mfr = v; });
        updateSummary();
      });
      const denInput = h('input', { type: 'number', class: 'cell-input', value: m.density, min: 0.85, max: 1.0, step: 0.001, 'aria-label': `密度 ${m.name}` }) as HTMLInputElement;
      denInput.addEventListener('input', () => {
        const v = parseFloat(denInput.value);
        if (Number.isFinite(v)) {
          store.mutate((rr) => { rr.materials[idx].density = v; });
          updateSummary();
        }
      });
      const nameInput = h('input', { type: 'text', class: 'cell-input', value: m.name, 'aria-label': '原料名称' }) as HTMLInputElement;
      nameInput.addEventListener('input', () => {
        store.mutate((rr) => { rr.materials[idx].name = nameInput.value; });
      });
      const gradeInput = h('input', { type: 'text', class: 'cell-input', value: m.grade ?? '', placeholder: '牌号类别', 'aria-label': '类别' }) as HTMLInputElement;
      gradeInput.addEventListener('input', () => {
        store.mutate((rr) => { rr.materials[idx].grade = gradeInput.value; });
        updateSummary();
      });

      const bar = h('i', {});
      const barTrack = h('div', { class: 'ratio-bar', title: `配比 ${m.ratio}%` }, bar);
      const del = btn({
        label: '', size: 'sm', variant: 'danger', icon: 'M6 6l12 12M18 6 6 18',
        title: '删除该组分',
        onClick: () => removeMaterial(m.id),
      });

      const row = h('div', { class: 'mat-row' },
        h('div', { class: 'mat-name-cell mat-cell' },
          h('label', {}, `原料 ${idx + 1}（名称 / 类别）`),
          h('div', { class: 'flex gap-8' }, nameInput, gradeInput),
        ),
        h('div', { class: 'mat-cell' }, h('label', {}, '熔指 MFR'), mfrInput),
        h('div', { class: 'mat-cell' }, h('label', {}, '密度 g/cm³'), denInput),
        h('div', { class: 'mat-cell' }, h('label', {}, '配比 %'), ratioInput),
        h('div', { class: 'mat-cell' }, h('label', {}, '配比占比'), barTrack),
        h('div', { class: 'mat-del' }, del),
      );
      listWrap.appendChild(row);
      barRefs.push({ bar, m });
    });
    paintBars();
  }

  const barRefs: Array<{ bar: HTMLElement; m: Material }> = [];
  function paintBars(): void {
    const r = store.current;
    if (!r) return;
    const total = r.materials.reduce((s, m) => s + Math.max(m.ratio, 0), 0) || 1;
    for (const { bar, m } of barRefs) {
      bar.style.width = `${Math.max(0, Math.min(100, (m.ratio / total) * 100))}%`;
    }
  }

  function stat(label: string, value: string, unit?: string, tone: 'default' | 'good' | 'warn' | 'bad' | 'accent' = 'default') {
    return h('div', { class: `stat-card stat-${tone}` },
      h('div', { class: 'stat-label' }, label),
      h('div', { class: 'stat-value' }, value, unit ? h('span', { class: 'stat-unit' }, unit) : null),
    );
  }

  function updateSummary(): void {
    const r = store.current;
    if (!r) return;
    const b = blendMaterials(r.materials);
    const tf = deriveFreezeTempC(r.materials, b.density);
    const ratioSum = r.materials.reduce((s, m) => s + m.ratio, 0);
    const sumTone = Math.abs(ratioSum - 100) < 0.5 ? 'good' : ratioSum > 0 ? 'warn' : 'bad';
    sumGrid.innerHTML = '';
    sumGrid.appendChild(stat('共混密度', b.density.toFixed(3), 'g/cm³', 'accent'));
    sumGrid.appendChild(stat('加权熔指', b.mfr.toFixed(2), 'g/10min', 'accent'));
    sumGrid.appendChild(stat('配比合计', ratioSum.toFixed(1), '%', sumTone as 'good' | 'warn' | 'bad'));
    sumGrid.appendChild(stat('估算冻结温度', tf.toFixed(0), '℃', 'warn'));
    const theory = (r.die.gapMm * 1000) / (r.process.bur * r.process.tur);
    freezeLine.innerHTML = '';
    freezeLine.appendChild(h('b', {}, '质量守恒校核：'));
    freezeLine.appendChild(document.createTextNode(` 按当前口模间隙 ${r.die.gapMm}mm、BUR ${r.process.bur}、TUR ${r.process.tur}，理论平均膜厚 ≈ ${theory.toFixed(1)} μm。仿真平均膜厚应与之吻合（归一化锚定）。`));
  }

  // 初次渲染
  renderList();
  updateSummary();

  // 配方切换（顶栏选择器）→ 整体重建；同配方编辑 → 仅刷新汇总
  unsubs.push(store.on('recipe', () => {
    if (!store.current) return;
    if (store.current.id !== activeId) {
      activeId = store.current.id;
      barRefs.length = 0;
      renderList();
      updateSummary();
    } else {
      updateSummary();
      paintBars();
    }
  }));

  return () => {
    unsubs.forEach((u) => u());
  };
}
