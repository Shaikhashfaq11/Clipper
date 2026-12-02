export type AspectRatio = '9:16' | '1:1' | '16:9';

export type FrameLayoutMode = 'streamer-split' | 'full-gameplay' | 'center-crop';

export type FacecamCorner = 'bottom-left' | 'bottom-right' | 'top-left' | 'top-right';

export type CaptionPresetId =
  | 'bold-pop'
  | 'clean-box'
  | 'karaoke-glow'
  | 'editorial'
  | 'creator-split';

export type CaptionPosition = 'top' | 'middle' | 'bottom';

export type CaptionLanguage = 'auto' | 'hinglish' | 'english' | 'hindi';

export type SocialPlatform = 'youtube' | 'instagram';

export type PublishVisibility = 'public' | 'unlisted' | 'draft';

export type StudioView = 'studio' | 'captions' | 'accounts' | 'queue';

export interface CaptionWord {
  word: string;
  start: number; // absolute seconds in source video
  end: number;   // absolute seconds in source video
}

export interface CaptionSegment {
  id: string;
  start: number; // absolute seconds
  end: number;   // absolute seconds
  text: string;
  words?: CaptionWord[];
}

export interface CaptionStyleConfig {
  enabled: boolean;
  preset: CaptionPresetId;
  highlightColor: string;
  textColor: string;
  fontSize: number; // px base scale (16 - 30)
  position: CaptionPosition;
  uppercase: boolean;
  maxWordsPerChunk: number; // 2 - 5
}

export interface ClipItem {
  id: string;
  index: number;
  title: string;
  hookReason: string;
  startTime: number; // seconds
  endTime: number;   // seconds
  socialTitle: string;
  socialDescription: string;
  hashtags: string[];
  captions: CaptionSegment[];
}

export interface VideoProject {
  id: string;
  sourceType: 'youtube' | 'local';
  youtubeId?: string;
  sourceUrl: string;
  localVideoUrl?: string;
  title: string;
  channelName: string;
  thumbnailUrl: string;
  durationSeconds: number;
  language: CaptionLanguage;
  transcriptAvailable: boolean;
  clips: ClipItem[];
  createdAt: string;
}

export interface ConnectedAccount {
  platform: SocialPlatform;
  connected: boolean;
  mode: 'oauth' | 'sandbox';
  accountName: string;
  handle: string;
  avatarUrl: string;
  followersLabel?: string;
  connectedAt: string;
}

export interface OAuthProviderStatus {
  youtubeConfigured: boolean;
  instagramConfigured: boolean;
  youtubeCallbackUrl: string;
  instagramCallbackUrl: string;
}

export interface PublishJob {
  id: string;
  clipId: string;
  clipTitle: string;
  projectTitle: string;
  thumbnailUrl: string;
  platform: SocialPlatform;
  accountHandle: string;
  mode: 'oauth' | 'sandbox';
  postTitle: string;
  postCaption: string;
  hashtags: string[];
  visibility: PublishVisibility;
  aspectRatio: AspectRatio;
  captionsIncluded: boolean;
  captionCount: number;
  clipDuration: number;
  status: 'published' | 'scheduled' | 'processing' | 'failed';
  scheduledFor?: string;
  publishedUrl?: string;
  createdAt: string;
}

export interface CaptionPresetMeta {
  id: CaptionPresetId;
  name: string;
  description: string;
  defaultHighlight: string;
  defaultText: string;
  defaultUppercase: boolean;
}
