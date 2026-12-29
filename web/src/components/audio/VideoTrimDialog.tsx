import { useCallback, useEffect, useRef, useState } from "react";
import { Scissors, Square, Play } from "lucide-react";
import { api } from "../../lib/api";
import { Button, Modal } from "../ui";

const HANDLE_PX = 9;
const MIN_GAP = 0.05;

type DragTarget = "start" | "end" | null;

function fmtTime(t: number): string {
  if (!Number.isFinite(t) || t < 0) t = 0;
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${String(m).padStart(2, "0")}:${s.toFixed(1).padStart(4, "0")}`;
}

/**
 * Minimal video cutter: previews the source in a native <video> player, lets
 * the user drag a start/end handle along a plain timeline, audition the slice,
 * and then asks the backend to ffmpeg-cut it into an MP4. Kept separate from
 * the audio waveform dialog so the audio path can be reverted independently.
 */
export function VideoTrimDialog({
  open,
  sourcePath,
  onClose,
  onTrimmed,
}: {
  open: boolean;
  sourcePath: string;
  onClose: () => void;
  onTrimmed: (path: string) => void;
}) {
  const [duration, setDuration] = useState(0);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [sel, setSel] = useState<[number, number]>([0, 0]);
  const [busy, setBusy] = useState(false);
  const [playing, setPlaying] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef<DragTarget>(null);
  const selRef = useRef<[number, number]>(sel);
  selRef.current = sel;

  const stopPlayback = useCallback(() => {
    const v = videoRef.current;
    if (v && !v.paused) v.pause();
    setPlaying(false);
  }, []);

  // Reset state whenever the dialog opens with a fresh path.
  useEffect(() => {
    if (!open || !sourcePath) return;
    setReady(false);
    setError("");
    setDuration(0);
    setSel([0, 0]);
    setPlaying(false);
  }, [open, sourcePath]);

  useEffect(() => {
    if (!open) stopPlayback();
  }, [open, stopPlayback]);

  const onLoaded = () => {
    const v = videoRef.current;
    if (!v || !Number.isFinite(v.duration)) return;
    setDuration(v.duration);
    setSel([0, v.duration]);
    setReady(true);
  };

  const onTimeUpdate = () => {
    const v = videoRef.current;
    if (!v) return;
    const [, e] = selRef.current;
    if (v.currentTime >= e - 0.05) {
      v.pause();
      setPlaying(false);
    }
  };

  const onError = () => {
    setError("视频加载失败，请检查文件是否可正常播放。");
    setReady(false);
  };

  const timeToX = (t: number) => {
    if (!duration) return 0;
    return (t / duration) * (trackRef.current?.clientWidth || 0);
  };
  const xToTime = (x: number) => {
    if (!duration) return 0;
    const w = trackRef.current?.clientWidth || 1;
    return Math.min(duration, Math.max(0, (x / w) * duration));
  };

  const pickTarget = (x: number): DragTarget => {
    const xs = timeToX(sel[0]);
    const xe = timeToX(sel[1]);
    if (Math.abs(x - xs) <= HANDLE_PX) return "start";
    if (Math.abs(x - xe) <= HANDLE_PX) return "end";
    return Math.abs(x - xs) <= Math.abs(x - xe) ? "start" : "end";
  };

  const onPointerDown = (ev: React.PointerEvent<HTMLDivElement>) => {
    if (!ready) return;
    const rect = ev.currentTarget.getBoundingClientRect();
    draggingRef.current = pickTarget(ev.clientX - rect.left);
    ev.currentTarget.setPointerCapture(ev.pointerId);
  };

  const onPointerMove = (ev: React.PointerEvent<HTMLDivElement>) => {
    const drag = draggingRef.current;
    if (!drag || !ready) return;
    const rect = ev.currentTarget.getBoundingClientRect();
    const t = xToTime(ev.clientX - rect.left);
    setSel(([s, e]) => {
      if (drag === "start") {
        return [Math.max(0, Math.min(t, e - MIN_GAP)), e];
      }
      return [s, Math.min(duration, Math.max(t, s + MIN_GAP))];
    });
  };

  const onPointerUp = () => {
    draggingRef.current = null;
  };

  const audition = () => {
    const v = videoRef.current;
    if (!v || !ready) return;
    stopPlayback();
    v.currentTime = sel[0];
    void v.play();
    setPlaying(true);
  };

  const confirmTrim = async () => {
    if (!ready || busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await api.audioTrim({
        sourcePath,
        startSec: sel[0],
        endSec: sel[1],
      });
      onTrimmed(result.path);
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const [s, e] = sel;
  const pct = (t: number) => (duration ? `${(t / duration) * 100}%` : "0%");

  return (
    <Modal
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) onClose();
      }}
      title={
        <span className="row gap-2">
          <Scissors size={18} /> 裁剪视频
        </span>
      }
      description="拖动两侧手柄选择保留区间，可先播放选区，确认后裁剪为新的视频片段。"
      size="lg"
      preventClose={busy}
      closeOnOverlayClick={false}
      footer={
        <>
          <span className="trim-range-label">
            选区 {fmtTime(s)} – {fmtTime(e)} · 时长 {(e - s).toFixed(1)} s
          </span>
          <span className="spacer" />
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            取消
          </Button>
          <Button variant="primary" onClick={confirmTrim} loading={busy} disabled={!ready}>
            裁剪并使用
          </Button>
        </>
      }
    >
      {error && !ready && <div className="trim-status trim-error">{error}</div>}
      {open && sourcePath && (
        <video
          ref={videoRef}
          className="trim-video-preview"
          src={api.mediaUrl(sourcePath)}
          preload="metadata"
          controls={playing}
          onLoadedMetadata={onLoaded}
          onTimeUpdate={onTimeUpdate}
          onError={onError}
        />
      )}
      {!error && (
        <div
          ref={trackRef}
          className="trim-timeline"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          <div className="trim-timeline-selection" style={{ left: pct(s), width: pct(e - s) }} />
          <div className="trim-timeline-handle" style={{ left: pct(s) }} />
          <div className="trim-timeline-handle" style={{ left: pct(e) }} />
        </div>
      )}
      <div className="trim-controls">
        <Button
          variant="secondary"
          size="sm"
          icon={playing ? <Square size={14} /> : <Play size={14} />}
          onClick={playing ? stopPlayback : audition}
          disabled={!ready}
        >
          {playing ? "停止预览" : "播放选区"}
        </Button>
        <span className="trim-hint">拖动时间轴两侧手柄调整起止位置</span>
      </div>
    </Modal>
  );
}
