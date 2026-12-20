using System;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Drawing;
using System.Collections.Generic;
using System.Linq;
using System.Drawing.Imaging;

namespace JingJian
{
    internal sealed class PixelEngine
    {
        [DllImport("JingJianPixels.dll", CallingConvention = CallingConvention.Cdecl, ExactSpelling = true)]
        private static extern void JJRows(IntPtr raw, int width, int height, IntPtr output, int ow, int oh, IntPtr lut,
                                          int n, IntPtr matrix, int from, int to, int samples, IntPtr layers,
                                          int count);
        [DllImport("JingJianPixels.dll", CallingConvention = CallingConvention.Cdecl, ExactSpelling = true)]
        static extern void JJMask(IntPtr dest, int w, int h, IntPtr points, int count, float feather, int from, int to);
        [StructLayout(LayoutKind.Sequential)]
        struct Window
        {
            public IntPtr lut, mask;
            public int width, height;
            public float opacity, ux, uy;
            public int invert;
        }
        public static byte[] Coverage(Region region, int w, int h)
        {
            region.Fix();
            return Raster(region, w, h);
        }
        static unsafe byte[] Raster(Region region, int w, int h)
        {
            if (w < 2 || h < 2 || w > 4096 || h > 4096)
                throw new Exception(L.T("选区预览尺寸无效。", "Invalid mask preview size."));
            var data = new byte[w * h];
            var points = region.points.SelectMany(p => p).Select(x => (float)x).ToArray();
            fixed(byte *bytes = data) fixed(float *poly = points)
            {
                int n = Math.Min(h, Math.Max(1, Environment.ProcessorCount));
                var dst = (IntPtr)bytes;
                var src = (IntPtr)poly;
                Parallel.For(0, n,
                             i => JJMask(dst, w, h, src, points.Length / 2, (float)region.feather * .01f, h * i / n,
                                         h * (i + 1) / n));
            }
            return data;
        }
        sealed class Layer
        {
            public Region region;
            public float[] map;
            public byte[] weights;
            public int w, h;
        }
        readonly List<Layer> layers = new List<Layer>();
        public PixelEngine(State state, Clip c, LutBank bank, Grade look = null) : this(state.grade, bank)
        {
            int[] size = Media.LimitSize(c, 3072);
            foreach (var r in state.regions.Where(t => t.enabled && (t.opacity > 0 || t.keys?.Count > 0)))
            {
                layers.Add(new Layer { region = r, map = BuildGrid(r.grade, bank),
                                       weights = r.keys.Count > 0 ? null : Raster(r, size[0], size[1]), w = size[0],
                                       h = size[1] });
            }
            // The final layer has full coverage. A 2x2 mask also works with the existing native ABI.
            if (look != null && look.intensity > 0)
                layers.Add(new Layer { region = new Region(), map = BuildGrid(look, bank),
                                       weights = new byte[] { 255, 255, 255, 255 }, w = 2, h = 2 });
        }
        public const int GridSize = 65;
        readonly float[] grid;
        public PixelEngine(Grade grade, LutBank bank) { grid = BuildGrid(grade, bank); }
        static float[] BuildGrid(Grade grade, LutBank bank)
        {
            var rgb = new ColorPipe(grade, bank).Grid(GridSize);
            var grid = new float[rgb.Length / 3 * 4];
            for (int i = 0, j = 0; i < rgb.Length; i += 3, j += 4)
            {
                grid[j] = rgb[i];
                grid[j + 1] = rgb[i + 1];
                grid[j + 2] = rgb[i + 2];
            }
            return grid;
        }
        static double[] Matrix(Edit e, Pose p, int w, int h, int dw, int dh)
        {
            bool side = e.turn % 2 != 0;
            double sx = dw / (double)(side ? h : w), sy = dh / (double)(side ? w : h);
            double scale = (e.fit ? Math.Min(sx, sy) : Math.Max(sx, sy)) * p.zoom * .01;
            double angle = (e.turn * 90 + p.angle) * Math.PI / 180.0;
            double mx = (side ? e.flipY : e.flipX) ? -1 : 1, my = (side ? e.flipX : e.flipY) ? -1 : 1;
            double a = Math.Cos(angle) / scale * mx, b = Math.Sin(angle) / scale * mx,
                   d = -Math.Sin(angle) / scale * my, f = Math.Cos(angle) / scale * my;
            double ox = .5 - dw * (.5 + p.x * .01), oy = .5 - dh * (.5 + p.y * .01);
            double[] q = { a, b, a * ox + b * oy + w * .5 - .5, d, f, d * ox + f * oy + h * .5 - .5 };
            for (int i = 0; i < 6; i++)
                if (Math.Abs(q[i] - Math.Round(q[i])) < 1e-8)
                    q[i] = Math.Round(q[i]);
            return q;
        }
        public unsafe void Frame(byte[] raw, int w, int h, byte[] result, int dw, int dh, Edit edit, double sourceTime,
                                 bool bypass = false)
        {
            if (w < 1 || h < 1 || dw < 1 || dh < 1 || raw.LongLength < 6L * w * h || result.LongLength < 6L * dw * dh)
                throw new Exception(L.T("读取的像素数量不足。", "Incomplete pixel data."));
            double[] mat = Matrix(edit, edit.At(sourceTime), w, h, dw, dh);
            int samples = mat[0] * mat[0] + mat[3] * mat[3] > 1.9 ? 4 : 1;
            var pins = new List<GCHandle>();
            var win = new Window[bypass ? 0 : layers.Count];
            try
            {
                double fraction = J.Clamp((sourceTime - edit.start) / Math.Max(.00001, edit.end - edit.start), 0, 1);
                for (int i = 0; i < win.Length; i++)
                {
                    var q = layers[i];
                    var r = q.region.At(sourceTime);
                    var weights = q.weights ?? Raster(r, q.w, q.h);
                    var lg = GCHandle.Alloc(q.map, GCHandleType.Pinned);
                    pins.Add(lg);
                    var mg = GCHandle.Alloc(weights, GCHandleType.Pinned);
                    pins.Add(mg);
                    win[i] = new Window { lut = lg.AddrOfPinnedObject(),
                                          mask = mg.AddrOfPinnedObject(),
                                          width = q.w,
                                          height = q.h,
                                          opacity = (float)(r.opacity * .01),
                                          ux = (float)(r.dx * .01 * fraction),
                                          uy = (float)(r.dy * .01 * fraction),
                                          invert = r.invert ? 1 : 0 };
                }
                fixed(Window *windows = win) fixed(byte *src = raw, dst = result) fixed(double *ma = mat)
                    fixed(float *lut = grid)
                {
                    IntPtr s = (IntPtr)src, o = (IntPtr)dst, a = (IntPtr)ma, l = bypass ? IntPtr.Zero : (IntPtr)lut;
                    var winPtr = (IntPtr)windows;
                    int batches = Math.Min(dh, Math.Max(1, Environment.ProcessorCount * 2));
                    Parallel.For(0, batches,
                                 i => JJRows(s, w, h, o, dw, dh, l, GridSize, a, dh * i / batches,
                                             dh * (i + 1) / batches, samples, winPtr, win.Length));
                }
            }
            finally
            {
                foreach (var p in pins)
                    p.Free();
            }
        }
        internal static unsafe Bitmap BitmapOf(byte[] raw, int w, int h)
        {
            var bmp = new Bitmap(w, h, PixelFormat.Format24bppRgb);
            var data = bmp.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.WriteOnly, PixelFormat.Format24bppRgb);
            try
            {
                fixed(byte *src = raw)
                {
                    for (int j = 0; j < h; j++)
                    {
                        byte *d = (byte *)data.Scan0 + j * data.Stride;
                        ushort *s = (ushort *)src + 3 * w * j;
                        for (int i = 0; i < w; i++, s += 3, d += 3)
                        {
                            d[0] = (byte)((s[2] + 128) / 257);
                            d[1] = (byte)((s[1] + 128) / 257);
                            d[2] = (byte)((s[0] + 128) / 257);
                        }
                    }
                }
            }
            finally
            {
                bmp.UnlockBits(data);
            }
            return bmp;
        }
    }
}
