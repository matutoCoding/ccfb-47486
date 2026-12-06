// 全局状态仓库：发布订阅 + 防抖持久化到 IndexedDB
import { idbSave } from './db.ts';
import type { AppState } from './types.ts';

type Listener = (state: AppState) => void;

class Store {
  private state: AppState;
  private listeners = new Set<Listener>();
  private saveTimer: ReturnType<typeof setTimeout> | undefined;
  private saveDirty = false;

  constructor(initial: AppState) {
    this.state = initial;
  }

  getState(): AppState {
    return this.state;
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** 以 mutable draft 方式更新，提交后通知并防抖落库 */
  update(mutator: (draft: AppState) => void): AppState {
    const draft = structuredClone(this.state);
    mutator(draft);
    this.state = draft;
    for (const fn of this.listeners) fn(this.state);
    this.scheduleSave();
    return this.state;
  }

  /** 替换整块状态（如载入存档、应用建议） */
  replace(next: AppState): void {
    this.state = structuredClone(next);
    for (const fn of this.listeners) this.listeners.size && fn(this.state);
    this.scheduleSave();
  }

  flush(): Promise<void> {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = undefined;
    }
    this.saveDirty = false;
    return idbSave(this.state);
  }

  private scheduleSave(): void {
    this.saveDirty = true;
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = undefined;
      if (!this.saveDirty) return;
      this.saveDirty = false;
      idbSave(this.state).catch((err) => console.warn('工艺参数保存失败', err));
    }, 400);
  }
}

let store: Store | null = null;

export function initStore(initial: AppState): Store {
  store = new Store(initial);
  return store;
}

export function useStore(): Store {
  if (!store) throw new Error('Store 尚未初始化');
  return store;
}
