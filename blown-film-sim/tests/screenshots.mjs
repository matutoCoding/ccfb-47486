// 截图脚本：对关键页面截屏，用于视觉验收
import { spawn } from 'node:child_process';
import fs from 'node:fs';

const port = 9400 + Math.floor(Math.random() * 100);
const chrome = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const profile = fs.mkdtempSync('shot-profile-');
const outDir = new URL('../shots/', import.meta.url);
fs.mkdirSync(outDir, { recursive: true });

const pages = [
  { name: '01-sim', hash: '', wait: 3500 },
  { name: '02-thickness', hash: '', click: '[data-page="thickness"]', wait: 2000 },
  { name: '03-airring', hash: '', click: '[data-page="airring"]', wait: 1500 },
  { name: '04-material', hash: '', click: '[data-page="material"]', wait: 1200 },
  { name: '05-die', hash: '', click: '[data-page="die"]', wait: 1200 },
  { name: '06-card', hash: '', click: '[data-page="card"]', wait: 1500 },
];

const proc = spawn(chrome, [
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
  '--headless=new', '--disable-gpu', '--no-sandbox',
  '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
  '--window-size=1500,950', 'about:blank',
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (let i = 0; i < 30; i++) {
  try {
    const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    if (list.find((t) => t.type === 'page')) break;
  } catch { /* retry */ }
  await sleep(300);
}
const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const ws = new WebSocket(list.find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0; const pending = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id) pending.get(m.id)?.(m), pending.delete(m.id); };
const send = (method, params = {}) => new Promise((res) => { const mid = ++id; pending.set(mid, res); ws.send(JSON.stringify({ id: mid, method, params })); });

await send('Page.enable');
await send('Runtime.enable');
await send('Page.navigate', { url: process.argv[2] || 'http://localhost:4173/' });
await sleep(3500);

for (const p of pages) {
  if (p.click) {
    await send('Runtime.evaluate', { expression: `document.querySelector('${p.click}').click()` });
    await sleep(p.wait);
  }
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  if (!shot.result?.data) { console.error('截图失败', JSON.stringify(shot).slice(0, 300)); process.exit(1); }
  fs.writeFileSync(new URL(`${p.name}.png`, outDir), Buffer.from(shot.result.data, 'base64'));
  console.log('saved', p.name);
}
proc.kill();
fs.rmSync(profile, { recursive: true, force: true });
setTimeout(() => process.exit(0), 800);
