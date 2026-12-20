using System;
using System.IO;
using System.Text;
using System.Linq;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Text;

namespace JingJian
{
    internal static class Report
    {
        public static readonly Color Ink = Color.FromArgb(28, 34, 36), Gray = Color.FromArgb(90, 99, 101),
                                     Accent = Color.FromArgb(0, 111, 96), Rule = Color.FromArgb(199, 207, 205),
                                     Paper = Color.FromArgb(249, 250, 248);
        static readonly string[] Hues = { "红", "橙", "黄", "绿", "青", "蓝", "紫", "洋红" };
        public static Font FontAt(float size, bool bold = false,
                                  bool numeric = false) => new Font(numeric ? "Consolas" : "Microsoft YaHei UI", size,
                                                                    bold? FontStyle.Bold: FontStyle.Regular,
                                                                    GraphicsUnit.Pixel);
        static StringFormat TextFormat(bool end = false, bool oneLine = true)
        {
            var f = new StringFormat { Alignment = end ? StringAlignment.Far : StringAlignment.Near,
                                       LineAlignment = StringAlignment.Center,
                                       Trimming = StringTrimming.EllipsisCharacter };
            if (oneLine)
                f.FormatFlags = StringFormatFlags.NoWrap;
            return f;
        }
        static void Txt(Graphics g, string s, float x, float y, float w, float h, float px, Color color,
                        bool bold = false, bool end = false, bool numeric = false, bool single = true)
        {
            using (var font = FontAt(px, bold, numeric)) using (var br = new SolidBrush(color)) using (
                var fmt = TextFormat(end, single)) g.DrawString(s ?? "", font, br, new RectangleF(x, y, w, h), fmt);
        }
        static void RuleAt(Graphics g, int y, int right)
        {
            using (var p = new Pen(Rule, 2)) g.DrawLine(p, 76, y, right, y);
        }
        static void Picture(Graphics g, Image im, int x, int y, int w, int h)
        {
            using (var ia = new ImageAttributes())
            {
                ia.SetWrapMode(WrapMode.TileFlipXY);
                g.DrawImage(im, new Rectangle(x, y, w, h), 0, 0, im.Width, im.Height, GraphicsUnit.Pixel, ia);
            }
        }
        public static string Signed(double value) => value > 0? "+" + J.F(value) : J.F(value);
        public static List<string> Changes(Project p, Clip c, LutBank bank, bool detail)
        {
            var gr = p.state.grade;
            var e = p.state.edit;
            var arr = new List<string>();
            if (!string.IsNullOrWhiteSpace(gr.lut) && gr.lutMix > 0)
                arr.Add(detail ? "LUT " + bank.Find(gr.lut).name + " " + J.F(gr.lutMix) + "%" : "应用色彩转换");
            if (gr.inputBlack > 0 || gr.inputWhite < 100)
                arr.Add(detail ? "输入黑白场 " + J.F(gr.inputBlack) + " / " + J.F(gr.inputWhite)
                               : "重新设定黑白场，拉开影调层次");
            Action<string, double, string, string> add = (label, v, pos, neg) =>
            {
                if (Math.Abs(v) > .0001)
                    arr.Add(detail ? label + " " + Signed(v) : v > 0 ? pos : neg);
            };
            add("曝光 EV", gr.exposure, "提亮整体画面", "降低整体曝光");
            add("对比度", gr.contrast, "增强对比", "柔化反差");
            add("中间调", gr.midtones, "提亮中间调", "压低中间调");
            add("高光", gr.highlights, "提亮高光", "压低高光");
            add("阴影", gr.shadows, "提亮暗部", "加深阴影");
            add("白色", gr.whites, "提高亮部白点", "收敛最亮区域");
            add("黑色", gr.blacks, "抬高黑位", "加深黑位");
            add("高光柔化", gr.rolloff, "柔化高光过渡", "");
            add("色温", gr.temperature, "色调偏暖", "色调偏冷");
            add("色调", gr.tint, "减少绿色偏色", "向绿色微调");
            add("饱和度", gr.saturation, "增加色彩浓度", "降低饱和度");
            add("自然饱和度", gr.vibrance, "增强低饱和区域", "淡化低饱和区域");
            add("褪色", gr.fade, "淡化深色", "");
            var hs = Enumerable.Range(0, 8).Where(i => gr.hsl[i].Any(x => x != 0)).Select(i => Hues[i]).ToArray();
            if (hs.Length > 0)
                arr.Add("分色调整（" + string.Join("、", hs) + "）");
            if (gr.curves.Any(a => a.Any(z => Math.Abs(z[0] - z[1]) > .00001)))
                arr.Add("调整色调曲线");
            if (gr.wheels.Any(a => a.Any(x => x != 0)))
                arr.Add("调整分区色彩");
            if (gr.intensity < 100)
                arr.Add("调色强度 " + J.F(gr.intensity) + "%");
            if (gr.intensity == 0)
            {
                arr.Clear();
                arr.Add("原色输出");
            }
            foreach (var r in p.state.regions.Where(a => a.enabled && a.opacity > 0))
                arr.Add("局部调整（" + r.name + (detail ? "，羽化 " + J.F(r.feather) + "%" : "") + "）");
            if (p.clips.Count > 1)
                arr.Add(p.clips.Count + " 段画面");
            if (p.sounds.Count > 0)
                arr.Add(p.sounds.Count + " 段独立声音");
            if (e.turn != 0 || e.first.angle != 0)
                arr.Add("旋转 " + J.F(e.turn * 90 + e.first.angle) + "°");
            if (e.flipX || e.flipY)
                arr.Add("镜像翻转");
            if (p.clips.Count > 0 && p.clips[0].state.edit.canvas != "source")
                arr.Add("画幅 " + p.clips[0].state.edit.canvas.Replace("custom:", ""));
            if (e.first.zoom != 100)
                arr.Add("缩放 " + J.F(e.first.zoom) + "%");
            if (e.first.x != 0 || e.first.y != 0)
                arr.Add(detail ? "位移 " + Signed(e.first.x) + "% / " + Signed(e.first.y) + "%" : "调整画面位置");
            if (e.motion)
                arr.Add("起止运镜");
            if (Math.Abs(e.speed - 1) > .001)
                arr.Add("变速 " + J.F(e.speed) + "×");
            if (e.start > 0 || e.end < c.duration - .001)
                arr.Add("截取 " + J.Time(e.start) + " 至 " + J.Time(e.end));
            if (c.audio && e.volume != 100)
                arr.Add(e.volume == 0 ? "静音" : "音量 " + J.F(e.volume) + "%");
            if (arr.Count == 0)
                arr.Add("保留原始画面");
            return arr;
        }
        static int BlockHeight(Graphics g, string s, int w, int px)
        {
            if (String.IsNullOrWhiteSpace(s))
                return 0;
            using (var f = FontAt(px)) using (var fmt = TextFormat(false, false)) return 10 +
                (int)Math.Ceiling(g.MeasureString(s, f, w, fmt).Height);
        }
        public static Bitmap Sheet(Clip c, Project p, LutBank bank, Stills image, bool detail)
        {
            var a = image.before;
            var b = image.after;
            double ra = (double)a.Width / a.Height, rb = (double)b.Width / b.Height;
            bool side = ra < 1.25 && rb < 1.25;
            int width = side ? 2160 : 1920, pad = 76, space = 36;
            int body = width - pad * 2;
            int column = side ? (body - space) / 2 : body;
            int aw = (int)Math.Min(column, Math.Round(ra * (side ? 1830 : 1480))),
                bw = (int)Math.Min(column, Math.Round(rb * (side ? 1830 : 1480)));
            int ah = (int)Math.Round(aw / ra), bh = (int)Math.Round(bw / rb);
            int top = 240, imageTop = top + 80, top2 = side ? top : imageTop + ah + 35;
            int noteTop = side ? imageTop + Math.Max(ah, bh) + 58 : top2 + 80 + bh + 58;
            string comment = (p.note ?? "").Trim().Replace("\r", "");
            string values = string.Join("   ·   ", Changes(p, c, bank, detail));
            if (comment.Length == 0)
            {
                comment = values;
                values = "";
            }
            else if (!detail)
                values = "";
            int noteH, detailH;
            using (var tmp = new Bitmap(1, 1)) using (var measuring = Graphics.FromImage(tmp))
            {
                noteH = BlockHeight(measuring, comment, body, 43);
                detailH = BlockHeight(measuring, values, body, 33);
            }
            int height = noteTop + 90 + noteH + (detailH > 0 ? detailH + 26 : 0) + 145;
            var bmp = new Bitmap(width, height, PixelFormat.Format24bppRgb);
            using (var gr = Graphics.FromImage(bmp))
            {
                gr.Clear(Paper);
                gr.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
                gr.SmoothingMode = SmoothingMode.HighQuality;
                gr.InterpolationMode = InterpolationMode.HighQualityBicubic;
                gr.PixelOffsetMode = PixelOffsetMode.HighQuality;
                string title = string.IsNullOrWhiteSpace(p.title) ? "镜头调色" : p.title.Trim();
                using (var mark = new SolidBrush(Accent)) gr.FillRectangle(mark, pad, 66, 12, 62);
                Txt(gr, title, pad + 32, 36, body - 540, 114, 66, Ink, true);
                Txt(gr, p.version, width - pad - 510, 42, 510, 103, 50, Accent, true, true);
                Txt(gr, "调色对比     /     成片时间", pad, 142, body - 500, 64, 36, Gray);
                Txt(gr, J.Time(p.Offset + Math.Max(0, (p.time - p.state.edit.start) / p.state.edit.speed)),
                    width - pad - 490, 140, 490, 64, 39, Gray, false, true, true);
                RuleAt(gr, 228, width - pad);
                Action<int, int, string, int, int> label = (x, y, name, w, h) =>
                {
                    Txt(gr, name, x, y, 390, 72, 38, Ink, true);
                    Txt(gr, w + " × " + h, x + 400, y + 1, column - 400, 72, 33, Gray, false, true, true);
                };
                label(pad, top, "01    原始颜色", p.Size(c)[0], p.Size(c)[1]);
                int x2 = side ? pad + column + space : pad;
                var size = p.Size(c);
                label(x2, top2, "02    精修效果", size[0], size[1]);
                int y1 = imageTop + (side ? (Math.Max(ah, bh) - ah) / 2 : 0),
                    y2 = top2 + 80 + (side ? (Math.Max(ah, bh) - bh) / 2 : 0);
                Picture(gr, a, pad + (column - aw) / 2, y1, aw, ah);
                Picture(gr, b, x2 + (column - bw) / 2, y2, bw, bh);
                Txt(gr, "修改说明", pad, noteTop - 8, body, 68, 41, Accent, true);
                Txt(gr, comment, pad, noteTop + 78, body, noteH, 43, Ink, false, false, false, false);
                if (detailH > 0)
                    Txt(gr, values, pad, noteTop + 78 + noteH + 26, body, detailH, 33, Gray, false, false, false,
                        false);
                RuleAt(gr, height - 101, width - pad);
                Txt(gr, "镜笺     /     镜头调色记录", pad, height - 90, body - 720, 70, 31, Gray);
                Txt(gr, "成片时长    " + J.Time(p.Total), width - pad - 710, height - 90, 710, 70, 31, Gray, false,
                    true);
            }
            return bmp;
        }
        public static string Preview(Image im, int max = 1120)
        {
            double q = Math.Min(1, max / (double)Math.Max(im.Width, im.Height));
            using (var thumb = new Bitmap(Math.Max(1, (int)(im.Width * q)), Math.Max(1, (int)(im.Height * q)))) using (
                var ms = new MemoryStream())
            {
                using (var gr = Graphics.FromImage(thumb))
                {
                    gr.InterpolationMode = InterpolationMode.HighQualityBicubic;
                    Picture(gr, im, 0, 0, thumb.Width, thumb.Height);
                }
                thumb.Save(ms, ImageFormat.Png);
                return Convert.ToBase64String(ms.ToArray());
            }
        }
    }
}
