using System;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Globalization;
using System.Windows.Forms;
using System.Drawing;
using System.Threading;
using System.Threading.Tasks;
using System.Collections.Generic;
using System.Diagnostics;
using Microsoft.Web.WebView2.Core;
using Dict = System.Collections.Generic.Dictionary<string, object>;

[assembly:AssemblyTitle("镜笺 · JingJian")]
[assembly:AssemblyDescription("AI 调色与可编辑工程 · AI-assisted color grading")]
[assembly:AssemblyProduct("镜笺")]
[assembly:AssemblyVersion("2.1.0.0")]
namespace JingJian
{
    internal static class Entry
    {
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
        static extern bool SetDllDirectory(string path);
        [DllImport("user32.dll")]
        static extern bool SetProcessDpiAwarenessContext(IntPtr context);
        // A moved copy starts in its own workspace. The binary contains no projects.
        static string ChooseRoot()
        {
            string folder = Path.GetDirectoryName(Application.ExecutablePath);
#if QA
            return Path.Combine(folder, "test-data");
#else
            var pref = Environment.GetEnvironmentVariable("JINGJIAN_HOME");
            if (!String.IsNullOrWhiteSpace(pref) && Path.IsPathRooted(pref))
                return J.LocalPath(pref);
            if (File.Exists(Path.Combine(folder, "installed.flag")))
                return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                                    "JingJian");
            string local = Path.Combine(folder, "JingJianData");
            if (Directory.Exists(local))
                return local;
            // A managed installation can separate its work tree from its release files.
            var parent = Directory.GetParent(folder);
            for (int i = 0; i < 2 && parent != null; i++, parent = parent.Parent)
            {
                var dir = Path.Combine(parent.FullName, "work", "JingJianData");
                if (File.Exists(Path.Combine(dir, "folders.json")))
                    return dir;
            }
            try
            {
                Directory.CreateDirectory(local);
                return local;
            }
            catch (UnauthorizedAccessException)
            {
                using (var choose = new FolderBrowserDialog { Description = L.T("选择存放镜笺数据的工作目录",
                                                                                "Choose a folder for JingJian data"),
                                                              ShowNewFolderButton = true })
                {
                    if (choose.ShowDialog() != DialogResult.OK)
                        throw new OperationCanceledException();
                    return Path.Combine(choose.SelectedPath, "JingJianData");
                }
            }
#endif
        }
        static string root;
        public static string Home => root ?? (root = ChooseRoot());
        public static string Cache => Home;
        public static string Engine =>
            Path.Combine(Home, "runtime", typeof(Entry).Module.ModuleVersionId.ToString("N").Substring(0, 12));
        internal static string CliPath()
        {
            string bundled = Path.Combine(Engine, "jingjian-cli.exe");
            string stable = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "engine", "jingjian-cli.exe");
            try
            {
                if (File.Exists(stable) && new FileInfo(stable).Length == new FileInfo(bundled).Length &&
                    File.ReadAllBytes(stable).SequenceEqual(File.ReadAllBytes(bundled)))
                    return stable;
            }
            catch (IOException)
            {
            }
            return bundled;
        }
        static void Unpack(string engine)
        {
            Directory.CreateDirectory(engine);
            var a = Assembly.GetExecutingAssembly();
            foreach (string name in a.GetManifestResourceNames().Where(
                         x => x.StartsWith("bin.", StringComparison.Ordinal)))
            {
                string file = Path.Combine(engine, name.Substring(4));
                using (var input = a.GetManifestResourceStream(name)) using (var buf = new MemoryStream())
                {
                    input.CopyTo(buf);
                    var raw = buf.ToArray();
                    if (!File.Exists(file))
                    {
                        string temp = J.TempFor(file);
                        try
                        {
                            File.WriteAllBytes(temp, raw);
                            try
                            {
                                File.Move(temp, file);
                            }
                            catch (IOException) when (File.Exists(file))
                            {
                            }
                        }
                        finally
                        {
                            J.Clean(temp);
                        }
                    }
                    if ((File.GetAttributes(file) & FileAttributes.ReparsePoint) != 0 ||
                        new FileInfo(file).Length != raw.Length || !File.ReadAllBytes(file).SequenceEqual(raw))
                        throw new IOException(L.T("运行组件校验失败。请退出所有镜笺窗口，将此目录改名后重新启动。\n",
                                                  "Runtime verification failed. Close all JingJian windows, rename " +
                                                      "this folder and restart.\n") +
                                              engine);
                }
            }
        }
        [STAThread]
        public static void Main(string[] args)
        {
            try
            {
                CultureInfo.DefaultThreadCurrentCulture = CultureInfo.InvariantCulture;
                CultureInfo.CurrentCulture = CultureInfo.InvariantCulture;
                L.Load(Home);
                string engine = Engine;
                Unpack(engine);
                SetDllDirectory(engine);
                AppDomain.CurrentDomain.AssemblyResolve += (s, e) =>
                {
                    if (new AssemblyName(e.Name).Name == "Microsoft.Web.WebView2.Core")
                        return Assembly.LoadFrom(Path.Combine(engine, "Microsoft.Web.WebView2.Core.dll"));
                    return null;
                };
                try
                {
                    SetProcessDpiAwarenessContext(new IntPtr(-4));
                }
                catch
                {
                }
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
                Application.ThreadException += (s, e) => Fail(e.Exception);
                App(args);
            }
            catch (OperationCanceledException)
            {
            }
            catch (Exception ex)
            {
                Fail(ex);
            }
        }
        internal static void Fail(Exception ex)
        {
#if QA
            try
            {
                File.WriteAllText(Path.Combine(Cache, "qa", "qa-error.txt"), ex.ToString());
            }
            catch
            {
            }
            Environment.Exit(2);
#else
            MessageBox.Show(L.T("镜笺无法完成此操作。\n", "JingJian could not finish this operation.\n") + ex.Message +
                                L.T("\n\n请检查工作目录写入权限，并确认本机有 WebView2 和 FFmpeg。",
                                    "\n\nCheck write access to the working folder and make sure WebView2 and FFmpeg " +
                                        "are installed."),
                            L.T("镜笺", "JingJian"), MessageBoxButtons.OK, MessageBoxIcon.Warning);
#endif
        }
        [MethodImpl(MethodImplOptions.NoInlining)]
        static void App(string[] args) { Application.Run(new Studio(args)); }
    }
    internal sealed class Asset
    {
        public Clip meta;
        public string url;
        public object timeline;
        internal long stamp;
    }
    internal sealed partial class Studio : Form
    {
        const string Origin = "https://editor.jingjian.invalid/", MediaHost = "media.jingjian.invalid";
        string dataRoot;
        readonly string key = Guid.NewGuid().ToString("N");
        string draft, session, initial, projectFile, recentFile;
        readonly Dictionary<string, Asset> assets = new Dictionary<string, Asset>(StringComparer.OrdinalIgnoreCase);
        readonly HashSet<string> exported = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        LutBank bank = new LutBank();
        CoreWebView2Controller controller;
        CoreWebView2 web;
        CoreWebView2Environment env;
        volatile bool dirty, closing;
        bool opened, closePending;
        DateTime projectStamp;
        CancellationTokenSource job;
        readonly CancellationTokenSource life = new CancellationTokenSource();
        [DllImport("user32.dll")]
        static extern uint GetDpiForWindow(IntPtr h);
        [DllImport("dwmapi.dll")]
        static extern int DwmSetWindowAttribute(IntPtr handle, int attribute, ref int value, int size);
        public Studio(string[] args)
        {
            Text = L.T("镜笺   ·   调色与剪辑", "JingJian   ·   Color grading & editing");
            BackColor = Color.FromArgb(22, 23, 25);
            AutoScaleMode = AutoScaleMode.None;
            StartPosition = FormStartPosition.CenterScreen;
            var area = Screen.PrimaryScreen.WorkingArea;
            Size = new Size(Math.Min(area.Width, 1560), Math.Min(area.Height, 1000));
            MinimumSize = new Size(Math.Min(960, area.Width), Math.Min(610, area.Height));
            WindowState = FormWindowState.Maximized;
            try
            {
                Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            }
            catch
            {
            }
            initial = args.FirstOrDefault(a => File.Exists(a));
#if QA
            QASetup(args);
#endif
            if (!InitStorage())
            {
                Shown += (s, e) => Close();
                return;
            }
            Shown += async (s, e) =>
            {
                try
                {
                    await Start();
                }
                catch (Exception ex)
                {
                    Entry.Fail(ex);
                    closing = true;
                    Close();
                }
            };
            Resize += (s, e) => ResizeView();
            LocationChanged += (s, e) => controller?.NotifyParentWindowPositionChanged();
            FormClosing += BeforeClose;
            FormClosed += (s, e) =>
            {
                closing = true;
                job?.Cancel();
                life.Cancel();
                try
                {
                    controller?.Close();
                }
                catch
                {
                }
                RemoveCache(session);
            };
            Activated += (s, e) => CheckExternal();
        }
        void CheckExternal()
        {
            if (!opened || String.IsNullOrEmpty(projectFile) || !File.Exists(projectFile))
                return;
            var ts = File.GetLastWriteTimeUtc(projectFile);
            if (ts != projectStamp)
            {
                Send(new { evt = "external" });
            }
        }
        void BeforeClose(object s, FormClosingEventArgs e)
        {
            if (closing)
                return;
            if (job != null)
            {
                if (MessageBox.Show(
                        this, L.T("有任务正在进行，取消任务并退出吗？", "Cancel the current task and quit?"),
                        L.T("镜笺", "JingJian"), MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes)
                {
                    e.Cancel = true;
                    return;
                }
                job.Cancel();
            }
            if (dirty && web != null)
            {
                var result =
                    MessageBox.Show(this, L.T("要保存这次改动再退出吗？", "Save changes before quitting?"),
                                    L.T("镜笺", "JingJian"), MessageBoxButtons.YesNoCancel, MessageBoxIcon.Question);
                if (result == DialogResult.Cancel)
                {
                    e.Cancel = true;
                    return;
                }
                if (result == DialogResult.Yes)
                {
                    e.Cancel = true;
                    closePending = true;
                    Send(new { evt = "closeSave" });
                    return;
                }
            }
            closing = true;
            DiscardDraft();
        }
        static void RemoveCache(string path)
        {
            try
            {
                DirectoryInfo root = new DirectoryInfo(path);
                if (!root.Exists || root.Name.Length != 38 || !root.Name.StartsWith("media-") ||
                    !Guid.TryParseExact(root.Name.Substring(6), "N", out _))
                    return;
                if ((root.Attributes & FileAttributes.ReparsePoint) != 0)
                    return;
                foreach (var sub in root.GetDirectories())
                {
                    if ((sub.Attributes & FileAttributes.ReparsePoint) != 0 ||
                        !Guid.TryParseExact(sub.Name, "N", out _))
                        continue;
                    foreach (string name in new[] { "monitor.mp4", "monitor.m4a" })
                        J.Clean(Path.Combine(sub.FullName, name));
                    try
                    {
                        sub.Delete(false);
                    }
                    catch
                    {
                    }
                }
                root.Delete(false);
            }
            catch
            {
            }
        }
        async Task Start()
        {
            int one = 1;
            try
            {
                DwmSetWindowAttribute(Handle, 20, ref one, 4);
            }
            catch
            {
            }
            var options = new CoreWebView2EnvironmentOptions();
            options.AdditionalBrowserArguments =
                "--autoplay-policy=no-user-gesture-required --disable-background-networking --no-first-run";
#if QA
            options.AdditionalBrowserArguments +=
                " --disable-renderer-backgrounding --disable-background-timer-throttling " +
                "--disable-features=CalculateNativeWinOcclusion";
#endif
            options.Language = "zh-CN";
#if QA
            string profile = Path.Combine(dataRoot, "Studio-QA");
#else
            string profile = Path.Combine(dataRoot, "Studio-Editor");
#endif
            try
            {
                env = await CoreWebView2Environment.CreateAsync(null, profile, options);
                controller = await env.CreateCoreWebView2ControllerAsync(Handle);
            }
            catch (COMException err) when (err.ErrorCode == unchecked((int)0x8007139F))
            {
                env = await CoreWebView2Environment.CreateAsync(null, profile + "-fallback", options);
                controller = await env.CreateCoreWebView2ControllerAsync(Handle);
            }
            controller.ShouldDetectMonitorScaleChanges = false;
            controller.DefaultBackgroundColor = BackColor;
            controller.AllowExternalDrop = true;
            web = controller.CoreWebView2;
            web.Settings.AreDefaultContextMenusEnabled = false;
            web.Settings.AreDevToolsEnabled = false;
            web.Settings.AreBrowserAcceleratorKeysEnabled = false;
            web.Settings.IsStatusBarEnabled = false;
            web.Settings.IsZoomControlEnabled = false;
            web.Settings.IsWebMessageEnabled = true;
            web.Settings.AreHostObjectsAllowed = false;
            web.Settings.IsPinchZoomEnabled = false;
            web.Settings.IsBuiltInErrorPageEnabled = false;
            web.Settings.IsGeneralAutofillEnabled = false;
            web.Settings.IsPasswordAutosaveEnabled = false;
            web.Settings.IsSwipeNavigationEnabled = false;
            web.SetVirtualHostNameToFolderMapping(MediaHost, session, CoreWebView2HostResourceAccessKind.Allow);
            web.NavigationCompleted += (s, e) => ResizeView();
            web.NavigationStarting += (s, e) =>
            {
                if (e.Uri != Origin)
                    e.Cancel = true;
            };
            web.NewWindowRequested += (s, e) =>
            { e.Handled = true; };
            web.PermissionRequested += (s, e) => e.State = CoreWebView2PermissionState.Deny;
            web.DownloadStarting += (s, e) => e.Cancel = true;
            web.AddWebResourceRequestedFilter(Origin + "*", CoreWebView2WebResourceContext.All,
                                              CoreWebView2WebResourceRequestSourceKinds.All);
            web.WebResourceRequested += (s, e) =>
            {
                var url = new Uri(e.Request.Uri);
                string file = url.AbsolutePath.Substring(1);
                if (file.Length == 0)
                    file = "index.html";
                var content = Assembly.GetExecutingAssembly().GetManifestResourceStream("ui." + file);
                if (content == null)
                {
                    e.Response = env.CreateWebResourceResponse(null, 404, "Not Found", "");
                    return;
                }
                string mime = file.EndsWith(".js")    ? "text/javascript"
                              : file.EndsWith(".css") ? "text/css"
                              : file.EndsWith(".png") ? "image/png"
                                                      : "text/html";
                var bytes = new MemoryStream();
                using (content) content.CopyTo(bytes);
                bytes.Position = 0;
                e.Response = env.CreateWebResourceResponse(
                    bytes, 200, "OK",
                    "Content-Type: " + mime +
                        "; charset=utf-8\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff");
            };
            web.WebMessageReceived += OnMessage;
            web.ProcessFailed += (s, e) =>
            {
                if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited)
                    web.Reload();
            };
#if QA
            await web.AddScriptToExecuteOnDocumentCreatedAsync(
                "window.errs=[];window.addEventListener('error',e=>errs.push([e.message,e.filename,e.lineno,e.colno," +
                "e.error?.stack]));window.addEventListener('unhandledrejection',e=>errs.push('reject " +
                "'+e.reason));let origError=console.error;console.error=(...args)=>{errs.push('console " +
                "'+args.map(a=>a?.stack||String(a)).join(' '));origError(...args)}");
#endif
            ResizeView();
            controller.IsVisible = true;
            web.Navigate(Origin);
#if QA
            await RunQA();
#endif
        }
        void ResizeView()
        {
            if (controller == null || WindowState == FormWindowState.Minimized || IsDisposed)
                return;
            controller.Bounds = ClientRectangle;
            double dpi = Math.Max(1, GetDpiForWindow(Handle) / 96d);
            double comfortable = Math.Floor(Math.Min(ClientSize.Width / 1280d, ClientSize.Height / 760d) * 4) / 4.0;
            double small = Math.Min(1d, Math.Min(ClientSize.Width / 1070d, ClientSize.Height / 650d));
            double scale = Math.Min(dpi, Math.Max(small, comfortable));
            controller.RasterizationScale = Math.Max(.7, scale);
            controller.ZoomFactor = 1;
        }
        void Send(object payload)
        {
            if (closing || web == null || IsDisposed || !IsHandleCreated)
                return;
            if (InvokeRequired)
            {
                try
                {
                    BeginInvoke((Action)(() => Send(payload)));
                }
                catch
                {
                }
                return;
            }
            try
            {
                web.PostWebMessageAsJson(J.Json(payload));
            }
            catch (Exception ex)
            {
                if (!closing)
                    Debug.WriteLine(ex.Message);
            }
        }
        void Progress(double fraction, string text) => Send(new { evt = "progress", value = fraction, text });
        async Task<T> Busy<T>(Func<CancellationToken, Task<T>> body)
        {
            if (job != null)
                throw new Exception(L.T("还有一项任务未完成。", "Another task is still running."));
            job = CancellationTokenSource.CreateLinkedTokenSource(life.Token);
            try
            {
                return await body(job.Token);
            }
            finally
            {
                job.Dispose();
                job = null;
            }
        }
        async void OnMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            int id = 0;
            try
            {
                if (e.Source != Origin || closing)
                    return;
                string raw = e.WebMessageAsJson;
                var q = raw.Length > 64000 ? await Task.Run(() => J.Read<Dict>(raw)) : J.Read<Dict>(raw);
                id = (int)q.Num("id");
                string action = q.Str("cmd");
                string[] drop = action == "drop" && e.AdditionalObjects != null
                                    ? e.AdditionalObjects.OfType<CoreWebView2File>().Select(f => f.Path).ToArray()
                                    : null;
                object result = await InvokeRequest(q, action, drop);
                if (id > 0)
                {
                    if (action == "choose" || action == "drop" || action == "init" || action == "preparePlan" ||
                        action == "monitor" || action == "previewItems" || action == "stepPreview" || action == "proof")
                    {
                        string response = await Task.Run(() => J.Json(new { id, result }));
                        if (!closing && web != null)
                            web.PostWebMessageAsJson(response);
                    }
                    else
                        Send(new { id, result });
                }
            }
            catch (OperationCanceledException)
            {
                Send(new { id, cancelled = true });
            }
            catch (Exception ex)
            {
                Send(new { id, error = J.Limit(ex.GetBaseException().Message, 1700) });
            }
        }
        async Task<object> InvokeRequest(Dict q, string action, string[] drop)
        {
            switch (action)
            {
            case "language": {
                L.Save(Entry.Home, q.Str("value"));
                string title = J.Limit(q.Str("title"), 80);
                Text = String.IsNullOrEmpty(title)
                           ? L.T("镜笺   ·   调色与剪辑", "JingJian   ·   Color grading & editing")
                           : L.T("镜笺    ·    ", "JingJian    ·    ") + title;
                return L.Code;
            }
            case "init": {
                var recover = LatestDraft();
                string first = initial;
                initial = null;
                object openedData = null;
                string initialError = null;
                if (first != null)
                    try
                    {
                        openedData = await Busy(ct => LoadMedia(new[] { first }, "new", ct));
                    }
                    catch (OperationCanceledException)
                    {
                    }
                    catch (Exception e)
                    {
                        initialError = e.Message;
                    }
                opened = true;
                return new { opened = openedData,       language = L.Code,          initialError,
                             cliPath = Entry.CliPath(), formats = ExportFormat.All, draft = recover != null,
                             recent = Recent(),         defaults = new State() };
            }
            case "createProject":
                return await Busy(ct => NewDocument(q, ct));
            case "home": {
                if (job != null)
                    throw new Exception(L.T("请等待当前操作完成。", "Wait for the current task to finish."));
                DiscardDraft();
                dirty = false;
                projectFile = null;
                bank = new LutBank();
                ResetMonitors();
                assets.Clear();
                Text = L.T("镜笺   ·   调色与剪辑", "JingJian   ·   Color grading & editing");
                return new { recent = Recent(), draft = LatestDraft() != null };
            }
            case "removeRecent": {
                string target = q.Str("path");
                J.WriteAtomic(recentFile, string.Join("\n", Recent().Where(s => !J.Same(s, target))));
                return Recent();
            }
            case "previewItems": {
                var requested = J.As<string[]>(q.Get("paths")) ?? new string[0];
                if (requested.Length == 0 || requested.Any(s => !assets.ContainsKey(s)))
                    throw new Exception(L.T("请重新选择素材。", "Select the media again."));
                return await Busy(async ct =>
                                  {
                                      var result = new List<Asset>();
                                      for (int i = 0; i < requested.Length; i++)
                                          result.Add(await Prepare(requested[i], i, requested.Length, ct));
                                      return (object)result;
                                  });
            }
            case "incoming": {
                // File metadata and parsing can stall on slow drives. Keep the window responsive.
                string openFile = projectFile;
                return await Task.Run(() => Incoming(openFile, q));
            }
            case "readPlan":
                return ReadProposal(q);
            case "preparePlan":
                return await PrepareProposal(q);
            case "pack":
                return await ExportBrief(q);
            case "poster":
                return await MonitorFile(q.Str("path"), true);
            case "monitor":
                return await MonitorFile(q.Str("path"));
            case "reverseMonitor":
                return await ReverseMonitor(q);
            case "releaseReverse":
                ReleaseReverse(q.Str("tag"));
                return null;
            case "cancelMonitor":
                ResetMonitors();
                return true;
            case "folders":
                return await FolderCmd(q);
            case "dirty":
                dirty = J.As<bool>(q.Get("value"));
                return null;
            case "cancel":
                job?.Cancel();
                return null;
            case "closeCancelled":
                closePending = false;
                return null;
            case "choose":
            case "drop": {
                string mode = q.Str("mode", "new");
                string[] paths;
                if (action == "drop")
                    paths = drop;
                else if (mode == "recover")
                    paths = new[] { LatestDraft() };
                else if (mode == "reload")
                    paths = new[] { projectFile };
                else if (mode == "recent")
                    paths = new[] { Recent().ElementAtOrDefault((int)q.Num("index")) };
                else if (mode == "folder")
                {
                    string folder =
                        SelectFolder("", L.T("导入文件夹中的视频和声音", "Import video and audio from a folder"));
                    if (folder == null)
                        return null;
                    paths = Directory.EnumerateFiles(folder)
                                .Where(Clip.Supported)
                                .Take(201)
                                .OrderBy(f => f, StringComparer.CurrentCultureIgnoreCase)
                                .ToArray();
                    if (paths.Length == 0)
                        throw new Exception(
                            L.T("此文件夹中没有可用的视频或声音。", "This folder contains no usable video or audio."));
                    mode = "bin";
                }
                else
                    paths = Choose(mode);
                if (action == "drop" && paths != null && paths.Any(Directory.Exists))
                {
                    paths = paths
                                .SelectMany(f => Directory.Exists(f)
                                                     ? Directory.EnumerateFiles(f)
                                                           .Where(Clip.Supported)
                                                           .Take(201)
                                                           .OrderBy(v => v, StringComparer.CurrentCultureIgnoreCase)
                                                           .AsEnumerable()
                                                     : new[] { f })
                                .ToArray();
                    if (paths.Length == 0)
                        throw new Exception(
                            L.T("文件夹中没有支持的视频或声音。", "This folder contains no supported video or audio."));
                }
                if (paths == null || paths.Length == 0 || String.IsNullOrEmpty(paths[0]))
                    return null;
                var references = J.As<string[]>(q.Get("refs")) ?? new string[0];
                if (references.Length > 0 && references.Concat(paths.Select(J.LocalPath))
                                                     .Distinct(StringComparer.OrdinalIgnoreCase)
                                                     .Take(Project.MaxSources + 1)
                                                     .Count() > Project.MaxSources)
                    throw new Exception(
                        L.T("此次导入未开始。工程还可以加入 ", "Import skipped. This project has room for ") +
                        Math.Max(0, Project.MaxSources - references.Length) +
                        L.T(" 个不同素材，含版本最多 500 个。", " more files. The limit is 500 including versions."));
                bool fromHome = mode == "bin" && q.Get("fromHome") is bool fresh && fresh;
                if (fromHome && (dirty || projectFile != null))
                    throw new Exception(L.T("请先返回首页。", "Return to the home screen first."));
                return await Busy(ct => LoadMedia(paths, mode, ct, fromHome));
            }
            case "preset": {
                var paths = Choose("preset");
                if (paths == null)
                    return null;
                return await Task.Run<object>(() =>
                                              {
                                                  var p = Project.Load(paths[0]);
                                                  p.state.grade.Fix();
                                                  bank.Load(p);
                                                  return new { grade = p.state.grade, regions = p.state.regions,
                                                               luts = bank.Names() };
                                              });
            }
            case "lut": {
                string[] paths = Choose("lut");
                if (paths == null)
                    return null;
                string id = await Task.Run(() => bank.Add(paths[0]));
                return new { id, luts = bank.Names() };
            }
            case "grid": {
                var g = J.As<Grade>(q.Get("grade"));
                var selectedBank = bank;
                int n = q.Num("quality") == 65 ? 65 : 33;
                return await Task.Run<object>(() => new { n, data = new ColorPipe(g, selectedBank).Preview(n) });
            }
            case "mask": {
                var r = J.As<Region>(q.Get("region"));
                int w = (int)q.Num("w"), h = (int)q.Num("h");
                return await Task.Run<object>(
                    () => new { w, h, data = Convert.ToBase64String(PixelEngine.Coverage(r, w, h)) });
            }
            case "analyze": {
                var c = assets[q.Str("path")].meta;
                return await Busy(ct =>
                                      Task.Run(() => Media.Analyze(c, J.Clamp(q.Num("start"), 0, c.duration),
                                                                   J.Clamp(q.Num("end"), 0, c.duration), ct, Progress),
                                               ct));
            }
            case "previewFix": {
                var a = assets[q.Str("path")];
                return await Busy(ct => Task.Run<object>(
                                      () =>
                                      {
                                          string name = Guid.NewGuid().ToString("N");
                                          string folder = Path.Combine(session, name);
                                          Directory.CreateDirectory(folder);
                                          string file = Media.Proxy(a.meta, folder, Progress, ct, true);
                                          a.url = "https://" + MediaHost + "/" + name + "/" + Path.GetFileName(file);
                                          return a.url;
                                      },
                                      ct));
            }
            case "stepPreview": {
                var preview = J.As<Project>(q.Get("project"));
                var tab = Table();
                preview.BindAll(tab);
                var media = tab[preview.source];
                var selectedBank = bank;
                return await Task.Run<object>(
                    () =>
                    {
                        using (var pair = new Stills(media, preview, selectedBank, life.Token, 1100, true))
                        {
                            return new { graded = Report.Preview(pair.after, 1100),
                                         raw = Report.Preview(pair.before, 1100) };
                        }
                    });
            }
            case "draft":
            case "output":
            case "sheetPreview":
            case "proof":
                return await Output(q, action);
            case "copy": {
                string text = q.Str("text");
                if (text.Length > 48000)
                    throw new Exception(L.T("交接文字过长，请缩短脚本或减少选择的素材。",
                                            "Handoff text is too long. Shorten the script or select fewer files."));
                if (text.Length != 0)
                    Clipboard.SetText(text);
                return true;
            }
            case "show": {
                var target = q.Str("path");
                if ((exported.Contains(target) || J.Same(target, projectFile)) && File.Exists(target))
                    Process.Start(new ProcessStartInfo {
                        FileName =
                            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), "explorer.exe"),
                        Arguments = "/select," + Proc.Quote(target), UseShellExecute = true
                    });
                return null;
            }
            }
            throw new Exception(L.T("无法识别该操作。", "Unknown operation."));
        }
    }
}
