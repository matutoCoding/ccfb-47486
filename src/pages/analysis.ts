// ============================================================
// 页面 5 · 厚度分析：周向曲线 / 极坐标分布 / 分区统计 / 调整前后对比 / 导出
// ============================================================
import { store } from '../state/store';
import { h, btn, card, statCard, badge } from '../ui/dom';
import { ThicknessChart, PolarChart } from '../ui/charts';
import { exportThicknessCsv, downloadDataUrl } from '../ui/exporter';
import { thicknessGradientCss } from '../core/colormap';
import type { SimResult } from '../core/types';

export function mountAnalysisPage(root: HTMLElement): () => void {
  let activeId = store.current?.id ?? '';
  const unsubs: Array<() => void> = [];

  root.appendChild(h('div', { class: 'page-head' },
    h('div', {},
      h('h1', { class: 'page-title' }, '厚度周向分析', badge('数据来自 Worker 仿真', 'accent')),
      h('p', { class: 'page-desc' }, '曲线按 192 个周向采样点绘制，颜色与 3D 泡管一致；极坐标图外圈色环即周向厚度分布，径向轮廓越圆越均匀。应用风环建议后会自动保留调整前基线，可叠加对比。'),
    ),
    h('div', { class: 'flex gap-8 flex-wrap no-print' },
      btn({ label: '设为对比基准', variant: 'ghost', icon: 'M12 3v18M3 12h18', onClick: () => store.setBaselineFromCurrent() }),
      btn({ label: '清除基准', variant: 'ghost', icon: 'M6 6l12 12M18 6 6 18', onClick: () => store.clearBaseline() }),
      btn({ label: '导出厚度曲线 PNG', variant: 'ghost', icon: 'M12 3v12m0 0 4-4m-4 4-4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2', onClick: exportPng }),
      btn({ label: '导出厚度曲线 CSV', variant: 'primary', icon: 'M12 3v12m0 0 4-4m-4 4-4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2', onClick: () => { if (store.current && store.result) exportThicknessCsv(store.current, store.result); } }),
    ),
  ));

  // ---- 指标条 ----
  const cvCard = statCard('厚度 CV（核心均匀性）', '—', '%', 'accent');
  const meanCard = statCard('平均膜厚', '—', 'μm');
  const stdCard = statCard('周向标准差', '—', 'μm');
  const rangeCard = statCard('极差 / 相对幅度', '—', '');
  const hitCard = statCard('目标 ±10% 达标率', '—', '%', 'good');
  const frostCard = statCard('冷冻线均值 / 标准差', '—', 'mm');
  const strip = h('div', { class: 'grid grid-6 mt-16' }, cvCard, meanCard, stdCard, rangeCard, hitCard, frostCard);
  root.appendChild(strip);

  // ---- 图表区 ----
  const chartLayout = h('div', { class: 'grid mt-16', style: { 'grid-template-columns': 'minmax(0,1.7fr) minmax(300px,1fr)' } });
  root.appendChild(chartLayout);

  const curveCard = card({
    title: '周向厚度曲线（0°~360°）',
    subtitle: '彩色分段=厚度热力色；虚线为调整前基线；悬停查看采样值',
    actions: [h('div', { class: 'compare-legend' },
      h('span', {}, h('i', { style: { background: '#38bdf8' } }), '当前'),
      h('span', {}, h('i', { style: { background: '#94a3b8', backgroundImage: 'linear-gradient(90deg,#94a3b8 60%,transparent 0)', backgroundSize: '8px 3px' } }), '调整前基线'),
    )],
  });
  const curveBox = h('div', { class: 'chart-box' });
  const curveCanvas = h('canvas', { 'aria-label': '周向厚度曲线图' }) as HTMLCanvasElement;
  curveBox.appendChild(curveCanvas);
  curveCard.body.appendChild(curveBox);
  chartLayout.appendChild(curveCard.root);

  const polarCard = card({ title: '极坐标厚度分布', subtitle: '外圈 192 色环 + 径向厚度轮廓 + 8 分区' });
  const polarWrap = h('div', { class: 'polar-wrap' });
  const polarCanvas = h('canvas', { style: { width: '100%', maxWidth: '440px' }, 'aria-label': '极坐标厚度分布图' }) as HTMLCanvasElement;
  polarWrap.appendChild(polarCanvas);
  polarCard.body.appendChild(polarWrap);
  const polarLegend = h('div', { class: 'mt-12' },
    h('div', { class: 'legend-bar' }, h('span', { class: 'small' }, '薄'), h('div', { class: 'legend-gradient', style: { background: thicknessGradientCss('to right') } }), h('span', { class: 'small' }, '厚')),
  );
  polarCard.body.appendChild(polarLegend);
  chartLayout.appendChild(polarCard.root);

  const curveChart = new ThicknessChart(curveCanvas);
  const polarChart = new PolarChart(polarCanvas);

  // ---- 诊断 + 分区表 ----
  const diagHost = h('div', { class: 'mt-16' });
  root.appendChild(diagHost);

  const zoneCard = card({ title: '8 分区统计与执行量对照', subtitle: '偏差为分区平均膜厚相对全局均值；可据此核对风环调整方向' });
  const zoneTableHost = h('div', {});
  zoneCard.body.appendChild(zoneTableHost);
  root.appendChild(zoneCard.root);

  // ---------------- 更新 ----------------
  function setStat(cardEl: HTMLElement, value: string, unit?: string, tone?: string): void {
    const v = cardEl.querySelector('.stat-value') as HTMLElement | null;
    if (!v) return;
    v.innerHTML = '';
    v.appendChild(document.createTextNode(value));
    if (unit) v.appendChild(h('span', { class: 'stat-unit' }, unit));
    if (tone) {
      cardEl.classList.remove('stat-good', 'stat-warn', 'stat-bad', 'stat-accent', 'stat-default');
      cardEl.classList.add(`stat-${tone}`);
    }
  }

  function updateAll(): void {
    const res = store.result;
    if (!res) return;
    const m = res.metrics;
    setStat(cvCard, m.cvPct.toFixed(2), '%', m.cvPct < 2 ? 'good' : m.cvPct < 5 ? 'warn' : 'bad');
    setStat(meanCard, m.meanThicknessUm.toFixed(1), 'μm', 'accent');
    setStat(stdCard, m.stdThicknessUm.toFixed(2), 'μm');
    setStat(rangeCard, `${m.rangeUm.toFixed(1)} / ${m.rangePct.toFixed(1)}`, 'μm / %');
    setStat(hitCard, m.targetHitPct.toFixed(0), '%', m.targetHitPct > 90 ? 'good' : m.targetHitPct > 70 ? 'warn' : 'bad');
    setStat(frostCard, `${m.frostMeanMm.toFixed(0)} / ${m.frostStdMm.toFixed(0)}`, 'mm');

    curveChart.setData(res, store.baseline);
    polarChart.setData(res);
    renderDiag(res);
    renderZoneTable(res);
  }

  function renderDiag(res: SimResult): void {
    diagHost.innerHTML = '';
    const worst = [...res.zones].sort((a, b) => Math.abs(b.deviationPct) - Math.abs(a.deviationPct))[0];
    const thickZones = res.zones.filter((z) => z.deviationPct > 1).map((z) => `Z${z.zone + 1}(+${z.deviationPct.toFixed(1)}%)`);
    const thinZones = res.zones.filter((z) => z.deviationPct < -1).map((z) => `Z${z.zone + 1}(${z.deviationPct.toFixed(1)}%)`);
    const parts: string[] = [];
    if (thickZones.length) parts.push(`偏厚分区：${thickZones.join('、')}（冷却偏强或模隙偏大，应减弱冷却/减小模隙）`);
    if (thinZones.length) parts.push(`偏薄分区：${thinZones.join('、')}（冷却不足或模隙偏小，应增强冷却/增大模隙）`);
    const tone = res.metrics.cvPct < 2 ? 'good' : res.metrics.cvPct < 5 ? 'warn' : 'bad';
    const c = card({ title: '方向诊断', actions: [badge(`最大偏差区 Z${worst.zone + 1}`, tone)] });
    c.body.appendChild(h('div', { class: tone === 'bad' ? 'note-box' : 'info-box' },
      parts.length ? parts.join('；') : '各分区偏差均在 ±1% 以内，周向均匀性良好。',
    ));
    c.body.appendChild(h('div', { class: 'flex gap-8 mt-12 flex-wrap' },
      btn({ label: '前往风环自动调优', variant: 'accent', size: 'sm', onClick: () => { window.location.hash = '#/airring'; } }),
      btn({ label: '前往口模调整', variant: 'ghost', size: 'sm', onClick: () => { window.location.hash = '#/die'; } }),
    ));
    diagHost.appendChild(c.root);
  }

  function renderZoneTable(res: SimResult): void {
    zoneTableHost.innerHTML = '';
    const headers = ['分区', '中心角', '均厚 μm', '偏差', '标准差', '冷冻线 mm', '冷却指数', '模隙偏差 mm', '风量 m³/h', '风温 ℃', '偏差条'];
    const rows = res.zones.map((z) => {
      const d = z.deviationPct;
      const tone = Math.abs(d) < 1 ? 'var(--good)' : d > 0 ? 'var(--bad)' : 'var(--accent-2)';
      // 发散偏差条：中心为 0，半轨满刻度 ±5%
      const w = Math.min(50, Math.abs(d) * 10);
      const fillLeft = d >= 0 ? '50%' : `${50 - w}%`;
      return [
        h('span', { style: { fontFamily: 'var(--mono)', fontWeight: 800, color: 'var(--accent)' } }, `Z${z.zone + 1}`),
        `${z.centerDeg.toFixed(0)}°`,
        h('span', { class: 'num' }, z.meanThicknessUm.toFixed(1)),
        h('span', { class: 'num', style: { color: tone, fontWeight: 800 } }, `${d >= 0 ? '+' : ''}${d.toFixed(2)}%`),
        h('span', { class: 'num' }, z.stdThicknessUm.toFixed(2)),
        h('span', { class: 'num' }, z.frostHeightMm.toFixed(0)),
        h('span', { class: 'num' }, z.coolingIndex.toFixed(2)),
        h('span', { class: 'num' }, `${z.gapDeltaMm >= 0 ? '+' : ''}${z.gapDeltaMm.toFixed(3)}`),
        h('span', { class: 'num' }, String(z.flow)),
        h('span', { class: 'num' }, z.airTempC.toFixed(1)),
        h('div', { style: { display: 'flex', alignItems: 'center', gap: '6px' } },
          h('div', { style: { flex: '1', height: '10px', background: 'rgba(148,163,184,.12)', borderRadius: '5px', position: 'relative', overflow: 'hidden' } },
            h('i', { style: { position: 'absolute', top: 0, bottom: 0, left: '50%', width: '1px', background: 'rgba(226,232,240,.4)', display: 'block' } }),
            h('i', { style: { position: 'absolute', top: 1, bottom: 1, left: fillLeft, width: `${w}%`, background: tone, borderRadius: '3px', display: 'block', transition: 'all .2s' } }),
          ),
        ),
      ];
    });
    // 用 dom.table 不方便放节点数组里的字符串/节点混合——直接构造
    const tableEl = h('table', { class: 'data-table' });
    const thead = h('thead', {}, h('tr', {}, ...headers.map((x) => h('th', {}, x))));
    const tbody = h('tbody', {}, ...rows.map((r) => h('tr', {}, ...r.map((c) => (typeof c === 'string' ? h('td', { class: 'num' }, c) : h('td', {}, c))))));
    tableEl.appendChild(thead);
    tableEl.appendChild(tbody);
    zoneTableHost.appendChild(h('div', { class: 'table-wrap' }, tableEl));
  }

  function exportPng(): void {
    const url = curveCanvas.toDataURL('image/png');
    const name = store.current?.name ?? 'recipe';
    downloadDataUrl(`厚度曲线_${name.replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 40)}.png`, url);
    store.toast('厚度曲线 PNG 已导出');
  }

  updateAll();

  unsubs.push(store.on('result', () => updateAll()));
  unsubs.push(store.on('baseline', () => {
    curveChart.setData(store.result, store.baseline);
    store.toast(store.baseline ? '已更新对比基线' : '已清除对比基线');
  }));
  unsubs.push(store.on('recipe', () => {
    if (store.current && store.current.id !== activeId) {
      activeId = store.current.id;
      updateAll();
    }
  }));

  return () => {
    unsubs.forEach((u) => u());
    curveChart.destroy();
    polarChart.destroy();
  };
}
