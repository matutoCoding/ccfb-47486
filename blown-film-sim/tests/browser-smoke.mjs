// 零依赖 CDP 冒烟测试：启动无头 Chrome，加载应用，采集 console 与页面运行状态
// 用法：node tests/browser-smoke.mjs <url>
const { spawn } = await import('node:child_process');
const fs = await import('node:fs');

const url = process.argv[2] || 'http://localhost:4173/';
const port = 9333;
const chrome = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const profile = fs.mkdtempSync('chrome-profile-');

const proc = spawn(chrome, [
  `--remote-debugging-port=${port}`,
  `--user-data-dir=${profile}`,
  '--headless=new', '--disable-gpu', '--no-sandbox',
  '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
  'about:blank',
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function getWsUrl() {
  for (let i = 0; i < 30; i++) {
    try {
      // 取页面级 target（type=page），浏览器级 endpoint 不支持 Runtime.evaluate
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = list.find((t) => t.type === 'page');
      if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch { await sleep(300); }
  }
  throw new Error('Chrome CDP 未就绪');
}

const wsUrl = await getWsUrl();
const ws = new WebSocket(wsUrl);
await new Promise((r) => (ws.onopen = r));

let id = 0;
const pending = new Map();
const events = [];
ws.onmessage = (e) => {
  const msg = JSON.parse(e.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  else if (msg.method) events.push(msg);
};
const send = (method, params = {}) => new Promise((resolve) => {
  const mid = ++id; pending.set(mid, resolve);
  ws.send(JSON.stringify({ id: mid, method, params }));
});

await send('Page.enable');
await send('Runtime.enable');
await send('Log.enable');
// 清空历史存档，保证测试从种子数据开始
await send('Runtime.evaluate', {
  expression: `new Promise((res) => { const r = indexedDB.deleteDatabase('blown-film-sim-db'); r.onsuccess = r.onerror = r.onblocked = () => res(1); })`,
  awaitPromise: true,
});
await send('Page.navigate', { url });
await sleep(4500);

const evalJs = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  return r.result?.result?.value;
};

const evalResult = await send('Runtime.evaluate', {
  expression: `(async () => {
  const out = { navItems: 0, panels: 0, canvas: false, webgl2: false, status: '', workerHint: '', errors: [] };
  out.navItems = document.querySelectorAll('.nav-item').length;
  out.panels = document.querySelectorAll('.panel').length;
  const c = document.querySelector('.gl-canvas');
  out.canvas = !!c;
  if (c) {
    const gl = c.getContext('webgl2');
    out.webgl2 = !!gl;
  }
  out.status = document.getElementById('sim-status')?.textContent ?? '';
  out.adviseBtn = !!document.querySelector('.btn-primary');
  out.statValues = Array.from(document.querySelectorAll('.stat-value span')).slice(0, 6).map((e) => e.textContent);
  document.querySelector('[data-page="thickness"]').click();
  await new Promise((r) => setTimeout(r, 600));
  out.thicknessPanels = document.querySelectorAll('.panel').length;
  document.querySelector('[data-page="airring"]').click();
  await new Promise((r) => setTimeout(r, 600));
  out.ringSectors = document.querySelectorAll('.zone-ring path').length;
  // 回到仿真页，验证 BUR 修改驱动结果变化
  document.querySelector('[data-page="sim"]').click();
  await new Promise((r) => setTimeout(r, 500));
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  const sliders = Array.from(document.querySelectorAll('.sim-side input[type="range"]'));
  const burSlider = sliders[0];
  const burBefore = parseFloat(burSlider.value);
  const burTarget = Math.max(1.3, burBefore - 0.5);
  setter.call(burSlider, String(burTarget));
  burSlider.dispatchEvent(new Event('input', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 700));
  out.burBefore = burBefore;
  out.burAfter = parseFloat(burSlider.value);
  out.burChanged = Math.abs(parseFloat(burSlider.value) - burTarget) < 1e-9 && burBefore !== burTarget;
  // 调大周向扰动制造非均匀工况（最后一个滑块），并先把风量复位，确保可重复
  document.querySelector('[data-page="airring"]').click();
  await new Promise((r) => setTimeout(r, 500));
  const resetBtn = Array.from(document.querySelectorAll('button')).find((b) => b.textContent.includes('风量均布'));
  resetBtn?.click();
  document.querySelector('[data-page="sim"]').click();
  await new Promise((r) => setTimeout(r, 500));
  const sliders2 = Array.from(document.querySelectorAll('.sim-side input[type="range"]'));
  const disturbSlider = sliders2[sliders2.length - 1];
  setter.call(disturbSlider, '8');
  disturbSlider.dispatchEvent(new Event('input', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 700));
  out.devWithDisturbance = document.querySelectorAll('.stat-value span')[2]?.textContent;
  // 生成并应用风环建议，验证偏差下降
  const btns = Array.from(document.querySelectorAll('button'));
  const adviseBtn = btns.find((b) => b.textContent.includes('生成风环调整建议'));
  adviseBtn.click();
  await new Promise((r) => setTimeout(r, 2500));
  const summary = document.querySelector('.advise-summary strong')?.textContent ?? '';
  out.adviseSummary = summary;
  const applyBtn = Array.from(document.querySelectorAll('button')).find((b) => b.textContent.includes('一键应用建议'));
  out.applyAvailable = !!applyBtn;
  if (applyBtn) {
    const devBefore = document.querySelectorAll('.stat-value span')[2]?.textContent;
    applyBtn.click();
    await new Promise((r) => setTimeout(r, 700));
    const devAfter = document.querySelectorAll('.stat-value span')[2]?.textContent;
    out.devBefore = devBefore; out.devAfter = devAfter;
    out.deviationDropped = parseFloat(devAfter) < parseFloat(devBefore);
  }
  // IndexedDB 持久化
  const dbs = await indexedDB.databases?.() ?? [];
  out.idbExists = dbs.some((d) => d.name && d.name.includes('blown-film'));
  return out;
})()`,
  returnByValue: true,
  awaitPromise: true,
});
console.log('EVAL 原始返回:', JSON.stringify(evalResult).slice(0, 1500));
const report = evalResult.result?.result?.value;

const consoleErrors = events
  .filter((e) => e.method === 'Runtime.consoleAPICalled' && e.params.type === 'error')
  .map((e) => e.params.args.map((a) => a.value ?? a.description ?? a.type).join(' '));
const logErrors = events
  .filter((e) => e.method === 'Log.entryAdded' && e.params.entry.level === 'error')
  .map((e) => e.params.entry.text);
const exceptions = events
  .filter((e) => e.method === 'Runtime.exceptionThrown')
  .map((e) => e.params.exceptionDetails.exception?.description ?? e.params.exceptionDetails.text);

console.log('页面状态:', JSON.stringify(report, null, 2));
console.log('console.error:', consoleErrors);
console.log('Log.error:', logErrors);
console.log('异常:', exceptions);

proc.kill();
fs.rmSync(profile, { recursive: true, force: true });
const fail =
  !report || report.navItems !== 6 || !report.webgl2 || report.ringSectors !== 24 ||
  !report.burChanged || !report.applyAvailable || !report.deviationDropped || !report.idbExists ||
  consoleErrors.length > 0 || exceptions.length > 0 ||
  logErrors.some((t) => !t.includes('favicon') && !t.includes('404'));
if (fail) console.log('SMOKE FAIL'); else console.log('SMOKE PASS');
process.exit(fail ? 1 : 0);
