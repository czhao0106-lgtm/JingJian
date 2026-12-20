using System;
using System.IO;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
class Brand
{
    static GraphicsPath Round(float x, float y, float w, float h, float r)
    {
        GraphicsPath p = new GraphicsPath();
        p.AddArc(x, y, 2 * r, 2 * r, 180, 90);
        p.AddArc(x + w - 2 * r, y, 2 * r, 2 * r, 270, 90);
        p.AddArc(x + w - 2 * r, y + h - 2 * r, 2 * r, 2 * r, 0, 90);
        p.AddArc(x, y + h - 2 * r, 2 * r, 2 * r, 90, 90);
        p.CloseFigure();
        return p;
    }
    static void Main()
    {
        using (var bmp = new Bitmap(256, 256, PixelFormat.Format32bppArgb))
        {
            using (var g = Graphics.FromImage(bmp))
            {
                g.SmoothingMode = SmoothingMode.AntiAlias;
                var a = Color.FromArgb(128, 228, 193);
                var ink = Color.FromArgb(18, 52, 45);
                var dark = Color.FromArgb(45, 136, 111);
                using (var p = Round(9, 9, 238, 238, 58)) using (var b = new SolidBrush(a)) g.FillPath(b, p);
                using (var b = new SolidBrush(ink)) using (var p = Round(46, 63, 164, 130, 20)) g.FillPath(b, p);
                using (var b = new SolidBrush(dark)) g.FillPolygon(
                    b, new[] { new Point(161, 63), new Point(189, 63), new Point(113, 193), new Point(85, 193) });
                using (var b = new SolidBrush(Color.FromArgb(227, 255, 246))) g.FillPolygon(
                    b, new[] { new Point(141, 60), new Point(169, 60), new Point(91, 196), new Point(63, 196) });
                using (var b = new SolidBrush(a)) g.FillEllipse(b, 159, 139, 29, 29);
            }
            bmp.Save("ui/logo.png", ImageFormat.Png);
            var png = File.ReadAllBytes("ui/logo.png");
            using (var f = new BinaryWriter(File.Create("assets/jingjian.ico")))
            {
                f.Write((short)0);
                f.Write((short)1);
                f.Write((short)1);
                f.Write(0);
                f.Write((short)1);
                f.Write((short)32);
                f.Write(png.Length);
                f.Write(22);
                f.Write(png);
            }
        }
    }
}