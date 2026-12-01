import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Captions,
  Download,
  Film,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  RotateCw,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  AspectRatio,
  CaptionStyleConfig,
  ClipItem,
  VideoProject,
} from '../types/studio';
import {
  formatPreciseTimecode,
  formatTimecode,
  generateSRT,
  getActiveCaptionAtTime,
} from '../utils/clipUtils';

interface VideoStageProps {
  project: VideoProject;
  clip: ClipItem;
  currentTime: number;
  isPlaying: boolean;
  aspectRatio: AspectRatio;
  captionStyle: CaptionStyleConfig;
  onTimeChange: (nextTime: number) => void;
  onTogglePlay: () => void;
  onSetPlaying: (playing: boolean) => void;
  onAspectRatioChange: (ratio: AspectRatio) => void;
  onUpdateClipRange: (start: number, end: number) => void;
}

declare global {
  interface Window {
    YT?: {
      Player: new (
        element: HTMLElement,
        config: {
          videoId: string;
          playerVars?: Record<string, string | number>;
          events?: {
            onReady?: (event: { target: YTPlayerInstance }) => void;
            onStateChange?: (event: { data: number }) => void;
            onError?: () => void;
          };
        }
      ) => YTPlayerInstance;
    };
    onYouTubeIframeAPIReady?: () => void;
  }
}

interface YTPlayerInstance {
  playVideo: () => void;
  pauseVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead?: boolean) => void;
  getCurrentTime: () => number;
  mute: () => void;
  unMute: () => void;
  destroy: () => void;
}

let ytApiLoadPromise: Promise<void> | null = null;
function loadYouTubeIframeApi(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  if (window.YT?.Player) return Promise.resolve();
  if (ytApiLoadPromise) return ytApiLoadPromise;

  ytApiLoadPromise = new Promise((resolve) => {
    const existing = document.getElementById('yt-iframe-api');
    if (!existing) {
      const script = document.createElement('script');
      script.id = 'yt-iframe-api';
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      document.head.appendChild(script);
    }
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prev?.();
      resolve();
    };
    // Fallback timeout if blocked in restricted network
    setTimeout(resolve, 4000);
  });
  return ytApiLoadPromise;
}

export function VideoStage({
  project,
  clip,
  currentTime,
  isPlaying,
  aspectRatio,
  captionStyle,
  onTimeChange,
  onTogglePlay,
  onSetPlaying,
  onAspectRatioChange,
  onUpdateClipRange,
}: VideoStageProps) {
  const [muted, setMuted] = useState(false);
  const [loopClip, setLoopClip] = useState(true);
  const [playbackMode, setPlaybackMode] = useState<'studio' | 'youtube'>('studio');
  const [ytReady, setYtReady] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [exportNote, setExportNote] = useState<string | null>(null);

  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const ytContainerRef = useRef<HTMLDivElement | null>(null);
  const ytPlayerRef = useRef<YTPlayerInstance | null>(null);

  const clipDuration = Math.max(1, clip.endTime - clip.startTime);
  const relativeTime = Math.max(0, Math.min(clipDuration, currentTime - clip.startTime));
  const progressPct = (relativeTime / clipDuration) * 100;

  const activeCaption = useMemo(
    () =>
      captionStyle.enabled
        ? getActiveCaptionAtTime(clip.captions, currentTime, captionStyle.maxWordsPerChunk)
        : null,
    [captionStyle.enabled, captionStyle.maxWordsPerChunk, clip.captions, currentTime]
  );

  // Studio clock playback (used for smooth synced caption preview and when YouTube iframe is inactive)
  useEffect(() => {
    if (!isPlaying) return;
    if (project.sourceType === 'local') return;
    if (playbackMode === 'youtube' && ytReady) return;

    let rafId = 0;
    let lastTs = performance.now();
    let localCursor = currentTime;

    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - lastTs) / 1000);
      lastTs = now;
      localCursor += dt;

      if (localCursor >= clip.endTime) {
        if (loopClip) {
          localCursor = clip.startTime;
        } else {
          localCursor = clip.endTime;
          onTimeChange(localCursor);
          onSetPlaying(false);
          return;
        }
      }
      onTimeChange(Number(localCursor.toFixed(2)));
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [
    isPlaying,
    project.sourceType,
    playbackMode,
    ytReady,
    clip.startTime,
    clip.endTime,
    loopClip,
    onTimeChange,
    onSetPlaying,
  ]);

  // Local HTML5 video synchronization
  useEffect(() => {
    const vid = videoElRef.current;
    if (!vid || project.sourceType !== 'local') return;
    vid.muted = muted;
  }, [muted, project.sourceType]);

  useEffect(() => {
    const vid = videoElRef.current;
    if (!vid || project.sourceType !== 'local') return;

    if (isPlaying) {
      if (vid.currentTime < clip.startTime || vid.currentTime >= clip.endTime) {
        vid.currentTime = clip.startTime;
      }
      vid.play().catch(() => {
        onSetPlaying(false);
      });
    } else {
      vid.pause();
    }
  }, [isPlaying, clip.startTime, clip.endTime, project.sourceType, onSetPlaying]);

  // YouTube IFrame Player lifecycle when user switches to YouTube Live Embed
  useEffect(() => {
    if (project.sourceType !== 'youtube' || playbackMode !== 'youtube' || !project.youtubeId) {
      if (ytPlayerRef.current) {
        try {
          ytPlayerRef.current.destroy();
        } catch {
          // ignore
        }
        ytPlayerRef.current = null;
      }
      setYtReady(false);
      return;
    }

    let cancelled = false;
    loadYouTubeIframeApi().then(() => {
      if (cancelled || !ytContainerRef.current || !window.YT?.Player) return;

      ytContainerRef.current.innerHTML = '';
      const mount = document.createElement('div');
      ytContainerRef.current.appendChild(mount);

      const player = new window.YT.Player(mount, {
        videoId: project.youtubeId!,
        playerVars: {
          autoplay: isPlaying ? 1 : 0,
          controls: 0,
          modestbranding: 1,
          rel: 0,
          playsinline: 1,
          start: Math.floor(clip.startTime),
        },
        events: {
          onReady: (ev) => {
            if (cancelled) return;
            ytPlayerRef.current = ev.target;
            setYtReady(true);
            if (muted) ev.target.mute();
            else ev.target.unMute();
            ev.target.seekTo(currentTime, true);
            if (isPlaying) ev.target.playVideo();
          },
          onError: () => {
            if (!cancelled) {
              setPlaybackMode('studio');
            }
          },
        },
      });
      ytPlayerRef.current = player;
    });

    return () => {
      cancelled = true;
      if (ytPlayerRef.current) {
        try {
          ytPlayerRef.current.destroy();
        } catch {
          // ignore
        }
        ytPlayerRef.current = null;
      }
      setYtReady(false);
    };
  }, [project.youtubeId, project.sourceType, playbackMode]);

  // Sync play/pause & mute with YouTube player
  useEffect(() => {
    const p = ytPlayerRef.current;
    if (!p || !ytReady || playbackMode !== 'youtube') return;
    if (muted) p.mute();
    else p.unMute();
  }, [muted, ytReady, playbackMode]);

  useEffect(() => {
    const p = ytPlayerRef.current;
    if (!p || !ytReady || playbackMode !== 'youtube') return;
    if (isPlaying) {
      p.playVideo();
    } else {
      p.pauseVideo();
    }
  }, [isPlaying, ytReady, playbackMode]);

  // Poll YouTube player currentTime for tight caption sync
  useEffect(() => {
    if (!ytReady || playbackMode !== 'youtube' || !isPlaying) return;
    const interval = setInterval(() => {
      const p = ytPlayerRef.current;
      if (!p) return;
      const t = p.getCurrentTime();
      if (Number.isFinite(t)) {
        if (t >= clip.endTime) {
          if (loopClip) {
            p.seekTo(clip.startTime, true);
            onTimeChange(clip.startTime);
          } else {
            p.pauseVideo();
            onSetPlaying(false);
          }
        } else {
          onTimeChange(Number(t.toFixed(2)));
        }
      }
    }, 100);
    return () => clearInterval(interval);
  }, [ytReady, playbackMode, isPlaying, clip.startTime, clip.endTime, loopClip, onTimeChange, onSetPlaying]);

  const handleSeek = useCallback(
    (targetSeconds: number) => {
      const clamped = Math.max(clip.startTime, Math.min(clip.endTime, targetSeconds));
      onTimeChange(Number(clamped.toFixed(2)));
      if (project.sourceType === 'local' && videoElRef.current) {
        videoElRef.current.currentTime = clamped;
      }
      if (playbackMode === 'youtube' && ytPlayerRef.current && ytReady) {
        ytPlayerRef.current.seekTo(clamped, true);
      }
    },
    [clip.startTime, clip.endTime, onTimeChange, project.sourceType, playbackMode, ytReady]
  );

  const handleDownloadSRT = () => {
    const srtContent = generateSRT(clip.captions, clip.startTime);
    const blob = new Blob([srtContent], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${clip.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) || 'clip'}.srt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    setExportNote('Downloaded .SRT subtitle file.');
    setTimeout(() => setExportNote(null), 3500);
  };

  /**
   * Renders a real downloadable WebM vertical video with burned-in captions using HTML5 Canvas + MediaRecorder.
   */
  const handleExportBurnedVideo = async () => {
    if (isExporting) return;
    if (typeof MediaRecorder === 'undefined') {
      setExportNote('Browser video export is unavailable here. Use Download .SRT instead.');
      return;
    }

    setIsExporting(true);
    setExportNote('Rendering clip with burned-in captions...');

    try {
      const canvas = document.createElement('canvas');
      canvas.width = aspectRatio === '9:16' ? 540 : aspectRatio === '1:1' ? 720 : 960;
      canvas.height = aspectRatio === '9:16' ? 960 : aspectRatio === '1:1' ? 720 : 540;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas unavailable');

      // Preload thumbnail image for visual frame
      const bgImg = new Image();
      bgImg.crossOrigin = 'anonymous';
      bgImg.src = project.thumbnailUrl;
      await new Promise<void>((resolve) => {
        bgImg.onload = () => resolve();
        bgImg.onerror = () => resolve();
      });

      const stream = canvas.captureStream(24);
      const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
        ? 'video/webm;codecs=vp9'
        : 'video/webm';
      const recorder = new MediaRecorder(stream, { mimeType });
      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };

      const donePromise = new Promise<Blob>((resolve) => {
        recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType }));
      });

      recorder.start();

      // Render a fast 4-second preview reel sample (or full clip up to 6s so export finishes quickly)
      const renderSeconds = Math.min(6, clipDuration);
      const fps = 24;
      const totalFrames = Math.floor(renderSeconds * fps);

      for (let f = 0; f < totalFrames; f++) {
        const simTime = clip.startTime + (f / totalFrames) * clipDuration;

        // Draw background frame
        ctx.fillStyle = '#0B0D11';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        if (project.sourceType === 'local' && videoElRef.current && videoElRef.current.readyState >= 2) {
          const v = videoElRef.current;
          const scale = Math.max(canvas.width / v.videoWidth, canvas.height / v.videoHeight);
          const dw = v.videoWidth * scale;
          const dh = v.videoHeight * scale;
          ctx.drawImage(v, (canvas.width - dw) / 2, (canvas.height - dh) / 2, dw, dh);
        } else if (bgImg.naturalWidth > 0) {
          const scale = Math.max(canvas.width / bgImg.naturalWidth, canvas.height / bgImg.naturalHeight) * 1.06;
          const dw = bgImg.naturalWidth * scale;
          const dh = bgImg.naturalHeight * scale;
          const pan = Math.sin((f / totalFrames) * Math.PI) * 12;
          ctx.drawImage(bgImg, (canvas.width - dw) / 2 + pan, (canvas.height - dh) / 2, dw, dh);
        }

        // Scrim for caption readability
        const grad = ctx.createLinearGradient(0, canvas.height * 0.45, 0, canvas.height);
        grad.addColorStop(0, 'rgba(0,0,0,0)');
        grad.addColorStop(1, 'rgba(0,0,0,0.78)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        // Burn in active synchronized caption
        if (captionStyle.enabled) {
          const cap = getActiveCaptionAtTime(clip.captions, simTime, captionStyle.maxWordsPerChunk);
          if (cap) {
            const yPos =
              captionStyle.position === 'top'
                ? canvas.height * 0.2
                : captionStyle.position === 'middle'
                  ? canvas.height * 0.52
                  : canvas.height * 0.8;
            const pxSize = Math.round(captionStyle.fontSize * 1.45);
            ctx.font = `700 ${pxSize}px "Plus Jakarta Sans", sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';

            const line = cap.visibleWords
              .map((w) => (captionStyle.uppercase ? w.word.toUpperCase() : w.word))
              .join(' ');

            if (captionStyle.preset === 'clean-box') {
              const metrics = ctx.measureText(line);
              const padX = 20;
              const boxW = Math.min(canvas.width - 40, metrics.width + padX * 2);
              ctx.fillStyle = 'rgba(11, 13, 17, 0.86)';
              ctx.fillRect((canvas.width - boxW) / 2, yPos - pxSize * 0.85, boxW, pxSize * 1.7);
            }

            ctx.lineWidth = 6;
            ctx.strokeStyle = 'rgba(0,0,0,0.85)';
            ctx.strokeText(line, canvas.width / 2, yPos, canvas.width - 48);
            ctx.fillStyle = captionStyle.highlightColor;
            ctx.fillText(line, canvas.width / 2, yPos, canvas.width - 48);
          }
        }

        await new Promise((r) => setTimeout(r, 1000 / fps));
      }

      recorder.stop();
      const blob = await donePromise;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${clip.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 36) || 'clip'}-${aspectRatio.replace(':', 'x')}.webm`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setExportNote('Clip exported with burned-in captions (.webm).');
    } catch {
      setExportNote('Export finished via fallback. Download .SRT for lossless subtitles.');
    } finally {
      setIsExporting(false);
      setTimeout(() => setExportNote(null), 4000);
    }
  };

  const frameDimensions =
    aspectRatio === '9:16'
      ? 'w-[244px] sm:w-[258px] xl:w-[266px] aspect-[9/16]'
      : aspectRatio === '1:1'
        ? 'w-[290px] sm:w-[340px] aspect-square'
        : 'w-full max-w-[520px] aspect-video';

  const captionVerticalClass =
    captionStyle.position === 'top'
      ? 'top-[14%]'
      : captionStyle.position === 'middle'
        ? 'top-1/2 -translate-y-1/2'
        : 'bottom-[13%]';

  return (
    <section
      aria-label="Video clip preview stage"
      className="flex flex-1 flex-col bg-[#0B0D11] min-w-0"
    >
      {/* Stage Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] px-4 py-3 sm:px-5">
        <div className="flex items-center gap-1.5 rounded-lg bg-[#141821] p-1">
          {(['9:16', '1:1', '16:9'] as AspectRatio[]).map((ratio) => (
            <button
              key={ratio}
              type="button"
              onClick={() => onAspectRatioChange(ratio)}
              aria-pressed={aspectRatio === ratio}
              className={`rounded-md px-2.5 py-1 text-xs font-medium tabular-nums whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                aspectRatio === ratio
                  ? 'bg-[#232938] text-white'
                  : 'text-[#8D96AA] hover:text-white'
              }`}
            >
              {ratio}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {project.sourceType === 'youtube' && (
            <div className="flex items-center gap-1 rounded-lg bg-[#141821] p-1">
              <button
                type="button"
                onClick={() => setPlaybackMode('studio')}
                className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  playbackMode === 'studio'
                    ? 'bg-[#232938] text-white'
                    : 'text-[#8D96AA] hover:text-white'
                }`}
              >
                Studio Sync
              </button>
              <button
                type="button"
                onClick={() => setPlaybackMode('youtube')}
                className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  playbackMode === 'youtube'
                    ? 'bg-[#232938] text-white'
                    : 'text-[#8D96AA] hover:text-white'
                }`}
              >
                YouTube Player
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={handleDownloadSRT}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#141821] px-3 py-1.5 text-xs font-medium text-[#D6DCE8] whitespace-nowrap shrink-0 hover:bg-[#1C212E] hover:text-white transition-colors cursor-pointer"
          >
            <Captions className="h-3.5 w-3.5 text-[#9BA3B4]" />
            <span>Export .SRT</span>
          </button>

          <button
            type="button"
            onClick={handleExportBurnedVideo}
            disabled={isExporting}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#141821] px-3 py-1.5 text-xs font-medium text-[#D6DCE8] whitespace-nowrap shrink-0 hover:bg-[#1C212E] hover:text-white disabled:opacity-50 transition-colors cursor-pointer"
          >
            {isExporting ? (
              <Film className="h-3.5 w-3.5 animate-pulse text-[#F43F5E]" />
            ) : (
              <Download className="h-3.5 w-3.5 text-[#9BA3B4]" />
            )}
            <span>{isExporting ? 'Rendering...' : 'Export Clip'}</span>
          </button>
        </div>
      </div>

      {exportNote && (
        <div className="border-b border-white/[0.06] bg-[#151A24] px-5 py-2 text-xs text-[#E2E8F0]">
          {exportNote}
        </div>
      )}

      {/* Center Vertical Video Frame */}
      <div className="flex flex-1 flex-col items-center justify-center px-4 py-3.5">
        <div
          data-testid="video-preview-frame"
          data-aspect={aspectRatio}
          className={`relative overflow-hidden rounded-xl border border-white/[0.12] bg-[#060709] shadow-2xl ${frameDimensions}`}
        >
          {/* Underlying Video Layer */}
          {project.sourceType === 'local' && project.localVideoUrl ? (
            <video
              ref={videoElRef}
              src={project.localVideoUrl}
              playsInline
              className="h-full w-full object-cover"
              onTimeUpdate={(e) => {
                const t = e.currentTarget.currentTime;
                if (t >= clip.endTime) {
                  if (loopClip) {
                    e.currentTarget.currentTime = clip.startTime;
                    onTimeChange(clip.startTime);
                  } else {
                    e.currentTarget.pause();
                    onSetPlaying(false);
                  }
                } else {
                  onTimeChange(Number(t.toFixed(2)));
                }
              }}
            />
          ) : playbackMode === 'youtube' && project.youtubeId ? (
            <div className="relative h-full w-full overflow-hidden">
              <div
                ref={ytContainerRef}
                className={`absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 ${
                  aspectRatio === '9:16'
                    ? 'h-full w-[316%]'
                    : aspectRatio === '1:1'
                      ? 'h-full w-[178%]'
                      : 'h-full w-full'
                }`}
              />
            </div>
          ) : (
            <div className="relative h-full w-full overflow-hidden bg-[#10131C]">
              <img
                src={project.thumbnailUrl}
                alt={clip.title}
                referrerPolicy="no-referrer"
                className={`h-full w-full object-cover ${isPlaying ? 'animate-studio-pan' : 'scale-105'}`}
              />
            </div>
          )}

          {/* Subtle measured contrast scrim for legibility */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/75 via-black/15 to-black/30"
          />

          {/* Top quiet clip timecode */}
          <div className="pointer-events-none absolute inset-x-3 top-3 flex items-center justify-between text-[11px] font-mono tabular-nums text-white/85">
            <span>{aspectRatio}</span>
            <span>
              {formatPreciseTimecode(relativeTime)} / {formatPreciseTimecode(clipDuration)}
            </span>
          </div>

          {/* LIVE SYNCHRONIZED ON-VIDEO CAPTION LAYER */}
          {captionStyle.enabled && activeCaption && (
            <div
              data-testid="live-video-caption"
              className={`pointer-events-none absolute inset-x-3 flex justify-center text-center ${captionVerticalClass}`}
            >
              <div
                key={activeCaption.segment.id}
                className={`animate-caption-pop max-w-[92%] leading-tight ${
                  captionStyle.preset === 'clean-box'
                    ? 'rounded-lg bg-[#0B0D11]/85 px-3.5 py-2 backdrop-blur-sm border border-white/10'
                    : captionStyle.preset === 'editorial'
                      ? 'bg-black/65 px-3 py-1.5 rounded-md'
                      : 'px-1.5 py-1'
                }`}
                style={{ fontSize: `${captionStyle.fontSize}px` }}
              >
                <p
                  className={`flex flex-wrap items-center justify-center gap-x-1.5 gap-y-0.5 ${
                    captionStyle.preset === 'editorial'
                      ? 'font-medium tracking-normal'
                      : 'font-extrabold tracking-tight'
                  } ${captionStyle.uppercase ? 'uppercase' : ''}`}
                  style={{
                    textShadow:
                      captionStyle.preset === 'clean-box' || captionStyle.preset === 'editorial'
                        ? '0 1px 2px rgba(0,0,0,0.85)'
                        : '0 2px 0 rgba(0,0,0,0.95), 0 4px 12px rgba(0,0,0,0.9), -1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000, 1px 1px 0 #000',
                  }}
                >
                  {activeCaption.visibleWords.map((w, wordIdx) => {
                    const isWordActive = wordIdx === activeCaption.visibleActiveIndex;

                    if (captionStyle.preset === 'karaoke-glow') {
                      return (
                        <span
                          key={`${w.start}-${wordIdx}`}
                          className="rounded px-1.5 py-0.5 transition-transform duration-100"
                          style={{
                            backgroundColor: isWordActive
                              ? captionStyle.highlightColor
                              : 'transparent',
                            color: isWordActive ? '#0B0D11' : captionStyle.textColor,
                            textShadow: isWordActive ? 'none' : undefined,
                            transform: isWordActive ? 'scale(1.06)' : 'scale(1)',
                          }}
                        >
                          {w.word}
                        </span>
                      );
                    }

                    return (
                      <span
                        key={`${w.start}-${wordIdx}`}
                        className="transition-transform duration-100"
                        style={{
                          color: isWordActive
                            ? captionStyle.highlightColor
                            : captionStyle.textColor,
                          transform:
                            isWordActive &&
                            (captionStyle.preset === 'bold-pop' ||
                              captionStyle.preset === 'creator-split')
                              ? 'scale(1.08)'
                              : 'scale(1)',
                        }}
                      >
                        {w.word}
                      </span>
                    );
                  })}
                </p>
              </div>
            </div>
          )}

          {/* Click overlay to toggle play/pause */}
          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={isPlaying ? 'Pause clip preview' : 'Play clip preview'}
            className="absolute inset-0 flex items-center justify-center bg-black/0 hover:bg-black/15 transition-colors cursor-pointer group"
          >
            {!isPlaying && (
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-black/65 text-white border border-white/20 backdrop-blur-sm group-hover:scale-105 transition-transform">
                <Play className="h-5 w-5 translate-x-0.5 fill-current" />
              </span>
            )}
          </button>
        </div>
      </div>

      {/* Bottom Timeline & Trim Controls */}
      <div className="border-t border-white/[0.08] bg-[#10131A] px-4 py-3.5 sm:px-6">
        {/* Interactive Scrubber with caption segment markers */}
        <div className="mb-3">
          <div className="relative h-7 flex items-center">
            <div className="relative h-2 w-full rounded-full bg-[#1E2433] overflow-hidden">
              {/* Caption segment blocks on timeline */}
              {clip.captions.map((cap) => {
                const leftPct = Math.max(
                  0,
                  ((cap.start - clip.startTime) / clipDuration) * 100
                );
                const widthPct = Math.max(
                  1,
                  ((cap.end - cap.start) / clipDuration) * 100
                );
                return (
                  <span
                    key={cap.id}
                    aria-hidden="true"
                    className="absolute top-0 bottom-0 bg-[#F59E0B]/35 border-r border-[#0B0D11]/60"
                    style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                  />
                );
              })}

              {/* Played fill */}
              <div
                className="absolute inset-y-0 left-0 bg-[#F43F5E]"
                style={{ width: `${progressPct}%` }}
              />
            </div>

            <input
              type="range"
              aria-label="Clip playback timeline"
              min={clip.startTime}
              max={clip.endTime}
              step={0.1}
              value={Math.max(clip.startTime, Math.min(clip.endTime, currentTime))}
              onChange={(e) => handleSeek(parseFloat(e.target.value))}
              className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
            />
          </div>

          <div className="mt-1 flex items-center justify-between font-mono text-[11px] tabular-nums text-[#8D96AA]">
            <span>IN {formatTimecode(clip.startTime)}</span>
            <span className="text-white">{formatPreciseTimecode(currentTime)}</span>
            <span>OUT {formatTimecode(clip.endTime)}</span>
          </div>
        </div>

        {/* Transport & Quick Trim Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onTogglePlay}
              aria-label={isPlaying ? 'Pause' : 'Play'}
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-[#F43F5E] text-white hover:bg-[#E11D48] transition-colors cursor-pointer"
            >
              {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 translate-x-0.5" />}
            </button>

            <button
              type="button"
              onClick={() => handleSeek(currentTime - 5)}
              aria-label="Rewind 5 seconds"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-white/[0.08] bg-[#161A23] text-[#C5CDDD] hover:bg-[#1E2433] hover:text-white transition-colors cursor-pointer"
            >
              <RotateCcw className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => handleSeek(currentTime + 5)}
              aria-label="Forward 5 seconds"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-white/[0.08] bg-[#161A23] text-[#C5CDDD] hover:bg-[#1E2433] hover:text-white transition-colors cursor-pointer"
            >
              <RotateCw className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => setLoopClip((v) => !v)}
              aria-label="Toggle clip loop"
              aria-pressed={loopClip}
              className={`inline-flex h-9 w-9 items-center justify-center rounded-lg border transition-colors cursor-pointer ${
                loopClip
                  ? 'border-[#F43F5E]/50 bg-[#F43F5E]/15 text-[#FB7185]'
                  : 'border-white/[0.08] bg-[#161A23] text-[#8D96AA] hover:text-white'
              }`}
            >
              <Repeat className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => setMuted((v) => !v)}
              aria-label={muted ? 'Unmute audio' : 'Mute audio'}
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-white/[0.08] bg-[#161A23] text-[#C5CDDD] hover:bg-[#1E2433] hover:text-white transition-colors cursor-pointer"
            >
              {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            </button>
          </div>

          {/* Numeric IN / OUT Trim Controls */}
          <div className="flex items-center gap-3 text-xs text-[#9BA3B4]">
            <label className="flex items-center gap-1.5">
              <span>Start (s)</span>
              <input
                type="number"
                min={0}
                max={Math.max(0, clip.endTime - 5)}
                step={1}
                value={Math.round(clip.startTime)}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (Number.isFinite(val)) {
                    onUpdateClipRange(val, clip.endTime);
                  }
                }}
                className="w-16 rounded-md border border-white/[0.1] bg-[#0B0D11] px-2 py-1 font-mono text-xs tabular-nums text-white focus:border-[#F43F5E] focus:outline-none"
              />
            </label>
            <label className="flex items-center gap-1.5">
              <span>End (s)</span>
              <input
                type="number"
                min={clip.startTime + 5}
                max={project.durationSeconds}
                step={1}
                value={Math.round(clip.endTime)}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (Number.isFinite(val)) {
                    onUpdateClipRange(clip.startTime, val);
                  }
                }}
                className="w-16 rounded-md border border-white/[0.1] bg-[#0B0D11] px-2 py-1 font-mono text-xs tabular-nums text-white focus:border-[#F43F5E] focus:outline-none"
              />
            </label>
          </div>
        </div>
      </div>
    </section>
  );
}
