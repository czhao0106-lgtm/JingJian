using System;
using System.IO;
using System.Linq;
using System.Collections;
using System.Collections.Generic;
using System.Threading;
using Dict = System.Collections.Generic.Dictionary<string, object>;

namespace JingJian
{
    // The desktop passes a private deserialized copy. CLI writes only a new file.
    // Responses contain IDs and editable values only, never commands or local paths.
    internal sealed class Plan
    {
        internal const string Format = "jingjian/plan-1";
        internal const int MaxBytes = 4 * 1024 * 1024;
        public string stage, note;
        public int progress, added, updated, audio;
        public bool changed;
        public List<string> details = new List<string>(), skipped = new List<string>();
        public List<string> focus = new List<string>();
        internal static string Sidecar(string input) => input + ".ai.json";
        internal static string Read(string path)
        {
            path = J.LocalPath(path);
            if (!path.EndsWith(".json", StringComparison.OrdinalIgnoreCase) || new FileInfo(path).Length > MaxBytes)
                throw new Exception(
                    L.T("请提供不超过 4 MiB 的镜笺方案 JSON。", "Provide a JingJian plan in JSON up to 4 MiB."));
            return File.ReadAllText(path, J.Utf8);
        }
        static void Fields(Dict obj, string allowed)
        {
            if (obj == null)
                throw new Exception(L.T("方案中应为 JSON 对象。", "Expected a JSON object in the plan."));
            var keys = allowed.Split(' ');
            foreach (var k in obj.Keys)
                if (!keys.Contains(k) || obj[k] == null)
                    throw new Exception(L.T("未知字段或空值 ", "Unknown field or null value · ") + J.Limit(k, 60));
        }
        static List<Dict> Items(Dict obj, string name, int max)
        {
            if (!obj.ContainsKey(name))
                return new List<Dict>();
            if (!(obj[name] is IList a) || a.Count > max || a.Cast<object>().Any(v => !(v is Dict)))
                throw new Exception(name + L.T(" 应为对象数组，最多 ", " must be an array of objects with up to ") +
                                    max + L.T(" 项。", " items."));
            return a.Cast<Dict>().ToList();
        }
        internal static ISet<string> ReferencedAssets(string json)
        {
            var plan = J.Read<Dict>(json);
            if (plan == null)
                throw new Exception(L.T("方案为空。", "Empty plan."));
            return new HashSet<string>(Items(plan, "shots", 200)
                                           .Concat(Items(plan, "audio", 200))
                                           .Where(row => row.ContainsKey("assetId"))
                                           .Select(row => row.Str("assetId")));
        }
        static string StringValue(Dict obj, string name, int max, string fallback = null)
        {
            if (!obj.ContainsKey(name) && fallback != null)
                return fallback;
            if (!(obj.Get(name) is string s) || s.Length > max)
                throw new Exception(name + L.T(" 必须为不超过 ", " must be text of up to ") + max +
                                    L.T(" 字的文本。", " characters."));
            return s;
        }
        static double Number(object x, string field)
        {
            if (!(x is int || x is long || x is decimal || x is float || x is double))
                throw new Exception(field + L.T(" 必须是数字。", " must be numeric."));
            double value = Convert.ToDouble(x);
            if (double.IsNaN(value) || double.IsInfinity(value))
                throw new Exception(field + L.T(" 必须为有限值。", " must be finite."));
            return value;
        }
        static bool Bool(object x, string key)
        {
            if (!(x is bool b))
                throw new Exception(key + L.T(" 必须为 true 或 false。", " must be true or false."));
            return b;
        }
        static void NumericArray(object value, int depth, string field)
        {
            if (depth == 0)
            {
                Number(value, field);
                return;
            }
            if (!(value is IList list) || list.Count > 256)
                throw new Exception(field + L.T(" 数组格式不正确。", " has an invalid array format."));
            foreach (object item in list)
                NumericArray(item, depth - 1, field);
        }
        static Dict ObjectOf(object v) => J.Read<Dict>(J.Json(v));
        static string Show(object value)
        {
            if (value is IList || value is Dict)
                return L.T("已修改", "Changed");
            return J.Limit(value?.ToString(), 28);
        }
        static readonly string GradeKeys =
            "inputBlack inputWhite exposure contrast midtones shadows highlights blacks " +
            "whites temperature tint saturation vibrance fade rolloff intensity lutMix hsl wheels curves";
        const string EditKeys = "start end speed reverse volume denoise turn flipX flipY motion fit ease first last";
        const string SoundKeys = "at start end speed reverse volume fadeIn fadeOut muted";
        void Overlay(Dict dst, Dict update, string allowed, string label, List<string> manual, string prefix = "")
        {
            Fields(update, allowed);
            foreach (var kv in update)
            {
                var key = kv.Key;
                string prop = prefix + key;
                if (manual?.Contains(prop) == true)
                {
                    skipped.Add(label + " · " + prop + L.T(" 已手调", " manually adjusted"));
                    continue;
                }
                object old = dst.Get(key);
                if (old == null)
                    throw new Exception(L.T("目标参数不存在 ", "Parameter missing · ") + prop);
                if (old is Dict inner)
                {
                    Overlay(inner, kv.Value as Dict, "x y zoom angle", label, manual, prop + ".");
                    continue;
                }
                if (old is bool)
                    Bool(kv.Value, key);
                else if (old is string)
                {
                    if (key != "ease" || (kv.Value as string != "smooth" && kv.Value as string != "linear"))
                        throw new Exception(
                            L.T("运镜插值需为 smooth 或 linear。", "Motion interpolation must be smooth or linear."));
                }
                else if (old is IList)
                    NumericArray(kv.Value, key == "curves" ? 3 : 2, key);
                else
                {
                    double n = Number(kv.Value, key);
                    if (key == "turn" && (n < 0 || n > 3 || n != Math.Floor(n)))
                        throw new Exception(L.T("turn 只能为 0、1、2 或 3。", "turn must be 0, 1, 2 or 3."));
                }
                if (J.Json(old) == J.Json(kv.Value))
                    continue;
                dst[key] = kv.Value;
                details.Add(label + " · " + prop + "  " + Show(old) + " → " + Show(kv.Value));
            }
        }
        static void CheckFixed(object state, Dict requested, string label)
        {
            // Reject impossible ranges instead of silently producing a different cut or grade.
            var fixedValues = ObjectOf(state);
            foreach (var k in requested.Keys)
            {
                if (k == "Length" || !fixedValues.ContainsKey(k))
                    continue;
                if (!SameValue(requested[k], fixedValues[k]))
                    throw new Exception(
                        label + L.T(" 的 ", " · ") + k +
                        L.T(" 超出范围或与素材不符。", " is out of range or incompatible with the source."));
            }
        }
        static bool SameValue(object x, object y)
        {
            if (x is Dict a && y is Dict b)
                return a.All(k => b.ContainsKey(k.Key) && SameValue(k.Value, b[k.Key]));
            if (x is IList l && y is IList r)
                return l.Count == r.Count && l.Cast<object>().Zip(r.Cast<object>(), SameValue).All(v => v);
            if (x == null || y == null || x is string || x is bool || y is string || y is bool)
                return Equals(x, y);
            return Math.Abs(Number(x, L.T("参数", "parameters")) - Number(y, L.T("参数", "parameters"))) < 0.0000001;
        }
        Grade ApplyGrade(Grade grade, object update, string label, List<string> manual, string prefix)
        {
            var dst = ObjectOf(grade ?? new Grade());
            Overlay(dst, update as Dict, GradeKeys, label, manual, prefix);
            var result = J.As<Grade>(dst);
            result.Fix();
            CheckFixed(result, dst, label);
            return result;
        }
        Region NewRegion(Dict raw, Clip meta, string label)
        {
            Fields(raw, "name kind enabled invert feather opacity dx dy points interpolation keys grade");
            NumericArray(raw.Get("points"), 2, "points");
            if (raw.ContainsKey("name"))
                StringValue(raw, "name", 48);
            foreach (var name in new[] { "enabled", "invert" })
                if (raw.ContainsKey(name))
                    Bool(raw[name], name);
            foreach (var name in new[] { "feather", "opacity", "dx", "dy" })
                if (raw.ContainsKey(name))
                    Number(raw[name], name);
            foreach (var k in Items(raw, "keys", 4096))
            {
                Fields(k, "time points feather opacity");
                NumericArray(k.Get("points"), 2, "points");
                if (Number(k.Get("time"), "time") > meta.duration)
                    throw new Exception(L.T("遮罩关键帧超出原片时长。", "Mask keyframe outside source duration."));
                foreach (var name in new[] { "feather", "opacity" })
                    if (k.ContainsKey(name))
                        Number(k[name], name);
            }
            var obj = new Dict(raw);
            obj.Remove("grade");
            var r = J.As<Region>(obj);
            if (raw.ContainsKey("grade"))
                r.grade = ApplyGrade(r.grade, raw["grade"], label + L.T(" · 选区", " · Mask"), null, "");
            r.Fix();
            CheckFixed(r, obj, label);
            return r;
        }
        void EditShot(Part a, Dict values, Clip meta, string label, bool color, bool cut)
        {
            Fields(values, "assetId clipId edit grade linked regions");
            if (color && (values.ContainsKey("grade") || values.ContainsKey("regions")))
            {
                if (a.lockGrade)
                    skipped.Add(label + L.T(" · 调色已锁定", " · Color locked"));
                else
                {
                    if (values.ContainsKey("grade"))
                        a.state.grade = ApplyGrade(a.state.grade, values["grade"], label, a.manual, "grade.");
                    foreach (var obj in Items(values, "regions", 6))
                    {
                        if (a.manual.Contains("regions"))
                        {
                            skipped.Add(label + L.T(" · 选区已手调", " · Mask edited manually"));
                            break;
                        }
                        a.state.regions.Add(NewRegion(obj, meta, label));
                        details.Add(label + L.T(" · 新增选区", " · New mask"));
                    }
                }
            }
            if (cut && (values.ContainsKey("edit") || values.ContainsKey("linked")))
            {
                if (a.lockEdit)
                    skipped.Add(label + L.T(" · 剪辑已锁定", " · Edit locked"));
                else
                {
                    if (values.ContainsKey("edit"))
                    {
                        var dst = ObjectOf(a.state.edit);
                        Overlay(dst, values["edit"] as Dict, EditKeys, label, a.manual, "edit.");
                        var edit = J.As<Edit>(dst);
                        edit.Fix(meta);
                        CheckFixed(edit, dst, label);
                        a.state.edit = edit;
                    }
                    if (values.ContainsKey("linked"))
                    {
                        var linked = Bool(values["linked"], "linked");
                        if (a.manual.Contains("linked"))
                            skipped.Add(label + L.T(" · 原声已手调", " · Source audio edited manually"));
                        else if (a.linked != linked)
                        {
                            a.linked = linked;
                            details.Add(label + (linked ? L.T(" · 使用原声", " · Use source audio")
                                                        : L.T(" · 关闭原声", " · Disable source audio")));
                        }
                    }
                }
            }
            a.Bind(meta);
        }
        internal static Plan Apply(Project p, IDictionary<string, Clip> media, string json, string only,
                                   CancellationToken ct)
        {
            if (json == null || J.Utf8.GetByteCount(json) > MaxBytes)
                throw new Exception(L.T("助手方案为空或大于 4 MiB。", "Assistant plan is empty or exceeds 4 MiB."));
            var x = J.Read<Dict>(json);
            Fields(x, "format projectId base stage progress note shots changes audio order look");
            if (x.Str("format") != Format)
                throw new Exception(
                    L.T("请选择 jingjian/plan-1 方案，工程和素材清单不能作为方案。",
                        "Choose a jingjian/plan-1 file. Projects and media briefs cannot serve as plans."));
            if (!new[] { "all", "color", "edit" }.Contains(only))
                throw new Exception(L.T("--only 需为 all、color 或 edit。", "--only must be all, color or edit."));
            bool color = only != "edit", cut = only != "color";
            p.EnsureIds();
            p.CheckLimits();
            if (x.Str("projectId") != p.projectId)
                throw new Exception(L.T("方案属于其他工程。", "Plan belongs to a different project."));
            if (x.Str("base") != p.Revision())
                throw new Exception(
                    L.T("本地工程自交接后已变动。请保留手调，重新交给助手生成方案。",
                        "Project changed since handoff. Request a new plan to preserve your manual edits."));
            var result = new Plan { stage = StringValue(x, "stage", 48, L.T("助手草稿", "Assistant draft")),
                                    note = StringValue(x, "note", 480, "") };
            double progress = Number(x.Get("progress") ?? 100, "progress");
            if (progress < 0 || progress > 100 || progress != Math.Floor(progress))
                throw new Exception(
                    L.T("progress 需为 0 到 100 的整数。", "progress must be an integer from 0 to 100."));
            result.progress = (int)progress;
            var baseline = p.Snapshot(p.version);
            var assets = p.bin.ToDictionary(a => a.id);
            var existing = p.clips.ToDictionary(a => a.id);
            var locked = new Dictionary<string, double>();
            double pos = 0;
            foreach (var a in p.clips)
            {
                if (a.lockEdit)
                    locked[a.id] = pos;
                pos += a.state.edit.Length;
            }
            Clip Resolve(Dict row, out BinItem item)
            {
                string id = StringValue(row, "assetId", 100);
                if (!assets.TryGetValue(id, out item) || !media.TryGetValue(item.source, out Clip c))
                    throw new Exception(L.T("素材离线或编号无效 ", "Offline media or invalid ID · ") + id);
                return c;
            }
            var shots = Items(x, "shots", 200);
            if (cut && shots.Count + p.clips.Count > 200)
                throw new Exception(
                    L.T("加入方案后超过 200 个视频片段。", "Applying the plan would exceed 200 video clips."));
            if (only == "color" && p.IsBlank())
                throw new Exception(L.T("空时间线请先采纳剪辑，或选择全部。",
                                        "An empty timeline needs edits first. Select edits or all changes."));
            if (cut && x.ContainsKey("order"))
            {
                if (!(x["order"] is IList ids) || ids.Count != existing.Count ||
                    ids.Cast<object>().Any(id => !(id is string)))
                    throw new Exception(
                        L.T("order 必须列出所有现有片段 ID。", "order must list every existing clip ID."));
                var list = ids.Cast<string>().ToList();
                if (list.Distinct().Count() != existing.Count || list.Any(id => !existing.ContainsKey(id)))
                    throw new Exception(L.T("order 含有未知、遗漏或重复的片段 ID。",
                                            "order contains unknown, missing or duplicate clip IDs."));
                if (!list.SequenceEqual(p.clips.Select(a => a.id)))
                {
                    if (p.clips.Any(a => a.lockEdit || a.manual.Contains("order")))
                        throw new Exception(L.T("本次换序涉及锁定或手动排列的镜头，请移除 order。",
                                                "Remove order to preserve locked or manually arranged shots."));
                    p.clips = list.Select(id => existing[id]).ToList();
                    result.details.Add(L.T("调整镜头顺序", "Reorder shots"));
                }
            }
            if (cut)
                foreach (var row in shots)
                {
                    ct.ThrowIfCancellationRequested();
                    var meta = Resolve(row, out var bin);
                    if (row.ContainsKey("clipId"))
                        throw new Exception(L.T("新增镜头只能指定 assetId。", "New shots can only reference assetId."));
                    var a = Part.From(meta);
                    a.state.edit.start = bin.start;
                    a.state.edit.end = bin.end;
                    a.state.edit.canvas = p.clips.Count == 0 ? p.canvas : p.clips[0].state.edit.canvas;
                    var label = L.T("镜头 ", "Shot ") + (p.clips.Count + 1);
                    result.EditShot(a, row, meta, label, color, cut);
                    p.clips.Add(a);
                    result.added++;
                    result.focus.Add(a.id);
                    result.details.Add(label + " · " + a.sourceName + "  " + J.Time(a.state.edit.start) + " – " +
                                       J.Time(a.state.edit.end));
                }
            var changedIds = new HashSet<string>();
            foreach (var row in Items(x, "changes", 200))
            {
                ct.ThrowIfCancellationRequested();
                var id = StringValue(row, "clipId", 100);
                if (!existing.TryGetValue(id, out var a) || row.ContainsKey("assetId") || !changedIds.Add(id))
                    throw new Exception(L.T("请为每个原有镜头提供唯一且有效的 clipId。",
                                            "Supply one valid, unique clipId for each existing shot."));
                int before = result.details.Count;
                result.EditShot(a, row, media[a.source], L.T("镜头 ", "Shot ") + (p.clips.IndexOf(a) + 1), color, cut);
                if (result.details.Count > before)
                {
                    result.updated++;
                    result.focus.Add(id);
                }
            }
            if (color && x.ContainsKey("look"))
            {
                int before = result.details.Count;
                var grade = result.ApplyGrade(p.look, x["look"], L.T("全片风格", "Project look"), p.manualLook, "");
                if (result.details.Count > before)
                {
                    p.look = grade;
                    result.focus.AddRange(p.clips.Where(a => !a.lockGrade).Select(a => a.id));
                    if (p.clips.Any(a => a.lockGrade))
                        result.skipped.Add(
                            L.T("已锁调色的镜头沿用各自的原风格。", "Color-locked shots retain their original looks."));
                }
            }
            var revisedAudio = new HashSet<string>();
            if (cut)
                foreach (var row in Items(x, "audio", 200))
                {
                    ct.ThrowIfCancellationRequested();
                    Fields(row, "assetId soundId " + SoundKeys);
                    if (row.ContainsKey("assetId") == row.ContainsKey("soundId"))
                        throw new Exception(L.T("声音请指定 assetId 或 soundId 中的一项。",
                                                "Specify exactly one of assetId and soundId for audio."));
                    Sound sound;
                    if (row.ContainsKey("assetId"))
                    {
                        var meta = Resolve(row, out var bin);
                        sound = Sound.From(meta, 0);
                        sound.start = bin.start;
                        sound.end = bin.end;
                        p.sounds.Add(sound);
                        result.details.Add(L.T("加入声音 · ", "Added audio · ") + sound.sourceName);
                    }
                    else
                    {
                        string id = StringValue(row, "soundId", 100);
                        if (!revisedAudio.Add(id))
                            throw new Exception(
                                L.T("同一段声音只能修改一次。", "Each audio clip may only be changed once."));
                        sound = p.sounds.FirstOrDefault(a => a.id == id);
                        if (sound == null)
                            throw new Exception(L.T("声音编号无效。", "Invalid audio ID."));
                        if (sound.lockEdit)
                        {
                            result.skipped.Add(L.T("声音已锁定 · ", "Audio locked · ") + sound.sourceName);
                            continue;
                        }
                    }
                    var dst = ObjectOf(sound);
                    var fields = new Dict(row);
                    fields.Remove("assetId");
                    fields.Remove("soundId");
                    result.Overlay(dst, fields, SoundKeys, L.T("声音 ", "Audio ") + (p.sounds.IndexOf(sound) + 1),
                                   sound.manual);
                    var revised = J.As<Sound>(dst);
                    revised.Bind(media[sound.source]);
                    result.CheckSound(revised, dst, p);
                    p.sounds[p.sounds.IndexOf(sound)] = revised;
                    result.audio++;
                }
            pos = 0;
            foreach (var a in p.clips)
            {
                if (locked.TryGetValue(a.id, out var start) && Math.Abs(pos - start) > .000001)
                    throw new Exception(L.T("此次裁切会移动已锁定镜头的起点，请调整方案。",
                                            "The trim would move a locked shot. Revise the plan."));
                pos += a.state.edit.Length;
            }
            result.focus = result.focus.Distinct().ToList();
            result.changed = result.details.Count > 0;
            if (p.clips.Count == 0 && result.changed)
                throw new Exception(L.T("请先在 shots 中加入视频。", "Add video in shots first."));
            if (result.changed)
            {
                p.blank = false;
                int idx = p.clips.FindIndex(a => a.id == result.focus.FirstOrDefault());
                p.Select(Math.Max(0, idx));
                p.time = p.state.edit.SourceAt(Math.Min(.5, p.state.edit.Length * .5), p.clips[p.active].fps);
                if (result.note.Length > 0)
                    p.note = result.note;
                p.BindAll(media);
                p.CheckLimits();
                p.Archive(baseline);
                p.RecordBatch(result.stage, result.details);
            }
            return result;
        }
        void CheckSound(Sound revised, Dict dst, Project p)
        {
            CheckFixed(revised, dst, L.T("声音", "Audio"));
            if (revised.at >= p.Total)
                throw new Exception(L.T("声音起点在画面之外。", "Audio starts outside the video."));
            if (revised.at + revised.Length > p.Total + .01)
                skipped.Add(L.T("声音尾部将裁到画面结尾 · ", "Audio tail trimmed to video duration · ") +
                            revised.sourceName);
        }
    }
}
