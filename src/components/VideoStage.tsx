import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Captions,
  Download,
  ExternalLink,
  Film,
  Loader2,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  RotateCw,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  AspectRatio,
  CaptionStyleConfig,
  ClipItem,
  FacecamCorner,
  FrameLayoutMode,
  VideoProject,
} from '../types/studio';
import {
  buildClipDownloadFilename,
  formatPreciseTimecode,
  formatTimecode,
  generateSRT,
  getActiveCaptionAtTime,
  getFacecamCropBox,
  pickSupportedVideoFormat,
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
  className?: string;
}

declare global {
  interface Window {
    YT?: {
      Player: new (
        element: HTMLElement,
        config: {
          width?: string | number;
          height?: string | number;
          videoId?: string;
          playerVars?: Record<string, string | number>;
          events?: {
            onReady?: (event: { target: YTPlayerInstance }) => void;
            onStateChange?: (event: { data: number; target: YTPlayerInstance }) => void;
            onError?: (event: { data: number }) => void;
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
  setVolume?: (volume: number) => void;
  getPlayerState?: () => number;
  getIframe?: () => HTMLIFrameElement;
  destroy: () => void;
}

const FACECAM_CORNERS: Array<{ id: FacecamCorner; label: string; title: string }> = [
  { id: 'top-left', label: 'Top-L', title: 'Top-Left corner facecam' },
  { id: 'top-right', label: 'Top-R', title: 'Top-Right corner facecam' },
  { id: 'bottom-left', label: 'Bot-L', title: 'Bottom-Left corner facecam' },
  { id: 'bottom-right', label: 'Bot-R', title: 'Bottom-Right corner facecam' },
];

const FACECAM_ZOOM_OPTIONS = [
  { label: 'Wide', value: 3.2 },
  { label: 'Normal', value: 4.0 },
  { label: 'Close', value: 4.8 },
];

/**
 * Pre-creates a YouTube embed iframe with `allow="autoplay"` set BEFORE navigation
 * so Android Chrome & Desktop Chrome allow synchronized muted playback on the
 * secondary facecam player without getting stuck paused on YouTube's Share overlay.
 */
function createYouTubeEmbedIframe(opts: {
  id: string;
  videoId: string;
  start: number;
  muted: boolean;
  pointerEventsNone?: boolean;
}): HTMLIFrameElement {
  const iframe = document.createElement('iframe');
  iframe.id = opts.id;
  iframe.width = '100%';
  iframe.height = '100%';
  iframe.style.width = '100%';
  iframe.style.height = '100%';
  iframe.style.border = '0';
  if (opts.pointerEventsNone) {
    iframe.style.pointerEvents = 'none';
  }
  iframe.allow =
    'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture';
  iframe.referrerPolicy = 'strict-origin-when-cross-origin';

  const params = new URLSearchParams({
    autoplay: '0',
    controls: '0',
    disablekb: '1',
    enablejsapi: '1',
    fs: '0',
    iv_load_policy: '3',
    modestbranding: '1',
    origin: window.location.origin,
    playsinline: '1',
    rel: '0',
    start: String(Math.max(0, Math.floor(opts.start))),
  });
  if (opts.muted) {
    params.set('mute', '1');
  }
  iframe.src = `https://www.youtube.com/embed/${opts.videoId}?${params.toString()}`;
  return iframe;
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
    const poll = setInterval(() => {
      if (window.YT?.Player) {
        clearInterval(poll);
        resolve();
      }
    }, 150);
    setTimeout(() => {
      clearInterval(poll);
      resolve();
    }, 5000);
  });
  return ytApiLoadPromise;
}

function getFacecamAnchorStyle(corner: FacecamCorner, zoom: number): React.CSSProperties {
  const widthPct = `${Math.round(zoom * 100)}%`;
  const style: React.CSSProperties = {
    position: 'absolute',
    width: widthPct,
    aspectRatio: '16 / 9',
  };
  if (corner === 'bottom-left') {
    style.bottom = 0;
    style.left = 0;
  } else if (corner === 'bottom-right') {
    style.bottom = 0;
    style.right = 0;
  } else if (corner === 'top-left') {
    style.top = 0;
    style.left = 0;
  } else {
    style.top = 0;
    style.right = 0;
  }
  return style;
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
  className = '',
}: VideoStageProps) {
  const [muted, setMuted] = useState(false);
  const [loopClip, setLoopClip] = useState(true);
  // Default to real YouTube video + audio playback for YouTube projects
  const [playbackMode, setPlaybackMode] = useState<'youtube' | 'studio'>('youtube');
  // Default 9:16 layout to Full Screen (single clean uncropped 16:9 gameplay + streamer facecam, no duplicate top box)
  const [frameLayout, setFrameLayout] = useState<FrameLayoutMode>('full-gameplay');
  const [facecamCorner, setFacecamCorner] = useState<FacecamCorner>('top-right');
  const [facecamZoom, setFacecamZoom] = useState<number>(4.0);

  const [ytReady, setYtReady] = useState(false);
  const [ytFacecamPlaying, setYtFacecamPlaying] = useState(false);
  const [ytLoading, setYtLoading] = useState(false);
  const [ytEmbedError, setYtEmbedError] = useState<string | null>(null);
  const [ytMountKey, setYtMountKey] = useState(0);
  const [tapVideoHint, setTapVideoHint] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const [exportNote, setExportNote] = useState<string | null>(null);
  const exportCancelRef = useRef<boolean>(false);

  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const facecamVideoElRef = useRef<HTMLVideoElement | null>(null);
  const ytContainerRef = useRef<HTMLDivElement | null>(null);
  const ytFacecamContainerRef = useRef<HTMLDivElement | null>(null);
  const ytPlayerRef = useRef<YTPlayerInstance | null>(null);
  const ytFacecamPlayerRef = useRef<YTPlayerInstance | null>(null);
  const ytFacecamReadyRef = useRef<boolean>(false);
  const lastFacecamSyncAtRef = useRef<number>(0);

  const lastClipIdRef = useRef<string>(clip.id);
  const isPlayingRef = useRef<boolean>(isPlaying);
  const mutedRef = useRef<boolean>(muted);
  const clipStartRef = useRef<number>(clip.startTime);

  isPlayingRef.current = isPlaying;
  mutedRef.current = muted;
  clipStartRef.current = clip.startTime;

  const isStreamerSplit = aspectRatio === '9:16' && frameLayout === 'streamer-split';
  const isFullGameplay = aspectRatio === '9:16' && frameLayout === 'full-gameplay';

  // Reset back to real YouTube playback whenever user loads a new YouTube project
  useEffect(() => {
    if (project.sourceType === 'youtube') {
      setPlaybackMode('youtube');
      setYtEmbedError(null);
    }
  }, [project.id, project.sourceType]);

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

  // Helper to keep secondary muted facecam player mirrored with primary gameplay player
  const syncFacecamPlayer = useCallback(
    (action: 'play' | 'pause' | 'seek', targetTime?: number) => {
      const fcYt = ytFacecamPlayerRef.current;
      if (fcYt && ytFacecamReadyRef.current) {
        try {
          fcYt.mute();
          if (typeof targetTime === 'number' && Number.isFinite(targetTime)) {
            fcYt.seekTo(targetTime, true);
          }
          if (action === 'play') fcYt.playVideo();
          else if (action === 'pause') fcYt.pauseVideo();
        } catch {
          // ignore secondary player sync glitch
        }
      }

      const fcVid = facecamVideoElRef.current;
      if (fcVid) {
        fcVid.muted = true;
        if (typeof targetTime === 'number' && Number.isFinite(targetTime)) {
          fcVid.currentTime = targetTime;
        }
        if (action === 'play') {
          fcVid.play().catch(() => {});
        } else if (action === 'pause') {
          fcVid.pause();
        }
      }
    },
    []
  );

  // Fallback studio clock ONLY when user explicitly selects Poster Sync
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

  // Local HTML5 video mute sync (primary = user mute toggle, facecam = always muted)
  useEffect(() => {
    const vid = videoElRef.current;
    if (vid && project.sourceType === 'local') {
      vid.muted = muted;
    }
    if (facecamVideoElRef.current) {
      facecamVideoElRef.current.muted = true;
    }
  }, [muted, project.sourceType, isStreamerSplit]);

  // Local HTML5 video play/pause sync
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
      syncFacecamPlayer('play', vid.currentTime);
    } else {
      vid.pause();
      syncFacecamPlayer('pause', vid.currentTime);
    }
  }, [isPlaying, clip.startTime, clip.endTime, project.sourceType, onSetPlaying, syncFacecamPlayer]);

  // Primary YouTube IFrame Player lifecycle — real video + real audio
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
      setYtLoading(false);
      return;
    }

    let cancelled = false;
    setYtReady(false);
    setYtLoading(true);
    setYtEmbedError(null);

    loadYouTubeIframeApi().then(() => {
      if (cancelled || !ytContainerRef.current) return;
      if (!window.YT?.Player) {
        setYtLoading(false);
        setYtEmbedError('YouTube player script could not load in this browser.');
        return;
      }

      ytContainerRef.current.innerHTML = '';
      const primaryIframe = createYouTubeEmbedIframe({
        id: `yt-main-${ytMountKey}-${Date.now()}`,
        videoId: project.youtubeId!,
        start: clipStartRef.current,
        muted: false,
      });
      ytContainerRef.current.appendChild(primaryIframe);

      const player = new window.YT.Player(primaryIframe, {
        events: {
          onReady: (ev) => {
            if (cancelled) return;
            ytPlayerRef.current = ev.target;
            setYtReady(true);
            setYtLoading(false);
            if (mutedRef.current) {
              ev.target.mute();
            } else {
              ev.target.unMute();
              ev.target.setVolume?.(100);
            }
            ev.target.seekTo(clipStartRef.current, true);
            if (isPlayingRef.current) {
              ev.target.playVideo();
            }
          },
          onStateChange: (ev) => {
            if (cancelled) return;
            // 1 = PLAYING, 2 = PAUSED, 0 = ENDED
            if (ev.data === 1) {
              setTapVideoHint(false);
              setYtEmbedError(null);
              if (!mutedRef.current) {
                ev.target.unMute();
                ev.target.setVolume?.(100);
              }
              const cur = ev.target.getCurrentTime();
              syncFacecamPlayer('play', Number.isFinite(cur) ? cur : clipStartRef.current);
              onSetPlaying(true);
            } else if (ev.data === 2) {
              syncFacecamPlayer('pause');
              onSetPlaying(false);
            } else if (ev.data === 0) {
              if (loopClip) {
                ev.target.seekTo(clipStartRef.current, true);
                ev.target.playVideo();
                syncFacecamPlayer('play', clipStartRef.current);
              } else {
                syncFacecamPlayer('pause');
                onSetPlaying(false);
              }
            }
          },
          onError: (ev) => {
            if (cancelled) return;
            setYtLoading(false);
            if (ev.data === 101 || ev.data === 150) {
              setYtEmbedError(
                'YouTube restricted embedded playback for this video or browser session. Sign in to YouTube, open the clip on YouTube, or upload the MP4 directly.'
              );
            } else {
              setYtEmbedError('YouTube video stream could not start. Click Retry or open on YouTube.');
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
      setYtLoading(false);
    };
  }, [project.youtubeId, project.sourceType, playbackMode, isStreamerSplit, isFullGameplay, ytMountKey]);

  // Secondary MUTED YouTube Facecam IFrame Player (only mounted in 9:16 Streamer Split mode)
  useEffect(() => {
    if (
      project.sourceType !== 'youtube' ||
      playbackMode !== 'youtube' ||
      !project.youtubeId ||
      !isStreamerSplit
    ) {
      if (ytFacecamPlayerRef.current) {
        try {
          ytFacecamPlayerRef.current.destroy();
        } catch {
          // ignore
        }
        ytFacecamPlayerRef.current = null;
      }
      ytFacecamReadyRef.current = false;
      setYtFacecamPlaying(false);
      return;
    }

    let cancelled = false;
    ytFacecamReadyRef.current = false;
    setYtFacecamPlaying(false);

    loadYouTubeIframeApi().then(() => {
      if (cancelled || !ytFacecamContainerRef.current || !window.YT?.Player) return;

      ytFacecamContainerRef.current.innerHTML = '';
      const facecamIframe = createYouTubeEmbedIframe({
        id: `yt-facecam-${ytMountKey}-${Date.now()}`,
        videoId: project.youtubeId!,
        start: clipStartRef.current,
        muted: true,
        pointerEventsNone: true,
      });
      ytFacecamContainerRef.current.appendChild(facecamIframe);

      const fcPlayer = new window.YT.Player(facecamIframe, {
        events: {
          onReady: (ev) => {
            if (cancelled) return;
            ytFacecamPlayerRef.current = ev.target;
            ytFacecamReadyRef.current = true;
            ev.target.mute();
            const syncTime = ytPlayerRef.current?.getCurrentTime?.() ?? clipStartRef.current;
            ev.target.seekTo(Number.isFinite(syncTime) ? syncTime : clipStartRef.current, true);
            if (isPlayingRef.current) {
              ev.target.playVideo();
            }
          },
          onStateChange: (ev) => {
            if (cancelled) return;
            // Reveal the secondary YouTube iframe ONLY while actively playing (1)
            // so YouTube's paused Share icon / Play overlay can NEVER appear on the facecam.
            if (ev.data === 1) {
              setYtFacecamPlaying(true);
            } else if (ev.data === 0 || ev.data === 2 || ev.data === 5 || ev.data === -1) {
              setYtFacecamPlaying(false);
            }
          },
          onError: () => {
            if (cancelled) return;
            setYtFacecamPlaying(false);
          },
        },
      });
      ytFacecamPlayerRef.current = fcPlayer;
    });

    return () => {
      cancelled = true;
      ytFacecamReadyRef.current = false;
      setYtFacecamPlaying(false);
      if (ytFacecamPlayerRef.current) {
        try {
          ytFacecamPlayerRef.current.destroy();
        } catch {
          // ignore
        }
        ytFacecamPlayerRef.current = null;
      }
    };
  }, [project.youtubeId, project.sourceType, playbackMode, isStreamerSplit, ytMountKey]);

  // Seek both Gameplay + Facecam immediately whenever user clicks a different extracted clip
  useEffect(() => {
    if (lastClipIdRef.current === clip.id) return;
    lastClipIdRef.current = clip.id;

    if (project.sourceType === 'local' && videoElRef.current) {
      videoElRef.current.currentTime = clip.startTime;
      syncFacecamPlayer(isPlayingRef.current ? 'play' : 'seek', clip.startTime);
    } else if (playbackMode === 'youtube' && ytPlayerRef.current && ytReady) {
      ytPlayerRef.current.seekTo(clip.startTime, true);
      syncFacecamPlayer(isPlayingRef.current ? 'play' : 'seek', clip.startTime);
      if (isPlayingRef.current) {
        ytPlayerRef.current.playVideo();
      }
    }
  }, [clip.id, clip.startTime, project.sourceType, playbackMode, ytReady, syncFacecamPlayer]);

  // Poll real YouTube player timestamp every 80ms so captions, clip loop, and facecam stay locked to audio
  useEffect(() => {
    if (!ytReady || playbackMode !== 'youtube' || !isPlaying) return;
    const interval = setInterval(() => {
      const p = ytPlayerRef.current;
      if (!p) return;
      const t = p.getCurrentTime();
      if (Number.isFinite(t)) {
        if (t < clip.startTime - 0.8) {
          p.seekTo(clip.startTime, true);
          syncFacecamPlayer('play', clip.startTime);
          onTimeChange(clip.startTime);
        } else if (t >= clip.endTime) {
          if (loopClip) {
            p.seekTo(clip.startTime, true);
            syncFacecamPlayer('play', clip.startTime);
            onTimeChange(clip.startTime);
          } else {
            p.pauseVideo();
            syncFacecamPlayer('pause');
            onSetPlaying(false);
          }
        } else {
          onTimeChange(Number(t.toFixed(2)));
          // Self-healing sync & drift correction for the muted facecam player
          const now = Date.now();
          if (
            isStreamerSplit &&
            ytFacecamReadyRef.current &&
            ytFacecamPlayerRef.current &&
            now - lastFacecamSyncAtRef.current > 950
          ) {
            lastFacecamSyncAtRef.current = now;
            const fcPlayer = ytFacecamPlayerRef.current;
            const fcState = fcPlayer.getPlayerState?.();
            if (fcState !== 1 && fcState !== 3) {
              // Facecam was still paused/cued — wake it up in sync with gameplay
              fcPlayer.mute();
              fcPlayer.seekTo(t, true);
              fcPlayer.playVideo();
            } else {
              const fcTime = fcPlayer.getCurrentTime();
              if (Number.isFinite(fcTime) && Math.abs(fcTime - t) > 0.45) {
                fcPlayer.seekTo(t, true);
              }
            }
          }
        }
      }
    }, 80);
    return () => clearInterval(interval);
  }, [
    ytReady,
    playbackMode,
    isPlaying,
    isStreamerSplit,
    clip.startTime,
    clip.endTime,
    loopClip,
    onTimeChange,
    onSetPlaying,
    syncFacecamPlayer,
  ]);

  // Synchronous play/pause directly inside user click gesture so mobile & desktop Chrome play audio reliably
  const handlePlayPauseClick = useCallback(() => {
    const willPlay = !isPlaying;

    if (project.sourceType === 'local' && videoElRef.current) {
      const vid = videoElRef.current;
      vid.muted = muted;
      if (willPlay) {
        if (vid.currentTime < clip.startTime || vid.currentTime >= clip.endTime) {
          vid.currentTime = clip.startTime;
        }
        vid.play().catch(() => {});
        syncFacecamPlayer('play', vid.currentTime);
      } else {
        vid.pause();
        syncFacecamPlayer('pause', vid.currentTime);
      }
    } else if (playbackMode === 'youtube' && ytPlayerRef.current && ytReady) {
      const p = ytPlayerRef.current;
      if (willPlay) {
        if (muted) {
          p.mute();
        } else {
          p.unMute();
          p.setVolume?.(100);
        }
        const cur = p.getCurrentTime();
        const target =
          !Number.isFinite(cur) || cur < clip.startTime - 0.5 || cur >= clip.endTime - 0.3
            ? clip.startTime
            : cur;
        if (target === clip.startTime) {
          p.seekTo(clip.startTime, true);
          onTimeChange(clip.startTime);
        }
        p.playVideo();
        syncFacecamPlayer('play', target);
        setTapVideoHint(false);
        setTimeout(() => {
          const state = ytPlayerRef.current?.getPlayerState?.();
          if (state !== undefined && state !== 1 && state !== 3) {
            setTapVideoHint(true);
          }
        }, 900);
      } else {
        p.pauseVideo();
        syncFacecamPlayer('pause');
      }
    }

    onTogglePlay();
  }, [
    isPlaying,
    project.sourceType,
    playbackMode,
    ytReady,
    muted,
    clip.startTime,
    clip.endTime,
    onTimeChange,
    onTogglePlay,
    syncFacecamPlayer,
  ]);

  const handleToggleMute = useCallback(() => {
    const nextMuted = !muted;
    setMuted(nextMuted);
    if (project.sourceType === 'local' && videoElRef.current) {
      videoElRef.current.muted = nextMuted;
    } else if (playbackMode === 'youtube' && ytPlayerRef.current && ytReady) {
      if (nextMuted) {
        ytPlayerRef.current.mute();
      } else {
        ytPlayerRef.current.unMute();
        ytPlayerRef.current.setVolume?.(100);
      }
    }
  }, [muted, project.sourceType, playbackMode, ytReady]);

  const handleSeek = useCallback(
    (targetSeconds: number) => {
      const clamped = Math.max(clip.startTime, Math.min(clip.endTime, targetSeconds));
      onTimeChange(Number(clamped.toFixed(2)));
      if (project.sourceType === 'local' && videoElRef.current) {
        videoElRef.current.currentTime = clamped;
        syncFacecamPlayer('seek', clamped);
      }
      if (playbackMode === 'youtube' && ytPlayerRef.current && ytReady) {
        ytPlayerRef.current.seekTo(clamped, true);
        syncFacecamPlayer('seek', clamped);
      }
    },
    [
      clip.startTime,
      clip.endTime,
      onTimeChange,
      project.sourceType,
      playbackMode,
      ytReady,
      syncFacecamPlayer,
    ]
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
   * Renders and downloads a playable MP4/WebM video clip with burned-in synchronized captions.
   * - Local uploaded MP4/WebM: records real trimmed footage + original audio track + captions in full clip duration.
   * - YouTube link: uses same-origin untainted thumbnail proxy + layout + burned-in captions for instant download.
   */
  const handleExportBurnedVideo = async () => {
    if (isExporting) return;
    if (typeof MediaRecorder === 'undefined') {
      setExportNote('Browser video download is unavailable here. Use Download .SRT instead.');
      return;
    }

    exportCancelRef.current = false;
    setIsExporting(true);
    setExportProgress(2);

    const format = pickSupportedVideoFormat((mime) => MediaRecorder.isTypeSupported(mime));
    const extUpper = format.ext.toUpperCase();

    setExportNote(
      project.sourceType === 'local'
        ? `Rendering trimmed .${extUpper} video with original audio & captions...`
        : `Rendering .${extUpper} clip with burned-in captions...`
    );

    const drawCaptionOverlay = (
      ctx: CanvasRenderingContext2D,
      canvasW: number,
      canvasH: number,
      simTime: number
    ) => {
      if (!captionStyle.enabled) return;
      const cap = getActiveCaptionAtTime(clip.captions, simTime, captionStyle.maxWordsPerChunk);
      if (!cap) return;

      const yPos = isStreamerSplit
        ? captionStyle.position === 'top'
          ? canvasH * 0.14
          : captionStyle.position === 'middle'
            ? canvasH * 0.36
            : canvasH * 0.83
        : captionStyle.position === 'top'
          ? canvasH * 0.18
          : captionStyle.position === 'middle'
            ? canvasH * 0.5
            : canvasH * 0.82;

      const pxSize = Math.round(captionStyle.fontSize * (canvasW / 320));
      ctx.font = `800 ${pxSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      const words = cap.visibleWords.map((w) =>
        captionStyle.uppercase ? w.word.toUpperCase() : w.word
      );
      const fullLine = words.join(' ');

      if (captionStyle.preset === 'clean-box' || captionStyle.preset === 'editorial') {
        const metrics = ctx.measureText(fullLine);
        const padX = 24;
        const boxW = Math.min(canvasW - 44, metrics.width + padX * 2);
        ctx.fillStyle = 'rgba(11, 13, 17, 0.86)';
        ctx.fillRect((canvasW - boxW) / 2, yPos - pxSize * 0.85, boxW, pxSize * 1.7);
      }

      // Draw word-by-word so active spoken word highlights accurately
      const spaceW = ctx.measureText(' ').width;
      const wordWidths = words.map((w) => ctx.measureText(w).width);
      const totalW =
        wordWidths.reduce((sum, w) => sum + w, 0) + spaceW * Math.max(0, words.length - 1);
      const maxLineW = canvasW - 56;
      const scaleX = totalW > maxLineW ? maxLineW / totalW : 1;

      ctx.save();
      ctx.translate(canvasW / 2, yPos);
      ctx.scale(scaleX, 1);
      let cursorX = -totalW / 2;

      words.forEach((word, idx) => {
        const wWidth = wordWidths[idx];
        const centerX = cursorX + wWidth / 2;
        const isActive = idx === cap.visibleActiveIndex;

        if (captionStyle.preset === 'karaoke-glow' && isActive) {
          ctx.fillStyle = captionStyle.highlightColor;
          ctx.fillRect(cursorX - 8, -pxSize * 0.65, wWidth + 16, pxSize * 1.3);
        }

        ctx.lineWidth = Math.max(4, Math.round(pxSize * 0.16));
        ctx.strokeStyle = 'rgba(0,0,0,0.92)';
        if (!(captionStyle.preset === 'karaoke-glow' && isActive)) {
          ctx.strokeText(word, centerX, 0);
        }

        ctx.fillStyle =
          captionStyle.preset === 'karaoke-glow' && isActive
            ? '#0B0D11'
            : isActive
              ? captionStyle.highlightColor
              : captionStyle.textColor;
        ctx.fillText(word, centerX, 0);

        cursorX += wWidth + spaceW;
      });
      ctx.restore();
    };

    const drawVideoFrame = (
      ctx: CanvasRenderingContext2D,
      canvasW: number,
      canvasH: number,
      srcEl: HTMLVideoElement | HTMLImageElement,
      srcW: number,
      srcH: number
    ) => {
      ctx.fillStyle = '#080A0F';
      ctx.fillRect(0, 0, canvasW, canvasH);
      if (srcW <= 0 || srcH <= 0) return;

      if (isStreamerSplit) {
        const faceH = Math.round(canvasH * 0.36);
        const crop = getFacecamCropBox(facecamCorner, facecamZoom, srcW, srcH);
        ctx.drawImage(srcEl, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, canvasW, faceH);

        ctx.fillStyle = 'rgba(255,255,255,0.16)';
        ctx.fillRect(0, faceH, canvasW, 2);

        const gameH = Math.round((canvasW * 9) / 16);
        ctx.drawImage(srcEl, 0, 0, srcW, srcH, 0, faceH + 2, canvasW, gameH);

        ctx.fillStyle = 'rgba(255,255,255,0.12)';
        ctx.fillRect(0, faceH + 2 + gameH, canvasW, 2);
      } else if (isFullGameplay) {
        // Subtle ambient backdrop behind 100% uncropped gameplay
        ctx.save();
        ctx.globalAlpha = 0.22;
        const bgScale = Math.max(canvasW / srcW, canvasH / srcH);
        const bgW = srcW * bgScale;
        const bgH = srcH * bgScale;
        ctx.drawImage(srcEl, (canvasW - bgW) / 2, (canvasH - bgH) / 2, bgW, bgH);
        ctx.restore();

        const gameH = Math.round((canvasW * 9) / 16);
        const gameY = Math.round((canvasH - gameH) * 0.42);
        ctx.fillStyle = '#000000';
        ctx.fillRect(0, gameY, canvasW, gameH);
        ctx.drawImage(srcEl, 0, 0, srcW, srcH, 0, gameY, canvasW, gameH);
      } else {
        const scale = Math.max(canvasW / srcW, canvasH / srcH);
        const dw = srcW * scale;
        const dh = srcH * scale;
        ctx.drawImage(srcEl, (canvasW - dw) / 2, (canvasH - dh) / 2, dw, dh);
      }
    };

    let offscreenVideo: HTMLVideoElement | null = null;
    let audioCtx: AudioContext | null = null;

    try {
      const canvas = document.createElement('canvas');
      canvas.width = aspectRatio === '9:16' ? 720 : aspectRatio === '1:1' ? 720 : 1280;
      canvas.height = aspectRatio === '9:16' ? 1280 : aspectRatio === '1:1' ? 720 : 720;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas unavailable');

      const isLocalFootage = project.sourceType === 'local' && Boolean(project.localVideoUrl);

      if (isLocalFootage && project.localVideoUrl) {
        // REAL-TIME FULL VIDEO + AUDIO RENDER FOR UPLOADED MP4/WEBM
        offscreenVideo = document.createElement('video');
        offscreenVideo.src = project.localVideoUrl;
        offscreenVideo.playsInline = true;
        offscreenVideo.muted = false;
        offscreenVideo.crossOrigin = 'anonymous';

        await new Promise<void>((resolve, reject) => {
          if (!offscreenVideo) return reject(new Error('Video element missing'));
          offscreenVideo.onloadeddata = () => resolve();
          offscreenVideo.onerror = () => reject(new Error('Could not load uploaded video'));
        });

        offscreenVideo.currentTime = clip.startTime;
        await new Promise<void>((resolve) => {
          if (!offscreenVideo) return resolve();
          offscreenVideo.onseeked = () => resolve();
          setTimeout(resolve, 600);
        });

        const canvasStream = canvas.captureStream(30);
        const combinedTracks: MediaStreamTrack[] = [...canvasStream.getVideoTracks()];

        // Capture real audio track via Web Audio API without blasting speakers
        try {
          const AudioCtor =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
          if (AudioCtor) {
            audioCtx = new AudioCtor();
            const sourceNode = audioCtx.createMediaElementSource(offscreenVideo);
            const destNode = audioCtx.createMediaStreamDestination();
            sourceNode.connect(destNode);
            combinedTracks.push(...destNode.stream.getAudioTracks());
          }
        } catch {
          // Proceed with video-only if audio graph is blocked
        }

        const mergedStream = new MediaStream(combinedTracks);
        const recorder = format.mimeType
          ? new MediaRecorder(mergedStream, { mimeType: format.mimeType, videoBitsPerSecond: 3_500_000 })
          : new MediaRecorder(mergedStream);

        const chunks: BlobPart[] = [];
        recorder.ondataavailable = (ev) => {
          if (ev.data.size > 0) chunks.push(ev.data);
        };
        const donePromise = new Promise<Blob>((resolve) => {
          recorder.onstop = () =>
            resolve(new Blob(chunks, { type: format.mimeType || 'video/webm' }));
        });

        recorder.start(250);
        await offscreenVideo.play();

        await new Promise<void>((resolve) => {
          const renderLoop = () => {
            if (
              exportCancelRef.current ||
              !offscreenVideo ||
              offscreenVideo.ended ||
              offscreenVideo.currentTime >= clip.endTime
            ) {
              offscreenVideo?.pause();
              resolve();
              return;
            }
            const t = offscreenVideo.currentTime;
            drawVideoFrame(
              ctx,
              canvas.width,
              canvas.height,
              offscreenVideo,
              offscreenVideo.videoWidth,
              offscreenVideo.videoHeight
            );
            drawCaptionOverlay(ctx, canvas.width, canvas.height, t);
            const pct = Math.min(99, Math.max(2, Math.round(((t - clip.startTime) / clipDuration) * 100)));
            setExportProgress(pct);
            requestAnimationFrame(renderLoop);
          };
          requestAnimationFrame(renderLoop);
        });

        recorder.stop();
        const blob = await donePromise;

        if (!exportCancelRef.current && blob.size > 0) {
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = buildClipDownloadFilename(clip.title, aspectRatio, format.ext);
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
          setExportProgress(100);
          setExportNote(`Downloaded ${buildClipDownloadFilename(clip.title, aspectRatio, format.ext)} with video, audio & captions.`);
        } else if (exportCancelRef.current) {
          setExportNote('Download cancelled.');
        }
      } else {
        // YOUTUBE LINK CLIP RENDER (uses same-origin untainted thumbnail proxy + full captions)
        const bgImg = new Image();
        bgImg.crossOrigin = 'anonymous';
        bgImg.src = project.youtubeId
          ? `/api/yt-thumb/${project.youtubeId}`
          : project.thumbnailUrl;

        await new Promise<void>((resolve) => {
          bgImg.onload = () => resolve();
          bgImg.onerror = () => resolve();
          setTimeout(resolve, 4000);
        });

        const stream = canvas.captureStream(24);
        const recorder = format.mimeType
          ? new MediaRecorder(stream, { mimeType: format.mimeType, videoBitsPerSecond: 2_500_000 })
          : new MediaRecorder(stream);

        const chunks: BlobPart[] = [];
        recorder.ondataavailable = (ev) => {
          if (ev.data.size > 0) chunks.push(ev.data);
        };
        const donePromise = new Promise<Blob>((resolve) => {
          recorder.onstop = () =>
            resolve(new Blob(chunks, { type: format.mimeType || 'video/webm' }));
        });

        recorder.start(250);

        const renderSeconds = Math.min(8, Math.max(4, clipDuration));
        const fps = 24;
        const totalFrames = Math.floor(renderSeconds * fps);

        for (let f = 0; f < totalFrames; f++) {
          if (exportCancelRef.current) break;
          const simTime = clip.startTime + (f / totalFrames) * clipDuration;
          drawVideoFrame(
            ctx,
            canvas.width,
            canvas.height,
            bgImg,
            bgImg.naturalWidth,
            bgImg.naturalHeight
          );
          drawCaptionOverlay(ctx, canvas.width, canvas.height, simTime);
          setExportProgress(Math.min(99, Math.max(5, Math.round(((f + 1) / totalFrames) * 100))));
          await new Promise((r) => setTimeout(r, 1000 / fps));
        }

        recorder.stop();
        const blob = await donePromise;

        if (!exportCancelRef.current && blob.size > 0) {
          const filename = buildClipDownloadFilename(clip.title, aspectRatio, format.ext);
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = filename;
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
          setExportProgress(100);
          setExportNote(
            `Downloaded ${filename}. Tip: Upload the raw MP4 file via "Upload MP4" to export full trimmed YouTube footage + original audio.`
          );
        } else if (exportCancelRef.current) {
          setExportNote('Download cancelled.');
        }
      }
    } catch {
      setExportNote('Video download could not complete on this browser. Try Download .SRT or Upload MP4.');
    } finally {
      if (offscreenVideo) {
        offscreenVideo.pause();
        offscreenVideo.src = '';
      }
      if (audioCtx) {
        audioCtx.close().catch(() => {});
      }
      setIsExporting(false);
      setExportProgress(0);
      setTimeout(() => setExportNote(null), 6500);
    }
  };

  const handleCancelExport = () => {
    exportCancelRef.current = true;
  };

  const frameDimensions =
    aspectRatio === '9:16'
      ? 'w-[254px] sm:w-[270px] xl:w-[280px] aspect-[9/16]'
      : aspectRatio === '1:1'
        ? 'w-[290px] sm:w-[340px] aspect-square'
        : 'w-full max-w-[520px] aspect-video';

  const captionVerticalClass = isStreamerSplit
    ? captionStyle.position === 'top'
      ? 'top-[9%]'
      : captionStyle.position === 'middle'
        ? 'top-[36%] -translate-y-1/2'
        : 'bottom-[8%]'
    : captionStyle.position === 'top'
      ? 'top-[14%]'
      : captionStyle.position === 'middle'
        ? 'top-1/2 -translate-y-1/2'
        : 'bottom-[11%]';

  const facecamStyle = useMemo(
    () => getFacecamAnchorStyle(facecamCorner, facecamZoom),
    [facecamCorner, facecamZoom]
  );

  return (
    <section
      aria-label="Video clip preview stage"
      className={`flex w-full max-w-full flex-1 flex-col overflow-x-hidden bg-[#0B0D11] min-w-0 ${className}`}
    >
      {/* Stage Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] px-3 py-2.5 sm:px-5">
        <div className="flex flex-wrap items-center gap-2">
          {/* Aspect Ratio */}
          <div className="flex items-center gap-1 rounded-lg bg-[#141821] p-1">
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

          {/* 9:16 Streamer / Gaming Framing Switcher */}
          {aspectRatio === '9:16' && (
            <div
              role="group"
              aria-label="Vertical video framing"
              className="flex items-center gap-1 rounded-lg bg-[#141821] p-1"
            >
              {(
                [
                  { id: 'full-gameplay', label: 'Full Screen' },
                  { id: 'center-crop', label: 'Center Crop' },
                  { id: 'streamer-split', label: 'Split Cam' },
                ] as Array<{ id: FrameLayoutMode; label: string }>
              ).map((mode) => (
                <button
                  key={mode.id}
                  type="button"
                  onClick={() => setFrameLayout(mode.id)}
                  aria-pressed={frameLayout === mode.id}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    frameLayout === mode.id
                      ? 'bg-[#F43F5E] text-white'
                      : 'text-[#8D96AA] hover:text-white'
                  }`}
                >
                  {mode.label}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {project.sourceType === 'youtube' && (
            <div className="flex items-center gap-1 rounded-lg bg-[#141821] p-1">
              <button
                type="button"
                onClick={() => {
                  setYtEmbedError(null);
                  setPlaybackMode('youtube');
                }}
                className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  playbackMode === 'youtube'
                    ? 'bg-[#232938] text-white'
                    : 'text-[#8D96AA] hover:text-white'
                }`}
              >
                YouTube Video
              </button>
              <button
                type="button"
                onClick={() => setPlaybackMode('studio')}
                className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  playbackMode === 'studio'
                    ? 'bg-[#232938] text-white'
                    : 'text-[#8D96AA] hover:text-white'
                }`}
              >
                Poster Sync
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={handleDownloadSRT}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#141821] px-2.5 py-1.5 text-xs font-medium text-[#D6DCE8] whitespace-nowrap shrink-0 hover:bg-[#1C212E] hover:text-white transition-colors cursor-pointer"
          >
            <Captions className="h-3.5 w-3.5 text-[#9BA3B4]" />
            <span>Download .SRT</span>
          </button>

          <button
            type="button"
            onClick={handleExportBurnedVideo}
            disabled={isExporting}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#F43F5E] px-3 py-1.5 text-xs font-semibold text-white whitespace-nowrap shrink-0 hover:bg-[#E11D48] disabled:opacity-60 transition-colors cursor-pointer"
          >
            {isExporting ? (
              <Film className="h-3.5 w-3.5 animate-pulse" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            <span>{isExporting ? `Saving ${exportProgress}%` : 'Download Video'}</span>
          </button>
        </div>
      </div>

      {/* Streamer Facecam Position & Zoom Bar (shown only when Face + Game split is active) */}
      {isStreamerSplit && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] bg-[#10131A] px-3 py-2 text-xs sm:px-5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium text-[#9BA3B4]">Facecam:</span>
            <div className="flex flex-wrap items-center gap-1 rounded-md bg-[#0B0D11] p-0.5 border border-white/[0.08]">
              {FACECAM_CORNERS.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  title={c.title}
                  aria-label={c.title}
                  onClick={() => setFacecamCorner(c.id)}
                  aria-pressed={facecamCorner === c.id}
                  className={`rounded px-2 py-1 text-[11px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                    facecamCorner === c.id
                      ? 'bg-[#232938] text-white'
                      : 'text-[#8D96AA] hover:text-white'
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="font-medium text-[#9BA3B4]">Zoom:</span>
            <div className="flex items-center gap-1 rounded-md bg-[#0B0D11] p-0.5 border border-white/[0.08]">
              {FACECAM_ZOOM_OPTIONS.map((z) => (
                <button
                  key={z.label}
                  type="button"
                  onClick={() => setFacecamZoom(z.value)}
                  aria-pressed={facecamZoom === z.value}
                  className={`rounded px-2 py-1 text-[11px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                    facecamZoom === z.value
                      ? 'bg-[#232938] text-white'
                      : 'text-[#8D96AA] hover:text-white'
                  }`}
                >
                  {z.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {ytEmbedError && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F59E0B]/25 bg-[#F59E0B]/10 px-4 py-2 text-xs text-[#FDE68A] sm:px-5">
          <span>{ytEmbedError}</span>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => {
                setYtEmbedError(null);
                setPlaybackMode('youtube');
                setYtMountKey((k) => k + 1);
              }}
              className="font-semibold text-white underline underline-offset-4 hover:text-[#FDE68A] cursor-pointer"
            >
              Retry Player
            </button>
            <button
              type="button"
              onClick={() => setPlaybackMode('studio')}
              className="font-medium text-[#FDE68A]/90 underline underline-offset-4 hover:text-white cursor-pointer"
            >
              Use Poster Sync
            </button>
            {project.sourceUrl && (
              <a
                href={`${project.sourceUrl}&t=${Math.floor(clip.startTime)}s`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-semibold text-white underline underline-offset-4 hover:text-[#FDE68A]"
              >
                <span>Open on YouTube</span>
                <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
        </div>
      )}

      {tapVideoHint && playbackMode === 'youtube' && !ytEmbedError && (
        <div className="border-b border-white/[0.08] bg-[#141925] px-4 py-1.5 text-center text-xs text-[#D6DCE8]">
          Tap directly on the gameplay video once so your browser enables real video + audio.
        </div>
      )}

      {!project.transcriptAvailable && clip.captions.length === 0 && (
        <div className="border-b border-white/[0.08] bg-[#141822] px-4 py-1.5 text-center text-xs text-[#B8C1D4]">
          No public spoken transcript on this video — zero fake captions were added. Add exact streamer lines in Captions panel.
        </div>
      )}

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
          data-layout={aspectRatio === '9:16' ? frameLayout : 'standard'}
          className={`relative overflow-hidden rounded-xl border border-white/[0.14] bg-[#060709] shadow-2xl ${frameDimensions}`}
        >
          {/* MODE A: 9:16 STREAMER SPLIT (Top Facecam + Full Uncropped 16:9 Gameplay + Spoken Captions Below) */}
          {isStreamerSplit ? (
            <div className="flex h-full w-full flex-col bg-[#080A0F]">
              {/* 1. TOP PANEL: Streamer Facecam (36% height, zoomed to selected corner) */}
              <div
                data-testid="facecam-panel"
                className="relative h-[36%] w-full shrink-0 overflow-hidden border-b border-white/[0.15] bg-[#0B0D13]"
              >
                <div style={facecamStyle}>
                  {project.sourceType === 'local' && project.localVideoUrl ? (
                    <video
                      ref={facecamVideoElRef}
                      src={project.localVideoUrl}
                      muted
                      playsInline
                      className="h-full w-full object-cover"
                    />
                  ) : playbackMode === 'youtube' && project.youtubeId ? (
                    <>
                      {!(isPlaying && ytFacecamPlaying) && (
                        <div className="pointer-events-none absolute inset-0 z-0 flex items-center justify-center bg-[#0B0D13]" />
                      )}
                      <div
                        ref={ytFacecamContainerRef}
                        data-testid="facecam-yt-layer"
                        data-live={isPlaying && ytFacecamPlaying ? 'true' : 'false'}
                        className={`pointer-events-none relative z-10 h-full w-full transition-opacity duration-200 ${
                          isPlaying && ytFacecamPlaying ? 'opacity-100' : 'opacity-0'
                        }`}
                      />
                    </>
                  ) : (
                    <img
                      src={project.thumbnailUrl}
                      alt={`${clip.title} streamer facecam`}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                  )}
                </div>

                {playbackMode === 'youtube' &&
                  project.sourceType === 'youtube' &&
                  !(isPlaying && ytFacecamPlaying) && (
                    <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center px-4 text-center">
                      <span className="text-[11px] font-medium text-[#8D96AA]">
                        Play video below to sync live facecam
                      </span>
                    </div>
                  )}

                {/* Subtle top edge gradient for clean timecode legibility */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 top-0 h-10 bg-gradient-to-b from-black/65 to-transparent"
                />
              </div>

              {/* 2. MIDDLE PANEL: 100% Full Uncropped 16:9 Gameplay Screen */}
              <div
                data-testid="gameplay-panel"
                className="relative w-full aspect-video shrink-0 overflow-hidden border-b border-white/[0.12] bg-black"
              >
                {project.sourceType === 'local' && project.localVideoUrl ? (
                  <video
                    ref={videoElRef}
                    src={project.localVideoUrl}
                    playsInline
                    className="h-full w-full object-contain bg-black"
                    onTimeUpdate={(e) => {
                      const t = e.currentTarget.currentTime;
                      if (
                        facecamVideoElRef.current &&
                        Math.abs(facecamVideoElRef.current.currentTime - t) > 0.25
                      ) {
                        facecamVideoElRef.current.currentTime = t;
                      }
                      if (t >= clip.endTime) {
                        if (loopClip) {
                          e.currentTarget.currentTime = clip.startTime;
                          syncFacecamPlayer('play', clip.startTime);
                          onTimeChange(clip.startTime);
                        } else {
                          e.currentTarget.pause();
                          syncFacecamPlayer('pause');
                          onSetPlaying(false);
                        }
                      } else {
                        onTimeChange(Number(t.toFixed(2)));
                      }
                    }}
                  />
                ) : playbackMode === 'youtube' && project.youtubeId ? (
                  <div className="relative h-full w-full bg-black">
                    {!ytReady && (
                      <img
                        src={project.thumbnailUrl}
                        alt={clip.title}
                        referrerPolicy="no-referrer"
                        className="absolute inset-0 h-full w-full object-cover opacity-75"
                      />
                    )}
                    <div ref={ytContainerRef} className="h-full w-full" />
                  </div>
                ) : (
                  <img
                    src={project.thumbnailUrl}
                    alt={clip.title}
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover"
                  />
                )}
              </div>

              {/* 3. BOTTOM PANEL: Ambient Backdrop Stage for Spoken Captions */}
              <div className="relative flex-1 overflow-hidden bg-[#080A0F]">
                <img
                  src={project.thumbnailUrl}
                  alt=""
                  aria-hidden="true"
                  referrerPolicy="no-referrer"
                  className="pointer-events-none absolute inset-0 h-full w-full scale-125 object-cover opacity-25 blur-xl"
                />
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 bg-gradient-to-b from-[#080A0F]/65 via-[#080A0F]/45 to-[#080A0F]/90"
                />
              </div>
            </div>
          ) : isFullGameplay ? (
            /* MODE B: 9:16 FULL GAMEPLAY FIT (100% Uncropped Gameplay centered over blurred ambient canvas) */
            <div className="relative flex h-full w-full flex-col justify-center bg-[#080A0F]">
              <img
                src={project.thumbnailUrl}
                alt=""
                aria-hidden="true"
                referrerPolicy="no-referrer"
                className="pointer-events-none absolute inset-0 h-full w-full scale-125 object-cover opacity-30 blur-2xl"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-black/55"
              />
              <div
                data-testid="gameplay-panel"
                className="relative z-10 w-full aspect-video overflow-hidden border-y border-white/[0.14] bg-black shadow-xl -mt-10"
              >
                {project.sourceType === 'local' && project.localVideoUrl ? (
                  <video
                    ref={videoElRef}
                    src={project.localVideoUrl}
                    playsInline
                    className="h-full w-full object-contain bg-black"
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
                  <div className="relative h-full w-full bg-black">
                    {!ytReady && (
                      <img
                        src={project.thumbnailUrl}
                        alt={clip.title}
                        referrerPolicy="no-referrer"
                        className="absolute inset-0 h-full w-full object-cover opacity-75"
                      />
                    )}
                    <div ref={ytContainerRef} className="h-full w-full" />
                  </div>
                ) : (
                  <img
                    src={project.thumbnailUrl}
                    alt={clip.title}
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover"
                  />
                )}
              </div>
            </div>
          ) : (
            /* MODE C: CLASSIC FULL-BLEED (Center Crop 9:16, 1:1, or Native 16:9) */
            <>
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
                <div className="relative h-full w-full overflow-hidden bg-[#060709]">
                  {!ytReady && (
                    <img
                      src={project.thumbnailUrl}
                      alt={clip.title}
                      referrerPolicy="no-referrer"
                      className="absolute inset-0 h-full w-full object-cover opacity-70"
                    />
                  )}
                  <div
                    ref={ytContainerRef}
                    className={`absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 ${
                      aspectRatio === '9:16'
                        ? 'h-full w-[318%]'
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

              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/75 via-black/10 to-black/30"
              />
            </>
          )}

          {/* Top quiet clip timecode */}
          <div className="pointer-events-none absolute inset-x-3 top-2.5 z-20 flex items-center justify-between gap-2 whitespace-nowrap text-[10px] font-mono tabular-nums text-white/90">
            <span>
              {isStreamerSplit
                ? '9:16 · Split Cam'
                : isFullGameplay
                  ? '9:16 · Full Screen'
                  : aspectRatio}
            </span>
            <span>
              {formatPreciseTimecode(relativeTime)} / {formatPreciseTimecode(clipDuration)}
            </span>
          </div>

          {/* LIVE SYNCHRONIZED STREAMER-SPOKEN CAPTION LAYER */}
          {captionStyle.enabled && activeCaption && (
            <div
              data-testid="live-video-caption"
              className={`pointer-events-none absolute inset-x-2.5 z-20 flex justify-center text-center ${captionVerticalClass}`}
            >
              <div
                key={activeCaption.segment.id}
                className={`animate-caption-pop max-w-[94%] leading-tight ${
                  captionStyle.preset === 'clean-box'
                    ? 'rounded-lg bg-[#0B0D11]/88 px-3.5 py-2 backdrop-blur-sm border border-white/10'
                    : captionStyle.preset === 'editorial'
                      ? 'bg-black/70 px-3 py-1.5 rounded-md'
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

          {/* Click overlay ONLY for local MP4 & Poster Sync; in YouTube mode let taps hit the real YouTube iframe directly for reliable mobile audio */}
          {!(playbackMode === 'youtube' && project.sourceType === 'youtube' && project.youtubeId) ? (
            <button
              type="button"
              onClick={handlePlayPauseClick}
              aria-label={isPlaying ? 'Pause clip preview' : 'Play clip preview'}
              className="absolute inset-0 z-10 flex items-center justify-center bg-black/0 hover:bg-black/15 transition-colors cursor-pointer group"
            >
              {!isPlaying && (
                <span className="flex h-12 w-12 items-center justify-center rounded-full bg-black/65 text-white border border-white/20 backdrop-blur-sm group-hover:scale-105 transition-transform">
                  <Play className="h-5 w-5 translate-x-0.5 fill-current" />
                </span>
              )}
            </button>
          ) : ytLoading ? (
            <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center">
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-black/70 text-white border border-white/20 backdrop-blur-sm">
                <Loader2 className="h-5 w-5 animate-spin" />
              </span>
            </div>
          ) : null}
        </div>
      </div>

      {/* Bottom Timeline & Trim Controls */}
      <div className="border-t border-white/[0.08] bg-[#10131A] px-4 py-3.5 sm:px-6">
        {/* Interactive Scrubber with caption segment markers */}
        <div className="mb-3">
          <div className="relative h-7 flex items-center">
            <div className="relative h-2 w-full rounded-full bg-[#1E2433] overflow-hidden">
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
              onClick={handlePlayPauseClick}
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
              onClick={handleToggleMute}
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

        {/* Dedicated Download Video & Subtitles Action Row */}
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-white/[0.06] pt-3">
          <button
            type="button"
            data-testid="download-video-btn"
            onClick={handleExportBurnedVideo}
            disabled={isExporting}
            className="relative inline-flex flex-1 min-w-[170px] items-center justify-center gap-2 overflow-hidden rounded-lg bg-[#F43F5E] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#E11D48] disabled:opacity-80 transition-colors cursor-pointer"
          >
            {isExporting && (
              <span
                aria-hidden="true"
                className="absolute inset-y-0 left-0 bg-white/20 transition-all duration-150"
                style={{ width: `${exportProgress}%` }}
              />
            )}
            <span className="relative z-10 inline-flex items-center gap-2">
              {isExporting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Download className="h-4 w-4" />
              )}
              <span>
                {isExporting
                  ? `Downloading Video (${exportProgress}%)...`
                  : `Download Video (${aspectRatio})`}
              </span>
            </span>
          </button>

          {isExporting && (
            <button
              type="button"
              onClick={handleCancelExport}
              aria-label="Cancel video download"
              className="inline-flex items-center justify-center gap-1 rounded-lg border border-white/[0.12] bg-[#161A23] px-3 py-2.5 text-xs font-medium text-[#D6DCE8] hover:bg-[#1E2433] hover:text-white transition-colors cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
              <span>Cancel</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleDownloadSRT}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#161A23] px-3.5 py-2.5 text-xs font-medium text-[#D6DCE8] whitespace-nowrap hover:bg-[#1E2433] hover:text-white transition-colors cursor-pointer"
          >
            <Captions className="h-4 w-4 text-[#9BA3B4]" />
            <span>Download .SRT</span>
          </button>
        </div>
      </div>
    </section>
  );
}
