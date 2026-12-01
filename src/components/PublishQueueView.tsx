import { useState } from 'react';
import { CalendarClock, CheckCircle2, Instagram, Trash2, Youtube } from 'lucide-react';
import type { PublishJob, SocialPlatform } from '../types/studio';
import { formatDurationBadge } from '../utils/clipUtils';

interface PublishQueueViewProps {
  jobs: PublishJob[];
  onDeleteJob: (jobId: string) => Promise<void>;
  onReturnToStudio: () => void;
}

type QueueFilter = 'all' | SocialPlatform | 'scheduled';

export function PublishQueueView({
  jobs,
  onDeleteJob,
  onReturnToStudio,
}: PublishQueueViewProps) {
  const [filter, setFilter] = useState<QueueFilter>('all');

  const filtered = jobs.filter((job) => {
    if (filter === 'all') return true;
    if (filter === 'scheduled') return job.status === 'scheduled';
    return job.platform === filter;
  });

  return (
    <main className="mx-auto max-w-[1160px] px-4 py-8 sm:px-6">
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between border-b border-white/[0.08] pb-5">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-white">
            Publish Queue & History
          </h1>
          <p className="mt-1 text-sm text-[#9BA3B4]">
            Track clips uploaded or scheduled across YouTube Shorts and Instagram Reels.
          </p>
        </div>

        <div className="inline-flex items-center gap-1 rounded-lg bg-[#141821] p-1 border border-white/[0.08] self-start">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'youtube', label: 'YouTube Shorts' },
              { id: 'instagram', label: 'Instagram Reels' },
              { id: 'scheduled', label: 'Scheduled' },
            ] as Array<{ id: QueueFilter; label: string }>
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                filter === tab.id
                  ? 'bg-[#232938] text-white'
                  : 'text-[#8D96AA] hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-xl border border-white/[0.08] bg-[#12161F] px-6 py-14 text-center">
          <h2 className="text-base font-semibold text-white">No clips published yet</h2>
          <p className="mx-auto mt-1.5 max-w-md text-sm text-[#8D96AA]">
            Select an extracted clip in Clip Studio, customize its on-video captions, and publish directly to YouTube Shorts or Instagram Reels.
          </p>
          <button
            type="button"
            onClick={onReturnToStudio}
            className="mt-5 rounded-lg bg-[#F43F5E] px-4 py-2 text-sm font-semibold text-white hover:bg-[#E11D48] transition-colors cursor-pointer"
          >
            Go to Clip Studio
          </button>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-white/[0.08] bg-[#12161F] divide-y divide-white/[0.07]">
          {filtered.map((job) => {
            const isYT = job.platform === 'youtube';
            return (
              <div
                key={job.id}
                className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between hover:bg-[#161B26] transition-colors"
              >
                <div className="flex items-start gap-3.5 min-w-0">
                  <div className="h-14 w-10 shrink-0 overflow-hidden rounded-md border border-white/[0.1] bg-[#0B0D11]">
                    <img
                      src={job.thumbnailUrl}
                      alt={job.postTitle}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                  </div>

                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-xs text-[#9BA3B4]">
                      {isYT ? (
                        <Youtube className="h-3.5 w-3.5 text-[#EF4444] shrink-0" />
                      ) : (
                        <Instagram className="h-3.5 w-3.5 text-[#EC4899] shrink-0" />
                      )}
                      <span className="font-medium text-white">
                        {isYT ? 'YouTube Shorts' : 'Instagram Reels'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{job.accountHandle}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {job.aspectRatio} · {formatDurationBadge(job.clipDuration)}
                      </span>
                    </div>

                    <h3 className="mt-1 truncate text-sm font-semibold text-white">
                      {job.postTitle}
                    </h3>

                    <p className="mt-0.5 text-xs text-[#8D96AA] line-clamp-1">
                      {job.captionsIncluded
                        ? `${job.captionCount} burned-in caption lines`
                        : 'Captions disabled'}{' '}
                      · Visibility: {job.visibility}
                      {job.mode === 'sandbox' ? ' · Preview Mode' : ''}
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-4 sm:justify-end shrink-0">
                  <div className="text-right">
                    <div
                      className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                        job.status === 'scheduled'
                          ? 'text-[#F59E0B]'
                          : 'text-[#22C55E]'
                      }`}
                    >
                      {job.status === 'scheduled' ? (
                        <CalendarClock className="h-3.5 w-3.5" />
                      ) : (
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      )}
                      <span>
                        {job.status === 'scheduled' ? 'Scheduled' : 'Published'}
                      </span>
                    </div>
                    <div className="mt-0.5 font-mono text-[11px] tabular-nums text-[#7B8499]">
                      {job.scheduledFor
                        ? new Date(job.scheduledFor).toLocaleString()
                        : new Date(job.createdAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                    </div>
                  </div>

                  <button
                    type="button"
                    aria-label={`Remove ${job.postTitle} from queue`}
                    onClick={() => onDeleteJob(job.id)}
                    className="rounded-lg border border-white/[0.08] p-2 text-[#8D96AA] hover:border-[#EF4444]/40 hover:text-[#FCA5A5] transition-colors cursor-pointer"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </main>
  );
}
