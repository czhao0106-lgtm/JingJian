using System;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Dict = System.Collections.Generic.Dictionary<string, object>;

namespace JingJian
{
    internal sealed partial class Studio
    {
        // Only the open project's sidecar is observed. A stage is an invitation, never an edit.
        string ignoredStage;
        object Incoming(string openFile, Dict q)
        {
            if (String.IsNullOrWhiteSpace(openFile) || !openFile.EndsWith(".jjp", StringComparison.OrdinalIgnoreCase))
                return null;
            string file = Plan.Sidecar(openFile);
            var info = new FileInfo(file);
            if (!info.Exists || info.Length > Plan.MaxBytes || (info.Attributes & FileAttributes.ReparsePoint) != 0)
                return null;
            string stamp = info.LastWriteTimeUtc.Ticks + "-" + info.Length;
            string key = file + "|" + stamp + "|" + q.Str("projectId");
            if (q.Str("stamp") == stamp || ignoredStage == key)
                return null;
            Dict plan;
            string text = Plan.Read(file);
            try
            {
                plan = J.Read<Dict>(text);
            }
            catch (Exception e) when (e is ArgumentException || e is InvalidOperationException || e is FormatException)
            {
                ignoredStage = key;
                return null;
            }
            if (plan.Str("format") != Plan.Format || plan.Str("projectId") != q.Str("projectId"))
            {
                ignoredStage = key;
                return null;
            }
            ignoredStage = null;
            return new { stamp, stage = J.Limit(plan.Str("stage", L.T("助手草稿", "Assistant draft")), 48),
                         progress = (int)J.Clamp(plan.Num("progress", 100), 0, 100) };
        }
        string ReadProposal(Dict q)
        {
            if (q.Str("stamp").Length > 0)
            {
                if (projectFile == null)
                    throw new Exception(L.T("请重新打开对应工程。", "Reopen the corresponding project."));
                string path = Plan.Sidecar(projectFile);
                var f = new FileInfo(path);
                if (!f.Exists || (f.Attributes & FileAttributes.ReparsePoint) != 0 ||
                    q.Str("stamp") != f.LastWriteTimeUtc.Ticks + "-" + f.Length)
                    throw new Exception(
                        L.T("阶段已经更新，请查看最新进度。", "A newer stage is available. Check its progress."));
                return Plan.Read(path);
            }
            using (var d = new OpenFileDialog { Title = L.T("打开助手返回的方案", "Open assistant plan"),
                                                Filter = L.T("镜笺助手方案|*.json", "JingJian plan|*.json"),
                                                CheckFileExists = true,
                                                RestoreDirectory = true }) return d.ShowDialog(this) == DialogResult.OK
                ? Plan.Read(d.FileName)
                : null;
        }
        async Task<object> PrepareProposal(Dict q)
        {
            var tab = Table();
            return await Busy(ct => Task.Run<object>(
                                  () =>
                                  {
                                      ct.ThrowIfCancellationRequested();
                                      var p = J.As<Project>(q.Get("project"));
                                      p.BindAll(tab);
                                      var summary = Plan.Apply(p, tab, q.Str("json"), q.Str("only", "all"), ct);
                                      return new { project = p, summary };
                                  },
                                  ct));
        }
        async Task<object> ExportBrief(Dict q)
        {
            var tab = Table();
            string dest;
            using (var d =
                       new SaveFileDialog { Title = L.T("保存本地交接包", "Save local handoff"),
                                            FileName = L.T("镜笺-交接.zip", "JingJian-handoff.zip"),
                                            AddExtension = true, Filter = L.T("交接包|*.zip", "Handoff package|*.zip"),
                                            DefaultExt = ".zip", RestoreDirectory = true,
                                            InitialDirectory = Storage.Check(storage.output), OverwritePrompt = true })
            {
                if (d.ShowDialog(this) != DialogResult.OK)
                    return null;
                dest = J.LocalPath(d.FileName);
            }
            await Busy(ct => Task.Run(
                           () =>
                           {
                               var p = J.As<Project>(q.Get("project"));
                               p.BindAll(tab);
                               Brief.Export(p, tab, q.Str("script"), J.As<string[]>(q.Get("ids")),
                                            J.As<bool>(q.Get("proxies")), dest, Progress, ct);
                               return true;
                           },
                           ct));
            exported.Add(dest);
            return new { path = dest };
        }

        CancellationTokenSource monitorLife = new CancellationTokenSource();
        readonly SemaphoreSlim monitorSlots = new SemaphoreSlim(2, 2);
        void ResetMonitors()
        {
            var old = monitorLife;
            monitorLife = new CancellationTokenSource();
            old.Cancel();
            old.Dispose();
        }
        // A client can release only disposable reverse monitors, never original files
        // or a normal cached proxy. All bookkeeping runs on the UI thread.
        readonly System.Collections.Generic.HashSet<string> reverseTags = new System.Collections.Generic.HashSet<string>();
        void ReleaseReverse(string tag)
        {
            if (!reverseTags.Remove(tag))
                return;
            string folder = Path.Combine(session, tag);
            J.Clean(Path.Combine(folder, "monitor.mp4"));
            J.Clean(Path.Combine(folder, "monitor.m4a"));
            try { Directory.Delete(folder, false); } catch (Exception) { }
        }
        async Task<object> ReverseMonitor(Dict q)
        {
            if (!assets.TryGetValue(q.Str("path"), out var a))
                throw new Exception(L.T("请先导入要倒放的素材。", "Import the source before reversing it."));
            double start = q.Num("start", -1), end = q.Num("end", -1);
            bool audioOnly = J.As<bool>(q.Get("audioOnly"));
            using (var source = CancellationTokenSource.CreateLinkedTokenSource(life.Token, monitorLife.Token))
            {
                var ct = source.Token;
                await monitorSlots.WaitAsync(ct);
                string tag = Guid.NewGuid().ToString("N");
                reverseTags.Add(tag);
                try
                {
                    string folder = Path.Combine(session, tag);
                    string file = await Task.Run(() =>
                    {
                        var info = new FileInfo(a.meta.path);
                        if (a.meta.bytes != info.Length || a.stamp != info.LastWriteTimeUtc.Ticks)
                            throw new Exception(L.T("原素材已变化，请重新打开工程。",
                                                    "The source changed. Reopen the project."));
                        Directory.CreateDirectory(folder);
                        return Media.ReverseProxy(a.meta, folder, start, end, audioOnly, ct);
                    }, ct);
                    ct.ThrowIfCancellationRequested();
                    return new { tag, url = "https://" + MediaHost + "/" + tag + "/" + Path.GetFileName(file) };
                }
                catch
                {
                    ReleaseReverse(tag);
                    throw;
                }
                finally
                {
                    monitorSlots.Release();
                }
            }
        }
        async Task<object> MonitorFile(string path, bool posterOnly = false)
        {
            if (String.IsNullOrWhiteSpace(path) || !assets.ContainsKey(path))
                throw new Exception(L.T("无法准备未导入的素材。", "Import media before preparing a preview."));
            using (var source = CancellationTokenSource.CreateLinkedTokenSource(life.Token, monitorLife.Token))
            {
                var ct = source.Token;
                await monitorSlots.WaitAsync(ct);
                try
                {
                    ct.ThrowIfCancellationRequested();
                    var a = assets[path];
                    if (a.meta.bytes != new FileInfo(path).Length || a.stamp != File.GetLastWriteTimeUtc(path).Ticks)
                        throw new Exception(
                            L.T("原素材已变化，请重新打开工程。", "The source changed. Reopen the project."));
                    if (posterOnly)
                    {
                        string strip = await Task.Run(() => ScreenBank.Poster(dataRoot, a.meta, ct), ct);
                        ct.ThrowIfCancellationRequested();
                        if (a.url == null && strip.Length != 0)
                            a.timeline = new { strip, count = 1, wave = new int[0] };
                        return strip;
                    }
                    return await Prepare(path, 0, 1, ct, false, true);
                }
                finally
                {
                    monitorSlots.Release();
                }
            }
        }
    }
}
