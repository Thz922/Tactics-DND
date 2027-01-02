using System.Text;
using System.Text.Json.Nodes;
using TacticsDND.Core;
using TacticsDND.Content;
using TacticsDND.Engine;
using TacticsDND.Rulesets.Dnd2024;

namespace TacticsDND.Conformance;

public static class Program
{
    private static int _checks;
    private static int _failures;
    private static string _fixturesDir = "";

    public static int Main(string[] args)
    {
        Console.OutputEncoding = Encoding.UTF8;
        var filter = "";
        for (var i = 0; i < args.Length; i++)
        {
            if (args[i] == "--fixtures" && i + 1 < args.Length) _fixturesDir = Path.GetFullPath(args[++i]);
            else if (args[i] == "--filter" && i + 1 < args.Length) filter = args[++i];
        }
        if (string.IsNullOrEmpty(_fixturesDir))
        {
            _fixturesDir = Path.GetFullPath(Path.Combine("godot", "tests", "fixtures"));
        }
        if (!Directory.Exists(_fixturesDir))
        {
            Console.Error.WriteLine($"FIXTURES_NOT_FOUND {_fixturesDir}");
            return 1;
        }

        Run("primitives", filter, CheckPrimitives);
        Run("content", filter, CheckContent);
        Run("encounters", filter, CheckEncounters);
        Run("scenarios", filter, CheckScenarios);
        Run("protocol", filter, CheckProtocol);
        Run("replay", filter, CheckReplay);
        Run("tools", filter, CheckTools);
        Run("ai", filter, CheckAi);
        Run("items", filter, CheckItems);

        if (_failures > 0)
        {
            Console.Error.WriteLine($"PHASE4_CONFORMANCE_FAIL failures={_failures} checks={_checks}");
            return 1;
        }
        Console.WriteLine($"PHASE4_CONFORMANCE_OK checks={_checks}");
        return 0;
    }

    private static void Run(string name, string filter, Action action)
    {
        if (!string.IsNullOrEmpty(filter) && !name.StartsWith(filter, StringComparison.OrdinalIgnoreCase) && filter != name)
        {
            if (filter is "primitives" or "content" or "encounters" or "scenarios" or "protocol" or "replay" or "tools")
            {
                if (filter != name) return;
            }
        }
        try
        {
            action();
        }
        catch (Exception error)
        {
            _failures += 1;
            Console.Error.WriteLine($"[{name}] EXCEPTION: {error.Message}");
            Console.Error.WriteLine(error.StackTrace);
        }
    }

    private static JsonNode? Load(string relative)
    {
        return JsJson.Parse(File.ReadAllText(Path.Combine(_fixturesDir, relative), Encoding.UTF8));
    }

    private static void Expect(string label, JsonNode? expected, JsonNode? actual)
    {
        _checks += 1;
        var want = JsJson.Canonical(expected);
        var got = JsJson.Canonical(actual);
        if (want == got) return;
        _failures += 1;
        Console.Error.WriteLine($"[FAIL] {label}");
        var index = 0;
        while (index < want.Length && index < got.Length && want[index] == got[index]) index += 1;
        var start = Math.Max(0, index - 80);
        Console.Error.WriteLine($"  at {index}");
        Console.Error.WriteLine($"  expected: {want.Substring(start, Math.Min(240, want.Length - start))}");
        Console.Error.WriteLine($"  actual:   {got.Substring(start, Math.Min(240, got.Length - start))}");
    }

    private static void ExpectString(string label, string expected, string actual)
    {
        _checks += 1;
        if (expected == actual) return;
        _failures += 1;
        Console.Error.WriteLine($"[FAIL] {label}\n  expected: {expected}\n  actual:   {actual}");
    }

    private static void True(string label, bool condition)
    {
        _checks += 1;
        if (condition) return;
        _failures += 1;
        Console.Error.WriteLine($"[FAIL] {label}");
    }

    // -----------------------------------------------------------------------
    private static void CheckPrimitives()
    {
        var fixture = Load("primitives/core.json");
        var constants = fixture!["constants"]!;
        ExpectString("contentHash", J.Str(constants, "contentHash"), ContentHash.Compute("2024"));
        Expect("constants", constants, BuildConstants());

        var hashCases = J.ArrAt(fixture, "hash");
        for (var i = 0; i < hashCases.Count; i++)
        {
            var c = hashCases[i]!;
            var rawText = J.StrOrNull(c, "rawText");
            if (rawText != null)
            {
                ExpectString($"hash.text[{i}]", J.Str(c, "hash"), JsJson.Fnv1a32(rawText));
                continue;
            }
            var raw = J.Str(c, "raw");
            var parsed = JsJson.Parse(raw);
            ExpectString($"hash.canonical[{i}] raw={raw}", J.Str(c, "canonical"), JsJson.Canonical(parsed));
            ExpectString($"hash.value[{i}]", J.Str(c, "hash"), JsJson.HashState(parsed));
        }
        ExpectString("hash negative zero", "0", JsJson.FormatNumber(-0.0));
        ExpectString("hash exponent", "1e-7", JsJson.FormatNumber(1e-7));
        ExpectString("hash big integer", "100000000000000000000", JsJson.FormatNumber(1e20));
        ExpectString("hash string escapes", "\"\\u0000\\b\\t\\n\\f\\r\\\"\\\\/\"", JsJson.Canonical(JsonValue.Create("\0\b\t\n\f\r\"\\/")));

        var rngCases = J.ArrAt(fixture, "rng");
        for (var i = 0; i < rngCases.Count; i++)
        {
            var c = rngCases[i]!;
            var start = RngState.FromJson(c["start"]);
            var draws = J.Int(c, "draws");
            var uints = new JsonArray();
            var rng = start;
            for (var d = 0; d < draws; d++)
            {
                var next = rng.RandomUint32();
                uints.Add(next.Value);
                rng = next.Next;
            }
            Expect($"rng.uints[{i}]", c["uints"], uints);
            Expect($"rng.after[{i}]", c["rngAfterUints"], rng.ToJson());
            var d20s = new JsonArray();
            var r2 = start;
            for (var d = 0; d < draws; d++)
            {
                var next = r2.RollD20();
                d20s.Add(next.Value);
                r2 = next.Next;
            }
            Expect($"rng.d20[{i}]", c["d20s"], d20s);
            Expect($"rng.afterD20[{i}]", c["rngAfterD20"], r2.ToJson());
            var between = new JsonArray();
            var r3 = start;
            for (var d = 0; d < draws; d++)
            {
                var next = r3.RollBetween(1, 6);
                between.Add(next.Value);
                r3 = next.Next;
            }
            Expect($"rng.between[{i}]", c["between"], between);
            Expect($"rng.afterBetween[{i}]", c["rngAfterBetween"], r3.ToJson());
        }

        var dice = fixture["dice"]!;
        var parses = J.ArrAt(dice, "parse");
        for (var i = 0; i < parses.Count; i++)
        {
            var c = parses[i]!;
            Expect($"dice.parse[{i}] {J.Str(c, "input")}", c["result"], Dice.ParseToJson(J.Str(c, "input")));
        }
        var evals = J.ArrAt(dice, "evaluate");
        foreach (var c in evals)
        {
            Expect($"dice.eval {J.Str(c, "input")}", c!["result"], Dice.EvaluateExpressionJson(J.Str(c, "input"), c["rng"]));
        }
        foreach (var c in J.ArrAt(dice, "scalar"))
        {
            Expect($"dice.pool {J.Str(c, "pool")}", c!["result"], Dice.EvaluatePoolJson(c["pool"], c["rng"], J.Bool(c["options"], "critical")));
        }
        foreach (var c in J.ArrAt(dice, "scalingSteps"))
        {
            var ctx = c!["ctx"]!;
            var r = Dice.ResolveScalingSteps(c["scaling"], J.Int(ctx, "spellLevel"), J.Int(ctx, "slotLevel"), J.Int(ctx, "casterLevel"), J.IntOrNull(ctx, "upcast"));
            JsonObject actual = r.Ok
                ? new JsonObject { ["ok"] = true, ["steps"] = r.Steps }
                : new JsonObject { ["ok"] = false, ["reason"] = r.Reason };
            Expect("dice.scalingSteps", c["result"], actual);
        }
        foreach (var c in J.ArrAt(dice, "scaledAmounts"))
        {
            Expect("dice.scaledAmount", c!["result"], Dice.EvaluateScaledAmountJson(c["amount"], c["rng"], J.Bool(c["options"], "critical")));
        }

        var area = fixture["area"]!;
        var grid = area["grid"];
        foreach (var c in J.ArrAt(area, "cases"))
        {
            var g = c!["grid"] ?? grid;
            Expect("area.cells", c["result"], AreaGeometry.ResolveAreaCells(c["shape"], g, c["origin"]));
        }

        var portal = fixture["portal"]!;
        foreach (var c in J.ArrAt(portal, "cases"))
        {
            var vars = c!["vars"]!;
            Expect("portal.eval", c["result"], PortalCost.Evaluate(c["expr"], J.Num(vars, "layerHeight"), J.Num(vars, "l2Distance")));
        }
        foreach (var c in J.ArrAt(portal, "validation"))
        {
            ExpectString("portal.validate", J.StrOrNull(c!, "error") ?? "null", PortalCost.Validate(c!["expr"]) ?? "null");
        }
    }

    private static JsonObject BuildConstants()
    {
        return new JsonObject
        {
            ["protocolVersion"] = Constants.ProtocolVersion,
            ["ruleset"] = Constants.Ruleset,
            ["rulesVersion"] = Constants.RulesVersion,
            ["scenarioId"] = Constants.ScenarioId,
            ["scenarioVersion"] = Constants.ScenarioVersion,
            ["clientVersion"] = Constants.ClientVersion,
            ["replayFormatVersion"] = Constants.ReplayFormatVersion,
            ["contentHash"] = ContentHash.Compute(Constants.Ruleset),
        };
    }

    private static string PackDir =>
        Path.GetFullPath(Path.Combine(_fixturesDir, "..", "..", "..", "packs", "builtin", "dnd_5e"));

    private static void CheckContent()
    {
        var content = PackLoader.LoadPack(PackDir);
        var summary = Load("content/summary.json")!;
        var pack = summary["pack"]!;
        ExpectString("content.pack.id", J.Str(pack, "id"), content.Pack.Id);
        ExpectString("content.pack.version", J.Str(pack, "version"), content.Pack.Version);
        ExpectString("content.pack.name", J.Str(pack, "name"), content.Pack.Name);
        Expect("content.pack.authors", pack["authors"], new JsonArray(content.Pack.Authors.Select(a => (JsonNode?)JsonValue.Create(a)).ToArray()));

        var registries = summary["registries"]!;
        void CheckRegistry(string name, DefinitionRegistry registry)
        {
            var entry = J.GetObj(registries, name);
            var expected = J.ArrAt(entry, "ids");
            var actual = new JsonArray(registry.Ids().Select(id => (JsonNode?)JsonValue.Create(id)).ToArray());
            Expect($"content.ids.{name}", expected, actual);
            Expect($"content.count.{name}", entry?["count"], actual.Count);
        }
        CheckRegistry("effects", content.Effects);
        CheckRegistry("conditions", content.Conditions);
        CheckRegistry("areaEffects", content.AreaEffects);
        CheckRegistry("items", content.Items);
        CheckRegistry("units", content.Units);
        CheckRegistry("characters", content.Characters);
        CheckRegistry("spells", content.Spells);
        CheckRegistry("objects", content.Objects);
        CheckRegistry("campaigns", content.Campaigns);
        {
            var mapsEntry = J.GetObj(registries, "maps");
            var actualMaps = new JsonArray(content.Maps.Ids().Select(id => (JsonNode?)JsonValue.Create(id)).ToArray());
            Expect("content.ids.maps", J.ArrAt(mapsEntry, "ids"), actualMaps);
            Expect("content.count.maps", mapsEntry?["count"], actualMaps.Count);
        }
        Expect("content.animations", summary["animationIds"], new JsonArray(content.Animations.Select(a => (JsonNode?)JsonValue.Create(J.Str(a, "id"))).ToArray()));

        var conditionViews = new JsonArray(content.Conditions.Ids().Select(id => (JsonNode?)CatalogBuilder.ConditionView(content.Conditions.Get(id)!)).ToArray());
        Expect("content.conditionViews", summary["conditionViews"], conditionViews);
        var areaViews = new JsonArray(content.AreaEffects.Ids().Select(id => (JsonNode?)CatalogBuilder.AreaEffectView(content.AreaEffects.Get(id)!)).ToArray());
        Expect("content.areaEffectViews", summary["areaEffectViews"], areaViews);
        Expect("content.catalog", Load("content/catalog.json"), CatalogBuilder.BuildCatalog(content));
        var constants = summary["constants"]!;
        Expect("content.constants", constants, new JsonObject
        {
            ["catalogSchemaVersion"] = Constants.CatalogSchemaVersion,
            ["contentHash"] = ContentHash.Compute(Constants.Ruleset),
            ["protocolVersion"] = Constants.ProtocolVersion,
            ["rulesVersion"] = Constants.RulesVersion,
            ["scenarioVersion"] = Constants.ScenarioVersion,
        });
    }

    private static void CheckEncounters()
    {
        var content = PackLoader.LoadPack(PackDir);
        var index = Load("encounters/index.json")!;
        foreach (var fileNode in J.ArrAt(index, "files"))
        {
            var file = J.NodeStr(fileNode);
            var fixture = Load($"encounters/{file}")!;
            var campaignId = J.Str(fixture, "campaignId");
            var seed = J.Int(fixture, "seed");
            var started = CampaignEncounters.CreateStart(seed, "2024", content, campaignId);
            Expect($"encounter.events[{campaignId}:{seed}]", fixture["initialEvents"], new JsonArray(started.Events.Select(e => (JsonNode?)e).ToArray()));
            ExpectString($"encounter.hash[{campaignId}:{seed}]", J.Str(fixture, "snapshotHash"), JsJson.HashState(started.State));
            Expect($"encounter.snapshot[{campaignId}:{seed}]", fixture["snapshot"], started.State);
            var ruleset = new Dnd2024Ruleset(content);
            Expect($"encounter.sheets[{campaignId}:{seed}]", fixture["sheets"], ruleset.Sheets(started.State));
            Expect($"encounter.legal[{campaignId}:{seed}]", fixture["legal"], ruleset.Legal(started.State));
            Expect($"encounter.fog[{campaignId}:{seed}]", fixture["fog"], ruleset.FogView(started.State));
            var map = content.Maps.Get(J.Str(J.GetObj(started.State, "map"), "id"));
            Expect($"encounter.map[{campaignId}:{seed}]", fixture["map"], map is null ? null : MapContract.BuildMapView(map));
        }
    }
    private static (PackContent Content, Dnd2024Ruleset Ruleset, BattleEngine Engine) CreateEngine()
    {
        var content = PackLoader.LoadPack(PackDir);
        var ruleset = new Dnd2024Ruleset(content);
        var engine = new BattleEngine(ruleset, new EffectRuntimeContext { Effects = content.Effects });
        return (content, ruleset, engine);
    }

    private static void CheckScenarios()
    {
        var (content, ruleset, engine) = CreateEngine();
        var index = Load("scenarios/index.json")!;
        foreach (var entry in J.ArrAt(index, "scenarios").OfType<JsonObject>())
        {
            var name = J.Str(entry, "name");
            var fixture = Load($"scenarios/{name}.json")!;
            var campaignId = J.Str(fixture, "campaignId");
            var seed = J.Int(fixture, "seed");
            var started = CampaignEncounters.CreateStart(seed, "2024", content, campaignId);
            Expect($"scenario.initialEvents[{name}]", fixture["initialEvents"], new JsonArray(started.Events.Select(e => (JsonNode?)e).ToArray()));
            var state = fixture["initialState"] is JsonObject patchedInitial ? (JsonObject)patchedInitial.DeepClone() : started.State;
            var checkpoints = J.ArrAt(fixture, "checkpoints").OfType<JsonObject>().ToList();
            void CheckCheckpoints(int indexValue)
            {
                foreach (var cp in checkpoints.Where(c => J.Int(c, "index") == indexValue))
                {
                    var label = J.Str(cp, "label");
                    ExpectString($"scenario.hash[{name}:{indexValue}:{label}]", J.Str(cp, "snapshotHash"), JsJson.HashState(state));
                    Expect($"scenario.snapshot[{name}:{indexValue}:{label}]", cp["snapshot"], state);
                    Expect($"scenario.legal[{name}:{indexValue}:{label}]", cp["legal"], engine.Legal(state));
                    Expect($"scenario.sheets[{name}:{indexValue}:{label}]", cp["sheets"], engine.Sheets(state));
                    var cpRuleset = new Dnd2024Ruleset(content);
                    Expect($"scenario.fog[{name}:{indexValue}:{label}]", cp["fog"], cpRuleset.FogView(state));
                    var map = content.Maps.Get(J.Str(J.GetObj(state, "map"), "id"));
                    Expect($"scenario.map[{name}:{indexValue}:{label}]", cp["map"], map is null ? null : MapContract.BuildMapView(map));
                }
            }
            CheckCheckpoints(0);
            var steps = J.ArrAt(fixture, "steps").OfType<JsonObject>().ToList();
            for (var i = 0; i < steps.Count; i++)
            {
                var step = steps[i];
                var beforeHash = JsJson.HashState(state);
                ExpectString($"scenario.beforeHash[{name}:{i + 1}]", J.Str(step, "beforeHash"), beforeHash);
                var command = J.GetObj(step, "command");
                var respondSpec = J.GetObj(step, "respond");
                var result = respondSpec is not null
                    ? engine.Respond(state, J.Str(respondSpec, "promptId"), J.Str(respondSpec, "optionId"))
                    : engine.ApplyCommand(state, command ?? new JsonObject());
                Expect($"scenario.accepted[{name}:{i + 1}]", step["accepted"], result.Accepted);
                if (result.Accepted)
                {
                    Expect($"scenario.events[{name}:{i + 1}]", step["events"], new JsonArray(result.Events.Select(e => (JsonNode?)e).ToArray()));
                    if (step.ContainsKey("fogEvents"))
                    {
                        var fogEvents = engine.Ruleset.FogEvents(state, result.State, result.Events);
                        Expect($"scenario.fogEvents[{name}:{i + 1}]", step["fogEvents"], new JsonArray(fogEvents.Select(e => (JsonNode?)e).ToArray()));
                    }
                    ExpectString($"scenario.hash[{name}:{i + 1}]", J.Str(step, "hash"), result.Hash);
                    Expect($"scenario.pending[{name}:{i + 1}]", step["pendingPrompt"], result.PendingPrompt);
                    state = result.State;
                }
                else
                {
                    ExpectString($"scenario.reason[{name}:{i + 1}]", J.Str(step, "reason"), result.Reason);
                    ExpectString($"scenario.hash[{name}:{i + 1}]", J.Str(step, "hash"), result.Hash);
                    if (step.ContainsKey("fallback") && step["fallback"] is not null)
                    {
                        var fallbackActor = J.ArrAt(state, "order")[J.Int(state, "activeIndex")];
                        var fallback = engine.ApplyCommand(state, new JsonObject { ["kind"] = "EndTurn", ["unitId"] = J.NodeStr(fallbackActor) });
                        if (fallback.Accepted) state = fallback.State;
                    }
                }
                CheckCheckpoints(i + 1);
                if (J.Str(state, "phase") == "ended" && i < steps.Count - 1)
                {
                    // fixture should not contain steps after end
                    ExpectString($"scenario.endedEarly[{name}]", "ended", "step after end");
                    break;
                }
            }
            ExpectString($"scenario.finalHash[{name}]", J.Str(fixture, "finalHash"), JsJson.HashState(state));
            ExpectString($"scenario.finalPhase[{name}]", J.StrOrNull(fixture, "finalPhase") ?? "null", J.StrOrNull(state, "phase") ?? "null");
            ExpectString($"scenario.finalOutcome[{name}]", J.StrOrNull(fixture, "finalOutcome") ?? "null", J.StrOrNull(state, "outcome") ?? "null");
        }
    }

    private static JsonObject OutcomeJson(JoinOutcome outcome)
    {
        if (outcome.Ok) return new JsonObject { ["ok"] = true, ["seatId"] = outcome.SeatId };
        return new JsonObject { ["ok"] = false, ["rejected"] = outcome.Rejected?.DeepClone() };
    }

    private static void CheckAi()
    {
        AiConformance.Run(PackDir);
    }

    private static void CheckItems()
    {
        ItemConformance.Run(PackDir);
    }

    private static void CheckProtocol()
    {
        var fixture = Load("protocol/hub.json")!;
        var campaignId = J.Str(fixture, "campaignId");
        var seed = J.Int(fixture, "seed");
        var local = LocalEngine.Create(PackDir, seed, "TEST", "host", campaignId, aiEnabled: false);
        var hub = local.Hub;
        var sent = new Dictionary<string, List<JsonObject>>();
        var peerSends = new Dictionary<string, Action<JsonObject>>();
        void EnsurePeer(string id)
        {
            if (sent.ContainsKey(id)) return;
            sent[id] = new List<JsonObject>();
            peerSends[id] = message => sent[id].Add((JsonObject)message.DeepClone());
        }
        JsonObject JoinPayload(string name, int protocolVersion = Constants.ProtocolVersion, string contentHash = "", string ruleset = "2024")
        {
            return new JsonObject
            {
                ["protocolVersion"] = protocolVersion,
                ["clientVersion"] = Constants.ClientVersion,
                ["contentHash"] = contentHash == "" ? ContentHash.Compute("2024") : contentHash,
                ["ruleset"] = ruleset,
                ["playerName"] = name,
            };
        }
        foreach (var entry in J.ArrAt(fixture, "transcript").OfType<JsonObject>())
        {
            var label = J.Str(entry, "label");
            foreach (var list in sent.Values) list.Clear();
            JsonObject? outcomeJson = null;
            switch (label)
            {
                case "join-a":
                    EnsurePeer("peer-a");
                    outcomeJson = OutcomeJson(hub.Join("peer-a", peerSends["peer-a"], JoinPayload("A")));
                    break;
                case "join-b":
                    EnsurePeer("peer-b");
                    outcomeJson = OutcomeJson(hub.Join("peer-b", peerSends["peer-b"], JoinPayload("B")));
                    break;
                case "command-move":
                    hub.Handle("peer-a", new JsonObject { ["kind"] = "Command", ["payload"] = new JsonObject { ["commandId"] = "fx-move-1", ["command"] = JsonNode.Parse("{\"kind\":\"Move\",\"unitId\":\"pc.hero\",\"to\":{\"x\":4,\"y\":4,\"z\":1}}")!.DeepClone() } });
                    break;
                case "command-move-duplicate":
                    hub.Handle("peer-a", new JsonObject { ["kind"] = "Command", ["payload"] = new JsonObject { ["commandId"] = "fx-move-1", ["command"] = JsonNode.Parse("{\"kind\":\"Move\",\"unitId\":\"pc.hero\",\"to\":{\"x\":4,\"y\":4,\"z\":1}}")!.DeepClone() } });
                    break;
                case "command-wrong-unit":
                    hub.Handle("peer-a", new JsonObject { ["kind"] = "Command", ["payload"] = new JsonObject { ["commandId"] = "fx-wrong-1", ["command"] = JsonNode.Parse("{\"kind\":\"Move\",\"unitId\":\"pc.mage\",\"to\":{\"x\":4,\"y\":4,\"z\":1}}")!.DeepClone() } });
                    break;
                case "end-turn":
                    hub.Handle("peer-a", new JsonObject { ["kind"] = "Command", ["payload"] = new JsonObject { ["commandId"] = "fx-end-1", ["command"] = JsonNode.Parse("{\"kind\":\"EndTurn\",\"unitId\":\"pc.hero\"}")!.DeepClone() } });
                    break;
                case "resync":
                    hub.Handle("peer-b", new JsonObject { ["kind"] = "Resync", ["payload"] = new JsonObject() });
                    break;
                case "ping":
                    hub.Handle("peer-b", new JsonObject { ["kind"] = "Ping", ["payload"] = new JsonObject { ["nonce"] = 7 } });
                    break;
                case "get-replay":
                    hub.Handle("peer-a", new JsonObject { ["kind"] = "GetReplay", ["payload"] = new JsonObject() });
                    break;
                case "join-rejected-version":
                    EnsurePeer("peer-version");
                    outcomeJson = OutcomeJson(hub.Join("peer-version", peerSends["peer-version"], JoinPayload("V", protocolVersion: Constants.ProtocolVersion + 1)));
                    break;
                case "join-rejected-content":
                    EnsurePeer("peer-content");
                    outcomeJson = OutcomeJson(hub.Join("peer-content", peerSends["peer-content"], JoinPayload("C", contentHash: "deadbeef")));
                    break;
                case "join-rejected-ruleset":
                    EnsurePeer("peer-ruleset");
                    outcomeJson = OutcomeJson(hub.Join("peer-ruleset", peerSends["peer-ruleset"], JoinPayload("R", ruleset: "2014")));
                    break;
                case "join-rejected-duplicate":
                    outcomeJson = OutcomeJson(hub.Join("peer-a", peerSends["peer-a"], JoinPayload("A2")));
                    break;
                case "join-rejected-room-full":
                    EnsurePeer("peer-full");
                    outcomeJson = OutcomeJson(hub.Join("peer-full", peerSends["peer-full"], JoinPayload("F")));
                    break;
            }
            if (entry.ContainsKey("outcome"))
            {
                Expect($"protocol.outcome[{label}]", entry["outcome"], outcomeJson);
            }
            var peers = J.GetObj(entry, "peers") ?? new JsonObject();
            foreach (var pair in peers)
            {
                var expected = J.ArrAt(peers, pair.Key);
                var actual = sent.TryGetValue(pair.Key, out var list) ? new JsonArray(list.Select(m => (JsonNode?)m.DeepClone()).ToArray()) : new JsonArray();
                Expect($"protocol.messages[{label}:{pair.Key}]", expected, actual);
            }
        }
        Expect("replay.fixture", Load("replay/replay.json"), hub.GetReplay());
    }

    private static void CheckReplay() { }

    private static ushort[] U16Array(JsonArray? array)
    {
        if (array is null) return Array.Empty<ushort>();
        return array.Select(node => (ushort)(J.ToDouble(node))).ToArray();
    }

    private static void CheckTilesVector(JsonNode? vectorNode, TileCodecInput input)
    {
        var none = J.GetObj(vectorNode, "none") ?? throw new InvalidOperationException("tiles vector missing none");
        var gzip = J.GetObj(vectorNode, "gzip") ?? throw new InvalidOperationException("tiles vector missing gzip");
        var (plainBytes, plainHash) = TileCodec.Encode(input, "none");
        ExpectString("tools.tiles.noneHash", J.Str(none, "hash"), plainHash);
        ExpectString("tools.tiles.noneHex", J.Str(none, "bytesHex"), Convert.ToHexString(plainBytes).ToLowerInvariant());
        var (gzBytes, gzHash) = TileCodec.Encode(input, "gzip", TileCodec.GzipCompress);
        ExpectString("tools.tiles.gzipHash", J.Str(gzip, "hash"), gzHash);
        True("tools.tiles.gzipHashEqualsPlain", gzHash == plainHash);
        var ownDecoded = TileCodec.Decode(gzBytes, TileCodec.GzipDecompress);
        True("tools.tiles.gzipRoundTripHash", ownDecoded.Hash == gzHash);
        True("tools.tiles.gzipRoundTripCompression", ownDecoded.Compression == "gzip");
        True("tools.tiles.gzipRoundTripPlanes", ownDecoded.Layers.Count == input.Layers.Count &&
            ownDecoded.Layers.Zip(input.Layers).All(pair => pair.First.Z == pair.Second.Z &&
                pair.First.Ground.SequenceEqual(pair.Second.Ground) &&
                pair.First.Horizontal.SequenceEqual(pair.Second.Horizontal) &&
                pair.First.Vertical.SequenceEqual(pair.Second.Vertical)));

        var legacyPlain = Convert.FromHexString(J.Str(none, "bytesHex"));
        var decodedPlain = TileCodec.Decode(legacyPlain, TileCodec.GzipDecompress);
        ExpectString("tools.tiles.legacyPlainHash", J.Str(none, "hash"), decodedPlain.Hash);
        True("tools.tiles.legacyPlainCompression", decodedPlain.Compression == "none");
        True("tools.tiles.legacyPlainPlanes", decodedPlain.GroundPlanesMatch(input));

        var legacyGzip = Convert.FromHexString(J.Str(gzip, "bytesHex"));
        var decodedLegacyGzip = TileCodec.Decode(legacyGzip, TileCodec.GzipDecompress);
        ExpectString("tools.tiles.legacyGzipHash", J.Str(gzip, "hash"), decodedLegacyGzip.Hash);
        True("tools.tiles.legacyGzipCompression", decodedLegacyGzip.Compression == "gzip");
        True("tools.tiles.legacyGzipPlanes", decodedLegacyGzip.GroundPlanesMatch(input));
    }

    private static TileCodecInput PlanesInputOf(CompiledMap map)
    {
        return new TileCodecInput
        {
            Width = map.Width,
            Height = map.Height,
            TileFt = map.TileFt,
            GroundTypeCount = map.GroundTiles.Count,
            WallTypeCount = map.WallTiles.Count,
            Layers = map.Layers.OrderBy(layer => layer.Z).Select(layer => new TileLayerPlanes
            {
                Z = layer.Z,
                Ground = (ushort[])layer.Ground.Clone(),
                Horizontal = (ushort[])layer.HorizontalWalls.Clone(),
                Vertical = (ushort[])layer.VerticalWalls.Clone(),
            }).ToList(),
        };
    }

    private static string WriteMinimalManifest(string directory, string packId, int schemaVersion = 9)
    {
        Directory.CreateDirectory(directory);
        var manifest = new JsonObject
        {
            ["packFormat"] = 1,
            ["schemaVersion"] = schemaVersion,
            ["astVersion"] = 5,
            ["id"] = packId,
            ["version"] = "1.0.0",
            ["name"] = "Test Pack",
            ["ruleset"] = "2024",
            ["dependencies"] = new JsonArray(),
            ["overrides"] = new JsonArray(),
            ["license"] = new JsonObject { ["id"] = "MIT" },
        };
        var path = Path.Combine(directory, "pack.json");
        File.WriteAllText(path, manifest.ToJsonString());
        return path;
    }

    private static void CheckTools()
    {
        // 1) validate-pack output parity with the frozen legacy baseline.
        var sample = PackValidator.Validate(PackDir);
        Expect("tools.validate.sample", Load("tools/validate_pack_sample.json"), sample.ToJson());

        // 2) representative invalid packs.
        var tempRoot = Path.Combine(Path.GetTempPath(), "tactics-p5-conformance-" + Guid.NewGuid().ToString("N"));
        try
        {
            Directory.CreateDirectory(tempRoot);
            var missingRefPack = Path.Combine(tempRoot, "missing_ref");
            WriteMinimalManifest(missingRefPack, "test_pack");
            var charactersDir = Path.Combine(missingRefPack, "characters");
            Directory.CreateDirectory(charactersDir);
            var hero = new JsonObject
            {
                ["kind"] = "character",
                ["schemaVersion"] = 9,
                ["id"] = "test_pack.character.hero",
                ["version"] = 1,
                ["ruleset"] = "2024",
                ["name"] = "Hero",
                ["unitId"] = "test_pack.unit.missing",
            };
            File.WriteAllText(Path.Combine(charactersDir, "hero.json"), hero.ToJsonString());
            var missingRef = PackValidator.Validate(missingRefPack);
            True("tools.validate.missingRef.okFalse", !missingRef.Ok);
            True("tools.validate.missingRef.code", missingRef.Errors.Any(issue => issue.Code == "MISSING_REFERENCE" && issue.Message.Contains("unknown unit id: test_pack.unit.missing")));

            var duplicatePack = Path.Combine(tempRoot, "duplicate");
            WriteMinimalManifest(duplicatePack, "test_pack");
            var itemsDir = Path.Combine(duplicatePack, "items");
            Directory.CreateDirectory(itemsDir);
            JsonObject DuplicateItem(string file) => new()
            {
                ["kind"] = "item",
                ["schemaVersion"] = 9,
                ["id"] = "test_pack.item.rope",
                ["version"] = 1,
                ["ruleset"] = "2024",
                ["name"] = file,
            };
            File.WriteAllText(Path.Combine(itemsDir, "a.json"), DuplicateItem("A").ToJsonString());
            File.WriteAllText(Path.Combine(itemsDir, "b.json"), DuplicateItem("B").ToJsonString());
            var duplicate = PackValidator.Validate(duplicatePack);
            True("tools.validate.duplicate.okFalse", !duplicate.Ok);
            True("tools.validate.duplicate.code", duplicate.Errors.Any(issue => issue.Code == "DUPLICATE_ID"));

            // Valid external .tiles map pack: encode planes, write tiles + manifest, validate and load.
            var tilesPack = Path.Combine(tempRoot, "tiles_pack");
            WriteMinimalManifest(tilesPack, "test_pack");
            var mapsDir = Path.Combine(tilesPack, "maps");
            Directory.CreateDirectory(mapsDir);
            var planes = new TileCodecInput
            {
                Width = 2,
                Height = 2,
                TileFt = 5,
                GroundTypeCount = 2,
                WallTypeCount = 2,
                Layers = new List<TileLayerPlanes>
                {
                    new()
                    {
                        Z = 1,
                        Ground = new ushort[] { 0, 1, 0, 0 },
                        Horizontal = new ushort[] { 0, 0, 0, 0, 0, 0 },
                        Vertical = new ushort[] { 0, 0, 0, 0, 0, 0 },
                    },
                },
            };
            var (tileBytes, tileHash) = TileCodec.Encode(planes, "none");
            File.WriteAllBytes(Path.Combine(mapsDir, "small.tiles"), tileBytes);
            var map = new JsonObject
            {
                ["kind"] = "map",
                ["schemaVersion"] = 9,
                ["id"] = "test_pack.map.small",
                ["version"] = 1,
                ["ruleset"] = "2024",
                ["name"] = "Small",
                ["grid"] = new JsonObject
                {
                    ["width"] = 2,
                    ["height"] = 2,
                    ["tileFt"] = 5,
                    ["diagonal"] = "flat",
                    ["diagonalCorners"] = "blocked",
                },
                ["tilesets"] = new JsonObject
                {
                    ["ground"] = new JsonArray(
                        new JsonObject { ["id"] = "grass", ["walkable"] = true },
                        new JsonObject { ["id"] = "water", ["walkable"] = false }),
                    ["walls"] = new JsonArray(
                        new JsonObject { ["id"] = "none", ["blocksMovement"] = false, ["blocksSight"] = false },
                        new JsonObject { ["id"] = "stone", ["blocksMovement"] = true, ["blocksSight"] = true }),
                },
                ["layers"] = new JsonArray(
                    new JsonObject
                    {
                        ["z"] = 1,
                        ["name"] = "Ground",
                        ["heightFt"] = 10,
                        ["elevationFt"] = 0,
                        ["ambientLight"] = "bright",
                        ["objects"] = new JsonArray(),
                        ["spawns"] = new JsonArray(),
                        ["portals"] = new JsonArray(),
                    }),
                ["tiles"] = new JsonObject
                {
                    ["file"] = "small.tiles",
                    ["formatVersion"] = 1,
                    ["compression"] = "none",
                    ["hash"] = tileHash,
                },
            };
            File.WriteAllText(Path.Combine(mapsDir, "small.json"), map.ToJsonString());
            var tileResult = PackValidator.Validate(tilesPack);
            True("tools.validate.tilesPack.ok", tileResult.Ok);
            True("tools.validate.tilesPack.errors", tileResult.Errors.Count == 0);
            True("tools.validate.tilesPack.mapCount", tileResult.Counts.Any(entry => entry.Kind == "map" && entry.Count == 1));
            var loadedTilesPack = PackLoader.LoadPack(tilesPack);
            var compiled = loadedTilesPack.Maps.Get("test_pack.map.small");
            True("tools.tiles.loader.mapLoaded", compiled is not null);
            True("tools.tiles.loader.ground", compiled is not null &&
                compiled.Layers.Count == 1 &&
                compiled.Layers[0].Ground.SequenceEqual(planes.Layers[0].Ground) &&
                compiled.Layers[0].HorizontalWalls.SequenceEqual(planes.Layers[0].Horizontal) &&
                compiled.Layers[0].VerticalWalls.SequenceEqual(planes.Layers[0].Vertical));

            // Corrupt manifest hash is reported and load fails.
            var badTilesPack = Path.Combine(tempRoot, "bad_tiles_pack");
            WriteMinimalManifest(badTilesPack, "test_pack");
            var badMapsDir = Path.Combine(badTilesPack, "maps");
            Directory.CreateDirectory(badMapsDir);
            File.Copy(Path.Combine(mapsDir, "small.tiles"), Path.Combine(badMapsDir, "small.tiles"));
            var badMap = (JsonObject)map.DeepClone();
            ((JsonObject)badMap["tiles"]!)["hash"] = "00000000";
            File.WriteAllText(Path.Combine(badMapsDir, "small.json"), badMap.ToJsonString());
            var badResult = PackValidator.Validate(badTilesPack);
            True("tools.validate.badTiles.code", badResult.Errors.Any(issue => issue.Code == "TILES_HASH_MISMATCH"));
            var badLoadFailed = false;
            try
            {
                PackLoader.LoadPack(badTilesPack);
            }
            catch (InvalidOperationException)
            {
                badLoadFailed = true;
            }
            True("tools.tiles.loader.badHashFails", badLoadFailed);
        }
        finally
        {
            try { Directory.Delete(tempRoot, recursive: true); } catch { /* best-effort cleanup */ }
        }

        // 3) Tile codec golden vectors.
        var vector = Load("tools/tiles_vectors.json");
        var inputNode = J.GetObj(vector, "input") ?? throw new InvalidOperationException("tiles vector missing input");
        var inputLayers = new List<TileLayerPlanes>();
        foreach (var layer in J.ArrAt(inputNode, "layers").OfType<JsonObject>())
        {
            inputLayers.Add(new TileLayerPlanes
            {
                Z = J.Int(layer, "z"),
                Ground = U16Array(J.GetArr(layer, "ground")),
                Horizontal = U16Array(J.GetArr(layer, "horizontal")),
                Vertical = U16Array(J.GetArr(layer, "vertical")),
            });
        }
        var input = new TileCodecInput
        {
            Width = J.Int(inputNode, "width"),
            Height = J.Int(inputNode, "height"),
            TileFt = J.Int(inputNode, "tileFt"),
            GroundTypeCount = J.Int(inputNode, "groundTypeCount"),
            WallTypeCount = J.Int(inputNode, "wallTypeCount"),
            Layers = inputLayers,
        };
        CheckTilesVector(vector, input);

        // Builtin map plane parity with the legacy codec.
        var builtinVector = J.GetObj(vector, "builtinMap") ?? throw new InvalidOperationException("tiles vector missing builtinMap");
        var content = PackLoader.LoadPack(PackDir);
        var builtinMap = content.Maps.Get("dnd_5e.map.goblin_warren") ?? throw new InvalidOperationException("goblin_warren map missing");
        var (builtinBytes, builtinHash) = TileCodec.Encode(PlanesInputOf(builtinMap), "none");
        ExpectString("tools.tiles.builtin.hash", J.Str(builtinVector, "hash"), builtinHash);
        True("tools.tiles.builtin.byteLength", builtinBytes.Length == J.Int(builtinVector, "byteLength"));
        ExpectString("tools.tiles.builtin.header", J.Str(builtinVector, "headerHex"), Convert.ToHexString(builtinBytes, 0, 24).ToLowerInvariant());
    }
}

internal static class TileDecodedExtensions
{
    public static bool GroundPlanesMatch(this DecodedTiles decoded, TileCodecInput input)
    {
        if (decoded.Layers.Count != input.Layers.Count) return false;
        for (var index = 0; index < input.Layers.Count; index++)
        {
            var actual = decoded.Layers[index];
            var expected = input.Layers[index];
            if (actual.Z != expected.Z ||
                !actual.Ground.SequenceEqual(expected.Ground) ||
                !actual.Horizontal.SequenceEqual(expected.Horizontal) ||
                !actual.Vertical.SequenceEqual(expected.Vertical))
            {
                return false;
            }
        }
        return true;
    }
}
