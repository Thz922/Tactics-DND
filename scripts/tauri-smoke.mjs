// 基础渲染检查：读取 Tauri WebView2 主菜单 → 开始本地战斗 → 战斗界面，并截图。
// 需要以 --remote-debugging-port=9223 启动 Tauri：
//   WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9223 npm run app
import { writeFileSync } from 'node:fs';
import WebSocket from 'ws';

const port = Number(process.argv[2] ?? 9223);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function findTarget() {
  const deadline = Date.now() + 90000;
  while (Date.now() < deadline) {
    try {
      const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      const page = targets.find((target) => target.type === 'page');
      if (page) return page;
    } catch {
      // 窗口尚未创建
    }
    await sleep(1000);
  }
  throw new Error('no CDP page target');
}

const page = await findTarget();
const socket = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  socket.once('open', resolve);
  socket.once('error', reject);
});

let nextId = 0;
const pending = new Map();
const errors = [];

socket.on('message', (raw) => {
  const message = JSON.parse(raw.toString());
  if (message.id && pending.has(message.id)) {
    pending.get(message.id)(message.result);
    pending.delete(message.id);
  }
  if (message.method === 'Runtime.exceptionThrown') {
    errors.push(message.params.exceptionDetails.text);
  }
});

const send = (method, params = {}) =>
  new Promise((resolve) => {
    const id = ++nextId;
    pending.set(id, resolve);
    socket.send(JSON.stringify({ id, method, params }));
  });

async function evaluate(expression) {
  const result = await send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  return result.result?.value;
}

async function waitFor(expression, label, timeout = 20000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await evaluate(expression)) return;
    await sleep(200);
  }
  throw new Error(`timeout waiting for ${label}`);
}

async function clickButton(text) {
  return evaluate(`(() => {
    const button = [...document.querySelectorAll('button')].find(
      (entry) => entry.textContent.includes(${JSON.stringify(text)}) && !entry.disabled,
    );
    if (!button) return false;
    button.click();
    return true;
  })()`);
}

await send('Runtime.enable');
await send('Page.enable');

await waitFor("!document.querySelector('#boot-splash')", 'boot splash dismissed', 30000);

await waitFor("!!document.querySelector('.menu-title')", 'main menu');
await waitFor("document.querySelectorAll('.campaign-card').length > 0", 'catalog campaigns');
await waitFor("!!document.querySelector('[data-testid=expedition-prep-card]')", 'prep card');
console.log('menu:', await evaluate("document.querySelector('.menu-title')?.textContent"));
console.log('campaigns:', await evaluate("document.querySelectorAll('.campaign-card').length"));
console.log(
  'prep:',
  await evaluate("document.querySelector('[data-testid=expedition-prep-card]')?.innerText.replace(/\\n+/g, ' | ').slice(0, 240)"),
);
console.log('seed:', JSON.stringify(await evaluate("document.querySelector('#campaign-seed-input')?.value")));
await evaluate("(() => { const b=[...document.querySelectorAll('.menu-nav-item')].find(x=>x.textContent.includes('规则')); b?.click(); })()");
await waitFor("!!document.querySelector('[data-testid=rulebook-tab-2014]')", 'rules tab');
await evaluate("document.querySelector('[data-testid=rulebook-tab-2014]')?.click()");
await sleep(120);
console.log('rules:', await evaluate("document.querySelectorAll('.rulebook-tab').length"));
await evaluate("(() => { const b=[...document.querySelectorAll('.menu-nav-item')].find(x=>x.textContent.includes('战役')); b?.click(); })()");
await sleep(200);
const menuShot = await send('Page.captureScreenshot', { format: 'png' });
const menuPath = `${process.env.TEMP}\\tactical-menu.png`;
writeFileSync(menuPath, Buffer.from(menuShot.data, 'base64'));

await waitFor(
  "(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.includes('开始本地战斗')); return !!b && !b.disabled; })()",
  'start button',
);
await clickButton('开始本地战斗');
await waitFor("!!document.querySelector('[data-testid=battle-start-transition]')", 'battle start transition');
await waitFor("!!document.querySelector('.battle-screen')", 'battle screen');
await waitFor(
  "document.querySelector('[data-testid=app-status]')?.textContent?.includes('已就绪')",
  'engine ready',
);
await waitFor(
  "!document.querySelector('[data-testid=battle-start-transition]')",
  'battle start reveal complete',
);

console.log('status:', await evaluate("document.querySelector('[data-testid=app-status]')?.textContent"));
console.log('topbar:', await evaluate("document.querySelector('.topbar-title')?.innerText.replace(/\\n/g, ' | ')"));
console.log('initiative:', await evaluate("document.querySelector('[data-testid=initiative]')?.innerText.replace(/\\n/g, ' ')"));
console.log('canvas:', await evaluate("!!document.querySelector('.pixel-board canvas')"));

const shot = await send('Page.captureScreenshot', { format: 'png' });
const shotPath = `${process.env.TEMP}\\tactical-tauri.png`;
writeFileSync(shotPath, Buffer.from(shot.data, 'base64'));

console.log('errors:', errors.length ? errors.join('\n') : 'none');
console.log(`screenshots:\n  ${menuPath}\n  ${shotPath}`);
if (errors.length) throw new Error('runtime errors detected');
console.log('TAURI SMOKE OK');

socket.close();
