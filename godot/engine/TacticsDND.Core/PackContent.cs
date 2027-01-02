using System.Text.Json.Nodes;
using TacticsDND.Core;

namespace TacticsDND.Core;

public sealed class PackMetadata
{
    public string Id { get; init; } = "unknown";
    public string Version { get; init; } = "0.0.0";
    public string Name { get; init; } = "Unknown Pack";
    public List<string> Authors { get; init; } = new() { "Unknown" };
}

public sealed class PackContent
{
    public PackMetadata Pack { get; init; } = new();
    public DefinitionRegistry Effects { get; init; } = new();
    public DefinitionRegistry Conditions { get; init; } = new();
    public DefinitionRegistry AreaEffects { get; init; } = new();
    public DefinitionRegistry Items { get; init; } = new();
    public DefinitionRegistry Units { get; init; } = new();
    public DefinitionRegistry Characters { get; init; } = new();
    public DefinitionRegistry Spells { get; init; } = new();
    public DefinitionRegistry Objects { get; init; } = new();
    public MapRegistry Maps { get; init; } = new();
    public DefinitionRegistry Campaigns { get; init; } = new();
    public List<JsonObject> Animations { get; init; } = new();
}
