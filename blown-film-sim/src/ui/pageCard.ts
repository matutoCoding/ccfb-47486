// 工艺卡页：完整工艺快照，支持打印 / 导出 JSON
import { blendProperties } from '../physics/blend.ts';
import { getSimController } from './simContext.ts';
import { useStore } from '../store.ts';
import type { Page } from './pages.ts';
import type { SimResult } from '../types.ts';
import { h, round } from './dom.ts';
import { button, pageHeader } from './components.ts';
import { thicknessToCsv } from './pageThickness.ts';

function kv(label: string, value: string | number, unit?: string): HTMLElement {
  return h('div', { class: 'kv' },
    h('span', { class: 'kv-label', text: label }),
    h('span', { class: 'kv-value', text: `${value}${unit ? ' ' + unit : ''}` }),
  );
}

export const cardPage: Page = {
  id: 'card',
  render(container) {
    const store = useStore();
    const result: SimResult | null = getSimController().result;

    const printCard = button('打印 / 另存 PDF', () => window.print(), 'primary');
    const exportJson = button('导出工艺卡 JSON', () => {
      const payload = {
        exportedAt: new Date().toISOString(),
        state: store.getState(),
        simulation: result,
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = h('a', { href: url, download: `工艺卡_${Date.now()}.json` }) as HTMLAnchorElement;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
    const exportCsv = button('附：厚度曲线 CSV', () => {
      if (!result) return;
      const blob = new Blob(['﻿' + thicknessToCsv(result)], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = h('a', { href: url, download: `厚度曲线_${Date.now()}.csv` }) as HTMLAnchorElement;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });

    const s = store.getState();
    const recipe = s.recipes.find((r) => r.id === s.activeRecipeId);
    const blend = blendProperties(recipe, s.materials);
    const matMap = new Map(s.materials.map((m) => [m.id, m]));

    const card = h('div', { class: 'process-card', id: 'process-card' },
      h('div', { class: 'card-head' },
        h('h2', { text: '吹膜工艺卡' }),
        h('div', { class: 'card-meta' },
          h('span', { text: `配方：${recipe?.name ?? '未选择'}` }),
          h('span', { text: `导出时间：${new Date().toLocaleString('zh-CN')}` }),
        ),
      ),

      h('section', { class: 'card-section' },
        h('h3', { text: '一、配方与物性' }),
        h('table', { class: 'card-table' },
          h('thead', {}, h('tr', {}, h('th', { text: '原料' }), h('th', { text: '类型' }), h('th', { text: '熔指' }), h('th', { text: '密度' }), h('th', { text: '配比 %' }))),
          h('tbody', {}, ...(recipe?.components ?? []).map((c) => {
            const m = matMap.get(c.materialId);
            return h('tr', {},
              h('td', { text: m?.name ?? '—' }), h('td', { text: m?.kind ?? '—' }),
              h('td', { text: String(m?.mfi ?? '—') }), h('td', { text: String(m?.density ?? '—') }),
              h('td', { text: String(c.ratio) }),
            );
          })),
        ),
        h('div', { class: 'kv-grid' },
          kv('混合密度', round(blend.density, 3), 'g/cm³'),
          kv('混合熔指', round(blend.mfi, 2), 'g/10min'),
          kv('凝固温度', round(blend.freezeTemp, 1), '℃'),
        ),
      ),

      h('section', { class: 'card-section' },
        h('h3', { text: '二、口模与风环' }),
        h('div', { class: 'kv-grid' },
          kv('口模直径', s.die.diameter, 'mm'),
          kv('平均间隙', s.die.gap, 'mm'),
          kv('风环直径', s.air.diameter, 'mm'),
          kv('分区数', s.air.flowZone.length),
          kv('风量范围', `${round(Math.min(...s.air.flowZone), 1)}–${round(Math.max(...s.air.flowZone), 1)}`, '%'),
          kv('风温范围', `${round(Math.min(...s.air.tempZone), 1)}–${round(Math.max(...s.air.tempZone), 1)}`, '℃'),
        ),
      ),

      h('section', { class: 'card-section' },
        h('h3', { text: '三、工艺参数' }),
        h('div', { class: 'kv-grid' },
          kv('吹胀比 BUR', s.process.bur),
          kv('牵引比 DDR', s.process.ddr),
          kv('目标冷冻线', s.process.targetFlh, 'mm'),
          kv('挤出量', s.process.throughput, 'kg/h'),
          kv('熔体温度', s.process.meltTemp, '℃'),
          kv('进风温度', s.process.ambientTemp, '℃'),
        ),
      ),

      result
        ? h('section', { class: 'card-section' },
            h('h3', { text: '四、仿真结果' }),
            h('div', { class: 'kv-grid' },
              kv('名义膜厚', round(result.nominalThickness, 2), 'μm'),
              kv('平均膜厚', round(result.avgThickness, 2), 'μm'),
              kv('厚度范围', `${round(result.minThickness, 1)}–${round(result.maxThickness, 1)}`, 'μm'),
              kv('平均绝对偏差', round(result.avgAbsDeviation, 2), '%'),
              kv('标准差 σ', round(result.sigmaPct, 2), '%'),
              kv('实际冷冻线', round(result.avgFlh, 0), 'mm'),
              kv('牵引线速度', round(result.lineSpeed, 1), 'm/min'),
              kv('泡管直径', round(result.bubbleRadius * 2, 0), 'mm'),
            ),
          )
        : h('p', { class: 'panel-hint', text: '仿真结果尚未生成' }),

      h('div', { class: 'card-foot', text: '本工艺卡由吹膜泡管厚度与冷却仿真系统生成，参数调整后请重新导出。' }),
    );

    container.replaceChildren(
      h('div', { class: 'no-print' }, pageHeader('工艺卡', '汇总配方、口模、风环与仿真结果，可打印存档或导出 JSON/CSV', printCard, exportJson, exportCsv)),
      card,
    );
  },
};
