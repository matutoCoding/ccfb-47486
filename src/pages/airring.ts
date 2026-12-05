// ============================================================
// 页面 3 · 风环：8 分区风量/风温 + 自动建议（核心闭环页）
// 流程：调参 → Worker 仿真 → 点“自动建议” → 模型反馈优化 →
//       查看预测 CV → 一键应用 → 重新仿真 → 实测 CV 下降
// ============================================================
import { store } from '../state/store';
import { h, btn, card, sliderRow, statCard, badge, type SliderRow } from '../ui/dom';
import { ZoneDial, type DialZone } from '../ui/zoneDial';
import { ZONE_COUNT } from '../core/types';
import { flowRefForDiameter } from '../core/recipes';
import type { TuneSuggestion } from '../core/types';

/** 风量 → 圆盘/控件颜色（与 WebGL 风环同色系，0..255） */
function flowRgb(flow: number, qRef: number): [number, number, number] {
  const t = Math.max(0, Math.min(1, (flow / qRef - 0.45) / 1.15));
  const stops: Array<[number, [number, number, number]]> = [
    [0, [33, 61, 107]],
    [0.5, [13, 158, 231]],
    [1, [158, 235, 255]],
  ];
  for (let i = 0; i < stops.length - 1; i++) {
    if (t >= stops[i][0] && t <= stops[i + 1][0]) {
      const k = (t - stops[i][0]) / (stops[i + 1][0] - stops[i][0]);
      const a = stops[i][1];
      const b = stops[i + 1][1];
      return [
        Math.round(a[0] + (b[0] - a[0]) * k),
        Math.round(a[1] + (b[1] - a[1]) * k),
        Math.round(a[2] + (b[2] - a[2]) * k),
      ];
    }
  }
  return stops[2][1];
}

export function mountAirringPage(root: HTMLElement): () => void {
  let activeId = store.current?.id ?? '';
  const unsubs: Array<() => void> = [];

  root.appendChild(h('div', { class: 'page-head' },
    h('div', {},
      h('h1', { class: 'page-title' }, '风环分区冷却', h('span', { class: 'badge badge-accent' }, '第 3 步 · 调优核心')),
      h('p', { class: 'page-desc' }, '8 个周向分区的风量与风温独立可调。冷却越强（风量大/风温低）的分区冷冻线越低、熔体越早固化、拉伸越不充分，膜越厚。点击「自动建议」由 Worker 内仿真器做反馈优化，给出每区调整量与预测 CV 改善。'),
    ),
    h('div', { class: 'flex gap-8 flex-wrap no-print' },
      btn({
        label: '风环均衡（额定风量 / 25℃）', variant: 'ghost', icon: 'M4 12a8 8 0 1 0 2.3-5.6M4 4v4h4',
        onClick: () => {
          const qRef = flowRefForDiameter(store.current!.die.diameterMm);
          store.mutate((r) => {
            r.air.zoneFlow = Array(ZONE_COUNT).fill(qRef);
            r.air.zoneTempC = Array(ZONE_COUNT).fill(25);
          });
          rebuildZoneControls(); syncDial();
          store.toast('风环已恢复均衡设定');
        },
      }),
      btn({
        label: '自动建议分区调整量', variant: 'accent', icon: 'M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1',
        onClick: () => void store.runTune(),
      }),
    ),
  ));

  // ---- 实时指标条 ----
  const cvVal = h('div', { class: 'stat-value' }, '—');
  const meanVal = h('div', { class: 'stat-value' }, '—');
  const frostVal = h('div', { class: 'stat-value' }, '—');
  const perfVal = h('div', { class: 'stat-value', style: { fontSize: '16px' } }, '—');
  const liveStrip = h('div', { class: 'grid grid-4 mt-16' },
    h('div', { class: 'stat-card stat-accent' }, h('div', { class: 'stat-label' }, '当前厚度 CV（周向不均匀度）'), cvVal),
    h('div', { class: 'stat-card' }, h('div', { class: 'stat-label' }, '平均膜厚'), meanVal),
    h('div', { class: 'stat-card stat-warn' }, h('div', { class: 'stat-label' }, '平均冷冻线高度'), frostVal),
    h('div', { class: 'stat-card' }, h('div', { class: 'stat-label' }, 'Worker 仿真耗时'), perfVal),
  );
  root.appendChild(liveStrip);

  // ---- 调优面板容器 ----
  const tuneHost = h('div', { class: 'mt-16' });
  root.appendChild(tuneHost);

  // ---- 主布局 ----
  const layout = h('div', { class: 'grid grid-2 mt-16' });
  root.appendChild(layout);
  const leftCol = h('div', { class: 'grid gap-16' });
  layout.appendChild(leftCol);

  const globalCard = card({ title: '风环安装与结构', subtitle: '影响对流换热强度与冷冻线位置' });
  const heightSl = sliderRow({
    label: '风环距口模高度', value: store.current!.air.heightMm, min: 100, max: 500, step: 10, unit: 'mm', decimals: 0,
    accent: '#38bdf8',
    onChange: (v) => store.mutate((r) => { r.air.heightMm = v; }),
  });
  const slotSl = sliderRow({
    label: '风环出口环缝宽度', value: store.current!.air.slotMm, min: 0.8, max: 3.0, step: 0.1, unit: 'mm', decimals: 1,
    accent: '#7dd3fc', hint: '环缝越窄，出口风速越高，对流冷却越强',
    onChange: (v) => store.mutate((r) => { r.air.slotMm = v; }),
  });
  globalCard.body.appendChild(heightSl.root);
  globalCard.body.appendChild(slotSl.root);
  leftCol.appendChild(globalCard.root);

  const dialCard = card({ title: '8 分区风量分布', subtitle: '颜色越亮/越青 = 风量越大；点击圆盘可定位分区' });
  const dialCanvas = h('canvas', { class: 'zone-dial', 'aria-label': '风环分区圆盘' }) as HTMLCanvasElement;
  const dial = new ZoneDial(dialCanvas, (z) => selectZone(z));
  const flowLegend = h('div', { style: { flex: '1', minWidth: '200px' } },
    h('div', {
      style: { height: '12px', borderRadius: '6px', border: '1px solid var(--border)', background: 'linear-gradient(90deg, rgb(33,61,107), rgb(13,158,231) 50%, rgb(158,235,255))' },
    }),
    h('div', { class: 'legend-ticks', style: { display: 'flex', justifyContent: 'space-between', fontFamily: 'var(--mono)', fontSize: '10.5px', color: 'var(--fg-mute)', marginTop: '4px' } },
      h('span', {}, '低风量'), h('span', {}, '额定'), h('span', {}, '高风量'),
    ),
    h('div', { class: 'note-box mt-12' }, '调节方向：某区膜偏厚 → 减弱该区冷却（降风量 / 提风温）；某区膜偏薄 → 增强冷却（加风量 / 降风温）。自动建议按此方向求解。'),
  );
  dialCard.body.appendChild(h('div', { class: 'zone-dial-wrap' }, dialCanvas, flowLegend));
  leftCol.appendChild(dialCard.root);

  const zoneCard = card({ title: '分区风量 / 风温控制', subtitle: '每区两个执行量；改动后 90ms 内 Worker 重算并刷新' });
  const zoneGrid = h('div', { class: 'grid-zone-controls' });
  zoneCard.body.appendChild(zoneGrid);
  layout.appendChild(zoneCard.root);

  root.appendChild(h('div', { class: 'info-box mt-16' },
    '闭环验证：点击上方「自动建议」后，面板会显示每区 Δ风量/Δ风温与预测 CV；点「应用全部建议」，系统会把应用前曲线存为对比基线，随后在「厚度分析」页可看到调整前后曲线叠加与 CV 实测下降。'));

  // ---- 分区控件 ----
  let flowSliders: SliderRow[] = [];
  let tempSliders: SliderRow[] = [];
  let devBadges: HTMLElement[] = [];
  let coolBadges: HTMLElement[] = [];
  let zoneCardsEl: HTMLElement[] = [];
  let selected = -1;

  function rebuildZoneControls(): void {
    zoneGrid.innerHTML = '';
    flowSliders = []; tempSliders = []; devBadges = []; coolBadges = []; zoneCardsEl = [];
    const r = store.current;
    if (!r) return;
    const qRef = flowRefForDiameter(r.die.diameterMm);
    for (let z = 0; z < ZONE_COUNT; z++) {
      const dev = h('span', { class: 'z-dev' }, '—');
      const cool = h('span', { class: 'small muted', style: { fontFamily: 'var(--mono)' } }, 'C=1.00');
      const head = h('div', { class: 'zone-control-head' },
        h('span', { class: 'z-tag' }, `Z${z + 1}`),
        h('span', { class: 'z-angle' }, `${((z + 0.5) * 45).toFixed(0)}°`),
        cool, dev,
      );
      const fc = flowRgb(r.air.zoneFlow[z], qRef);
      const fsl = sliderRow({
        label: '风量', value: r.air.zoneFlow[z], min: Math.round(qRef * 0.3), max: Math.round(qRef * 1.8), step: 10,
        unit: 'm³/h', decimals: 0, accent: `rgb(${fc[0]},${fc[1]},${fc[2]})`,
        onChange: (v) => {
          store.mutate((rr) => { rr.air.zoneFlow[z] = v; });
          const c = flowRgb(v, qRef);
          fsl.input.style.setProperty('--slider-accent', `rgb(${c[0]},${c[1]},${c[2]})`);
          syncDial();
        },
      });
      const tsl = sliderRow({
        label: '风温', value: r.air.zoneTempC[z], min: 5, max: 55, step: 0.5, unit: '℃', decimals: 1,
        accent: '#fb923c',
        onChange: (v) => store.mutate((rr) => { rr.air.zoneTempC[z] = v; }),
      });
      const cardEl = h('div', { class: 'zone-control-card' }, head, fsl.root, tsl.root);
      zoneGrid.appendChild(cardEl);
      zoneCardsEl.push(cardEl);
      flowSliders.push(fsl); tempSliders.push(tsl); devBadges.push(dev); coolBadges.push(cool);
    }
    if (selected >= 0) zoneCardsEl[selected]?.classList.add('selected');
  }

  function syncDial(): void {
    const r = store.current;
    if (!r) return;
    const qRef = flowRefForDiameter(r.die.diameterMm);
    const dz: DialZone[] = r.air.zoneFlow.map((f, z) => ({
      color: flowRgb(f, qRef),
      label: `Z${z + 1}`,
      value: `${f}`,
    }));
    dial.setZones(dz, selected);
  }

  function selectZone(z: number): void {
    selected = z;
    zoneCardsEl.forEach((c, i) => c.classList.toggle('selected', i === z));
    zoneCardsEl[z]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function updateLive(): void {
    const res = store.result;
    if (!res) {
      cvVal.textContent = '—'; meanVal.textContent = '—'; frostVal.textContent = '—'; perfVal.textContent = '—';
      return;
    }
    const m = res.metrics;
    cvVal.textContent = `${m.cvPct.toFixed(2)}%`;
    cvVal.style.color = m.cvPct < 2 ? 'var(--good)' : m.cvPct < 5 ? 'var(--warn)' : 'var(--bad)';
    meanVal.textContent = m.meanThicknessUm.toFixed(1);
    frostVal.textContent = `${m.frostMeanMm.toFixed(0)} mm`;
    perfVal.textContent = `${res.computeMs.toFixed(1)} ms`;
  }

  function updateZoneDevs(): void {
    const res = store.result;
    for (let z = 0; z < ZONE_COUNT; z++) {
      const dEl = devBadges[z];
      const cEl = coolBadges[z];
      if (!dEl) continue;
      const zd = res?.zones[z];
      if (!zd) {
        dEl.textContent = '计算中…';
        dEl.style.color = 'var(--fg-mute)';
        if (cEl) cEl.textContent = 'C=—';
        continue;
      }
      const d = zd.deviationPct;
      dEl.textContent = `${d >= 0 ? '+' : ''}${d.toFixed(1)}%`;
      dEl.style.color = Math.abs(d) < 1 ? 'var(--good)' : d > 0 ? 'var(--bad)' : 'var(--accent-2)';
      if (cEl) cEl.textContent = `C=${zd.coolingIndex.toFixed(2)}`;
    }
  }

  // ---- 调优面板 ----
  function deltaHtml(d: number, unit: string, decimals = 0): string {
    if (Math.abs(d) < (decimals === 1 ? 0.05 : 1)) return `<span class="delta-zero">—</span>`;
    const cls = d > 0 ? 'delta-pos' : 'delta-neg';
    return `<span class="${cls}">${d > 0 ? '+' : ''}${d.toFixed(decimals)} ${unit}</span>`;
  }

  function renderTunePanel(): void {
    tuneHost.innerHTML = '';
    if (store.tuneRunning) {
      tuneHost.appendChild(h('div', { class: 'tune-banner' },
        h('div', { class: 'tune-icon' }, h('span', { class: 'spinner' })),
        h('div', { class: 'tune-text' },
          h('h3', {}, '正在 Worker 中运行风环分区优化…'),
          h('p', {}, '以当前仿真器为目标做增益反馈 + 坐标下降，评估约数百个候选分区组合，通常 1 秒内完成。'),
        ),
      ));
      return;
    }
    if (store.tuneError) {
      const c = card({ title: '调优失败' });
      c.body.appendChild(h('div', { class: 'note-box' }, store.tuneError));
      tuneHost.appendChild(c.root);
      return;
    }
    const t: TuneSuggestion | null = store.tune;
    if (!t) {
      const c = card({
        title: '自动风环调优',
        subtitle: '模型驱动的分区调整建议（不是固定经验值，而是针对当前配方/缺陷求解）',
        actions: [btn({ label: '生成调整建议', variant: 'primary', icon: 'M12 3v3M12 18v3M3 12h3M18 12h3', onClick: () => void store.runTune() })],
      });
      c.body.appendChild(h('div', { class: 'info-box' },
        '建议算法：① 用当前仿真得到 8 分区厚度偏差；② 按冷却-厚度灵敏度做反馈反推风量/风温；③ 在真实仿真剖面上逐分区坐标下降（CV 单调不增）；④ 返回每区调整量与应用后的预测 CV。点击右上角或此处按钮开始。'));
      tuneHost.appendChild(c.root);
      return;
    }

    const measuredAfter = store.tuneApplied && store.result ? store.result.metrics : null;
    const banner = h('div', { class: 'tune-banner' },
      h('div', { class: 'tune-icon' }, badge('AI', 'accent')),
      h('div', { class: 'tune-text' },
        h('h3', {}, '调优建议已生成', h('span', { class: 'badge badge-good', style: { marginLeft: '8px' } }, `迭代 ${t.iterations} 次 · ${t.computeMs.toFixed(0)} ms`)),
        h('p', {}, t.summary),
      ),
      h('div', { class: 'tune-actions' },
        btn({ label: '重新优化', variant: 'ghost', size: 'md', icon: 'M21 12a9 9 0 1 1-2.6-6.4M21 3v6h-6', onClick: () => void store.runTune() }),
        btn({ label: '应用全部建议', variant: 'success', size: 'md', icon: 'M5 12l5 5L20 7', onClick: () => store.applySuggestion(null) }),
      ),
    );
    tuneHost.appendChild(banner);

    // CV 对比卡
    const kpi = h('div', { class: 'grid grid-4 mt-12' },
      statCard('调优前 CV', t.before.cvPct.toFixed(2), '%', 'bad'),
      statCard('预测 CV', t.predicted.cvPct.toFixed(2), '%', 'good'),
      statCard('预测改善', `-${t.cvDropPctPoints.toFixed(2)}`, '个百分点', 'accent'),
      measuredAfter
        ? statCard('应用后实测 CV', measuredAfter.cvPct.toFixed(2), '%', measuredAfter.cvPct <= t.predicted.cvPct + 0.3 ? 'good' : 'warn')
        : statCard('预测相对下降', `${t.cvDropRelativePct.toFixed(0)}`, '%', 'good'),
    );
    tuneHost.appendChild(kpi);
    if (measuredAfter) {
      tuneHost.appendChild(h('div', { class: 'info-box mt-12' },
        `已应用建议并完成重新仿真：实测 CV ${measuredAfter.cvPct.toFixed(2)}%（预测 ${t.predicted.cvPct.toFixed(2)}%，模型确定性一致）。应用前曲线已存为基线，请到「厚度分析」查看前后对比，或到「工艺卡」导出。`));
    }

    // 分区建议表
    const tc = card({ title: '分区调整明细', subtitle: 'Δ 为相对当前设定；也可逐区应用' });
    const wrap = h('div', { class: 'table-wrap' });
    const tableEl = h('table', { class: 'data-table' });
    tableEl.innerHTML = `
      <thead><tr>
        <th>分区</th><th>当前偏差</th><th>预测偏差</th><th>风量 m³/h</th><th>风温 ℃</th><th>调整依据</th><th></th>
      </tr></thead>`;
    const tbody = h('tbody', {});
    for (const zs of t.zones) {
      const z = zs.zone;
      const row = h('tr', {});
      row.appendChild(h('td', { style: { fontFamily: 'var(--mono)', fontWeight: 800, color: 'var(--accent)' } }, `Z${z + 1}`));
      row.appendChild(h('td', { class: 'num' }, `${zs.beforeDeviationPct >= 0 ? '+' : ''}${zs.beforeDeviationPct.toFixed(1)}%`));
      const predCell = h('td', { class: 'num' }, `${zs.predictedDeviationPct >= 0 ? '+' : ''}${zs.predictedDeviationPct.toFixed(1)}%`);
      predCell.style.color = Math.abs(zs.predictedDeviationPct) < Math.abs(zs.beforeDeviationPct) ? 'var(--good)' : 'var(--fg)';
      row.appendChild(predCell);
      row.appendChild(h('td', { class: 'num' },
        h('div', {}, `${zs.suggestedFlow}`),
        h('div', { class: 'small', html: deltaHtml(zs.flowDelta, '') })));
      row.appendChild(h('td', { class: 'num' },
        h('div', {}, `${zs.suggestedTempC.toFixed(1)}`),
        h('div', { class: 'small', html: deltaHtml(zs.tempDeltaC, '℃', 1) })));
      row.appendChild(h('td', { class: 'small muted', style: { minWidth: '240px', maxWidth: '380px' }, title: zs.rationale }, zs.rationale));
      row.appendChild(h('td', { class: 'text-right' },
        btn({ label: '应用本区', size: 'sm', variant: 'primary', onClick: () => store.applySuggestion(z) })));
      tbody.appendChild(row);
    }
    tableEl.appendChild(tbody);
    wrap.appendChild(tableEl);
    tc.body.appendChild(wrap);
    tuneHost.appendChild(tc.root);
  }

  // ---- 初始化 + 订阅 ----
  rebuildZoneControls();
  syncDial();
  updateLive();
  updateZoneDevs();
  renderTunePanel();

  unsubs.push(store.on('recipe', () => {
    if (!store.current) return;
    if (store.current.id !== activeId) {
      activeId = store.current.id;
      heightSl.setValue(store.current.air.heightMm);
      slotSl.setValue(store.current.air.slotMm);
      rebuildZoneControls();
      syncDial();
      updateLive();
      updateZoneDevs();
    }
  }));
  unsubs.push(store.on('result', () => {
    updateLive();
    updateZoneDevs();
    if (store.tune) renderTunePanel();
  }));
  unsubs.push(store.on('tune', () => renderTunePanel()));
  unsubs.push(store.on('tune-applied', () => {
    rebuildZoneControls();
    syncDial();
    updateZoneDevs();
  }));

  return () => {
    unsubs.forEach((u) => u());
    dial.destroy();
  };
}
