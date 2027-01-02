using System.Text.Json.Nodes;
using TacticsDND.Core;

namespace TacticsDND.Engine;

public static class ProtocolCodec
{
    public sealed class ParseResult
    {
        public bool Ok { get; init; }
        public string Kind { get; init; } = "";
        public JsonObject Payload { get; init; } = new();
        public int Seq { get; init; }
        public string RejectReason { get; init; } = "";
        public string RejectDetail { get; init; } = "";
    }

    private static bool IsInteger(JsonNode? node, out long value)
    {
        value = 0;
        if (node is not JsonValue jv) return false;
        if (jv.TryGetValue<System.Text.Json.JsonElement>(out var el))
        {
            if (el.ValueKind != System.Text.Json.JsonValueKind.Number) return false;
            if (!el.TryGetInt64(out value)) return false;
            return true;
        }
        if (jv.TryGetValue<int>(out var i)) { value = i; return true; }
        if (jv.TryGetValue<long>(out var l)) { value = l; return true; }
        return false;
    }

    private static bool IsString(JsonNode? node, out string text)
    {
        text = "";
        if (node is JsonValue jv)
        {
            if (jv.TryGetValue<string>(out var s)) { text = s; return true; }
            if (jv.TryGetValue<System.Text.Json.JsonElement>(out var el) && el.ValueKind == System.Text.Json.JsonValueKind.String) { text = el.GetString() ?? ""; return true; }
        }
        return false;
    }

    private static bool NonEmptyString(JsonNode? node) => IsString(node, out var s) && s.Length > 0;

    private static ParseResult Bad(string detail, string reason = "BAD_TOKEN") => new() { Ok = false, RejectReason = reason, RejectDetail = detail };

    private static bool ValidPosition(JsonNode? node)
    {
        if (node is not JsonObject obj) return false;
        return obj.ContainsKey("x") && obj.ContainsKey("y") && IsInteger(obj["x"], out _) && IsInteger(obj["y"], out _);
    }

    private static bool ValidAimPoint(JsonNode? node)
    {
        if (node is not JsonObject obj) return false;
        if (!obj.ContainsKey("x") || !obj.ContainsKey("y")) return false;
        return IsFiniteNumber(obj["x"]) && IsFiniteNumber(obj["y"]);
    }

    private static bool IsFiniteNumber(JsonNode? node)
    {
        if (node is not JsonValue jv) return false;
        if (jv.TryGetValue<System.Text.Json.JsonElement>(out var el)) return el.ValueKind == System.Text.Json.JsonValueKind.Number;
        return jv.TryGetValue<double>(out _) || jv.TryGetValue<int>(out _) || jv.TryGetValue<long>(out _);
    }

    private static bool ValidCommandPrefix(JsonObject command)
    {
        var kind = J.StrOrNull(command, "kind");
        if (kind is null || !NonEmptyString(command["unitId"])) return false;
        return kind switch
        {
            "Move" => ValidPosition(command["to"]),
            "Attack" => ValidAimPoint(command["target"]) && (!command.ContainsKey("actionId") || NonEmptyString(command["actionId"])),
            "EndTurn" => true,
            "CastSpell" => NonEmptyString(command["spellId"]) && (!command.ContainsKey("slotLevel") || IsInteger(command["slotLevel"], out _)) && (!command.ContainsKey("slotPoolId") || NonEmptyString(command["slotPoolId"])) && (!command.ContainsKey("sourceId") || NonEmptyString(command["sourceId"])) && (!command.ContainsKey("aims") || (command["aims"] is JsonArray aims && aims.Count >= 1 && aims.Count <= 16 && aims.All(ValidAimPoint))) && (!command.ContainsKey("areaAim") || command["areaAim"] is JsonObject),
            _ => false,
        };
    }

    private static bool ValidPayload(string kind, JsonObject payload)
    {
        switch (kind)
        {
            case "Join":
                {
                    if (!IsInteger(payload["protocolVersion"], out _)) return false;
                    if (!NonEmptyString(payload["clientVersion"])) return false;
                    if (!NonEmptyString(payload["contentHash"])) return false;
                    var ruleset = J.StrOrNull(payload, "ruleset");
                    if (ruleset is not ("2014" or "2024")) return false;
                    if (!IsString(payload["playerName"], out var name) || name.Length < 1 || name.Length > 64) return false;
                    return true;
                }
            case "Command":
                {
                    if (!NonEmptyString(payload["commandId"])) return false;
                    return payload["command"] is JsonObject command && ValidCommandPrefix(command);
                }
            case "Resync":
                if (payload.ContainsKey("sinceSeq") && payload["sinceSeq"] is not null)
                {
                    if (!IsInteger(payload["sinceSeq"], out var since) || since < 0) return false;
                }
                return true;
            case "Respond":
                return NonEmptyString(payload["promptId"]) && NonEmptyString(payload["optionId"]);
            case "GetReplay":
                return payload.Count == 0;
            case "Ping":
                return IsInteger(payload["nonce"], out var nonce) && nonce >= 0;
            case "Bye":
                return !payload.ContainsKey("reason") || payload["reason"] is null || IsString(payload["reason"], out _);
            default:
                return false;
        }
    }

    public static ParseResult ParseClientMessage(string text)
    {
        JsonNode? rootNode;
        try
        {
            rootNode = JsJson.Parse(text);
        }
        catch
        {
            return Bad("malformed json");
        }
        if (rootNode is not JsonObject root) return Bad("malformed message");
        if (!IsInteger(root["v"], out var v) || v <= 0) return Bad("malformed message");
        if (!IsInteger(root["seq"], out var seq) || seq <= 0 || seq > int.MaxValue) return Bad("malformed message");
        if (!IsInteger(root["ackSeq"], out var ackSeq) || ackSeq < 0) return Bad("malformed message");
        if (!IsString(root["kind"], out var kind) || kind.Length == 0) return Bad("malformed message");
        if (root["payload"] is not JsonObject payload) return Bad("malformed message");
        if (!ValidPayload(kind, payload)) return Bad("malformed message");
        if (v != Constants.ProtocolVersion)
        {
            return Bad($"envelope v={v}", "VERSION_MISMATCH");
        }
        return new ParseResult { Ok = true, Kind = kind, Payload = payload, Seq = (int)seq };
    }

    public static JsonObject RejectedEnvelope(string reason, string detail)
    {
        return new JsonObject
        {
            ["reason"] = reason,
            ["mismatches"] = new JsonArray(),
            ["detail"] = detail,
        };
    }
}

public sealed class ServerEnvelopeWriter
{
    private int _seq;
    private int _ackSeq;

    public void SetAck(int ackSeq) => _ackSeq = ackSeq;

    public JsonObject Envelope(string kind, JsonNode? payload)
    {
        _seq += 1;
        return new JsonObject
        {
            ["v"] = Constants.ProtocolVersion,
            ["seq"] = _seq,
            ["ackSeq"] = _ackSeq,
            ["kind"] = kind,
            ["payload"] = payload?.DeepClone(),
        };
    }
}
