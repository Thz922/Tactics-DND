using System.Collections.Generic;
using System.Text.Json.Nodes;
using TacticsDnd.Models;

namespace TacticsDnd.Board;

/// <summary>声明式动画注册表：按 id 或来源 binding 查找（移植 src/animations/registry.ts）。</summary>
public sealed class AnimationRegistry
{
    private readonly Dictionary<string, AnimationDefinition> _byId = new();
    private readonly Dictionary<string, AnimationDefinition> _byBinding = new();
    private readonly List<AnimationDefinition> _all = new();

    public void Load(IEnumerable<JsonObject> rawDefinitions)
    {
        _byId.Clear();
        _byBinding.Clear();
        _all.Clear();
        foreach (var raw in rawDefinitions)
        {
            var definition = JsonModel.FromNode<AnimationDefinition>(raw);
            if (definition == null || string.IsNullOrEmpty(definition.Id) || definition.DurationMs <= 0)
            {
                continue;
            }
            if (_byId.ContainsKey(definition.Id))
            {
                continue;
            }
            if (definition.Layers == null) definition.Layers = new();
            _byId[definition.Id] = definition;
            _all.Add(definition);
            if (definition.Bindings == null) continue;
            foreach (var binding in definition.Bindings)
            {
                var key = BindingKey(binding.Kind, binding.Id);
                if (!_byBinding.ContainsKey(key))
                {
                    _byBinding[key] = definition;
                }
            }
        }
    }

    public AnimationDefinition? Get(string? id)
    {
        if (string.IsNullOrEmpty(id)) return null;
        return _byId.TryGetValue(id, out var definition) ? definition : null;
    }

    public AnimationDefinition? FindBinding(string kind, string id)
    {
        return _byBinding.TryGetValue(BindingKey(kind, id), out var definition) ? definition : null;
    }

    public IReadOnlyList<AnimationDefinition> List() => _all;

    public static string BindingKey(string kind, string id) => kind + "\u0000" + id;
}
