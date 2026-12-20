using System;
using System.IO;
using System.Linq;
using System.Drawing;
using System.Text;
using System.Reflection;
using System.Security.Cryptography;
using System.Collections.Generic;
using System.Windows.Forms;

[assembly:AssemblyTitle("镜笺 · 安装与更新")]
[assembly:AssemblyVersion("2.1.0.0")]
namespace JingJian.Setup
{
    // A managed folder contains only the exact files installed by this program.
    // Projects, caches, FFmpeg and preferences always live outside these folders.
    internal sealed class Component
    {
        public readonly string Source, Target, Previous;
        public readonly string[] Files;
        const string Receipt = "installed.flag";
        const string Format = "JingJian/managed-1";
        static readonly UTF8Encoding Utf8 = new UTF8Encoding(false);
        public Component(string source, string target, string previous, params string[] files)
        {
            Source = source;
            Target = target;
            Previous = previous;
            Files = files;
        }
        static string Digest(string file)
        {
            using (var sha = SHA256.Create()) using (var stream = File.OpenRead(file)) return BitConverter
                .ToString(sha.ComputeHash(stream))
                .Replace("-", "");
        }
        static void NoLink(string path)
        {
            if ((File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0)
                throw new IOException("为避免误改链接目录，已停止操作。\n" + path);
        }
        IEnumerable<string> Contents(string path, string prefix = "")
        {
            NoLink(path);
            foreach (string file in Directory.GetFiles(path))
            {
                NoLink(file);
                yield return prefix + Path.GetFileName(file);
            }
            foreach (string dir in Directory.GetDirectories(path))
            {
                string child = prefix + Path.GetFileName(dir) + "/";
                if (!Files.Any(n => n.StartsWith(child, StringComparison.Ordinal)))
                    throw new IOException("发现未受管理的子目录，已停止。" + dir);
                foreach (string name in Contents(dir, child))
                    yield return name;
            }
        }
        public bool Owned(string dir)
        {
            if (!Directory.Exists(dir))
                return false;
            NoLink(dir);
            string marker = Path.Combine(dir, Receipt);
            if (!File.Exists(marker))
                return false;
            NoLink(marker);
            if (new FileInfo(marker).Length > 65536)
                return false;
            var proof = File.ReadAllLines(marker, Utf8);
            if (proof.Length < 2 || proof[0] != Format)
                return false;
            var files = new HashSet<string>(Contents(dir).Where(n => n != Receipt), StringComparer.Ordinal);
            foreach (var line in proof.Skip(1))
            {
                var fields = line.Split('\t');
                if (fields.Length != 2 || !Files.Contains(fields[0]) || !files.Remove(fields[0]) ||
                    Digest(Path.Combine(dir, fields[0])) != fields[1])
                    return false;
            }
            return files.Count == 0;
        }
        public void Check(string path)
        {
            if (File.Exists(path) || Directory.Exists(path) && !Owned(path))
                throw new IOException("目录不属于安装器或含有本地修改，已保留原样。请先备份并移开此目录。\n" + path);
        }
        // A customized skill must not prevent an independent app update.
        public bool CanManage(out bool installed)
        {
            installed = false;
            try
            {
                Check(Target);
                Check(Previous);
                installed = Directory.Exists(Target);
                return true;
            }
            catch (Exception e)
                when (e is IOException || e is UnauthorizedAccessException || e is System.Security.SecurityException)
            {
                return false;
            }
        }
        public string Prepare()
        {
            Check(Target);
            Check(Previous);
            var tmp = Previous + ".staging-" + Guid.NewGuid().ToString("N");
            string Origin(string file) =>
                Path.Combine(file == "LICENSE" || file == "THIRD_PARTY_NOTICES.md" || file.StartsWith("licenses/")
                                 ? Path.GetDirectoryName(Source)
                                 : Source,
                             file);
            Directory.CreateDirectory(Path.GetDirectoryName(Target));
            var proof = new List<string> { Format };
            foreach (var file in Files)
            {
                var origin = Origin(file);
                if (!File.Exists(origin))
                    throw new FileNotFoundException("安装包不完整，请解压整个 ZIP 后运行 Setup.exe。\n" + file);
                NoLink(origin);
            }
            var created = new List<string>();
            try
            {
                foreach (var file in Files)
                {
                    var origin = Origin(file);
                    string path = Path.Combine(tmp, file);
                    Directory.CreateDirectory(Path.GetDirectoryName(path));
                    File.Copy(origin, path);
                    created.Add(path);
                    var digest = Digest(path);
                    if (digest != Digest(origin))
                        throw new IOException("文件复制校验失败。" + file);
                    proof.Add(file + "\t" + digest);
                }
                string receipt = Path.Combine(tmp, Receipt);
                File.WriteAllLines(receipt, proof, Utf8);
                created.Add(receipt);
                if (!Owned(tmp))
                    throw new IOException("安装副本校验失败。");
                return tmp;
            }
            catch
            {
                foreach (string path in created)
                    if (File.Exists(path))
                        File.Delete(path);
                foreach (string dir in created.Select(Path.GetDirectoryName)
                             .Distinct()
                             .OrderByDescending(s => s.Length))
                    if (Directory.Exists(dir) && !Directory.EnumerateFileSystemEntries(dir).Any())
                        Directory.Delete(dir);
                throw;
            }
        }
        public void RemoveManaged(string dir)
        {
            if (!Directory.Exists(dir))
                return;
            Check(dir);
            foreach (var name in Files)
            {
                string file = Path.Combine(dir, name);
                if (File.Exists(file))
                    File.Delete(file);
            }
            File.Delete(Path.Combine(dir, Receipt));
            foreach (var folder in Files.Select(n => Path.GetDirectoryName(Path.Combine(dir, n)))
                         .Where(n => n != dir)
                         .Distinct()
                         .OrderByDescending(n => n.Length))
                if (Directory.Exists(folder) && !Directory.EnumerateFileSystemEntries(folder).Any())
                    Directory.Delete(folder);
            if (!Directory.EnumerateFileSystemEntries(dir).Any())
                Directory.Delete(dir);
        }
    }

    internal sealed class Deployment
    {
        public readonly Component App, Skill;
        public readonly string Data;
        public Deployment(string release, string local, string profile)
        {
            if (!Path.IsPathRooted(release) || !Path.IsPathRooted(local) || !Path.IsPathRooted(profile))
                throw new IOException("找不到当前用户的本地安装位置。");
            Data = Path.Combine(local, "JingJian");
            string target = Path.Combine(local, "Programs", "JingJian");
            App = new Component(
                Path.Combine(release, "app"), target, target + ".previous", "镜笺.exe", "engine/jingjian-cli.exe",
                "engine/JingJianPixels.dll", "LICENSE", "THIRD_PARTY_NOTICES.md", "licenses/Tabler-LICENSE.txt",
                "licenses/WebView2-LICENSE.txt", "licenses/WebView2-NOTICE.txt", "licenses/Cross-Toolchain-NOTICE.txt");
            string agents = Path.Combine(profile, ".agents");
            Skill =
                new Component(Path.Combine(release, "skills", "jingjian"), Path.Combine(agents, "skills", "jingjian"),
                              Path.Combine(agents, "jingjian-previous"), "SKILL.md", "agents/openai.yaml",
                              "references/protocol.md", "references/plan-v1.schema.json");
        }
        public void Install(bool skill)
        {
            var units = skill ? new[] { App, Skill } : new[] { App };
            var staged = new Dictionary<Component, string>();
            var pending = new Stack<Action>();
            try
            {
                // Check both destinations before moving the first live directory.
                foreach (var unit in units)
                    staged.Add(unit, unit.Prepare());
                foreach (var unit in units)
                {
                    if (Directory.Exists(unit.Target))
                    {
                        unit.RemoveManaged(unit.Previous);
                        Directory.Move(unit.Target, unit.Previous);
                        pending.Push(() => Directory.Move(unit.Previous, unit.Target));
                    }
                    string ready = staged[unit];
                    Directory.Move(ready, unit.Target);
                    pending.Push(() => Directory.Move(unit.Target, ready));
                }
            }
            catch
            {
                while (pending.Count > 0)
                    pending.Pop()();
                throw;
            }
            finally
            {
                foreach (var pair in staged)
                    if (Directory.Exists(pair.Value))
                        pair.Key.RemoveManaged(pair.Value);
            }
        }
        public void Rollback(bool skill)
        {
            if (!Directory.Exists(App.Previous))
                throw new IOException("还没有上一版安装备份。");
            var units = skill && Directory.Exists(Skill.Previous) ? new[] { App, Skill } : new[] { App };
            var undo = new Stack<Action>();
            void Move(string from, string to)
            {
                Directory.Move(from, to);
                undo.Push(() => Directory.Move(to, from));
            }
            try
            {
                foreach (var c in units)
                {
                    c.Check(c.Target);
                    c.Check(c.Previous);
                    if (!Directory.Exists(c.Target))
                        throw new IOException("安装目录不存在。" + c.Target);
                    var tmp = c.Previous + "-" + Guid.NewGuid().ToString("N");
                    Move(c.Target, tmp);
                    Move(c.Previous, c.Target);
                    Move(tmp, c.Previous);
                }
            }
            catch
            {
                while (undo.Count > 0)
                    undo.Pop()();
                throw;
            }
        }
        public void Uninstall(bool skill)
        {
            var units = skill ? new[] { Skill, App } : new[] { App };
            foreach (var unit in units)
            {
                unit.Check(unit.Target);
                unit.Check(unit.Previous);
            }
            foreach (var unit in units)
            {
                unit.RemoveManaged(unit.Previous);
                unit.RemoveManaged(unit.Target);
            }
        }
    }

    internal static class Installer
    {
        static string Folder(Environment.SpecialFolder n) => Environment.GetFolderPath(n);
        static void Shortcut(string program, bool remove)
        {
            string menu = Folder(Environment.SpecialFolder.Programs);
            if (String.IsNullOrEmpty(menu))
                throw new IOException("未找到开始菜单目录。");
            string path = Path.Combine(menu, "镜笺 JingJian.lnk");
            if (remove && !File.Exists(path))
                return;
            var type = Type.GetTypeFromProgID("WScript.Shell", true);
            var shell = Activator.CreateInstance(type);
            var link =
                type.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[] { path });
            var t = link.GetType();
            if (File.Exists(path))
            {
                string existing = (string)t.InvokeMember("TargetPath", BindingFlags.GetProperty, null, link, null);
                if (!String.Equals(existing, program, StringComparison.OrdinalIgnoreCase))
                    throw new IOException("同名快捷方式指向其他文件，已保留。");
                if (remove)
                    File.Delete(path);
                return;
            }
            t.InvokeMember("TargetPath", BindingFlags.SetProperty, null, link, new object[] { program });
            t.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, link,
                           new object[] { Path.GetDirectoryName(program) });
            t.InvokeMember("Save", BindingFlags.InvokeMethod, null, link, null);
        }
        [STAThread]
        public static void Main()
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            try
            {
                var install = new Deployment(AppDomain.CurrentDomain.BaseDirectory,
                                             Folder(Environment.SpecialFolder.LocalApplicationData),
                                             Folder(Environment.SpecialFolder.UserProfile));
                using (var form = new Form { Text = "镜笺  ·  安装与更新", ClientSize = new Size(508, 334),
                                             StartPosition = FormStartPosition.CenterScreen,
                                             FormBorderStyle = FormBorderStyle.FixedDialog,
                                             Font = new Font("Microsoft YaHei UI", 9), MaximizeBox = false,
                                             AutoScaleMode = AutoScaleMode.Dpi,
                                             Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath) })
                {
                    bool installed = Directory.Exists(install.App.Target);
                    var title = new Label { Text = "镜笺    JingJian  2.1", AutoSize = true, Left = 22, Top = 20,
                                            Font = new Font(form.Font.FontFamily, 15, FontStyle.Bold) };
                    var info =
                        new Label { Left = 25,
                                    Top = 64,
                                    Width = 460,
                                    Height = 102,
                                    AutoEllipsis = true,
                                    Text = "安装到当前用户，更新前请关闭镜笺。\n" + install.App.Target +
                                           "\n\n工程、成片和缓存单独存放，更新与卸载时保留。\n" + install.Data };
                    bool available = install.Skill.CanManage(out bool hasSkill);
                    var skill = new CheckBox { Left = 25,
                                               Top = 174,
                                               Width = 465,
                                               Height = 27,
                                               Checked = hasSkill,
                                               Enabled = available,
                                               Text = "同时管理当前用户的 Codex Skill（可选）" };
                    var detail = new Label { Left = 43, Top = 206, Width = 445, Height = 49,
                                             Text = "勾选后，安装、更新或卸载时一并处理 jingjian " +
                                                    "技能。\n仅提供本地操作说明，不会自动上传文件或启动后台服务。" };
                    if (!available)
                        detail.Text = "同名技能或备份含有本地修改，或无法读取。将保留现有内容，\n只管理镜笺程序。";
                    var apply = new Button { Text = installed ? "更新镜笺" : "安装镜笺", Left = 369, Top = 276,
                                             Size = new Size(112, 35) };
                    var back = new Button { Text = "恢复上一版", Left = 142, Top = 276, Size = new Size(116, 35),
                                            Visible = Directory.Exists(install.App.Previous) };
                    var uninstall = new Button { Text = "卸载", Left = 25, Top = 276, Size = new Size(105, 35),
                                                 Visible = installed };
                    void Run(string op)
                    {
                        try
                        {
                            bool remove = op == "卸载";
                            if (remove &&
                                MessageBox.Show(form,
                                                "移除镜笺程序和安装备份" + (skill.Checked ? "以及配套技能" : "") +
                                                    "？工程和素材保留。",
                                                "卸载镜笺", MessageBoxButtons.OKCancel,
                                                MessageBoxIcon.Warning) != DialogResult.OK)
                                return;
                            if (remove)
                                install.Uninstall(skill.Checked);
                            else if (op == "恢复上一版")
                                install.Rollback(skill.Checked);
                            else
                                install.Install(skill.Checked);
                            string program = Path.Combine(install.App.Target, "镜笺.exe");
                            string message = remove
                                                 ? "已卸载，工程和用户数据保留。"
                                                 : "已完成。可从开始菜单打开镜笺。\n" + program +
                                                       (skill.Checked ? "\n重开 Codex 会话后可试用 $jingjian。" : "") +
                                                       "\n请确保已安装 WebView2 Runtime 和 FFmpeg。";
                            try
                            {
                                Shortcut(program, remove);
                            }
                            catch (Exception ex)
                            {
                                message = "文件处理完成。快捷方式未更新。\n" + ex.Message + "\n" + program;
                            }
                            MessageBox.Show(form, message, "镜笺", MessageBoxButtons.OK, MessageBoxIcon.Information);
                            form.Close();
                        }
                        catch (Exception ex)
                        {
                            MessageBox.Show(form, ex.Message, "操作未完成", MessageBoxButtons.OK,
                                            MessageBoxIcon.Warning);
                        }
                    }
                    apply.Click += (s, e) => Run(apply.Text);
                    back.Click += (s, e) => Run(back.Text);
                    uninstall.Click += (s, e) => Run(uninstall.Text);
                    form.Controls.AddRange(new Control[] { title, info, skill, detail, apply, back, uninstall });
                    form.AcceptButton = apply;
                    Application.Run(form);
                }
            }
            catch (Exception e)
            {
                MessageBox.Show(e.Message, "镜笺安装", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            }
        }
    }
}
