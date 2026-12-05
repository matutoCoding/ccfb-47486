// ============================================================
// 页面 6 · 工艺卡：汇总预览 + 导出可打印 HTML（内嵌厚度曲线）+ 打印
// ============================================================
import { store } from '../state/store';
import { h, btn, card, badge } from '../ui/dom';
import { exportProcessCard, printProcessCard } from '../ui/exporter';

export function mountCardPage(root: HTMLElement): () => void {
  let activeId = store.current?.id ?? '';
  const unsubs: Array<() => void> = [];

  root.appendChild(h('div', { class: 'page-head no-print' },
    h('div', {},
      h('h1', { class: 'page-title' }, '工艺卡', badge('可导出 / 可打印', 'good')),
      h('p', { class: 'page-desc' }, '汇总原料配比、口模与风环 8 分区设定、工艺参数、仿真质量指标与风环调优建议。导出的 HTML 工艺卡为自包含文件（内嵌厚度曲线图），可直接存档或用浏览器打印为 PDF 下发车间。'),
    ),
    h('div', { class: 'flex gap-8 flex-wrap' },
      btn({
        label: '打印 / 另存 PDF', variant: 'ghost', icon: 'M6 9V3h12v6M6 18H4a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2M6 14h12v7H6z',
        onClick: () => printProcessCard(store.current!, store.result, store.tune),
      }),
      btn({
        label: '导出工艺卡 HTML', variant: 'primary', icon: 'M12 3v12m0 0 4-4m-4 4-4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2',
        onClick: () => {
          if (store.current) {
            exportProcessCard(store.current, store.result, store.tune);
            store.toast('工艺卡 HTML 已导出（含厚度曲线）');
          }
        },
      }),
    ),
  ));

  const previewHost = h('div', {});
  root.appendChild(previewHost);

  function kvTable(rows: Array<[string, string]>): HTMLElement {
    return h('table', {},
      h('tbody', {}, ...rows.map(([k, v]) => h('tr', {}, h('th', { style: { width: '42%', background: '#f1f5f9' } }, k), h('td', {}, v)))));
  }

  function renderPreview(): void {
    previewHost.innerHTML = '';
    const r = store.current;
    const res = store.result;
    const t = store.tune;
    if (!r) return;
    const m = res?.metrics;

    const cp = h('div', { class: 'card-preview' });
    cp.appendChild(h('h1', {}, '吹膜生产线工艺卡'));
    cp.appendChild(h('div', { class: 'cp-meta' },
      `配方：${r.name}　｜　编号：${r.id}　｜　更新：${new Date(r.updatedAt).toLocaleString('zh-CN')}　｜　仿真模型 v${res?.modelVersion ?? 3}`));
    cp.appendChild(h('div', { class: 'note-box', style: { background: '#fffbeb', color: '#78350f', borderColor: '#fcd34d' } }, r.note ?? ''));

    // KPI
    if (m) {
      const kpis: Array<[string, string]> = [
        ['平均膜厚', `${m.meanThicknessUm.toFixed(1)} μm`],
        ['厚度 CV', `${m.cvPct.toFixed(2)} %`],
        ['极差', `${m.rangePct.toFixed(1)} %`],
        ['达标率 ±10%', `${m.targetHitPct.toFixed(0)} %`],
        ['冷冻线均值', `${m.frostMeanMm.toFixed(0)} mm`],
        ['冷冻线标准差', `${m.frostStdMm.toFixed(0)} mm`],
        ['出线速度', `${m.dieExitSpeedMpm.toFixed(2)} m/min`],
        ['牵引速度', `${m.takeupSpeedMpm.toFixed(1)} m/min`],
        ['混合密度', `${m.blendDensity.toFixed(3)}`],
        ['加权熔指', `${m.blendMfr.toFixed(2)}`],
      ];
      cp.appendChild(h('h2', {}, '一、仿真质量指标'));
      cp.appendChild(h('div', { class: 'cp-kpi' }, ...kpis.map(([k, v]) => h('div', {}, h('div', { class: 'k' }, k), h('div', { class: 'v' }, v)))));
    }

    // 原料 + 工艺
    cp.appendChild(h('h2', {}, '二、原料配比与工艺参数'));
    const grid2 = h('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '18px' } });
    const matTable = h('table', {},
      h('thead', {}, h('tr', {}, ...['原料', '类别', '熔指', '密度', '配比'].map((x) => h('th', {}, x)))),
      h('tbody', {}, ...r.materials.map((mm) => h('tr', {},
        h('td', {}, mm.name), h('td', {}, mm.grade ?? '-'),
        h('td', { style: { fontFamily: 'var(--mono)' } }, String(mm.mfr)),
        h('td', { style: { fontFamily: 'var(--mono)' } }, mm.density.toFixed(3)),
        h('td', { style: { fontFamily: 'var(--mono)' } }, `${mm.ratio}%`)))));
    grid2.appendChild(matTable);
    grid2.appendChild(kvTable([
      ['口模直径', `${r.die.diameterMm} mm`],
      ['公称模隙', `${r.die.gapMm} mm`],
      ['风环高度 / 环缝', `${r.air.heightMm} mm / ${r.air.slotMm} mm`],
      ['吹胀比 BUR', r.process.bur.toFixed(2)],
      ['牵引比 TUR', r.process.tur.toFixed(2)],
      ['挤出产量', `${r.process.throughputKgh} kg/h`],
      ['熔体 / 环境温度', `${r.process.meltTempC} / ${r.process.ambientC} ℃`],
      ['夹辊高度', `${r.process.nipHeightMm} mm`],
      ['目标膜厚', `${r.process.targetThicknessUm} μm`],
    ]));
    cp.appendChild(grid2);

    // 分区表
    cp.appendChild(h('h2', {}, '三、口模 / 风环 8 分区与厚度响应'));
    const zoneTable = h('table', {},
      h('thead', {}, h('tr', {}, ...['分区', '角', 'Δ模隙 mm', '风量', '风温', '均厚 μm', '偏差', '冷冻线 mm', '建议 Δ风/Δ温'].map((x) => h('th', {}, x)))),
      h('tbody', {}, ...Array.from({ length: 8 }, (_, z) => {
        const zs = res?.zones[z];
        const sug = t?.zones[z];
        return h('tr', {},
          h('td', { style: { fontWeight: 700 } }, `Z${z + 1}`),
          h('td', {}, `${((z + 0.5) * 45).toFixed(0)}°`),
          h('td', { style: { fontFamily: 'var(--mono)' } }, `${r.die.zoneGapDeltaMm[z] >= 0 ? '+' : ''}${r.die.zoneGapDeltaMm[z].toFixed(2)}`),
          h('td', { style: { fontFamily: 'var(--mono)' } }, String(r.air.zoneFlow[z])),
          h('td', { style: { fontFamily: 'var(--mono)' } }, r.air.zoneTempC[z].toFixed(1)),
          h('td', { style: { fontFamily: 'var(--mono)' } }, zs ? zs.meanThicknessUm.toFixed(1) : '—'),
          h('td', { style: { fontFamily: 'var(--mono)', color: zs ? (Math.abs(zs.deviationPct) < 1 ? '#059669' : zs.deviationPct > 0 ? '#dc2626' : '#0284c7') : undefined, fontWeight: 700 } },
            zs ? `${zs.deviationPct >= 0 ? '+' : ''}${zs.deviationPct.toFixed(1)}%` : '—'),
          h('td', { style: { fontFamily: 'var(--mono)' } }, zs ? zs.frostHeightMm.toFixed(0) : '—'),
          h('td', { style: { fontSize: '11px' } }, sug ? `${sug.flowDelta >= 0 ? '+' : ''}${sug.flowDelta} / ${sug.tempDeltaC >= 0 ? '+' : ''}${sug.tempDeltaC.toFixed(1)}℃` : '—'),
        );
      })));
    cp.appendChild(zoneTable);

    // 调优结论
    cp.appendChild(h('h2', {}, '四、风环自动调优结论'));
    if (t) {
      cp.appendChild(h('div', { class: 'summary', style: { background: '#ecfeff', border: '1px solid #67e8f9', borderRadius: '8px', padding: '10px 14px', fontSize: '13px', lineHeight: 1.7, color: '#0c4a6e' } }, t.summary));
      cp.appendChild(h('table', { style: { marginTop: '10px' } },
        h('thead', {}, h('tr', {}, ...['分区', '当前偏差', '预测偏差', '建议风量', '建议风温', '依据'].map((x) => h('th', {}, x)))),
        h('tbody', {}, ...t.zones.map((z) => h('tr', {},
          h('td', { style: { fontWeight: 700 } }, `Z${z.zone + 1}`),
          h('td', { style: { fontFamily: 'var(--mono)' } }, `${z.beforeDeviationPct >= 0 ? '+' : ''}${z.beforeDeviationPct.toFixed(1)}%`),
          h('td', { style: { fontFamily: 'var(--mono)' } }, `${z.predictedDeviationPct >= 0 ? '+' : ''}${z.predictedDeviationPct.toFixed(1)}%`),
          h('td', { style: { fontFamily: 'var(--mono)' } }, `${z.suggestedFlow} (Δ${z.flowDelta >= 0 ? '+' : ''}${z.flowDelta})`),
          h('td', { style: { fontFamily: 'var(--mono)' } }, `${z.suggestedTempC.toFixed(1)} (Δ${z.tempDeltaC >= 0 ? '+' : ''}${z.tempDeltaC.toFixed(1)})`),
          h('td', { style: { fontSize: '11px', color: '#334155', minWidth: '220px' }, title: z.rationale }, z.rationale),
        )))));
    } else {
      cp.appendChild(h('div', { class: 'muted', style: { fontSize: '13px' } }, '尚未生成调优建议。请在「风环」页点击「自动建议分区调整量」，建议与预测 CV 会自动写入本工艺卡。'));
    }

    cp.appendChild(h('div', { style: { marginTop: '26px', display: 'flex', justifyContent: 'space-between', fontSize: '13px', color: '#334155' } },
      h('span', {}, '工艺员：____________'), h('span', {}, '班长：____________'), h('span', {}, '日期：____________')));
    cp.appendChild(h('div', { style: { marginTop: '18px', fontSize: '11px', color: '#94a3b8', textAlign: 'center', borderTop: '1px solid #e2e8f0', paddingTop: '10px' } },
      '本工艺卡由「吹膜泡管厚度与冷却仿真系统」生成，仿真结果用于工艺调机参考，实际生产以在线测厚与现场试样为准。导出的 HTML 文件内嵌周向厚度曲线图。'));

    previewHost.appendChild(cp);

    // 预览下方提示卡
    const tip = card({ title: '导出说明' });
    tip.body.appendChild(h('div', { class: 'info-box' },
      '· 「导出工艺卡 HTML」下载自包含文件，含全部表格与厚度曲线 PNG，可存档/微信发送/浏览器打开后打印为 PDF；\n· 「打印 / 另存 PDF」直接打开打印视图；\n· 厚度曲线原始数据请到「厚度分析」导出 CSV（含 192 采样点与 8 分区汇总）。'));
    previewHost.appendChild(h('div', { class: 'mt-16' }, tip.root));
  }

  renderPreview();

  unsubs.push(store.on('result', () => renderPreview()));
  unsubs.push(store.on('tune', () => renderPreview()));
  unsubs.push(store.on('recipe', () => {
    if (store.current && store.current.id !== activeId) {
      activeId = store.current.id;
      renderPreview();
    }
  }));

  return () => {
    unsubs.forEach((u) => u());
  };
}
