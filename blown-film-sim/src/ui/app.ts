// 应用外壳：侧边导航、页面路由与生命周期清理
import { PAGES, type PageId } from '../constants.ts';
import { getSimController } from './simContext.ts';
import { h } from './dom.ts';
import type { Page } from './pages.ts';
import { materialPage } from './pageMaterial.ts';
import { diePage } from './pageDie.ts';
import { airRingPage } from './pageAirRing.ts';
import { simPage } from './pageSim.ts';
import { thicknessPage } from './pageThickness.ts';
import { cardPage } from './pageCard.ts';

const PAGE_MAP: Record<PageId, Page> = {
  material: materialPage,
  die: diePage,
  airring: airRingPage,
  sim: simPage,
  thickness: thicknessPage,
  card: cardPage,
};

export class App {
  private current: PageId = 'sim';
  private cleanup: (() => void) | null = null;

  constructor(
    private navHost: HTMLElement,
    private viewHost: HTMLElement,
    private statusHost: HTMLElement,
  ) {}

  start(): void {
    this.renderNav();
    this.navigate('sim');
    getSimController().onStatus((busy, latency) => {
      this.statusHost.textContent = busy
        ? '仿真计算中…'
        : latency != null
          ? `仿真就绪 · 上次计算 ${latency.toFixed(0)}ms · Worker 后台运行`
          : '仿真未启动';
      this.statusHost.classList.toggle('busy', busy);
    });
  }

  private renderNav(): void {
    this.navHost.replaceChildren(
      ...PAGES.map((p) =>
        h('button', {
          class: `nav-item ${p.id === this.current ? 'active' : ''}`,
          'data-page': p.id,
          onclick: () => this.navigate(p.id),
        },
          h('span', { class: 'nav-icon', text: p.icon }),
          h('span', { text: p.label }),
        ),
      ),
    );
  }

  navigate(id: PageId): void {
    // 清理上一页订阅
    this.cleanup?.();
    this.cleanup = null;
    this.current = id;
    this.renderNav();
    this.viewHost.replaceChildren();
    PAGE_MAP[id].render(this.viewHost);
    const off = (this.viewHost as unknown as { __off?: () => void }).__off;
    if (off) this.cleanup = off;
    this.viewHost.scrollTop = 0;
  }
}
