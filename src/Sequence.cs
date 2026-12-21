using System;
using System.IO;
using System.Collections.Generic;
using System.Linq;
using System.Threading;

namespace JingJian
{
    // Key times are absolute seconds in the source clip. Trimming or splitting a shot
    // preserves the motion at a given source frame, even when its speed changes.
    public sealed class RegionKey
    {
        public double time, feather = 5, opacity = 100;
        public double[][] points;
    }
    public sealed class Region
    {
        public List<RegionKey> keys = new List<RegionKey>();
        public string interpolation = "linear";
        public Region At(double t)
        {
            if (keys == null || keys.Count == 0)
                return this;
            RegionKey left = keys[0], right = keys[keys.Count - 1];
            foreach (var k in keys)
            {
                if (k.time <= t)
                    left = k;
                if (k.time >= t)
                {
                    right = k;
                    break;
                }
            }
            double u = J.Clamp((t - left.time) / Math.Max(.0000001, right.time - left.time), 0, 1);
            if (interpolation == "smooth")
                u = u * u * (3 - 2 * u);
            if (interpolation == "hold")
                u = 0;
            var r = (Region)MemberwiseClone();
            r.keys = null;
            r.dx = r.dy = 0;
            r.feather = left.feather + (right.feather - left.feather) * u;
            r.opacity = left.opacity + (right.opacity - left.opacity) * u;
            r.points = new double [points.Length][];
            for (int i = 0; i < r.points.Length; i++)
            {
                var a = left.points[i];
                var b = right.points[i];
                r.points[i] = new[] { a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u };
            }
            return r;
        }
        public string name = "选区", kind = "polygon";
        public bool enabled = true, invert = false;
        public double feather = 5, opacity = 100, dx = 0, dy = 0;
        public double[][] points = new double [0][];
        public Grade grade = new Grade();
        public void Fix()
        {
            if (points == null || points.Length < 3 || points.Length > 256)
                throw new Exception(L.T("选区轮廓需要 3 至 256 个坐标点。", "A mask needs 3–256 points."));
            foreach (double[] point in points)
            {
                if (point == null || point.Length != 2)
                    throw new Exception(L.T("选区坐标格式不正确。", "Invalid mask coordinates."));
                for (int j = 0; j < 2; j++)
                    point[j] = J.Clamp(point[j], -2, 3);
            }
            if (keys == null)
                keys = new List<RegionKey>();
            if (keys.Count > 4096 || keys.Any(k => k == null))
                throw new Exception(L.T("选区关键帧过多或数据为空。", "Too many mask keyframes or missing data."));
            keys.Sort((a, b) => a.time.CompareTo(b.time));
            double previous = -1;
            foreach (var k in keys)
            {
                if (k.time < 0 || k.time - previous < .0000001 || k.points == null || k.points.Length != points.Length)
                    throw new Exception(L.T("关键帧时间重复或顶点数量与选区不一致。",
                                            "Duplicate keyframe times or a mismatch in the number of mask vertices."));
                previous = k.time;
                k.feather = J.Clamp(k.feather, 0, 50);
                k.opacity = J.Clamp(k.opacity, 0, 100);
                foreach (var p in k.points)
                {
                    if (p == null || p.Length != 2)
                        throw new Exception(L.T("选区关键帧的坐标不完整。", "Incomplete mask keyframe coordinates."));
                    for (int j = 0; j < 2; j++)
                        p[j] = J.Clamp(p[j], -2, 3);
                }
            }
            if (interpolation != "hold" && interpolation != "smooth")
                interpolation = "linear";
            name = J.Limit(name, 48);
            feather = J.Clamp(feather, 0, 50);
            opacity = J.Clamp(opacity, 0, 100);
            dx = J.Clamp(dx, -200, 200);
            dy = J.Clamp(dy, -200, 200);
            if (grade == null)
                grade = new Grade();
            grade.Fix();
            if (!new[] { "ellipse", "rect", "free", "polygon" }.Contains(kind))
                kind = "polygon";
        }
    }
    public sealed class Part
    {
        public string id = Guid.NewGuid().ToString("N"), source = "", sourceName = "";
        public long sourceBytes;
        public int width, height;
        public double duration, fps;
        public bool linked = true;
        public bool lockGrade, lockEdit;
        public List<string> manual = new List<string>();
        public Grade pinnedLook;
        internal Part CopyPath() => (Part)MemberwiseClone();
        public State state = new State();
        public static Part From(Clip c, State s = null)
        {
            var a = new Part { state = s ?? new State() };
            a.Bind(c);
            return a;
        }
        public void Bind(Clip c)
        {
            if (c.audioOnly)
                throw new Exception(L.T("画面轨不能使用纯音频。", "The video track requires video."));
            source = c.path;
            sourceName = c.name;
            sourceBytes = c.bytes;
            width = c.width;
            height = c.height;
            duration = c.duration;
            fps = c.fps;
            if (state == null)
                state = new State();
            state.Fix(c);
        }
        public Clip Meta() => new Clip { width = width, height = height,   duration = duration, fps = fps,
                                         path = source, name = sourceName, bytes = sourceBytes };
    }
    public sealed class Sound
    {
        public string id = Guid.NewGuid().ToString("N"), source = "", sourceName = "";
        public long sourceBytes;
        public double at, start, end = -1, speed = 1, volume = 100, fadeIn = 0, fadeOut = 0, duration;
        public bool muted, lockEdit, reverse;
        public List<string> manual = new List<string>();
        internal Sound CopyPath() => (Sound)MemberwiseClone();
        public double Length => Math.Max(0, end - start) / speed;
        public static Sound From(Clip c, double at, Edit e = null)
        {
            var t = new Sound { at = at };
            if (e != null)
            {
                t.start = e.start;
                t.end = e.end;
                t.speed = e.speed;
                t.reverse = e.reverse;
                t.volume = e.volume;
            }
            t.Bind(c);
            return t;
        }
        public void Bind(Clip c)
        {
            if (!c.audio)
                throw new Exception(c.name + L.T(" 不包含声音轨。", " has no audio track."));
            source = c.path;
            sourceName = c.name;
            sourceBytes = c.bytes;
            duration = c.duration;
            start = J.Clamp(start, 0, Math.Max(0, c.duration - .01));
            end = end < 0 ? c.duration : J.Clamp(end, start + .01, c.duration);
            at = J.Clamp(at, 0, 86400);
            speed = J.Clamp(speed, .25, 4);
            volume = J.Clamp(volume, 0, 200);
            fadeIn = J.Clamp(fadeIn, 0, Length);
            fadeOut = J.Clamp(fadeOut, 0, Length);
        }
    }
    public sealed class BinItem
    {
        public string id = "";
        internal BinItem CopyPath() => (BinItem)MemberwiseClone();
        public string source = "", sourceName = "";
        public long sourceBytes;
        public double start, end = -1;
        public bool favorite;
        public void Bind(Clip c)
        {
            source = c.path;
            sourceName = c.name;
            sourceBytes = c.bytes;
            double min = Math.Min(c.duration, c.audioOnly ? .01 : 1 / Math.Max(1, c.fps));
            start = J.Clamp(start, 0, c.duration - min);
            end = end < 0 ? c.duration : J.Clamp(end, start + min, c.duration);
        }
    }
    public sealed partial class Project
    {
        public List<BinItem> bin = new List<BinItem>();
        public bool blank = false;
        public string canvas = "source", fps = "source";
        public bool IsBlank() => blank && String.IsNullOrEmpty(source) && clips != null && clips.Count == 0;
        public void CheckBlank()
        {
            if (!IsBlank() || format != "jingjian/1" || sounds == null || sounds.Count != 0)
                throw new Exception(L.T("空时间线工程格式不正确。", "Invalid empty timeline."));
            state = state ?? new State();
            active = 0;
            time = 0;
            title = J.Limit(title, 96);
            version = J.Limit(version, 32);
            note = J.Limit(note, 480);
            if (versions == null || history == null || markers == null || luts == null)
                throw new Exception(L.T("工程记录不完整。", "Incomplete project record."));
        }
        public List<Part> clips = new List<Part>();
        public List<Sound> sounds = new List<Sound>();
        public int active = 0;
        public double Total => clips != null && clips.Count > 0? clips.Sum(i => i.state.edit.Length)
            : IsBlank()
                                   ? 0
                                   : state.edit.Length;
        public double Offset => clips == null ? 0 : clips.Take(active).Sum(i => i.state.edit.Length);
        public void Sync(Clip c)
        {
            if (clips == null)
                clips = new List<Part>();
            if (sounds == null)
                sounds = new List<Sound>();
            if (clips.Count > 200 || sounds.Count > 200)
                throw new Exception(L.T("单个工程最多 200 个视频片段和 200 段独立声音。",
                                        "A project supports up to 200 video clips and 200 audio clips."));
            if (clips.Count == 0)
                clips.Add(Part.From(c, state));
            if (active < 0 || active >= clips.Count)
                throw new Exception(L.T("找不到选中的片段。", "Selected clip missing."));
            var part = clips[active];
            part.state = state;
            part.Bind(c);
        }
        public void Select(int index)
        {
            if (index < 0 || index >= clips.Count)
                throw new Exception(L.T("片段序号超出范围。", "Clip index out of range."));
            active = index;
            var a = clips[index];
            state = a.state;
            source = a.source;
            sourceName = a.sourceName;
            sourceBytes = a.sourceBytes;
            time = J.Clamp(time, state.edit.start, state.edit.end);
        }
        public int[] Size(Clip fallback, int edge = 0)
        {
            var first = clips?.FirstOrDefault();
            if (first == null || first.width <= 0 || first.height <= 0)
                return state.edit.Dimensions(fallback, edge);
            return first.state.edit.Dimensions(first.Meta(), edge);
        }
        public IEnumerable<string> Paths(bool archived = false)
        {
            if (!String.IsNullOrWhiteSpace(source))
                yield return source;
            if (archived)
                foreach (var item in bin ?? new List<BinItem>())
                    yield return item.source;
            foreach (var p in clips ?? new List<Part>())
                yield return p.source;
            foreach (var s in sounds ?? new List<Sound>())
                yield return s.source;
            if (archived)
                foreach (var v in versions.Concat(history))
                {
                    if (v.originalBin != null)
                        foreach (var item in v.originalBin)
                            yield return item.source;
                    if (v.clips != null)
                        foreach (var p in v.clips)
                            yield return p.source;
                    if (v.sounds != null)
                        foreach (var s in v.sounds)
                            yield return s.source;
                }
        }
        public void MapPaths(Func<string, string> map)
        {
            if (!String.IsNullOrWhiteSpace(source))
                source = map(source);
            if (bin == null)
                bin = new List<BinItem>();
            foreach (var item in bin)
                item.source = map(item.source);
            foreach (var p in clips ?? new List<Part>())
                p.source = map(p.source);
            foreach (var s in sounds ?? new List<Sound>())
                s.source = map(s.source);
            foreach (var v in versions.Concat(history))
            {
                if (v.originalBin != null)
                    foreach (var item in v.originalBin)
                        item.source = map(item.source);
                if (v.clips != null)
                    foreach (var p in v.clips)
                        p.source = map(p.source);
                if (v.sounds != null)
                    foreach (var s in v.sounds)
                        s.source = map(s.source);
            }
        }
        public void BindAll(IDictionary<string, Clip> table)
        {
            Clip Find(string path)
            {
                if (String.IsNullOrWhiteSpace(path) || !table.TryGetValue(path, out var z))
                    throw new Exception(L.T("找不到已打开的素材，请重新关联 ", "Source unavailable. Relink ") +
                                        Path.GetFileName(path));
                return z;
            }
            if (bin == null)
                bin = new List<BinItem>();
            EnsureIds();
            foreach (var item in bin)
                if (table.TryGetValue(item.source, out var meta))
                    item.Bind(meta);
            if (IsBlank())
            {
                CheckBlank();
                return;
            }
            Fix(Find(source));
            foreach (var part in clips)
                part.Bind(Find(part.source));
            foreach (var s in sounds)
                s.Bind(Find(s.source));
            if (Total > 86400)
                throw new Exception(L.T("工程总长度超出 24 小时。", "Project duration exceeds 24 hours."));
            if (clips.Select(z => z.id).Distinct().Count() != clips.Count ||
                sounds.Select(z => z.id).Distinct().Count() != sounds.Count)
                throw new Exception(L.T("片段编号重复。", "Duplicate clip ID."));
        }
        public Dictionary<string, Clip> ReadClips(CancellationToken ct)
        {
            var table = new Dictionary<string, Clip>(StringComparer.OrdinalIgnoreCase);
            foreach (var path in Paths().Distinct(StringComparer.OrdinalIgnoreCase))
                table[path] = Media.Probe(path, ct);
            BindAll(table);
            return table;
        }
        IEnumerable<State> States()
        {
            yield return state;
            foreach (var p in clips ?? new List<Part>())
                yield return p.state;
            foreach (var v in versions.Concat(history))
            {
                yield return v.state;
                if (v.clips != null)
                    foreach (var a in v.clips)
                        yield return a.state;
            }
        }
        public IEnumerable<string> LutIds() => States()
                                                   .Where(s => s != null)
                                                   .SelectMany(s => (s.regions ?? new List<Region>())
                                                                        .Where(q => q?.grade != null)
                                                                        .Select(q => q.grade.lut)
                                                                        .Concat(new[] { s.grade?.lut }))
                                                   .Concat(LookIds())
                                                   .Where(id => !string.IsNullOrWhiteSpace(id))
                                                   .Distinct();
        public Step Snapshot(string name)
        {
            return new Step { name = name,
                              empty = IsBlank(),
                              look = J.Clone(look),
                              manualLook = new List<string>(manualLook),
                              note = note,
                              at = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"),
                              time = time,
                              state = J.Clone(state),
                              active = active,
                              clips = J.Clone(clips),
                              sounds = J.Clone(sounds),
                              markers = J.Clone(markers),
                              version = version };
        }
    }
}
