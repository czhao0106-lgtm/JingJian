using System;
using System.IO;
using System.IO.Compression;
using System.Text;
using System.Collections.Generic;
using System.Collections.Concurrent;
using System.Linq;
using System.Globalization;
using System.Security.Cryptography;

namespace JingJian
{
    public sealed class LutRecord
    {
        public string name, data;
        public int size;
    }
    public sealed class LutBank
    {
        readonly ConcurrentDictionary<string, Lut> cache = new ConcurrentDictionary<string, Lut>();
        public Lut Find(string id)
        {
            if (String.IsNullOrWhiteSpace(id))
                return null;
            if (!cache.TryGetValue(id, out var lut))
                throw new Exception(L.T("工程缺少所用的 LUT，请重新导入或关闭 LUT。",
                                        "Project LUT missing. Import it again or disable it."));
            return lut;
        }
        public object Names() => cache.ToDictionary(z => z.Key, z => new { name = z.Value.name, size = z.Value.n });
        public string Add(string path)
        {
            if (!String.Equals(Path.GetExtension(path), ".cube", StringComparison.OrdinalIgnoreCase))
                throw new Exception(L.T("只支持三维 .cube 文件。", "Only 3D .cube files are supported."));
            if (new FileInfo(path).Length > 100 * 1024 * 1024)
                throw new Exception(L.T("LUT 大于 100 MB，请先转换为 65 或更小的网格。",
                                        "LUT exceeds 100 MB. Convert to a grid size of 65 or smaller."));
            if (cache.Count >= 32)
                throw new Exception(L.T("本次已打开 32 份 LUT，请保存工程后重新打开。",
                                        "32 LUTs loaded. Save and reopen this project."));
            var l = Lut.Parse(path);
            var id = l.Id();
            cache.TryAdd(id, l);
            return id;
        }
        public void Load(Project p)
        {
            long total = 0;
            foreach (string id in p.LutIds())
            {
                if (!p.luts.TryGetValue(id, out LutRecord entry) || entry == null)
                    throw new Exception(L.T("工程内嵌 LUT 缺失。", "Embedded LUT missing."));
                if (entry.size < 2 || entry.size > 128)
                    throw new Exception(L.T("不支持此 LUT 网格。", "Unsupported LUT grid."));
                total += (long)entry.size * entry.size * entry.size * 12;
                if (total > 160L * 1024 * 1024)
                    throw new Exception(L.T("工程里的 LUT 过多。", "Too many LUTs in project."));
                var l = Lut.Unpack(entry);
                if (l.Id() != id)
                    throw new Exception(L.T("工程里的 LUT 数据与标识不符。", "LUT data does not match its ID."));
                cache.TryAdd(id, l);
            }
            p.luts.Clear();
        }
        public Dictionary<string, LutRecord> Export(IEnumerable<string> ids) => ids.ToDictionary(z => z,
                                                                                                 z => Find(z).Pack());
    }
    public sealed class Lut
    {
        public string name;
        public int n;
        public float[] data;
        double[] minimum = { 0, 0, 0 }, maximum = { 1, 1, 1 };
        LutRecord record;
        static double Scalar(string s)
        {
            double x = J.N(s, double.NaN);
            if (double.IsNaN(x) || Math.Abs(x) > 1e5)
                throw new Exception(L.T("LUT 数字超出范围。", "LUT value out of range."));
            return x;
        }
        public static Lut Parse(string file)
        {
            var lut = new Lut { name = Path.GetFileName(file) };
            int k = 0;
            var ws = new[] { ' ', '\t' };
            foreach (string raw in File.ReadLines(file, Encoding.UTF8))
            {
                var s = raw.Split('#') [0].Trim();
                if (String.IsNullOrEmpty(s))
                    continue;
                var v = s.Split(ws, StringSplitOptions.RemoveEmptyEntries);
                var label = v[0].ToUpperInvariant();
                if (label == "TITLE")
                    continue;
                if (label == "LUT_1D_SIZE")
                    throw new Exception(
                        L.T("请导入独立的 3D .cube。暂不支持一维曲线和 1D + 3D 组合文件。",
                            "Import a standalone 3D .cube. 1D curves and combined 1D + 3D files are unsupported."));
                if (label == "LUT_3D_SIZE" && v.Length >= 2)
                {
                    if (lut.data != null || !int.TryParse(v[1], out int n) || n < 2 || n > 128)
                        throw new Exception(
                            L.T("只支持 2 到 128 阶的 3D LUT。", "Supported 3D LUT sizes range from 2 to 128."));
                    lut.n = n;
                    lut.data = new float[3 * n * n * n];
                    continue;
                }
                if ((label == "DOMAIN_MIN" || label == "DOMAIN_MAX") && v.Length == 4)
                {
                    var a = label == "DOMAIN_MIN" ? lut.minimum : lut.maximum;
                    for (int i = 0; i < 3; i++)
                        a[i] = Scalar(v[i + 1]);
                    continue;
                }
                if (label == "LUT_3D_INPUT_RANGE" && v.Length == 3)
                {
                    for (int i = 0; i < 3; i++)
                    {
                        lut.minimum[i] = Scalar(v[1]);
                        lut.maximum[i] = Scalar(v[2]);
                    }
                    continue;
                }
                if (v.Length != 3 || lut.data == null || k + 3 > lut.data.Length)
                    throw new Exception(L.T("LUT 行数或网格声明有误。", "Invalid LUT row count or size declaration."));
                for (int i = 0; i < 3; i++)
                    lut.data[k++] = (float)Scalar(v[i]);
            }
            if (lut.data == null || k != lut.data.Length)
                throw new Exception(L.T("LUT 网格不完整。", "Incomplete LUT grid."));
            for (int i = 0; i < 3; i++)
                if (lut.minimum[i] >= lut.maximum[i])
                    throw new Exception(L.T("LUT 输入范围反转。", "Reversed LUT input range."));
            return lut;
        }
        byte[] Bytes()
        {
            byte[] b = new byte[48 + data.Length * 4];
            Buffer.BlockCopy(minimum, 0, b, 0, 24);
            Buffer.BlockCopy(maximum, 0, b, 24, 24);
            Buffer.BlockCopy(data, 0, b, 48, data.Length * 4);
            return b;
        }
        public string Id()
        {
            using (var hash = SHA256.Create()) return BitConverter.ToString(hash.ComputeHash(Bytes()), 0, 12)
                .Replace("-", "")
                .ToLowerInvariant();
        }
        public LutRecord Pack()
        {
            if (record != null)
                return record;
            using (var buf = new MemoryStream())
            {
                byte[] src = Bytes();
                using (var z = new GZipStream(buf, CompressionLevel.Fastest, true)) z.Write(src, 0, src.Length);
                record = new LutRecord { name = name, size = n, data = Convert.ToBase64String(buf.ToArray()) };
                return record;
            }
        }
        public static Lut Unpack(LutRecord rec)
        {
            int n = rec.size;
            var lut = new Lut { name = J.Limit(rec.name), n = n, data = new float[3 * n * n * n], record = rec };
            var raw = new byte[48 + lut.data.Length * 4];
            int i = 0;
            using (var z =
                       new GZipStream(new MemoryStream(Convert.FromBase64String(rec.data)), CompressionMode.Decompress))
            {
                while (i < raw.Length)
                {
                    int k = z.Read(raw, i, raw.Length - i);
                    if (k == 0)
                        break;
                    i += k;
                }
                if (i != raw.Length || z.ReadByte() != -1)
                    throw new Exception(L.T("内嵌 LUT 损坏。", "Corrupt embedded LUT."));
            }
            Buffer.BlockCopy(raw, 0, lut.minimum, 0, 24);
            Buffer.BlockCopy(raw, 24, lut.maximum, 0, 24);
            Buffer.BlockCopy(raw, 48, lut.data, 0, lut.data.Length * 4);
            for (int k = 0; k < 3; k++)
                if (!(lut.minimum[k] < lut.maximum[k]) || Math.Abs(lut.minimum[k]) > 1e5 ||
                    Math.Abs(lut.maximum[k]) > 1e5)
                    throw new Exception(L.T("LUT 输入数据损坏。", "Corrupt LUT input."));
            foreach (float f in lut.data)
                if (float.IsNaN(f) || Math.Abs(f) > 1e5)
                    throw new Exception(L.T("LUT 数据不合法。", "Invalid LUT data."));
            return lut;
        }
        double V(int i, double x, double y, double z)
        {
            int d = n * 3, q = n * d;
            var a = data;
            double p = (a[i] * (1 - x) + a[i + 3] * x) * (1 - y) + (a[i + d] * (1 - x) + a[i + d + 3] * x) * y;
            i += q;
            double t = (a[i] * (1 - x) + a[i + 3] * x) * (1 - y) + (a[i + d] * (1 - x) + a[i + d + 3] * x) * y;
            return p + (t - p) * z;
        }
        public void Map(ref double r, ref double g, ref double b, double m)
        {
            double x = J.Clamp((r - minimum[0]) / (maximum[0] - minimum[0]), 0, 1) * (n - 1),
                   y = J.Clamp((g - minimum[1]) / (maximum[1] - minimum[1]), 0, 1) * (n - 1),
                   z = J.Clamp((b - minimum[2]) / (maximum[2] - minimum[2]), 0, 1) * (n - 1);
            int i = Math.Min(n - 2, (int)x), j = Math.Min(n - 2, (int)y), k = Math.Min(n - 2, (int)z);
            x -= i;
            y -= j;
            z -= k;
            int at = 3 * (i + n * (j + k * n));
            r += (V(at, x, y, z) - r) * m;
            g += (V(at + 1, x, y, z) - g) * m;
            b += (V(at + 2, x, y, z) - b) * m;
        }
    }
}
