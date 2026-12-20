using System;
using System.IO;
using System.Globalization;
using System.Text;
using System.Linq;
using System.Collections.Generic;
using System.Threading;
using Dict = System.Collections.Generic.Dictionary<string, object>;

namespace JingJian
{
    public static class Cli
    {
        static string Help => L.English ? @"JingJian · Local color grading and editing
  jingjian-cli doctor | guide | schema | formats
  jingjian-cli init    new.jjp [media1 media2 ...] [--keep 8] [--script script.txt]
  jingjian-cli brief   project.jjp [--script script.txt] [--assets ID,ID] [--local]
  jingjian-cli pack    project.jjp handoff.zip [--proxies] [--script script.txt] [--assets ID,ID]
  jingjian-cli check   project.jjp --plan plan.json [--only all|color|edit]
  jingjian-cli apply   project.jjp new.jjp --plan plan.json [--only all|color|edit]
  jingjian-cli stage   project.jjp --plan plan.json
  jingjian-cli probe   media
  jingjian-cli analyze media_or_project
  jingjian-cli new     media new.jjp [--auto] [--patch settings.json] [--lut file.cube]
  jingjian-cli revise  old.jjp new.jjp --patch changes.json [--step name] [--version V02]
  jingjian-cli still   input frame.png [--time seconds] [--original] [--edge 1920]
  jingjian-cli report  project comparison.jpg [--time seconds] [--detail]
  jingjian-cli render  project output.mp4 [--codec h264|hevc|nvenc|vp9|prores|prores4444] [--mute] [--edge 1920] [--fps 25]
  jingjian-cli cube    project grade.cube
  jingjian-cli audio   project mix.wav  (WAV / M4A / MP3 / FLAC / Opus / AIFF)
  Common options  --lang zh|en  --title name  --note text  --version label  --force (replace existing output, never source media)
  UTF-8 patches support grade, edit, regions, append, sounds, active, note, title, version, time and steps."
                                        : @"镜笺 · 本地工程与渲染工具
  jingjian-cli doctor | guide | schema | formats
  jingjian-cli init    新.jjp [原片1 原片2 ...] [--keep 8] [--script 脚本.txt]
  jingjian-cli brief   工程.jjp [--script 脚本.txt] [--assets ID,ID] [--local]
  jingjian-cli pack    工程.jjp 交接.zip [--proxies] [--script 脚本.txt] [--assets ID,ID]
  jingjian-cli check   工程.jjp --plan 方案.json [--only all|color|edit]
  jingjian-cli apply   工程.jjp 新.jjp --plan 方案.json [--only all|color|edit]
  jingjian-cli stage   工程.jjp --plan 方案.json
  jingjian-cli probe   原片
  jingjian-cli analyze 原片或工程
  jingjian-cli new     原片 新.jjp [--auto] [--patch 参数.json] [--lut 文件.cube]
  jingjian-cli revise  旧.jjp 新.jjp --patch 修改.json [--step 改动名] [--version V02]
  jingjian-cli still   工程或原片 画面.png [--time 秒] [--original] [--edge 1920]
  jingjian-cli report  工程 对比.jpg [--time 秒] [--detail]
  jingjian-cli render  工程 成片.mp4 [--codec h264|hevc|nvenc|vp9|prores|prores4444] [--mute] [--edge 1920] [--fps 25]
  jingjian-cli cube    工程 调色.cube
  jingjian-cli audio   工程 声音.wav  (WAV / M4A / MP3 / FLAC / Opus / AIFF)
  通用选项  --lang zh|en  --title 标题  --note 说明  --version 版本  --force (允许更新已有输出，禁止覆盖原片)
  UTF-8 补丁可以包含 grade、edit、regions、append、sounds、active、note、title、version、time 或 steps 数组。";
        static void Merge(Dict dst, Dict patch)
        {
            foreach (var kv in patch)
            {
                if (!dst.ContainsKey(kv.Key) || kv.Key == "Length" || kv.Value == null)
                    throw new Exception(L.T("未知参数 ", "Unknown parameter ") + kv.Key);
                if (kv.Value is Dict sub && dst[kv.Key] is Dict obj)
                    Merge(obj, sub);
                else
                    dst[kv.Key] = kv.Value;
            }
        }
        static void Apply(Project p, Dict patch, Clip c, string fallback, List<string> log, Func<string, Clip> probe)
        {
            if (patch.Get("append") != null)
                foreach (var add in J.As<List<Dict>>(patch.Get("append")))
                {
                    if (p.clips.Count >= 200)
                        throw new Exception(L.T("最多添加 200 个视频片段。", "Add up to 200 video clips."));
                    var media = probe(add.Str("source"));
                    var ins = Part.From(media);
                    if (add.Get("state") != null)
                        ins.state = J.As<State>(add.Get("state"));
                    ins.linked = J.As<bool>(add.Get("linked") ?? true);
                    ins.Bind(media);
                    p.clips.Add(ins);
                }
            if (patch.Get("active") != null)
            {
                p.Select((int)patch.Num("active"));
                p.time = p.state.edit.start;
            }
            if (!J.Same(c.path, p.source))
                c = probe(p.source);
            var part = p.clips[p.active];
            var statePatch = patch.Get("state") as Dict;
            bool color = patch.ContainsKey("grade") || patch.ContainsKey("regions") ||
                         (statePatch?.ContainsKey("grade") ?? false) || (statePatch?.ContainsKey("regions") ?? false);
            bool edit =
                patch.ContainsKey("edit") || patch.ContainsKey("linked") || (statePatch?.ContainsKey("edit") ?? false);
            if ((part.lockGrade && color) || (part.lockEdit && edit) ||
                (color || edit) && part.manual?.Count > 0 && Protected(patch, statePatch, part.manual))
                throw new Exception(L.T("旧补丁会覆盖已锁定或手调字段，请使用带编号的助手方案。",
                                        "This legacy patch would overwrite locked or manually edited values. Use an " +
                                        "ID-based assistant plan."));
            if (patch.ContainsKey("sounds") && p.sounds.Any(s => s.lockEdit || s.manual?.Count > 0))
                throw new Exception(L.T("声音中有锁定或手调内容，不可整组覆盖。",
                                        "Locked or manually adjusted audio cannot be replaced in bulk."));
            if (patch.ContainsKey("linked"))
                p.clips[p.active].linked = J.As<bool>(patch["linked"]);
            if (patch.Get("sounds") != null)
            {
                p.sounds = J.As<List<Sound>>(patch["sounds"]);
                foreach (var au in p.sounds)
                    au.Bind(probe(au.source));
            }
            var v = J.Read<Dict>(J.Json(p.state));
            foreach (string key in patch.Keys)
                if (!new[] { "grade", "edit", "name", "state", "version", "title", "note", "time", "markers", "steps",
                             "append", "sounds", "active", "linked", "regions" }
                         .Contains(key))
                    throw new Exception(L.T("未知补丁字段 ", "Unknown patch field ") + key);
            if (patch.Get("state") is Dict state)
                Merge(v, state);
            if (patch.Get("grade") is Dict g)
                Merge((Dict)v["grade"], g);
            if (patch.Get("edit") is Dict e)
                Merge((Dict)v["edit"], e);
            if (patch.Get("regions") != null)
                v["regions"] = patch["regions"];
            p.state = J.As<State>(v);
            p.version = patch.Str("version", p.version);
            p.note = patch.Str("note", p.note);
            p.title = patch.Str("title", p.title);
            p.time = patch.Num("time", p.time);
            if (patch.Get("markers") != null)
                p.markers = J.As<List<Marker>>(patch.Get("markers"));
            p.Fix(c);
            var fields = new List<string>();
            foreach (var data in new[] { patch, statePatch })
                if (data != null)
                    foreach (var k in data.Keys)
                        if (data[k] is Dict group && (k == "edit" || k == "grade"))
                            fields.AddRange(group.Select(kv => k + "." + kv.Key + "=" + J.Limit(J.Json(kv.Value), 48)));
                        else if (k == "regions" || k == "sounds" || k == "append" || k == "linked")
                            fields.Add(k);
            log.Add(L.T("镜头 ", "Shot ") + (p.active + 1) + " · " + J.Limit(patch.Str("name", fallback), 80) + "  " +
                    String.Join(", ", fields));
        }
        static bool Protected(Dict patch, Dict state, List<string> manual)
        {
            foreach (var path in manual)
                foreach (var obj in new[] { patch, state })
                {
                    if (obj == null)
                        continue;
                    object value = obj;
                    foreach (var key in path.Split('.'))
                    {
                        if (!(value is Dict dict) || !dict.ContainsKey(key))
                        {
                            value = null;
                            break;
                        }
                        value = dict[key];
                    }
                    if (value != null)
                        return true;
                }
            return false;
        }
        public static int Main(string[] args)
        {
            Console.OutputEncoding = new UTF8Encoding(false);
            CultureInfo.CurrentCulture = CultureInfo.InvariantCulture;
            var cancel = new CancellationTokenSource();
            Console.CancelKeyPress += (s, e) =>
            {
                e.Cancel = true;
                cancel.Cancel();
            };
            var ct = cancel.Token;
            try
            {
                // Global flag goes before the command or at the end. It never enters a project.
                string language = Environment.GetEnvironmentVariable("JINGJIAN_LANG");
                if (args.Length > 0 && args[0] == "--lang")
                {
                    language = args.Length > 1 ? args[1] : "";
                    args = args.Skip(2).ToArray();
                }
                else if (args.Length >= 3 && args[args.Length - 2] == "--lang")
                {
                    language = args[args.Length - 1];
                    args = args.Take(args.Length - 2).ToArray();
                }
                L.English = L.IsEnglish(language ?? "zh");
                if (args.Length == 1 && (args[0] == "schema" || args[0] == "guide"))
                {
                    Console.WriteLine(args[0] == "schema" ? Brief.Schema() : Brief.Guide);
                    return 0;
                }
                if (args.Length == 1 && args[0] == "formats")
                {
                    Console.WriteLine(J.Json(ExportFormat.All));
                    return 0;
                }
                if (args.Length == 1 && args[0] == "doctor")
                    return AssistantCli.Doctor();
                if (args.Length == 1 && args[0] == "--version")
                {
                    Console.WriteLine(AssistantCli.Version);
                    return 0;
                }
                if (args.Length < 2)
                {
                    Console.WriteLine(Help);
                    return args.Length < 1 || args[0] == "--help" ? 0 : 1;
                }
                string verb = args[0].ToLowerInvariant(), input = J.LocalPath(args[1]);
                if (verb == "init")
                    return AssistantCli.Init(args, ct);
                var opts = new Dict();
                string output = null;
                for (int i = 2; i < args.Length; i++)
                {
                    if (args[i].StartsWith("--"))
                    {
                        var key = args[i].Substring(2);
                        if (new[] { "force", "auto", "original", "detail", "proxies", "local", "mute" }.Contains(key))
                            opts[key] = true;
                        else if (!new[] { "note", "version", "title", "time", "step", "lut", "patch", "edge", "codec",
                                          "fps", "source", "script", "assets", "plan", "only" }
                                      .Contains(key) ||
                                 i + 1 >= args.Length)
                            throw new Exception(L.T("参数不完整或无法识别 ", "Unknown or incomplete argument ") +
                                                args[i]);
                        else
                            opts[key] = args[++i];
                    }
                    else if (output == null)
                        output = J.LocalPath(args[i]);
                    else
                        throw new Exception(L.T("多余的参数 ", "Unexpected argument ") + args[i]);
                }
                if (verb != "render" && opts.ContainsKey("mute"))
                    throw new Exception(
                        L.T("--mute 仅用于导出无声视频。", "--mute only applies to silent video exports."));
                if (verb == "audio" && opts.ContainsKey("codec"))
                    throw new Exception(
                        L.T("纯音频编码由输出文件扩展名决定。", "The filename extension selects the audio codec."));
                var bank = new LutBank();
                Project p = null;
                if (input.EndsWith(".jjp", StringComparison.OrdinalIgnoreCase) ||
                    input.EndsWith(".json", StringComparison.OrdinalIgnoreCase))
                    p = Project.Load(input);
                if (AssistantCli.Handles(verb))
                    return AssistantCli.Run(verb, input, p, output, opts, bank, ct);
                if (opts.Keys.Any(k => new[] { "plan", "only", "script", "assets", "proxies", "local" }.Contains(k)))
                    throw new Exception(L.T("请用 brief、pack、check、apply 或 stage 操作助手方案。",
                                            "Use brief, pack, check, apply or stage with assistant plans."));
                if (p != null && p.IsBlank())
                    throw new Exception(L.T("工程的时间线上还没有镜头，请先将视频从素材箱加入时间线。",
                                            "Add a video from the bin to the timeline first."));
                if ((p != null && verb == "new") || (p == null && verb == "revise"))
                    throw new Exception(L.T("new 需要原片，revise 需要工程。",
                                            "new requires source media. revise requires a project."));
                Clip c = Media.Probe(opts.Str("source", p?.source ?? input), ct);
                if (verb == "probe")
                {
                    Console.WriteLine(J.Pretty(J.Json(c)));
                    return 0;
                }
                if (c.audioOnly)
                    throw new Exception(L.T("请先指定包含画面的素材。", "Choose media containing video."));
                var table = new Dictionary<string, Clip>(StringComparer.OrdinalIgnoreCase) { [c.path] = c };
                var log = new List<string>();
                Clip Cached(string path)
                {
                    ct.ThrowIfCancellationRequested();
                    path = J.LocalPath(path);
                    if (!table.TryGetValue(path, out var value))
                        table[path] = value = Media.Probe(path, ct);
                    return value;
                }
                if (p == null)
                    p = Project.New(c);
                else
                {
                    p.Fix(c);
                    bank.Load(p);
                    table = p.ReadClips(ct);
                }
                if (verb == "analyze")
                {
                    Console.WriteLine(J.Pretty(J.Json(Media.Analyze(c, p.state.edit.start, p.state.edit.end, ct))));
                    return 0;
                }
                if (output == null)
                    throw new Exception(L.T("请指定输出文件。", "Specify an output file."));
                if (J.Same(c.path, output) || J.Same(input, output) || J.Same(opts.Str("lut"), output) ||
                    J.Same(opts.Str("patch"), output))
                    throw new Exception(
                        L.T("不可覆盖输入，另存为新的文件名。", "Choose a new name to preserve the input."));
                if (File.Exists(output) && !opts.ContainsKey("force"))
                    throw new Exception(L.T("输出已存在，请改名或明确使用 --force。",
                                            "Output exists. Choose a new name or use --force explicitly."));
                string ext = Path.GetExtension(output).ToLowerInvariant();
                if (verb == "revise" || (verb == "new" && (opts.ContainsKey("auto") || opts.ContainsKey("lut") ||
                                                           opts.ContainsKey("patch"))))
                    p.Archive(p.Snapshot(p.version));
                if (opts.ContainsKey("auto"))
                {
                    var init = J.Read<Dict>(J.Json(Media.Analyze(c, p.state.edit.start, p.state.edit.end, ct)));
                    Apply(p, new Dict { { "grade", init["grade"] } }, c, L.T("根据镜头起调", "Starting grade"), log,
                          Cached);
                }
                if (opts.ContainsKey("lut"))
                {
                    var id = bank.Add(J.LocalPath(opts.Str("lut")));
                    Apply(p, new Dict { { "grade", new Dict { { "lut", id }, { "lutMix", 100 } } } }, c,
                          L.T("导入 LUT", "Import LUT"), log, Cached);
                }
                if (opts.ContainsKey("patch"))
                {
                    var patch = J.Read<Dict>(File.ReadAllText(J.LocalPath(opts.Str("patch")), Encoding.UTF8));
                    if (patch.ContainsKey("steps"))
                    {
                        var steps = J.As<List<Dict>>(patch.Get("steps"));
                        patch.Remove("steps");
                        if (steps.Count > 200)
                            throw new Exception(L.T("单次最多 200 步。", "At most 200 steps per operation."));
                        foreach (var step in steps)
                            Apply(p, step, c, opts.Str("step", L.T("镜头调整", "Adjust shot")), log, Cached);
                    }
                    if (patch.Count > 0)
                        Apply(p, patch, c, opts.Str("step", L.T("镜头调整", "Adjust shot")), log, Cached);
                }
                if (!J.Same(c.path, p.source))
                    c = Cached(p.source);
                if (p.Paths(true).Any(z => J.Same(z, output)))
                    throw new Exception(
                        L.T("不可覆盖工程引用的素材。", "Output cannot overwrite media referenced by the project."));
                p.title = opts.Str("title", p.title);
                p.note = opts.Str("note", p.note);
                p.version = opts.Str("version", p.version);
                p.time = opts.Num("time", p.time);
                p.Fix(c);
                if (log.Count > 0 && (verb == "new" || verb == "revise"))
                    p.RecordBatch(opts.Str("step", log.Count > 1
                                                       ? L.T("批量调整 ", "Batch · ") + log.Count + L.T(" 步", " steps")
                                                       : J.Limit(log[0], 72)),
                                  log);
                int edge = (int)J.Clamp(opts.Num("edge", 0), 0, 8192);
                var options =
                    new RenderSettings { codec = opts.Str("codec", ""), mute = opts.ContainsKey("mute"), edge = edge,
                                         fps = opts.Str("fps", p.fps), detail = opts.ContainsKey("detail") };
                if (verb == "new" || verb == "revise")
                {
                    if (ext != ".jjp" && ext != ".json")
                        throw new Exception(L.T("工程文件用 .jjp 扩展名。", "Use the .jjp extension for projects."));
                    p.Save(output, c, bank);
                }
                else if (verb == "cube" && ext == ".cube")
                {
                    if (p.state.regions.Count > 0)
                        Console.Error.WriteLine(
                            L.T("LUT 仅包含所选镜头的全局调色，不包含空间选区。",
                                "The LUT includes the selected clip’s base grade. Spatial masks are excluded."));
                    new ColorPipe(p.state.grade, bank)
                        .SaveCube(output, 65, p.CurrentLook() == null ? null : new ColorPipe(p.CurrentLook(), bank));
                }
                else if (verb == "audio")
                    Render.Audio(p, output, (x, t) => Console.Error.WriteLine(Math.Round(x * 100) + "%  " + t), ct);
                else if (verb == "render")
                    Render.Video(c, p, bank, output, options,
                                 (x, t) => Console.Error.WriteLine(Math.Round(x * 100) + "%  " + t), ct);
                else if ((verb == "still" || verb == "report") && new[] { ".jpg", ".png", ".jpeg" }.Contains(ext))
                {
                    if (verb == "still" && opts.ContainsKey("original"))
                    {
                        var dim = Media.LimitSize(c, edge == 0 ? Math.Max(c.width, c.height) : edge);
                        using (var im = PixelEngine.BitmapOf(Media.Decode(c, p.time, dim[0], dim[1], ct), dim[0],
                                                             dim[1])) Render.ImageFile(im, output);
                    }
                    else
                    {
                        using (var im = new Stills(c, p, bank, ct, verb == "report" ? 2400 : edge, verb == "report"))
                        {
                            if (verb == "report")
                                using (var review = Report.Sheet(c, p, bank, im, options.detail))
                                    Render.ImageFile(review, output);
                            else
                                Render.ImageFile(im.after, output);
                        }
                    }
                }
                else
                    throw new Exception(L.T("命令或输出扩展名不正确。\n", "Invalid command or output extension.\n") +
                                        Help);
                Console.WriteLine(output);
                return 0;
            }
            catch (OperationCanceledException)
            {
                Console.Error.WriteLine(L.T("已取消。", "Canceled."));
                return 130;
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine(L.T("镜笺 · ", "JingJian · ") + ex.Message);
                return 2;
            }
        }
    }
}
