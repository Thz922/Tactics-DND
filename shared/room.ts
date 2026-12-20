import { z } from 'zod';

/** 本机/局域网房间号发现（UDP 广播）；跨网络加入需要内网穿透（搁置）。 */
export const ROOM_DISCOVERY_PORT = 47891;
export const ROOM_DISCOVERY_VERSION = 1;

export const RoomCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9]{4}$/, 'room code must be 4 alphanumeric characters');
export type RoomCode = z.infer<typeof RoomCodeSchema>;

export const RoomDiscoveryQuerySchema = z
  .object({
    magic: z.literal('tactical5e.discover'),
    version: z.literal(ROOM_DISCOVERY_VERSION),
    roomCode: RoomCodeSchema,
  })
  .strict();
export type RoomDiscoveryQuery = z.infer<typeof RoomDiscoveryQuerySchema>;

export const RoomDiscoveryReplySchema = z
  .object({
    magic: z.literal('tactical5e.room'),
    version: z.literal(ROOM_DISCOVERY_VERSION),
    roomCode: RoomCodeSchema,
    wsPort: z.number().int().positive(),
    protocolVersion: z.number().int().positive(),
  })
  .strict();
export type RoomDiscoveryReply = z.infer<typeof RoomDiscoveryReplySchema>;

export function normalizeRoomCode(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
}
