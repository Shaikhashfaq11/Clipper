import { extractYouTubeVideoId, sanitizeSpokenText } from '../src/utils/clipUtils.ts';
import type { CaptionLanguage } from '../src/types/studio.ts';

export interface YouTubeTranscriptLine {
  start: number;
  duration: number;
  text: string;
}

export interface YouTubeMetadataResult {
  videoId: string;
  canonicalUrl: string;
  title: string;
  authorName: string;
  thumbnailUrl: string;
  durationSeconds: number;
  transcript: YouTubeTranscriptLine[];
  transcriptAvailable: boolean;
}

const YT_ID_STRICT = /^[a-zA-Z0-9_-]{11}$/;

function decodeXmlEntities(input: string): string {
  return input
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&#(\d+);/g, (_m, code) => String.fromCharCode(Number(code)))
    .replace(/\s+/g, ' ')
    .trim();
}

function parseTimedTextXml(xml: string): YouTubeTranscriptLine[] {
  const lines: YouTubeTranscriptLine[] = [];

  // Format 1: Classic <text start="1.23" dur="2.5">...</text>
  const textRegex = /<text\s+start="([\d.]+)"(?:\s+dur="([\d.]+)")?[^>]*>([\s\S]*?)<\/text>/g;
  let match: RegExpExecArray | null;
  while ((match = textRegex.exec(xml)) !== null) {
    const start = parseFloat(match[1]);
    const duration = parseFloat(match[2] ?? '3');
    const text = sanitizeSpokenText(decodeXmlEntities(match[3]));
    if (Number.isFinite(start) && text.length > 0) {
      lines.push({
        start: Number(start.toFixed(2)),
        duration: Number((Number.isFinite(duration) && duration > 0 ? duration : 2.5).toFixed(2)),
        text,
      });
    }
  }

  if (lines.length > 0) return lines;

  // Format 2: srv3 <p t="12340" d="3000">...</p> (milliseconds)
  const pRegex = /<p\s+[^>]*t="(\d+)"(?:\s+d="(\d+)")?[^>]*>([\s\S]*?)<\/p>/g;
  while ((match = pRegex.exec(xml)) !== null) {
    const startMs = parseInt(match[1], 10);
    const durMs = parseInt(match[2] ?? '3000', 10);
    const text = sanitizeSpokenText(decodeXmlEntities(match[3]));
    if (Number.isFinite(startMs) && text.length > 0) {
      lines.push({
        start: Number((startMs / 1000).toFixed(2)),
        duration: Number((Number.isFinite(durMs) && durMs > 0 ? durMs / 1000 : 2.5).toFixed(2)),
        text,
      });
    }
  }

  return lines;
}

async function fetchWithTimeout(
  url: string,
  timeoutMs = 6000,
  init?: RequestInit
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        'Accept-Language': 'en-US,en;q=0.9,hi;q=0.8',
        ...(init?.headers ?? {}),
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchTranscriptFromTracks(
  tracks: Array<{ baseUrl?: string; languageCode?: string }>,
  preferredLanguage: CaptionLanguage = 'auto'
): Promise<YouTubeTranscriptLine[]> {
  const preferHindiFirst = preferredLanguage === 'hindi' || preferredLanguage === 'hinglish';
  const preferredTrack = preferHindiFirst
    ? tracks.find((t) => t.languageCode === 'hi' || t.languageCode === 'hi-Latn') ||
      tracks.find((t) => t.languageCode === 'en-IN') ||
      tracks.find((t) => t.languageCode === 'en') ||
      tracks.find((t) => t.languageCode?.startsWith('hi')) ||
      tracks.find((t) => t.languageCode?.startsWith('en')) ||
      tracks[0]
    : tracks.find((t) => t.languageCode === 'en') ||
      tracks.find((t) => t.languageCode === 'en-IN') ||
      tracks.find((t) => t.languageCode === 'hi') ||
      tracks.find((t) => t.languageCode?.startsWith('en')) ||
      tracks[0];

  if (!preferredTrack?.baseUrl) return [];

  try {
    const parsedTrackUrl = new URL(preferredTrack.baseUrl);
    // Strict SSRF check: only allow youtube.com timedtext URLs
    if (
      parsedTrackUrl.protocol === 'https:' &&
      (parsedTrackUrl.hostname === 'www.youtube.com' ||
        parsedTrackUrl.hostname === 'youtube.com') &&
      parsedTrackUrl.pathname.startsWith('/api/timedtext')
    ) {
      const capRes = await fetchWithTimeout(parsedTrackUrl.toString(), 5000);
      if (capRes.ok) {
        const xml = await capRes.text();
        const parsed = parseTimedTextXml(xml);
        if (parsed.length > 0) return parsed;
      }

      // Retry with explicit srv3 format if default XML returned empty
      parsedTrackUrl.searchParams.set('fmt', 'srv3');
      const srv3Res = await fetchWithTimeout(parsedTrackUrl.toString(), 5000);
      if (srv3Res.ok) {
        const xml = await srv3Res.text();
        return parseTimedTextXml(xml);
      }
    }
  } catch {
    // ignore malformed track URL
  }
  return [];
}

/**
 * Fetches YouTube metadata and public transcript safely using only a strictly validated 11-char video ID.
 * Never makes requests to arbitrary user-provided hosts.
 */
export async function fetchYouTubeVideoData(
  rawUrl: string,
  preferredLanguage: CaptionLanguage = 'auto'
): Promise<YouTubeMetadataResult> {
  const videoId = extractYouTubeVideoId(rawUrl);
  if (!videoId || !YT_ID_STRICT.test(videoId)) {
    throw new Error('Please paste a valid YouTube video URL (youtube.com/watch?v=... or youtu.be/...).');
  }

  const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const thumbnailUrl = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

  let title = `YouTube Video (${videoId})`;
  let authorName = 'YouTube Creator';
  let durationSeconds = 360;
  let transcript: YouTubeTranscriptLine[] = [];

  // 1. Fetch YouTube oEmbed (fast, reliable public metadata)
  try {
    const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(canonicalUrl)}&format=json`;
    const oembedRes = await fetchWithTimeout(oembedUrl, 5000);
    if (oembedRes.ok) {
      const data = (await oembedRes.json()) as {
        title?: string;
        author_name?: string;
      };
      if (typeof data.title === 'string' && data.title.trim()) {
        title = data.title.trim();
      }
      if (typeof data.author_name === 'string' && data.author_name.trim()) {
        authorName = data.author_name.trim();
      }
    }
  } catch {
    // Continue gracefully
  }

  // 2. Attempt YouTube watch HTML for duration, captionTracks, and Innertube fallback
  let innertubeKey: string | null = null;
  try {
    const watchRes = await fetchWithTimeout(canonicalUrl, 6000);
    if (watchRes.ok) {
      const html = await watchRes.text();

      const lengthMatch = html.match(/"lengthSeconds":"(\d+)"/);
      if (lengthMatch) {
        const parsedDur = parseInt(lengthMatch[1], 10);
        if (Number.isFinite(parsedDur) && parsedDur >= 10) {
          durationSeconds = parsedDur;
        }
      }

      const keyMatch = html.match(/"INNERTUBE_API_KEY":"([^"]+)"/);
      if (keyMatch) {
        innertubeKey = keyMatch[1];
      }

      // Extract captionTracks JSON safely
      const tracksMarker = '"captionTracks":';
      const idx = html.indexOf(tracksMarker);
      if (idx !== -1) {
        const slice = html.slice(idx + tracksMarker.length, idx + tracksMarker.length + 24000);
        const arrayStart = slice.indexOf('[');
        if (arrayStart !== -1) {
          let depth = 0;
          let arrayEnd = -1;
          for (let i = arrayStart; i < slice.length; i++) {
            if (slice[i] === '[') depth++;
            else if (slice[i] === ']') {
              depth--;
              if (depth === 0) {
                arrayEnd = i;
                break;
              }
            }
          }
          if (arrayEnd !== -1) {
            const tracksJson = slice.slice(arrayStart, arrayEnd + 1);
            const tracks = JSON.parse(tracksJson) as Array<{
              baseUrl?: string;
              languageCode?: string;
            }>;
            transcript = await fetchTranscriptFromTracks(tracks, preferredLanguage);
          }
        }
      }
    }
  } catch {
    // Non-fatal
  }

  // 3. Innertube ANDROID + IOS player fallback if desktop watch page omitted captionTracks
  if (transcript.length === 0 && innertubeKey) {
    const innertubeClients = [
      {
        clientName: 'ANDROID',
        clientVersion: '20.10.38',
        androidSdkVersion: 34,
        hl: preferredLanguage === 'hindi' || preferredLanguage === 'hinglish' ? 'hi' : 'en',
        gl: 'IN',
      },
      {
        clientName: 'IOS',
        clientVersion: '20.10.4',
        deviceMake: 'Apple',
        deviceModel: 'iPhone16,2',
        hl: 'en',
        gl: 'IN',
      },
    ];

    for (const client of innertubeClients) {
      if (transcript.length > 0) break;
      try {
        const playerRes = await fetchWithTimeout(
          `https://www.youtube.com/youtubei/v1/player?key=${encodeURIComponent(innertubeKey)}`,
          5000,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              videoId,
              context: { client },
            }),
          }
        );

        if (playerRes.ok) {
          const playerData = (await playerRes.json()) as {
            videoDetails?: { lengthSeconds?: string; title?: string; author?: string };
            captions?: {
              playerCaptionsTracklistRenderer?: {
                captionTracks?: Array<{ baseUrl?: string; languageCode?: string }>;
              };
            };
          };

          const dur = Number(playerData.videoDetails?.lengthSeconds);
          if (Number.isFinite(dur) && dur >= 10) {
            durationSeconds = dur;
          }
          if (playerData.videoDetails?.title && title.startsWith('YouTube Video (')) {
            title = playerData.videoDetails.title;
          }
          if (playerData.videoDetails?.author && authorName === 'YouTube Creator') {
            authorName = playerData.videoDetails.author;
          }

          const tracks = playerData.captions?.playerCaptionsTracklistRenderer?.captionTracks;
          if (Array.isArray(tracks) && tracks.length > 0) {
            transcript = await fetchTranscriptFromTracks(tracks, preferredLanguage);
          }
        }
      } catch {
        // Non-fatal
      }
    }
  }

  return {
    videoId,
    canonicalUrl,
    title,
    authorName,
    thumbnailUrl,
    durationSeconds,
    transcript,
    transcriptAvailable: transcript.length > 0,
  };
}
