using System;
using System.IO;
using System.Diagnostics;
using System.Threading;
using System.Globalization;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Security.Cryptography;
namespace JingJian
{
    internal static class ScreenBank
    {
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        static extern bool CreateHardLink(string dest, string source, IntPtr reserved);
        public static string Folder(string dataRoot, Clip c)
        {
            var info = new FileInfo(c.path);
            string key = "JingJian-v2|" + info.FullName + "|" + c.bytes.ToString() + "|" +
                         info.LastWriteTimeUtc.Ticks.ToString();
            using (var sha = SHA256.Create())
            {
                var id = BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(key)))
                             .Replace("-", "")
                             .Substring(0, 32);
                return Path.Combine(dataRoot, "proxies", id);
            }
        }
        public static string FileName(Clip c) => c.audioOnly ? "monitor.m4a" : "monitor.mp4";
        public static bool Available(string dataRoot, Clip c, string dest, out string file, out object timeline)
        {
            file = null;
            timeline = null;
            try
            {
                string root = Folder(dataRoot, c), name = FileName(c);
                string path = Path.Combine(root, name);
                if (!File.Exists(path) || !File.Exists(Path.Combine(root, "timeline.json")))
                    return false;
                var fi = new FileInfo(path);
                if ((fi.Attributes & FileAttributes.ReparsePoint) != 0 ||
                    fi.Length.ToString() != File.ReadAllText(Path.Combine(root, "bytes.txt")).Trim())
                    return false;
                string json = File.ReadAllText(Path.Combine(root, "timeline.json"), J.Utf8);
                if (json.Length > 2097152)
                    return false;
                timeline = J.Read<object>(json);
                file = Path.Combine(dest, name);
                if (!CreateHardLink(file, path, IntPtr.Zero))
                    File.Copy(path, file, false);
                return true;
            }
            catch
            {
                file = null;
                timeline = null;
                return false;
            }
        }
        public static void Save(string dataRoot, Clip c, string proxy, object timeline)
        {
            // Cache failure never prevents editing. Session files are private to the running window.
            try
            {
                string root = Folder(dataRoot, c);
                Directory.CreateDirectory(root);
                string dest = Path.Combine(root, FileName(c));
                if (File.Exists(dest))
                    return;
                if (!CreateHardLink(dest, proxy, IntPtr.Zero))
                    return;
                J.WriteAtomic(Path.Combine(root, "timeline.json"), J.Json(timeline));
                J.WriteAtomic(Path.Combine(root, "bytes.txt"), new FileInfo(dest).Length.ToString());
            }
            catch
            {
            }
        }
    }
}