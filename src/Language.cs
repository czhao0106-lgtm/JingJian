using System;
using System.IO;
using System.Text;

namespace JingJian
{
    // Only display text is localized. Protocol keys, identifiers, saved user
    // content and the names of existing folders are independent of the UI.
    internal static class L
    {
        internal static volatile bool English;
        internal static string Code => English ? "en" : "zh";
        internal static string T(string zh, string en) => English ? en : zh;

        internal static bool IsEnglish(string code)
        {
            if (code != "en" && code != "zh")
                throw new ArgumentException("语言仅支持 zh 和 en / Use zh or en.");
            return code == "en";
        }

        const string Preference = "language.txt";
        internal static void Load(string root)
        {
            English = false;
            try
            {
                var file = new FileInfo(Path.Combine(root, Preference));
                if (file.Exists && file.Length <= 16 && (file.Attributes & FileAttributes.ReparsePoint) == 0)
                    English = File.ReadAllText(file.FullName).Trim() == "en";
            }
            catch (IOException)
            {
            }
            catch (UnauthorizedAccessException)
            {
            }
        }

        internal static void Save(string root, string code)
        {
            bool english = IsEnglish(code);
            Directory.CreateDirectory(root);
            string file = Path.Combine(root, Preference);
            string temp = file + "." + Guid.NewGuid().ToString("N");
            try
            {
                File.WriteAllText(temp, code, new UTF8Encoding(false));
                if (File.Exists(file))
                {
                    var pref = new FileInfo(file);
                    if (pref.Length > 16 || (pref.Attributes & FileAttributes.ReparsePoint) != 0)
                        throw new IOException(T("无法更新语言设置。", "Cannot save language preference."));
                    File.Replace(temp, file, null);
                }
                else
                    File.Move(temp, file);
                English = english;
            }
            finally
            {
                if (File.Exists(temp))
                    File.Delete(temp);
            }
        }
    }
}
