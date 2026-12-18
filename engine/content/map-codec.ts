/**
 * 地图 tile 二进制负载（.tiles，formatVersion 1）。
 *
 * 这只是作者网格（base + overlays）的派生压缩表示：
 * 小端头 + 每层 地面/水平墙/垂直墙 三个平面的 RLE 段；可选 gzip 压缩负载。
 * 纯字节逻辑，不读文件、不引入 node:zlib（由 loader / 工具提供压缩回调）。
 */

export const TILE_FILE_MAGIC = [0x54, 0x35, 0x4d, 0x50] as const; // "T5MP"
export const TILE_FORMAT_VERSION = 1;
export const TILE_HEADER_SIZE = 24;
const FLAG_GZIP = 0x0001;
const MAX_FILE_BYTES = 64 * 1024 * 1024;
const MAX_PAYLOAD_BYTES = 128 * 1024 * 1024;
const MAX_CELLS_PER_PLANE = 256 * 256 * 17;

export type TileCompression = 'none' | 'gzip';

export interface TileLayerPlanes {
  z: number;
  ground: Uint16Array;
  horizontal: Uint16Array;
  vertical: Uint16Array;
}

export interface TileCodecInput {
  width: number;
  height: number;
  tileFt: number;
  groundTypeCount: number;
  wallTypeCount: number;
  layers: TileLayerPlanes[];
}

export interface DecodedTiles {
  width: number;
  height: number;
  tileFt: number;
  groundTypeCount: number;
  wallTypeCount: number;
  compression: TileCompression;
  /** 未压缩逻辑负载的 FNV-1a 32 位哈希（8 位小写 hex）。 */
  hash: string;
  layers: TileLayerPlanes[];
}

export class TileCodecError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TileCodecError';
  }
}

class ByteWriter {
  private buffer: Uint8Array;
  private length = 0;

  constructor(initial = 256) {
    this.buffer = new Uint8Array(initial);
  }

  private ensure(extra: number): void {
    if (this.length + extra <= this.buffer.length) {
      return;
    }
    let capacity = this.buffer.length;
    while (capacity < this.length + extra) {
      capacity *= 2;
    }
    const next = new Uint8Array(capacity);
    next.set(this.buffer.subarray(0, this.length));
    this.buffer = next;
  }

  u8(value: number): void {
    this.ensure(1);
    this.buffer[this.length] = value & 0xff;
    this.length += 1;
  }

  u16(value: number): void {
    this.ensure(2);
    this.buffer[this.length] = value & 0xff;
    this.buffer[this.length + 1] = (value >>> 8) & 0xff;
    this.length += 2;
  }

  u32(value: number): void {
    this.ensure(4);
    this.buffer[this.length] = value & 0xff;
    this.buffer[this.length + 1] = (value >>> 8) & 0xff;
    this.buffer[this.length + 2] = (value >>> 16) & 0xff;
    this.buffer[this.length + 3] = (value >>> 24) & 0xff;
    this.length += 4;
  }

  bytes(): Uint8Array {
    return this.buffer.slice(0, this.length);
  }
}

class ByteReader {
  private readonly bytes: Uint8Array;
  private readonly view: DataView;
  private offset = 0;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  get remaining(): number {
    return this.bytes.byteLength - this.offset;
  }

  u16(): number {
    if (this.remaining < 2) {
      throw new TileCodecError('BINARY_PAYLOAD_TRUNCATED');
    }
    const value = this.view.getUint16(this.offset, true);
    this.offset += 2;
    return value;
  }

  u32(): number {
    if (this.remaining < 4) {
      throw new TileCodecError('BINARY_PAYLOAD_TRUNCATED');
    }
    const value = this.view.getUint32(this.offset, true);
    this.offset += 4;
    return value;
  }
}

export function fnv1aBytes(bytes: Uint8Array): string {
  let hash = 0x811c9dc5;
  for (const byte of bytes) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function expectedLengths(width: number, height: number): {
  ground: number;
  horizontal: number;
  vertical: number;
} {
  return {
    ground: width * height,
    horizontal: width * (height + 1),
    vertical: (width + 1) * height,
  };
}

function writePlane(writer: ByteWriter, plane: Uint16Array, expected: number): void {
  if (plane.length !== expected) {
    throw new TileCodecError(`BINARY_PLANE_LENGTH:${plane.length}!=${expected}`);
  }
  const runs: Array<[number, number]> = [];
  let current = -1;
  let count = 0;
  for (const value of plane) {
    if (value === current) {
      count += 1;
    } else {
      if (count > 0) {
        runs.push([current, count]);
      }
      current = value;
      count = 1;
    }
  }
  if (count > 0) {
    runs.push([current, count]);
  }
  writer.u32(runs.length);
  for (const [value, runLength] of runs) {
    writer.u16(value);
    writer.u32(runLength);
  }
}

function readPlane(
  reader: ByteReader,
  expected: number,
  typeCount: number,
): Uint16Array {
  if (expected <= 0 || expected > MAX_CELLS_PER_PLANE) {
    throw new TileCodecError(`BINARY_PLANE_SIZE_INVALID:${expected}`);
  }
  const runCount = reader.u32();
  if (runCount > expected) {
    throw new TileCodecError(`BINARY_RLE_RUNS_INVALID:${runCount}>${expected}`);
  }
  const plane = new Uint16Array(expected);
  let cursor = 0;
  for (let run = 0; run < runCount; run += 1) {
    const value = reader.u16();
    const length = reader.u32();
    if (value >= typeCount) {
      throw new TileCodecError(`BINARY_TILE_INDEX_INVALID:${value}>=${typeCount}`);
    }
    if (length <= 0 || cursor + length > expected) {
      throw new TileCodecError(`BINARY_RLE_LENGTH_INVALID:${cursor}+${length}!=${expected}`);
    }
    plane.fill(value, cursor, cursor + length);
    cursor += length;
  }
  if (cursor !== expected) {
    throw new TileCodecError(`BINARY_RLE_LENGTH_MISMATCH:${cursor}!=${expected}`);
  }
  return plane;
}

function writeHeader(
  flags: number,
  input: Pick<
    TileCodecInput,
    'width' | 'height' | 'tileFt' | 'groundTypeCount' | 'wallTypeCount' | 'layers'
  >,
): Uint8Array {
  const writer = new ByteWriter(TILE_HEADER_SIZE);
  for (const byte of TILE_FILE_MAGIC) {
    writer.u8(byte);
  }
  writer.u16(TILE_FORMAT_VERSION);
  writer.u16(flags);
  writer.u16(input.width);
  writer.u16(input.height);
  writer.u16(input.layers.length);
  writer.u16(input.tileFt);
  writer.u16(input.groundTypeCount);
  writer.u16(input.wallTypeCount);
  writer.u32(0);
  return writer.bytes();
}

function validateInputDimensions(input: TileCodecInput): void {
  if (
    !Number.isInteger(input.width) ||
    !Number.isInteger(input.height) ||
    input.width < 1 ||
    input.height < 1 ||
    input.width > 256 ||
    input.height > 256
  ) {
    throw new TileCodecError(`BINARY_DIMENSIONS_INVALID:${input.width}x${input.height}`);
  }
  if (!Number.isInteger(input.tileFt) || input.tileFt < 1 || input.tileFt > 65535) {
    throw new TileCodecError(`BINARY_TILE_FT_INVALID:${input.tileFt}`);
  }
  if (
    input.groundTypeCount < 1 ||
    input.groundTypeCount > 65535 ||
    input.wallTypeCount < 1 ||
    input.wallTypeCount > 65535
  ) {
    throw new TileCodecError('BINARY_TYPE_COUNT_INVALID');
  }
  if (input.layers.length < 1 || input.layers.length > 16) {
    throw new TileCodecError(`BINARY_LAYER_COUNT_INVALID:${input.layers.length}`);
  }
}

function buildLogicalPayload(input: TileCodecInput): Uint8Array {
  validateInputDimensions(input);
  const expected = expectedLengths(input.width, input.height);
  const writer = new ByteWriter();
  for (const layer of input.layers) {
    if (!Number.isInteger(layer.z) || layer.z < 1 || layer.z > 65535) {
      throw new TileCodecError(`BINARY_LAYER_Z_INVALID:${layer.z}`);
    }
    writer.u16(layer.z);
    writePlane(writer, layer.ground, expected.ground);
    writePlane(writer, layer.horizontal, expected.horizontal);
    writePlane(writer, layer.vertical, expected.vertical);
  }
  return writer.bytes();
}

export function encodeTileFile(
  input: TileCodecInput,
  compression: TileCompression,
  compressGzip?: (bytes: Uint8Array) => Uint8Array,
): { bytes: Uint8Array; hash: string } {
  const payload = buildLogicalPayload(input);
  const hash = fnv1aBytes(payload);
  let stored = payload;
  let flags = 0;
  if (compression === 'gzip') {
    if (!compressGzip) {
      throw new TileCodecError('BINARY_GZIP_UNAVAILABLE');
    }
    stored = compressGzip(payload);
    flags |= FLAG_GZIP;
  }
  const header = writeHeader(flags, input);
  const bytes = new Uint8Array(header.byteLength + stored.byteLength);
  bytes.set(header, 0);
  bytes.set(stored, header.byteLength);
  if (bytes.byteLength > MAX_FILE_BYTES) {
    throw new TileCodecError(`BINARY_FILE_TOO_LARGE:${bytes.byteLength}`);
  }
  return { bytes, hash };
}

export function decodeTileFile(
  bytes: Uint8Array,
  decompressGzip?: (bytes: Uint8Array) => Uint8Array,
): DecodedTiles {
  if (bytes.byteLength > MAX_FILE_BYTES) {
    throw new TileCodecError(`BINARY_FILE_TOO_LARGE:${bytes.byteLength}`);
  }
  if (bytes.byteLength < TILE_HEADER_SIZE) {
    throw new TileCodecError('BINARY_HEADER_TRUNCATED');
  }
  for (let index = 0; index < TILE_FILE_MAGIC.length; index += 1) {
    if (bytes[index] !== TILE_FILE_MAGIC[index]) {
      throw new TileCodecError('BINARY_MAGIC_INVALID');
    }
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = view.getUint16(4, true);
  if (version !== TILE_FORMAT_VERSION) {
    throw new TileCodecError(`BINARY_FORMAT_VERSION:${version}`);
  }
  const flags = view.getUint16(6, true);
  if ((flags & ~FLAG_GZIP) !== 0) {
    throw new TileCodecError(`BINARY_FLAGS_INVALID:${flags}`);
  }
  const width = view.getUint16(8, true);
  const height = view.getUint16(10, true);
  const layerCount = view.getUint16(12, true);
  const tileFt = view.getUint16(14, true);
  const groundTypeCount = view.getUint16(16, true);
  const wallTypeCount = view.getUint16(18, true);
  validateInputDimensions({
    width,
    height,
    tileFt,
    groundTypeCount,
    wallTypeCount,
    layers: new Array(layerCount),
  });

  const compression: TileCompression = (flags & FLAG_GZIP) !== 0 ? 'gzip' : 'none';
  let payload = bytes.subarray(TILE_HEADER_SIZE);
  if (compression === 'gzip') {
    if (!decompressGzip) {
      throw new TileCodecError('BINARY_GZIP_UNAVAILABLE');
    }
    try {
      payload = decompressGzip(payload);
    } catch {
      throw new TileCodecError('BINARY_GZIP_INVALID');
    }
  }
  if (payload.byteLength > MAX_PAYLOAD_BYTES) {
    throw new TileCodecError(`BINARY_PAYLOAD_TOO_LARGE:${payload.byteLength}`);
  }
  const hash = fnv1aBytes(payload);

  const expected = expectedLengths(width, height);
  const reader = new ByteReader(payload);
  const layers: TileLayerPlanes[] = [];
  const seenZ = new Set<number>();
  for (let index = 0; index < layerCount; index += 1) {
    const z = reader.u16();
    if (z < 1 || seenZ.has(z)) {
      throw new TileCodecError(`BINARY_LAYER_Z_INVALID:${z}`);
    }
    seenZ.add(z);
    const ground = readPlane(reader, expected.ground, groundTypeCount);
    const horizontal = readPlane(reader, expected.horizontal, wallTypeCount);
    const vertical = readPlane(reader, expected.vertical, wallTypeCount);
    layers.push({ z, ground, horizontal, vertical });
  }
  if (reader.remaining !== 0) {
    throw new TileCodecError(`BINARY_PAYLOAD_TRAILING_BYTES:${reader.remaining}`);
  }

  return {
    width,
    height,
    tileFt,
    groundTypeCount,
    wallTypeCount,
    compression,
    hash,
    layers,
  };
}
