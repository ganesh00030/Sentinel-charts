import { useMemo, useState } from 'react';
import { Calendar, ChevronLeft, ChevronRight, Clock, X } from 'lucide-react';
import type { GoToDateRequest } from '../../shared/types';

interface GoToDateModalProps {
  open: boolean;
  onGoTo: (req: Omit<GoToDateRequest, 'nonce'>) => void;
  onClose: () => void;
}

const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'] as const;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function toDateInputValue(d: Date): string {
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

export function GoToDateModal({ open, onGoTo, onClose }: GoToDateModalProps) {
  const today = useMemo(() => new Date(), []);
  const [tab, setTab] = useState<'date' | 'range'>('date');
  const [dateStr, setDateStr] = useState(() => toDateInputValue(today));
  const [timeStr, setTimeStr] = useState('00:00');
  const [viewYear, setViewYear] = useState(() => today.getUTCFullYear());
  const [viewMonth, setViewMonth] = useState(() => today.getUTCMonth());

  // Custom range state
  const [fromDateStr, setFromDateStr] = useState(() =>
    toDateInputValue(new Date(today.getTime() - 7 * 86400 * 1000))
  );
  const [fromTimeStr, setFromTimeStr] = useState('00:00');
  const [toDateStr, setToDateStr] = useState(() => toDateInputValue(today));
  const [toTimeStr, setToTimeStr] = useState('23:59');

  const calendarCells = useMemo(() => {
    const firstOfMonth = new Date(Date.UTC(viewYear, viewMonth, 1));
    // Monday = 0 ... Sunday = 6
    const startOffset = (firstOfMonth.getUTCDay() + 6) % 7;
    const daysInMonth = new Date(Date.UTC(viewYear, viewMonth + 1, 0)).getUTCDate();
    const cells: Array<{ day: number | null; iso: string | null }> = [];
    for (let i = 0; i < startOffset; i += 1) cells.push({ day: null, iso: null });
    for (let day = 1; day <= daysInMonth; day += 1) {
      cells.push({
        day,
        iso: `${viewYear}-${pad2(viewMonth + 1)}-${pad2(day)}`,
      });
    }
    return cells;
  }, [viewYear, viewMonth]);

  if (!open) return null;

  const monthLabel = new Intl.DateTimeFormat('en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(viewYear, viewMonth, 1)));

  const handlePrevMonth = () => {
    if (viewMonth === 0) {
      setViewYear((y) => y - 1);
      setViewMonth(11);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    if (viewMonth === 11) {
      setViewYear((y) => y + 1);
      setViewMonth(0);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const parseUtcSec = (dStr: string, tStr: string): number | null => {
    const [y, m, d] = dStr.split('-').map(Number);
    const [hh, mm] = tStr.split(':').map(Number);
    if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return null;
    const ms = Date.UTC(y, m - 1, d, Number.isFinite(hh) ? hh : 0, Number.isFinite(mm) ? mm : 0);
    return Math.floor(ms / 1000);
  };

  const handleSubmit = () => {
    if (tab === 'date') {
      const targetTimeSec = parseUtcSec(dateStr, timeStr);
      if (targetTimeSec === null) return;
      onGoTo({ mode: 'date', targetTimeSec });
      onClose();
      return;
    }

    const fromSec = parseUtcSec(fromDateStr, fromTimeStr);
    const toSec = parseUtcSec(toDateStr, toTimeStr);
    if (fromSec === null || toSec === null) return;
    const lo = Math.min(fromSec, toSec);
    const hi = Math.max(fromSec, toSec);
    onGoTo({
      mode: 'range',
      targetTimeSec: Math.floor((lo + hi) / 2),
      fromTimeSec: lo,
      toTimeSec: hi,
    });
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Go to specific date"
      data-testid="goto-date-modal"
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[348px] bg-[#131722] border border-[#2a2e39] rounded-xl shadow-2xl overflow-hidden text-[#d1d4dc]"
      >
        {/* Header */}
        <div className="px-5 pt-4 pb-2 flex items-center justify-between">
          <h2 className="text-base font-semibold text-[#f1f5f9]">Go to</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close go to date modal"
            className="p-1 text-[#8b96a8] hover:text-[#f1f5f9] cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Tabs: Date | Custom range */}
        <div className="px-5 border-b border-[#2a2e39] flex items-center gap-5">
          {(
            [
              { id: 'date', label: 'Date' },
              { id: 'range', label: 'Custom range' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`py-2 text-xs font-semibold border-b-2 transition-colors cursor-pointer ${
                tab === t.id
                  ? 'border-[#f1f5f9] text-[#f1f5f9]'
                  : 'border-transparent text-[#8b96a8] hover:text-[#f1f5f9]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="p-5 space-y-4">
          {tab === 'date' ? (
            <>
              <div className="grid grid-cols-[1fr_104px] gap-2">
                <div className="relative">
                  <input
                    type="date"
                    aria-label="Target date"
                    value={dateStr}
                    onChange={(e) => {
                      const val = e.target.value;
                      setDateStr(val);
                      const [yy, mm] = val.split('-').map(Number);
                      if (Number.isFinite(yy) && Number.isFinite(mm)) {
                        setViewYear(yy);
                        setViewMonth(mm - 1);
                      }
                    }}
                    className="w-full bg-[#0d1118] border border-[#3b82f6] rounded-md px-2.5 py-2 text-xs font-mono-tabular text-[#f1f5f9] focus:outline-none"
                  />
                </div>
                <div className="relative">
                  <input
                    type="time"
                    aria-label="Target time UTC"
                    value={timeStr}
                    onChange={(e) => setTimeStr(e.target.value)}
                    className="w-full bg-[#0d1118] border border-[#2a2e39] rounded-md px-2.5 py-2 text-xs font-mono-tabular text-[#f1f5f9] focus:outline-none focus:border-[#3b82f6]"
                  />
                </div>
              </div>

              {/* Interactive Month Calendar Grid */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between px-1">
                  <button
                    type="button"
                    onClick={handlePrevMonth}
                    aria-label="Previous month"
                    className="p-1 rounded text-[#8b96a8] hover:text-[#f1f5f9] hover:bg-[#1e222d] cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                  </button>
                  <span className="text-xs font-semibold text-[#f1f5f9]">{monthLabel}</span>
                  <button
                    type="button"
                    onClick={handleNextMonth}
                    aria-label="Next month"
                    className="p-1 rounded text-[#8b96a8] hover:text-[#f1f5f9] hover:bg-[#1e222d] cursor-pointer"
                  >
                    <ChevronRight className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>

                <div className="grid grid-cols-7 gap-1 bg-[#1b202c] rounded-md py-1.5 text-center text-[11px] font-medium text-[#8b96a8]">
                  {WEEKDAYS.map((w) => (
                    <span key={w}>{w}</span>
                  ))}
                </div>

                <div className="grid grid-cols-7 gap-1 text-center text-xs font-mono-tabular">
                  {calendarCells.map((cell, idx) => {
                    if (!cell.day || !cell.iso) {
                      return <div key={`empty-${idx}`} className="h-8" />;
                    }
                    const selected = cell.iso === dateStr;
                    return (
                      <button
                        key={cell.iso}
                        type="button"
                        onClick={() => setDateStr(cell.iso!)}
                        className={`h-8 rounded-md flex items-center justify-center transition-colors cursor-pointer ${
                          selected
                            ? 'bg-[#f1f5f9] text-[#07090e] font-bold'
                            : 'text-[#d1d4dc] hover:bg-[#2a2e39]'
                        }`}
                      >
                        {cell.day}
                      </button>
                    );
                  })}
                </div>
              </div>
            </>
          ) : (
            <div className="space-y-3">
              <div className="space-y-1">
                <label className="text-[11px] text-[#8b96a8] inline-flex items-center gap-1">
                  <Calendar className="w-3 h-3" aria-hidden="true" />
                  <span>From (UTC)</span>
                </label>
                <div className="grid grid-cols-[1fr_104px] gap-2">
                  <input
                    type="date"
                    value={fromDateStr}
                    onChange={(e) => setFromDateStr(e.target.value)}
                    className="w-full bg-[#0d1118] border border-[#2a2e39] rounded-md px-2.5 py-2 text-xs font-mono-tabular text-[#f1f5f9] focus:outline-none focus:border-[#3b82f6]"
                  />
                  <input
                    type="time"
                    value={fromTimeStr}
                    onChange={(e) => setFromTimeStr(e.target.value)}
                    className="w-full bg-[#0d1118] border border-[#2a2e39] rounded-md px-2.5 py-2 text-xs font-mono-tabular text-[#f1f5f9] focus:outline-none focus:border-[#3b82f6]"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-[11px] text-[#8b96a8] inline-flex items-center gap-1">
                  <Clock className="w-3 h-3" aria-hidden="true" />
                  <span>To (UTC)</span>
                </label>
                <div className="grid grid-cols-[1fr_104px] gap-2">
                  <input
                    type="date"
                    value={toDateStr}
                    onChange={(e) => setToDateStr(e.target.value)}
                    className="w-full bg-[#0d1118] border border-[#2a2e39] rounded-md px-2.5 py-2 text-xs font-mono-tabular text-[#f1f5f9] focus:outline-none focus:border-[#3b82f6]"
                  />
                  <input
                    type="time"
                    value={toTimeStr}
                    onChange={(e) => setToTimeStr(e.target.value)}
                    className="w-full bg-[#0d1118] border border-[#2a2e39] rounded-md px-2.5 py-2 text-xs font-mono-tabular text-[#f1f5f9] focus:outline-none focus:border-[#3b82f6]"
                  />
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-[#2a2e39] flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-md border border-[#363a45] text-xs font-medium text-[#d1d4dc] hover:bg-[#1e222d] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            data-testid="goto-date-submit-btn"
            onClick={handleSubmit}
            className="px-5 py-1.5 rounded-md bg-[#f1f5f9] text-[#07090e] text-xs font-semibold hover:bg-white cursor-pointer"
          >
            Go to
          </button>
        </div>
      </div>
    </div>
  );
}
