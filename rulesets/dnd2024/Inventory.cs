using System.Text.Json.Nodes;
using TacticsDND.Core;

namespace TacticsDND.Rulesets.Dnd2024;

public sealed class ItemUseStateChange
{
    public bool Consumed { get; init; }
    public bool Broken { get; init; }
    public int QuantityAfter { get; init; }
    public int? UsesRemaining { get; init; }
    public int? DurabilityAfter { get; init; }
}

/// <summary>运行期背包：从内容定义初始化，按容器路径查找与扣减；所有操作均为纯 JSON 变换。</summary>
public static class Inventory
{
    public sealed class EntryRef
    {
        public int[] Path { get; init; } = Array.Empty<int>();
        public JsonObject Entry { get; init; } = new();
        public JsonObject ParentBackpack { get; init; } = new();
    }

    public static JsonArray PathArray(int[] path) => new(path.Select(index => (JsonNode?)JsonValue.Create(index)).ToArray());

    public static int[]? ReadPath(JsonNode? node)
    {
        if (node is not JsonArray array) return null;
        var path = new int[array.Count];
        for (var i = 0; i < array.Count; i++)
        {
            if (array[i] is not JsonValue value || !value.TryGetValue<int>(out var index) || index < 0) return null;
            path[i] = index;
        }
        return path;
    }

    private static JsonObject InitializeEntry(JsonObject definitionEntry, DefinitionRegistry? items)
    {
        var itemId = J.Str(definitionEntry, "itemId");
        var entry = new JsonObject
        {
            ["itemId"] = itemId,
            ["quantity"] = Math.Max(1, J.Int(definitionEntry, "quantity", 1)),
        };
        var item = items?.Get(itemId);
        var uses = item is null ? null : J.GetObj(item, "uses");
        if (uses is not null && uses.ContainsKey("max"))
        {
            entry["usesRemaining"] = Math.Max(0, J.Int(uses, "max"));
        }
        var durability = item is null ? null : J.GetObj(item, "durability");
        if (durability is not null && durability.ContainsKey("max"))
        {
            var max = Math.Max(1, J.Int(durability, "max"));
            entry["durability"] = max;
            entry["maxDurability"] = max;
        }
        if (definitionEntry["container"] is JsonObject container)
        {
            entry["container"] = InitializeBackpack(container, items) ?? new JsonObject { ["entries"] = new JsonArray() };
        }
        return entry;
    }

    /// <summary>把内容定义背包复制为运行期背包并写入 usesRemaining / durability 初值。</summary>
    public static JsonObject? InitializeBackpack(JsonObject? definitionBackpack, DefinitionRegistry? items)
    {
        if (definitionBackpack is null) return null;
        var backpack = new JsonObject();
        if (definitionBackpack["capacity"] is JsonObject capacity)
        {
            backpack["capacity"] = capacity.DeepClone();
        }
        var entries = new JsonArray();
        foreach (var entry in J.ArrAt(definitionBackpack, "entries").OfType<JsonObject>())
        {
            entries.Add(InitializeEntry(entry, items));
        }
        backpack["entries"] = entries;
        return backpack;
    }

    public static List<EntryRef> Flatten(JsonObject? backpack)
    {
        var result = new List<EntryRef>();
        void Visit(JsonObject current, List<int> path)
        {
            var entries = J.ArrAt(current, "entries");
            for (var i = 0; i < entries.Count; i++)
            {
                if (entries[i] is not JsonObject entry) continue;
                var entryPath = new List<int>(path) { i };
                result.Add(new EntryRef
                {
                    Path = entryPath.ToArray(),
                    Entry = entry,
                    ParentBackpack = current,
                });
                if (entry["container"] is JsonObject container)
                {
                    Visit(container, entryPath);
                }
            }
        }
        if (backpack is not null) Visit(backpack, new List<int>());
        return result;
    }

    public static EntryRef? FindEntry(JsonObject? backpack, string itemId, int[]? path)
    {
        if (backpack is null) return null;
        if (path is not null && path.Length > 0)
        {
            var current = backpack;
            JsonObject? entry = null;
            for (var depth = 0; depth < path.Length; depth++)
            {
                var entries = J.ArrAt(current, "entries");
                var index = path[depth];
                if (index < 0 || index >= entries.Count || entries[index] is not JsonObject candidate) return null;
                entry = candidate;
                if (depth == path.Length - 1) break;
                if (candidate["container"] is not JsonObject container) return null;
                current = container;
            }
            if (entry is null || J.Str(entry, "itemId") != itemId) return null;
            return new EntryRef { Path = (int[])path.Clone(), Entry = entry, ParentBackpack = current };
        }
        return Flatten(backpack).FirstOrDefault(reference => J.Str(reference.Entry, "itemId") == itemId);
    }

    public static JsonObject? LocateParentForPath(JsonObject backpack, int[] path)
    {
        if (path.Length == 0) return null;
        var current = backpack;
        for (var depth = 0; depth < path.Length - 1; depth++)
        {
            var index = path[depth];
            var entries = J.ArrAt(current, "entries");
            if (index < 0 || index >= entries.Count || entries[index] is not JsonObject entry) return null;
            if (entry["container"] is not JsonObject container) return null;
            current = container;
        }
        return current;
    }

    public static bool IsExhausted(JsonObject entry, JsonObject? itemDefinition)
    {
        var uses = itemDefinition is null ? null : J.GetObj(itemDefinition, "uses");
        if (uses is not null && entry.ContainsKey("usesRemaining") && entry["usesRemaining"] is not null &&
            J.Int(entry, "usesRemaining") <= 0)
        {
            return true;
        }
        if (entry.ContainsKey("durability") && entry["durability"] is not null && J.Int(entry, "durability") <= 0)
        {
            return true;
        }
        return false;
    }

    /// <summary>
    /// 在克隆后的背包上扣减一次使用：次数、耐久、destroyOnUse；耐久归零按 breakOnZero 移除或留下损坏态。
    /// </summary>
    public static (JsonObject Backpack, ItemUseStateChange Change) ApplyUse(JsonObject backpack, int[] path, JsonObject itemDefinition)
    {
        var next = (JsonObject)backpack.DeepClone();
        var parent = LocateParentForPath(next, path);
        if (parent is null)
        {
            return (next, new ItemUseStateChange { QuantityAfter = 0 });
        }
        var entries = parent["entries"] as JsonArray ?? new JsonArray();
        var entryIndex = path[^1];
        if (entryIndex < 0 || entryIndex >= entries.Count || entries[entryIndex] is not JsonObject entry)
        {
            return (next, new ItemUseStateChange { QuantityAfter = 0 });
        }
        var uses = J.GetObj(itemDefinition, "uses");
        int? usesRemaining = entry["usesRemaining"] is not null ? J.Int(entry, "usesRemaining") : null;
        if (uses is not null && usesRemaining is not null)
        {
            usesRemaining = Math.Max(0, usesRemaining.Value - 1);
            entry["usesRemaining"] = usesRemaining.Value;
        }
        var durabilityDef = J.GetObj(itemDefinition, "durability");
        int? durabilityAfter = entry["durability"] is not null ? J.Int(entry, "durability") : null;
        var broken = false;
        if (durabilityDef is not null && durabilityAfter is not null)
        {
            durabilityAfter = Math.Max(0, durabilityAfter.Value - 1);
            entry["durability"] = durabilityAfter.Value;
            if (durabilityAfter.Value <= 0)
            {
                var breakOnZero = !durabilityDef.ContainsKey("breakOnZero") || durabilityDef["breakOnZero"] is null || J.Bool(durabilityDef, "breakOnZero");
                broken = breakOnZero;
            }
        }
        var destroyOnUse = J.Bool(itemDefinition, "destroyOnUse");
        var consumeOne = destroyOnUse || broken;
        var quantity = Math.Max(1, J.Int(entry, "quantity", 1));
        if (consumeOne)
        {
            if (quantity > 1)
            {
                entry["quantity"] = quantity - 1;
                // 同类堆叠中下一份视为完好物品。
                if (entry.ContainsKey("durability") && entry["maxDurability"] is not null) entry["durability"] = J.Int(entry, "maxDurability");
                if (uses is not null && uses.ContainsKey("max")) entry["usesRemaining"] = Math.Max(0, J.Int(uses, "max"));
                quantity -= 1;
            }
            else
            {
                entries.RemoveAt(entryIndex);
                quantity = 0;
            }
            if (quantity > 0 && durabilityAfter is not null && entry["durability"] is not null)
            {
                durabilityAfter = J.Int(entry, "durability");
            }
            if (quantity > 0 && usesRemaining is not null && entry["usesRemaining"] is not null)
            {
                usesRemaining = J.Int(entry, "usesRemaining");
            }
        }
        parent["entries"] = entries;
        return (next, new ItemUseStateChange
        {
            Consumed = consumeOne,
            Broken = broken,
            QuantityAfter = quantity,
            UsesRemaining = usesRemaining,
            DurabilityAfter = durabilityAfter,
        });
    }

    public static JsonObject? ItemView(JsonObject itemDefinition)
    {
        var presentation = J.GetObj(itemDefinition, "presentation");
        return new JsonObject
        {
            ["name"] = J.Str(itemDefinition, "name"),
            ["description"] = J.StrOrNull(itemDefinition, "description"),
            ["category"] = J.StrOrNull(itemDefinition, "category"),
            ["icon"] = presentation is null ? null : J.StrOrNull(presentation, "icon"),
        };
    }
}
