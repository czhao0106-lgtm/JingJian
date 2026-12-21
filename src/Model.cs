using System;
using System.IO;
using System.Text;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Web.Script.Serialization;

namespace JingJian
{
    internal static class J
    {
        public static JavaScriptSerializer Serializer() => new JavaScriptSerializer { MaxJsonLength = 100 * 1024 * 1024,
                                                                                      RecursionLimit = 80 };
        public static T Read<T>(string s) => Serializer().Deserialize<T>(s);
        public static T As<T>(object x) => x == null ? default(T) : Serializer().ConvertToType<T>(x);
        public static string Json(object x) => Serializer().Serialize(x);
        public static T Clone<T>(T item) => ReferenceEquals(item, null) ? default(T) : Read<T>(Json(item));
        public static object Get(this IDictionary<string, object> d, string name)
        {
            object v;
            return d != null && d.TryGetValue(name, out v) ? v : null;
        }
        public static string Str(this IDictionary<string, object> d, string name,
                                 string fallback = "") => d.Get(name)?.ToString() ?? fallback;
        public static double Num(this IDictionary<string, object> d, string name, double fallback = 0) => N(d.Str(name),
                                                                                                            fallback);
        public static double N(string s, double fallback = 0)
        {
            double n;
            return Double.TryParse(s, NumberStyles.Float, CultureInfo.InvariantCulture, out n) &&
                           !Double.IsInfinity(n) && !Double.IsNaN(n)
                       ? n
                       : fallback;
        }
        public static string F(double x) => x.ToString("0.######", CultureInfo.InvariantCulture);
        public static double Clamp(double x, double lo, double hi) => double.IsNaN(x) ? lo
                                                                                      : Math.Max(lo, Math.Min(hi, x));
        public static string Limit(string x,
                                   int n = 120) => string.IsNullOrEmpty(x) ? "" : x.Length > n? x.Substring(0, n) : x;
        public static readonly UTF8Encoding Utf8 = new UTF8Encoding(false);
        public static string Time(double t)
        {
            var x = TimeSpan.FromMilliseconds(Math.Max(0, Math.Round(t * 1000)));
            return ((int)x.TotalMinutes).ToString("00") + ":" + x.Seconds.ToString("00") + "." +
                   x.Milliseconds.ToString("000");
        }
        public static string LocalPath(string s)
        {
            if (string.IsNullOrWhiteSpace(s) || s.StartsWith(@"\\") || s.StartsWith("//"))
                throw new Exception(L.T("请选择本地磁盘上的文件。", "Choose a file on a local drive."));
            var full = Path.GetFullPath(s);
            if (full.StartsWith(@"\\") || full.Substring(2).Contains(":"))
                throw new Exception(L.T("请选择本地文件。", "Choose a local file."));
            return full;
        }
        public static bool Same(string a, string b) => !string.IsNullOrWhiteSpace(a) && !string.IsNullOrWhiteSpace(b) &&
                                                       String.Equals(Path.GetFullPath(a), Path.GetFullPath(b),
                                                                     StringComparison.OrdinalIgnoreCase);
        public static string TempFor(string path) => Path.Combine(Path.GetDirectoryName(Path.GetFullPath(path)),
                                                                  ".jj-" + Guid.NewGuid().ToString("N") +
                                                                      Path.GetExtension(path));
        public static void Commit(string tmp, string dest)
        {
            if (!File.Exists(tmp) || new FileInfo(tmp).Length == 0)
                throw new Exception(L.T("生成的文件为空，请检查剩余空间和写入权限。",
                                        "The output is empty. Check free space and write permissions."));
            if (File.Exists(dest))
                File.Replace(tmp, dest, null, true);
            else
                File.Move(tmp, dest);
        }
        public static void Clean(string p)
        {
            try
            {
                if (!string.IsNullOrEmpty(p) && File.Exists(p))
                    File.Delete(p);
            }
            catch
            {
            }
        }
        public static void WriteAtomic(string path, string data)
        {
            string tmp = TempFor(path);
            try
            {
                File.WriteAllText(tmp, data, Utf8);
                Commit(tmp, path);
            }
            finally
            {
                Clean(tmp);
            }
        }
        public static string Pretty(string src)
        {
            var sb = new StringBuilder();
            int level = 0;
            bool str = false, esc = false;
            Action line = () =>
            {
                sb.Append('\n');
                sb.Append(' ', level * 2);
            };
            for (int i = 0; i < src.Length; i++)
            {
                char c = src[i];
                if (str)
                {
                    sb.Append(c);
                    if (esc)
                        esc = false;
                    else if (c == '\\')
                        esc = true;
                    else if (c == '"')
                        str = false;
                    continue;
                }
                if (c == '"')
                {
                    str = true;
                    sb.Append(c);
                }
                else if (c == '{')
                {
                    sb.Append(c);
                    level++;
                    line();
                }
                else if (c == '}')
                {
                    level--;
                    line();
                    sb.Append(c);
                }
                else if (c == ',')
                {
                    sb.Append(c);
                    if (i + 1 < src.Length && src[i + 1] == '"')
                        line();
                    else
                        sb.Append(' ');
                }
                else if (c == ':')
                    sb.Append(": ");
                else
                    sb.Append(c);
            }
            return sb.ToString() + "\n";
        }
    }
    public sealed class Clip
    {
        public string name, path, codec, pixelFormat, range, matrix, transfer, primaries, rate;
        public int width, height, rotation, bitDepth, index, audioIndex = -1, rawWidth, rawHeight;
        public bool audio, audioOnly;
        public double duration, fps, audioOffset;
        public long bytes;
        // Cache color metadata, never trust the UI language of an earlier session.
        public string warning
        {
            get {
                if (transfer == "smpte2084" || transfer == "arib-std-b67")
                    return L.T("检测到 HDR 标记。当前按码值调色，导出 SDR，建议先导入匹配的转换 LUT。",
                               "HDR metadata detected. Grading uses encoded values and export is SDR. Consider a " +
                               "matching input LUT.");
                if (primaries == "bt2020")
                    return L.T("检测到 BT.2020 标记。请核对拍摄色域或手工选择转换 LUT。",
                               "BT.2020 metadata detected. Check the capture gamut or select an input LUT.");
                return "";
            }
        }
        public double Last => Math.Max(0, duration - 0.55 / Math.Max(1, fps));
        public static readonly string[] Extensions = { ".mp4",  ".mov",  ".m4v",  ".mkv",  ".avi",  ".mts",
                                                       ".m2ts", ".webm", ".mxf",  ".ts",   ".mpg",  ".mpeg",
                                                       ".wmv",  ".3gp",  ".flv",  ".vob",  ".insv", ".wav",
                                                       ".aif",  ".aiff", ".mp3",  ".flac", ".m4a",  ".aac",
                                                       ".wma",  ".ogg",  ".opus", ".ac3",  ".mka",  ".caf" };
        public static bool Supported(string path) => Extensions.Contains(Path.GetExtension(path).ToLowerInvariant());
    }
    public sealed class Grade
    {
        public double inputBlack = 0, inputWhite = 100, exposure, contrast, midtones, shadows, highlights, blacks,
                      whites, temperature, tint, saturation, vibrance, fade, rolloff;
        public double intensity = 100, lutMix = 100;
        public string lut = "";
        public double[][] hsl = Enumerable.Range(0, 8)
                                    .Select(
                                        _ => new double[3])
                                    .ToArray();
        public double[][] wheels = Enumerable.Range(0, 3)
                                       .Select(
                                           _ => new double[3])
                                       .ToArray();
        public double[][][] curves = Enumerable.Range(0, 4)
                                         .Select(
                                             _ => new[] { new double[] { 0, 0 }, new double[] { 1, 1 } })
                                         .ToArray();
        public void Fix()
        {
            inputBlack = J.Clamp(inputBlack, 0, 45);
            inputWhite = J.Clamp(inputWhite, 55, 100);
            exposure = J.Clamp(exposure, -4, 4);
            foreach (var f in typeof(Grade).GetFields().Where(a => a.FieldType == typeof(double)))
            {
                double x = (double)f.GetValue(this);
                f.SetValue(
                    this,
                    J.Clamp(x, new[] { "fade", "intensity", "rolloff", "lutMix" }.Contains(f.Name) ? 0 : -100, 100));
            }
            if (hsl == null || hsl.Length != 8 || wheels == null || wheels.Length != 3 || curves == null ||
                curves.Length != 4)
                throw new Exception(L.T("调色参数不完整，请检查工程里的曲线和色轮。",
                                        "Incomplete color settings. Check the project curves and wheels."));
            foreach (var z in hsl.Concat(wheels))
            {
                if (z == null || z.Length != 3)
                    throw new Exception(L.T("色相或色轮参数缺失。", "Missing hue or wheel parameters."));
                for (int i = 0; i < 3; i++)
                    z[i] = J.Clamp(z[i], -100, 100);
            }
            for (int c = 0; c < 4; c++)
            {
                var points = curves[c];
                if (points == null || points.Length < 2 || points.Length > 32)
                    throw new Exception(L.T("每条曲线需要 2 至 32 个点。", "Each curve needs 2–32 points."));
                double prev = -1;
                for (int i = 0; i < points.Length; i++)
                {
                    var p = points[i];
                    if (p == null || p.Length != 2)
                        throw new Exception(L.T("曲线需要一对坐标。", "Each curve point requires two coordinates."));
                    p[0] = i == 0 ? 0 : i == points.Length - 1 ? 1 : J.Clamp(p[0], 0, 1);
                    p[1] = J.Clamp(p[1], 0, 1);
                    if (p[0] - prev < 0.0001)
                        throw new Exception(
                            L.T("曲线控制点过近或顺序错误。", "Curve points are too close together or out of order."));
                    prev = p[0];
                }
            }
            lut = J.Limit(lut, 100);
        }
    }
    public sealed class Pose
    {
        public double zoom = 100, x, y, angle;
        public void Fix()
        {
            zoom = J.Clamp(zoom, 10, 500);
            x = J.Clamp(x, -150, 150);
            y = J.Clamp(y, -150, 150);
            angle = J.Clamp(angle, -180, 180);
        }
    }
    public sealed class Edit
    {
        public double start = 0, end = -1, speed = 1, volume = 100, denoise = 0;
        public int turn = 0;
        public bool flipX, flipY, motion, fit, reverse;
        public string canvas = "source", ease = "smooth";
        public Pose first = new Pose(), last = new Pose();
        public double Length => Math.Max(0, end - start) / speed;
        // Source In/Out always ascend. Out is exclusive. Keep direction separate
        // from speed so slowing down never changes the order of the frames.
        internal int ReverseHead(double rate) => Math.Max(0, (int)Math.Ceiling(end * rate - .0001) - 1);
        internal int ReverseIndex(double elapsed, double rate) =>
            Math.Max((int)Math.Floor(start * rate + .00001),
                     ReverseHead(rate) - (int)Math.Floor(Math.Max(0, elapsed) * speed * rate + .00001));
        internal double SourceAt(double elapsed, double rate) =>
            J.Clamp(reverse ? ReverseIndex(elapsed, rate) / rate : start + elapsed * speed, start, end);
        internal double LocalAt(double source, double rate) =>
            J.Clamp((reverse ? ReverseHead(rate) / rate - source : source - start) / speed, 0, Length);
        public void Fix(Clip c)
        {
            double min = Math.Min(1.0 / c.fps, c.duration);
            start = J.Clamp(start, 0, c.duration - min);
            end = end < 0 ? c.duration : J.Clamp(end, start + min, c.duration);
            speed = J.Clamp(speed, 0.25, 4);
            volume = J.Clamp(volume, 0, 200);
            denoise = J.Clamp(denoise, 0, 100);
            turn = ((turn % 4) + 4) % 4;
            if (!new[] { "source", "16:9", "9:16", "4:3", "3:4", "1:1", "4:5", "2.39:1" }.Contains(canvas))
            {
                var pair = (canvas ?? "").Split(':');
                if (pair.Length != 3 || pair[0] != "custom" || !int.TryParse(pair[1], out int w) ||
                    !int.TryParse(pair[2], out int h) || w < 16 || h < 16 || w > 8192 || h > 8192 || w % 2 != 0 ||
                    h % 2 != 0)
                    canvas = "source";
            }
            if (first == null)
                first = new Pose();
            if (last == null)
                last = new Pose();
            first.Fix();
            last.Fix();
        }
        public int[] Dimensions(Clip c, int maxEdge = 0)
        {
            double w = (turn % 2 == 0 ? c.width : c.height), h = (turn % 2 == 0 ? c.height : c.width);
            if (canvas.StartsWith("custom:"))
            {
                var dims = canvas.Split(':');
                w = J.N(dims[1]);
                h = J.N(dims[2]);
            }
            else if (canvas != "source")
            {
                var a = canvas.Split(':');
                double ratio = J.N(a[0], 1) / J.N(a[1], 1);
                double edge = Math.Max(w, h);
                w = ratio >= 1 ? edge : edge * ratio;
                h = ratio >= 1 ? edge / ratio : edge;
            }
            double scale = Math.Min(1, (maxEdge > 0 ? Math.Min(maxEdge, 8192) : 8192) / Math.Max(w, h));
            return new[] { Math.Max(2, 2 * (int)Math.Round(w * scale / 2, MidpointRounding.AwayFromZero)),
                           Math.Max(2, 2 * (int)Math.Round(h * scale / 2, MidpointRounding.AwayFromZero)) };
        }
        public Pose At(double time)
        {
            if (!motion)
                return first;
            double u = J.Clamp((time - start) / Math.Max(.000001, end - start), 0, 1);
            if (ease != "linear")
                u = u * u * (3 - 2 * u);
            return new Pose { zoom = first.zoom + (last.zoom - first.zoom) * u, x = first.x + (last.x - first.x) * u,
                              y = first.y + (last.y - first.y) * u,
                              angle = first.angle + (last.angle - first.angle) * u };
        }
    }
    public sealed class State
    {
        public Grade grade = new Grade();
        public Edit edit = new Edit();
        public List<Region> regions = new List<Region>();
        public void Fix(Clip clip)
        {
            if (grade == null)
                grade = new Grade();
            if (edit == null)
                edit = new Edit();
            grade.Fix();
            edit.Fix(clip);
            if (regions == null)
                regions = new List<Region>();
            if (regions.Count > 6)
                throw new Exception(L.T("每个片段最多同时使用 6 个独立选区。", "Use up to 6 masks per clip."));
            foreach (var r in regions)
                r.Fix();
        }
    }
    public sealed class Step
    {
        public int active;
        public string version = "";
        public bool original, empty;
        public List<BinItem> originalBin;
        public Grade look;
        public List<string> manualLook = new List<string>();
        public List<string> details = new List<string>();
        internal Step CopyPaths()
        {
            var step = (Step)MemberwiseClone();
            step.clips = clips?.Select(a => a.CopyPath()).ToList();
            step.sounds = sounds?.Select(a => a.CopyPath()).ToList();
            step.originalBin = originalBin?.Select(a => a.CopyPath()).ToList();
            return step;
        }
        public List<Part> clips;
        public List<Sound> sounds;
        public List<Marker> markers;
        public string name = "", note = "", at = "";
        public double time;
        public State state = new State();
        public void Fix(Clip c)
        {
            if (clips != null && clips.Count > 0 && active >= 0 && active < clips.Count && clips[active].duration > 0)
                c = clips[active].Meta();
            name = J.Limit(name);
            note = J.Limit(note, 480);
            time = J.Clamp(time, 0, c.Last);
            state = (state ?? new State());
            state.Fix(c);
        }
    }
    public sealed class Marker
    {
        public string text = "", clipId = "";
        public double time;
        public bool done;
    }
    public sealed partial class Project
    {
        public string format = "jingjian/1", title = "", source = "", sourceName = "", version = "V01", note = "";
        public long sourceBytes;
        public double time;
        public State state = new State();
        internal bool trimmedOnLoad;
        public List<Step> versions = new List<Step>(), history = new List<Step>();
        public List<Marker> markers = new List<Marker>();
        public Dictionary<string, LutRecord> luts = new Dictionary<string, LutRecord>();
        public static Project New(Clip c)
        {
            var p = new Project { projectId = Guid.NewGuid().ToString("N"),
                                  title = Path.GetFileNameWithoutExtension(c.name),
                                  time = Math.Min(c.Last, c.duration * .33) };
            p.Fix(c);
            return p;
        }
        public void Fix(Clip c)
        {
            if (format != "jingjian/1")
                throw new Exception(
                    L.T("工程格式不正确或版本过新。", "Invalid project format or newer project version."));
            blank = false;
            source = c.path;
            sourceName = c.name;
            sourceBytes = c.bytes;
            time = J.Clamp(time, 0, c.Last);
            title = J.Limit(title, 96);
            version = J.Limit(version, 32);
            note = J.Limit(note, 480);
            state = state ?? new State();
            state.Fix(c);
            Sync(c);
            look?.Fix();
            if (versions == null || history == null || markers == null || versions.Count > 120 || history.Count > 300 ||
                markers.Count > 500)
                throw new Exception(L.T("工程记录数量超出限制。", "Too many project records."));
            foreach (var v in versions.Concat(history))
            {
                if (v == null)
                    throw new Exception(L.T("工程里有空版本。", "Empty version in project."));
                v.Fix(c);
            }
            foreach (var m in markers)
            {
                m.time = J.Clamp(m.time, 0, 86400);
                m.text = J.Limit(m.text, 240);
            }
            if (luts == null)
                luts = new Dictionary<string, LutRecord>();
        }
        public static Project Load(string file)
        {
            string path = J.LocalPath(file);
            if (!path.EndsWith(".jjp", StringComparison.OrdinalIgnoreCase) &&
                !path.EndsWith(".json", StringComparison.OrdinalIgnoreCase))
                throw new Exception(L.T("请选择 .jjp 或 .json 工程。", "Choose a .jjp or .json project."));
            if (new FileInfo(path).Length > 96L * 1024 * 1024)
                throw new Exception(L.T("工程过大，请检查工程内容。", "Project too large. Check the file contents."));
            var p = J.Read<Project>(File.ReadAllText(path, Encoding.UTF8));
            if (p == null || p.format != "jingjian/1" || (!p.IsBlank() && string.IsNullOrWhiteSpace(p.source)))
                throw new Exception(L.T("无法识别镜笺工程，请检查格式和素材路径。",
                                        "Unable to read this JingJian project. Check the format and source paths."));
            int limit = Math.Min(10, Math.Max(5, p.versionLimit));
            p.trimmedOnLoad = (p.versions?.Count ?? 0) >= limit || (p.history?.Count ?? 0) > limit;
            p.NormalizeVersions();
            p.MapPaths(src =>
                       {
                           if (string.IsNullOrWhiteSpace(src))
                               throw new Exception(L.T("素材引用不能为空。", "A media reference is empty."));
                           if (!Path.IsPathRooted(src))
                               src = Path.Combine(Path.GetDirectoryName(path), src);
                           return J.LocalPath(src);
                       });
            p.EnsureIds();
            return p;
        }
        public void Save(string path, Clip c, LutBank bank)
        {
            if (IsBlank())
                CheckBlank();
            else
                Fix(c);
            if (c != null && J.Same(path, c.path))
                throw new Exception(L.T("工程不能覆盖原片。", "A project cannot overwrite a source file."));
            EnsureIds();
            CheckLimits();
            // Only paths change during serialization. Do not round-trip the entire undo history.
            var tmp = (Project)MemberwiseClone();
            tmp.clips = clips.Select(a => a.CopyPath()).ToList();
            tmp.sounds = sounds.Select(a => a.CopyPath()).ToList();
            tmp.bin = bin.Select(a => a.CopyPath()).ToList();
            tmp.versions = versions.Select(a => a.CopyPaths()).ToList();
            tmp.history = history.Select(a => a.CopyPaths()).ToList();
            tmp.luts = bank.Export(LutIds());
            tmp.MapPaths(s => J.Same(Path.GetDirectoryName(s), Path.GetDirectoryName(Path.GetFullPath(path)))
                                  ? Path.GetFileName(s)
                                  : s);
            string body = J.Json(tmp);
            if (body.Length < 512 * 1024)
                body = J.Pretty(body);
            if (J.Utf8.GetByteCount(body) > 96L * 1024 * 1024)
                throw new Exception(L.T(
                    "工程已超过 96 MiB。请减少历史版本、关键帧或内嵌 LUT 后另存。",
                    "Project exceeds 96 MiB. Reduce history, keyframes or embedded LUTs, then save as a new file."));
            J.WriteAtomic(path, body);
        }
    }
}
