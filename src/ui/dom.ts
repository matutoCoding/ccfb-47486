// ============================================================
// 极简 DOM 构建工具与复用控件（无框架）
// ============================================================

export type Child = Node | string | number | null | undefined | false;
export type Props = Record<string, unknown>;

const SVG_NS = 'http://www.w3.org/2000/svg';

/** 创建元素：h('div', { class: 'x', onClick }, '文本', childNode) */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props?: Props | null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (props) applyProps(node, props);
  appendChildren(node, children);
  return node;
}

/** 创建 SVG 元素（图标用） */
export function svgIcon(pathD: string, size = 20, extra?: Props): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  if (extra) applyProps(svg as unknown as HTMLElement, extra);
  const p = document.createElementNS(SVG_NS, 'path');
  p.setAttribute('d', pathD);
  svg.appendChild(p);
  return svg;
}

function applyProps(node: Element, props: Props): void {
  for (const [key, raw] of Object.entries(props)) {
    if (raw === null || raw === undefined || raw === false) continue;
    if (key === 'class' || key === 'className') {
      node.setAttribute('class', String(raw));
    } else if (key === 'style') {
      if (typeof raw === 'string') node.setAttribute('style', raw);
      else Object.assign((node as HTMLElement).style, raw as Partial<CSSStyleDeclaration>);
    } else if (key === 'dataset') {
      Object.assign((node as HTMLElement).dataset, raw as Record<string, string>);
    } else if (key === 'html') {
      node.innerHTML = String(raw);
    } else if (key.startsWith('on') && typeof raw === 'function') {
      const evt = key.slice(2).toLowerCase();
      node.addEventListener(evt, raw as EventListener);
    } else if (key === 'checked' || key === 'disabled' || key === 'selected' || key === 'autofocus') {
      if (raw === true || raw === 'true') node.setAttribute(key, '');
      (node as unknown as Record<string, unknown>)[key] = Boolean(raw);
    } else if (key === 'value') {
      (node as HTMLInputElement).value = String(raw);
    } else if (key === 'text') {
      node.textContent = String(raw);
    } else if (key in node) {
      try {
        (node as unknown as Record<string, unknown>)[key] = raw;
      } catch {
        node.setAttribute(key, String(raw));
      }
    } else {
      node.setAttribute(key, String(raw));
    }
  }
}

function appendChildren(node: Node, children: Child[]): void {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    node.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
  }
}

export function clearNode(node: HTMLElement): void {
  while (node.firstChild) node.removeChild(node.firstChild);
}

// ------------------------------------------------------------
// 控件
// ------------------------------------------------------------

export interface SliderOpts {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  decimals?: number;
  /** 值变化回调（拖动即时触发） */
  onChange: (v: number) => void;
  /** 自定义显示格式化 */
  format?: (v: number) => string;
  /** 强调色（CSS 变量或色值） */
  accent?: string;
  hint?: string;
  disabled?: boolean;
}

export interface SliderRow {
  root: HTMLElement;
  input: HTMLInputElement;
  badge: HTMLElement;
  setValue: (v: number) => void;
}

/** 带数值徽标的滑杆行 */
export function sliderRow(o: SliderOpts): SliderRow {
  const decimals = o.decimals ?? (o.step && o.step < 1 ? (o.step < 0.1 ? 2 : 1) : 0);
  const fmt = o.format ?? ((v: number) => `${v.toFixed(decimals)}${o.unit ? ` ${o.unit}` : ''}`);
  const badge = h('span', { class: 'slider-badge' }, fmt(o.value));
  const input = h('input', {
    type: 'range',
    min: o.min,
    max: o.max,
    step: o.step ?? 1,
    value: o.value,
    disabled: o.disabled === true,
    'aria-label': o.label,
  }) as HTMLInputElement;
  if (o.accent) input.style.setProperty('--slider-accent', o.accent);
  const paintFill = () => {
    const v = parseFloat(input.value);
    const pct = o.max > o.min ? ((v - o.min) / (o.max - o.min)) * 100 : 0;
    input.style.setProperty('--fill', `${Math.max(0, Math.min(100, pct))}%`);
  };
  paintFill();
  input.addEventListener('input', () => {
    const v = parseFloat(input.value);
    badge.textContent = fmt(v);
    paintFill();
    o.onChange(v);
  });
  const label = h('label', { class: 'slider-label' }, h('span', { class: 'slider-name' }, o.label), badge);
  const root = h('div', { class: 'slider-row' }, label, input);
  if (o.hint) root.appendChild(h('div', { class: 'slider-hint' }, o.hint));
  return {
    root,
    input,
    badge,
    setValue(v: number) {
      input.value = String(v);
      badge.textContent = fmt(v);
      paintFill();
    },
  };
}

export interface NumberFieldOpts {
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  decimals?: number;
  onChange: (v: number) => void;
  disabled?: boolean;
}

/** 数字输入字段 */
export function numberField(o: NumberFieldOpts): { root: HTMLElement; input: HTMLInputElement; setValue: (v: number) => void } {
  const decimals = o.decimals ?? 2;
  const input = h('input', {
    type: 'number',
    class: 'num-input',
    value: o.value,
    min: o.min,
    max: o.max,
    step: o.step ?? 0.01,
    disabled: o.disabled === true,
    'aria-label': o.label,
  }) as HTMLInputElement;
  input.addEventListener('input', () => {
    const v = parseFloat(input.value);
    if (Number.isFinite(v)) o.onChange(v);
  });
  const root = h('div', { class: 'num-field' },
    h('label', { class: 'num-label' }, o.label),
    h('div', { class: 'num-wrap' }, input, o.unit ? h('span', { class: 'num-unit' }, o.unit) : null),
  );
  return {
    root,
    input,
    setValue(v: number) {
      input.value = String(Number(v.toFixed(decimals)));
    },
  };
}

export interface ButtonOpts {
  label: string;
  onClick?: (e: MouseEvent) => void;
  variant?: 'primary' | 'ghost' | 'danger' | 'accent' | 'success';
  icon?: string; // svg path
  size?: 'sm' | 'md';
  disabled?: boolean;
  title?: string;
  type?: 'button' | 'submit';
}

export function btn(o: ButtonOpts): HTMLButtonElement {
  const b = h('button', {
    type: o.type ?? 'button',
    class: `btn btn-${o.variant ?? 'ghost'} btn-${o.size ?? 'md'}`,
    disabled: o.disabled === true,
    title: o.title ?? '',
    onClick: o.onClick,
  }) as HTMLButtonElement;
  if (o.icon) b.appendChild(svgIcon(o.icon, o.size === 'sm' ? 15 : 17));
  b.appendChild(document.createTextNode(o.label));
  return b;
}

/** 卡片容器 */
export function card(opts: {
  title?: string;
  subtitle?: string;
  actions?: Child[];
  class?: string;
  bodyClass?: string;
}): { root: HTMLElement; body: HTMLElement; header: HTMLElement | null } {
  const body = h('div', { class: `card-body ${opts.bodyClass ?? ''}` });
  const root = h('section', { class: `card ${opts.class ?? ''}` }, body);
  let header: HTMLElement | null = null;
  if (opts.title || opts.actions) {
    header = h('header', { class: 'card-header' },
      h('div', { class: 'card-titles' },
        opts.title ? h('h2', { class: 'card-title' }, opts.title) : null,
        opts.subtitle ? h('p', { class: 'card-subtitle' }, opts.subtitle) : null,
      ),
      h('div', { class: 'card-actions' }, ...(opts.actions ?? [])),
    );
    root.insertBefore(header, body);
  }
  return { root, body, header };
}

export function statCard(label: string, value: string, unit?: string, tone: 'default' | 'good' | 'warn' | 'bad' | 'accent' = 'default'): HTMLElement {
  return h('div', { class: `stat-card stat-${tone}` },
    h('div', { class: 'stat-label' }, label),
    h('div', { class: 'stat-value' }, value, unit ? h('span', { class: 'stat-unit' }, unit) : null),
  );
}

export function badge(text: string, tone: 'default' | 'good' | 'warn' | 'bad' | 'accent' = 'default'): HTMLElement {
  return h('span', { class: `badge badge-${tone}` }, text);
}

/** 分段选择器 */
export function segmented<T extends string>(
  options: Array<{ value: T; label: string; icon?: string }>,
  value: T,
  onChange: (v: T) => void,
): HTMLElement {
  const root = h('div', { class: 'segmented', role: 'tablist' });
  for (const o of options) {
    const b = h('button', {
      type: 'button',
      class: `seg-btn ${o.value === value ? 'seg-active' : ''}`,
      onClick: () => onChange(o.value),
    });
    if (o.icon) b.appendChild(svgIcon(o.icon, 15));
    b.appendChild(document.createTextNode(o.label));
    root.appendChild(b);
  }
  return root;
}

/** 表格快捷构造 */
export function table(headers: string[], rows: Child[][], cls = ''): HTMLElement {
  const thead = h('thead', {}, h('tr', {}, ...headers.map((x) => h('th', {}, x))));
  const tbody = h('tbody', {}, ...rows.map((r) => h('tr', {}, ...r.map((c) => h('td', {}, c)))));
  return h('div', { class: `table-wrap ${cls}` }, h('table', { class: 'data-table' }, thead, tbody));
}

/** 空状态提示 */
export function emptyState(text: string, iconPath?: string): HTMLElement {
  return h('div', { class: 'empty-state' },
    iconPath ? svgIcon(iconPath, 40) : null,
    h('p', {}, text),
  );
}
