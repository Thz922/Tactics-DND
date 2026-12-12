// 基础渲染检查：读取 Tauri WebView2 内的状态与先攻，截图。
// 需要以 --remote-debugging-port=9223 启动 Tauri。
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

await send('Runtime.enable');
await send('Page.enable');
await sleep(2500);

console.log('status:', await evaluate("document.querySelector('[data-testid=app-status]')?.innerText"));
console.log('initiative:', await evaluate("document.querySelector('[data-testid=initiative]')?.innerText"));

const shot = await send('Page.captureScreenshot', { format: 'png' });
const shotPath = `${process.env.TEMP}\\tactical-tauri.png`;
writeFileSync(shotPath, Buffer.from(shot.data, 'base64'));

console.log('errors:', errors.length ? errors.join('\n') : 'none');
console.log(`screenshot: ${shotPath}`);

socket.close();
