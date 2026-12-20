// 房间号 UDP 发现与本机加入冒烟：
//   npm run smoke:room
import { createSocket } from 'node:dgram';
import WebSocket from 'ws';

import { startLocalRoom } from '../engine/local-room.ts';
import { PROTOCOL_VERSION } from '../shared/protocol.ts';
import {
  ROOM_DISCOVERY_PORT,
  ROOM_DISCOVERY_VERSION,
  RoomDiscoveryReplySchema,
} from '../shared/room.ts';
import { RULESET, contentHash } from '../shared/ruleset.ts';

function assert(condition, message) {
  if (!condition) {
    throw new Error(`ROOM SMOKE FAILED: ${message}`);
  }
}

function discoverRoom(roomCode) {
  return new Promise((resolve, reject) => {
    const socket = createSocket('udp4');
    const timer = setTimeout(() => {
      socket.close();
      reject(new Error(`discovery timeout for ${roomCode}`));
    }, 1800);
    socket.on('error', (error) => {
      clearTimeout(timer);
      socket.close();
      reject(error);
    });
    socket.on('message', (message, rinfo) => {
      try {
        const parsed = RoomDiscoveryReplySchema.safeParse(
          JSON.parse(message.toString('utf8')),
        );
        if (parsed.success && parsed.data.roomCode === roomCode) {
          clearTimeout(timer);
          socket.close();
          resolve({ reply: parsed.data, address: rinfo.address });
        }
      } catch {
        // ignore malformed reply
      }
    });
    const query = JSON.stringify({
      magic: 'tactical5e.discover',
      version: ROOM_DISCOVERY_VERSION,
      roomCode,
    });
    socket.send(query, ROOM_DISCOVERY_PORT, '127.0.0.1', (error) => {
      if (error) {
        clearTimeout(timer);
        socket.close();
        reject(error);
      }
    });
  });
}

function joinRoom(url, roomCode) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    const timer = setTimeout(() => {
      socket.terminate();
      reject(new Error('join timeout'));
    }, 3000);
    socket.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    socket.on('open', () => {
      socket.send(
        JSON.stringify({
          v: PROTOCOL_VERSION,
          seq: 1,
          ackSeq: 0,
          kind: 'Join',
          payload: {
            protocolVersion: PROTOCOL_VERSION,
            clientVersion: 'room-smoke',
            contentHash: contentHash(RULESET),
            ruleset: RULESET,
            playerName: 'room-smoke',
          },
        }),
      );
    });
    socket.on('message', (raw) => {
      const message = JSON.parse(raw.toString());
      if (message.kind === 'Welcome') {
        clearTimeout(timer);
        socket.close();
        resolve(message.payload);
      } else if (message.kind === 'Rejected') {
        clearTimeout(timer);
        socket.close();
        reject(new Error(`join rejected: ${JSON.stringify(message.payload)}`));
      }
    });
    socket.on('close', () => {
      clearTimeout(timer);
    });
    void roomCode;
  });
}

const roomCode = 'R0M1';
const room = await startLocalRoom({
  seed: 20261212,
  ruleset: RULESET,
  roomCode,
  mode: 'host',
  host: '127.0.0.1',
  port: 0,
});
try {
  const { reply, address } = await discoverRoom(roomCode);
  assert(reply.roomCode === roomCode, 'discovery room code matches');
  assert(reply.wsPort === room.server.port, 'discovery reports ws port');
  assert(reply.protocolVersion === PROTOCOL_VERSION, 'discovery reports protocol');
  console.log('discovered:', `${address}:${reply.wsPort}`);

  const welcome = await joinRoom(`ws://${address}:${reply.wsPort}`, roomCode);
  assert(welcome.roomCode === roomCode, 'Welcome room code matches');
  assert(welcome.seed === 20261212, 'Welcome seed matches');
  assert(
    welcome.campaign?.id === 'dnd_5e.campaign.goblin_warren',
    'Welcome includes campaign summary',
  );
  assert(welcome.campaign.author.length > 0, 'Welcome campaign has author');
  assert(welcome.campaign.resources.allLoaded === true, 'resources loaded');
  assert(typeof welcome.campaign.enemyCount === 'number', 'enemy count present');
  assert(welcome.campaign.victoryObjective?.kind === 'defeat_all', 'victory objective present');
  assert(Array.isArray(welcome.campaign.tags), 'campaign tags present');
  assert(
    Array.isArray(welcome.animations) &&
      welcome.animations.some(
        (animation) => animation.id === 'dnd_5e:animation.magic_missile',
      ),
    'Welcome delivers animation definitions',
  );
  console.log('joined campaign:', welcome.campaign.name, '· seat', welcome.seatId);
} finally {
  await room.close();
}

console.log('ROOM SMOKE OK');
