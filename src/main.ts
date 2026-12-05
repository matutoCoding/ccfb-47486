// ============================================================
// 应用入口：外壳（顶栏 + 六页导航 + Toast）、Hash 路由、全局状态接线
// ============================================================
import './styles.css';
import { store } from './state/store';
import { PAGES } from './nav';
import { h, svgIcon, btn } from './ui/dom';
import type { PageId, SimResult } from './core/types';
import { mountMaterialsPage } from './pages/materials';
import { mountDiePage } from './pages/die';
import { mountAirringPage } from './pages/airring';
import { mountBubblePage } from './pages/bubble';
import { mountAnalysisPage } from './pages/analysis';
import { mountCardPage } from './pages/card';

const PAGE_MOUNTERS: Record<PageId, (root: HTMLElement) => () => void> = {
  materials: mountMaterialsPage,
  die: mountDiePage,
  airring: mountAirringPage,
  bubble: mountBubblePage,
  analysis: mountAnalysisPage,
  card: mountCardPage,
};

const app = document.getElementById('app');
if (!app) throw new Error('#app root not found');
app.innerHTML = '';

// ---------------- 顶栏 ----------------
const brandMark = h('div', { class: 'brand-mark', style: { color: '#7dd3fc' } },
  svgIcon('M12 2.5c3.2 4.6 4.8 8.6 4.8 12.2a4.8 4.8 0 0 1-9.6 0C7.2 11.1 8.8 7.1 12 2.5ZM6.5 21.5h11', 24));
const brand = h('div', { class: 'brand' },
  brandMark,
  h('div', { class: 'brand-text' },
    h('div', { class: 'brand-title' }, '吹膜泡管厚度与冷却仿真系统'),
    h('div', { class: 'brand-sub' }, 'Blown Film Lab · TypeScript + WebGL2 + Web Worker + IndexedDB'),
  ),
);

const recipeSelect = h('select', { class: 'recipe-select', 'aria-label': '选择测试配方或自建配方' }) as HTMLSelectElement;
const restoreBtn = btn({
  label: '恢复内置', size: 'sm', variant: 'ghost',
  icon: 'M3 12a9 9 0 1 0 3-6.7M3 4v5h5',
  title: '把 8 个内置测试配方恢复为初始参数（不影响自建配方）',
  onClick: () => {
    if (window.confirm('将 8 个内置测试配方恢复为初始参数？你对内置配方的修改会被覆盖（自建配方不受影响）。')) {
      void store.restoreBuiltins();
    }
  },
});
const picker = h('div', { class: 'recipe-picker' },
  h('label', { for: 'recipe-select' }, '配方'),
  recipeSelect,
  restoreBtn,
);

const statusDot = h('span', { class: 'status-dot' });
const statusText = h('span', { class: 'status-text' }, '启动中…');
const statusPill = h('div', { class: 'status-pill', title: '仿真在 Web Worker 中运行' }, statusDot, statusText);

const topbar = h('header', { class: 'topbar' },
  brand,
  h('div', { class: 'topbar-spacer' }),
  picker,
  statusPill,
);

// ---------------- 导航 ----------------
const nav = h('nav', { class: 'mainnav', 'aria-label': '页面导航' });
PAGES.forEach((p, i) => {
  const tab = h('a', {
    class: 'nav-tab',
    href: `#/${p.id}`,
    'data-page': p.id,
    title: p.desc,
  },
    svgIcon(p.icon, 18),
    h('span', {}, p.label),
    h('span', { class: 'nav-step' }, String(i + 1).padStart(2, '0')),
  ) as HTMLAnchorElement;
  nav.appendChild(tab);
});

// ---------------- 页面容器 / Toast ----------------
const pageContainer = h('main', { id: 'page-container' });
const toastStack = h('div', { class: 'toast-stack', 'aria-live': 'polite' });

const shell = h('div', { class: 'app-shell' }, topbar, nav, pageContainer, toastStack);
app.appendChild(shell);

// ---------------- 配方选择器接线 ----------------
function populateRecipes(): void {
  const cur = store.current?.id;
  recipeSelect.innerHTML = '';
  for (const r of store.recipes) {
    const opt = h('option', { value: r.id }, `[${r.builtin ? '内置' : '自建'}] ${r.name}`) as HTMLOptionElement;
    recipeSelect.appendChild(opt);
  }
  if (cur) recipeSelect.value = cur;
}
recipeSelect.addEventListener('change', () => store.selectRecipe(recipeSelect.value));
store.on('recipes', populateRecipes);
store.on('recipe', () => {
  if (store.current) recipeSelect.value = store.current.id;
});

// ---------------- 状态胶囊 ----------------
function setStatus(mode: 'busy' | 'ok' | 'err', text: string): void {
  statusDot.className = `status-dot ${mode === 'busy' ? 'busy' : mode === 'err' ? 'err' : ''}`;
  statusText.textContent = text;
}
store.on('sim-pending', () => setStatus('busy', 'Worker 仿真中…'));
store.on('result', (payload) => {
  const res = payload as SimResult | undefined;
  if (res) setStatus('ok', `就绪 · 仿真 ${res.computeMs.toFixed(1)} ms`);
});
store.on('sim-error', (msg) => setStatus('err', `仿真错误：${String(msg).slice(0, 48)}`));
store.on('tune', () => {
  if (store.tuneRunning) setStatus('busy', '风环自动调优中…');
  else if (store.tune) setStatus('ok', `调优完成 · 预测 CV ${store.tune.predicted.cvPct.toFixed(2)}%`);
});

// ---------------- Toast ----------------
store.on('toast', (msg) => {
  if (!msg) return;
  const dot = h('span', { class: 'status-dot', style: { marginTop: '6px', flex: '0 0 auto' } });
  const el = h('div', { class: 'toast' }, dot, h('span', {}, String(msg)));
  toastStack.appendChild(el);
  setTimeout(() => {
    el.style.transition = 'opacity .3s ease, transform .3s ease';
    el.style.opacity = '0';
    el.style.transform = ' translateX(16px)';
    setTimeout(() => el.remove(), 320);
  }, 3000);
});

// ---------------- Hash 路由 ----------------
let cleanupPage: (() => void) | null = null;

function parsePage(): PageId {
  const raw = window.location.hash.replace(/^#\/?/, '').split('?')[0];
  return (PAGES.some((p) => p.id === raw) ? raw : 'bubble') as PageId;
}

function renderRoute(): void {
  const id = parsePage();
  nav.querySelectorAll<HTMLAnchorElement>('.nav-tab').forEach((a) => {
    a.classList.toggle('active', a.dataset.page === id);
  });
  if (cleanupPage) {
    try {
      cleanupPage();
    } catch (e) {
      console.error('页面清理失败', e);
    }
    cleanupPage = null;
  }
  pageContainer.innerHTML = '';
  cleanupPage = PAGE_MOUNTERS[id](pageContainer);
  store.setPage(id);
  window.scrollTo({ top: 0 });
}

window.addEventListener('hashchange', renderRoute);

// ---------------- 启动 ----------------
async function boot(): Promise<void> {
  populateRecipes();
  try {
    await store.init();
  } catch (e) {
    console.error('Store 初始化失败', e);
    setStatus('err', '初始化失败，请刷新');
  }
  populateRecipes();
  if (!window.location.hash) {
    window.history.replaceState(null, '', '#/bubble');
  }
  renderRoute();
}

void boot();
