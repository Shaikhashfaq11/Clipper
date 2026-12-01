import { extractYouTubeVideoId } from '../src/utils/clipUtils.ts';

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
  const regex = /<text\s+start="([\d.]+)"(?:\s+dur="([\d.]+)")?[^>]*>([\s\S]*?)<\/text>/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(xml)) !== null) {
    const start = parseFloat(match[1]);
    const duration = parseFloat(match[2] ?? '3');
    const text = decodeXmlEntities(match[3]);
    if (Number.isFinite(start) && text.length > 0) {
      lines.push({
        start: Number(start.toFixed(2)),
        duration: Number((Number.isFinite(duration) && duration > 0 ? duration : 2.5).toFixed(2)),
        text,
      });
    }
  }
  return lines;
}

async function fetchWithTimeout(url: string, timeoutMs = 6000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        'Accept-Language': 'en-US,en;q=0.9,hi;q=0.8',
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetches YouTube metadata and public transcript safely using only a strictly validated 11-char video ID.
 * Never makes requests to arbitrary user-provided hosts.
 */
export async function fetchYouTubeVideoData(rawUrl: string): Promise<YouTubeMetadataResult> {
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
        thumbnail_url?: string;
      };
      if (typeof data.title === 'string' && data.title.trim()) {
        title = data.title.trim();
      }
      if (typeof data.author_name === 'string' && data.author_name.trim()) {
        authorName = data.author_name.trim();
      }
    }
  } catch {
    // Continue gracefully to watch page fallback
  }

  // 2. Attempt to extract duration & public captionTracks from YouTube watch HTML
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

      // Extract captionTracks JSON safely
      const tracksMarker = '"captionTracks":';
      const idx = html.indexOf(tracksMarker);
      if (idx !== -1) {
        const slice = html.slice(idx + tracksMarker.length, idx + tracksMarker.length + 20000);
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

            const preferredTrack =
              tracks.find((t) => t.languageCode === 'en') ||
              tracks.find((t) => t.languageCode === 'hi') ||
              tracks[0];

            if (preferredTrack?.baseUrl) {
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
                  transcript = parseTimedTextXml(xml);
                }
              }
            }
          }
        }
      }
    }
  } catch {
    // Non-fatal: Gemini will still analyze video metadata/context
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
