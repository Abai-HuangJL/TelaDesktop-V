import { useEffect, useState } from "react";
import { api } from "../../lib/api";

const VIDEO_EXT = /\.(mp4|mov|mkv|webm|avi|m4v)$/i;
const AUDIO_EXT = /\.(wav|mp3|flac|m4a|aac|ogg|opus)$/i;

type MediaKind = "video" | "audio" | "unknown";

export function mediaKind(path: string): MediaKind {
  if (VIDEO_EXT.test(path)) return "video";
  if (AUDIO_EXT.test(path)) return "audio";
  return "unknown";
}

function kindOf(path: string): MediaKind {
  return mediaKind(path);
}

/**
 * Inline audio/video preview for a freely chosen local path. Served through
 * `/api/media/preview`, which admits the model / output / data roots and any
 * path just picked through the native dialog. Falls back to a hint when the
 * file cannot be decoded in the WebView.
 */
export function MediaFilePreview({ path, className }: { path: string; className?: string }) {
  const [broken, setBroken] = useState(false);
  const trimmed = path.trim();

  // Reset the failure state when the selected file changes; otherwise a
  // previous decode error would keep the next file stuck on the fallback hint.
  useEffect(() => {
    setBroken(false);
  }, [trimmed]);

  if (!trimmed) return null;
  const kind = kindOf(trimmed);
  if (kind === "unknown") return null;

  if (broken) {
    return (
      <div className="media-preview is-missing muted small">
        无法在应用内预览，请确认文件编码可被当前环境播放。
      </div>
    );
  }

  const src = api.mediaUrl(trimmed);

  if (kind === "video") {
    return (
      <video
        className={`media-file-video${className ? ` ${className}` : ""}`}
        src={src}
        controls
        controlsList="nodownload"
        preload="metadata"
        onError={() => setBroken(true)}
      >
        无法在应用内播放该视频。
      </video>
    );
  }

  return (
    <audio
      className={`media-file-audio${className ? ` ${className}` : ""}`}
      src={src}
      controls
      controlsList="nodownload"
      preload="metadata"
      onError={() => setBroken(true)}
    >
      无法在应用内播放该音频。
    </audio>
  );
}
