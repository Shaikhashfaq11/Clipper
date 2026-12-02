import { Plus, Scissors, Send } from 'lucide-react';
import type { ClipItem, VideoProject } from '../types/studio';
import { formatDurationBadge, formatTimecode } from '../utils/clipUtils';

interface ClipListProps {
  project: VideoProject;
  selectedClipId: string;
  onSelectClip: (clipId: string) => void;
  onQuickPublish: (clipId: string) => void;
  onAddCustomClip: () => void;
  isAnalyzing: boolean;
}

export function ClipList({
  project,
  selectedClipId,
  onSelectClip,
  onQuickPublish,
  onAddCustomClip,
  isAnalyzing,
}: ClipListProps) {
  return (
    <aside
      aria-label="Extracted clips"
      className="order-2 lg:order-1 flex flex-col border-t lg:border-t-0 border-b border-white/[0.08] bg-[#10131A] lg:border-b-0 lg:border-r lg:w-[310px] lg:shrink-0"
    >
      {/* Source video summary */}
      <div className="border-b border-white/[0.08] p-4">
        <div className="flex items-start gap-3">
          <div className="relative h-12 w-20 shrink-0 overflow-hidden rounded-md bg-[#1A1E27] border border-white/[0.08]">
            <img
              src={project.thumbnailUrl}
              alt={project.title}
              referrerPolicy="no-referrer"
              className="h-full w-full object-cover"
              onError={(e) => {
                (e.currentTarget as HTMLImageElement).style.display = 'none';
              }}
            />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-sm font-semibold text-white" title={project.title}>
              {project.title}
            </h2>
            <p className="mt-0.5 text-xs text-[#8D96AA] truncate">
              {project.channelName} ·{' '}
              <span className="font-mono tabular-nums">
                {formatTimecode(project.durationSeconds)}
              </span>
            </p>
          </div>
        </div>
      </div>

      {/* Section header */}
      <div className="flex items-center justify-between px-4 pt-4 pb-2.5">
        <div className="flex items-center gap-2">
          <Scissors className="h-3.5 w-3.5 text-[#F43F5E]" aria-hidden="true" />
          <h3 className="text-xs font-semibold text-[#D6DCE8]">
            Extracted Clips ({project.clips.length})
          </h3>
        </div>
        <button
          type="button"
          onClick={onAddCustomClip}
          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-[#9BA3B4] hover:bg-white/[0.06] hover:text-white transition-colors cursor-pointer"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>Add Clip</span>
        </button>
      </div>

      {/* Clips list */}
      <div className="flex-1 overflow-y-auto px-3 pb-4 space-y-2 max-h-[340px] lg:max-h-[calc(100vh-270px)]">
        {isAnalyzing ? (
          <div className="space-y-2.5 p-1" aria-label="Extracting clips">
            {[1, 2, 3].map((n) => (
              <div
                key={n}
                className="h-24 rounded-lg border border-white/[0.06] bg-[#151922] animate-pulse"
              />
            ))}
          </div>
        ) : (
          project.clips.map((clip: ClipItem, idx: number) => {
            const isSelected = clip.id === selectedClipId;
            const duration = Math.max(1, clip.endTime - clip.startTime);

            return (
              <div
                key={clip.id}
                className={`rounded-lg border transition-colors ${
                  isSelected
                    ? 'border-[#F43F5E]/60 bg-[#181C26]'
                    : 'border-white/[0.07] bg-[#13161F] hover:border-white/[0.16] hover:bg-[#171B24]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelectClip(clip.id)}
                  aria-pressed={isSelected}
                  className="w-full p-3 text-left cursor-pointer"
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="font-mono text-xs font-semibold tabular-nums text-[#F43F5E]">
                      {String(idx + 1).padStart(2, '0')}
                    </span>
                    <span className="font-mono text-[11px] tabular-nums text-[#8D96AA]">
                      {formatTimecode(clip.startTime)}–{formatTimecode(clip.endTime)} ·{' '}
                      {formatDurationBadge(duration)}
                    </span>
                  </div>

                  <p className="mt-1.5 text-sm font-semibold leading-snug text-white line-clamp-2">
                    {clip.title}
                  </p>

                  <p className="mt-1 text-xs text-[#8D96AA] line-clamp-1">
                    {clip.hookReason}
                  </p>

                  <div className="mt-2.5 flex items-center justify-between text-[11px] text-[#7D879C]">
                    <span className="tabular-nums">
                      {clip.captions.length} caption lines
                    </span>
                    <span className={isSelected ? 'text-[#F43F5E] font-medium' : ''}>
                      {isSelected ? 'Editing now' : 'Select clip'}
                    </span>
                  </div>
                </button>

                {isSelected && (
                  <div className="border-t border-white/[0.06] px-3 py-2 flex items-center justify-end">
                    <button
                      type="button"
                      onClick={() => onQuickPublish(clip.id)}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#F43F5E] hover:text-[#FB7185] transition-colors cursor-pointer"
                    >
                      <Send className="h-3.5 w-3.5" />
                      <span>Upload to YouTube / Insta</span>
                    </button>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}
