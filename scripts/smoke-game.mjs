// 双客户端联机冒烟：Join → 命令广播 → 同 hash → Resync。
// 先启动引擎：npm run dev:engine -- --mode host --port 5174 --seed 20261212
import WebSocket from 'ws';

import { PROTOCOL_VERSION } from '../shared/protocol.ts';
import { RULESET, contentHash } from '../shared/ruleset.ts';

const url = process.argv[2] ?? 'ws://127.0.0.1:5174';
const HERO_ID = 'pc.hero';
const GOBLIN_ID = 'npc.goblin';

function createClient(name) {
  const socket = new WebSocket(url);
  const queue = [];
  const waiters = [];
  let seq = 0;

  socket.on('message', (raw) => {
    const message = JSON.parse(raw.toString());
    if (message.kind === 'Rejected') {
      console.error(`${name} rejected: ${JSON.stringify(message.payload)}`);
      process.exit(1);
    }
    const waiter = waiters.shift();
    if (waiter) {
      waiter(message);
    } else {
      queue.push(message);
    }
  });

  const open = () =>
    new Promise((resolve, reject) => {
      socket.once('open', resolve);
      socket.once('error', reject);
    });

  const next = () =>
    queue.length > 0 ? Promise.resolve(queue.shift()) : new Promise((resolve) => waiters.push(resolve));

  const send = (kind, payload) => {
    seq += 1;
    socket.send(
      JSON.stringify({ v: PROTOCOL_VERSION, kind, seq, ackSeq: 0, payload }),
    );
  };

  return { name, socket, open, next, send };
}

function joinPayload(playerName) {
  return {
    protocolVersion: PROTOCOL_VERSION,
    clientVersion: 'smoke',
    contentHash: contentHash(RULESET),
    ruleset: RULESET,
    playerName,
  };
}

async function expectResult(client, label) {
  const message = await client.next();
  if (message.kind !== 'Result') {
    throw new Error(`${label}: expected Result, got ${message.kind}`);
  }
  if (!message.payload.accepted) {
    throw new Error(`${label}: rejected ${message.payload.reason}`);
  }
  return message.payload;
}

const a = createClient('A');
const b = createClient('B');

await Promise.all([a.open(), b.open()]);
a.send('Join', joinPayload('A'));
b.send('Join', joinPayload('B'));

const welcomeA = await a.next();
const welcomeB = await b.next();
if (welcomeA.kind !== 'Welcome' || welcomeB.kind !== 'Welcome') {
  throw new Error('expected Welcome for both clients');
}
console.log(`joined A=${welcomeA.payload.seatId} B=${welcomeB.payload.seatId} room=${welcomeA.payload.roomCode}`);

a.send('Command', {
  commandId: 'smoke-move',
  command: { kind: 'Move', unitId: HERO_ID, to: { x: 4, y: 4 } },
});
const [moveA, moveB] = await Promise.all([expectResult(a, 'A move'), expectResult(b, 'B sees move')]);
if (moveA.snapshotHash !== moveB.snapshotHash) {
  throw new Error(`hash divergence: ${moveA.snapshotHash} != ${moveB.snapshotHash}`);
}
console.log(`move hash ${moveA.snapshotHash}`);

a.send('Command', { commandId: 'smoke-end-a', command: { kind: 'EndTurn', unitId: HERO_ID } });
await Promise.all([expectResult(a, 'A end'), expectResult(b, 'B sees end')]);

b.send('Command', {
  commandId: 'smoke-attack',
  command: { kind: 'Attack', unitId: GOBLIN_ID, target: { x: 4, y: 4 } },
});
const [attackA, attackB] = await Promise.all([
  expectResult(a, 'A sees attack'),
  expectResult(b, 'B attack'),
]);
if (attackA.snapshotHash !== attackB.snapshotHash) {
  throw new Error(`hash divergence after attack: ${attackA.snapshotHash} != ${attackB.snapshotHash}`);
}
console.log(`attack hash ${attackA.snapshotHash}`);

b.send('Resync', {});
const snapshot = await b.next();
if (snapshot.kind !== 'Snapshot') {
  throw new Error(`expected Snapshot, got ${snapshot.kind}`);
}
if (snapshot.payload.snapshotHash !== attackA.snapshotHash) {
  throw new Error('resync hash mismatch');
}
console.log(`resync hash ${snapshot.payload.snapshotHash}`);

console.log('SMOKE OK');
a.socket.close();
b.socket.close();
