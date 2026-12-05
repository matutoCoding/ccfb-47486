// ============================================================
// IndexedDB 持久层：配方文档 + 键值设置（当前选中配方等）
// 主线程使用；仿真计算在 Worker，不碰数据库
// ============================================================

import type { Recipe } from './types';
import { BUILTIN_RECIPES } from './recipes';

const DB_NAME = 'blown-film-lab';
const DB_VERSION = 1;
const STORE_RECIPES = 'recipes';
const STORE_KV = 'kv';
const KV_CURRENT = 'currentRecipeId';
const KV_SEEDED = 'builtinsSeededV1';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_RECIPES)) {
        const store = db.createObjectStore(STORE_RECIPES, { keyPath: 'id' });
        store.createIndex('updatedAt', 'updatedAt');
      }
      if (!db.objectStoreNames.contains(STORE_KV)) {
        db.createObjectStore(STORE_KV, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB 打开失败'));
  });
  return dbPromise;
}

function tx<T>(store: string, mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDB().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, mode);
        const req = run(t.objectStore(store));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error('IndexedDB 事务失败'));
      }),
  );
}

export async function seedBuiltinsIfNeeded(): Promise<void> {
  const seeded = await getKV<boolean>(KV_SEEDED);
  const existing = await tx<Recipe[]>(STORE_RECIPES, 'readonly', (s) => s.getAll() as IDBRequest<Recipe[]>);
  if (!seeded || existing.length === 0) {
    await Promise.all(BUILTIN_RECIPES.map((r) => tx(STORE_RECIPES, 'readwrite', (s) => s.put(r))));
    await setKV(KV_SEEDED, true);
  }
}

export async function loadRecipes(): Promise<Recipe[]> {
  await seedBuiltinsIfNeeded();
  const all = await tx<Recipe[]>(STORE_RECIPES, 'readonly', (s) => s.getAll() as IDBRequest<Recipe[]>);
  // 内置配方按定义顺序排前，自定义按更新时间倒序
  const order = new Map(BUILTIN_RECIPES.map((r, i) => [r.id, i]));
  return all.sort((a, b) => {
    const oa = order.has(a.id) ? (order.get(a.id) as number) : 1000;
    const ob = order.has(b.id) ? (order.get(b.id) as number) : 1000;
    if (oa !== ob) return oa - ob;
    return b.updatedAt - a.updatedAt;
  });
}

export async function saveRecipe(recipe: Recipe): Promise<void> {
  await tx(STORE_RECIPES, 'readwrite', (s) => s.put(recipe));
}

export async function deleteRecipe(id: string): Promise<void> {
  await tx(STORE_RECIPES, 'readwrite', (s) => s.delete(id));
}

/** 重新写入 8 个内置配方（不删除用户自建） */
export async function resetBuiltinRecipes(): Promise<void> {
  await Promise.all(BUILTIN_RECIPES.map((r) => tx(STORE_RECIPES, 'readwrite', (s) => s.put(structuredClone(r)))));
  await setKV(KV_SEEDED, true);
}

export async function getKV<T = unknown>(key: string): Promise<T | undefined> {
  try {
    return await tx<T | undefined>(STORE_KV, 'readonly', (s) => s.get(key) as IDBRequest<T | undefined>);
  } catch {
    return undefined;
  }
}

export async function setKV(key: string, value: unknown): Promise<void> {
  await tx(STORE_KV, 'readwrite', (s) => s.put({ key, value }));
}

export const KV_KEYS = { CURRENT: KV_CURRENT };
