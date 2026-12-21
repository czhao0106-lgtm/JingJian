using System;
using System.IO;
using System.Diagnostics;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
namespace JingJian
{
    public class RenderSettings
    {
        public string codec = "h264", fps = "source", format = "";
        public bool mute = false;
        public int edge = 0;
        public bool detail = false;
    }
    internal sealed class Stills : IDisposable
    {
        public Bitmap before, after;
        public double time;
        public Stills(Clip c, Project p, LutBank bank, CancellationToken token, int max = 0, bool needBefore = true)
        {
            var e = p.state.edit;
            time = Media.FrameTime(c, p.time);
            int[] dim = p.Size(c, max);
            int w = c.width, h = c.height;
            var data = Media.Decode(c, time, w, h, token);

            var engine = new PixelEngine(p.state, c, bank, p.CurrentLook());
            token.ThrowIfCancellationRequested();
            byte[] result = new byte[checked(dim[0] * dim[1] * 6)];
            if (needBefore)
            {
                engine.Frame(data, w, h, result, dim[0], dim[1], e, time, true);
                before = PixelEngine.BitmapOf(result, dim[0], dim[1]);
            }
            engine.Frame(data, w, h, result, dim[0], dim[1], e, time);
            after = PixelEngine.BitmapOf(result, dim[0], dim[1]);
        }
        public void Dispose()
        {
            before?.Dispose();
            after?.Dispose();
        }
    }
    internal static class Render
    {
        public static void ImageFile(Image img, string output)
        {
            string tmp = J.TempFor(output);
            try
            {
                if (output.EndsWith(".jpg", StringComparison.OrdinalIgnoreCase) ||
                    output.EndsWith(".jpeg", StringComparison.OrdinalIgnoreCase))
                {
                    var enc = ImageCodecInfo.GetImageEncoders().First(v => v.FormatID == ImageFormat.Jpeg.Guid);
                    using (var par = new EncoderParameters(1))
                    {
                        par.Param[0] = new EncoderParameter(Encoder.Quality, 96L);
                        img.Save(tmp, enc, par);
                    }
                }
                else
                    img.Save(tmp, ImageFormat.Png);
                J.Commit(tmp, output);
            }
            finally
            {
                J.Clean(tmp);
            }
        }
        static string Tempo(double speed)
        {
            var ops = new List<string>();
            while (speed > 2.0000001)
            {
                ops.Add("atempo=2");
                speed /= 2;
            }
            while (speed < .4999999)
            {
                ops.Add("atempo=0.5");
                speed *= 2;
            }
            if (Math.Abs(speed - 1) > .0000001)
                ops.Add("atempo=" + J.F(speed));
            return ops.Count == 0 ? "anull" : string.Join(",", ops);
        }
        // Independent audio is mixed in fixed-sized PCM blocks. No per-clip sample buffers survive a block.
        static bool Mix(Project p, Dictionary<string, Clip> table, string file, double length,
                        Action<double, string> progress, CancellationToken ct)
        {
            const int Hz = 48000;
            var list = new List<Sound>();
            double cursor = 0;
            foreach (Part z in p.clips)
            {
                var c = table[z.source];
                if (z.linked && c.audio && z.state.edit.volume > 0)
                    list.Add(Sound.From(c, cursor, z.state.edit));
                cursor += z.state.edit.Length;
            }
            list.AddRange(p.sounds.Where(q => !q.muted && q.at < length && q.volume > 0));
            if (list.Count == 0)
                return false;
            long limit = (long)Math.Round(length * Hz);
            byte[] input = new byte[64 * 1024], current = new byte[input.Length];
            float[] a = new float[input.Length / 4], b = new float[a.Length];
            var disk = new DriveInfo(Path.GetPathRoot(Path.GetFullPath(file)));
            if (disk.IsReady && disk.AvailableFreeSpace < limit * 8)
                throw new IOException(L.T("输出磁盘空间不足，仅混音临时文件就需要 ",
                                          "Insufficient disk space. Temporary audio mix alone requires ") +
                                      (limit * 8 / 1048576d).ToString("0.0") + L.T(" MiB。", " MiB."));
            using (var mix = new FileStream(file, FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None, 65536))
            {
                mix.SetLength(limit * 8);
                for (int idx = 0; idx < list.Count; idx++)
                {
                    ct.ThrowIfCancellationRequested();
                    Sound song = list[idx];
                    Clip org = table[song.source];
                    double useFor = Math.Min(song.Length, length - song.at);
                    if (useFor < .0001)
                        continue;
                    progress?.Invoke(.005 + .09 * (idx + 1) / list.Count,
                                     L.T("准备声音  ", "Preparing audio  ") + (idx + 1) + " / " + list.Count);
                    var args = new List<string>(Media.Quiet);
                    args.AddRange(new[] { "-protocol_whitelist",
                                          "file,pipe",
                                          "-ss",
                                          J.F(song.reverse ? Math.Max(song.start, song.end - useFor * song.speed) : song.start),
                                          "-t",
                                          J.F(useFor * song.speed),
                                          "-i",
                                          org.path,
                                          "-map",
                                          "0:" + org.audioIndex,
                                          "-vn",
                                          "-af",
                                          "aresample=48000:async=1:first_pts=0," + Tempo(song.speed),
                                          "-ar",
                                          "48000",
                                          "-ac",
                                          "2",
                                          "-f",
                                          "f32le",
                                          "pipe:1" });
                    long offset = (long)Math.Round(song.at * Hz);
                    long pos = 0, needed = Math.Min(limit - offset, (long)Math.Round(useFor * Hz));
                    using (var pr = new Proc("ffmpeg", args, ct))
                    {
                        var pcm = pr.p.StandardOutput.BaseStream;
                        while (true)
                        {
                            ct.ThrowIfCancellationRequested();
                            int n = 0;
                            while (n < input.Length)
                            {
                                int k = pcm.Read(input, n, input.Length - n);
                                if (k == 0)
                                    break;
                                n += k;
                            }
                            if (n == 0)
                                break;
                            n = (int)Math.Min(n / 8, Math.Max(0, needed - pos)) * 8;
                            if (n == 0)
                                continue;
                            // Reverse interleaved stereo pairs, not individual samples. Place
                            // each block from the end, keeping fades in timeline order.
                            long dest = song.reverse ? needed - pos - n / 8 : pos;
                            long at = (offset + dest) * 8;
                            mix.Position = at;
                            int got = 0;
                            while (got < n)
                            {
                                int k = mix.Read(current, got, n - got);
                                if (k <= 0)
                                    throw new IOException(L.T("声音缓存写入不完整。", "Incomplete audio cache write."));
                                got += k;
                            }
                            Buffer.BlockCopy(input, 0, a, 0, n);
                            Buffer.BlockCopy(current, 0, b, 0, n);
                            for (int j = 0; j < n / 4; j += 2)
                            {
                                int read = song.reverse ? n / 4 - j - 2 : j;
                                double t = (dest + j / 2) / (double)Hz;
                                double v = song.volume * .01;
                                if (song.fadeIn > 0)
                                    v *= Math.Min(1, t / song.fadeIn);
                                if (song.fadeOut > 0)
                                    v *= J.Clamp((song.Length - t) / song.fadeOut, 0, 1);
                                b[j] += (float)(a[read] * v);
                                b[j + 1] += (float)(a[read + 1] * v);
                            }
                            Buffer.BlockCopy(b, 0, current, 0, n);
                            mix.Position = at;
                            mix.Write(current, 0, n);
                            pos += n / 8;
                        }
                        pr.Check();
                    }
                }
            }
            return true;
        }
        public static void Audio(Project p, string output, Action<double, string> progress, CancellationToken token)
        {
            var format = ExportFormat.ForOutput(output, true);
            if (p.Paths(true).Any(path => J.Same(path, output)))
                throw new Exception(
                    L.T("请勿覆盖工程原始声音。", "Choose a different path to preserve the original audio."));
            var table = p.ReadClips(token);
            string tmp = J.TempFor(output), mixFile = tmp + ".pcm";
            try
            {
                if (!Mix(p, table, mixFile, p.Total, (v, t) => progress?.Invoke(v * 8, t), token))
                    throw new Exception(L.T("时间线上没有可导出的声音。请添加音轨或解除静音。",
                                            "No audio to export. Add a track or unmute one."));
                progress?.Invoke(.82,
                                 L.T("写入立体声 ", "Writing stereo ") + format.label + " · 48 kHz · " + format.detail);
                var args = new List<string>(Media.Quiet);
                args.AddRange(
                    new[] { "-f", "f32le", "-ar", "48000", "-ac", "2", "-i", mixFile, "-af",
                            "alimiter=limit=0.98:level=false:latency=true,apad,atrim=duration=" + J.F(p.Total), "-c:a",
                            format.encoder, "-map_metadata", "-1", "-ar", "48000", "-ac", "2", "-vn" });
                switch (format.id)
                {
                case "wav":
                    args.AddRange(new[] { "-rf64", "auto" });
                    break;
                case "m4a":
                    args.AddRange(new[] { "-movflags", "+faststart", "-b:a", "256k" });
                    break;
                case "mp3":
                    args.AddRange(new[] { "-b:a", "256k" });
                    break;
                case "flac":
                    args.AddRange(new[] { "-sample_fmt", "s32", "-bits_per_raw_sample", "24" });
                    break;
                case "opus":
                    args.AddRange(new[] { "-b:a", "160k" });
                    break;
                }
                args.Add(tmp);
                Proc.Capture("ffmpeg", args, token);
                token.ThrowIfCancellationRequested();
                var check = Media.Probe(tmp, token);
                // MP3 carries codec delay and padding. Keep strict checks for the lossless formats.
                double tolerance = format.id == "mp3" ? .055 : .025;
                if (!check.audioOnly || check.codec != format.codec || Math.Abs(check.duration - p.Total) > tolerance)
                    throw new Exception(L.T("音轨时长校验失败。", "Audio duration check failed."));
                J.Commit(tmp, output);
                progress?.Invoke(1, L.T("声音已导出", "Audio exported"));
            }
            finally
            {
                J.Clean(tmp);
                J.Clean(mixFile);
            }
        }
        // The FFmpeg reverse filter retains every input frame. Limit it to one
        // short window of native frames, before RGB conversion or slow-motion
        // repetition. Adjacent windows meet on a source frame, even at 30000/1001.
        static void EmitReverse(Clip c, Edit e, PixelEngine engine, int[] size, double fps, int count,
                                int prior, int total, string denoise, Stream output,
                                Action<double, string> progress, CancellationToken token)
        {
            int pixelBytes = c.pixelFormat == "yuv420p" || c.pixelFormat == "nv12" ? 2 : 8;
            int window = (int)Math.Max(1, Math.Min(120, (96L << 20) / (c.width * (long)c.height * pixelBytes)));
            byte[] raw = new byte[checked(c.width * c.height * 6)];
            byte[] result = new byte[checked(size[0] * size[1] * 6)];
            var timer = Stopwatch.StartNew();
            int i = 0;
            while (i < count)
            {
                token.ThrowIfCancellationRequested();
                int hi = e.ReverseIndex(i / fps, c.fps), until = i + 1;
                while (until < count && hi - e.ReverseIndex(until / fps, c.fps) < window)
                    until++;
                int lo = e.ReverseIndex((until - 1) / fps, c.fps);
                int n = hi - lo + 1;
                var dec = Media.Input(c, Media.FrameSeek(lo, c.fps), (n + 2) / c.fps, 3);
                string filter = Media.ReverseFrames(c, n) + denoise + "reverse," + Media.Scale(c, c.width, c.height);
                // Do not queue a second window of expanded 48-bit frames when
                // the downstream grader or encoder is slower than the decoder.
                dec.AddRange(new[] { "-vf", filter, "-frames:v", n.ToString(), "-pix_fmt", "rgb48le",
                                     "-threads:v", "1", "-thread_queue_size", "1", "-f", "rawvideo", "pipe:1" });
                using (var read = new Proc("ffmpeg", dec, token))
                {
                    var stream = read.p.StandardOutput.BaseStream;
                    int decoded = hi + 1;
                    for (; i < until; i++)
                    {
                        token.ThrowIfCancellationRequested();
                        int frame = e.ReverseIndex(i / fps, c.fps);
                        while (decoded > frame)
                        {
                            if (!Proc.Fill(stream, raw))
                            {
                                read.Check();
                                throw new Exception(L.T("倒放解码提前结束，请检查原片。",
                                                        "Reverse playback ended early. Check the source."));
                            }
                            decoded--;
                        }
                        engine.Frame(raw, c.width, c.height, result, size[0], size[1], e,
                                     e.SourceAt(i / fps, c.fps));
                        output.Write(result, 0, result.Length);
                        if (timer.ElapsedMilliseconds > 180 || i == 0 || i == count - 1)
                        {
                            progress?.Invoke(.10 + .86 * (prior + i + 1) / total,
                                             L.T("正在导出倒放片段  ", "Exporting in reverse  ") +
                                             (prior + i + 1) + " / " + total);
                            timer.Restart();
                        }
                    }
                    read.Check();
                }
            }
        }
        static void EmitPart(Clip c, State state, Grade look, LutBank bank, int[] size, double fps, int count,
                             int prior, int total, Proc write, Stream writeStream, Action<double, string> progress,
                             CancellationToken token)
        {
            var e = state.edit;
            var engine = new PixelEngine(state, c, bank, look);
            double nr = J.Clamp(e.denoise, 0, 100) * .01;
            string filter =
                nr > 0 ? "hqdn3d=" + J.F(nr * 2.15) + ":" + J.F(nr * 4) + ":" + J.F(nr * 3) + ":" + J.F(nr * 4.9) + ","
                       : "";
            if (e.reverse)
            {
                EmitReverse(c, e, engine, size, fps, count, prior, total, filter, writeStream, progress, token);
                return;
            }
            double start = Media.FrameTime(c, e.start);
            bool slow = e.speed < 1;
            double seek = slow ? Media.FrameSeek((int)Math.Round(start * c.fps), c.fps) : Math.Max(0, start - .00001);
            var dec = Media.Input(c, seek, e.end - seek + Math.Max(.08, 2.0 / c.fps));
            string sampleRate =
                (fps / e.speed).ToString("0.#########", System.Globalization.CultureInfo.InvariantCulture);
            // Normalize millisecond container timestamps before repeating input frames.
            string vf = (slow ? Media.SourceCadence(c) : "setpts=PTS-STARTPTS,") +
                        "fps=fps=" + sampleRate + ":start_time=0:round=up:eof_action=pass," +
                        filter + Media.Scale(c, c.width, c.height);
            dec.AddRange(new[] { "-vf", vf, "-frames:v", count.ToString(), "-pix_fmt", "rgb48le",
                                 "-threads:v", "1", "-thread_queue_size", "1", "-f", "rawvideo", "pipe:1" });
            using (var read = new Proc("ffmpeg", dec, token))
            {
                using (var readStream = read.p.StandardOutput.BaseStream)
                {
                    int len = checked(c.width * c.height * 6);
                    byte[] raw = new byte[len], other = new byte[len];
                    byte[] result = new byte[checked(size[0] * size[1] * 6)], second = new byte[result.Length];
                    var sw = Stopwatch.StartNew();
                    Task<bool> filling = Task.Run(() => Proc.Fill(readStream, raw));
                    Task writing = Task.CompletedTask;
                    int missed = 0;
                    var timer = Stopwatch.StartNew();
                    try
                    {
                        for (int i = 0; i < count; i++)
                        {
                            token.ThrowIfCancellationRequested();
                            if (!filling.GetAwaiter().GetResult())
                            {
                                read.Check();
                                missed++;
                                if (i == 0 || missed > Math.Max(8, Math.Ceiling(fps / e.speed * .35)))
                                    throw new Exception(L.T(
                                        "解码提前结束，请缩短出点或检查原片完整性。",
                                        "Decoding ended early. Move the Out point earlier or check source integrity."));
                                raw = other;
                            }
                            else if (i + 1 < count)
                            {
                                byte[] next = other;
                                filling = Task.Run(() => Proc.Fill(readStream, next));
                            }
                            double sourceTime = Math.Min(e.end, e.start + (double)i / fps * e.speed);
                            engine.Frame(raw, c.width, c.height, result, size[0], size[1], e, sourceTime);
                            writing.GetAwaiter().GetResult();
                            byte[] send = result;
                            writing = Task.Run(() => writeStream.Write(send, 0, send.Length));
                            var hold = raw;
                            raw = other;
                            other = hold;
                            hold = result;
                            result = second;
                            second = hold;
                            if (sw.ElapsedMilliseconds > 180 || i == 0 || i == count - 1)
                            {
                                double elapsed = Math.Max(.001, timer.Elapsed.TotalSeconds);
                                progress?.Invoke(.10 + .86 * (prior + i + 1) / total,
                                                 L.T("正在导出  ", "Exporting  ") + (prior + i + 1) + " / " + total +
                                                     L.T(" 帧    ", " frames    ") +
                                                     ((i + 1) / elapsed).ToString("0.0") + " fps");
                                sw.Restart();
                            }
                        }
                        writing.GetAwaiter().GetResult();
                    }
                    catch (Exception)
                    {
                        token.ThrowIfCancellationRequested();
                        if (write.p.HasExited)
                            write.Check();
                        if (read.p.HasExited)
                            read.Check();
                        throw;
                    }
                }
                read.Check();
            }
        }
        public static void Video(Clip selected, Project p, LutBank bank, string output, RenderSettings opt,
                                 Action<double, string> progress, CancellationToken token)
        {
            p.Fix(selected);
            var table = p.ReadClips(token);
            var c = table[p.clips[0].source];
            if (p.Paths(true).Any(path => J.Same(path, output)))
                throw new Exception(
                    L.T("请给成片换个名字，不能覆盖原片。", "Choose a new filename to preserve the source."));
            var format = ExportFormat.ForOutput(output, false, opt.codec);
            bool four = format.codec == "prores4444", pro = four || format.codec == "prores";
            bool web = format.codec == "vp9";
            var size = p.Size(c, opt.edge);
            string rate = c.rate;
            double fps = c.fps;
            if (new[] { "24", "25", "30", "50", "60" }.Contains(opt.fps))
            {
                rate = opt.fps;
                fps = J.N(rate);
            }
            if (fps > 120.1)
            {
                rate = "60";
                fps = 60;
            }
            int[] counts = new int[p.clips.Count];
            int count = 0;
            double cursor = 0;
            for (int i = 0; i < counts.Length; i++)
            {
                cursor += p.clips[i].state.edit.Length;
                counts[i] = Math.Max(1, (int)Math.Round(cursor * fps) - count);
                count += counts[i];
            }
            double length = count / fps;
            var temporary = J.TempFor(output);
            var mixFile = temporary + ".pcm";
            try
            {
                bool audio = !opt.mute && Mix(p, table, mixFile, length, progress, token);
                var enc = new List<string>(Media.Quiet);
                enc.AddRange(new[] { "-f", "rawvideo", "-pixel_format", "rgb48le", "-video_size",
                                     size[0] + "x" + size[1], "-framerate", rate, "-i", "pipe:0" });
                if (audio)
                {
                    enc.AddRange(
                        new[] { "-f", "f32le", "-ar", "48000", "-ac", "2", "-i", mixFile, "-map", "0:v:0", "-map",
                                "1:a:0", "-af",
                                "alimiter=limit=0.98:level=false:latency=true,apad,atrim=duration=" + J.F(length),
                                "-c:a",
                                pro   ? "pcm_s24le"
                                : web ? "libopus"
                                      : "aac",
                                "-ar", "48000" });
                    if (!pro)
                        enc.AddRange(new[] { "-b:a", web ? "160k" : "320k", "-ac", "2" });
                }
                else
                    enc.AddRange(new[] { "-map", "0:v:0", "-an" });
                enc.AddRange(new[] { "-map_metadata", "-1", "-sn", "-dn", "-vf",
                                     "scale=iw:ih:flags=bicubic+accurate_rnd+full_chroma_int:in_range=full:out_range=" +
                                         "limited:out_color_matrix=bt709,setsar=1,setparams=range=limited:color_" +
                                         "primaries=bt709:color_trc=bt709:colorspace=bt709",
                                     "-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709",
                                     "-color_trc", "bt709", "-t", J.F(length) });
                if (pro)
                    enc.AddRange(new[] { "-c:v", "prores_ks", "-profile:v", four ? "4" : "3", "-pix_fmt",
                                         four ? "yuv444p10le" : "yuv422p10le", "-vendor", "apl0", "-threads", "8" });
                else
                {
                    enc.AddRange(new[] { "-pix_fmt", "yuv420p" });
                    if (format.ext == ".mp4" || format.ext == ".mov" || format.ext == ".m4v")
                        enc.AddRange(new[] { "-movflags", "+faststart" });
                    if (format.ext == ".m4v")
                        enc.AddRange(new[] { "-f", "ipod" });
                    if (web)
                        enc.AddRange(new[] { "-c:v", format.encoder, "-crf", "25", "-b:v", "0", "-row-mt", "1",
                                             "-speed", "3", "-threads", "6" });
                    else if (format.codec == "hevc")
                        enc.AddRange(new[] { "-c:v", format.encoder, "-tag:v", "hvc1", "-crf", "19", "-preset",
                                             "medium", "-x265-params", "pools=4:frame-threads=2:log-level=error" });
                    else if (format.codec == "nvenc")
                        enc.AddRange(new[] { "-c:v", "h264_nvenc", "-preset", "p5", "-tune", "hq", "-rc", "vbr", "-cq",
                                             "16", "-b:v", "0" });
                    else
                        enc.AddRange(
                            new[] { "-c:v",         "libx264",
                                    "-preset",      "medium",
                                    "-crf",         "16.5",
                                    "-profile:v",   "high",
                                    "-level:v",     "5.1",
                                    "-maxrate",     "26M",
                                    "-bufsize",     "40M",
                                    "-g",           "60",
                                    "-x264-params", "min-keyint=5:scenecut=40:aq-mode=3:aq-strength=0.77:deblock=0,0",
                                    "-threads",     "14" });
                }
                enc.Add(temporary);
                using (var write = new Proc("ffmpeg", enc, token, true))
                {
                    using (var stream = write.p.StandardInput.BaseStream)
                    {
                        int prior = 0;
                        for (int i = 0; i < p.clips.Count; i++)
                        {
                            token.ThrowIfCancellationRequested();
                            var part = p.clips[i];
                            progress?.Invoke(.1 + .86 * prior / count,
                                             L.T("渲染片段  ", "Rendering clip  ") + (i + 1) + " / " + p.clips.Count);
                            EmitPart(table[part.source], part.state, p.EffectiveLook(part), bank, size, fps, counts[i],
                                     prior, count, write, stream, progress, token);
                            prior += counts[i];
                        }
                    }
                    progress?.Invoke(.97, L.T("写入声音与文件索引", "Writing audio and file index"));
                    write.Check();
                }
                token.ThrowIfCancellationRequested();
                var check = Media.Probe(temporary, token);
                string expected = pro ? "prores" : format.codec == "nvenc" ? "h264" : format.codec;
                if (check.width != size[0] || check.height != size[1] || check.audio != audio ||
                    check.codec != expected || Math.Abs(check.duration - length) > Math.Max(.08, 2 / fps))
                    throw new Exception(L.T("成片校验失败，请尝试更换编码器或帧率。",
                                            "Output verification failed. Try a different encoder or frame rate."));
                J.Commit(temporary, output);
                progress?.Invoke(1, L.T("已完成", "Complete"));
            }
            catch (Exception ex) when (opt.codec == "nvenc" && !token.IsCancellationRequested)
            {
                throw new Exception(L.T("显卡导出失败，可切换到 MP4 高质量再导出。\n",
                                        "GPU export failed. Try MP4 with software H.264.\n") +
                                        ex.Message,
                                    ex);
            }
            finally
            {
                J.Clean(temporary);
                J.Clean(mixFile);
            }
        }
    }
}
