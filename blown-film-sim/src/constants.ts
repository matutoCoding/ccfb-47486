// 全局常量

/** 周向分区数（口模 / 风环一致） */
export const ZONE_COUNT = 24;

/** 轴向高度网格步数 */
export const Z_STEPS = 48;

/** 最大计算高度（相对口模出口），mm */
export const Z_MAX = 1200;

/** 风量调整硬限，% */
export const FLOW_MIN = 40;
export const FLOW_MAX = 160;

/** 风温调整硬限，℃ */
export const TEMP_MIN = 10;
export const TEMP_MAX = 80;

/** 口模间隙分区相对值限 */
export const GAP_ZONE_MIN = 0.8;
export const GAP_ZONE_MAX = 1.2;

/** 建议调整时保留的安全系数（防过冲振荡） */
export const ADVICE_GAIN = 0.7;

/** 只对超过该偏差（%）的分区给出调整建议 */
export const ADVICE_DEADBAND = 0.5;

/** IndexedDB 库与对象仓库 */
export const IDB_NAME = 'blown-film-sim-db';
export const IDB_VERSION = 1;
export const STORE_STATE = 'appState';
export const STATE_KEY = 'current';

/** 页面路由 */
export const PAGES = [
  { id: 'material', label: '原料', icon: '原' },
  { id: 'die', label: '口模', icon: '模' },
  { id: 'airring', label: '风环', icon: '风' },
  { id: 'sim', label: '泡管仿真', icon: '泡' },
  { id: 'thickness', label: '厚度分析', icon: '厚' },
  { id: 'card', label: '工艺卡', icon: '卡' },
] as const;

export type PageId = (typeof PAGES)[number]['id'];
