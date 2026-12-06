// 原料页：原料库维护（熔指/密度）+ 配方配比 + 混合属性
import { blendProperties } from '../physics/blend.ts';
import { useStore } from '../store.ts';
import type { Material } from '../types.ts';
import type { Page } from './pages.ts';
import { h, round, selectField } from './dom.ts';
import { button, pageHeader, statCard } from './components.ts';
import { recipeDescr } from '../data/seed.ts';

export const materialPage: Page = {
  id: 'material',
  render(container) {
    const store = useStore();
    const state = store.getState();

    const recipeSel = selectField(
      '当前配方',
      state.activeRecipeId,
      state.recipes.map((r) => ({ value: r.id, text: r.name })),
      (id) => store.update((d) => {
        d.activeRecipeId = id;
      }),
    );

    const blendBox = h('div', { class: 'blend-box' });
    const ratioBox = h('div', { class: 'ratio-grid' });

    function renderRecipe(): void {
      const s = store.getState();
      const recipe = s.recipes.find((r) => r.id === s.activeRecipeId);
      const blend = blendProperties(recipe, s.materials);
      ratioBox.replaceChildren();
      const matMap = new Map(s.materials.map((m) => [m.id, m]));
      const comps = recipe?.components ?? [];
      for (const comp of comps) {
        const mat = matMap.get(comp.materialId);
        ratioBox.append(h('div', { class: 'ratio-row' },
          h('div', { class: 'ratio-name' },
            h('strong', { text: mat?.name ?? '已删除原料' }),
            h('small', { text: `${mat?.kind ?? ''} · MI ${mat?.mfi ?? '-'} · ρ ${mat?.density ?? '-'}` }),
          ),
          h('div', { class: 'ratio-ctl' },
            (() => {
              const inp = h('input', { type: 'number', min: 0, max: 100, step: 1, value: comp.ratio }) as HTMLInputElement;
              inp.addEventListener('input', () => {
                const v = parseFloat(inp.value);
                if (Number.isNaN(v)) return;
                store.update((d) => {
                  const r = d.recipes.find((x) => x.id === d.activeRecipeId)!;
                  const c = r.components.find((x) => x.materialId === comp.materialId);
                  if (c) c.ratio = v;
                  r.updatedAt = Date.now();
                });
                renderRecipe();
              });
              return h('div', { class: 'ratio-input' }, inp, h('em', { text: '%' }));
            })(),
          ),
        ));
      }
      const sum = comps.reduce((a, c) => a + c.ratio, 0);
      ratioBox.append(h('div', { class: `ratio-sum ${Math.abs(sum - 100) > 0.01 ? 'bad' : 'ok'}` },
        h('span', { text: `配比合计 ${round(sum, 1)}%` }),
        Math.abs(sum - 100) > 0.01 ? h('strong', { text: '须等于 100%' }) : h('strong', { text: '✓ 合格' }),
      ));

      blendBox.replaceChildren(
        statCard('混合密度', round(blend.density, 3), 'g/cm³'),
        statCard('混合熔指', round(blend.mfi, 2), 'g/10min'),
        statCard('凝固温度', round(blend.freezeTemp, 1), '℃'),
        statCard('比热容', round(blend.cp, 0), 'J/(kg·K)'),
      );
    }

    // 原料库表格（可编辑熔指/密度）
    const matTable = h('div', { class: 'table-wrap' }, h('table', { class: 'data-table' },
      h('thead', {}, h('tr', {},
        h('th', { text: '原料' }), h('th', { text: '类型' }),
        h('th', { text: '熔指 MI' }), h('th', { text: '密度' }),
        h('th', { text: '凝固温度' }), h('th', { text: '备注' }),
      )),
      h('tbody', {}, ...state.materials.map((m) => {
        const row = h('tr', {});
        const edit = (key: 'mfi' | 'density' | 'freezeTemp', el: HTMLInputElement) => {
          el.addEventListener('input', () => {
            const v = parseFloat(el.value);
            if (Number.isNaN(v)) return;
            store.update((d) => {
              const t = d.materials.find((x) => x.id === m.id);
              if (t) t[key] = v;
            });
            renderRecipe();
          });
        };
        const mi = h('input', { type: 'number', step: 0.1, value: m.mfi }) as HTMLInputElement;
        const dn = h('input', { type: 'number', step: 0.001, value: m.density }) as HTMLInputElement;
        const ft = h('input', { type: 'number', step: 1, value: m.freezeTemp }) as HTMLInputElement;
        edit('mfi', mi); edit('density', dn); edit('freezeTemp', ft);
        row.append(
          h('td', { text: m.name }), h('td', {}, h('span', { class: `kind-badge k-${m.kind}`, text: m.kind })),
          h('td', {}, mi), h('td', {}, dn), h('td', {}, ft),
          h('td', { class: 'note-cell', text: m.note ?? '' }),
        );
        return row;
      })),
    ));

    const addMat = button('＋ 新增原料', () => {
      const id = `m-${Date.now()}`;
      store.update((d) => {
        d.materials.push({ id, name: '新原料', kind: 'LDPE', mfi: 2, density: 0.92, freezeTemp: 110, cp: 2300 });
      });
      materialPage.render(container);
    }, 'primary');

    container.replaceChildren(
      pageHeader('原料与配方', '维护树脂熔指、密度等物性，按质量配比计算混合物性', recipeSel, addMat),
      h('div', { class: 'grid-2' },
        h('section', { class: 'panel' },
          h('h3', { text: '原料库' }), matTable,
        ),
        h('section', { class: 'panel' },
          h('h3', { text: `配方配比 — ${state.recipes.find((r) => r.id === state.activeRecipeId)?.name ?? ''}` }),
          h('p', { class: 'panel-hint', text: recipeDescr(state.activeRecipeId) }),
          ratioBox,
          h('h3', { class: 'blend-title', text: '混合属性（实时计算）' }),
          blendBox,
        ),
      ),
    );
    renderRecipe();
  },
};
