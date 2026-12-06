// 极简 DOM 构建辅助
type AttrValue = string | number | boolean | undefined | EventListener | null;

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, AttrValue> = {},
  ...children: Array<Node | string | null | undefined | false>
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = String(v);
    else if (k === 'text') el.textContent = String(v);
    else if (k === 'style') el.setAttribute('style', String(v));
    else if (k.startsWith('on') && typeof v === 'function') {
      el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    } else if (k === 'value') {
      (el as HTMLInputElement).value = String(v);
    } else {
      el.setAttribute(k, String(v));
    }
  }
  for (const c of children) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function clear(el: HTMLElement): void {
  el.replaceChildren();
}

/** 数字输入框（带单位与步进） */
export function numberField(
  label: string,
  value: number,
  onChange: (v: number) => void,
  opts: { min?: number; max?: number; step?: number; unit?: string } = {},
): HTMLElement {
  const input = h('input', {
    type: 'number',
    value: round(value),
    step: opts.step ?? 0.1,
    ...(opts.min != null ? { min: opts.min } : {}),
    ...(opts.max != null ? { max: opts.max } : {}),
    oninput: () => {
      const v = parseFloat(input.value);
      if (!Number.isNaN(v)) onChange(v);
    },
  }) as HTMLInputElement;
  return h('label', { class: 'field' }, h('span', { text: label }), h('div', { class: 'field-input' }, input, opts.unit ? h('em', { text: opts.unit }) : null));
}

/** 滑块 + 数字联动 */
export function sliderField(
  label: string,
  value: number,
  onChange: (v: number) => void,
  opts: { min: number; max: number; step: number; unit?: string } = { min: 0, max: 100, step: 1 },
): HTMLElement {
  const num = h('input', { type: 'number', value: round(value), step: opts.step, min: opts.min, max: opts.max }) as HTMLInputElement;
  const range = h('input', { type: 'range', value: round(value), step: opts.step, min: opts.min, max: opts.max }) as HTMLInputElement;
  const sync = (v: number) => {
    num.value = String(round(v));
    range.value = String(round(v));
    onChange(v);
  };
  num.addEventListener('input', () => {
    const v = clampNum(parseFloat(num.value), opts.min, opts.max);
    if (!Number.isNaN(v)) sync(v);
  });
  range.addEventListener('input', () => sync(parseFloat(range.value)));
  return h('label', { class: 'field field-slider' },
    h('span', { text: label }),
    h('div', { class: 'slider-row' }, range, h('div', { class: 'num-wrap' }, num, opts.unit ? h('em', { text: opts.unit }) : null)),
  );
}

export function selectField(label: string, value: string, options: Array<{ value: string; text: string }>, onChange: (v: string) => void): HTMLElement {
  const sel = h('select', { onchange: () => onChange(sel.value) },
    ...options.map((o) => h('option', { value: o.value, text: o.text, ...(o.value === value ? { selected: true } : {}) })),
  ) as HTMLSelectElement;
  return h('label', { class: 'field' }, h('span', { text: label }), sel);
}

export function toggleField(label: string, value: boolean, onChange: (v: boolean) => void): HTMLElement {
  const cb = h('input', { type: 'checkbox', ...(value ? { checked: true } : {}), onchange: () => onChange(cb.checked) }) as HTMLInputElement;
  return h('label', { class: 'field field-toggle' }, h('span', { text: label }), h('div', { class: 'switch' }, cb));
}

export function round(v: number, digits = 3): number {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

export function clampNum(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/** 偏差着色：负(薄)→蓝，0→绿，正(厚)→红 */
export function devColor(deviationPct: number, scale = 8): string {
  const t = Math.max(-1, Math.min(1, deviationPct / scale));
  // 蓝 (60,120,220) → 绿 (90,190,120) → 红 (225,80,70)
  const lo = [60, 120, 220];
  const mid = [90, 190, 120];
  const hi = [225, 80, 70];
  const a = t < 0 ? lo : mid;
  const b = t < 0 ? mid : hi;
  const k = Math.abs(t);
  const c = a.map((av, i) => Math.round(av + (b[i] - av) * k));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

export function fmt(v: number, digits = 1): string {
  return v.toFixed(digits);
}
