// 风环页：24 分区风量/风温调整，实时显示各分区 FLH 与厚度偏差
import { FLOW_MAX, FLOW_MIN, TEMP_MAX, TEMP_MIN, ZONE_COUNT } from '../constants.ts';
import { getSimController } from './simContext.ts';
import { useStore } from '../store.ts';
import type { Page } from './pages.ts';
import type { SimResult } from '../types.ts';
import { devColor, h, round, sliderField } from './dom.ts';
import { button, pageHeader, statCard, zoneRingEditor } from './components.ts';

type Mode = 'flow' | 'temp';

export const airRingPage: Page = {
  id: 'airring',
  render(container) {
    const store = useStore();
    let mode: Mode = 'flow';
    let result: SimResult | null = getSimController().result;

    const ringHost = h('div', { class: 'ring-host' });
    const infoBox = h('div', { class: 'stat-row' });

    function buildRing(): void {
      const st = store.getState();
      ringHost.replaceChildren();
      const values = mode === 'flow' ? st.air.flowZone : st.air.tempZone;
      const editor = zoneRingEditor({
        values,
        min: mode === 'flow' ? FLOW_MIN : TEMP_MIN,
        max: mode === 'flow' ? FLOW_MAX : TEMP_MAX,
        step: mode === 'flow' ? 1 : 0.5,
        unit: mode === 'flow' ? '%' : '℃',
        colorFn: (v, i) => {
          if (mode === 'flow') {
            // 风量本身用青色梯度；若已有仿真结果，叠加厚度偏差提示
            const dev = result?.zones[i].deviation ?? 0;
            return devColor(dev, 8);
          }
          const t = (v - TEMP_MIN) / (TEMP_MAX - TEMP_MIN);
          return `rgb(${Math.round(90 + 140 * t)},${Math.round(160 - 90 * t)},${Math.round(220 - 160 * t)})`;
        },
        centerLabel: (i) =>
          mode === 'flow'
            ? `风量 ${round(st.air.flowZone[i], 1)}%`
            : `风温 ${round(st.air.tempZone[i], 1)}℃`,
        onChange: (i, v) => {
          store.update((d) => {
            if (mode === 'flow') d.air.flowZone[i] = v;
            else d.air.tempZone[i] = v;
          });
          buildRing();
        },
      });
      ringHost.append(editor);
    }

    function renderInfo(): void {
      const r = result;
      infoBox.replaceChildren(
        statCard('平均冷冻线', round(r?.avgFlh ?? 0, 0), 'mm'),
        statCard('平均绝对偏差', round(r?.avgAbsDeviation ?? 0, 2), '%',
          (r?.avgAbsDeviation ?? 0) > 3 ? '#e17a6e' : '#7ed491'),
        statCard('厚度极差', round(r?.rangePct ?? 0, 2), '%'),
        statCard('σ 标准差', round(r?.sigmaPct ?? 0, 2), '%'),
      );
    }

    const modeFlow = button('风量调整', () => { mode = 'flow'; buildRing(); }, 'primary');
    const modeTemp = button('风温调整', () => { mode = 'temp'; buildRing(); });
    const resetFlow = button('风量均布 100%', () => {
      store.update((d) => { d.air.flowZone = new Array(ZONE_COUNT).fill(100); });
      buildRing();
    });
    const resetTemp = button('风温复位', () => {
      const amb = store.getState().process.ambientTemp;
      store.update((d) => { d.air.tempZone = new Array(ZONE_COUNT).fill(amb); });
      buildRing();
    });

    const globalFlow = sliderField('全局风量增益', 100, (v) => {
      store.update((d) => { d.air.flowZone = d.air.flowZone.map((x) => Math.min(FLOW_MAX, Math.max(FLOW_MIN, x * (v / 100)))); });
      buildRing();
    }, { min: 50, max: 150, step: 5, unit: '%' });

    container.replaceChildren(
      pageHeader('风环分区', '按 24 个周向分区调整风量与风温；扇区颜色直接显示该侧厚度偏差（红厚蓝薄）', modeFlow, modeTemp, resetFlow, resetTemp),
      h('div', { class: 'grid-2' },
        h('section', { class: 'panel' },
          h('h3', { text: '分区环形编辑器' }),
          ringHost,
          h('p', { class: 'panel-hint', text: '点击扇区选择分区，拖动滑块调整。红=偏厚（应关风），蓝=偏薄（应加风）。' }),
        ),
        h('section', { class: 'panel' },
          h('h3', { text: '运行指标' }),
          infoBox,
          h('div', { class: 'global-flow' }, globalFlow),
          h('h3', { text: '分区明细（前 12 区）' }),
          zoneTable(),
        ),
      ),
    );

    function zoneTable(): HTMLElement {
      const r = result;
      const rows = Array.from({ length: 12 }, (_, i) => {
        const z = r?.zones[i];
        return h('tr', {},
          h('td', { text: `${i * 15}°` }),
          h('td', { text: z ? `${round(z.flow, 1)}%` : '-' }),
          h('td', { text: z ? `${round(z.flh, 0)}` : '-' }),
          h('td', {
            text: z ? `${round(z.thickness, 2)}` : '-',
            style: z ? `color:${devColor(z.deviation, 8)}` : '',
          }),
          h('td', { text: z ? `${round(z.deviation, 2)}%` : '-', style: z ? `color:${devColor(z.deviation, 8)}` : '' }),
        );
      });
      return h('div', { class: 'table-wrap small' }, h('table', { class: 'data-table' },
        h('thead', {}, h('tr', {}, h('th', { text: '方位' }), h('th', { text: '风量' }), h('th', { text: 'FLH/mm' }), h('th', { text: '膜厚/μm' }), h('th', { text: '偏差' }))),
        h('tbody', {}, ...rows),
      ));
    }

    buildRing();
    renderInfo();
    const off = getSimController().onResult((r) => {
      result = r;
      renderInfo();
      buildRing();
      // 刷新明细表
      const tableWrap = container.querySelector('.table-wrap');
      if (tableWrap) tableWrap.replaceWith(zoneTable());
    });
    (container as unknown as { __off?: () => void }).__off = off;
  },
};
