using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace TacticsDND.Core;

public sealed record DiceTerm(string Kind, int Sign, int Count, int Faces, int Value);

public static class Dice
{
    public const int MaxDiceTerms = 16;
    public const int MaxDiceCount = 100;
    public const int MaxTotalDice = 200;
    public const int MaxDiceFaces = 1000;
    public const int MaxDiceConstant = 1_000_000;

    private static readonly Regex DiceRegex = new(@"^(\d*)d(\d+)", RegexOptions.IgnoreCase | RegexOptions.Compiled);
    private static readonly Regex IntRegex = new(@"^(\d+)", RegexOptions.Compiled);

    public static (bool Ok, List<DiceTerm> Terms, string Reason) Parse(string input)
    {
        var text = input.Trim();
        var terms = new List<DiceTerm>();
        if (text.Length == 0) return (false, terms, "EMPTY_DICE_EXPRESSION");
        var position = 0;
        var totalDice = 0;
        var hasPrevious = false;

        void SkipSpaces()
        {
            while (position < text.Length && char.IsWhiteSpace(text[position])) position += 1;
        }

        while (position < text.Length)
        {
            SkipSpaces();
            var sign = 1;
            var op = position < text.Length ? text[position] : '\0';
            if (hasPrevious)
            {
                if (op != '+' && op != '-') return (false, terms, "INVALID_DICE_OPERATOR");
                sign = op == '-' ? -1 : 1;
                position += 1;
                SkipSpaces();
            }
            else if (op == '+' || op == '-')
            {
                sign = op == '-' ? -1 : 1;
                position += 1;
                SkipSpaces();
            }

            var rest = text[position..];
            var diceMatch = DiceRegex.Match(rest);
            if (diceMatch.Success)
            {
                var countText = diceMatch.Groups[1].Value;
                var count = countText.Length > 0 ? ParseIntSafe(countText) : 1;
                var faces = ParseIntSafe(diceMatch.Groups[2].Value);
                if (count < 1 || count > MaxDiceCount) return (false, terms, "DICE_COUNT_OUT_OF_RANGE");
                if (faces < 2 || faces > MaxDiceFaces) return (false, terms, "DICE_FACES_OUT_OF_RANGE");
                totalDice += count;
                if (totalDice > MaxTotalDice) return (false, terms, "TOO_MANY_DICE");
                terms.Add(new DiceTerm("dice", sign, count, faces, 0));
                position += diceMatch.Length;
            }
            else
            {
                var intMatch = IntRegex.Match(rest);
                if (!intMatch.Success) return (false, terms, "INVALID_DICE_TERM");
                var value = ParseIntSafe(intMatch.Groups[1].Value);
                if (value > MaxDiceConstant) return (false, terms, "DICE_CONSTANT_OUT_OF_RANGE");
                terms.Add(new DiceTerm("const", sign, 0, 0, value));
                position += intMatch.Length;
            }
            if (terms.Count > MaxDiceTerms) return (false, terms, "TOO_MANY_DICE_TERMS");
            hasPrevious = true;
        }

        if (terms.Count == 0) return (false, terms, "EMPTY_DICE_EXPRESSION");
        return (true, terms, "");
    }

    private static int ParseIntSafe(string text)
    {
        // JS Number.parseInt 对超长数字可溢出为 Infinity，这里以 clamp 方式表示越界。
        long value = 0;
        foreach (var c in text)
        {
            if (c < '0' || c > '9') continue;
            value = value * 10 + (c - '0');
            if (value > int.MaxValue) return int.MaxValue;
        }
        return (int)value;
    }

    public static int DiceCountOfTerms(IEnumerable<DiceTerm> terms)
    {
        var total = 0;
        foreach (var term in terms)
        {
            if (term.Kind == "dice") total += term.Count;
        }
        return total;
    }

    public static (bool Ok, int Total, RngState Rng, string Reason) RollDiceCount(int count, int faces, RngState rng)
    {
        if (count < 1 || count > 200) return (false, 0, rng, "DICE_COUNT_OUT_OF_RANGE");
        if (faces < 1 || faces > MaxDiceFaces) return (false, 0, rng, "DICE_FACES_OUT_OF_RANGE");
        if (faces == 1) return (true, count, rng, "");
        var current = rng;
        var total = 0;
        for (var die = 0; die < count; die += 1)
        {
            var roll = current.RollBetween(1, faces);
            total += roll.Value;
            current = roll.Next;
        }
        return (true, total, current, "");
    }

    public static (bool Ok, int Total, RngState Rng, string Reason) RollDiceTerms(IEnumerable<DiceTerm> terms, RngState rng)
    {
        var current = rng;
        var total = 0;
        foreach (var term in terms)
        {
            if (term.Kind == "const")
            {
                total += term.Sign * term.Value;
                continue;
            }
            for (var die = 0; die < term.Count; die += 1)
            {
                var roll = current.RollBetween(1, term.Faces);
                total += term.Sign * roll.Value;
                current = roll.Next;
            }
        }
        return (true, total, current, "");
    }

    public static (bool Ok, int Total, RngState Rng, string Reason) EvaluateExpression(string input, RngState rng)
    {
        var parsed = Parse(input);
        if (!parsed.Ok) return (false, 0, rng, parsed.Reason);
        return RollDiceTerms(parsed.Terms, rng);
    }

    public static (bool Ok, int Total, RngState Rng, string Reason) EvaluatePool(int count, int faces, int bonus, RngState rng, bool critical)
    {
        var rolled = RollDiceCount(critical ? count * 2 : count, faces, rng);
        if (!rolled.Ok) return rolled;
        return (true, rolled.Total + bonus, rolled.Rng, "");
    }

    public static (bool Ok, int Steps, string Reason) ResolveScalingSteps(JsonNode? scaling, int spellLevel, int slotLevel, int casterLevel, int? upcast = null)
    {
        var metric = J.Str(scaling, "metric");
        if (metric == "slotLevel")
        {
            if (spellLevel < 1) return (false, 0, "SCALING_LEVEL_MISMATCH");
            if (slotLevel < spellLevel) return (false, 0, "SLOT_LEVEL_INVALID");
            var derived = slotLevel - spellLevel;
            var steps = upcast ?? derived;
            if (steps < 0) return (false, 0, "SLOT_LEVEL_INVALID");
            if (steps > 9 || steps > 16) return (false, 0, "SCALING_STEPS_OUT_OF_RANGE");
            return (true, steps, "");
        }
        if (spellLevel != 0) return (false, 0, "SCALING_LEVEL_MISMATCH");
        var count = 0;
        foreach (var threshold in J.ArrAt(scaling, "thresholds"))
        {
            if (casterLevel >= J.ToDouble(threshold)) count += 1;
        }
        return (true, count, "");
    }

    public static (bool Ok, int Total, RngState Rng, string Reason) EvaluateScaledAmount(
        string baseExpr,
        string? perStep,
        int steps,
        int bonus,
        RngState rng,
        bool critical)
    {
        if (steps < 0 || steps > 16) return (false, 0, rng, "SCALING_STEPS_OUT_OF_RANGE");
        var parsedBase = Parse(baseExpr);
        if (!parsedBase.Ok) return (false, 0, rng, parsedBase.Reason);
        var totalDice = DiceCountOfTerms(parsedBase.Terms);
        List<DiceTerm>? stepTerms = null;
        if (steps > 0)
        {
            if (string.IsNullOrEmpty(perStep)) return (false, 0, rng, "SCALING_PER_STEP_MISSING");
            var parsedStep = Parse(perStep);
            if (!parsedStep.Ok) return (false, 0, rng, parsedStep.Reason);
            totalDice += DiceCountOfTerms(parsedStep.Terms) * steps;
            if (totalDice > 400) return (false, 0, rng, "TOO_MANY_DICE");
            stepTerms = parsedStep.Terms;
        }
        else if (perStep != null)
        {
            var parsedStep = Parse(perStep);
            if (!parsedStep.Ok) return (false, 0, rng, parsedStep.Reason);
        }
        if (totalDice > 400) return (false, 0, rng, "TOO_MANY_DICE");

        List<DiceTerm> DoubleDice(IEnumerable<DiceTerm> terms)
        {
            return critical
                ? terms.Select(term => term.Kind == "dice" ? term with { Count = term.Count * 2 } : term).ToList()
                : terms.ToList();
        }

        var current = rng;
        var total = 0;
        var baseRoll = RollDiceTerms(DoubleDice(parsedBase.Terms), current);
        if (!baseRoll.Ok) return (false, 0, rng, string.IsNullOrEmpty(baseRoll.Reason) ? "DICE_ROLL_FAILED" : baseRoll.Reason);
        current = baseRoll.Rng;
        total += baseRoll.Total;
        if (stepTerms != null)
        {
            var critStep = DoubleDice(stepTerms);
            for (var index = 0; index < steps; index += 1)
            {
                var rolled = RollDiceTerms(critStep, current);
                if (!rolled.Ok) return (false, 0, rng, string.IsNullOrEmpty(rolled.Reason) ? "DICE_ROLL_FAILED" : rolled.Reason);
                total += rolled.Total;
                current = rolled.Rng;
            }
        }
        total += bonus;
        return (true, total, current, "");
    }

    // ---- JSON-facing wrappers used by fixtures and ruleset code ----

    public static JsonObject ParseToJson(string input)
    {
        var parsed = Parse(input);
        if (!parsed.Ok) return new JsonObject { ["ok"] = false, ["reason"] = parsed.Reason };
        var terms = new JsonArray();
        foreach (var term in parsed.Terms)
        {
            if (term.Kind == "dice")
            {
                terms.Add(new JsonObject { ["kind"] = "dice", ["sign"] = term.Sign, ["count"] = term.Count, ["faces"] = term.Faces });
            }
            else
            {
                terms.Add(new JsonObject { ["kind"] = "const", ["sign"] = term.Sign, ["value"] = term.Value });
            }
        }
        return new JsonObject { ["ok"] = true, ["terms"] = terms };
    }

    private static JsonObject ResultJson(bool ok, int total, RngState rng, string reason)
    {
        if (!ok) return new JsonObject { ["ok"] = false, ["total"] = 0, ["rng"] = rng.ToJson(), ["reason"] = reason };
        return new JsonObject { ["ok"] = true, ["total"] = total, ["rng"] = rng.ToJson() };
    }

    public static JsonObject EvaluateExpressionJson(string input, JsonNode? rngNode)
    {
        var rng = RngState.FromJson(rngNode);
        var result = EvaluateExpression(input, rng);
        return ResultJson(result.Ok, result.Total, result.Rng, result.Reason);
    }

    public static JsonObject EvaluatePoolJson(JsonNode? pool, JsonNode? rngNode, bool critical)
    {
        var rng = RngState.FromJson(rngNode);
        var result = EvaluatePool(J.Int(pool, "count"), J.Int(pool, "faces"), J.Int(pool, "bonus"), rng, critical);
        return ResultJson(result.Ok, result.Total, result.Rng, result.Reason);
    }

    public static JsonObject EvaluateScaledAmountJson(JsonNode? amount, JsonNode? rngNode, bool critical)
    {
        var rng = RngState.FromJson(rngNode);
        var perStepNode = amount is JsonObject obj && obj.TryGetPropertyValue("perStep", out var ps) ? ps : null;
        var perStep = perStepNode is null ? null : J.NodeStr(perStepNode);
        var result = EvaluateScaledAmount(
            J.Str(amount, "base"),
            perStep,
            J.Int(amount, "steps"),
            J.Int(amount, "bonus"),
            rng,
            critical);
        if (!result.Ok) return new JsonObject { ["ok"] = false, ["reason"] = result.Reason };
        return new JsonObject { ["ok"] = true, ["total"] = result.Total, ["rng"] = result.Rng.ToJson() };
    }
}
