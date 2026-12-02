import { useRef, type FormEvent, type RefObject } from 'react';
import { Link2, Loader2, Upload, Youtube } from 'lucide-react';
import type { CaptionLanguage, VideoProject } from '../types/studio';

interface UrlIngestBarProps {
  urlInput: string;
  onUrlInputChange: (val: string) => void;
  language: CaptionLanguage;
  onLanguageChange: (lang: CaptionLanguage) => void;
  isAnalyzing: boolean;
  errorMessage: string | null;
  onSubmitUrl: (e: FormEvent) => void;
  onSelectSample: (project: VideoProject) => void;
  onUploadLocalVideo: (file: File) => void;
  sampleProjects: VideoProject[];
  activeProjectId: string;
  inputRef: RefObject<HTMLInputElement | null>;
}

export function UrlIngestBar({
  urlInput,
  onUrlInputChange,
  language,
  onLanguageChange,
  isAnalyzing,
  errorMessage,
  onSubmitUrl,
  onSelectSample,
  onUploadLocalVideo,
  sampleProjects,
  activeProjectId,
  inputRef,
}: UrlIngestBarProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  return (
    <section
      aria-label="YouTube video source"
      className="border-b border-white/[0.08] bg-[#10131A]"
    >
      <div className="mx-auto max-w-[1440px] px-4 py-4 sm:px-6">
        <form
          onSubmit={onSubmitUrl}
          className="flex flex-col gap-3 lg:flex-row lg:items-center"
        >
          <div className="relative flex-1">
            <label htmlFor="youtube-url-input" className="sr-only">
              YouTube video link
            </label>
            <Link2
              aria-hidden="true"
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#7B8499]"
            />
            <input
              ref={inputRef}
              id="youtube-url-input"
              type="text"
              value={urlInput}
              onChange={(e) => onUrlInputChange(e.target.value)}
              placeholder="Paste YouTube video link (e.g. https://www.youtube.com/watch?v=...)"
              className="w-full rounded-lg border border-white/[0.1] bg-[#0B0D11] py-2.5 pl-10 pr-4 text-sm text-white placeholder:text-[#6B7489] focus:border-[#F43F5E] focus:outline-none transition-colors"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2.5 sm:flex-nowrap">
            <label htmlFor="caption-lang-select" className="sr-only">
              Caption language
            </label>
            <select
              id="caption-lang-select"
              value={language}
              onChange={(e) => onLanguageChange(e.target.value as CaptionLanguage)}
              className="rounded-lg border border-white/[0.1] bg-[#0B0D11] px-3 py-2.5 text-sm text-[#E2E8F0] focus:border-[#F43F5E] focus:outline-none cursor-pointer"
            >
              <option value="auto">Captions: Streamer Exact</option>
              <option value="hinglish">Captions: Hinglish</option>
              <option value="english">Captions: English</option>
              <option value="hindi">Captions: Hindi</option>
            </select>

            <button
              type="submit"
              disabled={isAnalyzing}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#F43F5E] px-5 py-2.5 text-sm font-semibold text-white whitespace-nowrap shrink-0 hover:bg-[#E11D48] disabled:opacity-60 transition-colors cursor-pointer"
            >
              {isAnalyzing ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Extracting Clips...</span>
                </>
              ) : (
                <>
                  <Youtube className="h-4 w-4" />
                  <span>Extract Clips</span>
                </>
              )}
            </button>

            <input
              ref={fileInputRef}
              type="file"
              accept="video/mp4,video/webm,video/quicktime"
              className="hidden"
              aria-label="Upload local video file"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) {
                  onUploadLocalVideo(file);
                  e.target.value = '';
                }
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center justify-center gap-2 rounded-lg border border-white/[0.1] bg-[#161A23] px-3.5 py-2.5 text-sm font-medium text-[#D6DCE8] whitespace-nowrap shrink-0 hover:bg-[#1E2330] hover:text-white transition-colors cursor-pointer"
            >
              <Upload className="h-4 w-4 text-[#9BA3B4]" />
              <span>Upload MP4</span>
            </button>
          </div>
        </form>

        {errorMessage && (
          <div
            role="alert"
            className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#EF4444]/30 bg-[#EF4444]/10 px-3.5 py-2 text-xs text-[#FCA5A5]"
          >
            <span>{errorMessage}</span>
            {urlInput.trim().length > 0 && !isAnalyzing && (
              <button
                type="button"
                onClick={(ev) => onSubmitUrl(ev as unknown as FormEvent)}
                className="rounded-md border border-[#EF4444]/40 bg-[#EF4444]/20 px-2.5 py-1 text-xs font-semibold text-white whitespace-nowrap shrink-0 hover:bg-[#EF4444]/30 transition-colors cursor-pointer"
              >
                Retry
              </button>
            )}
          </div>
        )}

        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-[#8D96AA]">
          <span className="font-medium text-[#A8B0C2]">Quick demo videos:</span>
          {sampleProjects.map((sample) => {
            const isCurrent = sample.id === activeProjectId;
            const shortTopic =
              sample.id === 'proj-podcast-hinglish'
                ? 'Hinglish Podcast'
                : sample.id === 'proj-tech-founder'
                  ? 'Founder Deep Dive'
                  : 'Stage Storytelling';
            return (
              <button
                key={sample.id}
                type="button"
                onClick={() => onSelectSample(sample)}
                className={`text-left transition-colors cursor-pointer ${
                  isCurrent
                    ? 'font-semibold text-white underline decoration-[#F43F5E] underline-offset-4'
                    : 'text-[#9BA3B4] hover:text-white'
                }`}
              >
                {sample.channelName} · {shortTopic}
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}
