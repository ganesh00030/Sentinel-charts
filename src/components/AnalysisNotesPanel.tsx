import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  Camera,
  ChevronDown,
  ChevronUp,
  Edit3,
  ExternalLink,
  FileText,
  ImagePlus,
  Loader2,
  Maximize2,
  Pin,
  Plus,
  Search,
  Trash2,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import type { AnalysisNoteRecord, BybitInterval, UserProfile } from '../../shared/types';
import { renderSymbolChartSnapshot } from '../chart/tradeJournalSnapshot';
import { INTERVAL_LABELS } from '../lib/format';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { AspectRatio } from '@/components/ui/aspect-ratio';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Button } from '@/components/ui/button';

interface AnalysisNotesPanelProps {
  symbol: string;
  interval: BybitInterval;
  user: UserProfile | null;
  notes: AnalysisNoteRecord[];
  onCaptureSnapshot: () => string | null;
  onSaveNote: (input: {
    id?: string;
    symbol: string;
    timeframe: string;
    title: string;
    content: string;
    snapshotDataUrl: string | null;
  }) => Promise<void> | void;
  onDeleteNote: (id: string) => Promise<void> | void;
  onSelectSymbol?: (symbol: string) => void;
  onOpenAuth: () => void;
}

type NoteBias = 'Bullish' | 'Bearish' | 'Neutral';
type NoteTf = '15m' | '1H' | '4H' | '1D' | '1W';
type FeedFilter = 'all' | 'pinned' | 'Bullish' | 'Bearish';

const NOTE_TIMEFRAMES: readonly NoteTf[] = ['15m', '1H', '4H', '1D', '1W'] as const;
const DEFAULT_QUICK_PAIRS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT'];
const PINNED_STORAGE_KEY = 'sentinel_notes_pinned_v1';
const CUSTOM_PAIRS_STORAGE_KEY = 'sentinel_notes_pairs_v1';

function intervalToNoteTf(interval: BybitInterval): NoteTf {
  const lbl = INTERVAL_LABELS[interval];
  if (lbl === '15m' || lbl === '1H' || lbl === '4H' || lbl === '1D' || lbl === '1W') return lbl;
  if (interval === '15' || interval === '5' || interval === '1' || interval === '30') return '15m';
  if (interval === '60' || interval === '120') return '1H';
  if (interval === '240' || interval === '360' || interval === '720') return '4H';
  if (interval === 'W' || interval === 'M') return '1W';
  return '1D';
}

function noteTfToInterval(tf: NoteTf): string {
  switch (tf) {
    case '15m':
      return '15';
    case '1H':
      return '60';
    case '4H':
      return '240';
    case '1D':
      return 'D';
    case '1W':
      return 'W';
  }
}

function shortPairLabel(sym: string): string {
  return sym.replace(/USDT$/i, '');
}

function parseNoteMeta(note: AnalysisNoteRecord): {
  bias: NoteBias | null;
  cleanTitle: string;
  tvLink: string | null;
  cleanBody: string;
} {
  let bias: NoteBias | null = null;
  let cleanTitle = note.title;
  const biasMatch = cleanTitle.match(/^\[(BULLISH|BEARISH|NEUTRAL)\]\s*/i);
  if (biasMatch) {
    const b = biasMatch[1].toUpperCase();
    bias = b === 'BULLISH' ? 'Bullish' : b === 'BEARISH' ? 'Bearish' : 'Neutral';
    cleanTitle = cleanTitle.slice(biasMatch[0].length).trim() || note.title;
  }

  let tvLink: string | null = null;
  let cleanBody = note.content ?? '';
  const tvMatch = cleanBody.match(/https?:\/\/(?:www\.)?tradingview\.com\/x\/[^\s]+/i);
  if (tvMatch) {
    tvLink = tvMatch[0];
    cleanBody = cleanBody.replace(tvMatch[0], '').trim();
  }

  return { bias, cleanTitle, tvLink, cleanBody };
}

function formatNoteDate(ts: string | number): string {
  try {
    const d = new Date(ts);
    const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true });
    const day = d.toLocaleDateString([], { day: '2-digit', month: 'short' });
    return `${time} · ${day}`;
  } catch {
    return '';
  }
}

export const AnalysisNotesPanel = memo(function AnalysisNotesPanel({
  symbol,
  interval,
  user,
  notes,
  onCaptureSnapshot,
  onSaveNote,
  onDeleteNote,
  onSelectSymbol,
  onOpenAuth,
}: AnalysisNotesPanelProps) {
  const [selectedPair, setSelectedPair] = useState<string>(symbol);
  const [scope, setScope] = useState<'pair' | 'all'>('pair');
  const [viewMode, setViewMode] = useState<'feed' | 'analytics'>('feed');
  const [feedFilter, setFeedFilter] = useState<FeedFilter>('all');
  const [addPairOpen, setAddPairOpen] = useState(false);
  const [pairSearch, setPairSearch] = useState('');
  const [notesSearch, setNotesSearch] = useState('');
  const [composerOpen, setComposerOpen] = useState(true);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const journalMetrics = useMemo(() => {
    const journalNotes = notes.filter(
      (n) => n.title.includes('[Trade Journal]') || (n.content && n.content.includes('Realized PnL'))
    );
    const totalTrades = journalNotes.length;
    let wins = 0;
    let totalPnl = 0;
    let grossProfit = 0;
    let grossLoss = 0;

    const setupStats = new Map<string, { trades: number; wins: number; pnl: number }>();
    const sessionStats = new Map<string, { trades: number; wins: number; pnl: number }>();

    for (const note of journalNotes) {
      const pnlMatch = note.content.match(/Realized PnL:\s*([+-]?\$?[0-9,.-]+)/i);
      let pnl = 0;
      if (pnlMatch) {
        pnl = parseFloat(pnlMatch[1].replace('$', '').replace('+', ''));
        if (Number.isFinite(pnl)) {
          totalPnl += pnl;
          if (pnl >= 0) {
            wins += 1;
            grossProfit += pnl;
          } else {
            grossLoss += Math.abs(pnl);
          }
        }
      }

      const setupMatch = note.title.match(/\[([^\]]+)\]\s*\[([^\]]+)\]/);
      const setupType = setupMatch ? setupMatch[2] : 'General Setup';

      const sessionMatch = note.content.match(/Session:\s*([A-Za-z0-9\s/]+)(?=\||$)/i);
      const session = sessionMatch ? sessionMatch[1].trim() : 'London';

      const st = setupStats.get(setupType) ?? { trades: 0, wins: 0, pnl: 0 };
      st.trades += 1;
      if (pnl >= 0) st.wins += 1;
      st.pnl += pnl;
      setupStats.set(setupType, st);

      const ss = sessionStats.get(session) ?? { trades: 0, wins: 0, pnl: 0 };
      ss.trades += 1;
      if (pnl >= 0) ss.wins += 1;
      ss.pnl += pnl;
      sessionStats.set(session, ss);
    }

    const winRate = totalTrades > 0 ? (wins / totalTrades) * 100 : 0;
    const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? 99.9 : 0;

    return {
      totalTrades,
      wins,
      losses: totalTrades - wins,
      winRate,
      totalPnl,
      profitFactor,
      setupStats: Array.from(setupStats.entries()).map(([name, data]) => ({
        name,
        ...data,
        winRate: data.trades > 0 ? (data.wins / data.trades) * 100 : 0,
      })),
      sessionStats: Array.from(sessionStats.entries()).map(([name, data]) => ({
        name,
        ...data,
        winRate: data.trades > 0 ? (data.wins / data.trades) * 100 : 0,
      })),
      journalNotes,
    };
  }, [notes]);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [bodyText, setBodyText] = useState('');
  const [noteTf, setNoteTf] = useState<NoteTf>(() => intervalToNoteTf(interval));
  const [bias, setBias] = useState<NoteBias>('Bullish');
  const [tvLink, setTvLink] = useState('');
  const [snapshotUrl, setSnapshotUrl] = useState<string | null>(null);
  const [capturingSnapshot, setCapturingSnapshot] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const composerTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const addPairInputRef = useRef<HTMLInputElement | null>(null);

  const [pinnedIds, setPinnedIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(PINNED_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });

  const [customPairs, setCustomPairs] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(CUSTOM_PAIRS_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    if (!editingId) {
      setSelectedPair((prev) => (prev === symbol ? prev : symbol));
    }
  }, [symbol, editingId]);

  useEffect(() => {
    if (!editingId) {
      const nextTf = intervalToNoteTf(interval);
      setNoteTf((prev) => (prev === nextTf ? prev : nextTf));
    }
  }, [interval, editingId]);

  const togglePin = (id: string) => {
    setPinnedIds((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [id, ...prev];
      try {
        localStorage.setItem(PINNED_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore
      }
      return next;
    });
  };

  const pairCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const n of notes) {
      map.set(n.symbol, (map.get(n.symbol) ?? 0) + 1);
    }
    return map;
  }, [notes]);

  const pairRail = useMemo(() => {
    const set = new Set<string>([
      symbol,
      selectedPair,
      ...DEFAULT_QUICK_PAIRS,
      ...customPairs,
      ...notes.map((n) => n.symbol),
    ]);
    return Array.from(set).filter(Boolean);
  }, [symbol, selectedPair, customPairs, notes]);

  const commitAddPair = () => {
    const cleaned = pairSearch.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!cleaned) return;
    const normalized = cleaned.endsWith('USDT') ? cleaned : `${cleaned}USDT`;
    if (!customPairs.includes(normalized)) {
      const next = [normalized, ...customPairs].slice(0, 30);
      setCustomPairs(next);
      try {
        localStorage.setItem(CUSTOM_PAIRS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore
      }
    }
    setSelectedPair(normalized);
    setScope('pair');
    setPairSearch('');
    setAddPairOpen(false);
  };

  const handleImageFile = (file: File | null | undefined) => {
    if (!file || !file.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setSnapshotUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i += 1) {
      if (items[i].type.startsWith('image/')) {
        const file = items[i].getAsFile();
        if (file) {
          e.preventDefault();
          handleImageFile(file);
          return;
        }
      }
    }
  };

  const resetComposer = () => {
    setEditingId(null);
    setBodyText('');
    setTvLink('');
    setSnapshotUrl(null);
    setSaveError(null);
  };

  const captureChartImage = () => {
    if (selectedPair === symbol) {
      const captured = onCaptureSnapshot();
      if (captured) {
        setSnapshotUrl(captured);
        return;
      }
    }
    setCapturingSnapshot(true);
    void renderSymbolChartSnapshot(selectedPair, noteTfToInterval(noteTf) as BybitInterval)
      .then((img) => {
        if (img) setSnapshotUrl(img);
      })
      .finally(() => setCapturingSnapshot(false));
  };

  const submitNote = async () => {
    const trimmed = bodyText.trim();
    if (!trimmed && !snapshotUrl && !tvLink.trim()) return;

    const lines = trimmed.split('\n');
    const firstLine = (lines[0] || `${shortPairLabel(selectedPair)} ${noteTf} chart note`).trim();
    const restLines = lines.slice(1).join('\n').trim();
    const linkPart = tvLink.trim();
    const fullContent = [restLines, linkPart].filter(Boolean).join('\n');
    const titleWithBias = `[${bias.toUpperCase()}] ${firstLine.slice(0, 105)}`.slice(0, 120);

    setSaving(true);
    setSaveError(null);
    try {
      await onSaveNote({
        id: editingId ?? undefined,
        symbol: selectedPair,
        timeframe: noteTfToInterval(noteTf),
        title: titleWithBias,
        content: fullContent,
        snapshotDataUrl: snapshotUrl,
      });
      resetComposer();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Failed to save note');
    } finally {
      setSaving(false);
    }
  };

  const startEdit = (note: AnalysisNoteRecord) => {
    const meta = parseNoteMeta(note);
    setEditingId(note.id);
    setSelectedPair(note.symbol);
    setBias(meta.bias ?? 'Neutral');
    const tfLabel = INTERVAL_LABELS[note.timeframe as BybitInterval];
    if (tfLabel && (NOTE_TIMEFRAMES as readonly string[]).includes(tfLabel)) {
      setNoteTf(tfLabel as NoteTf);
    }
    setBodyText([meta.cleanTitle, meta.cleanBody].filter(Boolean).join('\n'));
    setTvLink(meta.tvLink ?? '');
    setSnapshotUrl(note.snapshotDataUrl);
    setViewMode('feed');
    setComposerOpen(true);
    requestAnimationFrame(() => composerTextareaRef.current?.focus());
  };

  const filteredNotes = useMemo(() => {
    const q = notesSearch.trim().toLowerCase();
    const list = notes.filter((n) => {
      if (scope === 'pair' && n.symbol !== selectedPair) return false;
      if (feedFilter === 'pinned' && !pinnedIds.includes(n.id)) return false;
      if (feedFilter === 'Bullish' || feedFilter === 'Bearish') {
        const meta = parseNoteMeta(n);
        if (meta.bias !== feedFilter) return false;
      }
      if (!q) return true;
      return (
        n.symbol.toLowerCase().includes(q) ||
        n.title.toLowerCase().includes(q) ||
        n.content.toLowerCase().includes(q)
      );
    });
    return [...list].sort((a, b) => {
      const ap = pinnedIds.includes(a.id) ? 1 : 0;
      const bp = pinnedIds.includes(b.id) ? 1 : 0;
      if (ap !== bp) return bp - ap;
      return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
    });
  }, [notes, scope, selectedPair, feedFilter, notesSearch, pinnedIds]);

  const baseName = shortPairLabel(selectedPair);

  return (
    <div className="flex-1 flex flex-col min-h-0 min-w-0 bg-background text-foreground overflow-hidden">
      {/* ==================== COMPACT STICKY HEADER ==================== */}
      <div className="px-3 pt-2.5 pb-2 border-b border-border bg-card/85 shrink-0 space-y-2">
        {/* Top Row: Title + Count + Primary Actions */}
        <div className="flex items-center justify-between gap-2 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <FileText className="size-4 text-[var(--chart-1)] shrink-0" aria-hidden="true" />
            <h2 className="text-sm font-semibold tracking-tight text-foreground truncate">
              Notes
            </h2>
            <span className="text-[11px] font-mono-tabular text-muted-foreground shrink-0">
              {filteredNotes.length}
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {!user && (
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={onOpenAuth}
                className="h-7 px-2 text-[11px] font-medium text-muted-foreground hover:text-foreground"
              >
                Cloud Sync
              </Button>
            )}
            <Button
              type="button"
              size="xs"
              variant={composerOpen && viewMode === 'feed' ? 'secondary' : 'default'}
              onClick={() => {
                setViewMode('feed');
                setComposerOpen((v) => {
                  const next = !v;
                  if (next) requestAnimationFrame(() => composerTextareaRef.current?.focus());
                  return next;
                });
              }}
              className="h-7 px-2.5 text-[11px] font-semibold"
            >
              {composerOpen && viewMode === 'feed' ? (
                <>
                  <ChevronUp className="size-3.5" aria-hidden="true" />
                  <span>Hide Form</span>
                </>
              ) : (
                <>
                  <Plus className="size-3.5" aria-hidden="true" />
                  <span>New Note</span>
                </>
              )}
            </Button>
          </div>
        </div>

        {/* Mode Switcher + Scope Bar */}
        <div className="flex items-center gap-1.5 min-w-0">
          <div
            role="tablist"
            aria-label="Notes view mode"
            className="flex-1 grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-background/80 border border-border min-w-0"
          >
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'feed'}
              onClick={() => setViewMode('feed')}
              className={`h-7 px-2 rounded-md text-[11px] font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                viewMode === 'feed'
                  ? 'bg-primary text-primary-foreground shadow-2xs'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <FileText className="size-3 shrink-0" aria-hidden="true" />
              <span className="truncate">Notes Feed</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'analytics'}
              onClick={() => setViewMode('analytics')}
              className={`h-7 px-2 rounded-md text-[11px] font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                viewMode === 'analytics'
                  ? 'bg-primary text-primary-foreground shadow-2xs'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <BarChart3 className="size-3 shrink-0" aria-hidden="true" />
              <span className="truncate">Trade Analytics</span>
            </button>
          </div>

          {viewMode === 'feed' && (
            <div
              role="group"
              aria-label="Notes pair scope"
              className="grid grid-cols-2 gap-0.5 p-0.5 rounded-lg bg-background/80 border border-border shrink-0"
            >
              <button
                type="button"
                onClick={() => setScope('pair')}
                className={`h-7 px-2 rounded-md text-[10.5px] font-semibold transition-colors cursor-pointer ${
                  scope === 'pair'
                    ? 'bg-accent text-foreground'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {baseName}
              </button>
              <button
                type="button"
                onClick={() => setScope('all')}
                className={`h-7 px-2 rounded-md text-[10.5px] font-semibold transition-colors cursor-pointer ${
                  scope === 'all'
                    ? 'bg-accent text-foreground'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                All
              </button>
            </div>
          )}
        </div>

        {/* Horizontal Pair Selector Strip + Inline Add Pair */}
        {viewMode === 'feed' && (
          <div className="space-y-1.5">
            <div className="flex items-center gap-1 overflow-x-auto no-scrollbar pb-0.5">
              {pairRail.map((pair) => {
                const active = scope === 'pair' && pair === selectedPair;
                const count = pairCounts.get(pair) ?? 0;
                return (
                  <button
                    key={pair}
                    type="button"
                    onClick={() => {
                      setSelectedPair(pair);
                      setScope('pair');
                    }}
                    className={`h-7 px-2 rounded-md border text-[11px] font-mono-tabular font-semibold inline-flex items-center gap-1 shrink-0 transition-colors cursor-pointer ${
                      active
                        ? 'bg-primary/20 border-[var(--chart-2)] text-[var(--chart-1)]'
                        : 'bg-background/60 border-border text-muted-foreground hover:text-foreground hover:border-[var(--chart-2)]/40'
                    }`}
                  >
                    <span>{shortPairLabel(pair)}</span>
                    {count > 0 && (
                      <span className="text-[10px] opacity-75">{count}</span>
                    )}
                  </button>
                );
              })}

              <button
                type="button"
                onClick={() => {
                  setAddPairOpen((v) => {
                    const next = !v;
                    if (next) requestAnimationFrame(() => addPairInputRef.current?.focus());
                    return next;
                  });
                }}
                aria-expanded={addPairOpen}
                aria-label="Add note pair"
                title="Add custom pair"
                className={`h-7 px-2 rounded-md border border-dashed text-[11px] font-medium inline-flex items-center gap-1 shrink-0 transition-colors cursor-pointer ${
                  addPairOpen
                    ? 'border-[var(--chart-2)] text-[var(--chart-1)] bg-primary/10'
                    : 'border-border text-muted-foreground hover:text-foreground'
                }`}
              >
                <Plus className="size-3" aria-hidden="true" />
                <span>Pair</span>
              </button>
            </div>

            {addPairOpen && (
              <div className="flex items-center gap-1.5">
                <Input
                  ref={addPairInputRef}
                  type="text"
                  value={pairSearch}
                  onChange={(e) => setPairSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      commitAddPair();
                    } else if (e.key === 'Escape') {
                      setAddPairOpen(false);
                      setPairSearch('');
                    }
                  }}
                  placeholder="Type coin symbol (e.g. SUI, ARB)..."
                  aria-label="Find or add pair"
                  className="h-8 text-xs bg-background/80 flex-1"
                />
                <Button
                  type="button"
                  size="xs"
                  onClick={commitAddPair}
                  className="h-8 px-2.5 text-[11px] font-semibold shrink-0"
                >
                  Add
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  onClick={() => {
                    setAddPairOpen(false);
                    setPairSearch('');
                  }}
                  aria-label="Close add pair"
                  className="h-8 w-8 shrink-0"
                >
                  <X className="size-3.5" aria-hidden="true" />
                </Button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* ==================== SCROLLABLE CONTENT AREA ==================== */}
      <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain p-3 space-y-3">
        {viewMode === 'analytics' ? (
          /* ---------- TRADE ANALYTICS VIEW ---------- */
          <div className="space-y-3 pb-4">
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-lg bg-card/85 border border-border p-3 space-y-0.5">
                <div className="text-[11px] font-medium text-muted-foreground">Total Trades</div>
                <div className="text-lg font-bold font-mono-tabular text-foreground">
                  {journalMetrics.totalTrades}
                </div>
              </div>
              <div className="rounded-lg bg-card/85 border border-border p-3 space-y-0.5">
                <div className="text-[11px] font-medium text-muted-foreground">Win Rate</div>
                <div className="text-lg font-bold font-mono-tabular text-emerald-400">
                  {journalMetrics.winRate.toFixed(1)}%
                </div>
              </div>
              <div className="rounded-lg bg-card/85 border border-border p-3 space-y-0.5">
                <div className="text-[11px] font-medium text-muted-foreground">Net Realized PnL</div>
                <div
                  className={`text-lg font-bold font-mono-tabular ${
                    journalMetrics.totalPnl >= 0 ? 'text-emerald-400' : 'text-destructive'
                  }`}
                >
                  {journalMetrics.totalPnl >= 0 ? '+' : ''}${journalMetrics.totalPnl.toFixed(2)}
                </div>
              </div>
              <div className="rounded-lg bg-card/85 border border-border p-3 space-y-0.5">
                <div className="text-[11px] font-medium text-muted-foreground">Profit Factor</div>
                <div className="text-lg font-bold font-mono-tabular text-[var(--chart-1)]">
                  {journalMetrics.profitFactor.toFixed(2)}
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-foreground">Strategy Setup Breakdown</h3>
              {journalMetrics.setupStats.length === 0 ? (
                <div className="text-xs text-muted-foreground p-3.5 rounded-lg bg-card/50 border border-dashed border-border">
                  No automated trade setups logged yet. Closed Bybit trades appear here to build journal analytics.
                </div>
              ) : (
                <div className="rounded-lg bg-card/85 border border-border divide-y divide-border overflow-hidden">
                  {journalMetrics.setupStats.map((st) => (
                    <div key={st.name} className="flex items-center justify-between px-3 py-2.5 text-xs">
                      <div className="min-w-0">
                        <div className="font-semibold text-foreground truncate">{st.name}</div>
                        <div className="text-[11px] font-mono-tabular text-muted-foreground">
                          {st.trades} trades · {st.wins} wins
                        </div>
                      </div>
                      <div className="text-right font-mono-tabular shrink-0">
                        <div
                          className={`font-semibold ${
                            st.pnl >= 0 ? 'text-emerald-400' : 'text-destructive'
                          }`}
                        >
                          {st.pnl >= 0 ? '+' : ''}${st.pnl.toFixed(2)}
                        </div>
                        <div className="text-[10.5px] text-muted-foreground">
                          {st.winRate.toFixed(0)}% win rate
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-foreground">Trading Session Breakdown</h3>
              {journalMetrics.sessionStats.length === 0 ? (
                <div className="text-xs text-muted-foreground p-3.5 rounded-lg bg-card/50 border border-dashed border-border">
                  No session trade data available yet.
                </div>
              ) : (
                <div className="rounded-lg bg-card/85 border border-border divide-y divide-border overflow-hidden">
                  {journalMetrics.sessionStats.map((ss) => (
                    <div key={ss.name} className="flex items-center justify-between px-3 py-2.5 text-xs">
                      <div className="min-w-0">
                        <div className="font-semibold text-foreground truncate">{ss.name} Session</div>
                        <div className="text-[11px] font-mono-tabular text-muted-foreground">
                          {ss.trades} trades
                        </div>
                      </div>
                      <div className="text-right font-mono-tabular shrink-0">
                        <div
                          className={`font-semibold ${
                            ss.pnl >= 0 ? 'text-emerald-400' : 'text-destructive'
                          }`}
                        >
                          {ss.pnl >= 0 ? '+' : ''}${ss.pnl.toFixed(2)}
                        </div>
                        <div className="text-[10.5px] text-muted-foreground">
                          {ss.winRate.toFixed(0)}% win rate
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : (
          /* ---------- NOTES FEED VIEW ---------- */
          <>
            {/* Collapsible Quick Analysis Composer */}
            {composerOpen ? (
              <section
                aria-label="Quick note composer"
                className="rounded-xl bg-card/85 border border-border p-3 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-xs font-semibold text-[var(--chart-1)] truncate">
                      {editingId ? `Editing · ${baseName}` : `Quick Note · ${baseName}`}
                    </span>
                    {onSelectSymbol && selectedPair !== symbol && (
                      <button
                        type="button"
                        onClick={() => onSelectSymbol(selectedPair)}
                        className="text-[10.5px] text-muted-foreground hover:text-foreground underline cursor-pointer shrink-0"
                      >
                        Load chart
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="hidden sm:inline text-[10px] font-mono-tabular text-muted-foreground">
                      Ctrl+Enter
                    </span>
                    <button
                      type="button"
                      onClick={() => setComposerOpen(false)}
                      aria-label="Collapse composer"
                      className="text-muted-foreground hover:text-foreground cursor-pointer p-0.5"
                    >
                      <ChevronUp className="size-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                <Textarea
                  ref={composerTextareaRef}
                  rows={3}
                  value={bodyText}
                  onChange={(e) => setBodyText(e.target.value)}
                  onPaste={handlePaste}
                  onKeyDown={(e) => {
                    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                      e.preventDefault();
                      void submitNote();
                    }
                  }}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    const file = e.dataTransfer.files?.[0];
                    if (file) handleImageFile(file);
                  }}
                  placeholder={`Write ${baseName} analysis or paste chart screenshot...`}
                  aria-label={`Quick analysis for ${baseName}`}
                  className="text-xs min-h-[76px] bg-background/70"
                />

                {/* Timeframe Selector */}
                <div className="grid grid-cols-5 gap-1 p-0.5 rounded-lg bg-background/75 border border-border">
                  {NOTE_TIMEFRAMES.map((tf) => {
                    const active = noteTf === tf;
                    return (
                      <button
                        key={tf}
                        type="button"
                        onClick={() => setNoteTf(tf)}
                        className={`h-7 rounded-md text-[11px] font-mono-tabular font-semibold transition-colors cursor-pointer ${
                          active
                            ? 'bg-primary text-primary-foreground shadow-2xs'
                            : 'text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        {tf}
                      </button>
                    );
                  })}
                </div>

                {/* Directional Bias Selector */}
                <div className="grid grid-cols-3 gap-1.5">
                  {(['Bullish', 'Bearish', 'Neutral'] as const).map((b) => {
                    const active = bias === b;
                    return (
                      <button
                        key={b}
                        type="button"
                        onClick={() => setBias(b)}
                        className={`h-8 rounded-lg border text-xs font-semibold inline-flex items-center justify-center gap-1 transition-colors cursor-pointer ${
                          active && b === 'Bullish'
                            ? 'bg-emerald-500/15 border-emerald-500/60 text-emerald-400'
                            : active && b === 'Bearish'
                              ? 'bg-destructive/15 border-destructive/60 text-destructive'
                              : active
                                ? 'bg-accent border-[var(--chart-2)]/50 text-foreground'
                                : 'bg-background/50 border-border text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        {b === 'Bullish' && <TrendingUp className="size-3.5" aria-hidden="true" />}
                        {b === 'Bearish' && <TrendingDown className="size-3.5" aria-hidden="true" />}
                        <span>{b}</span>
                      </button>
                    );
                  })}
                </div>

                {/* Attachments & TradingView Link */}
                <div className="flex items-center gap-1.5">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => handleImageFile(e.target.files?.[0])}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={() => fileInputRef.current?.click()}
                    title="Upload chart screenshot"
                    className="h-8 px-2.5 text-[11px] shrink-0 border-dashed"
                  >
                    <ImagePlus className="size-3.5 text-[var(--chart-1)]" aria-hidden="true" />
                    <span>Upload</span>
                  </Button>

                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    disabled={capturingSnapshot}
                    onClick={captureChartImage}
                    title={`Capture ${baseName} chart snapshot`}
                    aria-label={`Capture ${baseName} chart snapshot`}
                    className="h-8 px-2.5 text-[11px] shrink-0"
                  >
                    {capturingSnapshot ? (
                      <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Camera className="size-3.5 text-[var(--chart-1)]" aria-hidden="true" />
                    )}
                    <span>Snap</span>
                  </Button>

                  <Input
                    type="url"
                    value={tvLink}
                    onChange={(e) => setTvLink(e.target.value)}
                    placeholder="TradingView /x/ link..."
                    aria-label="TradingView snapshot link"
                    className="flex-1 min-w-0 h-8 text-[11px] bg-background/70"
                  />
                </div>

                {snapshotUrl && (
                  <div className="relative rounded-lg overflow-hidden border border-border bg-muted">
                    <AspectRatio ratio={16 / 9}>
                      <img
                        src={snapshotUrl}
                        alt="Attached chart snapshot"
                        className="size-full object-cover"
                      />
                    </AspectRatio>
                    <Button
                      type="button"
                      variant="secondary"
                      size="icon-xs"
                      onClick={() => setSnapshotUrl(null)}
                      aria-label="Remove attached snapshot"
                      className="absolute top-1.5 right-1.5"
                    >
                      <X className="size-3" aria-hidden="true" />
                    </Button>
                  </div>
                )}

                {saveError && <p className="text-[11px] text-destructive">{saveError}</p>}

                <div className="flex items-center justify-end gap-2 pt-0.5">
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={resetComposer}
                    className="h-8 px-3 text-xs"
                  >
                    Clear
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    disabled={saving || (!bodyText.trim() && !snapshotUrl && !tvLink.trim())}
                    onClick={() => void submitNote()}
                    className="h-8 px-4 text-xs font-semibold"
                  >
                    {saving ? 'Saving...' : editingId ? 'Update Note' : 'Save Note'}
                  </Button>
                </div>
              </section>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setComposerOpen(true);
                  requestAnimationFrame(() => composerTextareaRef.current?.focus());
                }}
                className="w-full px-3 py-2 rounded-xl border border-dashed border-border bg-card/50 hover:border-[var(--chart-2)]/60 flex items-center justify-between gap-2 text-xs text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
              >
                <span>Write quick note for {baseName}...</span>
                <ChevronDown className="size-3.5 shrink-0" aria-hidden="true" />
              </button>
            )}

            {/* Search & Feed Filter Strip */}
            <div className="space-y-1.5">
              <div className="relative">
                <Search
                  className="size-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <Input
                  type="text"
                  value={notesSearch}
                  onChange={(e) => setNotesSearch(e.target.value)}
                  placeholder="Search saved notes..."
                  aria-label="Search notes"
                  className="w-full h-8 pl-8 pr-7 text-xs bg-card/70"
                />
                {notesSearch && (
                  <button
                    type="button"
                    onClick={() => setNotesSearch('')}
                    aria-label="Clear notes search"
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                  >
                    <X className="size-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>

              <div className="grid grid-cols-4 gap-1 p-0.5 rounded-lg bg-card/80 border border-border">
                {(
                  [
                    { id: 'all', label: 'All' },
                    { id: 'pinned', label: 'Pinned' },
                    { id: 'Bullish', label: 'Bull' },
                    { id: 'Bearish', label: 'Bear' },
                  ] as const
                ).map((f) => {
                  const active = feedFilter === f.id;
                  return (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setFeedFilter(f.id)}
                      className={`h-6 rounded text-[10.5px] font-medium transition-colors cursor-pointer ${
                        active
                          ? 'bg-accent text-foreground'
                          : 'text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {f.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Saved Notes Feed */}
            {filteredNotes.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border bg-card/40 px-4 py-8 text-center space-y-2">
                <FileText className="size-5 text-muted-foreground mx-auto opacity-75" aria-hidden="true" />
                <div className="text-xs font-semibold text-foreground">No notes yet</div>
                <p className="text-[11px] text-muted-foreground">
                  {notesSearch || feedFilter !== 'all'
                    ? 'No notes match your current search or filter.'
                    : `No notes for ${scope === 'pair' ? baseName : 'any pair'} yet.`}
                </p>
                {(notesSearch || feedFilter !== 'all') && (
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={() => {
                      setNotesSearch('');
                      setFeedFilter('all');
                    }}
                  >
                    Reset filters
                  </Button>
                )}
              </div>
            ) : (
              <div className="space-y-2 pb-4">
                {filteredNotes.map((note) => {
                  const meta = parseNoteMeta(note);
                  const isPinned = pinnedIds.includes(note.id);
                  const tfDisplay =
                    INTERVAL_LABELS[note.timeframe as BybitInterval] ?? note.timeframe;

                  return (
                    <article
                      key={note.id}
                      className={`rounded-xl border p-3 space-y-2 transition-colors ${
                        isPinned
                          ? 'bg-accent/35 border-[var(--chart-2)]/60'
                          : 'bg-card/85 border-border hover:border-[var(--chart-2)]/40'
                      }`}
                    >
                      {/* Unboxed Metadata + Actions Header */}
                      <div className="flex items-center justify-between gap-2 min-w-0">
                        <div className="flex items-center gap-1.5 text-[10.5px] font-mono-tabular min-w-0 truncate">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedPair(note.symbol);
                              setScope('pair');
                              onSelectSymbol?.(note.symbol);
                            }}
                            title={`Load ${note.symbol} chart`}
                            className="font-semibold text-[var(--chart-1)] hover:underline cursor-pointer shrink-0"
                          >
                            {note.symbol}
                          </button>
                          <span className="text-muted-foreground/50">·</span>
                          <span className="text-foreground/90 font-medium shrink-0">{tfDisplay}</span>
                          {meta.bias && (
                            <>
                              <span className="text-muted-foreground/50">·</span>
                              <span
                                className={`font-semibold shrink-0 ${
                                  meta.bias === 'Bullish'
                                    ? 'text-emerald-400'
                                    : meta.bias === 'Bearish'
                                      ? 'text-destructive'
                                      : 'text-muted-foreground'
                                }`}
                              >
                                {meta.bias}
                              </span>
                            </>
                          )}
                          <span className="text-muted-foreground/50">·</span>
                          <span className="text-muted-foreground truncate">
                            {formatNoteDate(note.updatedAt)}
                          </span>
                        </div>

                        <div className="inline-flex items-center gap-0.5 shrink-0">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            onClick={() => startEdit(note)}
                            title="Edit note"
                            aria-label="Edit note"
                            className="h-7 w-7 text-muted-foreground hover:text-foreground"
                          >
                            <Edit3 className="size-3.5" aria-hidden="true" />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            onClick={() => togglePin(note.id)}
                            title={isPinned ? 'Unpin note' : 'Pin note'}
                            aria-label={isPinned ? 'Unpin note' : 'Pin note'}
                            className={`h-7 w-7 ${
                              isPinned
                                ? 'text-[var(--chart-1)] bg-primary/15'
                                : 'text-muted-foreground hover:text-foreground'
                            }`}
                          >
                            <Pin className="size-3.5" aria-hidden="true" />
                          </Button>
                          {confirmDeleteId === note.id ? (
                            <Button
                              type="button"
                              variant="destructive"
                              size="xs"
                              onClick={() => {
                                setConfirmDeleteId(null);
                                void onDeleteNote(note.id);
                              }}
                              className="h-6 px-2 text-[10px] font-semibold"
                            >
                              Delete
                            </Button>
                          ) : (
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-xs"
                              onClick={() => setConfirmDeleteId(note.id)}
                              title="Delete note"
                              aria-label="Delete note"
                              className="h-7 w-7 text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                            >
                              <Trash2 className="size-3.5" aria-hidden="true" />
                            </Button>
                          )}
                        </div>
                      </div>

                      {/* Note Title & Body */}
                      <div className="space-y-1">
                        <h3 className="text-[13px] font-semibold text-foreground leading-snug break-words">
                          {meta.cleanTitle}
                        </h3>
                        {meta.cleanBody && (
                          <p className="text-xs text-muted-foreground whitespace-pre-wrap break-words leading-relaxed">
                            {meta.cleanBody}
                          </p>
                        )}
                      </div>

                      {/* External TradingView Link */}
                      {meta.tvLink && (
                        <a
                          href={meta.tvLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] text-[var(--chart-1)] hover:underline break-all"
                        >
                          <ExternalLink className="size-3 shrink-0" aria-hidden="true" />
                          <span className="truncate">{meta.tvLink}</span>
                        </a>
                      )}

                      {/* Chart Snapshot */}
                      {note.snapshotDataUrl && (
                        <button
                          type="button"
                          onClick={() => setLightboxUrl(note.snapshotDataUrl)}
                          className="group relative block w-full rounded-lg overflow-hidden border border-border cursor-pointer"
                        >
                          <AspectRatio ratio={16 / 9}>
                            <img
                              src={note.snapshotDataUrl}
                              alt={`Chart snapshot for ${note.symbol}`}
                              className="size-full object-cover group-hover:brightness-110 transition-all"
                            />
                          </AspectRatio>
                          <span className="absolute bottom-1.5 right-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded bg-background/85 border border-border text-[10px] font-medium text-foreground">
                            <Maximize2 className="size-2.5" aria-hidden="true" />
                            <span>View</span>
                          </span>
                        </button>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>

      {/* Fullscreen Snapshot Lightbox */}
      <Dialog
        open={Boolean(lightboxUrl)}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setLightboxUrl(null);
        }}
      >
        <DialogContent className="sm:max-w-4xl p-2 bg-card border-border">
          <DialogHeader className="sr-only">
            <DialogTitle>Chart snapshot preview</DialogTitle>
          </DialogHeader>
          {lightboxUrl && (
            <img
              src={lightboxUrl}
              alt="Full size chart snapshot"
              className="w-full max-h-[82vh] object-contain rounded-lg"
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
});
