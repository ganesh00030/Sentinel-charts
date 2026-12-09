import {
  ArrowDownToLine,
  ArrowUpToLine,
  Copy,
  Eye,
  EyeOff,
  Lock,
  Settings2,
  Trash2,
  Unlock,
} from 'lucide-react';
import type { SerializedDrawing } from '@luxalgo/vela';
import { getVelaToolIcon, getVelaToolLabel } from '../chart/velaDrawings';
import { formatPrice } from '../lib/format';
import { VelaToolIcon } from './VelaToolIcon';

interface ObjectTreePanelProps {
  symbol: string;
  priceScale: number;
  drawings: SerializedDrawing[];
  selectedIds: string[];
  onSelect: (id: string | null) => void;
  onOpenSettings: (id: string) => void;
  onToggleVisible: (id: string, nextVisible: boolean) => void;
  onToggleLocked: (id: string, nextLocked: boolean) => void;
  onClone: (id: string) => void;
  onBringToFront: (id: string) => void;
  onSendToBack: (id: string) => void;
  onDelete: (id: string) => void;
  onClearAll: () => void;
}

export function ObjectTreePanel({
  symbol,
  priceScale,
  drawings,
  selectedIds,
  onSelect,
  onOpenSettings,
  onToggleVisible,
  onToggleLocked,
  onClone,
  onBringToFront,
  onSendToBack,
  onDelete,
  onClearAll,
}: ObjectTreePanelProps) {
  const selectedSet = new Set(selectedIds);
  // Display topmost z-order first (front-to-back)
  const ordered = [...drawings].reverse();
  const hasUnlocked = drawings.some((d) => !d.locked);

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <div className="px-4 py-3 border-b border-[#1f2736] flex items-center justify-between gap-2">
        <div className="flex items-baseline gap-2 min-w-0">
          <h2 className="text-xs font-semibold text-[#e6edf3] truncate">
            Object Tree · {symbol}
          </h2>
          <span className="text-[11px] font-mono-tabular text-[#8b96a8] shrink-0">
            {drawings.length}
          </span>
        </div>
        {drawings.length > 0 && (
          <button
            type="button"
            disabled={!hasUnlocked}
            onClick={onClearAll}
            title={
              hasUnlocked
                ? 'Clear unlocked drawings on symbol'
                : 'Unlock drawings before clearing'
            }
            className="text-[10px] font-medium text-[#f43f5e] hover:text-[#fb7185] px-1.5 py-0.5 rounded hover:bg-[#f43f5e]/10 disabled:opacity-35 disabled:cursor-not-allowed disabled:hover:bg-transparent cursor-pointer"
          >
            Clear All
          </button>
        )}
      </div>

      {ordered.length === 0 ? (
        <div className="p-6 text-center space-y-1.5">
          <p className="text-xs font-medium text-[#e6edf3]">No drawings on {symbol}</p>
          <p className="text-[11px] text-[#8b96a8]">
            Pick any tool from the Vela left toolbar (or press Alt+T / Alt+H / Alt+P) and click the chart to draw.
          </p>
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto divide-y divide-[#18202e]">
          {ordered.map((d) => {
            const isSelected = selectedSet.has(d.id);
            const primaryPrice = d.anchors?.[0]?.price;
            const toolLabel = getVelaToolLabel(d.type);
            const toolIcon = getVelaToolIcon(d.type);
            const accentColor = d.style?.lineColor || '#38bdf8';
            const displayLabel = d.text?.value?.trim()
              ? `${d.text.value.trim()} (${toolLabel})`
              : toolLabel;
            const isVisible = d.visible !== false;
            const isLocked = Boolean(d.locked);

            return (
              <div
                key={d.id}
                className={`px-3 py-2 space-y-1.5 transition-colors ${
                  isSelected ? 'bg-[#172030]' : 'hover:bg-[#141a25]'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <button
                    type="button"
                    onClick={() => onSelect(isSelected ? null : d.id)}
                    onDoubleClick={() => onOpenSettings(d.id)}
                    className="flex-1 text-left min-w-0 cursor-pointer flex items-center gap-2"
                  >
                    <span
                      className="w-5 h-5 rounded flex items-center justify-center shrink-0 bg-[#0b101b] border border-[#1f293c]"
                      style={{ color: accentColor }}
                    >
                      <VelaToolIcon svg={toolIcon} className="w-3.5 h-3.5" />
                    </span>
                    <div className="min-w-0">
                      <div
                        className={`text-xs font-medium truncate ${
                          isVisible ? 'text-[#e6edf3]' : 'text-[#64748b] line-through'
                        }`}
                      >
                        {displayLabel}
                      </div>
                      <div className="text-[10px] font-mono-tabular text-[#8b96a8]">
                        {primaryPrice !== undefined && Number.isFinite(primaryPrice)
                          ? formatPrice(primaryPrice, priceScale)
                          : '—'}
                      </div>
                    </div>
                  </button>

                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onToggleVisible(d.id, !isVisible)}
                      aria-label={isVisible ? `Hide ${toolLabel}` : `Show ${toolLabel}`}
                      title={isVisible ? 'Hide' : 'Show'}
                      className="p-1 text-[#8b96a8] hover:text-[#e6edf3] cursor-pointer"
                    >
                      {isVisible ? (
                        <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                      ) : (
                        <EyeOff className="w-3.5 h-3.5 text-[#647084]" aria-hidden="true" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => onToggleLocked(d.id, !isLocked)}
                      aria-label={isLocked ? `Unlock ${toolLabel}` : `Lock ${toolLabel}`}
                      title={isLocked ? 'Unlock' : 'Lock'}
                      className="p-1 text-[#8b96a8] hover:text-[#e6edf3] cursor-pointer"
                    >
                      {isLocked ? (
                        <Lock className="w-3.5 h-3.5 text-[#00e0ff]" aria-hidden="true" />
                      ) : (
                        <Unlock className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => onOpenSettings(d.id)}
                      aria-label={`Settings for ${toolLabel}`}
                      title="Open Vela Drawing Settings"
                      className="p-1 text-[#8b96a8] hover:text-[#00e0ff] cursor-pointer"
                    >
                      <Settings2 className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>

                    <button
                      type="button"
                      onClick={() => onClone(d.id)}
                      aria-label={`Duplicate ${toolLabel}`}
                      title="Duplicate"
                      className="p-1 text-[#8b96a8] hover:text-[#e6edf3] cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>

                    <button
                      type="button"
                      onClick={() => onBringToFront(d.id)}
                      aria-label={`Bring ${toolLabel} to front`}
                      title="Bring to front"
                      className="p-1 text-[#8b96a8] hover:text-[#e6edf3] cursor-pointer"
                    >
                      <ArrowUpToLine className="w-3 h-3" aria-hidden="true" />
                    </button>

                    <button
                      type="button"
                      onClick={() => onSendToBack(d.id)}
                      aria-label={`Send ${toolLabel} to back`}
                      title="Send to back"
                      className="p-1 text-[#8b96a8] hover:text-[#e6edf3] cursor-pointer"
                    >
                      <ArrowDownToLine className="w-3 h-3" aria-hidden="true" />
                    </button>

                    <button
                      type="button"
                      disabled={isLocked}
                      onClick={() => onDelete(d.id)}
                      aria-label={
                        isLocked
                          ? `Unlock ${toolLabel} to delete`
                          : `Delete ${toolLabel}`
                      }
                      title={isLocked ? 'Unlock to delete' : 'Delete'}
                      className="p-1 text-[#8b96a8] hover:text-[#ef4444] disabled:opacity-35 disabled:cursor-not-allowed disabled:hover:text-[#8b96a8] cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
