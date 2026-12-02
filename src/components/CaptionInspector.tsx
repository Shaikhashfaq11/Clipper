import { useState } from 'react';
import { Languages, Loader2, Plus, Trash2 } from 'lucide-react';
import type {
  CaptionLanguage,
  CaptionPosition,
  CaptionSegment,
  CaptionStyleConfig,
  ClipItem,
} from '../types/studio';
import { CAPTION_PRESETS, HIGHLIGHT_SWATCHES } from '../data/sampleProjects';
import { formatPreciseTimecode } from '../utils/clipUtils';

interface CaptionInspectorProps {
  clip: ClipItem;
  currentTime: number;
  captionStyle: CaptionStyleConfig;
  onStyleChange: (next: CaptionStyleConfig) => void;
  onUpdateCaptions: (nextCaptions: CaptionSegment[]) => void;
  onSeekTo: (time: number) => void;
  onTranslateCaptions: (lang: CaptionLanguage) => Promise<void>;
  isTranslating: boolean;
  transcriptAvailable?: boolean;
  expandedLayout?: boolean;
}

export function CaptionInspector({
  clip,
  currentTime,
  captionStyle,
  onStyleChange,
  onUpdateCaptions,
  onSeekTo,
  onTranslateCaptions,
  isTranslating,
  transcriptAvailable = true,
  expandedLayout = false,
}: CaptionInspectorProps) {
  const [translateTarget, setTranslateTarget] = useState<CaptionLanguage>('hinglish');

  const handlePresetSelect = (presetId: CaptionStyleConfig['preset']) => {
    const preset = CAPTION_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    onStyleChange({
      ...captionStyle,
      enabled: true,
      preset: preset.id,
      highlightColor: preset.defaultHighlight,
      textColor: preset.defaultText,
      uppercase: preset.defaultUppercase,
      maxWordsPerChunk: preset.id === 'creator-split' ? 2 : captionStyle.maxWordsPerChunk,
    });
  };

  const handleEditCaptionText = (id: string, text: string) => {
    const updated = clip.captions.map((c) =>
      c.id === id ? { ...c, text, words: undefined } : c
    );
    onUpdateCaptions(updated);
  };

  const handleEditCaptionTime = (id: string, field: 'start' | 'end', value: number) => {
    if (!Number.isFinite(value)) return;
    const updated = clip.captions.map((c) => {
      if (c.id !== id) return c;
      const nextStart = field === 'start' ? Math.max(clip.startTime, value) : c.start;
      const nextEnd =
        field === 'end' ? Math.min(clip.endTime, Math.max(nextStart + 0.4, value)) : Math.max(nextStart + 0.4, c.end);
      return { ...c, start: Number(nextStart.toFixed(1)), end: Number(nextEnd.toFixed(1)), words: undefined };
    });
    onUpdateCaptions(updated);
  };

  const handleAddCaptionLine = () => {
    const last = clip.captions[clip.captions.length - 1];
    const start = last ? Math.min(clip.endTime - 1, last.end) : clip.startTime;
    const end = Math.min(clip.endTime, start + 3);
    const newSeg: CaptionSegment = {
      id: `cap-custom-${Date.now()}`,
      start: Number(start.toFixed(1)),
      end: Number(Math.max(start + 0.8, end).toFixed(1)),
      text: 'New caption line here',
    };
    onUpdateCaptions([...clip.captions, newSeg]);
    onSeekTo(newSeg.start);
  };

  const handleDeleteCaption = (id: string) => {
    onUpdateCaptions(clip.captions.filter((c) => c.id !== id));
  };

  return (
    <div
      className={
        expandedLayout
          ? 'grid gap-6 lg:grid-cols-2 p-5'
          : 'space-y-5 p-4'
      }
    >
      {/* Left/Top Column: Caption Styling Controls */}
      <div className="space-y-5">
        {/* Enable Captions Switch */}
        <div className="flex items-center justify-between border-b border-white/[0.07] pb-4">
          <div>
            <h3 className="text-sm font-semibold text-white">On-Video Captions</h3>
            <p className="mt-0.5 text-xs text-[#8D96AA]">
              Burn synchronized captions directly onto the clip
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={captionStyle.enabled}
            aria-label="Toggle on-video captions"
            onClick={() =>
              onStyleChange({ ...captionStyle, enabled: !captionStyle.enabled })
            }
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
              captionStyle.enabled ? 'bg-[#F43F5E]' : 'bg-[#262C3A]'
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                captionStyle.enabled ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        </div>

        {/* Style Presets */}
        <div>
          <span className="block text-xs font-medium text-[#A8B0C2] mb-2.5">
            Caption Style Preset
          </span>
          <div className="grid grid-cols-2 gap-2">
            {CAPTION_PRESETS.map((preset, idx) => {
              const active = captionStyle.preset === preset.id;
              const isOddLast =
                CAPTION_PRESETS.length % 2 === 1 && idx === CAPTION_PRESETS.length - 1;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handlePresetSelect(preset.id)}
                  aria-pressed={active}
                  className={`rounded-lg border p-2.5 text-left transition-colors cursor-pointer ${
                    isOddLast ? 'col-span-2' : ''
                  } ${
                    active
                      ? 'border-[#F43F5E] bg-[#1A1F2C]'
                      : 'border-white/[0.08] bg-[#12161F] hover:border-white/[0.18]'
                  }`}
                >
                  <div className="text-xs font-semibold text-white">{preset.name}</div>
                  <div className="mt-0.5 text-[11px] text-[#8D96AA] line-clamp-1">
                    {preset.description}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Highlight Color & Typography Controls */}
        <div className="space-y-4 border-t border-white/[0.07] pt-4">
          <div>
            <span className="block text-xs font-medium text-[#A8B0C2] mb-2">
              Active Word Highlight
            </span>
            <div className="flex items-center gap-2">
              {HIGHLIGHT_SWATCHES.map((swatch) => {
                const selected = captionStyle.highlightColor === swatch.value;
                return (
                  <button
                    key={swatch.value}
                    type="button"
                    aria-label={`Highlight color ${swatch.label}`}
                    aria-pressed={selected}
                    onClick={() =>
                      onStyleChange({ ...captionStyle, highlightColor: swatch.value })
                    }
                    className={`h-7 w-7 rounded-md border transition-transform cursor-pointer ${
                      selected
                        ? 'border-white scale-110 ring-2 ring-[#F43F5E]/60'
                        : 'border-white/20 hover:scale-105'
                    }`}
                    style={{ backgroundColor: swatch.value }}
                  />
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="caption-font-size"
                className="flex items-center justify-between text-xs font-medium text-[#A8B0C2] mb-1.5"
              >
                <span>Text Size</span>
                <span className="font-mono tabular-nums text-white">
                  {captionStyle.fontSize}px
                </span>
              </label>
              <input
                id="caption-font-size"
                type="range"
                min={16}
                max={30}
                step={1}
                value={captionStyle.fontSize}
                onChange={(e) =>
                  onStyleChange({
                    ...captionStyle,
                    fontSize: Number(e.target.value),
                  })
                }
                className="w-full accent-[#F43F5E] cursor-pointer"
              />
            </div>

            <div>
              <label
                htmlFor="caption-chunk-size"
                className="flex items-center justify-between text-xs font-medium text-[#A8B0C2] mb-1.5"
              >
                <span>Words / Line</span>
                <span className="font-mono tabular-nums text-white">
                  {captionStyle.maxWordsPerChunk}
                </span>
              </label>
              <input
                id="caption-chunk-size"
                type="range"
                min={2}
                max={5}
                step={1}
                value={captionStyle.maxWordsPerChunk}
                onChange={(e) =>
                  onStyleChange({
                    ...captionStyle,
                    maxWordsPerChunk: Number(e.target.value),
                  })
                }
                className="w-full accent-[#F43F5E] cursor-pointer"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <span className="block text-xs font-medium text-[#A8B0C2] mb-1.5">
                Position on Video
              </span>
              <div className="inline-flex rounded-lg bg-[#0B0D11] p-1 border border-white/[0.08]">
                {(['top', 'middle', 'bottom'] as CaptionPosition[]).map((pos) => (
                  <button
                    key={pos}
                    type="button"
                    onClick={() => onStyleChange({ ...captionStyle, position: pos })}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium capitalize transition-colors cursor-pointer ${
                      captionStyle.position === pos
                        ? 'bg-[#232938] text-white'
                        : 'text-[#8D96AA] hover:text-white'
                    }`}
                  >
                    {pos}
                  </button>
                ))}
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs text-[#C5CDDD] cursor-pointer pt-4">
              <input
                type="checkbox"
                checked={captionStyle.uppercase}
                onChange={(e) =>
                  onStyleChange({ ...captionStyle, uppercase: e.target.checked })
                }
                className="h-4 w-4 rounded accent-[#F43F5E]"
              />
              <span>Uppercase</span>
            </label>
          </div>
        </div>

        {/* Translate Captions Bar */}
        <div className="border-t border-white/[0.07] pt-4">
          <span className="block text-xs font-medium text-[#A8B0C2] mb-2">
            Translate / Adapt Captions
          </span>
          <div className="flex items-center gap-2">
            <label htmlFor="translate-lang-select" className="sr-only">
              Target caption language
            </label>
            <select
              id="translate-lang-select"
              value={translateTarget}
              onChange={(e) => setTranslateTarget(e.target.value as CaptionLanguage)}
              className="flex-1 rounded-lg border border-white/[0.1] bg-[#0B0D11] px-3 py-2 text-xs text-white focus:border-[#F43F5E] focus:outline-none"
            >
              <option value="hinglish">Hinglish (Roman Hindi)</option>
              <option value="english">English</option>
              <option value="hindi">Hindi (Devanagari)</option>
            </select>
            <button
              type="button"
              disabled={isTranslating}
              onClick={() => onTranslateCaptions(translateTarget)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#1A1F2C] px-3.5 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0 hover:bg-[#242B3B] disabled:opacity-50 transition-colors cursor-pointer"
            >
              {isTranslating ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Languages className="h-3.5 w-3.5 text-[#F43F5E]" />
              )}
              <span>{isTranslating ? 'Translating...' : 'Apply'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Right/Bottom Column: Interactive Timed Caption Transcript */}
      <div className={expandedLayout ? 'flex flex-col' : 'border-t border-white/[0.07] pt-4'}>
        <div className="flex items-center justify-between mb-3">
          <div>
            <h4 className="text-xs font-semibold text-white">
              Spoken Caption Lines ({clip.captions.length})
            </h4>
            <p className="text-[11px] text-[#8D96AA]">
              Strictly streamer speech — edit any line live
            </p>
          </div>
          <button
            type="button"
            onClick={handleAddCaptionLine}
            className="inline-flex items-center gap-1 rounded-md border border-white/[0.1] bg-[#161A23] px-2.5 py-1 text-xs font-medium text-[#D6DCE8] hover:bg-[#1E2433] hover:text-white transition-colors cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Add Line</span>
          </button>
        </div>

        <div
          className={`space-y-2 overflow-y-auto pr-1 ${
            expandedLayout ? 'max-h-[540px]' : 'max-h-[290px]'
          }`}
        >
          {clip.captions.length === 0 ? (
            <div className="rounded-lg border border-white/[0.08] bg-[#11141C] p-3.5 text-xs leading-relaxed text-[#9BA3B4]">
              {transcriptAvailable
                ? 'Is clip window mein streamer ki koi speech nahi mili. "+ Add Line" se caption add karein.'
                : 'Is YouTube video par public transcript nahi mila, isliye koi fake caption add nahi kiya gaya. Streamer jo bol raha hai use "+ Add Line" se add karein.'}
            </div>
          ) : (
            clip.captions.map((seg, idx) => {
            const isCurrent =
              currentTime >= seg.start - 0.05 && currentTime <= seg.end + 0.05;
            return (
              <div
                key={seg.id}
                className={`rounded-lg border p-2.5 transition-colors ${
                  isCurrent
                    ? 'border-[#F43F5E]/60 bg-[#1B1F2B]'
                    : 'border-white/[0.07] bg-[#11141C]'
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <button
                    type="button"
                    onClick={() => onSeekTo(seg.start + 0.05)}
                    className="font-mono text-[11px] tabular-nums text-[#9BA3B4] hover:text-[#F43F5E] transition-colors cursor-pointer"
                  >
                    #{idx + 1} · {formatPreciseTimecode(seg.start)}–
                    {formatPreciseTimecode(seg.end)}
                  </button>

                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      aria-label={`Line ${idx + 1} start seconds`}
                      step={0.5}
                      value={seg.start}
                      onChange={(e) =>
                        handleEditCaptionTime(seg.id, 'start', parseFloat(e.target.value))
                      }
                      className="w-14 rounded border border-white/[0.08] bg-[#0B0D11] px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-[#C5CDDD]"
                    />
                    <span className="text-[10px] text-[#6B7489]">to</span>
                    <input
                      type="number"
                      aria-label={`Line ${idx + 1} end seconds`}
                      step={0.5}
                      value={seg.end}
                      onChange={(e) =>
                        handleEditCaptionTime(seg.id, 'end', parseFloat(e.target.value))
                      }
                      className="w-14 rounded border border-white/[0.08] bg-[#0B0D11] px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-[#C5CDDD]"
                    />
                    <button
                      type="button"
                      aria-label={`Delete caption line ${idx + 1}`}
                      onClick={() => handleDeleteCaption(seg.id)}
                      className="rounded p-1 text-[#7B8499] hover:bg-white/[0.06] hover:text-[#EF4444] transition-colors cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <textarea
                  rows={2}
                  aria-label={`Caption line ${idx + 1} text`}
                  value={seg.text}
                  onFocus={() => onSeekTo(seg.start + 0.1)}
                  onChange={(e) => handleEditCaptionText(seg.id, e.target.value)}
                  className="w-full resize-none rounded-md border border-white/[0.08] bg-[#0B0D11] px-2.5 py-1.5 text-xs leading-relaxed text-white focus:border-[#F43F5E] focus:outline-none"
                />
              </div>
            );
          })
          )}
        </div>
      </div>
    </div>
  );
}
