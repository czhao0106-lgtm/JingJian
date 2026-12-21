using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Dict = System.Collections.Generic.Dictionary<string, object>;

namespace JingJian
{
    public sealed partial class Project
    {
        public const int MaxSources = 500;
        public const int DefaultVersions = 8;
        public int versionLimit = DefaultVersions;
        public bool assistantCopy;
        public string projectId = "";
        public string script = "";

        // "Current" occupies one slot. Archive slot zero is always the original, even if it
        // represents an empty timeline. Never delete project files or media to enforce a cap.
        internal void NormalizeVersions()
        {
            if (versions == null || history == null || versions.Count > 120 || history.Count > 300 ||
                versions.Any(a => a == null) || history.Any(a => a == null))
                throw new Exception(L.T("版本或历史记录异常。", "Invalid versions or history."));
            versionLimit = Math.Min(10, Math.Max(5, versionLimit));
            if (versions.Count > 0)
            {
                versions[0].original = true;
                if (versions.Skip(1).Any(a => a.original))
                    throw new Exception(
                        L.T("原版必须唯一且位于首位。", "The original version must be unique and first."));
            }
            if (versions.Count >= versionLimit)
                versions.RemoveRange(1, versions.Count - versionLimit + 1);
            if (history.Count > versionLimit)
                history.RemoveRange(0, history.Count - versionLimit);
        }
        internal object VersionPolicy()
        {
            NormalizeVersions();
            return new { limit = versionLimit,
                         used = versions.Count + 1,
                         includesCurrent = true,
                         current = version,
                         original = versions.Count == 0 ? version : versions[0].version,
                         originalIsEmpty = versions.Count == 0 ? IsBlank() : versions[0].empty,
                         keepOriginal = true,
                         onOverflow = "drop-oldest-non-original-snapshot",
                         deleteFiles = false,
                         managedBy = "JingJian" };
        }
        internal void Archive(Step old)
        {
            int serial = versions.Select(v => VersionIndex(v.version))
                             .Concat(new[] { VersionIndex(version), versions.Count + 1 })
                             .Max();
            old.original = versions.Count == 0;
            if (old.original)
                old.originalBin = bin.Select(a => a.CopyPath()).ToList();
            versions.Add(old);
            version = "V" + (serial + 1).ToString("00", CultureInfo.InvariantCulture);
            NormalizeVersions();
        }
        static int VersionIndex(string text)
        {
            return !String.IsNullOrEmpty(text) && text.StartsWith("V", StringComparison.OrdinalIgnoreCase) &&
                           int.TryParse(text.Substring(1), out int i) && i > 0 && i < 1000000000
                       ? i
                       : 0;
        }
        public Grade look;
        public List<string> manualLook = new List<string>();

        // Older .jjp files have no media IDs. Assign reproducible IDs until the next save.
        internal static string Key(string text)
        {
            using (var sha = SHA256.Create()) return BitConverter
                .ToString(sha.ComputeHash(J.Utf8.GetBytes(text)), 0, 16)
                .Replace("-", "")
                .ToLowerInvariant();
        }
        internal void EnsureIds()
        {
            if ((script ?? "").Length > Brief.MaxScript || (script ?? "").Contains("\0"))
                throw new Exception(
                    L.T("工程脚本请使用 16000 字以内的纯文本。", "Use a plain-text script up to 16,000 characters."));
            if (clips == null || sounds == null || versions == null || history == null || markers == null)
                throw new Exception(L.T("工程记录不完整。", "Incomplete project record."));
            NormalizeVersions();
            if (bin == null)
                bin = new List<BinItem>();
            if (manualLook == null)
                manualLook = new List<string>();
            if (String.IsNullOrWhiteSpace(projectId))
                projectId = Key("jjp-legacy|" + title + "|" + (bin.FirstOrDefault()?.source ?? source));
            if (clips.Count == 0 && !IsBlank() && !String.IsNullOrWhiteSpace(source))
                clips.Add(new Part { id = Key(projectId + "|original"), source = source, sourceName = sourceName,
                                     sourceBytes = sourceBytes, state = state, linked = true });
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var ids = new HashSet<string>(StringComparer.Ordinal);
            foreach (var a in bin)
            {
                if (a == null || String.IsNullOrWhiteSpace(a.source) || !seen.Add(a.source))
                    throw new Exception(L.T("素材箱路径为空或重复。", "Empty or duplicate media path."));
                if (String.IsNullOrWhiteSpace(a.id))
                    a.id = Key(projectId + "|" + a.source.ToUpperInvariant());
                if (!ids.Add(a.id))
                    throw new Exception(L.T("素材编号重复。", "Duplicate asset ID."));
            }
            foreach (var a in clips)
            {
                if (a.manual == null)
                    a.manual = new List<string>();
                if (a.lockGrade)
                    a.pinnedLook?.Fix();
                if (seen.Add(a.source))
                    bin.Add(new BinItem { id = Key(projectId + "|" + a.source.ToUpperInvariant()), source = a.source,
                                          sourceName = a.sourceName, sourceBytes = a.sourceBytes, end = a.duration });
            }
            foreach (var s in sounds)
            {
                if (s.manual == null)
                    s.manual = new List<string>();
                if (seen.Add(s.source))
                    bin.Add(new BinItem { id = Key(projectId + "|" + s.source.ToUpperInvariant()), source = s.source,
                                          sourceName = s.sourceName, sourceBytes = s.sourceBytes, end = s.duration });
            }
        }
        internal void CheckLimits()
        {
            if (clips.Count > 200 || sounds.Count > 200 || Total > 86400)
                throw new Exception(L.T("时间线最多 200 段视频、200 段独立声音，总时长不超过 24 小时。",
                                        "Use up to 200 video clips and 200 audio clips within 24 hours."));
            if (Paths(true)
                    .Where(s => !String.IsNullOrWhiteSpace(s))
                    .Distinct(StringComparer.OrdinalIgnoreCase)
                    .Take(MaxSources + 1)
                    .Count() > MaxSources)
                throw new Exception(
                    L.T("工程最多引用 500 个不同素材（含素材箱、历史和版本）。请分开建工程或整理旧版本。",
                        "A project can reference up to 500 distinct files including the bin, history and versions. " +
                            "Split the project or remove old versions."));
        }
        internal Grade EffectiveLook(Part a) => a.lockGrade ? a.pinnedLook : look;
        internal Grade CurrentLook() => IsBlank() ? look : EffectiveLook(clips[active]);
        IEnumerable<string> LookIds()
        {
            yield return look?.lut;
            foreach (var a in clips)
                if (a.lockGrade)
                    yield return a.pinnedLook?.lut;
            foreach (var snapshot in versions.Concat(history))
            {
                yield return snapshot.look?.lut;
                if (snapshot.clips != null)
                    foreach (var a in snapshot.clips)
                        if (a.lockGrade)
                            yield return a.pinnedLook?.lut;
            }
        }

        // Selection, cursor, generated URLs and history do not affect an assistant's edit base.
        internal string Revision()
        {
            EnsureIds();
            string edit = Key(J.Json(
                new { projectId, canvas, fps, look, manualLook, markers, note,
                      bin = bin.Select(a => new { a.id, a.sourceBytes, a.start, a.end, a.favorite }).ToArray(),
                      clips = clips
                                  .Select(a => new { a.id, a.sourceBytes, a.linked, a.lockGrade, a.lockEdit, a.manual,
                                                     a.pinnedLook, a.state })
                                  .ToArray(),
                      sounds = sounds
                                   .Select(s => new { s.id, s.sourceBytes, s.at, s.start, s.end, s.volume, s.speed,
                                                      s.reverse, s.fadeIn, s.fadeOut, s.muted, s.lockEdit, s.manual })
                                   .ToArray() })
                // Omit the new default from the revision only. Existing forward-only
                // handoffs keep their base. Embedded quotes in text are JSON-escaped.
                .Replace(",\"reverse\":false", ""));
            // A saved change to the brief invalidates proposals based on the previous request.
            // Keep the legacy base for projects without a script. Text areas normalize CRLF.
            string request = (script ?? "").Replace("\r\n", "\n").Replace('\r', '\n').Trim();
            return request.Length == 0 ? edit : Key(edit + "\n" + request);
        }
        internal void RecordBatch(string label, List<string> changes)
        {
            var step = Snapshot(J.Limit(label));
            step.details = changes.Select(v => J.Limit(v, 300)).Take(800).ToList();
            history.Add(step);
            int keep = Math.Max(1, Math.Min(versionLimit, 1800 / Math.Max(1, clips.Count + sounds.Count)));
            if (history.Count > keep)
                history.RemoveRange(0, history.Count - keep);
        }
        internal Dictionary<string, Clip> ProbeTable(CancellationToken ct, ISet<string> selected = null,
                                                     Action<int, int> progress = null)
        {
            EnsureIds();
            CheckLimits();
            var media = new Dictionary<string, Clip>(StringComparer.OrdinalIgnoreCase);
            var live = new HashSet<string>(Paths(), StringComparer.OrdinalIgnoreCase);
            // Probe only the live timeline and requested bin entries. Preserve original ordering
            // without launching one process per entry at the same time on large imports.
            var jobs =
                bin.Where(a => live.Contains(a.source) ||
                               ((selected == null || selected.Contains(a.id) || a.sourceBytes <= 0 || a.end <= 0) &&
                                File.Exists(a.source)))
                    .ToArray();
            var found = new Clip[jobs.Length];
            int done = 0;
            if (jobs.Length >= 8)
                progress?.Invoke(0, jobs.Length);
            var options = new ParallelOptions { CancellationToken = ct, MaxDegreeOfParallelism = 2 };
            try
            {
                Parallel.For(0, jobs.Length, options,
                             i =>
                             {
                                 var a = jobs[i];
                                 var c = Media.Probe(a.source, ct);
                                 if (a.sourceBytes > 0 && c.bytes != a.sourceBytes)
                                     throw new Exception(L.T("素材已改变，请先在镜笺重新关联 ",
                                                             "Media changed. Relink in JingJian first · ") +
                                                         c.name);
                                 found[i] = c;
                                 if (jobs.Length >= 8)
                                     lock (found)
                                     {
                                         done++;
                                         if (done == jobs.Length || done % Math.Max(1, jobs.Length / 40) == 0)
                                             progress?.Invoke(done, jobs.Length);
                                     }
                             });
            }
            catch (AggregateException e)
            {
                ct.ThrowIfCancellationRequested();
                throw new Exception(e.Flatten().InnerExceptions[0].Message, e);
            }
            foreach (var c in found)
                media[c.path] = c;
            BindAll(media);
            return media;
        }
    }

    internal static class AssistantCli
    {
        public const string Version = "2.1.0";
        static string Find(string tool)
        {
            try
            {
                return Proc.Tool(tool);
            }
            catch
            {
                return null;
            }
        }
        internal static int Doctor()
        {
            var ffmpeg = Find("ffmpeg");
            var ffprobe = Find("ffprobe");
            bool pixels = File.Exists(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "JingJianPixels.dll"));
            var data = new { version = Version,
                             project = "jingjian/1",
                             protocol = Plan.Format,
                             ffmpeg,
                             ffprobe,
                             pixels,
                             ready = ffmpeg != null && ffprobe != null && pixels };
            Console.WriteLine(J.Json(data));
            return data.ready ? 0 : 2;
        }
        static void ReadProgress(int count, int total) => Console.Error.WriteLine(L.T("读取素材 ", "Reading media ") +
                                                                                  count + " / " + total);
        internal static int Init(string[] args, CancellationToken ct)
        {
            string dest = J.LocalPath(args[1]);
            if (!dest.EndsWith(".jjp", StringComparison.OrdinalIgnoreCase) || File.Exists(dest))
                throw new Exception(L.T("init 需要一个新的 .jjp 输出路径。", "init requires a new .jjp output path."));
            var p = new Project { projectId = Guid.NewGuid().ToString("N"), blank = true,
                                  title = Path.GetFileNameWithoutExtension(dest) };
            var paths = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            bool hasScript = false;
            for (int i = 2; i < args.Length; i++)
            {
                if (args[i] == "--script")
                {
                    if (hasScript)
                        throw new Exception(L.T("一次只能指定一份脚本。", "Specify a single script per project."));
                    hasScript = true;
                    if (++i >= args.Length)
                        throw new Exception(
                            L.T("--script 需要 UTF-8 脚本路径。", "--script requires a UTF-8 script path."));
                    p.script = Brief.ReadScript(args[i]);
                    continue;
                }
                if (args[i] == "--keep")
                {
                    if (++i >= args.Length || !int.TryParse(args[i], out var n) || n < 5 || n > 10)
                        throw new Exception(
                            L.T("--keep 需要 5 到 10 之间的整数，包含原版和当前版。",
                                "--keep must be an integer from 5 to 10, including original and current versions."));
                    p.versionLimit = n;
                    continue;
                }
                if (args[i].StartsWith("--"))
                    throw new Exception(L.T("init 仅支持 --keep、--script 和本地素材路径。",
                                            "init accepts only --keep, --script and local media paths."));
                var path = J.LocalPath(args[i]);
                if (!Clip.Supported(path) || !File.Exists(path))
                    throw new Exception(L.T("请为 init 逐一指定本地视频或音频文件 ",
                                            "Specify individual local video or audio files for init · ") +
                                        Path.GetFileName(path));
                if (paths.Add(path))
                    p.bin.Add(new BinItem { source = path, sourceName = Path.GetFileName(path),
                                            sourceBytes = new FileInfo(path).Length });
            }
            p.ProbeTable(ct, null, ReadProgress);
            string temp = J.TempFor(dest);
            try
            {
                p.Save(temp, null, new LutBank());
                ct.ThrowIfCancellationRequested();
                File.Move(temp, dest);
            }
            finally
            {
                J.Clean(temp);
            }
            Console.WriteLine(
                J.Json(new { path = dest, assets = p.bin.Count, p.projectId, versionPolicy = p.VersionPolicy() }));
            return 0;
        }
        internal static bool Handles(string verb) =>
            new[] { "brief", "pack", "check", "apply", "stage" }.Contains(verb);
        internal static int Run(string verb, string input, Project p, string dest, Dict opts, LutBank bank,
                                CancellationToken ct)
        {
            if (p == null)
                throw new Exception(L.T("请先指定 .jjp 工程，允许空时间线。",
                                        "Specify a .jjp project first. An empty timeline is fine."));
            if (!input.EndsWith(".jjp", StringComparison.OrdinalIgnoreCase) && verb == "stage")
                throw new Exception(
                    L.T("阶段提示需要已保存的 .jjp 工程。", "Stage notifications require a saved .jjp project."));
            bool brief = verb == "brief" || verb == "pack";
            var valid =
                (brief ? new[] { "script", "assets", verb == "brief" ? "local" : "proxies" } : new[] { "plan", "only" })
                    .ToList();
            if (opts.Keys.Any(k => !valid.Contains(k)))
                throw new Exception(L.T("交接参数不适用于此命令。", "Handoff options do not apply to this command."));
            if (verb == "pack" || verb == "apply")
            {
                if (dest == null ||
                    !dest.EndsWith(verb == "pack" ? ".zip" : ".jjp", StringComparison.OrdinalIgnoreCase))
                    throw new Exception(verb == "pack" ? L.T("请指定新的 .zip 路径。", "Provide a new .zip path.")
                                                       : L.T("请指定新的 .jjp 路径。", "Provide a new .jjp path."));
                if (File.Exists(dest) || J.Same(input, dest) || p.Paths(true).Any(v => J.Same(v, dest)))
                    throw new Exception(L.T("只可另存到新文件。", "Save to a new file."));
            }
            else if (dest != null)
                throw new Exception(L.T("多余的输出路径。", "Unexpected output path."));
            bank.Load(p);
            string[] ids = opts.ContainsKey("assets") ? opts.Str("assets").Split(',') : null;
            if (brief)
            {
                var table = p.ProbeTable(ct, ids == null ? null : new HashSet<string>(ids), ReadProgress);
                string script = opts.ContainsKey("script") ? Brief.ReadScript(opts.Str("script")) : p.script;
                if (verb == "brief")
                {
                    var data = Brief.Build(p, table, script, ids);
                    if (opts.ContainsKey("local"))
                    {
                        var paths = p.bin.ToDictionary(a => a.id, a => a.source);
                        foreach (var asset in (List<Dict>)data["assets"])
                            asset["localPath"] = paths[asset.Str("assetId")];
                    }
                    Console.WriteLine(J.Json(data));
                }
                else
                {
                    Brief.Export(p, table, script, ids, opts.ContainsKey("proxies"), dest,
                                 (v, t) => Console.Error.WriteLine((int)(v * 100) + "% " + t), ct);
                    Console.WriteLine(J.Json(new { path = dest }));
                }
                return 0;
            }
            if (!opts.ContainsKey("plan"))
                throw new Exception(L.T("请通过 --plan 指定助手方案。", "Specify the assistant plan with --plan."));
            var path = J.LocalPath(opts.Str("plan"));
            string json = Plan.Read(path);
            string only = opts.Str("only", "all");
            var relevant = p.ProbeTable(ct, Plan.ReferencedAssets(json), ReadProgress);
            var result = Plan.Apply(p, relevant, json, only, ct);
            if (verb == "apply")
            {
                if (!result.changed)
                    throw new Exception(L.T("没有可应用的变更，可能已被锁定。请使用 check 查看明细。",
                                            "No changes to apply. Locks may be in effect. Use check for details."));
                ct.ThrowIfCancellationRequested();
                p.assistantCopy = true;
                p.Save(dest, p.IsBlank() ? null : relevant[p.source], bank);
            }
            if (verb == "stage")
            {
                if (only != "all")
                    throw new Exception(L.T("stage 只发布完整提案，请在镜笺选择采纳范围。",
                                            "stage sends the entire proposal. Choose what to keep in JingJian."));
                dest = Plan.Sidecar(input);
                if (J.Same(path, dest) || p.Paths(true).Any(v => J.Same(v, dest)))
                    throw new Exception(L.T("请用独立方案文件发布阶段。", "Use a separate plan file for stage."));
                if (File.Exists(dest))
                {
                    var prior = J.Read<Dict>(Plan.Read(dest));
                    if (prior.Str("format") != Plan.Format || prior.Str("projectId") != p.projectId)
                        throw new Exception(L.T("同名文件不属于本工程的助手，请先移开。",
                                                "An unrelated file already has this name. Move it first."));
                }
                ct.ThrowIfCancellationRequested();
                J.WriteAtomic(dest, json);
            }
            Console.WriteLine(J.Json(new { output = dest, summary = result, versionPolicy = p.VersionPolicy(),
                                           count = p.clips.Count, duration = p.Total }));
            return 0;
        }
    }
}
