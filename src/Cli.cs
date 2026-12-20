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
        const string Help = @"镜笺 · 本地工程与渲染工具
  jingjian-cli probe   原片
  jingjian-cli analyze 原片或工程
  jingjian-cli new     原片 新.jjp [--auto] [--patch 参数.json] [--lut 文件.cube]
  jingjian-cli revise  旧.jjp 新.jjp --patch 修改.json [--step 改动名] [--version V02]
  jingjian-cli still   工程或原片 画面.png [--time 秒] [--original] [--edge 1920]
  jingjian-cli report  工程 对比.jpg [--time 秒] [--detail]
  jingjian-cli render  工程 成片.mp4 [--codec h264|nvenc|prores|prores4444] [--edge 1920] [--fps 25]
  jingjian-cli cube    工程 调色.cube
  jingjian-cli audio   工程 声音.wav
  通用选项  --title 标题  --note 说明  --version 版本  --force (允许更新已有输出，禁止覆盖原片)
  UTF-8 补丁可以包含 grade、edit、regions、append、sounds、active、note、title、version、time 或 steps 数组。";
        static void Merge(Dict dst, Dict patch)
        {
            foreach (var kv in patch)
            {
                if (!dst.ContainsKey(kv.Key) || kv.Key == "Length")
                    throw new Exception("未知参数 " + kv.Key);
                if (kv.Value is Dict sub && dst[kv.Key] is Dict obj)
                    Merge(obj, sub);
                else
                    dst[kv.Key] = kv.Value;
            }
        }
        static void Apply(Project p, Dict patch, Clip c, string fallback)
        {
            if (patch.Get("append") != null)
                foreach (var add in J.As<List<Dict>>(patch.Get("append")))
                {
                    var media = Media.Probe(add.Str("source"));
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
                c = Media.Probe(p.source);
            if (patch.ContainsKey("linked"))
                p.clips[p.active].linked = J.As<bool>(patch["linked"]);
            if (patch.Get("sounds") != null)
            {
                p.sounds = J.As<List<Sound>>(patch["sounds"]);
                foreach (var au in p.sounds)
                    au.Bind(Media.Probe(au.source));
            }
            var v = J.Read<Dict>(J.Json(p.state));
            foreach (string key in patch.Keys)
                if (!new[] { "grade", "edit", "name", "state", "version", "title", "note", "time", "markers", "steps",
                             "append", "sounds", "active", "linked", "regions" }
                         .Contains(key))
                    throw new Exception("未知补丁字段 " + key);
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
            if (p.history.Count >= 200)
                p.history.RemoveAt(0);
            p.history.Add(p.Snapshot(patch.Str("name", fallback)));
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
                if (args.Length < 2)
                {
                    Console.WriteLine(Help);
                    return args.Length < 1 || args[0] == "--help" ? 0 : 1;
                }
                string verb = args[0].ToLowerInvariant(), input = J.LocalPath(args[1]);
                var opts = new Dict();
                string output = null;
                for (int i = 2; i < args.Length; i++)
                {
                    if (args[i].StartsWith("--"))
                    {
                        var key = args[i].Substring(2);
                        if (new[] { "force", "auto", "original", "detail" }.Contains(key))
                            opts[key] = true;
                        else if (!new[] { "note", "version", "title", "time", "step", "lut", "patch", "edge", "codec",
                                          "fps", "source" }
                                      .Contains(key) ||
                                 i + 1 >= args.Length)
                            throw new Exception("参数不完整或无法识别 " + args[i]);
                        else
                            opts[key] = args[++i];
                    }
                    else if (output == null)
                        output = J.LocalPath(args[i]);
                    else
                        throw new Exception("多余的参数 " + args[i]);
                }
                var bank = new LutBank();
                Project p = null;
                if (input.EndsWith(".jjp", StringComparison.OrdinalIgnoreCase) ||
                    input.EndsWith(".json", StringComparison.OrdinalIgnoreCase))
                    p = Project.Load(input);
                if (p != null && p.IsBlank())
                    throw new Exception("工程的时间线上还没有镜头，请先将视频从素材箱加入时间线。");
                if ((p != null && verb == "new") || (p == null && verb == "revise"))
                    throw new Exception("new 需要原片，revise 需要工程。");
                Clip c = Media.Probe(opts.Str("source", p?.source ?? input), ct);
                if (verb == "probe")
                {
                    Console.WriteLine(J.Pretty(J.Json(c)));
                    return 0;
                }
                if (c.audioOnly)
                    throw new Exception("请先指定包含画面的素材。");
                if (p == null)
                    p = Project.New(c);
                else
                {
                    p.Fix(c);
                    bank.Load(p);
                    p.ReadClips(ct);
                }
                if (verb == "analyze")
                {
                    Console.WriteLine(J.Pretty(J.Json(Media.Analyze(c, p.state.edit.start, p.state.edit.end, ct))));
                    return 0;
                }
                if (output == null)
                    throw new Exception("请指定输出文件。");
                if (J.Same(c.path, output) || J.Same(input, output) || J.Same(opts.Str("lut"), output) ||
                    J.Same(opts.Str("patch"), output))
                    throw new Exception("不可覆盖输入，另存为新的文件名。");
                if (File.Exists(output) && !opts.ContainsKey("force"))
                    throw new Exception("输出已存在，请改名或明确使用 --force。");
                string ext = Path.GetExtension(output).ToLowerInvariant();
                if (verb == "revise")
                {
                    if (p.versions.Count >= 110)
                        throw new Exception("请整理工程版本后再新增。");
                    p.versions.Add(p.Snapshot(p.version));
                    p.version = "V" + (p.versions.Count + 1).ToString("00");
                }
                if (opts.ContainsKey("auto"))
                {
                    var init = J.Read<Dict>(J.Json(Media.Analyze(c, p.state.edit.start, p.state.edit.end, ct)));
                    Apply(p, new Dict { { "grade", init["grade"] } }, c, "根据镜头起调");
                }
                if (opts.ContainsKey("lut"))
                {
                    var id = bank.Add(J.LocalPath(opts.Str("lut")));
                    Apply(p, new Dict { { "grade", new Dict { { "lut", id }, { "lutMix", 100 } } } }, c, "导入 LUT");
                }
                if (opts.ContainsKey("patch"))
                {
                    var patch = J.Read<Dict>(File.ReadAllText(J.LocalPath(opts.Str("patch")), Encoding.UTF8));
                    if (patch.ContainsKey("steps"))
                    {
                        var steps = J.As<List<Dict>>(patch.Get("steps"));
                        patch.Remove("steps");
                        if (steps.Count > 200)
                            throw new Exception("单次最多 200 步。");
                        foreach (var step in steps)
                            Apply(p, step, c, opts.Str("step", "镜头调整"));
                    }
                    if (patch.Count > 0)
                        Apply(p, patch, c, opts.Str("step", "镜头调整"));
                }
                if (!J.Same(c.path, p.source))
                    c = Media.Probe(p.source, ct);
                if (p.Paths(true).Any(z => J.Same(z, output)))
                    throw new Exception("不可覆盖工程引用的素材。");
                p.title = opts.Str("title", p.title);
                p.note = opts.Str("note", p.note);
                p.version = opts.Str("version", p.version);
                p.time = opts.Num("time", p.time);
                p.Fix(c);
                int edge = (int)J.Clamp(opts.Num("edge", 0), 0, 8192);
                var options =
                    new RenderSettings { codec = opts.Str("codec", ext == ".mov" ? "prores" : "h264"), edge = edge,
                                         fps = opts.Str("fps", p.fps), detail = opts.ContainsKey("detail") };
                if (verb == "new" || verb == "revise")
                {
                    if (ext != ".jjp" && ext != ".json")
                        throw new Exception("工程文件用 .jjp 扩展名。");
                    p.Save(output, c, bank);
                }
                else if (verb == "cube" && ext == ".cube")
                {
                    if (p.state.regions.Count > 0)
                        Console.Error.WriteLine("LUT 仅包含所选镜头的全局调色，不包含空间选区。");
                    new ColorPipe(p.state.grade, bank).SaveCube(output);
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
                    throw new Exception("命令或输出扩展名不正确。\n" + Help);
                Console.WriteLine(output);
                return 0;
            }
            catch (OperationCanceledException)
            {
                Console.Error.WriteLine("已取消。");
                return 130;
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine("镜笺 · " + ex.Message);
                return 2;
            }
        }
    }
}
