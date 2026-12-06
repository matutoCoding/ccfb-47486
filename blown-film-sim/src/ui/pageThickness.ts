// 厚度分析页：周向极坐标 + 厚度曲线 + 统计指标 + CSV 导出
import { getSimController } from './simContext.ts';
import type { Page } from './pages.ts';
import type { SimResult } from '../types.ts';
import { h, round, sliderField } from './dom.ts';
import { button, pageHeader, statCard } from './components.ts';
import { drawPolar, drawThicknessCurve } from './charts.ts';

function downloadText(filename: string, content: string, mime = 'text/csv;charset=utf-8'): void {
  const blob = new Blob(['﻿' + content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: filename }) as HTMLAnchorElement;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function thicknessToCsv(r: SimResult): string {
  const lines = [
    '分区,角度(°),口模间隙(mm),风量(%),风温(℃),冷冻线(mm),膜厚(μm),偏差(%)',
    ...r.zones.map((z) =>
      [z.index + 1, z.angle, round(z.gap, 4), round(z.flow, 2), z.airTemp, round(z.flh, 1), round(z.thickness, 3), round(z.deviation, 3)].join(','),
    ),
    '',
    `名义膜厚(μm),${round(r.nominalThickness, 3)}`,
    `平均膜厚(μm),${round(r.avgThickness, 3)}`,
    `最大膜厚(μm),${round(r.maxThickness, 3)}`,
    `最小膜厚(μm),${round(r.minThickness, 3)}`,
    `平均绝对偏差(%),${round(r.avgAbsDeviation, 3)}`,
    `标准差(%),${round(r.sigmaPct, 3)}`,
    `极差(%),${round(r.rangePct, 3)}`,
    `平均冷冻线(mm),${round(r.avgFlh, 1)}`,
  ];
  return lines.join('\n');
}

export const thicknessPage: Page = {
  id: 'thickness',
  render(container) {
    let result: SimResult | null = getSimController().result;
    let devScale = 8;

    const polarCanvas = h('canvas', { class: 'chart-canvas' }) as HTMLCanvasElement;
    const curveCanvas = h('canvas', { class: 'chart-canvas wide' }) as HTMLCanvasElement;
    const statsHost = h('div', { class: 'stat-row' });
    const tableHost = h('div', { class: 'table-wrap' });

    function drawAll(): void {
      if (!result) return;
      drawPolar(polarCanvas, result, devScale);
      drawThicknessCurve(curveCanvas, result, devScale);
      const r = result;
      statsHost.replaceChildren(
        statCard('名义膜厚', round(r.nominalThickness, 2), 'μm'),
        statCard('平均膜厚', round(r.avgThickness, 2), 'μm'),
        statCard('最大/最小', `${round(r.maxThickness, 1)} / ${round(r.minThickness, 1)}`, 'μm'),
        statCard('平均绝对偏差', round(r.avgAbsDeviation, 2), '%', r.avgAbsDeviation > 3 ? '#e17a6e' : '#7ed491'),
        statCard('标准差 σ', round(r.sigmaPct, 2), '%'),
        statCard('极差', round(r.rangePct, 2), '%'),
      );
      tableHost.replaceChildren(h('table', { class: 'data-table compact' },
        h('thead', {}, h('tr', {},
          h('th', { text: '#' }), h('th', { text: '角度' }), h('th', { text: '风量' }),
          h('th', { text: 'FLH' }), h('th', { text: '膜厚 μm' }), h('th', { text: '偏差' }), h('th', { text: '色带' }),
        )),
        h('tbody', {}, ...r.zones.map((z) => h('tr', {},
          h('td', { text: String(z.index + 1) }),
          h('td', { text: `${z.angle}°` }),
          h('td', { text: `${round(z.flow, 1)}%` }),
          h('td', { text: `${round(z.flh, 0)}` }),
          h('td', { text: round(z.thickness, 2) }),
          h('td', { text: `${round(z.deviation, 2)}%`, style: `color:${h2(z.deviation)}` }),
          h('td', {}, h('span', { class: 'color-chip', style: `background:${h2(z.deviation)}` })),
        ))),
      ));
    }
    const h2 = (dev: number): string => {
      const t = Math.max(-1, Math.min(1, dev / devScale));
      const a = t < 0 ? [60, 120, 220] : [90, 190, 120];
      const b = t < 0 ? [90, 190, 120] : [225, 80, 70];
      const k = Math.abs(t);
      const c = a.map((av, i) => Math.round(av + (b[i] - av) * k));
      return `rgb(${c[0]},${c[1]},${c[2]})`;
    };

    const exportCsv = button('导出厚度曲线 CSV', () => {
      if (result) downloadText(`厚度曲线_${result.inputs.recipeName}_${Date.now()}.csv`, thicknessToCsv(result));
    }, 'primary');

    container.replaceChildren(
      pageHeader('厚度分析', '周向膜厚分布的极坐标视图、直角坐标曲线与 24 分区明细', exportCsv),
      h('section', { class: 'panel' },
        h('div', { class: 'thick-toolbar' },
          sliderField('色带量程（±%）', devScale, (v) => { devScale = v; drawAll(); }, { min: 2, max: 20, step: 1, unit: '%' }),
        ),
        statsHost,
      ),
      h('div', { class: 'grid-2 chart-grid' },
        h('section', { class: 'panel' }, h('h3', { text: '周向厚度极坐标（半径=偏差）' }), polarCanvas),
        h('section', { class: 'panel' }, h('h3', { text: '厚度-角度曲线' }), curveCanvas),
      ),
      h('section', { class: 'panel' }, h('h3', { text: '24 分区明细' }), tableHost),
    );

    requestAnimationFrame(drawAll);
    const ro = new ResizeObserver(() => drawAll());
    ro.observe(container);
    const off = getSimController().onResult((r) => {
      result = r;
      drawAll();
    });
    (container as unknown as { __off?: () => void }).__off = off;
  },
};
