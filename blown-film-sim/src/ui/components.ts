// 共享 UI 组件：指标卡、分区环形编辑器、页头
import { ZONE_COUNT } from '../constants.ts';
import { devColor, h, round } from './dom.ts';

export function statCard(label: string, value: string | number, unit?: string, accent?: string): HTMLElement {
  return h('div', { class: 'stat-card' },
    h('div', { class: 'stat-label', text: label }),
    h('div', { class: 'stat-value', style: accent ? `color:${accent}` : '' },
      h('span', { text: value }),
      unit ? h('small', { text: unit }) : null,
    ),
  );
}

export function pageHeader(title: string, desc: string, ...actions: HTMLElement[]): HTMLElement {
  return h('div', { class: 'page-head' },
    h('div', {}, h('h2', { text: title }), h('p', { text: desc })),
    h('div', { class: 'page-actions' }, ...actions),
  );
}

export function button(label: string, onClick: () => void, kind: 'primary' | 'ghost' | 'danger' = 'ghost'): HTMLButtonElement {
  return h('button', { class: `btn btn-${kind}`, text: label, onclick: onClick }) as HTMLButtonElement;
}

/**
 * 24 分区环形编辑器：点击扇区选中，选中后用滑块调该分区。
 * @param values 每区数值
 * @param colorFn 数值→颜色
 * @param onChange (zoneIndex, newValue)
 */
export function zoneRingEditor(opts: {
  values: number[];
  min: number;
  max: number;
  step: number;
  unit: string;
  colorFn: (v: number, i: number) => string;
  onChange: (i: number, v: number) => void;
  centerLabel: (i: number) => string;
}): HTMLElement {
  let selected = 0;
  const size = 260;
  const c = size / 2;
  const rOut = 118;
  const rIn = 78;
  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${size} ${size}`);
  svg.setAttribute('class', 'zone-ring');

  const center = document.createElementNS(svgNS, 'text');
  center.setAttribute('x', String(c));
  center.setAttribute('y', String(c - 4));
  center.setAttribute('class', 'ring-center-main');
  const centerSub = document.createElementNS(svgNS, 'text');
  centerSub.setAttribute('x', String(c));
  centerSub.setAttribute('y', String(c + 16));
  centerSub.setAttribute('class', 'ring-center-sub');

  function polar(r: number, angleDeg: number): [number, number] {
    const a = ((angleDeg - 90) * Math.PI) / 180;
    return [c + r * Math.cos(a), c + r * Math.sin(a)];
  }
  function sectorPath(i: number): string {
    const a0 = (360 / ZONE_COUNT) * i;
    const a1 = (360 / ZONE_COUNT) * (i + 1);
    const [x0, y0] = polar(rOut, a0);
    const [x1, y1] = polar(rOut, a1);
    const [x2, y2] = polar(rIn, a1);
    const [x3, y3] = polar(rIn, a0);
    return `M${x0},${y0} A${rOut},${rOut} 0 0 1 ${x1},${y1} L${x2},${y2} A${rIn},${rIn} 0 0 0 ${x3},${y3} Z`;
  }

  const paths: SVGPathElement[] = [];
  for (let i = 0; i < ZONE_COUNT; i++) {
    const p = document.createElementNS(svgNS, 'path');
    p.setAttribute('d', sectorPath(i));
    p.setAttribute('stroke', 'rgba(10,14,20,0.8)');
    p.setAttribute('stroke-width', '1.5');
    p.style.cursor = 'pointer';
    p.addEventListener('click', () => {
      selected = i;
      refresh();
    });
    svg.appendChild(p);
    paths.push(p);
  }
  svg.appendChild(center);
  svg.appendChild(centerSub);

  const slider = h('input', {
    type: 'range', min: opts.min, max: opts.max, step: opts.step,
    class: 'zone-slider',
  }) as HTMLInputElement;
  const num = h('input', { type: 'number', min: opts.min, max: opts.max, step: opts.step }) as HTMLInputElement;
  slider.addEventListener('input', () => opts.onChange(selected, parseFloat(slider.value)));
  num.addEventListener('input', () => {
    const v = parseFloat(num.value);
    if (!Number.isNaN(v)) opts.onChange(selected, v);
  });

  function refresh(): void {
    opts.values.forEach((v, i) => {
      paths[i].setAttribute('fill', opts.colorFn(v, i));
      paths[i].setAttribute('opacity', i === selected ? '1' : '0.82');
      paths[i].setAttribute('stroke-width', i === selected ? '3' : '1.5');
    });
    const v = opts.values[selected];
    slider.value = String(round(v, 3));
    num.value = String(round(v, 3));
    center.textContent = `${selected * (360 / ZONE_COUNT)}°`;
    centerSub.textContent = opts.centerLabel(selected);
  }

  const wrap = h('div', { class: 'zone-editor' },
    svg,
    h('div', { class: 'zone-edit-row' },
      h('label', { class: 'zone-sel-label', text: `第 ${selected + 1} 区` }),
      slider,
      h('div', { class: 'zone-num-wrap' }, num, h('em', { text: opts.unit })),
    ),
  );
  // 选中序号标签需随刷新更新
  const selLabel = wrap.querySelector('.zone-sel-label') as HTMLElement;
  const origRefresh = refresh;
  const refresh2 = (): void => {
    origRefresh();
    selLabel.textContent = `第 ${selected + 1} 区 · ${selected * (360 / ZONE_COUNT)}°`;
  };
  refresh2();
  // 外部数据变更后重绘
  (wrap as unknown as { rerender: () => void }).rerender = refresh2;
  return wrap;
}

/** 厚度偏差着色器（供各页复用） */
export const thicknessColor = (dev: number, scale = 8): string => devColor(dev, scale);
