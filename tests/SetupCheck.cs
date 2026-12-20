using System;
using System.IO;
namespace JingJian.Setup
{
    // Only this disposable test tree is used. The real user profile and Start Menu are never touched.
    internal static class SetupCheck
    {
        static void Require(bool ok, string name)
        {
            if (!ok)
                throw new Exception("FAIL-SETUP " + name);
        }
        static void Fixture(Component c, string version)
        {
            foreach (string rel in c.Files)
            {
                string root = rel == "LICENSE" || rel.EndsWith("NOTICES.md") || rel.StartsWith("licenses/")
                                  ? Path.GetDirectoryName(c.Source)
                                  : c.Source;
                string path = Path.Combine(root, rel);
                Directory.CreateDirectory(Path.GetDirectoryName(path));
                File.WriteAllText(path, version);
            }
        }
        public static int Main()
        {
            string dir =
                Path.Combine(Directory.GetCurrentDirectory(), "build", "setup-" + Guid.NewGuid().ToString("N"));
            var s = new Deployment(Path.Combine(dir, "release"), Path.Combine(dir, "本地 程序"),
                                   Path.Combine(dir, "profile"));
            Fixture(s.App, "1");
            Fixture(s.Skill, "1");
            string exe = Path.Combine(s.App.Target, "镜笺.exe");
            string guide = Path.Combine(s.Skill.Target, "SKILL.md");
            string data = Path.Combine(s.Data, "工程", "demo.jjp");
            Directory.CreateDirectory(Path.GetDirectoryName(data));
            File.WriteAllText(data, "original");
            Require(s.Skill.CanManage(out bool checkedByDefault) && !checkedByDefault, "skill is opt-in");
            L.Load(s.Data);
            Require(!L.English, "missing preference defaults to Chinese");
            L.Save(s.Data, "zh");
            L.Save(s.Data, "en");
            bool rejected = false;
            try
            {
                L.Save(s.Data, "auto");
            }
            catch (ArgumentException)
            {
                rejected = true;
            }
            Require(rejected && L.English, "only two languages");
            s.Install(false);
            Require(s.App.Owned(s.App.Target) && !File.Exists(guide), "optional skill");
            s.Install(true);
            Require(File.ReadAllText(guide) == "1", "skill");
            Require(s.Skill.CanManage(out checkedByDefault) && checkedByDefault, "offer updates for owned skill");
            string privateNotes = Path.Combine(s.Skill.Target, "local", "notes.txt");
            Directory.CreateDirectory(Path.GetDirectoryName(privateNotes));
            File.WriteAllText(privateNotes, "preserve");
            Require(!s.Skill.CanManage(out checkedByDefault) && !checkedByDefault, "skip customized skill");
            s.Install(false);
            Require(File.ReadAllText(privateNotes) == "preserve", "app update independent of skill");
            Directory.Move(Path.GetDirectoryName(privateNotes), Path.Combine(dir, "moved-notes"));
            Fixture(s.App, "2");
            Fixture(s.Skill, "2");
            s.Install(true);
            Require(File.ReadAllText(exe) == "2" && File.ReadAllText(guide) == "2", "upgrade");
            s.Rollback(true);
            Require(File.ReadAllText(exe) == "1" && File.ReadAllText(guide) == "1", "rollback");
            File.WriteAllText(guide, "user edits");
            bool blocked = false;
            try
            {
                s.Install(true);
            }
            catch (IOException)
            {
                blocked = true;
            }
            Require(blocked && File.ReadAllText(exe) == "1" && File.ReadAllText(guide) == "user edits",
                    "do not overwrite local edits");
            File.WriteAllText(guide, "1");
            L.English = false;
            L.Load(s.Data);
            Require(L.English && L.T("镜笺", "JingJian") == "JingJian", "language survives upgrades and rollback");
            string extra = Path.Combine(s.App.Target, "my.jjp");
            File.WriteAllText(extra, "do not delete");
            blocked = false;
            try
            {
                s.Uninstall(true);
            }
            catch (IOException)
            {
                blocked = true;
            }
            Require(blocked && File.Exists(guide) && File.Exists(extra), "protect unmanaged contents");
            File.Move(extra, Path.Combine(dir, "saved.jjp"));
            s.Uninstall(true);
            Require(!Directory.Exists(s.App.Target) && !Directory.Exists(s.Skill.Target) &&
                        !Directory.Exists(s.App.Previous) && File.ReadAllText(data) == "original",
                    "uninstall keeps data");
            L.Load(s.Data);
            Require(L.English, "uninstall preserves preferences");
            L.Save(s.Data, "zh");
            L.Load(s.Data);
            Require(!L.English, "restore Chinese");
            Directory.CreateDirectory(s.Skill.Target);
            File.WriteAllText(guide, "other");
            blocked = false;
            try
            {
                s.Install(true);
            }
            catch (IOException)
            {
                blocked = true;
            }
            Require(blocked && !File.Exists(exe) && File.ReadAllText(guide) == "other", "unrelated skill");
            Console.WriteLine("PASS-SETUP  opt-in / update / rollback / preserve local edits / uninstall");
            return 0;
        }
    }
}
