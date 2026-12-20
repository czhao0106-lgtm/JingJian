#if QA
using System;
using System.IO;
using System.Linq;
using System.Windows.Forms;
using System.Drawing;
using System.Threading.Tasks;
using Microsoft.Web.WebView2.Core;
namespace JingJian
{
    internal sealed partial class Studio
    {
        string qaDir;
        int qWidth = 1472, qHeight = 910;
        void QASetup(string[] args)
        {
            qaDir = Path.Combine(Entry.Cache, "qa");
            Directory.CreateDirectory(qaDir);
            WindowState = FormWindowState.Normal;
            StartPosition = FormStartPosition.Manual;
            ShowInTaskbar = false;
            Location = new Point(-3400, 25);
            ClientSize = new Size(qWidth, qHeight);
            initial = args.Length > 0 && File.Exists(args[0]) ? Path.GetFullPath(args[0]) : null;
            File.WriteAllText(Path.Combine(qaDir, "window-log.txt"), "boot\n");
        }
        void Log(string x) { File.AppendAllText(Path.Combine(qaDir, "window-log.txt"), x + "\n", J.Utf8); }
        async Task<bool> AwaitTest(string code, int secs = 12)
        {
            DateTime deadline = DateTime.Now.AddSeconds(secs);
            while (DateTime.Now < deadline)
            {
                if (await web.ExecuteScriptAsync("!!(" + code + ")") == "true")
                    return true;
                await Task.Delay(100);
            }
            return false;
        }
        async Task CaptureTest(string name)
        {
            await Task.Delay(180);
            using (var f = File.Create(Path.Combine(qaDir, name + ".png")))
                await web.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, f);
        }
        async Task SimulateDrop(string names)
        {
            string[] files = names.Split('|').Select(n => Path.Combine(qaDir, Path.GetFileName(n))).ToArray();
            if (files.Any(s => !File.Exists(s)))
                throw new Exception("Test fixture missing");
            var data = new { items = new object[0], files, dragOperationsMask = 1 };
            foreach (var type in new[] { "dragEnter", "dragOver", "drop" })
            {
                var value = J.Json(new { type, x = 120, y = 220, data });
                await web.CallDevToolsProtocolMethodAsync("Input.dispatchDragEvent", value);
                await Task.Delay(100);
            }
        }
        async Task RunQA()
        {
            try
            {
                if (!await AwaitTest("typeof appReady!=='undefined'&&appReady", 180))
                {
                    Log("load timeout");
                }
                await AwaitTest("typeof P!=='undefined'&&(!P||video&&video.readyState>=2&&!updateQueue)", 6);
                Log(await web.ExecuteScriptAsync(
                    "JSON.stringify({body:document.body?.innerText?.slice(0,1300),src:location.href,console:window." +
                    "errs,view:[innerWidth,innerHeight],state:typeof " +
                    "P==='undefined'||!P?null:[P.clips.length,video?.videoWidth,video?.readyState,gl?.getError()]})"));
                var control = Path.Combine(qaDir, "test-window.txt");
                if (File.Exists(control))
                    foreach (string raw in File.ReadAllLines(control, J.Utf8))
                    {
                        string line = raw.Trim();
                        if (line.Length == 0 || line.StartsWith("#"))
                            continue;
                        var item = line.Split(new[] { ' ' }, 2);
                        var arg = item.Length == 2 ? item[1] : "";
                        if (item[0] == "drop")
                            await SimulateDrop(arg);
                        else if (item[0] == "capture")
                            await CaptureTest(arg);
                        else if (item[0] == "wait")
                            await Task.Delay(Int32.Parse(arg));
                        else if (item[0] == "until")
                        {
                            if (!await AwaitTest(arg))
                                Log("TIMEOUT " + arg);
                        }
                        else if (item[0] == "size")
                        {
                            var parts = arg.Split('x');
                            ClientSize = new Size(int.Parse(parts[0]), int.Parse(parts[1]));
                            ResizeView();
                            await Task.Delay(300);
                        }
                        else if (item[0] == "js")
                            Log(await web.ExecuteScriptAsync("(()=>{try{return (" + arg +
                                                             ")}catch(e){return 'ERROR '+e.stack}})()"));
                        else if (new[] { "bin", "open", "append", "sound", "replaceSound" }.Contains(item[0]))
                        {
                            var data = await Busy(ct => LoadMedia(new[] { Path.Combine(qaDir, arg) },
                                                                  item[0] == "open" ? "new" : item[0], ct));
                            await web.ExecuteScriptAsync("applyLoad(" + J.Json(data) + ")");
                            await Task.Delay(900);
                        }
                        else if (item[0] == "screen")
                        {
                            string b64 =
                                J.Read<string>(await web.ExecuteScriptAsync("screenEl.toDataURL().split(',')[1]"));
                            if (b64 != null)
                                File.WriteAllBytes(Path.Combine(qaDir, arg + ".png"), Convert.FromBase64String(b64));
                        }
                    }
                else
                    await CaptureTest("app");
                Log(await web.ExecuteScriptAsync("window.errs"));
                Log("finished");
            }
            catch (Exception ex)
            {
                Log(ex.ToString());
            }
            finally
            {
                closing = true;
                DiscardDraft();
                Close();
            }
        }
    }
}
#endif
