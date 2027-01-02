using System.IO.Compression;

namespace TacticsDND.Content;

/// <summary>Thrown when a map .tiles binary payload is malformed or fails validation.</summary>
public sealed class TileCodecException : Exception
{
    public TileCodecException(string message) : base(message) { }
}

public sealed class TileLayerPlanes
{
    public int Z { get; set; }
    public ushort[] Ground { get; set; } = Array.Empty<ushort>();
    public ushort[] Horizontal { get; set; } = Array.Empty<ushort>();
    public ushort[] Vertical { get; set; } = Array.Empty<ushort>();
}

public sealed class TileCodecInput
{
    public int Width { get; set; }
    public int Height { get; set; }
    public int TileFt { get; set; }
    public int GroundTypeCount { get; set; }
    public int WallTypeCount { get; set; }
    public List<TileLayerPlanes> Layers { get; set; } = new();
}

public sealed class DecodedTiles
{
    public int Width { get; init; }
    public int Height { get; init; }
    public int TileFt { get; init; }
    public int GroundTypeCount { get; init; }
    public int WallTypeCount { get; init; }
    public string Compression { get; init; } = "none";
    /// <summary>FNV-1a 32-bit hash of the uncompressed logical payload (8 lowercase hex digits).</summary>
    public string Hash { get; init; } = "";
    public List<TileLayerPlanes> Layers { get; init; } = new();
}

/// <summary>
/// Map .tiles binary payload codec (formatVersion 1): little-endian header +
/// per-layer ground/horizontal/vertical RLE planes, optional gzip payload.
/// Pure byte logic (gzip callbacks injected).
/// </summary>
public static class TileCodec
{
    public static readonly byte[] FileMagic = { 0x54, 0x35, 0x4d, 0x50 }; // "T5MP"
    public const int FormatVersion = 1;
    public const int HeaderSize = 24;
    private const int FlagGzip = 0x0001;
    private const int MaxFileBytes = 64 * 1024 * 1024;
    private const int MaxPayloadBytes = 128 * 1024 * 1024;
    private const int MaxCellsPerPlane = 256 * 256 * 17;

    private sealed class ByteWriter
    {
        private readonly List<byte> _bytes = new();

        public void U8(int value) => _bytes.Add((byte)(value & 0xff));

        public void U16(int value)
        {
            _bytes.Add((byte)(value & 0xff));
            _bytes.Add((byte)((value >> 8) & 0xff));
        }

        public void U32(long value)
        {
            _bytes.Add((byte)(value & 0xff));
            _bytes.Add((byte)((value >> 8) & 0xff));
            _bytes.Add((byte)((value >> 16) & 0xff));
            _bytes.Add((byte)((value >> 24) & 0xff));
        }

        public byte[] ToArray() => _bytes.ToArray();
    }

    private sealed class ByteReader
    {
        private readonly byte[] _bytes;
        private int _offset;

        public ByteReader(byte[] bytes) => _bytes = bytes;

        public int Remaining => _bytes.Length - _offset;

        public int U16()
        {
            if (Remaining < 2) throw new TileCodecException("BINARY_PAYLOAD_TRUNCATED");
            var value = _bytes[_offset] | (_bytes[_offset + 1] << 8);
            _offset += 2;
            return value;
        }

        public long U32()
        {
            if (Remaining < 4) throw new TileCodecException("BINARY_PAYLOAD_TRUNCATED");
            var value = (long)(_bytes[_offset]
                | (_bytes[_offset + 1] << 8)
                | (_bytes[_offset + 2] << 16)
                | (_bytes[_offset + 3] << 24)) & 0xffffffffL;
            _offset += 4;
            return value;
        }
    }

    public static string Fnv1aBytes(byte[] bytes)
    {
        var hash = 0x811c9dc5u;
        foreach (var b in bytes)
        {
            hash ^= b;
            hash = unchecked(hash * 0x01000193u);
        }
        return hash.ToString("x8");
    }

    public static byte[] GzipCompress(byte[] data)
    {
        using var output = new MemoryStream();
        using (var gzip = new GZipStream(output, CompressionLevel.Optimal, leaveOpen: true))
        {
            gzip.Write(data, 0, data.Length);
        }
        return output.ToArray();
    }

    public static byte[] GzipDecompress(byte[] data)
    {
        using var input = new MemoryStream(data, writable: false);
        using var gzip = new GZipStream(input, CompressionMode.Decompress);
        using var output = new MemoryStream();
        gzip.CopyTo(output);
        return output.ToArray();
    }

    private static (int Ground, int Horizontal, int Vertical) ExpectedLengths(int width, int height)
        => (width * height, width * (height + 1), (width + 1) * height);

    private static void WritePlane(ByteWriter writer, ushort[] plane, int expected)
    {
        if (plane.Length != expected)
            throw new TileCodecException($"BINARY_PLANE_LENGTH:{plane.Length}!={expected}");
        var runs = new List<(int Value, long Count)>();
        var current = -1;
        var count = 0;
        foreach (var value in plane)
        {
            if (value == current)
            {
                count++;
            }
            else
            {
                if (count > 0) runs.Add((current, count));
                current = value;
                count = 1;
            }
        }
        if (count > 0) runs.Add((current, count));
        writer.U32(runs.Count);
        foreach (var (value, runLength) in runs)
        {
            writer.U16(value);
            writer.U32(runLength);
        }
    }

    private static ushort[] ReadPlane(ByteReader reader, int expected, int typeCount)
    {
        if (expected <= 0 || expected > MaxCellsPerPlane)
            throw new TileCodecException($"BINARY_PLANE_SIZE_INVALID:{expected}");
        var runCount = reader.U32();
        if (runCount > expected)
            throw new TileCodecException($"BINARY_RLE_RUNS_INVALID:{runCount}>{expected}");
        var plane = new ushort[expected];
        var cursor = 0;
        for (var run = 0; run < runCount; run++)
        {
            var value = reader.U16();
            var length = reader.U32();
            if (value >= typeCount)
                throw new TileCodecException($"BINARY_TILE_INDEX_INVALID:{value}>={typeCount}");
            if (length <= 0 || length > expected - cursor)
                throw new TileCodecException($"BINARY_RLE_LENGTH_INVALID:{cursor}+{length}!={expected}");
            for (var i = 0; i < length; i++) plane[cursor + i] = (ushort)value;
            cursor += (int)length;
        }
        if (cursor != expected)
            throw new TileCodecException($"BINARY_RLE_LENGTH_MISMATCH:{cursor}!={expected}");
        return plane;
    }

    private static byte[] WriteHeader(int flags, int width, int height, int tileFt, int groundTypeCount, int wallTypeCount, int layerCount)
    {
        var writer = new ByteWriter();
        foreach (var b in FileMagic) writer.U8(b);
        writer.U16(FormatVersion);
        writer.U16(flags);
        writer.U16(width);
        writer.U16(height);
        writer.U16(layerCount);
        writer.U16(tileFt);
        writer.U16(groundTypeCount);
        writer.U16(wallTypeCount);
        writer.U32(0);
        return writer.ToArray();
    }

    private static void ValidateInputDimensions(TileCodecInput input)
    {
        if (input.Width < 1 || input.Height < 1 || input.Width > 256 || input.Height > 256)
            throw new TileCodecException($"BINARY_DIMENSIONS_INVALID:{input.Width}x{input.Height}");
        if (input.TileFt < 1 || input.TileFt > 65535)
            throw new TileCodecException($"BINARY_TILE_FT_INVALID:{input.TileFt}");
        if (input.GroundTypeCount < 1 || input.GroundTypeCount > 65535 ||
            input.WallTypeCount < 1 || input.WallTypeCount > 65535)
            throw new TileCodecException("BINARY_TYPE_COUNT_INVALID");
        if (input.Layers.Count < 1 || input.Layers.Count > 16)
            throw new TileCodecException($"BINARY_LAYER_COUNT_INVALID:{input.Layers.Count}");
    }

    private static byte[] BuildLogicalPayload(TileCodecInput input)
    {
        ValidateInputDimensions(input);
        var expected = ExpectedLengths(input.Width, input.Height);
        var writer = new ByteWriter();
        foreach (var layer in input.Layers)
        {
            if (layer.Z < 1 || layer.Z > 65535)
                throw new TileCodecException($"BINARY_LAYER_Z_INVALID:{layer.Z}");
            writer.U16(layer.Z);
            WritePlane(writer, layer.Ground, expected.Ground);
            WritePlane(writer, layer.Horizontal, expected.Horizontal);
            WritePlane(writer, layer.Vertical, expected.Vertical);
        }
        return writer.ToArray();
    }

    public static (byte[] Bytes, string Hash) Encode(
        TileCodecInput input,
        string compression,
        Func<byte[], byte[]>? compressGzip = null)
    {
        var payload = BuildLogicalPayload(input);
        var hash = Fnv1aBytes(payload);
        var stored = payload;
        var flags = 0;
        if (compression == "gzip")
        {
            if (compressGzip is null) throw new TileCodecException("BINARY_GZIP_UNAVAILABLE");
            stored = compressGzip(payload);
            flags |= FlagGzip;
        }
        else if (compression != "none")
        {
            throw new TileCodecException($"BINARY_COMPRESSION_INVALID:{compression}");
        }
        var header = WriteHeader(flags, input.Width, input.Height, input.TileFt, input.GroundTypeCount, input.WallTypeCount, input.Layers.Count);
        var bytes = new byte[header.Length + stored.Length];
        Buffer.BlockCopy(header, 0, bytes, 0, header.Length);
        Buffer.BlockCopy(stored, 0, bytes, header.Length, stored.Length);
        if (bytes.Length > MaxFileBytes)
            throw new TileCodecException($"BINARY_FILE_TOO_LARGE:{bytes.Length}");
        return (bytes, hash);
    }

    public static DecodedTiles Decode(byte[] bytes, Func<byte[], byte[]>? decompressGzip = null)
    {
        if (bytes.Length > MaxFileBytes)
            throw new TileCodecException($"BINARY_FILE_TOO_LARGE:{bytes.Length}");
        if (bytes.Length < HeaderSize)
            throw new TileCodecException("BINARY_HEADER_TRUNCATED");
        for (var i = 0; i < FileMagic.Length; i++)
        {
            if (bytes[i] != FileMagic[i]) throw new TileCodecException("BINARY_MAGIC_INVALID");
        }
        int ReadU16(int offset) => bytes[offset] | (bytes[offset + 1] << 8);
        var version = ReadU16(4);
        if (version != FormatVersion) throw new TileCodecException($"BINARY_FORMAT_VERSION:{version}");
        var flags = ReadU16(6);
        if ((flags & ~FlagGzip) != 0) throw new TileCodecException($"BINARY_FLAGS_INVALID:{flags}");
        var width = ReadU16(8);
        var height = ReadU16(10);
        var layerCount = ReadU16(12);
        var tileFt = ReadU16(14);
        var groundTypeCount = ReadU16(16);
        var wallTypeCount = ReadU16(18);
        var dimensions = new TileCodecInput
        {
            Width = width,
            Height = height,
            TileFt = tileFt,
            GroundTypeCount = groundTypeCount,
            WallTypeCount = wallTypeCount,
            Layers = Enumerable.Range(0, layerCount).Select(_ => new TileLayerPlanes()).ToList(),
        };
        ValidateInputDimensions(dimensions);

        var compression = (flags & FlagGzip) != 0 ? "gzip" : "none";
        byte[] payload = bytes[HeaderSize..];
        if (compression == "gzip")
        {
            if (decompressGzip is null) throw new TileCodecException("BINARY_GZIP_UNAVAILABLE");
            try
            {
                payload = decompressGzip(payload);
            }
            catch
            {
                throw new TileCodecException("BINARY_GZIP_INVALID");
            }
        }
        if (payload.Length > MaxPayloadBytes)
            throw new TileCodecException($"BINARY_PAYLOAD_TOO_LARGE:{payload.Length}");
        var hash = Fnv1aBytes(payload);

        var expected = ExpectedLengths(width, height);
        var reader = new ByteReader(payload);
        var layers = new List<TileLayerPlanes>();
        var seenZ = new HashSet<int>();
        for (var index = 0; index < layerCount; index++)
        {
            var z = reader.U16();
            if (z < 1 || seenZ.Contains(z)) throw new TileCodecException($"BINARY_LAYER_Z_INVALID:{z}");
            seenZ.Add(z);
            var ground = ReadPlane(reader, expected.Ground, groundTypeCount);
            var horizontal = ReadPlane(reader, expected.Horizontal, wallTypeCount);
            var vertical = ReadPlane(reader, expected.Vertical, wallTypeCount);
            layers.Add(new TileLayerPlanes { Z = z, Ground = ground, Horizontal = horizontal, Vertical = vertical });
        }
        if (reader.Remaining != 0)
            throw new TileCodecException($"BINARY_PAYLOAD_TRAILING_BYTES:{reader.Remaining}");

        return new DecodedTiles
        {
            Width = width,
            Height = height,
            TileFt = tileFt,
            GroundTypeCount = groundTypeCount,
            WallTypeCount = wallTypeCount,
            Compression = compression,
            Hash = hash,
            Layers = layers,
        };
    }
}
