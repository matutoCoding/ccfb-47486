// ============================================================
// 页面 2 · 口模：直径 / 公称间隙 / 8 分区模隙偏差 + 圆盘联动
// ============================================================
import { store } from '../state/store';
import { h, btn, card, sliderRow, type SliderRow } from '../ui/dom';
import { ZoneDial, deltaDivergingColor, type DialZone } from '../ui/zoneDial';
import { ZONE_COUNT } from '../core/types';

export function mountDiePage(root: HTMLElement): () => void {
  let activeId = store.current?.id ?? '';
  const unsubs: Array<() => void> = [];
  let selected = -1;

  root.appendChild(h('div', { class: 'page-head' },
    h('div', {},
      h('h1', { class: 'page-title' }, '口模配置', h('span', { class: 'badge badge-accent' }, '第 2 步')),
      h('p', { class: 'page-desc' }, '口模直径与公称模隙决定基准膜厚（理论均厚 ≈ 模隙×1000 / (BUR×TUR)）。8 个周向分区可分别设置模隙偏差，模拟螺栓调整或模唇偏磨；正值=间隙更大→该区更厚。'),
    ),
    h('div', { class: 'flex gap-8 flex-wrap no-print' },
      btn({
        label: '全部偏差归零', variant: 'ghost', icon: 'M4 12a8 8 0 1 0 2.3-5.6M4 4v4h4',
        onClick: () => {
          store.mutate((r) => { r.die.zoneGapDeltaMm = [0, 0, 0, 0, 0, 0, 0, 0]; });
          buildZones(); syncDial();
          store.toast('8 个分区模隙偏差已归零');
        },
      }),
      btn({
        label: '模拟模唇偏磨', variant: 'accent', icon: 'M12 3v18M3 12h18',
        onClick: () => {
          const phase = Math.random() * Math.PI * 2;
          store.mutate((r) => {
            r.die.zoneGapDeltaMm = Array.from({ length: 8 }, (_, z) =>
              Math.round((Math.sin((z / 8) * Math.PI * 4 + phase) * 0.05 + (Math.random() - 0.5) * 0.025) * 1000) / 1000);
          });
          buildZones(); syncDial();
          store.toast('已施加确定性随机偏磨图案，可到风环页自动补偿');
        },
      }),
    ),
  ));

  const layout = h('div', { class: 'grid grid-2' });
  root.appendChild(layout);

  const leftCol = h('div', { class: 'grid gap-16' });
  layout.appendChild(leftCol);

  const globalCard = card({ title: '口模整体参数', subtitle: '直径与公称间隙（所有分区的基准）' });
  const globalBody = globalCard.body;
  leftCol.appendChild(globalCard.root);

  const dialCard = card({ title: '周向分区模隙', subtitle: '颜色：蓝=间隙偏小（偏薄），红=间隙偏大（偏厚）；点击圆盘定位分区' });
  const dialCanvas = h('canvas', { class: 'zone-dial', 'aria-label': '口模分区圆盘' }) as HTMLCanvasElement;
  const dial = new ZoneDial(dialCanvas, (z) => selectZone(z));
  const legend = h('div', { style: { flex: '1', minWidth: '200px' } },
    h('div', {
      style: {
        height: '12px', borderRadius: '6px', border: '1px solid var(--border)',
        background: 'linear-gradient(90deg, rgb(37,99,235), rgb(120,134,156) 50%, rgb(220,38,38))',
      },
    }),
    h('div', { class: 'legend-ticks', style: { display: 'flex', justifyContent: 'space-between', fontFamily: 'var(--mono)', fontSize: '10.5px', color: 'var(--fg-mute)', marginTop: '4px' } },
      h('span', {}, 'Δg -0.12'), h('span', {}, '0'), h('span', {}, '+0.12 mm'),
    ),
    h('div', { class: 'small muted mt-8' }, '圆盘区号与厚度曲线 Z1~Z8 一一对应（每区 45°）。'),
  );
  dialCard.body.appendChild(h('div', { class: 'zone-dial-wrap' }, dialCanvas, legend));
  leftCol.appendChild(dialCard.root);

  const zoneCard = card({
    title: '8 分区模隙调整',
    subtitle: '拖动滑块即时仿真（约 90ms 防抖 + Worker 计算）',
  });
  const zoneGrid = h('div', { class: 'grid-zone-controls' });
  zoneCard.body.appendChild(zoneGrid);
  layout.appendChild(zoneCard.root);

  // 底部说明
  root.appendChild(h('div', { class: 'info-box mt-16' },
    '方向说明：模隙偏差直接改变出料截面——Δg>0 的分区基准膜厚更大。若周向偏差主要来自口模，可在「风环」页用冷却差异反向补偿（偏厚区减弱冷却、偏薄区增强冷却），这正是老师傅调风环的量化版本。'));

  let zoneSliders: SliderRow[] = [];
  let devBadges: HTMLElement[] = [];
  let zoneCardsEl: HTMLElement[] = [];

  function buildGlobal(): void {
    globalBody.innerHTML = '';
    const r = store.current;
    if (!r) return;
    const d = sliderRow({
      label: '口模直径 D', value: r.die.diameterMm, min: 120, max: 500, step: 5, unit: 'mm', decimals: 0,
      accent: '#38bdf8',
      onChange: (v) => store.mutate((rr) => { rr.die.diameterMm = v; }),
    });
    const g = sliderRow({
      label: '公称模隙 g', value: r.die.gapMm, min: 0.5, max: 3.0, step: 0.05, unit: 'mm', decimals: 2,
      accent: '#22d3ee',
      onChange: (v) => store.mutate((rr) => { rr.die.gapMm = v; }),
    });
    globalBody.appendChild(d.root);
    globalBody.appendChild(g.root);
    const theory = (r.die.gapMm * 1000) / (r.process.bur * r.process.tur);
    globalBody.appendChild(h('div', { class: 'info-box mt-12' },
      `当前 BUR=${r.process.bur.toFixed(2)}、TUR=${r.process.tur.toFixed(1)} 下，理论平均膜厚 ≈ `,
      h('b', { style: { color: 'var(--accent-2)', fontFamily: 'var(--mono)' } }, `${theory.toFixed(1)} μm`),
      '（切换到泡管页改 BUR/TUR 可实时变形）。',
    ));
  }

  function buildZones(): void {
    zoneGrid.innerHTML = '';
    zoneSliders = [];
    devBadges = [];
    zoneCardsEl = [];
    const r = store.current;
    if (!r) return;
    for (let z = 0; z < ZONE_COUNT; z++) {
      const dev = h('span', { class: 'z-dev' }, '—');
      const head = h('div', { class: 'zone-control-head' },
        h('span', { class: 'z-tag' }, `Z${z + 1}`),
        h('span', { class: 'z-angle' }, `中心 ${((z + 0.5) * 45).toFixed(0)}°`),
        dev,
      );
      const initialColor = deltaDivergingColor(r.die.zoneGapDeltaMm[z]);
      const sl = sliderRow({
        label: `模隙偏差 Δg`,
        value: r.die.zoneGapDeltaMm[z],
        min: -0.15, max: 0.15, step: 0.005, unit: 'mm', decimals: 3,
        accent: `rgb(${initialColor[0]},${initialColor[1]},${initialColor[2]})`,
        onChange: (v) => {
          store.mutate((rr) => { rr.die.zoneGapDeltaMm[z] = v; });
          const c = deltaDivergingColor(v);
          sl.input.style.setProperty('--slider-accent', `rgb(${c[0]},${c[1]},${c[2]})`);
          syncDial();
          updateDevReadouts();
        },
      });
      const cardEl = h('div', { class: 'zone-control-card' }, head, sl.root);
      zoneGrid.appendChild(cardEl);
      zoneCardsEl.push(cardEl);
      zoneSliders.push(sl);
      devBadges.push(dev);
    }
    if (selected >= 0) zoneCardsEl[selected]?.classList.add('selected');
  }

  function syncDial(): void {
    const r = store.current;
    if (!r) return;
    const dz: DialZone[] = r.die.zoneGapDeltaMm.map((d, z) => ({
      color: deltaDivergingColor(d),
      label: `Z${z + 1}`,
      value: d.toFixed(3),
    }));
    dial.setZones(dz, selected);
  }

  function updateDevReadouts(): void {
    const res = store.result;
    for (let z = 0; z < 8; z++) {
      const el = devBadges[z];
      if (!el) continue;
      const zd = res?.zones[z];
      if (!zd) {
        el.textContent = '计算中…';
        el.style.color = 'var(--fg-mute)';
        continue;
      }
      const d = zd.deviationPct;
      el.textContent = `膜厚 ${d >= 0 ? '+' : ''}${d.toFixed(1)}%`;
      el.style.color = Math.abs(d) < 1 ? 'var(--good)' : d > 0 ? 'var(--bad)' : 'var(--accent-2)';
    }
  }

  function selectZone(z: number): void {
    selected = z;
    zoneCardsEl.forEach((c, i) => c.classList.toggle('selected', i === z));
    zoneCardsEl[z]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function rebuildAll(): void {
    selected = -1;
    buildGlobal();
    buildZones();
    syncDial();
    updateDevReadouts();
  }

  rebuildAll();

  unsubs.push(store.on('recipe', () => {
    if (!store.current) return;
    if (store.current.id !== activeId) {
      activeId = store.current.id;
      rebuildAll();
    } else {
      syncDial();
    }
  }));
  unsubs.push(store.on('result', () => updateDevReadouts()));

  return () => {
    unsubs.forEach((u) => u());
    dial.destroy();
  };
}
