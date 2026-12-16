import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Edit3,
  ExternalLink,
  FileText,
  ImagePlus,
  Maximize2,
  Pin,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { AnalysisNoteRecord, BybitInterval, UserProfile } from '../../shared/types';
import { renderSymbolChartSnapshot } from '../chart/tradeJournalSnapshot';
import { INTERVAL_LABELS } from '../lib/format';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { AspectRatio } from '@/components/ui/aspect-ratio';
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty';
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from '@/components/ui/input-group';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';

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
    const day = d.toLocaleDateString([], { day: '2-digit', month: 'short', year: 'numeric' });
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
  const [pairSearch, setPairSearch] = useState('');
  const [notesSearch, setNotesSearch] = useState('');

  const journalMetrics = useMemo(() => {
    const journalNotes = notes.filter((n) => n.title.includes('[Trade Journal]') || (n.content && n.content.includes('Realized PnL')));
    let totalTrades = journalNotes.length;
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

      const sessionMatch = note.content.match(/Session:\s*([A-Za-z0-9\s\/]+)(?=\||$)/i);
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

  const pairRail = useMemo(() => {
    const set = new Set<string>([
      ...DEFAULT_QUICK_PAIRS,
      symbol,
      selectedPair,
      ...customPairs,
      ...notes.map((n) => n.symbol),
    ]);
    const list = Array.from(set).filter(Boolean);
    const q = pairSearch.trim().toUpperCase();
    if (!q) return list;
    return list.filter((p) => p.includes(q));
  }, [symbol, selectedPair, customPairs, notes, pairSearch]);

  const handleAddOrFindPair = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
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
  };

  const filteredNotes = useMemo(() => {
    const q = notesSearch.trim().toLowerCase();
    const list = notes.filter((n) => {
      if (scope === 'pair' && n.symbol !== selectedPair) return false;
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
  }, [notes, scope, selectedPair, notesSearch, pinnedIds]);

  const baseName = shortPairLabel(selectedPair);

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-card text-card-foreground">
      <div className="px-3 pt-2.5 pb-2 border-b border-border bg-muted/20 shrink-0 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <FileText className="size-3.5 text-primary shrink-0" aria-hidden="true" />
            <h2 className="font-sentinel text-sm font-bold tracking-wider truncate">
              Notes
            </h2>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Badge variant="secondary" className="text-[10px] h-4 px-1.5 font-mono-tabular">
              {filteredNotes.length} {filteredNotes.length === 1 ? 'note' : 'notes'}
            </Badge>
            {!user && (
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={onOpenAuth}
                className="text-[10px] h-6"
              >
                Cloud Sync
              </Button>
            )}
          </div>
        </div>

        <div className="space-y-1.5">
          <InputGroup className="h-7">
            <InputGroupAddon align="inline-start">
              <Search className="size-3.5" />
            </InputGroupAddon>
            <InputGroupInput
              type="text"
              value={pairSearch}
              onChange={(e) => setPairSearch(e.target.value)}
              onKeyDown={handleAddOrFindPair}
              placeholder="Find or add pair (Enter)..."
              aria-label="Find or add pair"
              className="text-xs"
            />
          </InputGroup>
          <Input
            type="text"
            value={notesSearch}
            onChange={(e) => setNotesSearch(e.target.value)}
            placeholder="Search notes..."
            aria-label="Search notes"
            className="h-7 text-xs"
          />
        </div>

        <Tabs
          value={viewMode}
          onValueChange={(v) => setViewMode(v as 'feed' | 'analytics')}
        >
          <TabsList className="grid grid-cols-2 w-full h-7">
            <TabsTrigger value="feed" className="font-sentinel text-[10px] uppercase tracking-wider">
              Notes Feed
            </TabsTrigger>
            <TabsTrigger value="analytics" className="font-sentinel text-[10px] uppercase tracking-wider">
              Trade Analytics
            </TabsTrigger>
          </TabsList>
        </Tabs>

        <Tabs
          value={scope}
          onValueChange={(v) => setScope(v as 'pair' | 'all')}
        >
          <TabsList className="grid grid-cols-2 w-full h-7">
            <TabsTrigger value="pair" className="font-sentinel text-[10px] uppercase tracking-wider">
              This Pair
            </TabsTrigger>
            <TabsTrigger value="all" className="font-sentinel text-[10px] uppercase tracking-wider">
              All Pairs
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </div>

      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Left Vertical Pair Selector Rail */}
        <ScrollArea
          aria-label="Note pairs"
          className="w-[54px] shrink-0 border-r border-border bg-sidebar"
        >
          <div className="p-1.5 space-y-1.5">
            {pairRail.map((pair) => {
              const active = pair === selectedPair;
              const pairNoteCount = notes.filter((n) => n.symbol === pair).length;
              return (
                <Button
                  key={pair}
                  type="button"
                  size="xs"
                  variant={active ? 'default' : 'outline'}
                  onClick={() => {
                    setSelectedPair(pair);
                    setScope('pair');
                  }}
                  title={`${pair} (${pairNoteCount} notes)`}
                  className="w-full h-8 px-1 font-mono-tabular text-[10px] font-bold flex-col gap-0.5"
                >
                  <span className="truncate max-w-full">{shortPairLabel(pair).slice(0, 5)}</span>
                  {pairNoteCount > 0 && (
                    <span
                      className={`size-1 rounded-full ${
                        active ? 'bg-primary-foreground' : 'bg-primary'
                      }`}
                    />
                  )}
                </Button>
              );
            })}
          </div>
        </ScrollArea>

        {/* Right Scrollable Composer + Saved Notes Feed */}
        <ScrollArea className="flex-1 min-w-0">
          <div className="p-2.5 space-y-3">
            <Card size="sm" className="gap-2 py-2.5">
              <CardContent className="px-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-primary truncate">
                    {editingId ? `Editing · ${baseName}` : `Quick analysis · ${baseName}`}
                  </span>
                  <span className="text-[10px] font-mono-tabular text-muted-foreground shrink-0">
                    Ctrl + Enter
                  </span>
                </div>

                <Textarea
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
                  className="text-xs min-h-[68px]"
                />

                <ToggleGroup
                  value={[noteTf]}
                  onValueChange={(vals) => {
                    const next = vals[vals.length - 1] as NoteTf | undefined;
                    if (next) setNoteTf(next);
                  }}
                  variant="outline"
                  size="sm"
                  className="w-full"
                >
                  {NOTE_TIMEFRAMES.map((tf) => (
                    <ToggleGroupItem key={tf} value={tf} className="flex-1 text-[10px] font-mono-tabular h-6">
                      {tf}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>

                <div className="grid grid-cols-3 gap-1">
                  {(['Bullish', 'Bearish', 'Neutral'] as const).map((b) => {
                    const active = bias === b;
                    return (
                      <Button
                        key={b}
                        type="button"
                        size="xs"
                        variant={active ? 'default' : 'outline'}
                        onClick={() => setBias(b)}
                        className={`h-7 text-[11px] ${
                          active && b === 'Bullish'
                            ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                            : active && b === 'Bearish'
                              ? 'bg-destructive hover:bg-destructive/90 text-white'
                              : ''
                        }`}
                      >
                        {b}
                      </Button>
                    );
                  })}
                </div>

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
                    className="h-7 text-[10.5px] shrink-0 border-dashed"
                  >
                    <ImagePlus className="size-3.5" aria-hidden="true" />
                    <span>Snapshot</span>
                  </Button>

                  <Button
                    type="button"
                    variant="outline"
                    size="icon-xs"
                    disabled={capturingSnapshot}
                    onClick={() => {
                      if (selectedPair === symbol) {
                        const captured = onCaptureSnapshot();
                        if (captured) {
                          setSnapshotUrl(captured);
                          return;
                        }
                      }
                      setCapturingSnapshot(true);
                      void renderSymbolChartSnapshot(
                        selectedPair,
                        noteTfToInterval(noteTf) as BybitInterval
                      )
                        .then((img) => {
                          if (img) setSnapshotUrl(img);
                        })
                        .finally(() => setCapturingSnapshot(false));
                    }}
                    title={`Capture ${shortPairLabel(selectedPair)} chart snapshot`}
                    aria-label={`Capture ${shortPairLabel(selectedPair)} chart snapshot`}
                    className="size-7 shrink-0"
                  >
                    <Camera className="size-3.5" aria-hidden="true" />
                  </Button>

                  <Input
                    type="url"
                    value={tvLink}
                    onChange={(e) => setTvLink(e.target.value)}
                    placeholder="TradingView /x/"
                    aria-label="TradingView snapshot link"
                    className="flex-1 min-w-0 h-7 text-[10.5px]"
                  />
                </div>

                {snapshotUrl && (
                  <div className="relative rounded-md overflow-hidden border border-border bg-muted">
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

                {saveError && (
                  <p className="text-[11px] text-rose-400">{saveError}</p>
                )}

                <div className="flex items-center justify-end gap-1.5 pt-0.5">
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={resetComposer}
                    className="h-7"
                  >
                    Clear
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    disabled={saving || (!bodyText.trim() && !snapshotUrl && !tvLink.trim())}
                    onClick={() => void submitNote()}
                    className="h-7 px-3 font-sentinel text-[10.5px] uppercase tracking-wider"
                  >
                    {saving ? 'Saving...' : editingId ? 'Update Note' : 'Save Note'}
                  </Button>
                </div>
              </CardContent>
            </Card>

            {viewMode === 'analytics' ? (
              <div className="space-y-3 pb-6">
                <div className="grid grid-cols-2 gap-2">
                  <Card size="sm" className="p-3 bg-card border border-border">
                    <div className="text-[10px] font-sentinel text-muted-foreground uppercase tracking-wider">Total Trades</div>
                    <div className="text-lg font-bold font-mono-tabular text-foreground">{journalMetrics.totalTrades}</div>
                  </Card>
                  <Card size="sm" className="p-3 bg-card border border-border">
                    <div className="text-[10px] font-sentinel text-muted-foreground uppercase tracking-wider">Win Rate</div>
                    <div className="text-lg font-bold font-mono-tabular text-emerald-400">{journalMetrics.winRate.toFixed(1)}%</div>
                  </Card>
                  <Card size="sm" className="p-3 bg-card border border-border">
                    <div className="text-[10px] font-sentinel text-muted-foreground uppercase tracking-wider">Net Realized PnL</div>
                    <div className={`text-lg font-bold font-mono-tabular ${journalMetrics.totalPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {journalMetrics.totalPnl >= 0 ? '+' : ''}${journalMetrics.totalPnl.toFixed(2)}
                    </div>
                  </Card>
                  <Card size="sm" className="p-3 bg-card border border-border">
                    <div className="text-[10px] font-sentinel text-muted-foreground uppercase tracking-wider">Profit Factor</div>
                    <div className="text-lg font-bold font-mono-tabular text-primary">{journalMetrics.profitFactor.toFixed(2)}</div>
                  </Card>
                </div>

                <div className="space-y-2">
                  <h3 className="text-xs font-sentinel font-bold text-foreground uppercase tracking-wider">Strategy Setup Breakdown</h3>
                  {journalMetrics.setupStats.length === 0 ? (
                    <div className="text-xs text-muted-foreground p-3 bg-muted/30 rounded border border-border">No automated trade setups logged yet. Closed Bybit trades (bybit_1 / bybit_2) will appear here to build journal analytics.</div>
                  ) : (
                    journalMetrics.setupStats.map((st) => (
                      <div key={st.name} className="flex items-center justify-between p-2 rounded bg-muted/20 border border-border text-xs">
                        <div>
                          <div className="font-semibold text-foreground">{st.name}</div>
                          <div className="text-[10px] text-muted-foreground">{st.trades} trades · {st.wins} wins</div>
                        </div>
                        <div className="text-right">
                          <div className={`font-mono-tabular font-bold ${st.pnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                            {st.pnl >= 0 ? '+' : ''}${st.pnl.toFixed(2)}
                          </div>
                          <div className="font-mono-tabular text-[10px] text-muted-foreground">{st.winRate.toFixed(0)}% win rate</div>
                        </div>
                      </div>
                    ))
                  )}
                </div>

                <div className="space-y-2">
                  <h3 className="text-xs font-sentinel font-bold text-foreground uppercase tracking-wider">Trading Session Breakdown</h3>
                  {journalMetrics.sessionStats.length === 0 ? (
                    <div className="text-xs text-muted-foreground p-3 bg-muted/30 rounded border border-border">No session trade data available yet.</div>
                  ) : (
                    journalMetrics.sessionStats.map((ss) => (
                      <div key={ss.name} className="flex items-center justify-between p-2 rounded bg-muted/20 border border-border text-xs">
                        <div>
                          <div className="font-semibold text-foreground">{ss.name} Session</div>
                          <div className="text-[10px] text-muted-foreground">{ss.trades} trades</div>
                        </div>
                        <div className="text-right">
                          <div className={`font-mono-tabular font-bold ${ss.pnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                            {ss.pnl >= 0 ? '+' : ''}${ss.pnl.toFixed(2)}
                          </div>
                          <div className="font-mono-tabular text-[10px] text-muted-foreground">{ss.winRate.toFixed(0)}% win rate</div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            ) : filteredNotes.length === 0 ? (
              <Empty className="border border-dashed border-border p-4">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <FileText className="size-4" />
                  </EmptyMedia>
                  <EmptyTitle>No notes yet</EmptyTitle>
                  <EmptyDescription>
                    No notes for {scope === 'pair' ? baseName : 'any pair'} yet.
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              <div className="space-y-2">
                {filteredNotes.map((note) => {
                  const meta = parseNoteMeta(note);
                  const isPinned = pinnedIds.includes(note.id);
                  const tfDisplay =
                    INTERVAL_LABELS[note.timeframe as BybitInterval] ?? note.timeframe;

                  return (
                    <Card
                      key={note.id}
                      size="sm"
                      className={`py-2.5 gap-1.5 ${isPinned ? 'ring-primary/50 bg-accent/30' : ''}`}
                    >
                      <CardContent className="px-2.5 space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            {scope === 'all' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedPair(note.symbol);
                                  setScope('pair');
                                }}
                                className="inline-block mb-0.5 text-[10px] font-mono-tabular font-bold text-primary hover:underline cursor-pointer"
                              >
                                {note.symbol}
                              </button>
                            )}
                            <h3 className="text-xs font-semibold text-foreground leading-snug break-words">
                              {meta.cleanTitle}
                            </h3>
                          </div>

                          <div className="inline-flex items-center gap-0.5 shrink-0">
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-xs"
                              onClick={() => startEdit(note)}
                              title="Edit note"
                              aria-label="Edit note"
                            >
                              <Edit3 className="size-3.5" aria-hidden="true" />
                            </Button>
                            <Button
                              type="button"
                              variant={isPinned ? 'secondary' : 'ghost'}
                              size="icon-xs"
                              onClick={() => togglePin(note.id)}
                              title={isPinned ? 'Unpin note' : 'Pin note'}
                              aria-label={isPinned ? 'Unpin note' : 'Pin note'}
                              className={isPinned ? 'text-primary' : ''}
                            >
                              <Pin className="size-3.5" aria-hidden="true" />
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-xs"
                              onClick={() => void onDeleteNote(note.id)}
                              title="Delete note"
                              aria-label="Delete note"
                              className="hover:text-destructive"
                            >
                              <Trash2 className="size-3.5" aria-hidden="true" />
                            </Button>
                          </div>
                        </div>

                        {meta.cleanBody && (
                          <p className="text-[11px] text-muted-foreground whitespace-pre-wrap break-words leading-relaxed">
                            {meta.cleanBody}
                          </p>
                        )}

                        <div className="flex items-center gap-1.5">
                          <Badge variant="outline" className="text-[10px] h-4 px-1.5 font-mono-tabular">
                            {tfDisplay}
                          </Badge>
                          {meta.bias && (
                            <Badge
                              variant={
                                meta.bias === 'Bullish'
                                  ? 'secondary'
                                  : meta.bias === 'Bearish'
                                    ? 'destructive'
                                    : 'outline'
                              }
                              className={`text-[10px] h-4 px-1.5 ${
                                meta.bias === 'Bullish' ? 'text-emerald-500' : ''
                              }`}
                            >
                              {meta.bias}
                            </Badge>
                          )}
                        </div>

                        {meta.tvLink && (
                          <a
                            href={meta.tvLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[10.5px] text-primary hover:underline break-all"
                          >
                            <ExternalLink className="size-3 shrink-0" aria-hidden="true" />
                            <span className="truncate">{meta.tvLink}</span>
                          </a>
                        )}

                        {note.snapshotDataUrl && (
                          <button
                            type="button"
                            onClick={() => setLightboxUrl(note.snapshotDataUrl)}
                            className="group relative block w-full rounded-md overflow-hidden border border-border cursor-pointer"
                          >
                            <AspectRatio ratio={16 / 9}>
                              <img
                                src={note.snapshotDataUrl}
                                alt={`Chart snapshot for ${note.symbol}`}
                                className="size-full object-cover group-hover:brightness-110 transition-all"
                              />
                            </AspectRatio>
                            <Badge
                              variant="secondary"
                              className="absolute bottom-1.5 right-1.5 text-[10px] gap-1"
                            >
                              <Maximize2 className="size-2.5" aria-hidden="true" />
                              View
                            </Badge>
                          </button>
                        )}

                        <div className="text-right font-mono-tabular text-[9.5px] text-muted-foreground pt-0.5">
                          {formatNoteDate(note.updatedAt)}
                        </div>
                      </CardContent>
                    </Card>
                  );
                })}
              </div>
            )}
          </div>
        </ScrollArea>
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
