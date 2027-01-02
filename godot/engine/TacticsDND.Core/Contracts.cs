using System.Text.Json.Nodes;

namespace TacticsDND.Core;

/// <summary>只读定义注册表（Effect/Condition/AreaEffect/Item/Unit/Character/Spell 等）。</summary>
public sealed class DefinitionRegistry
{
    private readonly Dictionary<string, JsonObject> _byId = new();

    public DefinitionRegistry() { }

    public DefinitionRegistry(IEnumerable<JsonObject> definitions)
    {
        foreach (var definition in definitions)
        {
            var id = J.Str(definition, "id");
            _byId[id] = definition;
        }
    }

    public void Put(string id, JsonObject definition) => _byId[id] = definition;

    public JsonObject? Get(string id) => _byId.TryGetValue(id, out var definition) ? definition : null;

    public string[] Ids() => _byId.Keys.OrderBy(key => key, StringComparer.Ordinal).ToArray();

    public bool Contains(string id) => _byId.ContainsKey(id);
}

public interface IProbeLookup
{
    bool Has(string id);
}
