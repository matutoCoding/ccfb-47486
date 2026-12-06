// 泡管仿真页：WebGL2 三维泡管 + 工艺参数实时调节 + 冷冻线
import { getEngine } from '../workers/engine.ts';
import { applyAdvice } from '../physics/advisor.ts';
import { recipeProcess } from '../data/seed.ts';
import { getSimController } from './simContext.ts';
import { useStore } from '../store.ts';
import type { Page } from './pages.ts';
import type { AdvisorReport, SimResult } from '../types.ts';
import { devColor, h, round, sliderField, toggleField } from './dom.ts';
import { button, pageHeader, statCard } from './components.ts';
import { BubbleRenderer } from './bubbleRenderer.ts';

export const simPage: Page = {
  id: 'sim',
  render(container) {
    const store = useStore();
    const s = store.getState();
    let renderer: BubbleRenderer | null = null;
    let report: AdvisorReport | null = null;
    let adviseBusy = false;

    const canvas = h('canvas', { class: 'gl-canvas' }) as HTMLCanvasElement;
    const statHost = h('div', { class: 'stat-row' });
    const flhHost = h('div', { class: 'flh-track' });
    const adviseBox = h('div', { class: 'advise-box' });

    function renderStats(r: SimResult): void {
      statHost.replaceChildren(
        statCard('名义膜厚', round(r.nominalThickness, 2), 'μm'),
        statCard('平均膜厚', round(r.avgThickness, 2), 'μm'),
        statCard('平均绝对偏差', round(r.avgAbsDeviation, 2), '%', r.avgAbsDeviation > 3 ? '#e17a6e' : '#7ed491'),
        statCard('实际冷冻线', round(r.avgFlh, 0), 'mm'),
        statCard('牵引线速度', round(r.lineSpeed, 1), 'm/min'),
        statCard('泡管直径', round(r.bubbleRadius * 2, 0), 'mm'),
      );
      // 冷冻线轨道：目标 vs 实际
      const maxZ = 1000;
      const pct = (v: number) => `${Math.min(100, (v / maxZ) * 100)}%`;
      flhHost.replaceChildren(
        h('div', { class: 'flh-label' },
          h('span', { text: '冷冻线高度' }),
          h('strong', { text: `目标 ${round(r.targetFlh, 0)}mm · 实际 ${round(r.avgFlh, 0)}mm · 差 ${round(r.avgFlh - r.targetFlh, 0)}mm` }),
        ),
        h('div', { class: 'flh-bar' },
          h('div', { class: 'flh-target', style: `left:${pct(r.targetFlh)}` }, h('em', { text: '目标' })),
          h('div', { class: 'flh-actual', style: `left:${pct(r.avgFlh)}` }, h('em', { text: '实际' })),
        ),
      );
    }

    async function runAdvise(): Promise<void> {
      if (adviseBusy) return;
      adviseBusy = true;
      adviseBox.replaceChildren(h('div', { class: 'advise-loading', text: '正在计算分区调整建议…' }));
      try {
        report = await getEngine().runAdvise(store.getState());
        renderAdvise();
      } finally {
        adviseBusy = false;
      }
    }

    function renderAdvise(): void {
      if (!report) return;
      const good = report.improvementPct > 0;
      const top = report.suggestions.slice(0, 8);
      adviseBox.replaceChildren(
        h('div', { class: `advise-summary ${good ? 'good' : 'warn'}` },
          h('div', {},
            h('strong', { text: good ? `预测偏差 ${round(report.beforeAvgAbs, 2)}% → ${round(report.afterAvgAbs, 2)}%` : '当前工况已接近最优' }),
            h('span', { text: good ? `预计改善 ${round(report.improvementRelative, 1)}%（共 ${report.suggestions.length} 个分区需调整）` : '无显著改善空间' }),
          ),
          good ? button('一键应用建议', () => {
            store.replace(applyAdvice(store.getState(), report!));
          }, 'primary') : null,
        ),
        ...(report.dieGapNote ? [h('div', { class: 'die-note', text: '⚠ ' + report.dieGapNote })] : []),
        h('div', { class: 'advise-table-wrap' }, h('table', { class: 'data-table' },
          h('thead', {}, h('tr', {},
            h('th', { text: '分区' }), h('th', { text: '当前偏差' }),
            h('th', { text: '当前风量' }), h('th', { text: '建议风量' }),
            h('th', { text: '调整量' }), h('th', { text: '依据' }),
          )),
          h('tbody', {}, ...top.map((sg) => h('tr', {},
            h('td', { text: `${sg.angle}°` }),
            h('td', { text: `${round(sg.deviation, 2)}%`, style: `color:${devColor(sg.deviation, 8)}` }),
            h('td', { text: `${round(sg.currentFlow, 1)}%` }),
            h('td', { text: `${round(sg.suggestedFlow, 1)}%` }),
            h('td', { class: sg.deltaFlow < 0 ? 'delta-neg' : 'delta-pos', text: `${sg.deltaFlow > 0 ? '+' : ''}${round(sg.deltaFlow, 1)}pt` }),
            h('td', { class: 'reason-cell', text: sg.reason }),
          ))),
        )),
      );
    }

    const loadRecipeProcess = button('载入配方典型工艺', () => {
      const rp = recipeProcess(store.getState().activeRecipeId);
      if (rp) {
        store.update((d) => { Object.assign(d.process, rp); });
      }
    });

    container.replaceChildren(
      pageHeader('泡管仿真', '修改吹胀比/牵引比等参数，泡管外形与厚度分布实时变形（Worker 计算，约 0.2 秒内刷新）', loadRecipeProcess, button('生成风环调整建议', () => void runAdvise(), 'primary')),
      h('div', { class: 'sim-layout' },
        h('section', { class: 'panel gl-panel' },
          h('div', { class: 'gl-toolbar' },
            h('span', { class: 'gl-hint', text: '拖拽旋转 · 滚轮缩放 · 颜色=厚度偏差（红厚蓝薄）' }),
            toggleField('周向扰动', s.process.disturbanceOn, (v) => store.update((d) => { d.process.disturbanceOn = v; })),
          ),
          canvas,
          flhHost,
        ),
        h('section', { class: 'panel sim-side' },
          h('h3', { text: '工艺参数' }),
          sliderField('吹胀比 BUR', s.process.bur, (v) => store.update((d) => { d.process.bur = v; }), { min: 1.2, max: 4, step: 0.05, unit: '' }),
          sliderField('牵引比 DDR', s.process.ddr, (v) => store.update((d) => { d.process.ddr = v; }), { min: 5, max: 80, step: 0.5, unit: '' }),
          sliderField('目标冷冻线 FLH', s.process.targetFlh, (v) => store.update((d) => { d.process.targetFlh = v; }), { min: 200, max: 800, step: 10, unit: 'mm' }),
          sliderField('挤出量 Q', s.process.throughput, (v) => store.update((d) => { d.process.throughput = v; }), { min: 15, max: 100, step: 1, unit: 'kg/h' }),
          sliderField('熔体温度', s.process.meltTemp, (v) => store.update((d) => { d.process.meltTemp = v; }), { min: 150, max: 260, step: 1, unit: '℃' }),
          sliderField('环境/进风温度', s.process.ambientTemp, (v) => store.update((d) => { d.process.ambientTemp = v; }), { min: 10, max: 45, step: 1, unit: '℃' }),
          sliderField('扰动幅度', s.process.disturbanceAmplitude, (v) => store.update((d) => { d.process.disturbanceAmplitude = v; }), { min: 0, max: 10, step: 1, unit: '档' }),
          h('h3', { text: '运行指标' }),
          statHost,
        ),
      ),
      h('section', { class: 'panel' }, h('h3', { text: '自动调整建议' }), adviseBox),
    );

    // WebGL 初始化（下一帧确保 canvas 已有布局尺寸）
    requestAnimationFrame(() => {
      try {
        renderer = new BubbleRenderer(canvas);
        const r = getSimController().result;
        if (r) {
          renderer.setResult(r);
          renderStats(r);
        }
      } catch (err) {
        canvas.replaceWith(h('div', { class: 'gl-error', text: `WebGL2 初始化失败：${err instanceof Error ? err.message : String(err)}` }));
      }
    });

    const off = getSimController().onResult((r) => {
      renderer?.setResult(r);
      renderStats(r);
    });
    (container as unknown as { __off?: () => void }).__off = off;
  },
};
