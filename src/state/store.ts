// ============================================================
// 应用全局状态：配方列表 / 当前配方 / 仿真结果 / 调优建议 / 页面路由
// 纯 TS 轻量事件仓库，UI 页面订阅事件后自行更新局部 DOM
// ============================================================

import type { Recipe, SimResult, TuneSuggestion, PageId } from '../core/types';
import { loadRecipes, saveRecipe, deleteRecipe, resetBuiltinRecipes, getKV, setKV, KV_KEYS } from '../core/db';
import { SimWorkerClient } from '../core/workerClient';
import { createCustomRecipe, cloneRecipe, BUILTIN_RECIPES } from '../core/recipes';

export type StoreEvent =
  | 'recipes'        // 配方列表变化
  | 'recipe'         // 当前配方参数被编辑（控件自行刷新）
  | 'sim-pending'    // 已排队/计算中
  | 'result'         // 新仿真结果到达
  | 'sim-error'
  | 'tune'           // 调优建议到达 / 状态变化
  | 'tune-applied'   // 建议已写入配方（滑块需同步）
  | 'baseline'       // 对比基线变化
  | 'page'
  | 'toast';

type Listener = (payload?: unknown) => void;

const SIM_DEBOUNCE_MS = 90;   // 参数改动 → 发起仿真的防抖（保证 <1s 刷新）
const SAVE_DEBOUNCE_MS = 500;

export class Store {
  recipes: Recipe[] = [];
  current: Recipe | null = null;
  result: SimResult | null = null;
  baseline: SimResult | null = null;
  tune: TuneSuggestion | null = null;
  tuneApplied = false;
  simPending = false;
  simError: string | null = null;
  tuneRunning = false;
  tuneError: string | null = null;
  page: PageId = 'bubble';
  toastMsg: string | null = null;
  lastComputeMs = 0;
  worker: SimWorkerClient | null = null;

  private listeners = new Map<StoreEvent, Set<Listener>>();
  private simTimer: ReturnType<typeof setTimeout> | null = null;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private simToken = 0;
  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  private ready = false;

  on(ev: StoreEvent, fn: Listener): () => void {
    if (!this.listeners.has(ev)) this.listeners.set(ev, new Set());
    this.listeners.get(ev)!.add(fn);
    return () => this.listeners.get(ev)?.delete(fn);
  }

  emit(ev: StoreEvent, payload?: unknown): void {
    this.listeners.get(ev)?.forEach((fn) => {
      try {
        fn(payload);
      } catch (e) {
        console.error(`[store] listener for ${ev} failed`, e);
      }
    });
  }

  async init(): Promise<void> {
    this.worker = new SimWorkerClient();
    try {
      this.recipes = await loadRecipes();
    } catch (e) {
      console.error('IndexedDB 加载失败，使用内存内置配方', e);
      this.recipes = structuredClone(BUILTIN_RECIPES);
    }
    const savedId = await getKV<string>(KV_KEYS.CURRENT).catch(() => undefined);
    const preferred = savedId && this.recipes.find((r) => r.id === savedId)
      ? savedId
      : 'r03-air-imbalance'; // 默认进入最能体现调优价值的风环失衡配方
    this.current = this.recipes.find((r) => r.id === preferred) ?? this.recipes[0] ?? structuredClone(BUILTIN_RECIPES[0]);
    this.ready = true;
    this.emit('recipes');
    this.emit('recipe');
    this.runSimulationNow();
    window.addEventListener('beforeunload', () => this.worker?.terminate());
  }

  isReady(): boolean {
    return this.ready;
  }

  // ---------------- 配方选择 / 增删 ----------------

  selectRecipe(id: string): void {
    const r = this.recipes.find((x) => x.id === id);
    if (!r || r.id === this.current?.id) return;
    this.current = r;
    this.tune = null;
    this.tuneApplied = false;
    this.baseline = null;
    this.simError = null;
    setKV(KV_KEYS.CURRENT, id).catch(() => undefined);
    this.emit('recipe');
    this.emit('tune');
    this.emit('baseline');
    this.runSimulationNow();
  }

  newRecipe(): Recipe {
    const r = createCustomRecipe(`自定义配方 ${this.recipes.filter((x) => !x.builtin).length + 1}`);
    this.recipes.push(r);
    this.current = r;
    this.tune = null;
    this.tuneApplied = false;
    this.baseline = null;
    this.persistNow(r);
    setKV(KV_KEYS.CURRENT, r.id).catch(() => undefined);
    this.emit('recipes');
    this.emit('recipe');
    this.emit('tune');
    this.emit('baseline');
    this.runSimulationNow();
    this.toast(`已新建配方「${r.name}」`);
    return r;
  }

  duplicateCurrent(): void {
    if (!this.current) return;
    const copy = cloneRecipe(this.current);
    copy.id = `custom-${Date.now().toString(36)}`;
    copy.name = `${this.current.name} 副本`;
    copy.builtin = false;
    copy.createdAt = Date.now();
    copy.updatedAt = Date.now();
    copy.materials = copy.materials.map((m) => ({ ...m, id: `${copy.id}-mat-${Math.random().toString(36).slice(2, 8)}` }));
    this.recipes.push(copy);
    this.current = copy;
    this.tune = null;
    this.tuneApplied = false;
    this.baseline = null;
    this.persistNow(copy);
    setKV(KV_KEYS.CURRENT, copy.id).catch(() => undefined);
    this.emit('recipes');
    this.emit('recipe');
    this.emit('tune');
    this.emit('baseline');
    this.runSimulationNow();
    this.toast('已复制当前配方');
  }

  async removeCurrent(): Promise<void> {
    if (!this.current) return;
    const r = this.current;
    if (r.builtin) {
      this.toast('内置测试配方不可删除，可使用「恢复内置配方」重置');
      return;
    }
    await deleteRecipe(r.id).catch(() => undefined);
    this.recipes = this.recipes.filter((x) => x.id !== r.id);
    this.current = this.recipes[0] ?? null;
    this.tune = null;
    this.baseline = null;
    if (this.current) {
      setKV(KV_KEYS.CURRENT, this.current.id).catch(() => undefined);
      this.runSimulationNow();
    }
    this.emit('recipes');
    this.emit('recipe');
    this.emit('tune');
    this.emit('baseline');
    this.toast(`已删除配方「${r.name}」`);
  }

  async restoreBuiltins(): Promise<void> {
    await resetBuiltinRecipes();
    this.recipes = await loadRecipes();
    const keep = this.current?.id;
    this.current = this.recipes.find((r) => r.id === keep) ?? this.recipes[0];
    this.tune = null;
    this.baseline = null;
    this.emit('recipes');
    this.emit('recipe');
    this.emit('tune');
    this.emit('baseline');
    this.runSimulationNow();
    this.toast('已恢复 8 个内置测试配方的初始参数');
  }

  // ---------------- 参数编辑 → 防抖仿真 + 持久化 ----------------

  /** 任何参数编辑都走这里：标记更新时间、防抖保存、防抖仿真 */
  touch(): void {
    if (!this.current) return;
    this.current.updatedAt = Date.now();
    this.scheduleSave();
    this.scheduleSimulation();
    this.emit('recipe');
  }

  /** 直接修改当前配方（在控件事件里使用），随后统一 touch */
  mutate(fn: (r: Recipe) => void): void {
    if (!this.current) return;
    fn(this.current);
    this.touch();
  }

  private scheduleSave(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      if (this.current) this.persistNow(this.current);
    }, SAVE_DEBOUNCE_MS);
  }

  persistNow(r: Recipe): void {
    saveRecipe(r).catch((e) => console.error('配方保存失败', e));
  }

  private scheduleSimulation(): void {
    if (this.simTimer) clearTimeout(this.simTimer);
    this.simPending = true;
    this.emit('sim-pending');
    this.simTimer = setTimeout(() => this.runSimulationNow(), SIM_DEBOUNCE_MS);
  }

  /** 立即发起一次仿真（选择配方 / 应用建议 / 初始化） */
  runSimulationNow(): void {
    if (!this.current || !this.worker) return;
    if (this.simTimer) {
      clearTimeout(this.simTimer);
      this.simTimer = null;
    }
    const token = ++this.simToken;
    this.simPending = true;
    this.simError = null;
    this.emit('sim-pending');
    const recipeSnapshot = structuredClone(this.current);
    this.worker
      .simulate(recipeSnapshot)
      .then((res) => {
        if (token !== this.simToken) return; // 已有更新的参数请求
        this.result = res;
        this.lastComputeMs = res.computeMs;
        this.simPending = false;
        this.simError = null;
        this.emit('result', res);
      })
      .catch((e: Error) => {
        if (token !== this.simToken) return;
        this.simPending = false;
        this.simError = e.message;
        this.emit('sim-error', e.message);
        this.toast(`仿真失败：${e.message}`);
      });
  }

  // ---------------- 自动调优 ----------------

  async runTune(): Promise<void> {
    if (!this.current || !this.worker || this.tuneRunning) return;
    this.tuneRunning = true;
    this.tuneError = null;
    this.emit('tune');
    try {
      const suggestion = await this.worker.tune(structuredClone(this.current));
      this.tune = suggestion;
      this.tuneApplied = false;
      this.tuneRunning = false;
      this.emit('tune', suggestion);
      this.toast(`调优完成：CV ${suggestion.before.cvPct.toFixed(2)}% → 预测 ${suggestion.predicted.cvPct.toFixed(2)}%`);
    } catch (e) {
      this.tuneRunning = false;
      this.tuneError = e instanceof Error ? e.message : String(e);
      this.emit('tune');
      this.toast('自动调优失败，请查看控制台');
    }
  }

  /** 应用建议：zone 为 null 应用全部；否则只应用单个分区 */
  applySuggestion(zone: number | null = null): void {
    if (!this.current || !this.tune) return;
    // 应用前把当前结果存为对比基线（厚度分析页 before/after 曲线）
    if (this.result) this.baseline = this.result;
    const air = this.current.air;
    if (zone === null) {
      this.current.air = structuredClone(this.tune.suggestedAir);
    } else {
      const zs = this.tune.zones[zone];
      if (zs) {
        air.zoneFlow[zone] = zs.suggestedFlow;
        air.zoneTempC[zone] = zs.suggestedTempC;
      }
    }
    this.tuneApplied = true;
    this.current.updatedAt = Date.now();
    this.persistNow(this.current);
    this.emit('baseline');
    this.touch(); // 触发防抖仿真 + recipe 事件
    this.emit('tune-applied', zone);
    this.toast(zone === null ? '已应用全部风环建议，正在重新仿真…' : `已应用 ${zone + 1} 号分区建议`);
  }

  setBaselineFromCurrent(): void {
    if (!this.result) return;
    this.baseline = this.result;
    this.emit('baseline');
    this.toast('已将当前厚度曲线设为对比基准');
  }

  clearBaseline(): void {
    this.baseline = null;
    this.emit('baseline');
  }

  // ---------------- 路由 / 提示 ----------------

  setPage(p: PageId): void {
    if (this.page === p) return;
    this.page = p;
    this.emit('page', p);
  }

  toast(msg: string): void {
    this.toastMsg = msg;
    this.emit('toast', msg);
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      this.toastMsg = null;
      this.emit('toast', null);
    }, 3200);
  }
}

/** 应用级单例 */
export const store = new Store();
