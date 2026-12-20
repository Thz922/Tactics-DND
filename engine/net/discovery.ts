import { createSocket, type Socket } from 'node:dgram';

import { PROTOCOL_VERSION } from '../../shared/protocol.ts';
import {
  ROOM_DISCOVERY_PORT,
  ROOM_DISCOVERY_VERSION,
  RoomDiscoveryQuerySchema,
} from '../../shared/room.ts';

export interface RoomDiscoveryResponder {
  port: number;
  close(): Promise<void>;
}

/**
 * 主机房间的本机/局域网 UDP 发现响应器。
 * 只应答房间号匹配的查询；跨网络加入仍需要内网穿透（当前搁置）。
 */
export function startRoomDiscoveryResponder(options: {
  roomCode: string;
  wsPort: number;
  port?: number;
}): Promise<RoomDiscoveryResponder> {
  return new Promise((resolve, reject) => {
    const socket: Socket = createSocket({ type: 'udp4', reuseAddr: true });
    const expectedCode = options.roomCode.toUpperCase();
    let settled = false;

    socket.once('error', (error) => {
      if (!settled) {
        settled = true;
        try {
          socket.close();
        } catch {
          // ignore close errors before bind completes
        }
        reject(error);
      }
    });

    socket.on('message', (message, rinfo) => {
      try {
        const parsed = RoomDiscoveryQuerySchema.safeParse(
          JSON.parse(message.toString('utf8')),
        );
        if (!parsed.success || parsed.data.roomCode !== expectedCode) {
          return;
        }
        const reply = JSON.stringify({
          magic: 'tactical5e.room',
          version: ROOM_DISCOVERY_VERSION,
          roomCode: expectedCode,
          wsPort: options.wsPort,
          protocolVersion: PROTOCOL_VERSION,
        });
        socket.send(reply, rinfo.port, rinfo.address, () => {
          // 忽略单次回复失败（对端可能已关闭）。
        });
      } catch {
        // 忽略非本协议报文。
      }
    });

    socket.bind(options.port ?? ROOM_DISCOVERY_PORT, '0.0.0.0', () => {
      if (settled) {
        return;
      }
      settled = true;
      const address = socket.address();
      resolve({
        port: typeof address === 'object' && address !== null ? address.port : ROOM_DISCOVERY_PORT,
        close: () =>
          new Promise<void>((done) => {
            try {
              socket.close(() => done());
            } catch {
              done();
            }
          }),
      });
    });
  });
}
