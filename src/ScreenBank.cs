using System;
using System.IO;
using System.Diagnostics;
using System.Threading;
using System.Globalization;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Collections.Generic;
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
        public static Clip Probe(string dataRoot, string path, CancellationToken ct)
        {
            ct.ThrowIfCancellationRequested();
            var info = new FileInfo(path);
            string root = Folder(dataRoot, new Clip { path = path, bytes = info.Length });
            string file = Path.Combine(root, "clip-21.json");
            try
            {
                if (File.Exists(file) && new FileInfo(file).Length < 65536 &&
                    (File.GetAttributes(file) & FileAttributes.ReparsePoint) == 0 &&
                    (File.GetAttributes(root) & FileAttributes.ReparsePoint) == 0)
                {
                    var cached = J.Read<Clip>(File.ReadAllText(file, J.Utf8));
                    if (J.Same(cached.path, path) && cached.bytes == info.Length && cached.duration > 0 &&
                        cached.duration <= 86400 && (cached.audioOnly || (cached.width > 0 && cached.height > 0 &&
                        cached.width <= 32768 && cached.height <= 32768 && cached.fps > 0 && cached.fps <= 1000)))
                    {
                        cached.path = path;
                        cached.name = info.Name;
                        try { Directory.SetLastWriteTimeUtc(root, DateTime.UtcNow); } catch (IOException) { }
                        return cached;
                    }
                }
            }
            catch (Exception) { }
            var c = Media.Probe(path, ct);
            try
            {
                Directory.CreateDirectory(root);
                if ((File.GetAttributes(root) & FileAttributes.ReparsePoint) == 0 && !File.Exists(file))
                    J.WriteAtomic(file, J.Json(c));
            }
            catch (Exception) { }
            return c;
        }
        public static string Poster(string dataRoot, Clip c, CancellationToken ct)
        {
            if (c.audioOnly)
                return "";
            var root = Folder(dataRoot, c);
            var path = Path.Combine(root, "poster.jpg");
            try
            {
                if (File.Exists(path) && (File.GetAttributes(path) & FileAttributes.ReparsePoint) == 0 &&
                    new FileInfo(path).Length > 0 && new FileInfo(path).Length < 256000)
                    return Convert.ToBase64String(File.ReadAllBytes(path));
            }
            catch (IOException) { }
            string result = Media.Thumbnail(c, ct);
            if (result.Length == 0)
                return result;
            try
            {
                Directory.CreateDirectory(root);
                if ((File.GetAttributes(root) & FileAttributes.ReparsePoint) == 0)
                {
                    var raw = Convert.FromBase64String(result);
                    using (var dest = new FileStream(path, FileMode.CreateNew))
                        dest.Write(raw, 0, raw.Length);
                }
            }
            catch (Exception) { }
            return result;
        }

        // Only evict our own generated files, never recursively delete a user-selected directory.
        static readonly object cleanupLock = new object();
        static DateTime lastCleanup;
        internal static void Prune(string dataRoot, int gib, bool force = false)
        {
            if (gib <= 0 || !Monitor.TryEnter(cleanupLock))
                return;
            try
            {
                if (!force && (DateTime.UtcNow - lastCleanup).TotalSeconds < 45)
                    return;
                lastCleanup = DateTime.UtcNow;
                var root = new DirectoryInfo(Path.Combine(dataRoot, "proxies"));
                if (!root.Exists || (root.Attributes & FileAttributes.ReparsePoint) != 0)
                    return;
                long sum = 0, limit = (long)gib * 1024 * 1024 * 1024;
                var list = new List<DirectoryInfo>();
                foreach (var dir in root.GetDirectories())
                {
                    if (!Guid.TryParseExact(dir.Name, "N", out _) || (dir.Attributes & FileAttributes.ReparsePoint) != 0)
                        continue;
                    var files = dir.GetFiles();
                    if (files.Any(f => (f.Attributes & FileAttributes.ReparsePoint) != 0 ||
                        !new[] { "monitor.mp4", "monitor.m4a", "timeline.json", "poster.jpg", "clip-21.json", "bytes.txt" }.Contains(f.Name)))
                        continue;
                    sum += files.Sum(f => f.Length);
                    list.Add(dir);
                }
                foreach (var dir in list.OrderBy(f => f.LastWriteTimeUtc))
                {
                    if (sum <= limit)
                        break;
                    if ((DateTime.UtcNow - dir.LastWriteTimeUtc).TotalMinutes < 5)
                        continue;
                    foreach (string name in new[] { "monitor.mp4", "monitor.m4a", "timeline.json", "poster.jpg", "clip-21.json", "bytes.txt" })
                    {
                        var file = new FileInfo(Path.Combine(dir.FullName, name));
                        if (!file.Exists || (file.Attributes & FileAttributes.ReparsePoint) != 0)
                            continue;
                        long n = file.Length;
                        file.Delete();
                        sum -= n;
                    }
                    dir.Delete(false);
                }
            }
            catch (Exception) { }
            finally { Monitor.Exit(cleanupLock); }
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
                try { Directory.SetLastWriteTimeUtc(root, DateTime.UtcNow); } catch (Exception) { }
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