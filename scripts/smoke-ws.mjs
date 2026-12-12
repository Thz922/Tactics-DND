// 最小连通性冒烟：Join → Welcome → Ping → Pong。
// 用法：node scripts/smoke-ws.mjs ws://127.0.0.1:5174
import WebSocket from 'ws';

import { PROTOCOL_VERSION } from '../shared/protocol.ts';
import { RULESET, contentHash } from '../shared/ruleset.ts';

const url = process.argv[2] ?? 'ws://127.0.0.1:5174';
const deadline = Date.now() + 5000;

function connect() {
  const socket = new WebSocket(url);

  socket.on('open', () => {
    socket.send(
      JSON.stringify({
        v: PROTOCOL_VERSION,
        kind: 'Join',
        seq: 1,
        ackSeq: 0,
        payload: {
          protocolVersion: PROTOCOL_VERSION,
          clientVersion: 'smoke',
          contentHash: contentHash(RULESET),
          ruleset: RULESET,
          playerName: 'smoke',
        },
      }),
    );
  });

  socket.on('message', (raw) => {
    const message = JSON.parse(raw.toString());
    if (message.kind === 'Welcome') {
      socket.send(
        JSON.stringify({
          v: PROTOCOL_VERSION,
          kind: 'Ping',
          seq: 2,
          ackSeq: 0,
          payload: { nonce: 42 },
        }),
      );
    }
    if (message.kind === 'Pong') {
      console.log(`PONG ${message.payload.nonce}`);
      socket.close();
      process.exit(0);
    }
    if (message.kind === 'Rejected') {
      console.error(`REJECTED ${JSON.stringify(message.payload)}`);
      process.exit(1);
    }
  });

  socket.on('error', () => {
    if (Date.now() < deadline) {
      setTimeout(connect, 200);
      return;
    }
    console.error(`FAILED to connect to ${url}`);
    process.exit(1);
  });
}

connect();
