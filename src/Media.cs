using System;
using System.IO;
using System.Diagnostics;
using System.Globalization;
using System.Linq;
using System.Collections;
using System.Collections.Generic;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Drawing;
using System.Drawing.Imaging;
using Dict = System.Collections.Generic.Dictionary<string, object>;

namespace JingJian
{
    internal sealed class Proc : IDisposable
    {
        public Process p;
        readonly StringBuilder errors = new StringBuilder();
        readonly CancellationToken token;
        readonly CancellationTokenRegistration reg;
        public static string Tool(string name)
        {
            string here = AppDomain.CurrentDomain.BaseDirectory;
            string tools = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                                        "JingJian", "Tools");
            string[] dirs = { Path.Combine(here, "engine"), here, tools,
                              Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                                           "Microsoft", "WindowsApps") };
            foreach (var dir in dirs.Concat((Environment.GetEnvironmentVariable("PATH") ?? "").Split(';')))
            {
                if (!Path.IsPathRooted(dir))
                    continue;
                string path = Path.Combine(dir, name + ".exe");
                if (File.Exists(path))
                    return path;
            }
            throw new Exception(L.T("未找到 ", "Missing ") + name +
                                L.T("。请将 FFmpeg 加入 PATH，或把 ffmpeg.exe 和 ffprobe.exe 放进 ",
                                    ". Add FFmpeg to PATH or put ffmpeg.exe and ffprobe.exe in ") +
                                tools + L.T("。", "."));
        }
        public static string Quote(string s)
        {
            if (s.IndexOfAny(new[] { '"', '\n', '\r', '\0' }) >= 0)
                throw new ArgumentException(
                    L.T("文件名或参数里有无效字符。", "Invalid character in a filename or argument."));
            return "\"" + s + "\"";
        }
        public Proc(string tool, IEnumerable<string> args, CancellationToken ct, bool input = false)
        {
            token = ct;
            token.ThrowIfCancellationRequested();
            var info = new ProcessStartInfo {
                FileName = Tool(tool),          Arguments = string.Join(" ", args.Select(Quote)),
                UseShellExecute = false,        CreateNoWindow = true,
                RedirectStandardError = true,   RedirectStandardOutput = true,
                RedirectStandardInput = input,  StandardOutputEncoding = J.Utf8,
                StandardErrorEncoding = J.Utf8, WorkingDirectory = AppDomain.CurrentDomain.BaseDirectory
            };
            p = new Process { StartInfo = info };
            p.ErrorDataReceived += (s, e) =>
            {
                if (!String.IsNullOrWhiteSpace(e.Data))
                    lock (errors)
                    {
                        if (errors.Length > 8192)
                            errors.Remove(0, 4096);
                        errors.AppendLine(e.Data);
                    }
            };
            if (!p.Start())
                throw new Exception(L.T("无法启动视频处理进程。", "Unable to start media processing."));
            p.BeginErrorReadLine();
            reg = ct.Register(Stop);
        }
        public string Error
        {
            get {
                lock (errors) return errors.ToString().Trim();
            }
        }
        public void Check()
        {
            p.WaitForExit();
            token.ThrowIfCancellationRequested();
            if (p.ExitCode != 0)
            {
                string reason = Error;
                if (reason.Contains("No space left"))
                    throw new Exception(L.T("导出位置空间不足，请更换磁盘。", "Choose a drive with more free space."));
                if (reason.Contains("Permission denied"))
                    throw new Exception(L.T("无法读写文件，请确认没有被其他程序占用。",
                                            "Unable to read or write the file. Check whether it is in use."));
                throw new Exception(L.T("视频处理失败。", "Media processing failed.") +
                                    (reason.Length > 0 ? "\n" + J.Limit(reason, 1100)
                                                       : L.T("请检查编码和路径。", "Check the encoding and path.")));
            }
        }
        public void Stop()
        {
            try
            {
                if (p != null && !p.HasExited)
                    p.Kill();
            }
            catch
            {
            }
        }
        public void Dispose()
        {
            reg.Dispose();
            Stop();
            try
            {
                p.WaitForExit(1500);
            }
            catch
            {
            }
            p.Dispose();
        }
        public static string Capture(string tool, IEnumerable<string> args, CancellationToken token)
        {
            using (var pr = new Proc(tool, args, token))
            {
                string res = pr.p.StandardOutput.ReadToEnd();
                pr.Check();
                return res;
            }
        }
        public static bool Fill(Stream s, byte[] buf)
        {
            int i = 0;
            while (i < buf.Length)
            {
                int n = s.Read(buf, i, buf.Length - i);
                if (n == 0)
                {
                    if (i == 0)
                        return false;
                    throw new EndOfStreamException(
                        L.T("素材解码中断，读取到不完整的一帧。", "Decoding stopped partway through a frame."));
                }
                i += n;
            }
            return true;
        }
    }
    internal static class Media
    {
        public static readonly string[] Quiet = { "-hide_banner", "-loglevel",       "error", "-nostdin",
                                                  "-y",           "-filter_threads", "4" };
        static double Ratio(string s, double fallback = 0)
        {
            var a = s.Split('/', ':');
            return a.Length == 2 && J.N(a[1]) > 0 ? J.N(a[0]) / J.N(a[1]) : J.N(s, fallback);
        }
        public static Clip Probe(string input, CancellationToken token = default)
        {
            string path = J.LocalPath(input);
            if (!Clip.Supported(path))
                throw new Exception(L.T("请选择视频文件。常用格式包括 MP4、MOV、MXF、MTS 和 MKV。",
                                        "Choose a video such as MP4, MOV, MXF, MTS or MKV."));
            if (!File.Exists(path))
                throw new FileNotFoundException(
                    L.T("找不到原片，请重新选择媒体文件。", "Source missing. Select the media again."), path);
            string json = Proc.Capture("ffprobe",
                                       new[] { "-v", "error", "-protocol_whitelist", "file,pipe", "-show_streams",
                                               "-show_format", "-of", "json", path },
                                       token);
            var d = J.Read<Dict>(json);
            var list = ((IEnumerable)d.Get("streams")).Cast<Dict>().ToArray();
            var format = d.Get("format") as Dict;
            var v = list.Where(k => k.Str("codec_type") == "video" &&
                                    (k.Get("disposition") as Dict).Num("attached_pic") == 0)
                        .OrderByDescending(k => (k.Get("disposition") as Dict).Num("default"))
                        .ThenByDescending(k => k.Num("width") * k.Num("height"))
                        .FirstOrDefault();

            var audio = list.Where(k => k.Str("codec_type") == "audio")
                            .OrderByDescending(k => (k.Get("disposition") as Dict).Num("default"))
                            .FirstOrDefault();
            if (v == null)
            {
                if (audio == null)
                    throw new Exception(L.T("没有找到可以解码的画面或声音。", "No decodable audio or video found."));
                double seconds = audio.Num("duration", format.Num("duration"));
                if (seconds <= 0 || seconds > 86400)
                    throw new Exception(L.T("声音文件时长无效。", "Invalid audio duration."));
                return new Clip { path = path,
                                  name = Path.GetFileName(path),
                                  audioOnly = true,
                                  audio = true,
                                  duration = seconds,
                                  bytes = new FileInfo(path).Length,
                                  audioIndex = (int)audio.Num("index"),
                                  codec = audio.Str("codec_name"),
                                  fps = 25 };
            }
            var c = new Clip { path = path,
                               name = Path.GetFileName(path),
                               bytes = new FileInfo(path).Length,
                               index = (int)v.Num("index"),
                               rawWidth = (int)v.Num("width"),
                               rawHeight = (int)v.Num("height"),
                               codec = v.Str("codec_name"),
                               pixelFormat = v.Str("pix_fmt"),
                               transfer = v.Str("color_transfer", "unknown"),
                               primaries = v.Str("color_primaries", "unknown"),
                               matrix = v.Str("color_space", "unknown"),
                               range = v.Str("color_range", "unknown"),
                               rate = v.Str("avg_frame_rate"),
                               duration = v.Num("duration", format.Num("duration")),
                               audio = audio != null,
                               audioIndex = (int)audio.Num("index", -1),
                               audioOffset = audio.Num("start_time") - v.Num("start_time") };
            if (c.rawWidth < 2 || c.rawHeight < 2 || c.rawHeight > 12288 || c.rawWidth > 12288 ||
                (long)c.rawWidth * c.rawHeight > 56000000)
                throw new Exception(L.T("素材分辨率超出支持范围。", "Source resolution out of range."));
            if (c.duration <= 0 || c.duration > 86400)
                throw new Exception(L.T("无法读取有效的镜头时长。", "Unable to determine clip duration."));
            c.bitDepth = (int)v.Num("bits_per_raw_sample");
            if (c.bitDepth <= 0)
            {
                var q = Regex.Match(c.pixelFormat, @"(9|10|12|14|16)(le|be)$");
                c.bitDepth = q.Success ? int.Parse(q.Groups[1].Value) : 8;
            }
            c.fps = Ratio(c.rate);
            if (c.fps < 1 || c.fps > 240)
            {
                c.rate = v.Str("r_frame_rate");
                c.fps = Ratio(c.rate);
            }
            if (c.fps < 1 || c.fps > 240)
            {
                c.fps = 25;
                c.rate = "25/1";
            }
            if (!Regex.IsMatch(c.rate, @"^\d+(/\d+)?$"))
                c.rate = J.F(c.fps);
            if (v.Get("side_data_list") is IEnumerable meta)
                foreach (var m in meta.Cast<Dict>())
                    if (m.ContainsKey("rotation"))
                        c.rotation = ((int)Math.Round(m.Num("rotation")) % 360 + 360) % 360;
            double sar = Ratio(v.Str("sample_aspect_ratio"), 1);
            if (sar < .1 || sar > 8)
                sar = 1;
            int width = (int)Math.Round(sar * c.rawWidth);
            bool side = c.rotation == 90 || c.rotation == 270;
            c.width = side ? c.rawHeight : width;
            c.height = side ? width : c.rawHeight;
            if (c.width < 2 || c.height < 2 || c.width > 12288 || c.height > 12288 ||
                c.width * (long)c.height > 56000000)
                throw new Exception(L.T("素材显示尺寸过大。", "Source display size is too large."));
            return c;
        }
        public static double FrameTime(Clip c,
                                       double time) => Math.Floor(J.Clamp(time, 0, c.Last) * c.fps + .00001) / c.fps;
        public static List<string> Input(Clip c, double start = 0, double duration = 0, int threads = 6)
        {
            var z = new List<string>(Quiet);
            z.AddRange(new[] { "-protocol_whitelist", "file,pipe", "-threads", threads.ToString() });
            if (start > 0)
                z.AddRange(new[] { "-ss", J.F(start) });
            if (duration > 0)
                z.AddRange(new[] { "-t", J.F(duration) });
            z.AddRange(new[] { "-i", c.path, "-map", "0:" + c.index, "-an", "-sn", "-dn" });
            return z;
        }
        public static string InputMatrix(Clip c)
        {
            switch (c.matrix)
            {
            case "bt709":
                return "bt709";
            case "bt2020nc":
            case "bt2020c":
                return "bt2020";
            case "smpte170m":
            case "bt470bg":
                return "bt601";
            case "smpte240m":
                return "smpte240m";
            default:
                return Math.Max(c.rawWidth, c.rawHeight) >= 1280 ? "bt709" : "bt601";
            }
        }
        public static string Scale(Clip c, int w, int h, bool rgb = true)
        {
            string matrix =
                (c.pixelFormat.Contains("gbr") || c.pixelFormat.Contains("rgb") || c.pixelFormat.Contains("bgr"))
                    ? ""
                    : ":in_color_matrix=" + InputMatrix(c);
            string range = c.range == "pc" ? ":in_range=full" : c.range == "tv" ? ":in_range=limited" : "";
            return "scale=" + w + ":" + h + ":flags=bicubic+accurate_rnd+full_chroma_int" + matrix + range +
                   (rgb ? ":out_range=full" : ":out_color_matrix=bt709:out_range=limited") + ",setsar=1";
        }
        public static int[] LimitSize(Clip c, int maxEdge)
        {
            double z = Math.Min(1, maxEdge / (double)Math.Max(c.width, c.height));
            return new[] { Math.Max(2, (int)Math.Round(c.width * z / 2) * 2),
                           Math.Max(2, (int)Math.Round(c.height * z / 2) * 2) };
        }
        public static byte[] Decode(Clip c, double time, int w, int h, CancellationToken token, bool deep = true)
        {
            double at = FrameTime(c, time);
            int bytes = deep ? 6 : 3;
            byte[] data = new byte[checked(w * h * bytes)];
            for (int i = 0; i < 2; i++)
            {
                var args = Input(c, Math.Max(0, at - (i == 0 ? .0001 : Math.Max(.08, 1.15 / c.fps))));
                args.AddRange(new[] { "-vf", Scale(c, w, h), "-frames:v", "1", "-pix_fmt", deep ? "rgb48le" : "rgb24",
                                      "-f", "rawvideo", "pipe:1" });
                using (var pr = new Proc("ffmpeg", args, token))
                {
                    bool ok = Proc.Fill(pr.p.StandardOutput.BaseStream, data);
                    pr.Check();
                    if (ok)
                        return data;
                }
            }
            throw new Exception(
                L.T("无法在这个时间点解码，请前移一帧再试。", "Cannot decode at this time. Try one frame earlier."));
        }
        public static string Proxy(Clip c, string cache, Action<double, string> progress, CancellationToken ct,
                                   bool force = false)
        {
            string file = Path.Combine(Path.GetFullPath(cache), c.audioOnly ? "monitor.m4a" : "monitor.mp4");
            if (c.audioOnly)
            {
                var audioArgs = new List<string>(Quiet);
                audioArgs.AddRange(new[] { "-protocol_whitelist", "file,pipe", "-i", c.path, "-map",
                                           "0:" + c.audioIndex, "-vn", "-c:a", "aac", "-b:a", "192k", "-ar", "48000",
                                           "-ac", "2", "-movflags", "+faststart", file });
                Proc.Capture("ffmpeg", audioArgs, ct);
                return file;
            }
            bool small = Math.Max(c.width, c.height) <= 1920;
            bool standard = c.codec == "h264" && c.pixelFormat == "yuv420p" && c.rotation == 0 &&
                            c.width == c.rawWidth && c.height == c.rawHeight && c.matrix == "bt709" && c.range != "pc";
            if (!force && small && standard && c.bytes < 96L * 1024 * 1024 &&
                Path.GetExtension(c.path).ToLowerInvariant() == ".mp4" && !c.audio)
            {
                File.Copy(c.path, file, true);
                return file;
            }
            int[] size = LimitSize(c, 1600);
            foreach (bool fast in new[] { true, false })
            {
                ct.ThrowIfCancellationRequested();
                var args = new List<string>(Quiet);
                args.AddRange(new[] { "-progress", "pipe:1", "-stats_period", "0.3", "-protocol_whitelist", "file,pipe",
                                      "-threads", "6", "-i", c.path, "-map", "0:" + c.index, "-map_metadata", "-1",
                                      "-sn", "-dn", "-t", J.F(c.duration) });
                if (c.audio)
                    args.AddRange(new[] { "-map", "0:" + c.audioIndex, "-af", "aresample=48000:async=1:first_pts=0",
                                          "-c:a", "aac", "-b:a", "192k", "-ac", "2" });
                else
                    args.Add("-an");
                if (!force && small && standard && c.fps <= 60)
                    args.AddRange(new[] { "-c:v", "copy" });
                else
                {
                    string f = Scale(c, size[0], size[1], false) + (",format=yuv420p,setparams=range=limited:color_" +
                                                                    "primaries=bt709:color_trc=bt709:colorspace=bt709");
                    if (c.fps > 60.1)
                        f += ",fps=60";
                    args.AddRange(new[] { "-vf", f, "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc",
                                          "bt709", "-color_range", "tv", "-g",
                                          Math.Max(6, (int)Math.Min(30, c.fps * .6)).ToString() });
                    if (fast)
                        args.AddRange(new[] { "-c:v", "h264_nvenc", "-preset", "p3", "-tune", "hq", "-rc", "constqp",
                                              "-qp", "15" });
                    else
                        args.AddRange(
                            new[] { "-c:v", "libx264", "-preset", "veryfast", "-crf", "16", "-threads", "8" });
                }
                args.AddRange(new[] { "-movflags", "+faststart", file });
                try
                {
                    using (var pr = new Proc("ffmpeg", args, ct))
                    {
                        string line;
                        while ((line = pr.p.StandardOutput.ReadLine()) != null)
                            if (line.StartsWith("out_time_us="))
                                progress?.Invoke(J.Clamp(J.N(line.Substring(12)) / 1e6 / c.duration, 0, 1),
                                                 fast ? L.T("准备监看画面", "Preparing viewer")
                                                      : L.T("用 CPU 生成预览", "Generating a CPU preview"));
                        pr.Check();
                    }
                    return file;
                }
                catch (Exception) when (fast && !ct.IsCancellationRequested)
                {
                    force = true;
                    J.Clean(file);
                }
            }
            throw new Exception(L.T("预览转码失败，请检查素材。", "Preview transcode failed. Check the media."));
        }
        // Allow for coarse timestamps (e.g. Matroska's millisecond time base)
        // without crossing into the preceding frame. Reconstruct the nominal
        // source cadence before reversing, independent of output frame rate.
        internal static double FrameSeek(int index, double fps) => Math.Max(0, (index - .25) / fps);
        internal static string SourceCadence(Clip c) =>
            "setpts=PTS-STARTPTS,fps=fps=" + c.rate + ":start_time=0:round=near:eof_action=pass,";
        internal static string ReverseFrames(Clip c, int count) =>
            SourceCadence(c) + "tpad=stop_mode=clone:stop=2,trim=end_frame=" + count + ",";
        // WebView2 does not support a negative playbackRate. Give it short,
        // forward-playable windows in reverse order. Only the displayed window
        // and its neighbour need to be prepared, never a whole reverse movie.
        internal static string ReverseProxy(Clip c, string folder, double start, double end, bool audioOnly,
                                            CancellationToken ct)
        {
            double seconds = end - start;
            if (!(start >= 0 && end <= c.duration + .0001 && seconds > 0 && seconds <= (audioOnly ? 12.001 : 4.001))
                || (audioOnly ? !c.audio : c.audioOnly))
                throw new Exception(L.T("倒放预览范围无效。", "Invalid reverse preview range."));

            string file = Path.Combine(folder, audioOnly ? "monitor.m4a" : "monitor.mp4");
            int frames = Math.Max(1, (int)Math.Ceiling(seconds * c.fps - .0001));
            if (!audioOnly && frames > 120)
                throw new Exception(L.T("倒放预览帧数超出范围。", "Too many reverse preview frames."));
            double first = start;
            if (!audioOnly)
                first = Math.Min(start, FrameSeek((int)Math.Ceiling(end * c.fps - .0001) - frames, c.fps));
            var args = new List<string>(Quiet);
            args.AddRange(new[] { "-protocol_whitelist", "file,pipe", "-threads", "3", "-ss", J.F(first),
                                  "-t", J.F(end - first + (audioOnly ? 0 : 2 / c.fps)), "-i", c.path,
                                  "-sn", "-dn", "-map_metadata", "-1" });
            if (!audioOnly)
            {
                int[] size = LimitSize(c, 960);
                string video = ReverseFrames(c, frames) + Scale(c, size[0], size[1], false) + ",format=yuv420p,reverse";
                if (c.fps > 60.1)
                    video += ",fps=60:round=up:eof_action=pass";
                args.AddRange(new[] { "-map", "0:" + c.index, "-vf", video, "-colorspace", "bt709",
                                      "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
                                      "-c:v", "libx264", "-preset", "ultrafast", "-crf", "16", "-threads", "3",
                                      "-g", "15" });
            }
            else
                args.Add("-vn");
            if (c.audio)
            {
                var samples = Math.Max(1, (int)Math.Round(seconds * 48000));
                string audio = "aresample=48000:async=1:first_pts=0,atrim=start=" + J.F(start - first) +
                    ",asetpts=PTS-STARTPTS,apad=whole_len=" + samples + ",atrim=end_sample=" + samples + ",areverse";
                args.AddRange(new[] { "-map", "0:" + c.audioIndex, "-af", audio, "-c:a", "aac", "-b:a", "192k",
                                      "-ar", "48000", "-ac", "2" });
            }
            else
                args.Add("-an");
            args.AddRange(new[] { "-movflags", "+faststart", file });
            Proc.Capture("ffmpeg", args, ct);
            return file;
        }
        // Importing a bin reads a single still, not a full-length transcode.
        public static string Thumbnail(Clip c, CancellationToken ct, double? time = null, int edge = 248)
        {
            if (c.audioOnly)
                return "";
            try
            {
                var args = Input(c, time.HasValue ? Math.Max(0, time.Value - .0001) : Math.Min(.5, c.duration * .1));
                var size = LimitSize(c, edge);
                string scale =
                    time.HasValue
                        ? Scale(c, size[0], size[1])
                        : "scale=248:140:force_original_aspect_ratio=decrease,pad=248:140:(ow-iw)/2:(oh-ih)/2,setsar=1";
                args.AddRange(new[] { "-an", "-map_metadata", "-1", "-vf", scale, "-frames:v", "1", "-q:v", "4", "-f",
                                      "image2pipe", "-vcodec", "mjpeg", "pipe:1" });
                using (var pr = new Proc("ffmpeg", args, ct)) using (var ms = new MemoryStream())
                {
                    pr.p.StandardOutput.BaseStream.CopyTo(ms);
                    pr.Check();
                    return Convert.ToBase64String(ms.ToArray());
                }
            }
            catch (Exception) when (!ct.IsCancellationRequested)
            {
                return "";
            }
        }
        public static object Timeline(string path, Clip c, CancellationToken ct)
        {
            int count = 22, w = 160, h = 90;
            var args = new List<string>(Quiet);
            string filter = "fps=fps=" + J.F(count / c.duration) + ":round=up,scale=" + w + ":" + h +
                            ":force_original_aspect_ratio=increase,crop=" + w + ":" + h + ",tile=" + count + "x1";
            args.AddRange(new[] { "-protocol_whitelist", "file,pipe", "-i", path, "-an", "-vf", filter, "-frames:v",
                                  "1", "-q:v", "4", "-f", "image2pipe", "-vcodec", "mjpeg", "pipe:1" });
            byte[] image = new byte[0];
            if (!c.audioOnly)
                using (var pr = new Proc("ffmpeg", args, ct)) using (var ms = new MemoryStream())
                {
                    pr.p.StandardOutput.BaseStream.CopyTo(ms);
                    pr.Check();
                    image = ms.ToArray();
                }
            int[] wave = new int[840];
            if (c.audio)
            {
                int hz = 8000;
                var a = new List<string>(Quiet);
                a.AddRange(new[] { "-protocol_whitelist", "file,pipe", "-i", path, "-vn", "-ac", "1", "-ar",
                                   hz.ToString(), "-f", "s16le", "pipe:1" });
                using (var pr = new Proc("ffmpeg", a, ct)) using (var reader =
                                                                      new BinaryReader(pr.p.StandardOutput.BaseStream))
                {
                    double factor = wave.Length / (c.duration * hz);
                    long k = 0;
                    byte[] buf;
                    while ((buf = reader.ReadBytes(16384)).Length > 0)
                        for (int i = 0; i + 1 < buf.Length; i += 2, k++)
                        {
                            int idx = Math.Min(wave.Length - 1, (int)(k * factor));
                            wave[idx] = Math.Max(wave[idx], Math.Abs((int)BitConverter.ToInt16(buf, i)));
                        }
                    pr.Check();
                }
            }
            return new { strip = Convert.ToBase64String(image), wave, count };
        }
        public static object Analyze(Clip c, double start, double end, CancellationToken ct,
                                     Action<double, string> progress = null)
        {
            int[] hist = new int[256];
            int[] sat = new int[256];
            int total = 0;
            var dim = LimitSize(c, 256);
            int steps = end - start < .3 ? 1 : 5;
            for (int i = 0; i < steps; i++)
            {
                progress?.Invoke((i + .1) / steps, L.T("分析灰阶与色彩 · ", "Analyzing luminance and color · ") +
                                                       (i + 1) + " / " + steps);
                var raw = Decode(c, start + (end - start) * (.5 + i) / steps, dim[0], dim[1], ct, false);
                for (int j = 0; j < raw.Length; j += 3)
                {
                    int r = raw[j], g = raw[j + 1], b = raw[j + 2];
                    int l = (54 * r + 183 * g + 19 * b) >> 8;
                    if (l <= 3 || l >= 253)
                        continue;
                    int delta = Math.Max(r, Math.Max(g, b)) - Math.Min(r, Math.Min(g, b));
                    hist[l]++;
                    sat[delta]++;
                    total++;
                }
            }
            if (total < 100)
                throw new Exception(L.T("这些帧接近纯黑或纯白，请换一段有细节的范围。",
                                        "Frames are almost entirely black or white. Select a range with more detail."));
            Func<int[], double, int> q = (arr, p) =>
            {
                int s = 0;
                for (int i = 0; i < 256; i++)
                {
                    s += arr[i];
                    if (s >= total * p)
                        return i;
                }
                return 255;
            };
            double lo = q(hist, .008) / 2.55, hi = q(hist, .992) / 2.55, mid = q(hist, .5) / 2.55,
                   chrom = q(sat, .75) / 2.55;
            double black = Math.Round(J.Clamp((lo - 4) * .80, 0, 22), 1),
                   white = Math.Round(100 - J.Clamp((96 - hi) * .80, 0, 23), 1);
            if (hi - lo < 24)
            {
                black = Math.Min(8, black);
                white = Math.Max(92, white);
            }
            int middle = (int)Math.Round(J.Clamp((45 - 100 * (mid - black) / (white - black)) * .65, -16, 16));
            int satBoost = chrom < 2 ? 0 : (int)Math.Round(J.Clamp((26 - chrom) * 1.25, 0, 26));
            int co = (int)Math.Round(J.Clamp((86 - (hi - lo)) * .32, 0, 17));
            return new { shadows = Math.Round(lo, 1), mid = Math.Round(mid, 1), highlights = Math.Round(hi, 1),
                         samples = steps,
                         grade = new { inputBlack = black, inputWhite = white, midtones = middle, saturation = satBoost,
                                       vibrance = (int)Math.Round(satBoost * .45), contrast = co,
                                       rolloff = hi < 85 ? 14 : 0 } };
        }
    }
}
