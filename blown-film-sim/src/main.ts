// 应用入口：载入 IndexedDB 存档（无则用种子数据），启动外壳与仿真循环
import { idbLoad } from './db.ts';
import { buildDefaultState } from './data/seed.ts';
import { initStore, useStore } from './store.ts';
import { App } from './ui/app.ts';
import { getSimController } from './ui/simContext.ts';
import './styles.css';

async function bootstrap(): Promise<void> {
  let state;
  try {
    state = (await idbLoad()) ?? buildDefaultState();
    // 轻量迁移：补齐可能缺失的分区数组
    if (!Array.isArray(state.die?.gapZone) || state.die.gapZone.length === 0) {
      state = buildDefaultState();
    }
  } catch (err) {
    console.warn('IndexedDB 读取失败，使用默认数据', err);
    state = buildDefaultState();
  }

  initStore(state);
  const app = new App(
    document.getElementById('nav')!,
    document.getElementById('view')!,
    document.getElementById('sim-status')!,
  );
  app.start();
  getSimController().invalidate();

  // 页面关闭前落盘，避免最后一次防抖保存丢失
  window.addEventListener('beforeunload', () => {
    void useStore().flush();
  });
}

void bootstrap();
