using System;
using System.IO;
using System.Linq;

namespace JingJian
{
    // Shared by the export window, CLI and local assistants. Only recognized profiles
    // may select a muxer or encoder. Extension alone must never turn .m4v into raw MPEG-4.
    internal sealed class ExportFormat
    {
        public string id, ext, codec, label, detail, encoder;
        public bool audio;
        ExportFormat(string id, string ext, string codec, string encoder, string label, string detail,
                     bool audio = false)
        {
            this.id = id;
            this.ext = ext;
            this.codec = codec;
            this.encoder = encoder;
            this.label = label;
            this.detail = detail;
            this.audio = audio;
        }

        internal static readonly ExportFormat[] All = {
            new ExportFormat("mp4", ".mp4", "h264", "libx264", "MP4 · H.264", "8 bit · AAC"),
            new ExportFormat("m4v", ".m4v", "h264", "libx264", "M4V · H.264", "8 bit · AAC"),
            new ExportFormat("mov", ".mov", "h264", "libx264", "MOV · H.264", "8 bit · AAC"),
            new ExportFormat("mkv", ".mkv", "h264", "libx264", "MKV · H.264", "8 bit · AAC"),
            new ExportFormat("hevc", ".mp4", "hevc", "libx265", "MP4 · H.265 / HEVC", "8 bit · AAC"),
            new ExportFormat("webm", ".webm", "vp9", "libvpx-vp9", "WebM · VP9", "8 bit · Opus"),
            new ExportFormat("nvenc", ".mp4", "nvenc", "h264_nvenc", "MP4 · H.264 NVIDIA", "8 bit · AAC"),
            new ExportFormat("prores", ".mov", "prores", "prores_ks", "MOV · ProRes 422 HQ", "10 bit · PCM"),
            new ExportFormat("prores4444", ".mov", "prores4444", "prores_ks", "MOV · ProRes 4444", "4:4:4 · PCM"),
            new ExportFormat("wav", ".wav", "pcm_s24le", "pcm_s24le", "WAV · PCM", "24 bit", true),
            new ExportFormat("m4a", ".m4a", "aac", "aac", "M4A · AAC", "256 kbps", true),
            new ExportFormat("mp3", ".mp3", "mp3", "libmp3lame", "MP3", "256 kbps", true),
            new ExportFormat("flac", ".flac", "flac", "flac", "FLAC", "24 bit", true),
            new ExportFormat("opus", ".opus", "opus", "libopus", "Opus", "160 kbps", true),
            new ExportFormat("aiff", ".aiff", "pcm_s24be", "pcm_s24be", "AIFF · PCM", "24 bit", true)
        };
        internal static ExportFormat ForWindow(bool audio, RenderSettings options)
        {
            string id = String.IsNullOrEmpty(options.format)
                            ? (audio ? "wav" : (options.codec == "h264" ? "mp4" : options.codec))
                            : options.format;
            var f = All.FirstOrDefault(a => a.audio == audio && a.id == id);
            if (f == null)
                throw new Exception(L.T("请选择有效的导出格式。", "Choose a valid export format."));
            options.codec = f.codec;
            return f;
        }
        internal static ExportFormat ForOutput(string output, bool audio, string codec = "")
        {
            var ext = Path.GetExtension(output).ToLowerInvariant();
            if (audio && ext == ".aif")
                ext = ".aiff";
            if (String.IsNullOrEmpty(codec) && !audio)
                codec = ext == ".mov" ? "prores" : ext == ".webm" ? "vp9" : "h264";
            var f = All.FirstOrDefault(a => a.audio == audio && a.ext == ext && (audio || a.codec == codec));
            if (f != null)
                return f;
            throw new Exception(
                audio ? L.T("纯音频支持 WAV、M4A、MP3、FLAC、Opus 和 AIFF。",
                            "Audio export supports WAV, M4A, MP3, FLAC, Opus and AIFF.")
                      : L.T("视频扩展名与编码不匹配。请用 formats 查看支持的组合。",
                            "File extension and codec do not match. Use formats for supported combinations."));
        }
    }
}
