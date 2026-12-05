// ============================================================
// 浏览器端到端冒烟（puppeteer-core 复用系统 Chrome，SwiftShader WebGL）
// 运行：node scripts/browser-smoke.mjs
// 前置：dev server 已在 http://127.0.0.1:5180 运行
// ============================================================
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SHOT_DIR = path.join(__dirname, '..', 'shots');
mkdirSync(SHOT_DIR, { recursive: true });

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:5180';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const logs = [];
const pageErrors = [];
let failures = 0;
function check(cond, msg) {
  console.log(`${cond ? '  ✓' : '  ✗ FAIL'} ${msg}`);
  if (!cond) failures++;
}

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  defaultViewport: { width: 1680, height: 1050, deviceScaleFactor: 1 },
  args: [
    '--no-sandbox',
    '--disable-first-run',
    '--no-default-browser-check',
    '--enable-unsafe-swiftshader',
    '--use-angle=swiftshader',
    '--ignore-gpu-blocklist',
    '--disable-dev-shm-usage',
  ],
});

try {
  const page = await browser.newPage();
  page.on('console', (msg) => {
    const text = `[${msg.type()}] ${msg.text()}`;
    logs.push(text);
    if (msg.type() === 'error') console.log('  CONSOLE-ERROR:', msg.text().slice(0, 300));
  });
  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
    console.log('  PAGE-ERROR:', err.message.slice(0, 400));
  });

  // ---------- 1. 泡管页 ----------
  console.log('\n■ 打开泡管仿真页');
  await page.goto(`${BASE}/#/bubble`, { waitUntil: 'networkidle2', timeout: 30000 });
  await page.waitForFunction(
    () => {
      const t = document.querySelector('.status-pill .status-text')?.textContent ?? '';
      return t.includes('就绪');
    },
    { timeout: 20000 },
  );
  await sleep(1500); // 等 WebGL 首帧与动画
  const hud = await page.evaluate(() => {
    const chips = [...document.querySelectorAll('.stage-hud .hud-v')].map((e) => e.textContent);
    const canvas = document.querySelector('canvas.stage-canvas');
    const gl = canvas ? canvas.getContext('webgl2') : null;
    return { chips, canvasW: canvas?.width ?? 0, canvasH: canvas?.height ?? 0, hasGL: !!gl };
  });
  console.log('  HUD:', JSON.stringify(hud.chips), 'canvas:', hud.canvasW, 'x', hud.canvasH, 'webgl2:', hud.hasGL);
  check(hud.hasGL, 'WebGL2 上下文创建成功');
  check(hud.canvasW > 100 && hud.canvasH > 100, `画布有尺寸（${hud.canvasW}x${hud.canvasH}）`);
  check(/\d+\.\d+%/.test(hud.chips[2] ?? ''), `HUD 显示 CV（${hud.chips[2]}）`);
  check(!pageErrors.some((e) => /WebGL|Shader|Program|Worker/i.test(e)), '无 WebGL/Worker 致命错误');
  await page.screenshot({ path: path.join(SHOT_DIR, '01-bubble.png') });

  // ---------- 2. 参数刷新延迟（BUR 2.4 → 3.2，R03 D=300 → 直径 720→960） ----------
  console.log('\n■ 测量 BUR 参数改动刷新延迟');
  const latency = await page.evaluate(async () => {
    const slider = [...document.querySelectorAll('input[type=range]')].find((i) => (i.getAttribute('aria-label') ?? '').includes('吹胀比'));
    if (!slider) return { error: 'BUR slider not found' };
    const diam = () => document.querySelectorAll('.stage-hud .hud-v')[0]?.textContent ?? '';
    const before = diam();
    const t0 = performance.now();
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(slider, '3.2');
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    // 轮询 HUD 直径变为 960 mm
    await new Promise((resolve) => {
      const iv = setInterval(() => {
        if (diam().includes('960')) { clearInterval(iv); resolve(); }
      }, 16);
      setTimeout(() => { clearInterval(iv); resolve(); }, 3000);
    });
    return { before, after: diam(), ms: Math.round(performance.now() - t0) };
  });
  console.log('  BUR 刷新:', JSON.stringify(latency));
  check(!latency.error, '找到 BUR 滑块');
  check(latency.after?.includes('960'), `BUR=3.2 后泡管直径实时变为 960mm（${latency.before} → ${latency.after}）`);
  check(latency.ms < 1000, `参数改动到画面/HUD 刷新 < 1s（实测 ${latency.ms}ms，含 90ms 防抖）`);
  await sleep(800);
  await page.screenshot({ path: path.join(SHOT_DIR, '02-bubble-bur32.png') });

  // 恢复 BUR 到 2.4（避免影响后续风环测试的默认状态）
  await page.evaluate(() => {
    const slider = [...document.querySelectorAll('input[type=range]')].find((i) => (i.getAttribute('aria-label') ?? '').includes('吹胀比'));
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(slider, '2.4');
    slider.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await sleep(600);

  // ---------- 3. 风环页 + 自动建议 + 应用 ----------
  console.log('\n■ 风环页：自动建议 → 应用');
  await page.goto(`${BASE}/#/airring`, { waitUntil: 'networkidle2' });
  await page.waitForFunction(() => !!document.querySelector('.grid-zone-controls .zone-control-card'), { timeout: 10000 });
  await sleep(500);
  const cvBefore = await page.evaluate(() => document.querySelector('.grid-4 .stat-card .stat-value')?.textContent ?? '');
  console.log('  风环页当前 CV:', cvBefore);
  await page.screenshot({ path: path.join(SHOT_DIR, '03-air-initial.png') });

  // 点击头部“自动建议分区调整量”
  const tuneClicked = await page.evaluate(() => {
    const btns = [...document.querySelectorAll('button')];
    const b = btns.find((x) => x.textContent?.includes('自动建议分区调整量'));
    if (!b) return false;
    b.click();
    return true;
  });
  check(tuneClicked, '点击「自动建议分区调整量」按钮');

  await page.waitForFunction(
    () => [...document.querySelectorAll('button')].some((b) => b.textContent?.includes('应用全部建议')),
    { timeout: 20000 },
  );
  await sleep(300);
  const tuneKpis = await page.evaluate(() => {
    const cards = [...document.querySelectorAll('.grid-4 .stat-card')].map((c) => c.textContent?.replace(/\s+/g, ' ').trim());
    const rows = document.querySelectorAll('.data-table tbody tr').length;
    const summary = document.querySelector('.tune-banner p')?.textContent ?? '';
    return { cards, rows, summary };
  });
  console.log('  建议 KPI:', JSON.stringify(tuneKpis.cards, null, 0));
  console.log('  分区建议行数:', tuneKpis.rows);
  check(tuneKpis.rows === 8, '建议表包含 8 个分区行');
  check(/CV 由 [\d.]+% 降至 [\d.]+%/.test(tuneKpis.summary), '总结论包含 CV 下降描述');
  const literalHtml = await page.evaluate(() => document.querySelector('.data-table tbody')?.textContent?.includes('<span') ?? false);
  check(!literalHtml, '建议表 Δ 调整量以彩色 HTML 渲染（无字面标签）');
  await page.screenshot({ path: path.join(SHOT_DIR, '04-air-tune.png'), fullPage: true });

  // 应用全部建议
  const applied = await page.evaluate(() => {
    const b = [...document.querySelectorAll('button')].find((x) => x.textContent?.includes('应用全部建议'));
    if (!b) return false;
    b.click();
    return true;
  });
  check(applied, '点击「应用全部建议」');
  await page.waitForFunction(
    () => {
      const cards = [...document.querySelectorAll('.grid-4 .stat-card')].map((c) => c.textContent ?? '');
      return cards.some((t) => t.includes('应用后实测 CV'));
    },
    { timeout: 15000 },
  );
  await sleep(1200); // 等重新仿真 + 面板重渲染
  const cvAfter = await page.evaluate(() => document.querySelector('.grid-4 .stat-card .stat-value')?.textContent ?? '');
  const measured = await page.evaluate(() => {
    const cards = [...document.querySelectorAll('.grid-4 .stat-card')].map((c) => c.textContent?.replace(/\s+/g, ' ').trim());
    return cards.find((t) => t.includes('应用后实测 CV')) ?? '';
  });
  // 记录应用后风环 Z4 风量滑块的实际值（tune-applied 重建后），供刷新持久化比对
  const appliedZ4Flow = await page.evaluate(() => {
    const inputs = [...document.querySelectorAll('.grid-zone-controls input[type=range]')];
    return inputs[6]?.value ?? '';
  });
  console.log('  应用后风环页实时 CV:', cvAfter, '|', measured, '| Z4 风量滑块值:', appliedZ4Flow);
  const cvNum = parseFloat(cvAfter);
  check(cvNum < 2, `应用建议后实时 CV < 2%（实测 ${cvAfter}，R03 目标 ~0.3%）`);
  await page.screenshot({ path: path.join(SHOT_DIR, '05-air-applied.png'), fullPage: true });

  // ---------- 4. 厚度分析页（基线对比曲线） ----------
  console.log('\n■ 厚度分析页');
  await page.goto(`${BASE}/#/analysis`, { waitUntil: 'networkidle2' });
  await page.waitForFunction(() => document.querySelectorAll('table.data-table tbody tr').length === 8, { timeout: 10000 });
  await sleep(800);
  const analysisCv = await page.evaluate(() => document.querySelectorAll('.grid-6 .stat-card .stat-value')[0]?.textContent ?? '');
  const canvasInfo = await page.evaluate(() => {
    const cs = [...document.querySelectorAll('canvas')].map((c) => ({ w: c.width, h: c.height, cls: c.className }));
    return cs;
  });
  console.log('  分析页 CV:', analysisCv, '| canvases:', JSON.stringify(canvasInfo));
  check(parseFloat(analysisCv) < 2, `分析页 CV 与应用后一致（${analysisCv}）`);
  check(canvasInfo.length >= 2 && canvasInfo.every((c) => c.w > 100), '曲线与极坐标 Canvas 均已绘制');
  await page.screenshot({ path: path.join(SHOT_DIR, '06-analysis.png'), fullPage: true });

  // ---------- 4b. 应用后泡管页（固定色标下应近均匀绿色） ----------
  console.log('\n■ 应用建议后泡管页（色标一致性）');
  await page.goto(`${BASE}/#/bubble`, { waitUntil: 'networkidle2' });
  await page.waitForFunction(() => (document.querySelectorAll('.stage-hud .hud-v')[2]?.textContent ?? '').includes('%'), { timeout: 10000 });
  await sleep(1600);
  const hudAfter = await page.evaluate(() => [...document.querySelectorAll('.stage-hud .hud-v')].map((e) => e.textContent));
  console.log('  应用后 HUD:', JSON.stringify(hudAfter));
  check(parseFloat(hudAfter[2] ?? '99') < 1.5, `应用后泡管 HUD CV < 1.5%（${hudAfter[2]}）`);
  await page.screenshot({ path: path.join(SHOT_DIR, '10-bubble-after-tune.png') });

  // ---------- 5. 其余页面截图 ----------
  for (const [route, file, waitSel] of [
    ['materials', '07-materials.png', '.mat-row'],
    ['die', '08-die.png', '.zone-control-card'],
    ['card', '09-card.png', '.card-preview h1'],
  ]) {
    console.log(`\n■ ${route} 页`);
    await page.goto(`${BASE}/#/${route}`, { waitUntil: 'networkidle2' });
    await page.waitForFunction((sel) => !!document.querySelector(sel), { timeout: 10000 }, waitSel);
    await sleep(600);
    await page.screenshot({ path: path.join(SHOT_DIR, file), fullPage: true });
  }

  // ---------- 6. 导出 CSV（在分析页触发下载，验证不报错） ----------
  console.log('\n■ 导出 CSV 冒烟');
  await page.goto(`${BASE}/#/analysis`, { waitUntil: 'networkidle2' });
  await sleep(500);
  const csvOk = await page.evaluate(() => {
    // 直接调用页面内导出链路不可达；改为验证 CSV 构建所需数据存在 + 触发按钮点击
    const b = [...document.querySelectorAll('button')].find((x) => x.textContent?.includes('导出厚度曲线 CSV'));
    if (!b) return false;
    b.click();
    return true;
  });
  check(csvOk, 'CSV 导出按钮可点击（下载由浏览器处理）');
  await sleep(800);

  // ---------- 7. 刷新页面验证 IndexedDB 持久化 ----------
  console.log('\n■ 刷新页面验证 IndexedDB 持久化');
  await page.reload({ waitUntil: 'networkidle2' });
  await page.waitForFunction(
    () => (document.querySelector('.status-pill .status-text')?.textContent ?? '').includes('就绪'),
    { timeout: 20000 },
  );
  await page.goto(`${BASE}/#/airring`, { waitUntil: 'networkidle2' });
  await page.waitForFunction(() => !!document.querySelector('.grid-zone-controls .zone-control-card'), { timeout: 10000 });
  await sleep(1000);
  const persisted = await page.evaluate(() => {
    const inputs = [...document.querySelectorAll('.grid-zone-controls input[type=range]')];
    // DOM 顺序：每分区先风量后风温 → Z4(索引3) 风量 = inputs[6]
    const flowZ4 = inputs[6]?.value ?? '';
    const cv = document.querySelector('.grid-4 .stat-card .stat-value')?.textContent ?? '';
    const recipeText = document.querySelector('.recipe-select option:checked')?.textContent ?? '';
    return { flowZ4, cv, recipeText };
  });
  console.log('  刷新后状态:', JSON.stringify(persisted), '应用时 Z4=', appliedZ4Flow);
  check(persisted.flowZ4 === appliedZ4Flow && Number(persisted.flowZ4) > 600, `刷新后风环 Z4 风量与应用时一致并已持久化（应用=${appliedZ4Flow}，刷新=${persisted.flowZ4}）`);
  check(parseFloat(persisted.cv) < 1.5, `刷新后仿真仍为优化状态 CV ${persisted.cv}`);
  check(persisted.recipeText.includes('R03'), `刷新后仍选中 R03 配方（${persisted.recipeText.slice(0, 20)}）`);

  check(pageErrors.length === 0, `浏览器无未捕获页面错误（${pageErrors.length} 个）`);
  const workerErrors = logs.filter((l) => /Worker|sim\.worker|Failed to|Uncaught/i.test(l));
  if (workerErrors.length) console.log('  相关日志:', workerErrors.slice(0, 10).join('\n  '));
} finally {
  await browser.close();
}

console.log(`\n================ 浏览器冒烟结束：${failures} 项失败 ================`);
process.exit(failures > 0 ? 1 : 0);
