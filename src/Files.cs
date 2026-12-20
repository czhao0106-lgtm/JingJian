using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Dict = System.Collections.Generic.Dictionary<string, object>;

namespace JingJian
{
    internal sealed partial class Studio
    {
        const string VideoFilter = "视频|*.mp4;*.mov;*.m4v;*.mxf;*.mkv;*.avi;*.mts;*.m2ts;*.ts;*.mpg;*.mpeg;*.webm;*." +
                                   "flv;*.wmv;*.3gp;*.vob;*.insv";
        const string SoundFilter =
            "声音|*.wav;*.mp3;*.aac;*.m4a;*.aif;*.aiff;*.ogg;*.opus;*.flac;*.wma;*.ac3;*.mka;*.caf";
        const string ProjectFilter = "镜笺工程|*.jjp;*.json";
        string[] Choose(string mode, string title = null)
        {
            string both = VideoFilter.Split('|')[1] + ";" + SoundFilter.Split('|')[1];
            string filter = "视频、声音和镜笺工程|" + both + ";*.jjp;*.json|" + VideoFilter + "|" + SoundFilter + "|" +
                            ProjectFilter;
            if (mode == "lut")
                filter = "3D LUT|*.cube";
            if (mode == "project" || mode == "preset")
                filter = ProjectFilter;
            if (mode == "append" || mode == "link" || mode == "bin")
                filter = "视频和声音|" + both + "|" + VideoFilter + "|" + SoundFilter;
            if (mode == "sound" || mode == "replaceSound")
                filter = "声音或视频原声|" + SoundFilter.Split('|')[1] + ";" + VideoFilter.Split('|')[1] + "|" +
                         SoundFilter + "|" + VideoFilter;
            if (mode == "source")
                filter = VideoFilter;
            using (var dialog =
                       new OpenFileDialog { Title = title ?? (mode == "sound"          ? "添加独立声音"
                                                              : mode == "replaceSound" ? "选择替换声音"
                                                              : mode == "lut"          ? "导入 3D LUT"
                                                              : mode == "preset"       ? "从工程复用调色"
                                                              : mode == "project"      ? "打开工程"
                                                                                       : "选择素材"),
                                            CheckFileExists = true, Filter = filter + "|所有文件|*.*",
                                            RestoreDirectory = true,
                                            Multiselect = new[] { "new", "append", "sound", "bin" }.Contains(mode) })
            {
                return dialog.ShowDialog(this) == DialogResult.OK ? dialog.FileNames : null;
            }
        }
        string[] Recent()
        {
            try
            {
                return File.Exists(recentFile) ? File.ReadAllLines(recentFile, J.Utf8)
                                                     .Where(s => s.Length > 0 && File.Exists(s))
                                                     .Distinct(StringComparer.OrdinalIgnoreCase)
                                                     .Take(8)
                                                     .ToArray()
                                               : new string[0];
            }
            catch
            {
                return new string[0];
            }
        }
        void Remember(string file)
        {
            if (String.IsNullOrEmpty(file))
                return;
            try
            {
                var list = new[] { file }.Concat(Recent()).Distinct(StringComparer.OrdinalIgnoreCase).Take(8);
                J.WriteAtomic(recentFile, string.Join("\n", list));
            }
            catch
            {
            }
        }
        string LatestDraft()
        {
            var f = new DirectoryInfo(storage.drafts)
                        .GetFiles("draft-*.jjp")
                        .Where(a => !J.Same(a.FullName, draft))
                        .OrderByDescending(a => a.LastWriteTimeUtc)
                        .FirstOrDefault();
            return f?.FullName;
        }
        string ResolveMissing(string path, long bytes)
        {
            if (File.Exists(path) && (bytes <= 0 || new FileInfo(path).Length == bytes))
                return path;
            string message =
                (File.Exists(path) ? "素材大小已改变" : "找不到原素材") + "，请重新关联 " + Path.GetFileName(path);
            var chosen = Choose("link", message);
            if (chosen == null)
                throw new OperationCanceledException();
            return chosen[0];
        }
        async Task<object> NewDocument(Dict q, CancellationToken ct)
        {
            string name = q.Str("name").Trim();
            if (name.Length < 1 || name != SafeFile(name))
                throw new Exception("请输入有效的工程名，最多 80 个字，不可包含文件名保留字符。");
            string folder = Storage.Check(q.Str("folder", storage.projects));
            string file = Path.Combine(folder, name + ".jjp");
            if (File.Exists(file))
                throw new Exception("已有同名工程，请换个名称或存放位置。");
            string fps = q.Str("fps", "source"), canvas = q.Str("canvas", "source");
            if (!new[] { "source", "24", "25", "30", "50", "60" }.Contains(fps))
                throw new Exception("工程帧率无效。");
            if (!new[] { "source", "16:9", "9:16", "1:1", "4:3", "3:4", "4:5", "2.39:1", "custom:1920:1080",
                         "custom:1080:1920", "custom:3840:2160", "custom:2160:3840" }
                     .Contains(canvas))
                throw new Exception("工程画幅无效。");
            var p = new Project { projectId = Guid.NewGuid().ToString("N"), title = name, blank = true, fps = fps, canvas = canvas };
            var temp = J.TempFor(file);
            try
            {
                p.Save(temp, null, new LutBank());
                File.Move(temp, file);
            }
            finally
            {
                J.Clean(temp);
            }
            return await LoadMedia(new[] { file }, "project", ct);
        }
        async Task<Asset> Prepare(string path, int i, int count, CancellationToken ct, bool metadataOnly = false, bool background = false)
        {
            path = J.LocalPath(path);
            long stamp = File.GetLastWriteTimeUtc(path).Ticks;
            if (assets.TryGetValue(path, out var existing) && File.Exists(path) &&
                existing.meta.bytes == new FileInfo(path).Length && existing.stamp == stamp &&
                (metadataOnly || existing.url != null))
                return existing;
            if (metadataOnly)
            {
                Progress(i / (double)count, "导入素材  " + (i + 1) + " / " + count + "   " + Path.GetFileName(path));
                var entry = await Task.Run(
                    () =>
                    {
                        var meta = ScreenBank.Probe(dataRoot, path, ct);
                        var strip = ScreenBank.Poster(dataRoot, meta, ct);
                        return new Asset { meta = meta, stamp = stamp,
                                           timeline =
                                               new { strip, count = strip.Length == 0 ? 0 : 1, wave = new int[0] } };
                    },
                    ct);
                ct.ThrowIfCancellationRequested();
                assets[path] = entry;
                return entry;
            }
            string tag = Guid.NewGuid().ToString("N");
            string folder = Path.Combine(session, tag);
            Directory.CreateDirectory(folder);
            var a = await Task.Run(
                () =>
                {
                    string sub = count > 1 ? "   " + (i + 1) + " / " + count : "";
                    Action<double, string> report = (v, t) => { if (!background) Progress(v, t); };
                    report(i / (double)count, "读取 " + Path.GetFileName(path) + sub);
                    var c = ScreenBank.Probe(dataRoot, path, ct);
                    if (ScreenBank.Available(dataRoot, c, folder, out string cached, out object strip))
                    {
                        report((i + 1d) / count, "读取监看缓存" + sub);
                        return new Asset { meta = c,
                                           url = "https://" + MediaHost + "/" + tag + "/" + Path.GetFileName(cached),
                                           timeline = strip };
                    }
                    string proxy = Media.Proxy(c, folder, (v, t) => report((i + .86 * v) / count, t + sub), ct);
                    report((i + .9) / count, "生成缩略图与波形" + sub);
                    object timeline;
                    try
                    {
                        timeline = Media.Timeline(proxy, c, ct);
                    }
                    catch (Exception) when (!ct.IsCancellationRequested)
                    {
                        timeline = new { strip = "", wave = new int[0], count = 0 };
                    }
                    ScreenBank.Save(dataRoot, c, proxy, timeline);
                    ScreenBank.Prune(dataRoot, storage.cacheGiB);
                    return new Asset { meta = c,
                                       url = "https://" + MediaHost + "/" + tag + "/" + Path.GetFileName(proxy),
                                       timeline = timeline };
                },
                ct);
            ct.ThrowIfCancellationRequested();
            a.stamp = stamp;
            assets[path] = a;
            return a;
        }
        async Task<object> LoadMedia(string[] paths, string mode, CancellationToken ct)
        {
            if (paths.Length > 200)
                throw new Exception("请一次导入不超过 200 个素材。");
            string file = J.LocalPath(paths[0]);
            bool isProject = file.EndsWith(".jjp", StringComparison.OrdinalIgnoreCase) ||
                             file.EndsWith(".json", StringComparison.OrdinalIgnoreCase);
            bool replacing = isProject || new[] { "new", "recover", "project", "reload", "recent" }.Contains(mode);
            if (paths.Length > 1 && paths.Any(f => f.EndsWith(".jjp", StringComparison.OrdinalIgnoreCase) ||
                                                   f.EndsWith(".json", StringComparison.OrdinalIgnoreCase)))
                throw new Exception("请单独打开工程，再追加其他素材。");
            if (isProject && mode == "bin")
                throw new Exception("请用「打开工程」打开 .jjp 文件。");
            if (!isProject && new[] { "project", "recover", "recent", "reload" }.Contains(mode))
                throw new Exception("请打开镜笺工程文件。");
            var staged = replacing ? new LutBank() : bank;
            bool relinked = false;
            Project p = null;
            List<string> need = new List<string>();
            if (isProject)
            {
                Progress(.01, "读取工程与调色记录");
                p = await Task.Run(() => Project.Load(file), ct);
                var oldToNew = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                var used = new HashSet<string>(p.Paths(), StringComparer.OrdinalIgnoreCase);
                foreach (var v in p.versions.Concat(p.history))
                {
                    if (v.clips != null)
                        foreach (var a in v.clips)
                            used.Add(a.source);
                    if (v.sounds != null)
                        foreach (var a in v.sounds)
                            used.Add(a.source);
                }
                var wanted = p.Paths(true)
                                 .Where(s => !string.IsNullOrWhiteSpace(s))
                                 .Distinct(StringComparer.OrdinalIgnoreCase)
                                 .ToArray();
                if (wanted.Length > Project.MaxSources)
                {
                    // Recovery for oversized 2.0 projects. The original file always remains intact.
                    var live = new HashSet<string>(p.Paths(), StringComparer.OrdinalIgnoreCase);
                    var firstVersion = p.versions.FirstOrDefault();
                    if (firstVersion?.originalBin != null) live.UnionWith(firstVersion.originalBin.Select(a => a.source));
                    if (firstVersion?.clips != null) live.UnionWith(firstVersion.clips.Select(a => a.source));
                    if (firstVersion?.sounds != null) live.UnionWith(firstVersion.sounds.Select(a => a.source));
                    if (live.Count > Project.MaxSources)
                        throw new Exception("当前时间线和原版共引用超过 500 个素材，无法同时恢复。请先拆分原工程。");
                    if (MessageBox.Show(this, "此旧工程超过 500 个不同素材。是否恢复原版、当前时间线和容量内的素材箱？" +
                                        "恢复副本会略去中间版本、调整过程和超出的未用素材，原文件保留。", "作为恢复副本打开",
                                        MessageBoxButtons.YesNo, MessageBoxIcon.Warning) != DialogResult.Yes)
                        throw new OperationCanceledException();
                    p.history.Clear();
                    p.versions = p.versions.Take(1).ToList();
                    p.bin = p.bin.Where(b => live.Contains(b.source)).Concat(
                        p.bin.Where(b => !live.Contains(b.source)).Take(Project.MaxSources - live.Count)).ToList();
                    used = live;
                    wanted = p.Paths(true).Distinct(StringComparer.OrdinalIgnoreCase).ToArray();
                    relinked = true;
                }
                p.CheckLimits();
                foreach (string s in wanted)
                {
                    long bytes = p.clips.FirstOrDefault(z => J.Same(z.source, s))?.sourceBytes ??
                                 p.sounds.FirstOrDefault(z => J.Same(z.source, s))?.sourceBytes ??
                                 p.bin.FirstOrDefault(z => J.Same(z.source, s))?.sourceBytes ??
                                 (J.Same(s, p.source) ? p.sourceBytes : 0);
                    string f = s;
                    if (!File.Exists(f))
                    {
                        string local = Path.Combine(Path.GetDirectoryName(file), Path.GetFileName(s));
                        if (File.Exists(local) && (bytes == 0 || new FileInfo(local).Length == bytes))
                            f = local;
                        else
                            foreach (var nw in oldToNew.Values)
                            {
                                var sibling = Path.Combine(Path.GetDirectoryName(nw), Path.GetFileName(s));
                                if (File.Exists(sibling) && (bytes == 0 || new FileInfo(sibling).Length == bytes))
                                {
                                    f = sibling;
                                    break;
                                }
                            }
                    }
                    if (!used.Contains(s) && (!File.Exists(f) || bytes > 0 && new FileInfo(f).Length != bytes))
                    {
                        oldToNew[s] = s;
                        continue;
                    }
                    f = ResolveMissing(f, bytes);
                    if (!J.Same(f, s) || bytes > 0 && new FileInfo(f).Length != bytes)
                        relinked = true;
                    oldToNew[s] = f;
                }
                p.MapPaths(s => oldToNew[s]);
                need = p.Paths(true).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
            }
            else
                need = paths.Select(J.LocalPath).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
            var items = new List<Asset>();
            var skipped = new List<string>();
            var lazy = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            if (p != null)
            {
                lazy.UnionWith(p.bin.Select(x => x.source));
                if (p.versions.FirstOrDefault()?.originalBin != null)
                    lazy.UnionWith(p.versions[0].originalBin.Select(a => a.source));
                lazy.ExceptWith(p.Paths());
                foreach (var v in p.versions.Concat(p.history))
                {
                    if (v.clips != null)
                        lazy.ExceptWith(v.clips.Select(x => x.source));
                    if (v.sounds != null)
                        lazy.ExceptWith(v.sounds.Select(x => x.source));
                }
            }
            // Limit concurrent FFmpeg work. Keep the user's selection order even when reads finish out of order.
            var ordered = new Asset[need.Count];
            var missing = new string[need.Count];
            var bin = p?.bin.ToDictionary(z => z.source, StringComparer.OrdinalIgnoreCase);
            int next = 0;
            using (var queue = CancellationTokenSource.CreateLinkedTokenSource(ct))
            {
                async Task Worker()
                {
                    try
                    {
                        while (next < need.Count)
                        {
                            queue.Token.ThrowIfCancellationRequested();
                            int i = next++;
                            string path = need[i];
                            var optional = mode == "bin" || lazy.Contains(path);
                            try
                            {
                                BinItem old = null;
                                bin?.TryGetValue(path, out old);
                                if (optional && old != null && old.sourceBytes > 0 && old.sourceBytes != new FileInfo(path).Length)
                                    throw new IOException("素材大小已改变。");
                                ordered[i] = await Prepare(path, i, need.Count, queue.Token, true);
                            }
                            catch (Exception ex) when (optional && !queue.IsCancellationRequested && (need.Count > 1 || isProject))
                            {
                                missing[i] = Path.GetFileName(path) + "  " + J.Limit(ex.Message, 100);
                            }
                        }
                    }
                    catch { queue.Cancel(); throw; }
                }
                await Task.WhenAll(Worker(), Worker());
            }
            items.AddRange(ordered.Where(a => a != null));
            skipped.AddRange(missing.Where(a => a != null));
            if (items.Count == 0 && mode == "bin")
                throw new Exception("没有找到可读取的素材。\n" + String.Join("\n", skipped.Take(3)));
            ct.ThrowIfCancellationRequested();
            if ((mode == "sound" || mode == "replaceSound") && items.Any(a => !a.meta.audio))
                throw new Exception("选择的素材中有文件不含声音。");
            if (replacing && p == null)
            {
                var first = items.FirstOrDefault(a => !a.meta.audioOnly);
                if (first == null)
                    throw new Exception("请先打开视频，再将声音拖到时间线。");
                p = Project.New(first.meta);
                bool seen = false;
                foreach (var a in items)
                {
                    if (a.meta.audioOnly)
                        p.sounds.Add(Sound.From(a.meta, 0));
                    else if (!seen)
                        seen = true;
                    else
                        p.clips.Add(Part.From(a.meta));
                }
                p.time = 0;
            }
            if (replacing)
            {
                var tab = Table();
                await Task.Run(
                    () =>
                    {
                        p.BindAll(tab);
                        staged.Load(p);
                    },
                    ct);
                ResetMonitors();
                bank = staged;
                var livePaths = new HashSet<string>(items.Select(z => z.meta.path), StringComparer.OrdinalIgnoreCase);
                foreach (var stale in assets.Keys.Where(k => !livePaths.Contains(k)).ToList())
                    assets.Remove(stale);
                dirty = relinked || mode == "recover";
                DiscardDraft();
                projectFile = isProject && mode != "recover" && !relinked &&
                                      file.EndsWith(".jjp", StringComparison.OrdinalIgnoreCase)
                                  ? file
                                  : null;
                if (projectFile != null)
                {
                    Remember(projectFile);
                    projectStamp = File.GetLastWriteTimeUtc(projectFile);
                }
                Text = "镜笺    ·    " + p.title;
            }
            return new { assets = items, project = p, mode, skipped, projectFile, relinked, dirty,
                         trimmed = p?.trimmedOnLoad ?? false,
                         luts = bank.Names(), recent = Recent() };
        }
        Dictionary<string, Clip> Table() => assets.ToDictionary(z => z.Key, z => z.Value.meta,
                                                                StringComparer.OrdinalIgnoreCase);
        static string SafeFile(string title)
        {
            foreach (char bad in Path.GetInvalidFileNameChars())
                title = title.Replace(bad, '_');
            title = title.Trim(' ', '.');
            return string.IsNullOrEmpty(title) ? "镜头" : J.Limit(title, 80);
        }
        string SavePath(string kind, Project p, RenderSettings options, bool asNew)
        {
            string ext = ".jjp", filter = "镜笺工程|*.jjp", suffix = "";
            string name = SafeFile(p.title + " " + p.version);
            switch (kind)
            {
            case "project":
                if (!asNew && !String.IsNullOrWhiteSpace(projectFile))
                {
                    if (File.Exists(projectFile) && File.GetLastWriteTimeUtc(projectFile) != projectStamp)
                        asNew = true;
                    else
                        return projectFile;
                }
                break;
            case "video":
                if (options.codec == "prores" || options.codec == "prores4444")
                {
                    ext = ".mov";
                    filter = options.codec == "prores4444" ? "ProRes 4444|*.mov" : "ProRes 422 HQ|*.mov";
                }
                else
                {
                    ext = ".mp4";
                    filter = "H.264 视频|*.mp4";
                }
                break;
            case "audio":
                ext = ".wav";
                filter = "24 位 WAV 声音|*.wav";
                suffix = " 混音";
                break;
            case "report":
                ext = ".jpg";
                filter = "高清对比图|*.jpg|无损对比图|*.png";
                suffix = " 对比";
                break;
            case "still":
                ext = ".png";
                filter = "无损静帧|*.png|JPEG 静帧|*.jpg";
                suffix = " 静帧";
                break;
            case "cube":
                ext = ".cube";
                filter = "三维调色 LUT|*.cube";
                suffix = " 全局调色";
                break;
            default:
                throw new Exception("导出格式错误。");
            }
            using (var dialog =
                       new SaveFileDialog { Title = kind == "project" ? "保存可编辑工程" : "导出文件",
                                            FileName = name + suffix, DefaultExt = ext.Substring(1), Filter = filter,
                                            AddExtension = true, OverwritePrompt = true, RestoreDirectory = true })
            {
                dialog.InitialDirectory = Storage.Check(kind == "project" ? storage.projects : storage.output);
                if (dialog.ShowDialog(this) != DialogResult.OK)
                    return null;
                var f = J.LocalPath(dialog.FileName);
                string type = Path.GetExtension(f).ToLowerInvariant();
                if (!(type == ext ||
                      ((kind == "report" || kind == "still") && new[] { ".jpg", ".jpeg", ".png" }.Contains(type))))
                    throw new Exception("文件扩展名与选择的格式不符。");
                if (assets.ContainsKey(f))
                    throw new Exception("请另存为其他文件名，保留原始素材。");
                return f;
            }
        }
        readonly SemaphoreSlim saves = new SemaphoreSlim(1, 1);
        long draftGeneration;
        void DiscardDraft()
        {
            Interlocked.Increment(ref draftGeneration);
            saves.Wait();
            try
            {
                J.Clean(draft);
            }
            finally
            {
                saves.Release();
            }
        }
        async Task<object> Output(Dict q, string action)
        {
            long generation = Interlocked.Read(ref draftGeneration);
            var selectedBank = bank;
            var tab = Table();
            var p = await Task.Run(() =>
            {
                var project = J.As<Project>(q.Get("project"));
                project.BindAll(tab);
                project.CheckLimits();
                return project;
            });
            if (action == "draft" && (generation != Interlocked.Read(ref draftGeneration) || selectedBank != bank))
                return false;
            if (p.IsBlank() && (action != "draft" && (action != "output" || q.Str("kind") != "project")))
                throw new Exception("请先把视频加入时间线。");
            var c = p.IsBlank() ? null : tab[p.source];
            var settings = J.As<RenderSettings>(q.Get("options")) ?? new RenderSettings();
            string kind = q.Str("kind", "project");
            if (action == "draft")
            {
                long serial = Interlocked.Increment(ref draftGeneration);
                return await Task.Run<object>(() =>
                                              {
                                                  saves.Wait();
                                                  try
                                                  {
                                                      if (dirty && !closing &&
                                                          serial == Interlocked.Read(ref draftGeneration))
                                                          p.Save(draft, c, selectedBank);
                                                      return true;
                                                  }
                                                  finally
                                                  {
                                                      saves.Release();
                                                  }
                                              });
            }
            if (action == "sheetPreview" || action == "proof")
            {
                return await Busy(
                    ct => Task.Run<object>(
                        () =>
                        {
                            using (var still = new Stills(c, p, selectedBank, ct, action == "proof" ? 0 : 2100,
                                                          action == "sheetPreview"))
                            {
                                if (action == "sheetPreview")
                                    using (var img = Report.Sheet(c, p, selectedBank, still,
                                                                  settings.detail)) return Report.Preview(img, 1560);
                                else
                                    return Report.Preview(still.after, 2700);
                            }
                        },
                        ct));
            }
            string path = SavePath(kind, p, settings, J.As<bool>(q.Get("asNew")));
            if (path == null)
            {
                closePending = false;
                return null;
            }
            if (kind == "project" && J.As<bool>(q.Get("newCopy")) && File.Exists(path))
                throw new Exception("请为试剪或精简后的工程选择新文件名，保留已有工程。");
            if (p.Paths(true).Any(s => J.Same(s, path)))
                throw new Exception("请保留素材，另选导出位置。");
            await Busy(ct => Task.Run(
                           () =>
                           {
                               ct.ThrowIfCancellationRequested();
                               if (kind == "project")
                               {
                                   saves.Wait(ct);
                                   try
                                   {
                                       p.Save(path, c, selectedBank);
                                   }
                                   finally
                                   {
                                       saves.Release();
                                   }
                               }
                               else if (kind == "video")
                                   Render.Video(c, p, selectedBank, path, settings, Progress, ct);
                               else if (kind == "audio")
                                   Render.Audio(p, path, Progress, ct);
                               else if (kind == "cube")
                                   new ColorPipe(p.state.grade, selectedBank).SaveCube(path, 65, p.CurrentLook() == null ? null : new ColorPipe(p.CurrentLook(), selectedBank));
                               else if (kind == "still" || kind == "report")
                               {
                                   using (var still = new Stills(c, p, selectedBank, ct, kind == "report" ? 2400 : 0,
                                                                 kind == "report"))
                                   {
                                       ct.ThrowIfCancellationRequested();
                                       if (kind == "report")
                                           using (var img = Report.Sheet(c, p, selectedBank, still, settings.detail))
                                               Render.ImageFile(img, path);
                                       else
                                           Render.ImageFile(still.after, path);
                                   }
                               }
                               return true;
                           },
                           ct));
            exported.Add(path);
            if (kind == "project")
            {
                projectFile = path;
                Remember(path);
                dirty = false;
                DiscardDraft();
                projectStamp = File.GetLastWriteTimeUtc(path);
                Text = "镜笺    ·    " + p.title;
                if (closePending)
                {
                    closing = true;
                    BeginInvoke((Action)Close);
                }
            }
            return new { path, recent = Recent() };
        }
    }
}
