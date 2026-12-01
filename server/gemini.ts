import { GoogleGenAI, Type } from '@google/genai';
import type {
  CaptionLanguage,
  CaptionSegment,
  ClipItem,
  SocialPlatform,
} from '../src/types/studio';
import type { YouTubeMetadataResult } from './youtube';

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'GEMINI_API_KEY is not configured. Check your API key in Settings > Secrets.'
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
  const ai = getGeminiClient();
  const count = Math.max(2, Math.min(5, params.clipCount ?? 4));
  const { metadata } = params;

  const transcriptSample =
    metadata.transcript.length > 0
      ? metadata.transcript
          .slice(0, 220)
          .map((line) => `[${line.start.toFixed(1)}s] ${line.text}`)
          .join('\n')
      : 'No public transcript tracks were available. Generate realistic, tightly timed clip windows within the video duration based on the video title, channel topic, and structure.';

  const maxClipEnd = Math.max(45, metadata.durationSeconds);
  const prompt = [
    `You are a senior short-form video editor extracting the ${count} best vertical social clips (for YouTube Shorts & Instagram Reels) from this YouTube video.`,
    `Video Title: "${metadata.title}"`,
    `Channel: "${metadata.authorName}"`,
    `Video Duration: ${maxClipEnd} seconds`,
    `Video URL: ${metadata.canonicalUrl}`,
    `Language Directive: ${getLanguageInstruction(params.language)}`,
    ``,
    `Transcript with timestamps:`,
    transcriptSample,
    ``,
    `Requirements:`,
    `1. Return exactly ${count} distinct, non-overlapping clips.`,
    `2. Each clip must be between 22 and 52 seconds long, strictly within 0 to ${maxClipEnd} seconds.`,
    `3. Every clip must contain 6 to 10 sequential, tightly timed caption segments covering from startTime to endTime with NO gaps and NO overlaps. Keep each caption line crisp (5 to 11 words) so it looks great burned into a 9:16 vertical video.`,
    `4. Include a catchy short-form socialTitle (under 80 chars), a concise socialDescription, a clear 1-line hookReason, and 4 relevant hashtags starting with #.`,
  ].join('\n');

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: prompt,
    config: {
      systemInstruction:
        'You are an expert short-form video editor specializing in YouTube Shorts and Instagram Reels retention, hooks, and synchronized on-screen captions. Always return strict valid JSON matching the requested schema.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          clips: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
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
    },
  });

  const rawText = (response.text ?? '').trim();
  if (!rawText) {
    throw new Error('Gemini returned an empty response while analyzing this video.');
  }

  const parsed = JSON.parse(rawText) as {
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
  };

  if (!Array.isArray(parsed.clips) || parsed.clips.length === 0) {
    throw new Error('Could not extract clips from the video response.');
  }

  return parsed.clips.map((c, idx) => {
    const rawStart = Number.isFinite(c.startTime) ? Number(c.startTime) : idx * 45 + 10;
    const startTime = Math.max(0, Math.min(rawStart, Math.max(0, maxClipEnd - 15)));
    const rawEnd = Number.isFinite(c.endTime) ? Number(c.endTime) : startTime + 32;
    const endTime = Math.max(startTime + 12, Math.min(rawEnd, maxClipEnd));

    const rawCaps = Array.isArray(c.captions) ? c.captions : [];
    const safeCaptions: CaptionSegment[] = rawCaps
      .filter((cap) => typeof cap.text === 'string' && cap.text.trim().length > 0)
      .map((cap, capIdx) => {
        const segDur = (endTime - startTime) / Math.max(1, rawCaps.length);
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
          text: cap.text!.trim(),
        };
      });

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
      captions:
        safeCaptions.length > 0
          ? safeCaptions
          : [
              {
                id: `cap-fallback-${idx + 1}`,
                start: startTime,
                end: endTime,
                text: (c.title || metadata.title).trim(),
              },
            ],
    };
  });
}

export async function translateCaptionsWithGemini(params: {
  captions: CaptionSegment[];
  targetLanguage: CaptionLanguage;
}): Promise<CaptionSegment[]> {
  const ai = getGeminiClient();
  const payload = params.captions.map((c) => ({ id: c.id, text: c.text }));

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: [
      `Translate or adapt the following short-form video caption lines.`,
      `Target Style: ${getLanguageInstruction(params.targetLanguage)}`,
      `Keep every line punchy, spoken, and close in length to the original so it fits on a 9:16 mobile screen. Preserve the exact id for each item.`,
      `Input JSON: ${JSON.stringify(payload)}`,
    ].join('\n'),
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          items: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.STRING },
                text: { type: Type.STRING },
              },
            },
          },
        },
      },
    },
  });

  const parsed = JSON.parse((response.text ?? '{}').trim()) as {
    items?: Array<{ id?: string; text?: string }>;
  };
  const map = new Map<string, string>();
  for (const item of parsed.items ?? []) {
    if (item.id && item.text) {
      map.set(item.id, item.text.trim());
    }
  }

  return params.captions.map((c) => ({
    ...c,
    text: map.get(c.id) || c.text,
    words: undefined, // re-time words smoothly for updated text
  }));
}

export async function optimizeSocialCopyWithGemini(params: {
  clipTitle: string;
  captionTranscript: string;
  platforms: SocialPlatform[];
  language: CaptionLanguage;
}): Promise<{ socialTitle: string; socialDescription: string; hashtags: string[] }> {
  const ai = getGeminiClient();
  const platformLabel = params.platforms
    .map((p) => (p === 'youtube' ? 'YouTube Shorts' : 'Instagram Reels'))
    .join(' and ');

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: [
      `Write an engaging social media title, short description, and 5 discoverable hashtags for ${platformLabel || 'YouTube Shorts and Instagram Reels'}.`,
      `Language: ${getLanguageInstruction(params.language)}`,
      `Clip Topic: ${params.clipTitle}`,
      `Spoken Captions: ${params.captionTranscript}`,
      `Keep socialTitle under 75 characters and punchy without clickbait clichés.`,
    ].join('\n'),
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          socialTitle: { type: Type.STRING },
          socialDescription: { type: Type.STRING },
          hashtags: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
        },
      },
    },
  });

  const parsed = JSON.parse((response.text ?? '{}').trim()) as {
    socialTitle?: string;
    socialDescription?: string;
    hashtags?: string[];
  };

  return {
    socialTitle: (parsed.socialTitle || params.clipTitle).trim().slice(0, 95),
    socialDescription: (parsed.socialDescription || '').trim(),
    hashtags: (parsed.hashtags ?? ['#Shorts', '#Reels'])
      .map((t) => (t.startsWith('#') ? t : `#${t.replace(/\s+/g, '')}`))
      .slice(0, 6),
  };
}
