import { useEffect, useMemo, useRef, useState } from 'react';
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
import { INTERVAL_LABELS } from '../lib/format';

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

export function AnalysisNotesPanel({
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
  const [pairSearch, setPairSearch] = useState('');
  const [notesSearch, setNotesSearch] = useState('');

  const [editingId, setEditingId] = useState<string | null>(null);
  const [bodyText, setBodyText] = useState('');
  const [noteTf, setNoteTf] = useState<NoteTf>(() => intervalToNoteTf(interval));
  const [bias, setBias] = useState<NoteBias>('Bullish');
  const [tvLink, setTvLink] = useState('');
  const [snapshotUrl, setSnapshotUrl] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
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

  // Sync active chart symbol into selected pair unless user is actively editing another note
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
    setPairSearch('');
    onSelectSymbol?.(normalized);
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
    const titleWithBias = `[${bias.toUpperCase()}] ${firstLine.slice(0, 120)}`;

    setSaving(true);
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
    <div className="flex-1 flex flex-col min-h-0 bg-[#04060d] text-[#e6eefc]">
      {/* SMC Sentinel Notes Header (Image 1 Right Column style) */}
      <div className="px-3 pt-2.5 pb-2 border-b border-[rgba(110,150,215,0.2)] bg-[#090f1e]/90 shrink-0 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <FileText className="w-3.5 h-3.5 text-[#00e0ff] shrink-0" aria-hidden="true" />
            <h2 className="font-sentinel text-sm font-bold tracking-wider text-[#e6eefc] truncate">
              Notes
            </h2>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span className="text-[11px] font-mono-tabular text-[#93a7c8]">
              {filteredNotes.length} {filteredNotes.length === 1 ? 'note' : 'notes'}
            </span>
            {!user && (
              <button
                type="button"
                onClick={onOpenAuth}
                className="text-[10px] font-medium px-2 py-0.5 rounded bg-[#0c1326] border border-[rgba(0,224,255,0.35)] text-[#00e0ff] hover:bg-[#162442] cursor-pointer"
              >
                Cloud Sync
              </button>
            )}
          </div>
        </div>

        {/* Pair Finder + Notes Search */}
        <div className="space-y-1.5">
          <div className="relative">
            <Search
              className="w-3.5 h-3.5 text-[#64779a] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="text"
              value={pairSearch}
              onChange={(e) => setPairSearch(e.target.value)}
              onKeyDown={handleAddOrFindPair}
              placeholder="Find or add pair (Enter)..."
              aria-label="Find or add pair"
              className="w-full h-8 pl-8 pr-2.5 rounded-md bg-[#04060d] border border-[rgba(110,150,215,0.24)] text-[11px] text-[#e6eefc] placeholder:text-[#64779a] focus:outline-none focus:border-[#00e0ff]"
            />
          </div>
          <input
            type="text"
            value={notesSearch}
            onChange={(e) => setNotesSearch(e.target.value)}
            placeholder="Search notes..."
            aria-label="Search notes"
            className="w-full h-8 px-2.5 rounded-md bg-[#04060d] border border-[rgba(110,150,215,0.24)] text-[11px] text-[#e6eefc] placeholder:text-[#64779a] focus:outline-none focus:border-[#00e0ff]"
          />
        </div>

        {/* THIS PAIR | ALL PAIRS Segmented Toggle */}
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => setScope('pair')}
            className={`h-8 rounded-md font-sentinel text-[11px] font-bold tracking-wider uppercase transition-all cursor-pointer ${
              scope === 'pair'
                ? 'sentinel-grad-btn'
                : 'bg-[#04060d] border border-[rgba(110,150,215,0.24)] text-[#93a7c8] hover:text-[#e6eefc]'
            }`}
          >
            THIS PAIR
          </button>
          <button
            type="button"
            onClick={() => setScope('all')}
            className={`h-8 rounded-md font-sentinel text-[11px] font-bold tracking-wider uppercase transition-all cursor-pointer ${
              scope === 'all'
                ? 'sentinel-grad-btn'
                : 'bg-[#04060d] border border-[rgba(110,150,215,0.24)] text-[#93a7c8] hover:text-[#e6eefc]'
            }`}
          >
            ALL PAIRS
          </button>
        </div>
      </div>

      {/* Main Split Body: Left Pair Rail + Right Quick Analysis Composer & Cards */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Left Vertical Pair Selector Rail (BTC, ETH, SOL, BNB...) */}
        <div
          aria-label="Note pairs"
          className="w-[54px] shrink-0 border-r border-[rgba(110,150,215,0.18)] bg-[#060a15] overflow-y-auto p-1.5 space-y-1.5"
        >
          {pairRail.map((pair) => {
            const active = pair === selectedPair;
            const pairNoteCount = notes.filter((n) => n.symbol === pair).length;
            return (
              <button
                key={pair}
                type="button"
                onClick={() => {
                  setSelectedPair(pair);
                  setScope('pair');
                  onSelectSymbol?.(pair);
                }}
                title={`${pair} (${pairNoteCount} notes)`}
                className={`relative w-full min-h-[34px] px-1 py-1.5 rounded-md font-mono-tabular text-[10px] font-bold tracking-tight transition-all cursor-pointer flex flex-col items-center justify-center ${
                  active
                    ? 'sentinel-grad-btn'
                    : 'bg-[#0c1326] border border-[rgba(110,150,215,0.2)] text-[#93a7c8] hover:border-[#00e0ff]/50 hover:text-[#e6eefc]'
                }`}
              >
                <span className="truncate max-w-full">{shortPairLabel(pair).slice(0, 5)}</span>
                {pairNoteCount > 0 && (
                  <span
                    className={`w-1.5 h-1.5 rounded-full mt-0.5 ${
                      active ? 'bg-[#04060d]' : 'bg-[#00e0ff]'
                    }`}
                  />
                )}
              </button>
            );
          })}
        </div>

        {/* Right Scrollable Composer + Saved Notes Feed */}
        <div className="flex-1 min-w-0 overflow-y-auto p-2.5 space-y-3">
          {/* Quick Analysis Composer Card */}
          <div className="sentinel-card rounded-lg p-2.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-[#00e0ff] truncate">
                {editingId ? `Editing · ${baseName}` : `Quick analysis · ${baseName}`}
              </span>
              <span className="text-[10px] font-mono-tabular text-[#64779a] shrink-0">
                Ctrl + Enter
              </span>
            </div>

            <textarea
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
              className="w-full rounded-md bg-[#04060d] border border-[rgba(110,150,215,0.24)] px-2.5 py-2 text-xs text-[#e6eefc] placeholder:text-[#64779a] resize-y focus:outline-none focus:border-[#00e0ff]"
            />

            {/* Timeframe Chips */}
            <div className="flex flex-wrap items-center gap-1">
              {NOTE_TIMEFRAMES.map((tf) => {
                const active = noteTf === tf;
                return (
                  <button
                    key={tf}
                    type="button"
                    onClick={() => setNoteTf(tf)}
                    className={`min-h-[28px] px-2 rounded text-[10.5px] font-mono-tabular font-semibold border transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#00e0ff]/18 border-[#00e0ff] text-[#00e0ff]'
                        : 'bg-[#04060d] border-[rgba(110,150,215,0.22)] text-[#93a7c8] hover:text-[#e6eefc]'
                    }`}
                  >
                    {tf}
                  </button>
                );
              })}
            </div>

            {/* Bias Chips */}
            <div className="grid grid-cols-3 gap-1">
              {(['Bullish', 'Bearish', 'Neutral'] as const).map((b) => {
                const active = bias === b;
                const activeCls =
                  b === 'Bullish'
                    ? 'bg-[#00ff9d]/15 border-[#00ff9d]/70 text-[#00ff9d]'
                    : b === 'Bearish'
                      ? 'bg-[#ff4d6d]/15 border-[#ff4d6d]/70 text-[#ff4d6d]'
                      : 'bg-[#f5bf35]/15 border-[#f5bf35]/70 text-[#f5bf35]';
                return (
                  <button
                    key={b}
                    type="button"
                    onClick={() => setBias(b)}
                    className={`min-h-[30px] rounded text-[11px] font-medium border transition-colors cursor-pointer ${
                      active
                        ? activeCls
                        : 'bg-[#04060d] border-[rgba(110,150,215,0.22)] text-[#93a7c8] hover:text-[#e6eefc]'
                    }`}
                  >
                    {b}
                  </button>
                );
              })}
            </div>

            {/* Snapshot Upload + Live Chart Capture + TradingView /x/ link */}
            <div className="flex items-center gap-1.5">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => handleImageFile(e.target.files?.[0])}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                title="Upload chart screenshot"
                className="min-h-[32px] px-2 rounded-md border border-dashed border-[#00e0ff]/55 bg-[#00e0ff]/5 text-[#00e0ff] hover:bg-[#00e0ff]/12 text-[10.5px] font-medium inline-flex items-center gap-1 shrink-0 cursor-pointer"
              >
                <ImagePlus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Snapshot</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const captured = onCaptureSnapshot();
                  if (captured) setSnapshotUrl(captured);
                }}
                title="Capture live chart canvas"
                aria-label="Capture live chart canvas"
                className="min-h-[32px] px-2 rounded-md border border-[rgba(110,150,215,0.28)] bg-[#04060d] text-[#93a7c8] hover:text-[#00e0ff] hover:border-[#00e0ff]/60 inline-flex items-center justify-center shrink-0 cursor-pointer"
              >
                <Camera className="w-3.5 h-3.5" aria-hidden="true" />
              </button>

              <input
                type="url"
                value={tvLink}
                onChange={(e) => setTvLink(e.target.value)}
                placeholder="TradingView /x/"
                aria-label="TradingView snapshot link"
                className="flex-1 min-w-0 h-8 px-2 rounded-md bg-[#04060d] border border-[rgba(110,150,215,0.24)] text-[10.5px] text-[#e6eefc] placeholder:text-[#64779a] focus:outline-none focus:border-[#00e0ff]"
              />
            </div>

            {/* Attached Snapshot Preview */}
            {snapshotUrl && (
              <div className="relative rounded-md overflow-hidden border border-[#00e0ff]/35 bg-[#04060d]">
                <img
                  src={snapshotUrl}
                  alt="Attached chart snapshot"
                  className="w-full h-24 object-cover"
                />
                <button
                  type="button"
                  onClick={() => setSnapshotUrl(null)}
                  aria-label="Remove attached snapshot"
                  className="absolute top-1.5 right-1.5 p-1 rounded bg-[#04060d]/85 text-[#e6eefc] hover:text-[#ff4d6d] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            )}

            {/* Clear & SAVE NOTE Footer */}
            <div className="flex items-center justify-end gap-1.5 pt-0.5">
              <button
                type="button"
                onClick={resetComposer}
                className="min-h-[32px] px-2.5 rounded-md bg-[#04060d] border border-[rgba(110,150,215,0.24)] text-[11px] text-[#93a7c8] hover:text-[#e6eefc] cursor-pointer"
              >
                Clear
              </button>
              <button
                type="button"
                disabled={saving || (!bodyText.trim() && !snapshotUrl && !tvLink.trim())}
                onClick={() => void submitNote()}
                className="min-h-[32px] px-3.5 rounded-md sentinel-grad-btn font-sentinel text-[11px] font-bold tracking-wider uppercase disabled:opacity-40 cursor-pointer"
              >
                {saving ? 'Saving...' : editingId ? 'UPDATE NOTE' : 'SAVE NOTE'}
              </button>
            </div>
          </div>

          {/* Saved Notes List */}
          {filteredNotes.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[rgba(110,150,215,0.24)] bg-[#090f1e]/50 px-3 py-6 text-center text-[11px] text-[#64779a]">
              No notes for {scope === 'pair' ? baseName : 'any pair'} yet.
            </div>
          ) : (
            <div className="space-y-2">
              {filteredNotes.map((note) => {
                const meta = parseNoteMeta(note);
                const isPinned = pinnedIds.includes(note.id);
                const tfDisplay =
                  INTERVAL_LABELS[note.timeframe as BybitInterval] ?? note.timeframe;
                const biasColor =
                  meta.bias === 'Bullish'
                    ? 'text-[#00ff9d]'
                    : meta.bias === 'Bearish'
                      ? 'text-[#ff4d6d]'
                      : 'text-[#f5bf35]';

                return (
                  <article
                    key={note.id}
                    className={`rounded-lg p-2.5 space-y-1.5 transition-colors ${
                      isPinned
                        ? 'bg-[#0c1326] border border-[#f5bf35]/55 shadow-[0_0_12px_rgba(245,191,53,0.1)]'
                        : 'bg-[#090f1e] border border-[rgba(110,150,215,0.22)] hover:border-[rgba(0,224,255,0.35)]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        {scope === 'all' && (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedPair(note.symbol);
                              onSelectSymbol?.(note.symbol);
                            }}
                            className="inline-block mb-0.5 text-[10px] font-mono-tabular font-bold text-[#00e0ff] hover:underline cursor-pointer"
                          >
                            {note.symbol}
                          </button>
                        )}
                        <h3 className="text-xs font-semibold text-[#e6eefc] leading-snug break-words">
                          {meta.cleanTitle}
                        </h3>
                      </div>

                      <div className="inline-flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => startEdit(note)}
                          title="Edit note"
                          aria-label="Edit note"
                          className="w-7 h-7 inline-flex items-center justify-center rounded border border-[rgba(110,150,215,0.22)] bg-[#04060d] text-[#93a7c8] hover:text-[#00e0ff] hover:border-[#00e0ff]/60 cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => togglePin(note.id)}
                          title={isPinned ? 'Unpin note' : 'Pin note'}
                          aria-label={isPinned ? 'Unpin note' : 'Pin note'}
                          className={`w-7 h-7 inline-flex items-center justify-center rounded border bg-[#04060d] cursor-pointer ${
                            isPinned
                              ? 'border-[#f5bf35]/70 text-[#f5bf35]'
                              : 'border-[rgba(110,150,215,0.22)] text-[#93a7c8] hover:text-[#f5bf35]'
                          }`}
                        >
                          <Pin className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void onDeleteNote(note.id)}
                          title="Delete note"
                          aria-label="Delete note"
                          className="w-7 h-7 inline-flex items-center justify-center rounded border border-[rgba(110,150,215,0.22)] bg-[#04060d] text-[#93a7c8] hover:text-[#ff4d6d] hover:border-[#ff4d6d]/60 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>

                    {meta.cleanBody && (
                      <p className="text-[11px] text-[#93a7c8] whitespace-pre-wrap break-words leading-relaxed">
                        {meta.cleanBody}
                      </p>
                    )}

                    <div className="flex items-center gap-2 text-[10.5px] font-mono-tabular">
                      <span className="text-[#93a7c8] font-semibold">{tfDisplay}</span>
                      {meta.bias && <span className={`font-semibold ${biasColor}`}>{meta.bias}</span>}
                    </div>

                    {meta.tvLink && (
                      <a
                        href={meta.tvLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[10.5px] text-[#00e0ff] hover:underline break-all"
                      >
                        <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
                        <span className="truncate">{meta.tvLink}</span>
                      </a>
                    )}

                    {note.snapshotDataUrl && (
                      <button
                        type="button"
                        onClick={() => setLightboxUrl(note.snapshotDataUrl)}
                        className="group relative block w-full rounded-md overflow-hidden border border-[rgba(110,150,215,0.26)] cursor-pointer"
                      >
                        <img
                          src={note.snapshotDataUrl}
                          alt={`Chart snapshot for ${note.symbol}`}
                          className="w-full h-24 object-cover group-hover:brightness-110 transition-all"
                        />
                        <span className="absolute bottom-1.5 right-1.5 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#04060d]/85 text-[10px] text-[#e6eefc]">
                          <Maximize2 className="w-2.5 h-2.5" aria-hidden="true" />
                          View
                        </span>
                      </button>
                    )}

                    <div className="text-right font-mono-tabular text-[9.5px] text-[#64779a] pt-0.5">
                      {formatNoteDate(note.updatedAt)}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Fullscreen Snapshot Lightbox */}
      {lightboxUrl && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Chart snapshot preview"
          onClick={() => setLightboxUrl(null)}
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-4xl max-h-[90vh] rounded-xl overflow-hidden border border-[rgba(0,224,255,0.4)] bg-[#04060d] shadow-2xl"
          >
            <button
              type="button"
              onClick={() => setLightboxUrl(null)}
              aria-label="Close snapshot preview"
              className="absolute top-3 right-3 z-10 w-8 h-8 rounded-full bg-[#04060d]/90 border border-[rgba(110,150,215,0.35)] text-[#e6eefc] hover:text-[#00e0ff] flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
            <img
              src={lightboxUrl}
              alt="Full size chart snapshot"
              className="max-w-full max-h-[88vh] object-contain"
            />
          </div>
        </div>
      )}
    </div>
  );
}
