using System;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using System.Runtime.CompilerServices;

namespace JingJian
{
    public sealed class ColorPipe
    {
        readonly Grade g;
        readonly Lut lut;
        readonly double[][] curves;
        readonly double kg, kr, kb, contrast, gamma, strength, stop0, span;
        readonly bool hueOn, wheelOn;
        const int Q = 4096;
        static readonly double[] tones = { 0, 30, 58, 120, 180, 220, 275, 323, 360 };
        public ColorPipe(Grade grade, LutBank bank)
        {
            g = grade;
            g.Fix();
            lut = bank.Find(g.lut);
            curves = g.curves.Select(MakeCurve).ToArray();
            double gain = Math.Pow(2, g.exposure * .5);
            double red = Math.Pow(2, g.temperature * .004 + g.tint * .00165), green = Math.Pow(2, -g.tint * .0026),
                   blue = Math.Pow(2, -g.temperature * .004 + g.tint * .00165);
            double wb = gain / (.2126 * red + .7152 * green + .0722 * blue);
            kr = red * wb;
            kg = green * wb;
            kb = blue * wb;
            gamma = Math.Pow(2, -g.midtones * .0105);
            contrast = Math.Pow(2, g.contrast * .0112);
            strength = g.intensity * .01;
            stop0 = g.inputBlack * .01;
            span = 100 / (g.inputWhite - g.inputBlack);
            hueOn = g.hsl.Any(v => v.Any(x => x != 0));
            wheelOn = g.wheels.Any(v => v.Any(x => x != 0));
        }
        public static double[] MakeCurve(double[][] p)
        {
            if (p.All(a => Math.Abs(a[1] - a[0]) < .000001))
                return null;
            int n = p.Length;
            var outp = new double[Q + 1];
            var d = new double[n];
            var m = new double[n];
            for (int i = 0; i < n - 1; i++)
                d[i] = (p[i + 1][1] - p[i][1]) / (p[i + 1][0] - p[i][0]);
            m[0] = d[0];
            m[n - 1] = d[n - 2];
            for (int i = 1; i < n - 1; i++)
                m[i] = d[i - 1] * d[i] <= 0 ? 0 : 2 * d[i - 1] * d[i] / (d[i - 1] + d[i]);
            int q = 0;
            for (int i = 0; i <= Q; i++)
            {
                double x = (double)i / Q;
                while (q + 1 < n - 1 && x > p[q + 1][0])
                    q++;
                double h = p[q + 1][0] - p[q][0], t = (x - p[q][0]) / h, k = t * t * (3 - 2 * t);
                outp[i] = Sat((1 - k) * p[q][1] + k * p[q + 1][1] + t * (1 - t) * h * ((1 - t) * m[q] - t * m[q + 1]));
            }
            return outp;
        }
        [MethodImpl(MethodImplOptions.AggressiveInlining)]
        static double Sat(double x) => x < 0 ? 0 : x > 1? 1 : x;
        [MethodImpl(MethodImplOptions.AggressiveInlining)]
        static double Smooth(double x)
        {
            x = Sat(x);
            return x * x * (3 - 2 * x);
        }
        [MethodImpl(MethodImplOptions.AggressiveInlining)]
        static double Curve(double[] a, double x)
        {
            if (a == null)
                return x;
            x = Sat(x) * Q;
            int i = Math.Min((int)x, Q - 1);
            return a[i] + (a[i + 1] - a[i]) * (x - i);
        }
        double Base(double x)
        {
            x = (x - stop0) * span;
            if (gamma != 1 && x > 0)
                x = Math.Pow(x, gamma);
            if (contrast != 1)
            {
                if (g.contrast < 0)
                    x = .45 + contrast * (x - .45);
                else if (x > 0 && x < 1)
                {
                    double ratio = .45 / .55;
                    x = 1 / (1 + ratio * Math.Pow((1 - x) * ratio / x, contrast));
                }
            }
            return x;
        }
        void Hue(ref double r, ref double m, ref double b)
        {
            double hi = Math.Max(r, Math.Max(m, b)), lo = Math.Min(r, Math.Min(m, b)), d = hi - lo;
            if (d < 1e-6)
                return;
            double h = hi == r ? (m - b) / d : hi == m ? (b - r) / d + 2 : (r - m) / d + 4;
            h *= 60;
            if (h < 0)
                h += 360;
            int k = 0;
            while (k < 7 && tones[k + 1] < h)
                k++;
            var a = g.hsl[k];
            var z = g.hsl[(k + 1) % 8];
            double t = Smooth((h - tones[k]) / (tones[k + 1] - tones[k])), mask = Smooth(d / .09);
            double dh = a[0] + (z[0] - a[0]) * t, ds = a[1] + (z[1] - a[1]) * t, dl = a[2] + (z[2] - a[2]) * t;
            if (dh == 0 && ds == 0 && dl == 0)
                return;
            double old = .2126 * r + .7152 * m + .0722 * b;
            h = (h + dh * .48 * mask + 360) % 360 / 60;
            double X = 1 - Math.Abs(h % 2 - 1);
            switch ((int)h)
            {
            case 0:
                r = 1;
                m = X;
                b = 0;
                break;
            case 1:
                r = X;
                m = 1;
                b = 0;
                break;
            case 2:
                r = 0;
                m = 1;
                b = X;
                break;
            case 3:
                r = 0;
                m = X;
                b = 1;
                break;
            case 4:
                r = X;
                m = 0;
                b = 1;
                break;
            default:
                r = 1;
                m = 0;
                b = X;
                break;
            }
            double now = .2126 * r + .7152 * m + .0722 * b;
            double amp = d * (1 + ds * .01 * mask), y = old + dl * .0023 * mask;
            r = y + (r - now) * amp;
            m = y + (m - now) * amp;
            b = y + (b - now) * amp;
        }
        [MethodImpl(MethodImplOptions.AggressiveInlining)]
        static double Shoulder(double x, double roll)
        {
            if (roll <= 0)
                return x;
            double t = 1 - .004 * roll;
            return x <= t ? x : t + (1 - t) * (1 - Math.Exp(-(x - t) / (1 - t)));
        }
        public void Pixel(double a, double b, double c, out double r, out double m, out double w)
        {
            r = a;
            m = b;
            w = c;
            if (strength == 0)
                return;
            if (lut != null && g.lutMix > 0)
                lut.Map(ref r, ref m, ref w, g.lutMix * .01);
            r = Base(r * kr);
            m = Base(m * kg);
            w = Base(w * kb);
            double l = Sat(.2126 * r + .7152 * m + .0722 * w), u = 1 - l;
            double shade = 1 - Smooth((l - .02) / .66), bright = Smooth((l - .3) / .67);
            double diff = g.shadows * .0029 * shade * Smooth(l / .18) +
                          g.highlights * .0032 * bright * (.24 + .76 * Smooth(u / .23)) +
                          g.blacks * .00185 * Smooth((.34 - l) / .34) + g.whites * .00225 * Smooth((l - .59) / .41);
            r += diff;
            m += diff;
            w += diff;
            if (wheelOn)
            {
                double low = 1 - Smooth(l / .56), high = Smooth((l - .4) / .60);
                for (int i = 0; i < 3; i++)
                {
                    double q = i == 0 ? low : i == 1 ? 1 - low - high : high;
                    double[] p = g.wheels[i];
                    double x = p[0] * .0023 * q, y = p[1] * .0023 * q, v = p[2] * .0025 * q;
                    double baseLight =
                        v - (.2126 * x + .7152 * (-.5 * x - .8660254 * y) + .0722 * (-.5 * x + .8660254 * y));
                    r += x + baseLight;
                    m += -.5 * x - .8660254 * y + baseLight;
                    w += -.5 * x + .8660254 * y + baseLight;
                }
            }
            r = Curve(curves[1], Curve(curves[0], r));
            m = Curve(curves[2], Curve(curves[0], m));
            w = Curve(curves[3], Curve(curves[0], w));
            if (hueOn)
                Hue(ref r, ref m, ref w);
            double y0 = .2126 * r + .7152 * m + .0722 * w;
            double chroma = Math.Max(r, Math.Max(m, w)) - Math.Min(r, Math.Min(m, w));
            double sat = (1 + g.saturation * .01) * (1 + g.vibrance * .01 * (1 - Smooth(chroma / .80)));
            double lift = g.fade * .0021;
            r = Shoulder(y0 + (r - y0) * sat, g.rolloff);
            m = Shoulder(y0 + (m - y0) * sat, g.rolloff);
            w = Shoulder(y0 + (w - y0) * sat, g.rolloff);
            r = a + (Sat(r * (1 - lift) + lift) - a) * strength;
            m = b + (Sat(m * (1 - lift) + lift) - b) * strength;
            w = c + (Sat(w * (1 - lift) + lift) - c) * strength;
        }
        public float[] Grid(int n)
        {
            float[] values = new float[n * n * n * 3];
            double step = 1.0 / (n - 1);
            Parallel.For(0, n,
                         new ParallelOptions { MaxDegreeOfParallelism = Math.Max(1, Environment.ProcessorCount - 2) },
                         z =>
                         {
                             int i = z * n * n * 3;
                             for (int y = 0; y < n; y++)
                                 for (int x = 0; x < n; x++)
                                 {
                                     Pixel(x * step, y * step, z * step, out double r, out double g1, out double b);
                                     values[i++] = (float)r;
                                     values[i++] = (float)g1;
                                     values[i++] = (float)b;
                                 }
                         });
            return values;
        }
        public string Preview(int n = 33)
        {
            var values = Grid(n);
            var shorts = new ushort[values.Length];
            for (int i = 0; i < shorts.Length; i++)
                shorts[i] = (ushort)(values[i] * 65535 + .5);
            byte[] src = new byte[shorts.Length * 2];
            Buffer.BlockCopy(shorts, 0, src, 0, src.Length);
            return Convert.ToBase64String(src);
        }
        public void SaveCube(string path, int n = 65, ColorPipe look = null)
        {
            var grid = Grid(n);
            if (look != null)
                for (int k = 0; k < grid.Length; k += 3)
                {
                    look.Pixel(grid[k], grid[k + 1], grid[k + 2], out var red, out var green, out var blue);
                    grid[k] = (float)red;
                    grid[k + 1] = (float)green;
                    grid[k + 2] = (float)blue;
                }
            string tmp = J.TempFor(path);
            try
            {
                using (var s = new StreamWriter(tmp, false, J.Utf8, 65536))
                {
                    s.WriteLine("TITLE \"Jingjian grade\"");
                    s.WriteLine("LUT_3D_SIZE " + n);
                    s.WriteLine("DOMAIN_MIN 0 0 0\nDOMAIN_MAX 1 1 1");
                    for (int i = 0; i < grid.Length; i += 3)
                        s.WriteLine(String.Format(CultureInfo.InvariantCulture, "{0:F7} {1:F7} {2:F7}", grid[i],
                                                  grid[i + 1], grid[i + 2]));
                }
                J.Commit(tmp, path);
            }
            finally
            {
                J.Clean(tmp);
            }
        }
    }
}
