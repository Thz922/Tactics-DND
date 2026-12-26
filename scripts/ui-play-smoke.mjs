// 通过 WebView2 CDP 驱动真实 Tauri UI（固定种子 20261212）：
// 主菜单开始本地战斗 → 移动/选中单位/选中地块 → 施放火球 → 胜利结算 → 导出回放。
// 启动：
//   TACTICAL5E_SEED=20261212 WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9223 npm run app
// 运行：
//   node scripts/ui-play-smoke.mjs [cdpPort]
import { writeFileSync } from 'node:fs';
import WebSocket from 'ws';

const port = Number(process.argv[2] ?? 9223);
const CELL = 48;
const MAP_WIDTH = 12;
const MAP_HEIGHT = 12;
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
    const canvas = document.querySelector('.pixel-board canvas');
    if (!canvas) return null;
    const r = canvas.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  })()`);
  if (!rect) throw new Error('canvas not found');
  // 相机初始把地图居中到视口：格子中心 = 视口中心 + 相对地图中心的偏移。
  const x = rect.x + rect.w / 2 + (col - (MAP_WIDTH - 1) / 2) * CELL;
  const y = rect.y + rect.h / 2 + (row - (MAP_HEIGHT - 1) / 2) * CELL;
  await clickAt(x, y);
}

async function clickButton(text) {
  const clicked = await evaluate(`(() => {
    const el = [...document.querySelectorAll('button')].find(
      (entry) => entry.textContent.includes(${JSON.stringify(text)}) && !entry.disabled,
    );
    if (!el) return false;
    el.click();
    return true;
  })()`);
  if (!clicked) throw new Error(`cannot click button "${text}"`);
}

async function logText() {
  return (await evaluate("document.querySelector('[data-testid=log]')?.innerText ?? ''")) ?? '';
}

await send('Runtime.enable');
await send('Page.enable');

await waitFor("!document.querySelector('#boot-splash')", 'boot splash dismissed', 30000);

await waitFor("!!document.querySelector('.menu-title')", 'main menu');
await waitFor(
  "(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.includes('开始本地战斗')); return !!b && !b.disabled; })()",
  'start button',
);
await evaluate(`(() => {
  const input = document.querySelector('#campaign-seed-input');
  if (!input) return false;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  setter.call(input, '20261212');
  input.dispatchEvent(new Event('input', { bubbles: true }));
  return true;
})()`);
await sleep(120);
await clickButton('开始本地战斗');
await waitFor("!!document.querySelector('[data-testid=battle-start-transition]')", 'battle start transition', 5000);
await waitFor("!!document.querySelector('.battle-screen')", 'battle screen');
await waitFor(
  "document.querySelector('[data-testid=app-status]')?.textContent?.includes('已就绪')",
  'engine ready',
);
await waitFor(
  "!document.querySelector('[data-testid=battle-start-transition]')",
  'battle start reveal complete',
);
await sleep(300);

if (await evaluate("!!document.querySelector('[data-testid=rules-toggle]')")) {
  throw new Error('battle rules button should be removed');
}

console.log('status:', await evaluate("document.querySelector('[data-testid=app-status]')?.textContent"));
console.log('room/seat:', await evaluate("document.querySelector('.topbar-title')?.innerText.replace(/\\n/g, ' | ')"));

// 1) 英雄移动到哥布林相邻格 (4,5)：点击蓝格只预览，按“移动”确认后才执行
await waitFor(
  "(() => { const b = [...document.querySelectorAll('.action-bar button')].find((x) => x.textContent.includes('移动')); return !!b && b.disabled; })()",
  'move button disabled before preview',
);
await clickCell(4, 5);
await waitFor(
  "document.querySelector('[data-testid=mode-hint]')?.textContent?.includes('移动预览')",
  'move preview hint',
);
await waitFor(
  "(() => { const b = [...document.querySelectorAll('.action-bar button')].find((x) => x.textContent.includes('移动')); return !!b && !b.disabled; })()",
  'move button enabled after preview',
);
await sleep(150);
if ((await logText()).includes('Fighter 移动')) {
  throw new Error('move was sent before confirming preview');
}
await evaluate(
  "[...document.querySelectorAll('.action-bar button')].find((x) => x.textContent.includes('移动'))?.click()",
);
await waitFor("document.querySelector('[data-testid=log]')?.innerText?.includes('Fighter 移动')", 'fighter move');
console.log('move ok');

// 1.5) 攻击按钮先进入“选择武器”，Esc/取消后不改变战斗状态
await waitFor(
  "(() => { const b = [...document.querySelectorAll('.action-bar button')].find((x) => x.textContent.includes('攻击')); return !!b && !b.disabled; })()",
  'attack button ready',
);
await clickButton('攻击');
await waitFor("!!document.querySelector('[data-testid=weapon-select-panel]')", 'weapon select panel');
await waitFor(
  "document.querySelector('.inspector-panel .pixel-panel-title')?.textContent === '选择武器'",
  'weapon select title',
);
const weaponText = await evaluate(
  "document.querySelector('[data-testid=weapon-select-panel]')?.innerText ?? ''",
);
if (!weaponText.includes('Flaming Longsword') || !weaponText.includes('攻击 +6') || !weaponText.includes('伤害')) {
  throw new Error('weapon select card missing expected fields');
}
// 选择武器后出现“武器攻击”卡片覆盖行动卡片；点击目标只选中，不立即攻击
await evaluate(
  "document.querySelector('[data-testid=weapon-select-panel] .choice-card:not(:disabled)')?.click()",
);
await waitFor("!!document.querySelector('[data-testid=attack-panel-overlay]')", 'attack panel overlay');
await waitFor("!!document.querySelector('[data-testid=attack-panel]')", 'attack panel');
await waitFor(
  "document.querySelector('.action-card-base')?.hasAttribute('inert') === true",
  'action card inert under attack panel',
);
const attackTitle = await evaluate(
  "document.querySelector('[data-testid=attack-panel] h4')?.textContent ?? ''",
);
if (!attackTitle.includes('Flaming Longsword') || !attackTitle.includes('攻击')) {
  throw new Error(`unexpected attack panel title: ${attackTitle}`);
}
if (!(await evaluate("document.querySelector('[data-testid=attack-confirm]')?.disabled === true"))) {
  throw new Error('attack confirm should start disabled without a target');
}
await clickCell(5, 5);
await waitFor(
  "document.querySelector('[data-testid=attack-confirm]')?.disabled === false",
  'attack confirm ready',
);
await waitFor(
  "document.querySelector('[data-testid=attack-aim-coordinate]')?.textContent?.includes('(5, 5, 1)')",
  'attack selected coordinate',
);
const logBeforeConfirm = await logText();
if (logBeforeConfirm.includes('Fighter 攻击')) {
  throw new Error('attack was sent before confirming');
}
await evaluate("document.querySelector('[data-testid=attack-confirm]')?.click()");
await waitFor("document.querySelector('[data-testid=log]')?.innerText?.includes('Fighter 攻击')", 'attack executed');
await waitFor("!document.querySelector('[data-testid=attack-panel-overlay]')", 'attack panel closed after result');
console.log('weapon confirm ok');

// 1.6) 移到火球范围外 (4,6)，避免被后续火球波及；点击预览后用 M 快捷键确认
await clickCell(4, 6);
await waitFor(
  "document.querySelector('[data-testid=mode-hint]')?.textContent?.includes('移动预览')",
  'second move preview hint',
);
await sleep(150);
if ((await logText()).match(/Fighter 移动/g)?.length !== 1) {
  throw new Error('second move was sent before confirming preview');
}
await evaluate("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'm', bubbles: true }))");
await waitFor(
  "(document.querySelector('[data-testid=log]')?.innerText.match(/Fighter 移动/g) ?? []).length >= 2",
  'fighter move away',
);

// 2) 选中法师单位 (2,4)
await clickCell(2, 4);
await waitFor("document.querySelector('[data-testid=unit-panel] h3')?.textContent === 'Mage'", 'select mage');
await waitFor("!!document.querySelector('[data-testid=ability-grid]')", 'ability grid');
if ((await evaluate("document.querySelectorAll('.ability-cell').length")) !== 6) {
  throw new Error('expected 6 ability cells');
}
if (!(await evaluate("!!document.querySelector('[data-testid=spell-slot-grid]')"))) {
  throw new Error('expected spell slot grid');
}
if (!(await evaluate("!!document.querySelector('[data-testid=backpack-section]')"))) {
  throw new Error('expected backpack section');
}
if (await evaluate("!!document.querySelector('.equipment-meta, .equipment-no-effect')")) {
  throw new Error('equipment card still shows removed metadata');
}
const sections = await evaluate(`(() => {
  const panel = document.querySelector('[data-testid=unit-panel]');
  if (!panel) return [];
  return [...panel.querySelectorAll('.inspector-block h4')].map((node) => node.textContent.trim());
})()`);
const ordered = sections.filter((title) => ['装备', '武器', '法术', '背包', '效果'].includes(title));
if (ordered.join(',') !== '装备,法术,背包') {
  throw new Error('unexpected unit panel section order: ' + ordered.join(','));
}
console.log('unit inspector ok');

// 3) 选中宝箱地块 (4,4)
await clickCell(4, 4);
await waitFor(
  "document.querySelector('[data-testid=tile-panel] .pixel-stats > div:first-child dd')?.textContent?.trim() === '(4, 4, 1)'",
  'select tile',
);
const tileHeading = await evaluate(
  "document.querySelector('[data-testid=tile-panel] h3')?.textContent?.trim() ?? ''",
);
const tileSubtitle = await evaluate(
  "document.querySelector('[data-testid=tile-panel] .inspector-heading p')?.textContent?.trim() ?? ''",
);
if (!tileHeading || tileHeading.includes('(4, 4)') || tileSubtitle !== '地块') {
  throw new Error(`unexpected tile heading/subtitle: ${tileHeading} / ${tileSubtitle}`);
}
console.log('tile inspector ok');

// 4) 结束回合直到法师行动
for (let step = 0; step < 5; step += 1) {
  const active = await evaluate(
    "document.querySelector('.pixel-initiative-row.is-active .initiative-name')?.textContent?.trim()",
  );
  if (active && active.includes('Mage')) break;
  await clickButton('结束回合');
  await sleep(1100);
}
await waitFor(
  "document.querySelector('.pixel-initiative-row.is-active .initiative-name')?.textContent?.includes('Mage')",
  'mage turn',
);
console.log('mage turn ok');

// 5) 施放火球覆盖三只哥布林 (7,3)
await clickButton('施法');
await waitFor("!!document.querySelector('[data-testid=spell-select-panel]')", 'spell select panel');
await waitFor(
  "document.querySelector('.inspector-panel .pixel-panel-title')?.textContent === '选择法术'",
  'spell select title',
);
const spellText = await evaluate(
  "document.querySelector('[data-testid=spell-select-panel]')?.innerText ?? ''",
);
if (!spellText.includes('Fireball') || !spellText.includes('3 环') || !spellText.includes('约束')) {
  throw new Error('spell select card missing expected fields');
}
const orbCardCount = await evaluate(`(() => {
  return [...document.querySelectorAll('.spell-choice-card')].filter((entry) =>
    entry.textContent.includes('Chromatic Orb'),
  ).length;
})()`);
if (orbCardCount !== 1) {
  throw new Error(`expected one Chromatic Orb card, got ${orbCardCount}`);
}

// 5.1) 选择可升环法术，验证附带环位按钮并切换到 2 环（不施放）
await evaluate(`(() => {
  const option = [...document.querySelectorAll('.spell-choice-card')].find((entry) =>
    entry.textContent.includes('Chromatic Orb') && !entry.disabled,
  );
  option?.click();
})()`);
await waitFor(
  "document.querySelector('.inspector-panel .pixel-panel-title')?.textContent === '选中对象'",
  'selected panel restored after spell select',
);
await waitFor("!!document.querySelector('[data-testid=spell-panel]')", 'spell panel');
await waitFor("!!document.querySelector('[data-testid=spell-slot-option-1]')", 'upcast slot options');
await evaluate("document.querySelector('[data-testid=spell-slot-option-1]')?.click()");
await waitFor(
  "document.querySelector('[data-testid=spell-slot-option-1]')?.classList.contains('is-selected')",
  '2-ring slot selected',
);
const upcastTitle = await evaluate(
  "document.querySelector('[data-testid=spell-panel] h4')?.textContent ?? ''",
);
if (!upcastTitle.includes('2 环') || !upcastTitle.includes('升环 +1')) {
  throw new Error(`unexpected upcast title: ${upcastTitle}`);
}
await clickButton('返回');
await waitFor("!document.querySelector('[data-testid=spell-panel]')", 'spell mode cancelled');

// 5.2) 重新选择并施放火球覆盖三只哥布林 (7,3)
await clickButton('施法');
await waitFor("!!document.querySelector('[data-testid=spell-select-panel]')", 'spell select panel again');
await evaluate(`(() => {
  const option = [...document.querySelectorAll('.spell-choice-card')].find((entry) =>
    entry.textContent.includes('Fireball') && !entry.disabled,
  );
  option?.click();
})()`);
await waitFor(
  "document.querySelector('.inspector-panel .pixel-panel-title')?.textContent === '选中对象'",
  'selected panel restored after fireball select',
);
await waitFor("!!document.querySelector('[data-testid=spell-panel]')", 'spell panel');
await sleep(300);
await clickCell(7, 3);
await waitFor("document.querySelector('[data-testid=cast-confirm]') && !document.querySelector('[data-testid=cast-confirm]').disabled", 'cast confirm');
await clickButton('施放');

// 6) 结算界面（等待合幕与内容淡入过场结束）
await waitFor("!!document.querySelector('.result-screen')", 'result screen', 20000);
await waitFor(
  "!document.querySelector('[data-testid=battle-end-transition]')",
  'result transition complete',
);
await waitFor(
  "document.querySelector('.result-content')?.classList.contains('is-visible')",
  'result content visible',
);
await sleep(300);
console.log('result:', await evaluate("document.querySelector('.result-title')?.textContent"));
console.log('stats:', await evaluate("document.querySelector('.result-stats')?.innerText.replace(/\\n+/g, ' | ')"));
if ((await evaluate("document.querySelector('.result-title')?.textContent")) !== '胜利') {
  throw new Error('expected victory result');
}

// 7) 导出回放
await clickButton('导出回放');
await waitFor("!!document.querySelector('[data-testid=export-path]')", 'replay export');
console.log('export:', await evaluate("document.querySelector('[data-testid=export-path]')?.textContent"));

const shot = await send('Page.captureScreenshot', { format: 'png' });
const shotPath = `${process.env.TEMP}\\tactical-play.png`;
writeFileSync(shotPath, Buffer.from(shot.data, 'base64'));

console.log('--- errors ---');
console.log(errors.length ? errors.join('\n') : 'none');
console.log(`--- screenshot ---\n${shotPath}`);
if (errors.length) throw new Error('runtime errors detected');
console.log('UI PLAY SMOKE OK');

socket.close();
