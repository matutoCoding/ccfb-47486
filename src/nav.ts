import type { PageDef } from './core/types';

/** 六个页面的导航定义（内联 SVG path，24×24，stroke 风格） */
export const PAGES: PageDef[] = [
  {
    id: 'materials',
    label: '原料',
    short: '原料',
    icon: 'M9 3h6M10 3v5.5L4.7 17.8A2 2 0 0 0 6.4 21h11.2a2 2 0 0 0 1.7-3.2L14 8.5V3M7.4 15h9.2',
    desc: '录入各组分熔指 MFR、密度与质量配比，自动计算共混密度/加权熔指与冻结温度',
  },
  {
    id: 'die',
    label: '口模',
    short: '口模',
    icon: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 16.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9Z',
    desc: '口模直径、公称模隙与 8 分区模隙偏差，分区磨损/螺栓调整即时反映到厚度场',
  },
  {
    id: 'airring',
    label: '风环',
    short: '风环',
    icon: 'M3 8h10.5a2.5 2.5 0 1 0-2.5-2.5M3 12.5h16a2.5 2.5 0 1 1-2.5 2.5M3 17h7a2 2 0 1 1-2 2',
    desc: '风环 8 分区风量与风温独立可调，一键自动生成分区调整量并预测 CV 改善',
  },
  {
    id: 'bubble',
    label: '泡管仿真',
    short: '泡管',
    icon: 'M12 2.5c3.2 4.6 4.8 8.6 4.8 12.2a4.8 4.8 0 0 1-9.6 0C7.2 11.1 8.8 7.1 12 2.5ZM6.5 21.5h11',
    desc: 'WebGL2 实时泡管成形、厚度/温度着色、冷冻线环与风环气流；改 BUR/TUR 即时变形',
  },
  {
    id: 'analysis',
    label: '厚度分析',
    short: '分析',
    icon: 'M4 20V4M4 20h16M8 16l3-4 3 2.5L19 8',
    desc: '周向厚度曲线、极坐标分布图、分区偏差与 CV 统计，支持调整前后对比与导出',
  },
  {
    id: 'card',
    label: '工艺卡',
    short: '工艺卡',
    icon: 'M6 2.5h8L19.5 8v13.5h-13.5zM14 2.5V8h5.5M9 12.5h6M9 16.5h6',
    desc: '汇总原料/口模/风环/工艺/仿真指标与调优建议，导出可打印工艺卡与厚度曲线',
  },
];

export function pageDef(id: string): PageDef {
  return PAGES.find((p) => p.id === id) ?? PAGES[3];
}
