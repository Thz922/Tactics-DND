import { randomUUID } from 'node:crypto';

import { WebSocket, WebSocketServer } from 'ws';

import {
  ClientMessageSchema,
  PROTOCOL_VERSION,
  type ServerMessageBody,
} from '../../shared/protocol.ts';
import type { GameHub } from './hub.ts';

export interface WsServerOptions {
  host: string;
  port: number;
  hub: GameHub;
}

export interface RunningWsServer {
  server: WebSocketServer;
  port: number;
  close(): Promise<void>;
}

/**
 * 把传输无关的 GameHub 挂到 WebSocket。
 * 只负责：JSON 解析、zod 校验、per-peer seq/ack、连接生命周期。
 */
export function startWsServer(options: WsServerOptions): Promise<RunningWsServer> {
  return new Promise((resolve, reject) => {
    const server = new WebSocketServer({ host: options.host, port: options.port });
    const joined = new Set<string>();

    server.once('error', reject);

    server.on('connection', (socket: WebSocket) => {
      const peerId = randomUUID();
      let seq = 0;
      let ackSeq = 0;

      const send = (body: ServerMessageBody): void => {
        if (socket.readyState !== WebSocket.OPEN) {
          return;
        }
        seq += 1;
        socket.send(
          JSON.stringify({
            v: PROTOCOL_VERSION,
            seq,
            ackSeq,
            kind: body.kind,
            payload: body.payload,
          }),
        );
      };

      const rejectToken = (detail: string): void => {
        send({ kind: 'Rejected', payload: { reason: 'BAD_TOKEN', mismatches: [], detail } });
      };

      socket.on('message', (raw) => {
        let parsed: unknown;
        try {
          parsed = JSON.parse(raw.toString());
        } catch {
          rejectToken('malformed json');
          return;
        }

        const result = ClientMessageSchema.safeParse(parsed);
        if (!result.success) {
          rejectToken('malformed message');
          return;
        }

        if (result.data.v !== PROTOCOL_VERSION) {
          send({
            kind: 'Rejected',
            payload: {
              reason: 'VERSION_MISMATCH',
              mismatches: [],
              detail: `envelope v=${result.data.v}`,
            },
          });
          return;
        }

        ackSeq = result.data.seq;

        if (result.data.kind === 'Join') {
          const outcome = options.hub.join(peerId, send, result.data.payload);
          if (outcome.ok) {
            joined.add(peerId);
          } else {
            send({ kind: 'Rejected', payload: outcome.rejected });
          }
          return;
        }

        if (!joined.has(peerId)) {
          rejectToken('not joined');
          return;
        }

        options.hub.handle(peerId, result.data);
      });

      socket.on('close', () => {
        joined.delete(peerId);
        options.hub.removePeer(peerId);
      });

      socket.on('error', () => {
        joined.delete(peerId);
        options.hub.removePeer(peerId);
      });
    });

    server.once('listening', () => {
      const address = server.address();
      const port = typeof address === 'object' && address !== null ? address.port : options.port;

      resolve({
        server,
        port,
        close: () =>
          new Promise<void>((done) => {
            for (const client of server.clients) {
              client.terminate();
            }
            server.close(() => done());
          }),
      });
    });
  });
}
