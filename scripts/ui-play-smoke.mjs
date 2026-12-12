// 通过 WebView2 CDP 驱动真实 UI：
// 英雄移动 → 结束回合 → 哥布林移开 → 借机攻击弹窗 → 放弃 → 移动完成。
// 需要以 --remote-debugging-port=9223 启动 Tauri，并已由 Tauri 拉起引擎。
import { writeFileSync } from 'node:fs';
import WebSocket from 'ws';

const port = Number(process.argv[2] ?? 9223);
const CELL = 44;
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

async function clickAt(x, y) {
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
    await send('Input.dispatchMouseEvent', {
      type,
      x,
      y,
      button: 'left',
      buttons: type === 'mousePressed' ? 1 : 0,
      clickCount: type === 'mouseMoved' ? 0 : 1,
    });
  }
}

async function clickCell(col, row) {
  const rect = await evaluate(`(() => {
    const canvas = document.querySelector('.board canvas');
    if (!canvas) return null;
    const r = canvas.getBoundingClientRect();
    return { x: r.x, y: r.y };
  })()`);
  if (!rect) throw new Error('canvas not found');
  await clickAt(rect.x + col * CELL + CELL / 2, rect.y + row * CELL + CELL / 2);
}

async function clickTestId(id) {
  const clicked = await evaluate(`(() => {
    const el = document.querySelector('[data-testid="${id}"]');
    if (!el) return false;
    if (el.disabled) return false;
    el.click();
    return true;
  })()`);
  if (!clicked) throw new Error(`cannot click ${id}`);
}

await send('Runtime.enable');
await send('Page.enable');
await sleep(2500);

const status = await evaluate("document.querySelector('[data-testid=app-status]')?.innerText");
console.log(`status: ${status}`);

const initiative = await evaluate("document.querySelector('[data-testid=initiative]')?.innerText");
console.log(`initiative: ${JSON.stringify(initiative)}`);

await clickCell(4, 4);
await sleep(1400);
console.log(`after hero move log: ${JSON.stringify(await evaluate("document.querySelector('[data-testid=log]')?.innerText"))}`);

await clickTestId('end-turn');
await sleep(1200);
console.log(`after end turn log: ${JSON.stringify(await evaluate("document.querySelector('[data-testid=log]')?.innerText"))}`);

await clickCell(6, 6);
await sleep(1200);
const prompt = await evaluate("document.querySelector('[data-testid=prompt]')?.innerText");
console.log(`prompt: ${JSON.stringify(prompt)}`);
if (!prompt || !prompt.includes('借机攻击')) {
  throw new Error('opportunity prompt did not appear');
}

await clickTestId('prompt-decline');
await sleep(1400);

const afterDecline = await evaluate("document.querySelector('[data-testid=log]')?.innerText");
const promptGone = await evaluate("!document.querySelector('[data-testid=prompt]')");
console.log(`after decline log: ${JSON.stringify(afterDecline)}`);
console.log(`prompt gone: ${promptGone}`);
if (!afterDecline || !afterDecline.includes('Goblin 移动')) {
  throw new Error('declined move did not complete');
}
if (!promptGone) {
  throw new Error('prompt did not close');
}

const shot = await send('Page.captureScreenshot', { format: 'png' });
const shotPath = `${process.env.TEMP}\\tactical-play.png`;
writeFileSync(shotPath, Buffer.from(shot.data, 'base64'));

console.log('--- errors ---');
console.log(errors.length ? errors.join('\n') : 'none');
console.log(`--- screenshot ---\n${shotPath}`);
console.log('UI PLAY SMOKE OK');

socket.close();
