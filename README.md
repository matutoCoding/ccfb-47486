# 吹膜泡管厚度与冷却仿真系统 · Blown Film Lab

面向包装膜厂吹膜线的浏览器仿真与调机辅助系统：**TypeScript + 手写 WebGL2 泡管成形/厚度着色 + Web Worker 计算 + IndexedDB 工艺持久化**，零运行时第三方依赖（图表、3D、数据库封装全部手写）。

针对现场痛点：换配方后膜厚周向不匀、收卷一边松一边紧、老师傅调风环耗时长。系统把「原料 → 口模分区 → 风环分区冷却 → 泡管成形/冷冻线 → 厚度分布 → 风环自动调优 → 工艺卡导出」做成闭环，**自动建议的调整方向与仿真器严格一致，应用后厚度 CV 必然下降（模型内单调优化 + 独立重算验证）**。

## 六个页面（Hash 路由）

| 路由 | 页面 | 能力 |
|---|---|---|
| `#/materials` | 原料 | 多组分录入熔指 MFR、密度、质量配比；共混密度/对数加权熔指/冻结温度实时汇总；10 种常用牌号库快速添加；配比归一化 |
| `#/die` | 口模 | 直径 Φ120–500mm、公称模隙 0.5–3mm；**8 周向分区模隙偏差**滑块 + 可点击圆盘联动；一键归零 / 模拟模唇偏磨；每区实时显示厚度偏差响应 |
| `#/airring` | 风环 | **8 分区风量（m³/h）与风温（℃）独立可调**、风环高度/环缝；分区圆盘按风量着色；**自动建议分区调整量**（反馈+坐标优化，给出每区 Δ风量/Δ风温、前后偏差、预测 CV），可全部应用或逐区应用 |
| `#/bubble` | 泡管仿真 | 手写 WebGL2 泡管网格 + 厚度/温度/冷却三种顶点着色 + 光照/菲涅尔；口模、法兰、8 区风环、气流线动画、**波浪形冷冻线光环与跟随标签（Hf 高度）**；BUR/TUR 滑块实时变形；轨道相机（拖拽/滚轮/双指/自动旋转/成形区·全景视角） |
| `#/analysis` | 厚度分析 | 192 点周向厚度彩色曲线（悬停读数、目标线、均值线、调整前基线叠加）、极坐标色环+径向轮廓、6 项指标卡、方向诊断、8 分区统计表与发散偏差条；**导出 CSV（192 采样+分区汇总，带 BOM）/ PNG** |
| `#/card` | 工艺卡 | 屏幕预览 + **导出自包含可打印 HTML 工艺卡**（内嵌厚度曲线 PNG、全部参数、分区表、调优建议与签字栏）+ 打印/另存 PDF |

## 核心仿真模型与“方向正确”的保证

模型是可解释的降阶热-成形耦合模型（`src/core/model.ts`，纯函数，Worker 与 Node 自检共用同一份代码）：

1. **质量守恒锚定**：理论平均膜厚 `h̄ = 模隙 g × 1000 / (BUR × TUR)`（μm），全场厚度归一化到该均值，平均膜厚与理论值误差 <2%（自检断言）。
2. **口模分区**：`g(θ) = g0 + 周期余弦插值(Δg_z)`，模隙越大出料越厚。
3. **风环冷却指数**：分区 `C_z = (Q_z/Q_ref)^0.8 · ((T_melt − T_air,z)/(T_melt − 25))`，其中 `Q_ref = 2.4·D_die`；对流速率还随风环环缝、牵引速度、BUR 修正。
4. **冷冻线**：由轴向冷却指数方程求膜温降至结晶温度（按 LDPE/LLDPE/mPE/HDPE/PP/EVA 类别与密度推断）的高度，`Hf(θ) = H_ring + ln(ΔT_melt/ΔT_freeze)/β(θ)`；冷却越强 → Hf 越低，且周向不均匀可见。
5. **厚度-冷却耦合（关键方向约定）**：
   `h(θ) ∝ g(θ)/(BUR·TUR) · exp(α·(C(θ)−1))`，α=0.42。
   物理含义：**冷却越强的分区冷冻线越低、熔体越早固化，周向/轴向拉伸利用不足，局部膜越厚**。因此：
   - 偏厚区 → 减弱冷却（**降风量 / 提风温**）；
   - 偏薄区 → 增强冷却（**加风量 / 降风温**）。
   该符号方向由自检的双向探针锁定（单区 ±30% 风量，该区偏差必须按预期符号移动）。
6. **自动调优器** `tuneAirRing()` 在 Worker 内以真实 `evaluateProfile` 为目标：① 解析灵敏度反馈迭代（主杠杆风量，阻尼限幅、保留最优）；② 风量逐分区坐标下降（步长衰减、单调接受）；③ 风温仅沿该区偏差的纠正方向同向补充。返回建议后**再跑一次完整 `simulate` 得到“实测”CV**，与预测一致；应用建议后主线程触发全新仿真，分析页保留应用前基线做曲线叠加。

> 说明：这是用于工艺理解与调机方向训练的工程仿真，绝对值经量级校准（速度、冷冻线高度、膜厚均在真实 PE 吹膜区间），但不等同于在线实测；正式生产以测厚仪与试样为准。

## 八种内置测试配方

| ID | 场景 | 初始 CV | 调优后 CV |
|---|---|---|---|
| R01 | LDPE+LLDPE 标准工况（基准） | 0.91% | 0.35% |
| R02 | 换料熔指漂移 + 模唇偏磨 + 风环旧设定 | 0.51%（含结构图案） | 0.12% |
| R03 | **风环分区失衡·收卷松紧（核心演示）** | **7.32%** | **0.30%** |
| R04 | LDPE 低熔指 + 低温大风、冷冻线偏低 | 2.98% | 0.20% |
| R05 | HDPE 高熔点高产量 Φ350 | 1.20% | 0.23% |
| R06 | PP/LDPE 高牵引薄规格 23μm | 7.24% | 0.43% |
| R07 | EVA 农膜低熔点宽幅 Φ400/BUR3.0 | 1.66% | 0.39% |
| R08 | 超薄膜 10μm + 口模偏磨 + 风环堵塞（最恶劣） | **10.60%** | **0.26%** |

首启自动播种到 IndexedDB；顶栏可切换/新建/复制/删除自建配方，「恢复内置」可重置 8 个内置配方。

## 技术架构

```
src/
  core/
    types.ts        领域类型 + Worker 消息协议
    recipes.ts      8 个内置配方 + 牌号库 + 配方工厂
    model.ts        仿真引擎（物性/冷却/冷冻线/厚度/网格）+ 自动调优器（纯函数）
    colormap.ts     统一厚度色标（WebGL 顶点色与 Canvas 共用）
    db.ts           IndexedDB 封装（recipes / kv 两个 store，首启播种）
    workerClient.ts Worker Promise 客户端（请求序号）
  workers/
    sim.worker.ts   仿真/调优 Worker 入口
  webgl/
    mat4.ts         手写矩阵（perspective/lookAt/multiply/project）
    geometry.ts     网格法线、圆柱/圆台、环体、圆环片、地面网格
    BubbleRenderer.ts WebGL2 渲染器（着色器/光照/相机/交互/冷冻环/气流）
  ui/
    dom.ts          hyperscript + 滑杆/数字框/卡片/按钮/表格
    charts.ts       手写 Canvas 厚度曲线 + 极坐标图（DPR/ResizeObserver/悬停）
    zoneDial.ts     8 分区圆盘组件
    exporter.ts     CSV/PNG/工艺卡 HTML 导出与打印
  state/store.ts    全局状态、90ms 防抖仿真、过期结果丢弃、自动保存、调优闭环
  pages/            materials / die / airring / bubble / analysis / card
  main.ts           外壳 + Hash 路由 + 顶栏配方选择 + 状态胶囊 + Toast
  styles.css        深色工业控制台主题（响应式）
scripts/
  selftest.ts       Node 模型自检（84 项断言）
  browser-smoke.mjs Puppeteer 端到端冒烟（复用系统 Chrome，SwiftShader WebGL）
```

- **计算在 Worker**：滑杆改动经 90ms 防抖后 `postMessage` 给 Module Worker；主线程用请求 token 丢弃过期结果；Worker 内单次完整仿真（含 97×193 顶点网格）实测 **1–7ms**（Node）/ 浏览器内 2–4ms。
- **刷新性能**：浏览器冒烟实测 BUR 改动到 HUD/画面更新 **约 117–123ms**（含 90ms 防抖），远低于 1 秒要求。
- **持久化**：配方编辑 500ms 防抖写入 IndexedDB，应用建议立即写入；刷新后状态保留（冒烟含 reload 断言）。

## 运行

```bash
npm install        # 仅需 vite + typescript（冒烟另用 puppeteer-core，复用本机 Chrome）
npm run dev        # 开发服务器 http://127.0.0.1:5180
npm run build      # tsc --noEmit + vite build（产物 dist/，Worker 单独打包）
npm run preview    # 预览生产构建
npm run typecheck  # 类型检查
npm run selftest   # 模型自检：8 配方 × 方向探针 × 调优闭环，84 项断言
```

浏览器冒烟（先启动 `npm run dev`，另开终端）：

```bash
npm run smoke      # 自动打开系统 Chrome 跑端到端：截图六页、测延迟、跑调优、应用、刷新持久化
# 或对生产构建：npm run preview -- --port 4180 后
BASE_URL=http://127.0.0.1:4180 node scripts/browser-smoke.mjs
```

> WebGL2 需要现代 Chrome/Edge/Firefox 并启用硬件加速；无头环境可用 SwiftShader（冒烟脚本已带 `--enable-unsafe-swiftshader --use-angle=swiftshader`）。

## 已验证

- `tsc --noEmit` 0 错误；`vite build` 成功（主包 ~99KB gzip 38KB，Worker 13.8KB，无运行时依赖）。
- `npm run selftest`：**84/84 通过**——质量守恒、符号方向双向探针、8 配方调优后 CV 严格下降且与预测一致、R03 两执行量方向自洽（Z4 +248 风量 / Z8 −242 风量）、R08 CV 10.60%→0.26%、耗时预算。
- Puppeteer 端到端冒烟：**0 失败、0 页面错误**——WebGL2 上下文与画布正常、六页截图、BUR 刷新 117ms、风环调优 CV 7.32→0.30% 并应用实测一致、分析图表绘制、CSV 按钮可用、reload 后 IndexedDB 保留建议值。
