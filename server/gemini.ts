import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type {
  CaptionLanguage,
  CaptionSegment,
  ClipItem,
  SocialPlatform,
} from '../src/types/studio.ts';
import {
  buildSpokenCaptionsFromTranscript,
  sanitizeSpokenText,
} from '../src/utils/clipUtils.ts';
import type { YouTubeMetadataResult } from './youtube.ts';

const PRIMARY_MODEL = 'gemini-4-hydrogen';
const FALLBACK_MODEL = 'gemini-3.1-flash-lite';

export class GeminiApiError extends Error {
  statusCode: number;

  constructor(message: string, statusCode = 500) {
    super(message);
    this.name = 'GeminiApiError';
    this.statusCode = statusCode;
  }
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new GeminiApiError(
      'GEMINI_API_KEY is missing on the server. Add GEMINI_API_KEY in Settings > Secrets (or Cloud Run Variables & Secrets) and retry.',
      503
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function parseFriendlyGeminiError(err: unknown): {
  message: string;
  statusCode: number;
  retryable: boolean;
} {
  const raw = err instanceof Error ? err.message : String(err ?? 'Unknown AI error');
  let code = 500;
  let msg = raw;

  // Unwrap nested JSON error strings returned by @google/genai
  try {
    const parsed = JSON.parse(raw) as {
      error?: { code?: number; message?: string; status?: string };
      code?: number;
      message?: string;
    };
    const inner = parsed.error ?? parsed;
    if (typeof inner.code === 'number') code = inner.code;
    if (typeof inner.message === 'string' && inner.message.trim()) {
      msg = inner.message.trim();
    }
  } catch {
    // Plain text message
  }

  const lower = `${raw} ${msg}`.toLowerCase();

  if (lower.includes('api_key_invalid') || lower.includes('api key not valid') || code === 401) {
    return {
      message: 'The configured GEMINI_API_KEY is invalid. Check your key in Settings > Secrets or Cloud Run Variables.',
      statusCode: 401,
      retryable: false,
    };
  }

  if (lower.includes('permission_denied') || code === 403) {
    return {
      message: 'Permission denied by Gemini API. Check your API key permissions in Settings > Secrets.',
      statusCode: 403,
      retryable: false,
    };
  }

  if (lower.includes('503') || lower.includes('unavailable') || lower.includes('high demand') || lower.includes('overloaded')) {
    return {
      message: 'Gemini is temporarily experiencing high demand. Please retry in a few seconds.',
      statusCode: 503,
      retryable: true,
    };
  }

  if (lower.includes('429') || lower.includes('resource_exhausted') || lower.includes('quota')) {
    return {
      message: 'Gemini API rate limit reached. Wait a moment and try again, or check your quota in Settings > Secrets.',
      statusCode: 429,
      retryable: true,
    };
  }

  if (lower.includes('fetch failed') || lower.includes('econnreset') || lower.includes('timeout')) {
    return {
      message: 'Temporary network issue reaching Gemini API. Please try again.',
      statusCode: 503,
      retryable: true,
    };
  }

  return {
    message: msg.slice(0, 260),
    statusCode: code >= 400 && code < 600 ? code : 500,
    retryable: code >= 500,
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const EXTRACT_CACHE_TTL_MS = 15 * 60 * 1000;
const extractCache = new Map<string, CacheEntry<ClipItem[]>>();
const inFlightExtractions = new Map<string, Promise<ClipItem[]>>();

async function generateStructuredJson<T>(params: {
  contents: string;
  systemInstruction?: string;
  responseSchema: Record<string, unknown>;
}): Promise<T> {
  const ai = getGeminiClient();

  // Alternating models with exponential backoff + jitter to ride out transient 503 demand spikes
  const attempts: Array<{
    model: string;
    baseDelayMs: number;
    thinkingLevel: ThinkingLevel;
    maxOutputTokens?: number;
  }> = [
    { model: PRIMARY_MODEL, baseDelayMs: 0, thinkingLevel: ThinkingLevel.LOW },
    {
      model: FALLBACK_MODEL,
      baseDelayMs: 600,
      thinkingLevel: ThinkingLevel.MINIMAL,
      maxOutputTokens: 4096,
    },
    { model: PRIMARY_MODEL, baseDelayMs: 1500, thinkingLevel: ThinkingLevel.LOW },
    {
      model: FALLBACK_MODEL,
      baseDelayMs: 2800,
      thinkingLevel: ThinkingLevel.MINIMAL,
      maxOutputTokens: 4096,
    },
    { model: PRIMARY_MODEL, baseDelayMs: 4200, thinkingLevel: ThinkingLevel.LOW },
    {
      model: FALLBACK_MODEL,
      baseDelayMs: 5500,
      thinkingLevel: ThinkingLevel.MINIMAL,
      maxOutputTokens: 4096,
    },
  ];

  let lastParsed = {
    message: 'Gemini is temporarily busy. Please try again in a few seconds.',
    statusCode: 503,
    retryable: true,
  };

  for (const step of attempts) {
    if (step.baseDelayMs > 0) {
      const jitter = Math.floor(Math.random() * 400);
      await sleep(step.baseDelayMs + jitter);
    }

    try {
      const config: Record<string, unknown> = {
        responseMimeType: 'application/json',
        responseSchema: params.responseSchema,
        thinkingConfig: { thinkingLevel: step.thinkingLevel },
      };
      if (params.systemInstruction) {
        config.systemInstruction = params.systemInstruction;
      }
      if (step.maxOutputTokens) {
        config.maxOutputTokens = step.maxOutputTokens;
      }

      const response = await ai.models.generateContent({
        model: step.model,
        contents: params.contents,
        config,
      });

      const rawText = (response.text ?? '').trim();
      if (!rawText) {
        throw new Error('Model returned an empty JSON response.');
      }

      // Validate JSON inside the retry loop so truncated/malformed outputs automatically retry
      return JSON.parse(rawText) as T;
    } catch (err) {
      lastParsed = parseFriendlyGeminiError(err);
      if (!lastParsed.retryable) {
        throw new GeminiApiError(lastParsed.message, lastParsed.statusCode);
      }
    }
  }

  throw new GeminiApiError(lastParsed.message, lastParsed.statusCode);
}

function getLanguageInstruction(language: CaptionLanguage): string {
  switch (language) {
    case 'hinglish':
      return 'Write captions and social copy in natural conversational Hinglish (Hindi written cleanly in Roman English script, the way Indian YouTube Shorts & Instagram Reels creators speak).';
    case 'hindi':
      return 'Write captions and social copy in crisp, natural Hindi (Devanagari script).';
    case 'english':
      return 'Write captions and social copy in punchy, natural English.';
    default:
      return 'Match the primary language of the video title and transcript (use crisp Hinglish or English as appropriate).';
  }
}

export async function extractViralClipsWithGemini(params: {
  metadata: YouTubeMetadataResult;
  language: CaptionLanguage;
  clipCount?: number;
}): Promise<ClipItem[]> {
  const count = Math.max(2, Math.min(5, params.clipCount ?? 4));
  const { metadata } = params;
  const cacheKey = `${metadata.videoId}:${params.language}:${count}`;

  const cached = extractCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  const pending = inFlightExtractions.get(cacheKey);
  if (pending) {
    return pending;
  }

  const runExtraction = async (): Promise<ClipItem[]> => {
    const hasTranscript = metadata.transcript.length > 0;
    const transcriptSample = hasTranscript
      ? metadata.transcript
          .slice(0, 320)
          .map((line) => {
            const end = line.start + Math.max(0.5, line.duration || 2.2);
            return `[${line.start.toFixed(1)}s-${end.toFixed(1)}s] ${line.text}`;
          })
          .join('\n')
      : 'NO_TRANSCRIPT_AVAILABLE';

    const maxClipEnd = Math.max(45, metadata.durationSeconds);
    const captionRules = hasTranscript
      ? [
          `3. STRICT STREAMER-SPEECH-ONLY CAPTIONS: Every caption line MUST contain ONLY the exact spoken words the streamer/speaker actually said inside [startTime, endTime] from the transcript above.`,
          `   - NEVER invent commentary, narrator intros, gameplay descriptions, or lines the streamer did not speak.`,
          `   - NEVER include sound effects, music tags, or brackets like [Music], [Applause], or [Gunshot].`,
          `   - If the requested language is Hinglish and the transcript is Hindi Devanagari, transliterate ONLY the exact spoken words into clean Roman Hinglish without adding extra words.`,
          `   - Keep each caption timestamp tightly matched to the transcript timestamps inside [startTime, endTime].`,
        ].join('\n')
      : `3. NO_TRANSCRIPT_AVAILABLE: Return an EMPTY captions array ([]) for every clip. NEVER invent or fabricate dialogue that the streamer did not speak.`;

    const prompt = [
      `You are a senior short-form video editor extracting the ${count} best vertical social clips (for YouTube Shorts & Instagram Reels) from this YouTube video.`,
      `Video Title: "${metadata.title}"`,
      `Channel: "${metadata.authorName}"`,
      `Video Duration: ${maxClipEnd} seconds`,
      `Video URL: ${metadata.canonicalUrl}`,
      `Language Directive: ${getLanguageInstruction(params.language)}`,
      ``,
      `Spoken Transcript with exact timestamps:`,
      transcriptSample,
      ``,
      `Requirements (keep every string concise and never repeat text):`,
      `1. Return exactly ${count} distinct, non-overlapping highlight clips where the streamer is actively speaking or reacting.`,
      `2. Each clip must be between 22 and 48 seconds long, strictly within 0 to ${maxClipEnd} seconds.`,
      captionRules,
      `4. Include a concise title (max 70 chars), 1-line hookReason (max 90 chars), socialTitle (max 80 chars), socialDescription (max 180 chars), and 4 hashtags starting with #.`,
    ].join('\n');

    const parsed = await generateStructuredJson<{
      clips?: Array<{
        title?: string;
        hookReason?: string;
        startTime?: number;
        endTime?: number;
        socialTitle?: string;
        socialDescription?: string;
        hashtags?: string[];
        captions?: Array<{ start?: number; end?: number; text?: string }>;
      }>;
    }>({
      contents: prompt,
      systemInstruction:
        'You are an expert gaming & creator short-form video editor. Captions MUST strictly quote ONLY what the streamer actually speaks from the transcript—zero invented commentary, zero SFX tags, and empty captions if no transcript exists. Return compact, clean JSON matching the schema.',
    responseSchema: {
      type: Type.OBJECT,
      required: ['clips'],
      properties: {
        clips: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            required: [
              'title',
              'hookReason',
              'startTime',
              'endTime',
              'socialTitle',
              'socialDescription',
              'hashtags',
              'captions',
            ],
            properties: {
              title: { type: Type.STRING },
              hookReason: { type: Type.STRING },
              startTime: { type: Type.NUMBER },
              endTime: { type: Type.NUMBER },
              socialTitle: { type: Type.STRING },
              socialDescription: { type: Type.STRING },
              hashtags: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              captions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  required: ['start', 'end', 'text'],
                  properties: {
                    start: { type: Type.NUMBER },
                    end: { type: Type.NUMBER },
                    text: { type: Type.STRING },
                  },
                },
              },
            },
          },
        },
      },
    },
  });

  if (!Array.isArray(parsed.clips) || parsed.clips.length === 0) {
    throw new GeminiApiError('Could not extract clips from the video response.', 502);
  }

    return parsed.clips.map((c, idx) => {
      const rawStart = Number.isFinite(c.startTime) ? Number(c.startTime) : idx * 45 + 10;
      const startTime = Math.max(0, Math.min(rawStart, Math.max(0, maxClipEnd - 15)));
      const rawEnd = Number.isFinite(c.endTime) ? Number(c.endTime) : startTime + 32;
      const endTime = Math.max(startTime + 12, Math.min(rawEnd, maxClipEnd));

      // Ground strictly in real transcript speech; NEVER fabricate fake captions when no transcript exists
      const verbatimFromTranscript = hasTranscript
        ? buildSpokenCaptionsFromTranscript(
            metadata.transcript,
            startTime,
            endTime,
            `cap-${idx + 1}-${Date.now()}`
          )
        : [];

      let finalCaptions: CaptionSegment[] = [];
      if (hasTranscript) {
        if (params.language === 'auto' && verbatimFromTranscript.length > 0) {
          // Exact verbatim spoken words & exact timestamps from the streamer
          finalCaptions = verbatimFromTranscript;
        } else {
          const rawCaps = Array.isArray(c.captions) ? c.captions : [];
          const cleanedModelCaps: CaptionSegment[] = rawCaps
            .map((cap) => ({ ...cap, cleanText: sanitizeSpokenText(cap.text ?? '') }))
            .filter((cap) => cap.cleanText.length > 0)
            .map((cap, capIdx, arr) => {
              const segDur = (endTime - startTime) / Math.max(1, arr.length);
              const capStart =
                Number.isFinite(cap.start) && Number(cap.start) >= startTime && Number(cap.start) < endTime
                  ? Number(cap.start)
                  : Number((startTime + capIdx * segDur).toFixed(2));
              const capEnd =
                Number.isFinite(cap.end) && Number(cap.end) > capStart && Number(cap.end) <= endTime + 0.5
                  ? Math.min(endTime, Number(cap.end))
                  : Number(Math.min(endTime, capStart + segDur).toFixed(2));

              return {
                id: `cap-${idx + 1}-${capIdx + 1}-${Date.now()}`,
                start: capStart,
                end: Math.max(capStart + 0.5, capEnd),
                text: cap.cleanText,
              };
            });

          finalCaptions =
            cleanedModelCaps.length > 0 ? cleanedModelCaps : verbatimFromTranscript;
        }
      }

      const hashtags = (Array.isArray(c.hashtags) ? c.hashtags : ['#Shorts', '#Reels'])
        .map((tag) => (tag.startsWith('#') ? tag : `#${tag.replace(/\s+/g, '')}`))
        .slice(0, 6);

      return {
        id: `clip-${metadata.videoId}-${idx + 1}-${Date.now()}`,
        index: idx + 1,
        title: (c.title || `Highlight Clip ${idx + 1}`).trim(),
        hookReason: (c.hookReason || 'High-retention hook moment').trim(),
        startTime: Number(startTime.toFixed(1)),
        endTime: Number(endTime.toFixed(1)),
        socialTitle: (c.socialTitle || c.title || `Clip ${idx + 1}`).trim().slice(0, 95),
        socialDescription: (
          c.socialDescription ||
          `Extracted from ${metadata.title} by ${metadata.authorName}.`
        ).trim(),
        hashtags,
        captions: finalCaptions,
      };
    });
  };

  const promise = runExtraction()
    .then((clips) => {
      extractCache.set(cacheKey, {
        value: clips,
        expiresAt: Date.now() + EXTRACT_CACHE_TTL_MS,
      });
      return clips;
    })
    .finally(() => {
      inFlightExtractions.delete(cacheKey);
    });

  inFlightExtractions.set(cacheKey, promise);
  return promise;
}

export async function translateCaptionsWithGemini(params: {
  captions: CaptionSegment[];
  targetLanguage: CaptionLanguage;
}): Promise<CaptionSegment[]> {
  const payload = params.captions.map((c) => ({ id: c.id, text: c.text }));

  const parsed = await generateStructuredJson<{
    items?: Array<{ id?: string; text?: string }>;
  }>({
    contents: [
      `Translate or adapt the following short-form video caption lines.`,
      `Target Style: ${getLanguageInstruction(params.targetLanguage)}`,
      `Keep every line punchy, spoken, and close in length to the original so it fits on a 9:16 mobile screen. Preserve the exact id for each item.`,
      `Input JSON: ${JSON.stringify(payload)}`,
    ].join('\n'),
    responseSchema: {
      type: Type.OBJECT,
      required: ['items'],
      properties: {
        items: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            required: ['id', 'text'],
            properties: {
              id: { type: Type.STRING },
              text: { type: Type.STRING },
            },
          },
        },
      },
    },
  });

  const map = new Map<string, string>();
  for (const item of parsed.items ?? []) {
    if (item.id && item.text) {
      map.set(item.id, item.text.trim());
    }
  }

  return params.captions.map((c) => ({
    ...c,
    text: map.get(c.id) || c.text,
    words: undefined,
  }));
}

export async function optimizeSocialCopyWithGemini(params: {
  clipTitle: string;
  captionTranscript: string;
  platforms: SocialPlatform[];
  language: CaptionLanguage;
}): Promise<{ socialTitle: string; socialDescription: string; hashtags: string[] }> {
  const platformLabel = params.platforms
    .map((p) => (p === 'youtube' ? 'YouTube Shorts' : 'Instagram Reels'))
    .join(' and ');

  const parsed = await generateStructuredJson<{
    socialTitle?: string;
    socialDescription?: string;
    hashtags?: string[];
  }>({
    contents: [
      `Write an engaging social media title, short description, and 5 discoverable hashtags for ${platformLabel || 'YouTube Shorts and Instagram Reels'}.`,
      `Language: ${getLanguageInstruction(params.language)}`,
      `Clip Topic: ${params.clipTitle}`,
      `Spoken Captions: ${params.captionTranscript}`,
      `Keep socialTitle under 75 characters and punchy without clickbait clichés.`,
    ].join('\n'),
    responseSchema: {
      type: Type.OBJECT,
      required: ['socialTitle', 'socialDescription', 'hashtags'],
      properties: {
        socialTitle: { type: Type.STRING },
        socialDescription: { type: Type.STRING },
        hashtags: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
        },
      },
    },
  });

  return {
    socialTitle: (parsed.socialTitle || params.clipTitle).trim().slice(0, 95),
    socialDescription: (parsed.socialDescription || '').trim(),
    hashtags: (parsed.hashtags ?? ['#Shorts', '#Reels'])
      .map((t) => (t.startsWith('#') ? t : `#${t.replace(/\s+/g, '')}`))
      .slice(0, 6),
  };
}
