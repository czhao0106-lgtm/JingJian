using System;
using System.Collections.Generic;
using System.IO;
using System.Diagnostics;
using System.Linq;
using System.Threading.Tasks;
using System.Windows.Forms;
using Dict = System.Collections.Generic.Dictionary<string, object>;
namespace JingJian
{
    internal sealed class Storage
    {
        public string projects, output, cache, drafts;
        public int cacheGiB = 8;
        internal static Storage At(string path) => new Storage { projects = Path.Combine(path, "工程"),
                                                                 output = Path.Combine(path, "成片"),
                                                                 cache = Path.Combine(path, "缓存"),
                                                                 drafts = Path.Combine(path, "自动草稿") };
        internal static Storage Default() => At(Entry.Home);
        internal string Get(string field)
        {
            switch (field)
            {
            case "projects":
                return projects;
            case "output":
                return output;
            case "cache":
                return cache;
            case "drafts":
                return drafts;
            }
            throw new Exception("没有这个存放位置。");
        }
        internal static string Check(string dir)
        {
            if (String.IsNullOrWhiteSpace(dir) || !Path.IsPathRooted(dir))
                throw new Exception("请输入完整的本地目录。");
            dir = J.LocalPath(dir.Trim());
            try
            {
                if (!Directory.Exists(Path.GetPathRoot(dir)))
                    throw new IOException("磁盘未连接。");
                Directory.CreateDirectory(dir);
                string probe = Path.Combine(dir, ".jj-write-" + Guid.NewGuid().ToString("N"));
                using (var x = new FileStream(probe, FileMode.CreateNew, FileAccess.Write, FileShare.None, 4096,
                                              FileOptions.DeleteOnClose)) x.WriteByte(1);
                return dir;
            }
            catch (Exception e)
            {
                throw new Exception("目录不可写，请在存储设置里更换位置。\n" + dir + "\n" + e.Message);
            }
        }
        internal Storage Validate()
        {
            cacheGiB = (int)J.Clamp(cacheGiB, 0, 512);
            cache = Check(cache);
            drafts = Check(drafts);
            output = Check(output);
            projects = Check(projects);
            return this;
        }
    }
    internal sealed partial class Studio
    {
        Storage storage;
        string configFile;
        string SelectFolder(string path, string title)
        {
            using (var chooser = new FolderBrowserDialog { Description = title, ShowNewFolderButton = true,
                                                           SelectedPath = Directory.Exists(path) ? path : "" })
            {
                if (chooser.ShowDialog(this) == DialogResult.OK)
                    return J.LocalPath(chooser.SelectedPath);
                return null;
            }
        }
        bool InitStorage()
        {
            configFile = Path.Combine(Entry.Home, "folders.json");
            try
            {
                storage =
                    File.Exists(configFile) ? J.Read<Storage>(File.ReadAllText(configFile, J.Utf8)) : Storage.Default();
                storage.Validate();
            }
            catch (Exception e)
            {
#if QA
                throw new IOException("测试目录不可用", e);
#else
                if (MessageBox.Show(
                        this, e.Message + "\n\n请选择镜笺工作目录，程序会在里面分别存放工程、成片、缓存和草稿。",
                        "请选择存放位置", MessageBoxButtons.OKCancel, MessageBoxIcon.Information) != DialogResult.OK)
                    return false;
                string selected = SelectFolder("", "选择镜笺工作目录");
                if (selected == null)
                    return false;
                storage = Storage.At(selected).Validate();
                J.WriteAtomic(configFile, J.Pretty(J.Json(storage)));
#endif
            }
            dataRoot = Path.Combine(storage.cache, "JingJianData");
            Directory.CreateDirectory(dataRoot);
            _ = Task.Run(() => ScreenBank.Prune(dataRoot, storage.cacheGiB, true));
            draft = Path.Combine(storage.drafts, "draft-" + key + ".jjp");
            recentFile = Path.Combine(dataRoot, "recent.txt");
            session = Path.Combine(dataRoot, "media-" + key);
            Directory.CreateDirectory(session);
            return true;
        }
        object FolderInfo()
        {
            var free = new Dictionary<string, string>();
            foreach (string key in new[] { "projects", "output", "cache", "drafts" })
            {
                try
                {
                    free[key] =
                        ((new DriveInfo(Path.GetPathRoot(storage.Get(key)))).AvailableFreeSpace / (1024d * 1024 * 1024))
                            .ToString("0.0") +
                        " GB 可用";
                }
                catch
                {
                    free[key] = "磁盘不可用";
                }
            }
            return new { folders = storage, free, cacheLive = dataRoot,
                         restart = !J.Same(dataRoot, Path.Combine(storage.cache, "JingJianData")) };
        }
        async Task<object> FolderCmd(Dict q)
        {
            string field = q.Str("field");
            switch (q.Str("action"))
            {
            case "pick": {
                string chosen =
                    SelectFolder(q.Str("path"), field == "all" ? "选择工作目录，在里面分别保存工程、成片、缓存和草稿"
                                                               : "选择存放目录");
                if (chosen == null)
                    return null;
                if (field == "all")
                    return Storage.At(chosen);
                return chosen;
            }
            case "save": {
                Storage next = J.As<Storage>(q.Get("folders")).Validate();
                string nextDraft = Path.Combine(next.drafts, "draft-" + key + ".jjp");
                await saves.WaitAsync();
                try
                {
                    if (!J.Same(nextDraft, draft) && File.Exists(draft))
                        File.Copy(draft, nextDraft, true);
                    J.WriteAtomic(configFile, J.Pretty(J.Json(next)));
                    if (!J.Same(nextDraft, draft))
                        J.Clean(draft);
                    storage = next;
                    draft = nextDraft;
                }
                finally
                {
                    saves.Release();
                }
                return FolderInfo();
            }
            case "show": {
                string target = Storage.Check(storage.Get(field));
                Process.Start(new ProcessStartInfo { FileName = Path.Combine(
                                                         Environment.GetFolderPath(Environment.SpecialFolder.Windows),
                                                         "explorer.exe"),
                                                     Arguments = Proc.Quote(target), UseShellExecute = true });
                return null;
            }
            default:
                return FolderInfo();
            }
        }
    }
}
