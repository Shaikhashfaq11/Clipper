import type {
  CaptionSegment,
  CaptionWord,
  ConnectedAccount,
  FacecamCorner,
  SocialPlatform,
} from '../types/studio.ts';

const YT_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;

const ALLOWED_YT_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
  'www.youtu.be',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
]);

/**
 * Strictly extracts an 11-character YouTube video ID from a user-supplied URL.
 * Rejects non-YouTube domains and malformed IDs to prevent SSRF or invalid lookups.
 */
export function extractYouTubeVideoId(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  // Allow direct 11-char ID only if it has no spaces or slashes
  if (YT_ID_REGEX.test(trimmed)) {
    return trimmed;
  }

  let parsed: URL;
  try {
    const withProtocol = /^https?:\/\//i.test(trimmed)
      ? trimmed
      : `https://${trimmed}`;
    parsed = new URL(withProtocol);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_YT_HOSTS.has(host)) {
    return null;
  }

  let candidate: string | null = null;

  if (host === 'youtu.be' || host === 'www.youtu.be') {
    const segments = parsed.pathname.split('/').filter(Boolean);
    candidate = segments[0] ?? null;
  } else {
    const vParam = parsed.searchParams.get('v');
    if (vParam) {
      candidate = vParam;
    } else {
      const segments = parsed.pathname.split('/').filter(Boolean);
      if (
        segments.length >= 2 &&
        (segments[0] === 'shorts' ||
          segments[0] === 'embed' ||
          segments[0] === 'live' ||
          segments[0] === 'v')
      ) {
        candidate = segments[1];
      }
    }
  }

  if (candidate && YT_ID_REGEX.test(candidate)) {
    return candidate;
  }

  return null;
}

export function formatTimecode(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatPreciseTimecode(totalSeconds: number): string {
  const safe = Math.max(0, Number.isFinite(totalSeconds) ? totalSeconds : 0);
  const totalTenths = Math.round(safe * 10);
  const tenths = totalTenths % 10;
  const wholeSecs = Math.floor(totalTenths / 10);
  const mins = Math.floor(wholeSecs / 60);
  const secs = wholeSecs % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

export function formatDurationBadge(seconds: number): string {
  const safe = Math.max(1, Math.round(Number.isFinite(seconds) ? seconds : 0));
  if (safe < 60) return `${safe}s`;
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}m ${String(s).padStart(2, '0')}s`;
}

export function clampClipRange(
  start: number,
  end: number,
  maxDuration: number,
  minLength = 5
): { start: number; end: number } {
  const safeMax = Math.max(minLength, maxDuration);
  let s = Math.max(0, Math.min(start, safeMax - minLength));
  let e = Math.max(s + minLength, Math.min(end, safeMax));
  s = Number(s.toFixed(1));
  e = Number(e.toFixed(1));
  return { start: s, end: e };
}

/**
 * Generates evenly weighted word-level timings for a caption segment
 * based on character lengths, or preserves existing word timings.
 */
export function buildTimedWords(segment: CaptionSegment): CaptionWord[] {
  if (segment.words && segment.words.length > 0) {
    return segment.words;
  }

  const rawWords = segment.text
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  if (rawWords.length === 0) return [];

  const duration = Math.max(0.2, segment.end - segment.start);
  const weights = rawWords.map((w) => Math.max(2, w.length));
  const totalWeight = weights.reduce((acc, w) => acc + w, 0);

  let cursor = segment.start;
  return rawWords.map((word, i) => {
    const share = (weights[i] / totalWeight) * duration;
    const wordStart = cursor;
    const wordEnd = i === rawWords.length - 1 ? segment.end : cursor + share;
    cursor = wordEnd;
    return {
      word,
      start: Number(wordStart.toFixed(3)),
      end: Number(wordEnd.toFixed(3)),
    };
  });
}

export interface ActiveCaptionFrame {
  segment: CaptionSegment;
  words: CaptionWord[];
  activeWordIndex: number;
  visibleWords: CaptionWord[];
  visibleActiveIndex: number;
}

/**
 * Finds the active caption segment and highlighted word at a given playback timestamp,
 * chunking long sentences into punchy social-media chunks (maxWordsPerChunk).
 */
export function getActiveCaptionAtTime(
  captions: CaptionSegment[],
  currentTime: number,
  maxWordsPerChunk = 4
): ActiveCaptionFrame | null {
  const segment = captions.find(
    (c) => currentTime >= c.start - 0.05 && currentTime <= c.end + 0.05
  );
  if (!segment) return null;

  const words = buildTimedWords(segment);
  if (words.length === 0) return null;

  let activeWordIndex = words.findIndex(
    (w) => currentTime >= w.start && currentTime <= w.end
  );

  if (activeWordIndex === -1) {
    if (currentTime < words[0].start) {
      activeWordIndex = 0;
    } else {
      activeWordIndex = words.length - 1;
    }
  }

  const chunkSize = Math.max(2, Math.min(6, Math.round(maxWordsPerChunk)));
  const chunkIndex = Math.floor(activeWordIndex / chunkSize);
  const chunkStart = chunkIndex * chunkSize;
  const visibleWords = words.slice(chunkStart, chunkStart + chunkSize);
  const visibleActiveIndex = activeWordIndex - chunkStart;

  return {
    segment,
    words,
    activeWordIndex,
    visibleWords,
    visibleActiveIndex,
  };
}

function formatSrtTimestamp(seconds: number): string {
  const safe = Math.max(0, seconds);
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const ms = Math.round((safe - Math.floor(safe)) * 1000);
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

function formatVttTimestamp(seconds: number): string {
  return formatSrtTimestamp(seconds).replace(',', '.');
}

export function generateSRT(captions: CaptionSegment[], clipStart: number): string {
  const sorted = [...captions].sort((a, b) => a.start - b.start);
  return sorted
    .map((cap, idx) => {
      const relStart = Math.max(0, cap.start - clipStart);
      const relEnd = Math.max(relStart + 0.2, cap.end - clipStart);
      return `${idx + 1}\n${formatSrtTimestamp(relStart)} --> ${formatSrtTimestamp(relEnd)}\n${cap.text.trim()}\n`;
    })
    .join('\n');
}

export function generateVTT(captions: CaptionSegment[], clipStart: number): string {
  const sorted = [...captions].sort((a, b) => a.start - b.start);
  const body = sorted
    .map((cap) => {
      const relStart = Math.max(0, cap.start - clipStart);
      const relEnd = Math.max(relStart + 0.2, cap.end - clipStart);
      return `${formatVttTimestamp(relStart)} --> ${formatVttTimestamp(relEnd)}\n${cap.text.trim()}\n`;
    })
    .join('\n');
  return `WEBVTT\n\n${body}`;
}

export interface PublishValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

export function validatePublishPayload(params: {
  platforms: SocialPlatform[];
  connectedAccounts: ConnectedAccount[];
  postTitle: string;
  clipDuration: number;
  scheduleMode: 'now' | 'schedule';
  scheduledFor?: string;
}): PublishValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (params.platforms.length === 0) {
    errors.push('Select at least one destination platform (YouTube Shorts or Instagram Reels).');
  }

  for (const platform of params.platforms) {
    const account = params.connectedAccounts.find((a) => a.platform === platform && a.connected);
    if (!account) {
      const label = platform === 'youtube' ? 'YouTube' : 'Instagram';
      errors.push(`Connect your ${label} account before publishing.`);
    }
  }

  const trimmedTitle = params.postTitle.trim();
  if (!trimmedTitle) {
    errors.push('Enter a post title before publishing.');
  } else if (params.platforms.includes('youtube') && trimmedTitle.length > 100) {
    errors.push('YouTube Shorts titles must be 100 characters or fewer.');
  }

  if (params.scheduleMode === 'schedule' && !params.scheduledFor) {
    errors.push('Choose a date and time for the scheduled post.');
  }

  if (params.platforms.includes('youtube') && params.clipDuration > 60) {
    warnings.push('Clips over 60 seconds upload as standard vertical videos rather than Shorts.');
  }

  if (params.platforms.includes('instagram') && params.clipDuration > 90) {
    warnings.push('Instagram Reels perform best under 90 seconds.');
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  };
}

/**
 * Removes non-speech tags such as [Music], [Applause], (SFX), musical notes,
 * and transcript speaker chevrons so captions ONLY show what the streamer actually says.
 */
export function sanitizeSpokenText(raw: string): string {
  if (!raw) return '';
  const cleaned = raw
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\((?:music|applause|laughter|cheering|sound|sfx|inaudible|crosstalk|screaming|gunshots?|explosions?)[^)]*\)/gi, ' ')
    .replace(/[♪♫🎵🎶]+/g, ' ')
    .replace(/(^|\s)>>+\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Discard pure punctuation leftovers
  if (!cleaned || /^[\p{P}\p{S}\s]+$/u.test(cleaned)) {
    return '';
  }
  return cleaned;
}

export interface RawTranscriptLine {
  start: number;
  duration: number;
  text: string;
}

/**
 * Extracts strictly verbatim spoken caption segments from a YouTube transcript
 * within [startTime, endTime]. Never fabricates words if no speech occurred.
 */
export function buildSpokenCaptionsFromTranscript(
  transcript: RawTranscriptLine[],
  startTime: number,
  endTime: number,
  idPrefix = 'cap'
): CaptionSegment[] {
  if (!Array.isArray(transcript) || transcript.length === 0 || endTime <= startTime) {
    return [];
  }

  const relevant = transcript
    .map((line) => {
      const segStart = line.start;
      const segEnd = line.start + Math.max(0.4, line.duration || 2.2);
      return {
        start: segStart,
        end: segEnd,
        text: sanitizeSpokenText(line.text),
      };
    })
    .filter(
      (line) =>
        line.text.length > 0 &&
        line.end > startTime + 0.1 &&
        line.start < endTime - 0.1
    )
    .sort((a, b) => a.start - b.start);

  const segments: CaptionSegment[] = [];
  for (let i = 0; i < relevant.length; i++) {
    const cur = relevant[i];
    const clampedStart = Math.max(startTime, cur.start);
    const nextStart = relevant[i + 1]?.start;
    const rawEnd = nextStart ? Math.min(cur.end, nextStart) : cur.end;
    const clampedEnd = Math.min(endTime, Math.max(clampedStart + 0.4, rawEnd));
    if (clampedEnd <= clampedStart + 0.15) continue;

    segments.push({
      id: `${idPrefix}-${segments.length + 1}`,
      start: Number(clampedStart.toFixed(2)),
      end: Number(clampedEnd.toFixed(2)),
      text: cur.text,
    });
  }

  return segments;
}

/**
 * Computes the exact source crop box for extracting a streamer's corner facecam
 * from a 16:9 gameplay stream (used by both preview styling and canvas export).
 */
export function getFacecamCropBox(
  corner: FacecamCorner,
  zoom: number,
  sourceWidth: number,
  sourceHeight: number
): { sx: number; sy: number; sw: number; sh: number } {
  const safeZoom = Math.max(1.8, Math.min(5.5, Number.isFinite(zoom) ? zoom : 4));
  const sw = sourceWidth / safeZoom;
  const sh = sourceHeight / safeZoom;

  const isRight = corner === 'bottom-right' || corner === 'top-right';
  const isBottom = corner === 'bottom-left' || corner === 'bottom-right';

  const sx = isRight ? Math.max(0, sourceWidth - sw) : 0;
  const sy = isBottom ? Math.max(0, sourceHeight - sh) : 0;

  return {
    sx: Math.round(sx),
    sy: Math.round(sy),
    sw: Math.round(sw),
    sh: Math.round(sh),
  };
}

export interface SupportedVideoFormat {
  mimeType: string;
  ext: 'mp4' | 'webm';
}

const VIDEO_EXPORT_CANDIDATES: Array<SupportedVideoFormat> = [
  { mimeType: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', ext: 'mp4' },
  { mimeType: 'video/mp4;codecs=avc1', ext: 'mp4' },
  { mimeType: 'video/mp4', ext: 'mp4' },
  { mimeType: 'video/webm;codecs=vp9,opus', ext: 'webm' },
  { mimeType: 'video/webm;codecs=vp8,opus', ext: 'webm' },
  { mimeType: 'video/webm;codecs=vp9', ext: 'webm' },
  { mimeType: 'video/webm', ext: 'webm' },
];

/**
 * Picks the highest-compatibility MediaRecorder video format supported by the user's browser,
 * preferring MP4 for mobile Gallery / Reels / Shorts compatibility and falling back to WebM.
 */
export function pickSupportedVideoFormat(
  isTypeSupported: (mime: string) => boolean
): SupportedVideoFormat {
  for (const candidate of VIDEO_EXPORT_CANDIDATES) {
    try {
      if (isTypeSupported(candidate.mimeType)) {
        return candidate;
      }
    } catch {
      // ignore unsupported query
    }
  }
  return { mimeType: '', ext: 'webm' };
}

/**
 * Builds a clean, filesystem-safe download filename for an exported clip or subtitle file.
 */
export function buildClipDownloadFilename(
  title: string,
  aspectRatio: string,
  ext: string
): string {
  const slug =
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'clipcut-clip';
  const ratioSlug = aspectRatio.replace(/[^0-9a-z]+/gi, 'x') || '9x16';
  const cleanExt = ext.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'mp4';
  return `${slug}-${ratioSlug}.${cleanExt}`;
}


