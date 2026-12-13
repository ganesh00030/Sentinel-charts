import { useMemo, useState } from 'react';
import { Calendar, ChevronLeft, ChevronRight, Clock, X } from 'lucide-react';
import type { GoToDateRequest } from '../../shared/types';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';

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

  const [fromDateStr, setFromDateStr] = useState(() =>
    toDateInputValue(new Date(today.getTime() - 7 * 86400 * 1000))
  );
  const [fromTimeStr, setFromTimeStr] = useState('00:00');
  const [toDateStr, setToDateStr] = useState(() => toDateInputValue(today));
  const [toTimeStr, setToTimeStr] = useState('23:59');

  const calendarCells = useMemo(() => {
    const firstOfMonth = new Date(Date.UTC(viewYear, viewMonth, 1));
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
    <Dialog open={open} onOpenChange={(nextOpen) => !nextOpen && onClose()}>
      <DialogContent
        showCloseButton={false}
        aria-label="Go to specific date"
        data-testid="goto-date-modal"
        className="w-full max-w-[356px] sm:max-w-[356px] p-0 gap-0 bg-popover border border-border rounded-xl shadow-2xl overflow-hidden text-popover-foreground"
      >
        <div className="px-5 pt-4 pb-2 flex items-center justify-between">
          <h2 className="text-base font-semibold text-foreground">Go to</h2>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            onClick={onClose}
            aria-label="Close go to date modal"
            className="text-muted-foreground hover:text-foreground"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </Button>
        </div>

        <div className="px-5 pb-2 border-b border-border">
          <Tabs value={tab} onValueChange={(v) => setTab(v as 'date' | 'range')}>
            <TabsList className="h-8 bg-muted/70 p-0.5">
              <TabsTrigger value="date" className="text-xs font-semibold px-3 h-7">
                Date
              </TabsTrigger>
              <TabsTrigger value="range" className="text-xs font-semibold px-3 h-7">
                Custom range
              </TabsTrigger>
            </TabsList>
          </Tabs>
        </div>

        <div className="p-5 space-y-4">
          {tab === 'date' ? (
            <>
              <div className="grid grid-cols-[1fr_104px] gap-2">
                <Input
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
                  className="bg-background border-chart-2 font-mono-tabular text-xs"
                />
                <Input
                  type="time"
                  aria-label="Target time UTC"
                  value={timeStr}
                  onChange={(e) => setTimeStr(e.target.value)}
                  className="bg-background border-input font-mono-tabular text-xs"
                />
              </div>

              <div className="space-y-2.5">
                <div className="flex items-center justify-between px-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    onClick={handlePrevMonth}
                    aria-label="Previous month"
                    className="text-muted-foreground hover:text-foreground"
                  >
                    <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                  </Button>
                  <span className="text-xs font-semibold text-foreground">{monthLabel}</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    onClick={handleNextMonth}
                    aria-label="Next month"
                    className="text-muted-foreground hover:text-foreground"
                  >
                    <ChevronRight className="w-4 h-4" aria-hidden="true" />
                  </Button>
                </div>

                <div className="grid grid-cols-7 gap-1 bg-muted/60 rounded-md py-1.5 text-center text-[11px] font-medium text-muted-foreground">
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
                      <Button
                        key={cell.iso}
                        type="button"
                        variant={selected ? 'default' : 'ghost'}
                        size="xs"
                        onClick={() => setDateStr(cell.iso!)}
                        className={`h-8 w-full ${
                          selected
                            ? 'bg-primary text-primary-foreground font-bold'
                            : 'text-foreground hover:bg-accent'
                        }`}
                      >
                        {cell.day}
                      </Button>
                    );
                  })}
                </div>
              </div>
            </>
          ) : (
            <div className="space-y-3">
              <div className="space-y-1">
                <label className="text-[11px] text-muted-foreground inline-flex items-center gap-1">
                  <Calendar className="w-3 h-3" aria-hidden="true" />
                  <span>From (UTC)</span>
                </label>
                <div className="grid grid-cols-[1fr_104px] gap-2">
                  <Input
                    type="date"
                    value={fromDateStr}
                    onChange={(e) => setFromDateStr(e.target.value)}
                    className="bg-background border-input font-mono-tabular text-xs"
                  />
                  <Input
                    type="time"
                    value={fromTimeStr}
                    onChange={(e) => setFromTimeStr(e.target.value)}
                    className="bg-background border-input font-mono-tabular text-xs"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-[11px] text-muted-foreground inline-flex items-center gap-1">
                  <Clock className="w-3 h-3" aria-hidden="true" />
                  <span>To (UTC)</span>
                </label>
                <div className="grid grid-cols-[1fr_104px] gap-2">
                  <Input
                    type="date"
                    value={toDateStr}
                    onChange={(e) => setToDateStr(e.target.value)}
                    className="bg-background border-input font-mono-tabular text-xs"
                  />
                  <Input
                    type="time"
                    value={toTimeStr}
                    onChange={(e) => setToTimeStr(e.target.value)}
                    className="bg-background border-input font-mono-tabular text-xs"
                  />
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="px-5 py-3 border-t border-border flex items-center justify-end gap-2">
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            size="sm"
            data-testid="goto-date-submit-btn"
            onClick={handleSubmit}
          >
            Go to
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
