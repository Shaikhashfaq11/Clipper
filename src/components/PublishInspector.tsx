import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  CalendarClock,
  CheckCircle2,
  Instagram,
  Loader2,
  RefreshCw,
  Send,
  Youtube,
} from 'lucide-react';
import type {
  AspectRatio,
  CaptionStyleConfig,
  ClipItem,
  ConnectedAccount,
  PublishVisibility,
  SocialPlatform,
  VideoProject,
} from '../types/studio';
import { validatePublishPayload } from '../utils/clipUtils';

interface PublishInspectorProps {
  project: VideoProject;
  clip: ClipItem;
  aspectRatio: AspectRatio;
  captionStyle: CaptionStyleConfig;
  connectedAccounts: ConnectedAccount[];
  onOpenAccountsView: () => void;
  onQuickConnectSandbox: (platform: SocialPlatform) => Promise<void>;
  onOptimizeCopy: (platforms: SocialPlatform[]) => Promise<void>;
  isOptimizingCopy: boolean;
  onUpdateClipMeta: (updates: Partial<ClipItem>) => void;
  onPublishClip: (payload: {
    platforms: SocialPlatform[];
    postTitle: string;
    postCaption: string;
    hashtags: string[];
    visibility: PublishVisibility;
    scheduleMode: 'now' | 'schedule';
    scheduledFor?: string;
    captionsIncluded: boolean;
  }) => Promise<boolean>;
  isPublishing: boolean;
  onViewQueue: () => void;
}

export function PublishInspector({
  clip,
  captionStyle,
  connectedAccounts,
  onOpenAccountsView,
  onQuickConnectSandbox,
  onOptimizeCopy,
  isOptimizingCopy,
  onUpdateClipMeta,
  onPublishClip,
  isPublishing,
  onViewQueue,
}: PublishInspectorProps) {
  const ytAccount = connectedAccounts.find((a) => a.platform === 'youtube' && a.connected);
  const igAccount = connectedAccounts.find((a) => a.platform === 'instagram' && a.connected);

  const [selectedPlatforms, setSelectedPlatforms] = useState<SocialPlatform[]>(() => {
    const initial: SocialPlatform[] = [];
    if (ytAccount) initial.push('youtube');
    if (igAccount) initial.push('instagram');
    return initial.length > 0 ? initial : ['youtube'];
  });
  const [visibility, setVisibility] = useState<PublishVisibility>('public');
  const [scheduleMode, setScheduleMode] = useState<'now' | 'schedule'>('now');
  const [scheduledFor, setScheduledFor] = useState('');
  const [captionsIncluded, setCaptionsIncluded] = useState(true);
  const [hashtagsText, setHashtagsText] = useState(clip.hashtags.join(' '));
  const [validationErrors, setValidationErrors] = useState<string[]>([]);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  useEffect(() => {
    setHashtagsText(clip.hashtags.join(' '));
    setValidationErrors([]);
    setSuccessMessage(null);
  }, [clip.id, clip.hashtags]);

  useEffect(() => {
    setValidationErrors([]);
  }, [connectedAccounts]);

  const clipDuration = Math.max(1, Math.round(clip.endTime - clip.startTime));

  const togglePlatform = (platform: SocialPlatform) => {
    setSelectedPlatforms((prev) =>
      prev.includes(platform)
        ? prev.filter((p) => p !== platform)
        : [...prev, platform]
    );
    setValidationErrors([]);
  };

  const liveValidation = validatePublishPayload({
    platforms: selectedPlatforms,
    connectedAccounts,
    postTitle: clip.socialTitle,
    clipDuration,
    scheduleMode,
    scheduledFor,
  });

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSuccessMessage(null);

    const check = validatePublishPayload({
      platforms: selectedPlatforms,
      connectedAccounts,
      postTitle: clip.socialTitle,
      clipDuration,
      scheduleMode,
      scheduledFor,
    });

    if (!check.valid) {
      setValidationErrors(check.errors);
      return;
    }

    setValidationErrors([]);
    const parsedHashtags = hashtagsText
      .split(/[\s,]+/)
      .map((t) => t.trim())
      .filter(Boolean)
      .map((t) => (t.startsWith('#') ? t : `#${t}`));

    const ok = await onPublishClip({
      platforms: selectedPlatforms,
      postTitle: clip.socialTitle,
      postCaption: clip.socialDescription,
      hashtags: parsedHashtags,
      visibility,
      scheduleMode,
      scheduledFor: scheduleMode === 'schedule' ? scheduledFor : undefined,
      captionsIncluded: captionsIncluded && captionStyle.enabled,
    });

    if (ok) {
      const targetNames = selectedPlatforms
        .map((p) => (p === 'youtube' ? 'YouTube Shorts' : 'Instagram Reels'))
        .join(' & ');
      setSuccessMessage(
        scheduleMode === 'schedule'
          ? `Clip scheduled for ${targetNames}.`
          : `Clip uploaded to ${targetNames}.`
      );
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4 p-4">
      {/* Destination Platforms */}
      <div>
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs font-semibold text-white">
            Publish Destination
          </span>
          <button
            type="button"
            onClick={onOpenAccountsView}
            className="text-xs font-medium text-[#F43F5E] hover:text-[#FB7185] transition-colors cursor-pointer"
          >
            Manage Accounts
          </button>
        </div>

        <div className="space-y-2">
          {/* YouTube Shorts Row */}
          <div
            className={`rounded-lg border p-3 transition-colors ${
              selectedPlatforms.includes('youtube')
                ? 'border-[#F43F5E]/60 bg-[#181D29]'
                : 'border-white/[0.08] bg-[#11141C]'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <label className="flex items-center gap-2.5 cursor-pointer min-w-0">
                <input
                  type="checkbox"
                  checked={selectedPlatforms.includes('youtube')}
                  onChange={() => togglePlatform('youtube')}
                  className="h-4 w-4 rounded accent-[#F43F5E]"
                />
                <Youtube className="h-4 w-4 shrink-0 text-[#EF4444]" aria-hidden="true" />
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-white">YouTube Shorts</div>
                  <div className="text-[11px] text-[#8D96AA] truncate">
                    {ytAccount ? `${ytAccount.handle} · Connected` : 'Not connected'}
                  </div>
                </div>
              </label>

              {!ytAccount && (
                <button
                  type="button"
                  aria-label="Connect YouTube Shorts"
                  onClick={() => onQuickConnectSandbox('youtube')}
                  className="rounded-md border border-white/[0.12] bg-[#1C212E] px-2.5 py-1 text-[11px] font-medium text-white whitespace-nowrap shrink-0 hover:bg-[#262D3F] transition-colors cursor-pointer"
                >
                  Connect
                </button>
              )}
            </div>
          </div>

          {/* Instagram Reels Row */}
          <div
            className={`rounded-lg border p-3 transition-colors ${
              selectedPlatforms.includes('instagram')
                ? 'border-[#F43F5E]/60 bg-[#181D29]'
                : 'border-white/[0.08] bg-[#11141C]'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <label className="flex items-center gap-2.5 cursor-pointer min-w-0">
                <input
                  type="checkbox"
                  checked={selectedPlatforms.includes('instagram')}
                  onChange={() => togglePlatform('instagram')}
                  className="h-4 w-4 rounded accent-[#F43F5E]"
                />
                <Instagram className="h-4 w-4 shrink-0 text-[#EC4899]" aria-hidden="true" />
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-white">Instagram Reels</div>
                  <div className="text-[11px] text-[#8D96AA] truncate">
                    {igAccount ? `${igAccount.handle} · Connected` : 'Not connected'}
                  </div>
                </div>
              </label>

              {!igAccount && (
                <button
                  type="button"
                  aria-label="Connect Instagram Reels"
                  onClick={() => onQuickConnectSandbox('instagram')}
                  className="rounded-md border border-white/[0.12] bg-[#1C212E] px-2.5 py-1 text-[11px] font-medium text-white whitespace-nowrap shrink-0 hover:bg-[#262D3F] transition-colors cursor-pointer"
                >
                  Connect
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Post Title & Copy */}
      <div className="space-y-3 border-t border-white/[0.07] pt-4">
        <div className="flex items-center justify-between">
          <label htmlFor="publish-post-title" className="text-xs font-medium text-[#A8B0C2]">
            Post Title
          </label>
          <button
            type="button"
            disabled={isOptimizingCopy}
            onClick={() => onOptimizeCopy(selectedPlatforms)}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-[#F43F5E] hover:text-[#FB7185] disabled:opacity-50 transition-colors cursor-pointer"
          >
            {isOptimizingCopy ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <RefreshCw className="h-3 w-3" />
            )}
            <span>Rewrite Copy</span>
          </button>
        </div>
        <input
          id="publish-post-title"
          type="text"
          maxLength={100}
          value={clip.socialTitle}
          onChange={(e) => onUpdateClipMeta({ socialTitle: e.target.value })}
          placeholder="Catchy title for Shorts / Reels"
          className="w-full rounded-lg border border-white/[0.1] bg-[#0B0D11] px-3 py-2 text-xs text-white focus:border-[#F43F5E] focus:outline-none"
        />
        <div className="flex justify-end font-mono text-[10px] tabular-nums text-[#7B8499]">
          {clip.socialTitle.length}/100
        </div>

        <div>
          <label
            htmlFor="publish-post-description"
            className="block text-xs font-medium text-[#A8B0C2] mb-1.5"
          >
            Caption / Description
          </label>
          <textarea
            id="publish-post-description"
            rows={3}
            value={clip.socialDescription}
            onChange={(e) => onUpdateClipMeta({ socialDescription: e.target.value })}
            placeholder="Write post description..."
            className="w-full resize-none rounded-lg border border-white/[0.1] bg-[#0B0D11] px-3 py-2 text-xs leading-relaxed text-white focus:border-[#F43F5E] focus:outline-none"
          />
        </div>

        <div>
          <label
            htmlFor="publish-hashtags"
            className="block text-xs font-medium text-[#A8B0C2] mb-1.5"
          >
            Hashtags
          </label>
          <input
            id="publish-hashtags"
            type="text"
            value={hashtagsText}
            onChange={(e) => setHashtagsText(e.target.value)}
            placeholder="#Shorts #Reels #Creator"
            className="w-full rounded-lg border border-white/[0.1] bg-[#0B0D11] px-3 py-2 text-xs text-[#E2E8F0] focus:border-[#F43F5E] focus:outline-none"
          />
        </div>
      </div>

      {/* Visibility & Schedule */}
      <div className="grid grid-cols-2 gap-3 border-t border-white/[0.07] pt-4">
        <div>
          <label
            htmlFor="publish-visibility"
            className="block text-xs font-medium text-[#A8B0C2] mb-1.5"
          >
            Visibility
          </label>
          <select
            id="publish-visibility"
            value={visibility}
            onChange={(e) => setVisibility(e.target.value as PublishVisibility)}
            className="w-full rounded-lg border border-white/[0.1] bg-[#0B0D11] px-2.5 py-2 text-xs text-white focus:border-[#F43F5E] focus:outline-none"
          >
            <option value="public">Public</option>
            <option value="unlisted">Unlisted</option>
            <option value="draft">Save as Draft</option>
          </select>
        </div>

        <div>
          <span className="block text-xs font-medium text-[#A8B0C2] mb-1.5">
            Timing
          </span>
          <div className="grid grid-cols-2 rounded-lg border border-white/[0.08] bg-[#0B0D11] p-0.5">
            <button
              type="button"
              onClick={() => setScheduleMode('now')}
              className={`rounded-md py-1.5 text-[11px] font-medium transition-colors cursor-pointer ${
                scheduleMode === 'now'
                  ? 'bg-[#232938] text-white'
                  : 'text-[#8D96AA] hover:text-white'
              }`}
            >
              Now
            </button>
            <button
              type="button"
              onClick={() => setScheduleMode('schedule')}
              className={`rounded-md py-1.5 text-[11px] font-medium transition-colors cursor-pointer ${
                scheduleMode === 'schedule'
                  ? 'bg-[#232938] text-white'
                  : 'text-[#8D96AA] hover:text-white'
              }`}
            >
              Schedule
            </button>
          </div>
        </div>
      </div>

      {scheduleMode === 'schedule' && (
        <div>
          <label
            htmlFor="schedule-datetime"
            className="block text-xs font-medium text-[#A8B0C2] mb-1.5"
          >
            Schedule Date & Time
          </label>
          <input
            id="schedule-datetime"
            type="datetime-local"
            value={scheduledFor}
            onChange={(e) => setScheduledFor(e.target.value)}
            className="w-full rounded-lg border border-white/[0.1] bg-[#0B0D11] px-3 py-2 text-xs text-white focus:border-[#F43F5E] focus:outline-none"
          />
        </div>
      )}

      <label className="flex items-center gap-2 text-xs text-[#C5CDDD] cursor-pointer">
        <input
          type="checkbox"
          checked={captionsIncluded}
          onChange={(e) => setCaptionsIncluded(e.target.checked)}
          className="h-4 w-4 rounded accent-[#F43F5E]"
        />
        <span>
          Burn in styled on-video captions ({clip.captions.length} lines)
        </span>
      </label>

      {/* Warnings */}
      {liveValidation.warnings.length > 0 && (
        <div className="rounded-lg border border-[#F59E0B]/30 bg-[#F59E0B]/10 px-3 py-2 text-xs text-[#FDE68A]">
          {liveValidation.warnings[0]}
        </div>
      )}

      {/* Validation Errors */}
      {validationErrors.length > 0 && (
        <div
          role="alert"
          className="rounded-lg border border-[#EF4444]/35 bg-[#EF4444]/10 p-3 space-y-1 text-xs text-[#FCA5A5]"
        >
          {validationErrors.map((err) => (
            <div key={err} className="flex items-start gap-2">
              <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
              <span>{err}</span>
            </div>
          ))}
        </div>
      )}

      {/* Success Feedback */}
      {successMessage && (
        <div
          role="status"
          className="rounded-lg border border-[#22C55E]/35 bg-[#22C55E]/10 p-3 text-xs text-[#86EFAC]"
        >
          <div className="flex items-center gap-2 font-medium">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{successMessage}</span>
          </div>
          <button
            type="button"
            onClick={onViewQueue}
            className="mt-2 font-semibold text-white underline underline-offset-4 hover:text-[#86EFAC] cursor-pointer"
          >
            Open Publish Queue
          </button>
        </div>
      )}

      {/* Primary Submit Action */}
      <button
        type="submit"
        disabled={isPublishing}
        className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#F43F5E] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#E11D48] disabled:opacity-60 transition-colors cursor-pointer"
      >
        {isPublishing ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>Uploading Clip...</span>
          </>
        ) : scheduleMode === 'schedule' ? (
          <>
            <CalendarClock className="h-4 w-4" />
            <span>Schedule Clip</span>
          </>
        ) : (
          <>
            <Send className="h-4 w-4" />
            <span>Publish Clip Now</span>
          </>
        )}
      </button>
    </form>
  );
}
