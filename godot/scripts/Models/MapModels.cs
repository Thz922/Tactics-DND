using System.Collections.Generic;

namespace TacticsDnd.Models;

public sealed class MapView
{
    public string Id { get; set; } = "";
    public int Version { get; set; }
    public int Width { get; set; }
    public int Height { get; set; }
    public int TileFt { get; set; } = 5;
    public string Diagonal { get; set; } = "flat";
    public string DiagonalCorners { get; set; } = "blocked";
    public List<MapGroundTile> GroundTiles { get; set; } = new();
    public List<MapWallTile> WallTiles { get; set; } = new();
    public List<MapViewLayer> Layers { get; set; } = new();

    public MapViewLayer? LayerAt(int z)
    {
        foreach (var layer in Layers)
        {
            if (layer.Z == z)
            {
                return layer;
            }
        }
        return null;
    }
}

public sealed class MapGroundTile
{
    public string Id { get; set; } = "";
    public string? Texture { get; set; }
    public bool Walkable { get; set; }
    public int? CostFt { get; set; }
    public int? HeightFt { get; set; }
    public bool BlocksSight { get; set; }
    public bool? Opaque { get; set; }
    public string? Lighting { get; set; }
    public List<string>? Tags { get; set; }

    public bool IsOpaque => Opaque != false;
}

public sealed class MapWallTile
{
    public string Id { get; set; } = "";
    public string? Texture { get; set; }
    public int? HeightFt { get; set; }
    public bool BlocksMovement { get; set; }
    public bool BlocksSight { get; set; }
    public string? Material { get; set; }
}

public sealed class MapViewLayer
{
    public int Z { get; set; }
    public string? Name { get; set; }
    public int HeightFt { get; set; } = 10;
    public int ElevationFt { get; set; }
    public List<int> Ground { get; set; } = new();
    public List<int> HorizontalWalls { get; set; } = new();
    public List<int> VerticalWalls { get; set; } = new();
}

public sealed class MapState
{
    public string Id { get; set; } = "";
    public int Version { get; set; }
    public List<MapObjectState> Objects { get; set; } = new();
    public List<AreaEffectState> Areas { get; set; } = new();
}

public sealed class MapObjectState
{
    public string Id { get; set; } = "";
    public string ObjectId { get; set; } = "";
    public int ContentVersion { get; set; }
    public int Z { get; set; } = 1;
    public int X { get; set; }
    public int Y { get; set; }
    public string? Edge { get; set; }
    public string Status { get; set; } = "active";
    public int Hp { get; set; }
    public int BaseMaxHp { get; set; }
    public bool? Open { get; set; }
    public bool? Locked { get; set; }
}

public sealed class AreaEffectState
{
    public string Id { get; set; } = "";
    public string AreaId { get; set; } = "";
    public int ContentVersion { get; set; }
    public string? SourceId { get; set; }
    public AimPoint Origin { get; set; } = new();
    public List<CellPos> Cells { get; set; } = new();
    public List<string> Tags { get; set; } = new();
    public RuntimeDuration Duration { get; set; } = new();
}
