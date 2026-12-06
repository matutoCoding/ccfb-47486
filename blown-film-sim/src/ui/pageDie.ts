// 口模页：直径/间隙设定 + 24 分区间隙相对调整
import { GAP_ZONE_MAX, GAP_ZONE_MIN, ZONE_COUNT } from '../constants.ts';
import { useStore } from '../store.ts';
import type { Page } from './pages.ts';
import { h, numberField, round } from './dom.ts';
import { button, pageHeader, statCard, zoneRingEditor } from './components.ts';

export const diePage: Page = {
  id: 'die',
  render(container) {
    const store = useStore();
    const s = store.getState();

    const ringHost = h('div', { class: 'ring-host' });
    function buildRing(): void {
      const st = store.getState();
      ringHost.replaceChildren();
      const editor = zoneRingEditor({
        values: st.die.gapZone,
        min: GAP_ZONE_MIN,
        max: GAP_ZONE_MAX,
        step: 0.01,
        unit: '倍',
        colorFn: (v) => {
          const t = (v - 1) / (GAP_ZONE_MAX - GAP_ZONE_MIN) * 2;
          return t >= 0
            ? `rgb(${Math.round(120 + 120 * t)},${Math.round(170 - 90 * t)},${Math.round(120 - 60 * t)})`
            : `rgb(${Math.round(120 + 40 * t)},${Math.round(150 + 40 * -t)},${Math.round(200 + 40 * t)})`;
        },
        centerLabel: (i) => `间隙 ${round(st.die.gap * st.die.gapZone[i], 3)}mm`,
        onChange: (i, v) => {
          store.update((d) => {
            d.die.gapZone[i] = Math.min(GAP_ZONE_MAX, Math.max(GAP_ZONE_MIN, v));
          });
          buildRing();
        },
      });
      ringHost.append(editor);
    }

    const reset = button('分区复位', () => {
      store.update((d) => { d.die.gapZone = new Array(ZONE_COUNT).fill(1); });
      buildRing();
    });
    const uniform = button('全部 +2%', () => {
      store.update((d) => { d.die.gapZone = d.die.gapZone.map((v) => Math.min(GAP_ZONE_MAX, v + 0.02)); });
      buildRing();
    });

    container.replaceChildren(
      pageHeader('口模参数', '设定口模直径与平均间隙，可对 24 个周向分区单独修正间隙', reset, uniform),
      h('div', { class: 'grid-2' },
        h('section', { class: 'panel' },
          h('h3', { text: '整体参数' }),
          numberField('口模直径 D₀', s.die.diameter, (v) => store.update((d) => { d.die.diameter = v; }), { min: 50, max: 1200, step: 5, unit: 'mm' }),
          numberField('平均口模间隙 g₀', s.die.gap, (v) => store.update((d) => { d.die.gap = Math.max(0.05, v); }), { min: 0.1, max: 3, step: 0.05, unit: 'mm' }),
          h('div', { class: 'stat-row' },
            statCard('口模半径', round(s.die.diameter / 2, 1), 'mm'),
            statCard('间隙/直径比', round(s.die.gap / s.die.diameter, 4), ''),
            statCard('名义膜厚', round((s.die.gap / s.process.ddr) * 1000, 2), 'μm'),
          ),
          h('p', { class: 'panel-hint', text: '分区值为相对平均间隙的倍数（0.80–1.20）。固定方位的厚薄偏差通常源于口模间隙不均，优先在风环页查看诊断建议。' }),
        ),
        h('section', { class: 'panel' },
          h('h3', { text: '24 分区口模间隙' }),
          ringHost,
        ),
      ),
    );
    buildRing();
  },
};
