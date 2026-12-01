import type { StudioView } from '../types/studio';

interface HeaderProps {
  activeView: StudioView;
  onNavigate: (view: StudioView) => void;
  onFocusUrlInput: () => void;
  queueCount: number;
}

const NAV_ITEMS: Array<{ id: StudioView; label: string }> = [
  { id: 'studio', label: 'Clip Studio' },
  { id: 'captions', label: 'Caption Editor' },
  { id: 'accounts', label: 'Social Accounts' },
  { id: 'queue', label: 'Publish Queue' },
];

export function Header({
  activeView,
  onNavigate,
  onFocusUrlInput,
  queueCount,
}: HeaderProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#0B0D11]/95 backdrop-blur-md">
      <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-4 px-4 py-3.5 sm:gap-8 sm:px-6">
        {/* Zone 1: Single-line brand wordmark */}
        <button
          type="button"
          onClick={() => onNavigate('studio')}
          className="font-display text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0 hover:text-[#F4F6FA] transition-colors cursor-pointer"
        >
          ClipCut Studio
        </button>

        {/* Zone 2: 4 concise single-line text nav links */}
        <nav
          aria-label="Primary"
          className="hidden md:flex items-center gap-7 text-sm font-medium"
        >
          {NAV_ITEMS.map((item) => {
            const isActive = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(item.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`relative py-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  isActive
                    ? 'text-white'
                    : 'text-[#9BA3B4] hover:text-white'
                }`}
              >
                <span>{item.label}</span>
                {item.id === 'queue' && queueCount > 0 && (
                  <span className="ml-1.5 font-mono text-xs tabular-nums text-[#F43F5E]">
                    ({queueCount})
                  </span>
                )}
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 -bottom-[15px] h-[2px] bg-[#F43F5E]"
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: 1 primary action */}
        <div className="shrink-0">
          <button
            type="button"
            onClick={() => {
              onNavigate('studio');
              onFocusUrlInput();
            }}
            className="rounded-lg bg-[#F43F5E] px-4 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0 hover:bg-[#E11D48] transition-colors cursor-pointer"
          >
            New Video
          </button>
        </div>
      </div>

      {/* Compact mobile navigation row */}
      <nav
        aria-label="Mobile navigation"
        className="flex md:hidden items-center gap-1 overflow-x-auto border-t border-white/[0.06] px-3 py-1.5"
      >
        {NAV_ITEMS.map((item) => {
          const isActive = activeView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onNavigate(item.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`rounded-md px-3 py-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                isActive
                  ? 'bg-[#1A1E27] text-white'
                  : 'text-[#9BA3B4] hover:text-white'
              }`}
            >
              {item.label}
              {item.id === 'queue' && queueCount > 0 ? ` (${queueCount})` : ''}
            </button>
          );
        })}
      </nav>
    </header>
  );
}
