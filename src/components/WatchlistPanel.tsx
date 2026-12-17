import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  FolderInput,
  FolderPlus,
  GripVertical,
  Menu,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  RedListContextMenu,
  RedTagFlagIcon,
  useLongPressRedListMenu,
} from './RedTagFlagIcon';
import {
  formatDisplaySymbol,
  isCryptocapUsdtD,
  type BybitPerpInstrument,
  type BybitTicker,
  type WatchlistCollection,
} from '../../shared/types';
import { formatPercent, formatPrice } from '../lib/format';
import { rankAndFilterInstruments } from '../lib/symbolSearch';
import {
  computeTickerDayChange,
  computeTickerDayChangePcnt,
  formatPriceChange,
  getUngroupedWatchlistSymbols,
  loadSavedWatchlistSortMap,
  nextWatchlistSort,
  normalizeWatchlistCollection,
  resolveWatchlistSortForId,
  saveWatchlistSortMap,
  sortWatchlistSymbols,
  type WatchlistSortKey,
  type WatchlistSortMap,
  type WatchlistSortState,
  type WatchlistVisibleOrderSnapshot,
} from '../lib/watchlistSort';
import {
  DEFAULT_WATCHLIST_COL_WEIGHTS,
  buildWatchlistGridTemplate,
  loadWatchlistColWeights,
  resizeWatchlistColumns,
  saveWatchlistColWeights,
  type WatchlistColumnKey,
  type WatchlistColumnWeights,
} from '../lib/watchlistColumns';
import { triggerHaptic } from '../lib/nativeBridge';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

interface WatchlistPanelProps {
  watchlists: WatchlistCollection[];
  activeWatchlistId: string;
  watchlist: string[];
  activeSymbol: string;
  instruments: BybitPerpInstrument[];
  instrumentsBySymbol: Map<string, BybitPerpInstrument>;
  tickers: Record<string, BybitTicker>;
  syncNotice: string | null;
  sortState?: WatchlistSortState | null;
  onChangeSortState?: (next: WatchlistSortState | null) => void;
  onSelectWatchlist: (id: string) => void;
  onCreateWatchlist: (label?: string) => void;
  onRenameWatchlist: (id: string, label: string) => void;
  onDeleteWatchlist: (id: string) => void;
  onResetDefaultWatchlist?: () => void;
  onToggleRedFlagSymbol: (symbol: string) => void;
  onSelectSymbol: (symbol: string) => void;
  onAddSymbol: (symbol: string) => void;
  onRemoveSymbol: (symbol: string) => void;
  onCreateSection?: (name: string) => void;
  onRenameSection?: (sectionId: string, name: string) => void;
  onToggleSectionCollapsed?: (sectionId: string) => void;
  onDeleteSection?: (sectionId: string) => void;
  onMoveSymbolToSection?: (symbol: string, sectionId: string | null) => void;
  onReorderSymbol?: (
    sourceSymbol: string,
    targetSymbol: string,
    targetSectionId: string | null,
    position: 'before' | 'after',
    visibleOrder: WatchlistVisibleOrderSnapshot
  ) => void;
  onNudgeSymbol?: (
    symbol: string,
    direction: 'up' | 'down',
    visibleOrder: WatchlistVisibleOrderSnapshot
  ) => void;
}

export const WatchlistPanel = memo(function WatchlistPanel({
  watchlists,
  activeWatchlistId,
  watchlist,
  activeSymbol,
  instruments,
  instrumentsBySymbol,
  tickers,
  syncNotice,
  sortState: controlledSortState,
  onChangeSortState,
  onSelectWatchlist,
  onCreateWatchlist,
  onRenameWatchlist,
  onDeleteWatchlist,
  onResetDefaultWatchlist,
  onToggleRedFlagSymbol,
  onSelectSymbol,
  onAddSymbol,
  onRemoveSymbol,
  onCreateSection,
  onRenameSection,
  onToggleSectionCollapsed,
  onDeleteSection,
  onMoveSymbolToSection,
  onReorderSymbol,
  onNudgeSymbol,
}: WatchlistPanelProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [manageOpen, setManageOpen] = useState(false);
  const [newListName, setNewListName] = useState('');
  const [uncontrolledSortById, setUncontrolledSortById] = useState<WatchlistSortMap>(() =>
    loadSavedWatchlistSortMap()
  );
  const isControlledSort = onChangeSortState !== undefined;
  const activeList = useMemo(
    () =>
      watchlists.find((w) => w.id === activeWatchlistId) ??
      watchlists.find((w) => w.id === 'list-1') ??
      watchlists.find((w) => !w.isRedFlag) ??
      watchlists[0],
    [watchlists, activeWatchlistId]
  );
  const resolvedWatchlistId = activeList?.id ?? activeWatchlistId;
  const sortState = isControlledSort
    ? (controlledSortState ?? null)
    : resolveWatchlistSortForId(uncontrolledSortById, resolvedWatchlistId);
  const [addingSection, setAddingSection] = useState(false);
  const [newSectionName, setNewSectionName] = useState('');
  const [editingSectionId, setEditingSectionId] = useState<string | null>(null);
  const [editingSectionName, setEditingSectionName] = useState('');
  const [movingSymbol, setMovingSymbol] = useState<string | null>(null);
  const [draggedSymbol, setDraggedSymbol] = useState<string | null>(null);
  const [dragOverTarget, setDragOverTarget] = useState<string | null>(null);
  const [rowDropTarget, setRowDropTarget] = useState<{
    symbol: string;
    sectionId: string | null;
    position: 'before' | 'after';
  } | null>(null);
  const [pointerDragging, setPointerDragging] = useState(false);
  const pointerDragRef = useRef<{
    sourceSymbol: string;
    targetSymbol: string | null;
    targetSectionId: string | null;
    position: 'before' | 'after';
    sectionDropId: string | null;
  } | null>(null);
  const listScrollRef = useRef<HTMLDivElement | null>(null);
  const headerGridRef = useRef<HTMLDivElement | null>(null);
  const sectionInputRef = useRef<HTMLInputElement | null>(null);
  const editSectionInputRef = useRef<HTMLInputElement | null>(null);
  const [colWeights, setColWeights] = useState<WatchlistColumnWeights>(() =>
    loadWatchlistColWeights()
  );
  const colWeightsRef = useRef<WatchlistColumnWeights>(colWeights);
  colWeightsRef.current = colWeights;
  const [resizingColKey, setResizingColKey] = useState<WatchlistColumnKey | null>(null);
  const colResizeDragRef = useRef<{
    leftKey: WatchlistColumnKey;
    rightKey: WatchlistColumnKey;
    startX: number;
    containerWidth: number;
    startWeights: WatchlistColumnWeights;
    latestWeights: WatchlistColumnWeights;
    rafId: number | null;
  } | null>(null);
  const suppressSortClickUntilRef = useRef<number>(0);
  const {
    menu: redListMenu,
    closeMenu: closeRedListMenu,
    shouldSuppressClick,
    getRowPressProps,
  } = useLongPressRedListMenu();

  const [isCoarsePointer, setIsCoarsePointer] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia('(pointer: coarse)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mql = window.matchMedia('(pointer: coarse)');
    const onChange = () => setIsCoarsePointer(mql.matches);
    setIsCoarsePointer(mql.matches);
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', onChange);
      return () => mql.removeEventListener('change', onChange);
    }
    return undefined;
  }, []);

  useEffect(() => {
    const el = listScrollRef.current;
    if (el) {
      el.style.setProperty('--watchlist-grid-cols', buildWatchlistGridTemplate(colWeights));
    }
    saveWatchlistColWeights(colWeights);
  }, [colWeights, searchQuery]);

  useEffect(() => {
    if (!resizingColKey) return;
    const handlePointerMove = (e: PointerEvent) => {
      const drag = colResizeDragRef.current;
      if (!drag) return;
      const next = resizeWatchlistColumns(
        drag.startWeights,
        drag.leftKey,
        drag.rightKey,
        e.clientX - drag.startX,
        drag.containerWidth
      );
      drag.latestWeights = next;
      if (drag.rafId === null) {
        drag.rafId = window.requestAnimationFrame(() => {
          const cur = colResizeDragRef.current;
          if (!cur) return;
          cur.rafId = null;
          listScrollRef.current?.style.setProperty(
            '--watchlist-grid-cols',
            buildWatchlistGridTemplate(cur.latestWeights)
          );
        });
      }
    };
    const finishResize = () => {
      const drag = colResizeDragRef.current;
      colResizeDragRef.current = null;
      if (drag) {
        if (drag.rafId !== null) {
          window.cancelAnimationFrame(drag.rafId);
        }
        listScrollRef.current?.style.setProperty(
          '--watchlist-grid-cols',
          buildWatchlistGridTemplate(drag.latestWeights)
        );
        setColWeights(drag.latestWeights);
        suppressSortClickUntilRef.current = Date.now() + 180;
      }
      setResizingColKey(null);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', finishResize);
    window.addEventListener('pointercancel', finishResize);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', finishResize);
      window.removeEventListener('pointercancel', finishResize);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
  }, [resizingColKey]);

  const startColumnResize = (
    leftKey: WatchlistColumnKey,
    rightKey: WatchlistColumnKey,
    e: React.PointerEvent<HTMLDivElement>
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const containerWidth = headerGridRef.current?.getBoundingClientRect().width ?? 240;
    const startWeights = { ...colWeightsRef.current };
    colResizeDragRef.current = {
      leftKey,
      rightKey,
      startX: e.clientX,
      containerWidth: Math.max(120, containerWidth),
      startWeights,
      latestWeights: startWeights,
      rafId: null,
    };
    setResizingColKey(leftKey);
  };

  const resetColumnWidths = (e?: React.SyntheticEvent) => {
    e?.preventDefault();
    e?.stopPropagation();
    const defaults = { ...DEFAULT_WATCHLIST_COL_WEIGHTS };
    listScrollRef.current?.style.setProperty(
      '--watchlist-grid-cols',
      buildWatchlistGridTemplate(defaults)
    );
    setColWeights(defaults);
    suppressSortClickUntilRef.current = Date.now() + 180;
  };

  const handleColumnSeparatorKeyDown = (
    leftKey: WatchlistColumnKey,
    rightKey: WatchlistColumnKey,
    e: React.KeyboardEvent<HTMLDivElement>
  ) => {
    if (e.key === 'Home') {
      resetColumnWidths(e);
      return;
    }
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    e.stopPropagation();
    const stepPx = e.key === 'ArrowRight' ? 12 : -12;
    const containerWidth = Math.max(120, headerGridRef.current?.getBoundingClientRect().width ?? 240);
    setColWeights((prev) =>
      resizeWatchlistColumns(prev, leftKey, rightKey, stepPx, containerWidth)
    );
  };

  useEffect(() => {
    if (isControlledSort) return;
    saveWatchlistSortMap(uncontrolledSortById);
  }, [isControlledSort, uncontrolledSortById]);

  useEffect(() => {
    if (addingSection) {
      sectionInputRef.current?.focus();
    }
  }, [addingSection]);

  useEffect(() => {
    if (editingSectionId) {
      editSectionInputRef.current?.focus();
      editSectionInputRef.current?.select();
    }
  }, [editingSectionId]);

  useEffect(() => {
    setMovingSymbol(null);
    setEditingSectionId(null);
    setAddingSection(false);
  }, [activeWatchlistId]);

  const handleToggleSort = (key: WatchlistSortKey) => {
    if (Date.now() < suppressSortClickUntilRef.current) return;
    const next = nextWatchlistSort(sortState, key);
    if (isControlledSort) {
      onChangeSortState?.(next);
    } else {
      setUncontrolledSortById((prev) => ({ ...prev, [resolvedWatchlistId]: next }));
    }
  };

  const watchlistSet = useMemo(() => new Set(watchlist), [watchlist]);
  const redFlagSet = useMemo(() => {
    const red = watchlists.find((w) => w.isRedFlag || w.id === 'red');
    return new Set(red?.symbols ?? []);
  }, [watchlists]);

  const normalizedActiveList = useMemo(
    () => (activeList ? normalizeWatchlistCollection(activeList) : null),
    [activeList]
  );

  const sections = useMemo(
    () => normalizedActiveList?.sections ?? [],
    [normalizedActiveList]
  );

  const ungroupedSymbols = useMemo(() => {
    if (!normalizedActiveList) return [];
    const base = getUngroupedWatchlistSymbols(normalizedActiveList);
    return sortWatchlistSymbols(base, tickers, sortState);
  }, [normalizedActiveList, tickers, sortState]);

  const sortedSections = useMemo(
    () =>
      sections.map((sec) => ({
        ...sec,
        sortedSymbols: sortWatchlistSymbols(sec.symbols, tickers, sortState),
      })),
    [sections, tickers, sortState]
  );

  const searchResults = useMemo(() => {
    const q = searchQuery.trim();
    if (!q) return [];
    return rankAndFilterInstruments(instruments, q, {
      exchangeFilter: 'all',
      limit: 50,
      watchlist,
    });
  }, [instruments, searchQuery, watchlist]);

  const isSearching = searchQuery.trim().length > 0;
  const showRemoveCol = watchlist.length > 1 || Boolean(activeList?.isRedFlag);
  const hasSections = sections.length > 0;
  const canReorder = Boolean(onReorderSymbol);

  const visibleOrderSnapshot = useMemo<WatchlistVisibleOrderSnapshot>(
    () => ({
      ungrouped: ungroupedSymbols,
      sections: sortedSections.map((sec) => ({
        id: sec.id,
        symbols: sec.sortedSymbols,
      })),
    }),
    [ungroupedSymbols, sortedSections]
  );
  const visibleOrderRef = useRef(visibleOrderSnapshot);
  visibleOrderRef.current = visibleOrderSnapshot;

  const activeSymbolBounds = useMemo(() => {
    const ungroupedIdx = ungroupedSymbols.indexOf(activeSymbol);
    if (ungroupedIdx !== -1) {
      return {
        inActiveList: true,
        canMoveUp: ungroupedIdx > 0,
        canMoveDown: ungroupedIdx < ungroupedSymbols.length - 1,
      };
    }
    for (const sec of sortedSections) {
      const idx = sec.sortedSymbols.indexOf(activeSymbol);
      if (idx !== -1) {
        return {
          inActiveList: true,
          canMoveUp: idx > 0,
          canMoveDown: idx < sec.sortedSymbols.length - 1,
        };
      }
    }
    return { inActiveList: false, canMoveUp: false, canMoveDown: false };
  }, [activeSymbol, ungroupedSymbols, sortedSections]);

  const handleNudgeSelected = (direction: 'up' | 'down') => {
    if (!onNudgeSymbol || !activeSymbolBounds.inActiveList) return;
    if (direction === 'up' && !activeSymbolBounds.canMoveUp) return;
    if (direction === 'down' && !activeSymbolBounds.canMoveDown) return;
    if (!isControlledSort && sortState !== null) {
      setUncontrolledSortById((prev) => ({ ...prev, [resolvedWatchlistId]: null }));
    }
    onNudgeSymbol(activeSymbol, direction, visibleOrderRef.current);
    triggerHaptic('light');
    requestAnimationFrame(() => {
      const rowEl = listScrollRef.current?.querySelector<HTMLElement>(
        `[data-watchlist-row-symbol="${CSS.escape(activeSymbol)}"]`
      );
      rowEl?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
  };

  useEffect(() => {
    if (pointerDragging || !activeSymbol || typeof CSS === 'undefined' || !CSS.escape) return;
    const rowEl = listScrollRef.current?.querySelector<HTMLElement>(
      `[data-watchlist-row-symbol="${CSS.escape(activeSymbol)}"]`
    );
    rowEl?.scrollIntoView({ block: 'nearest' });
  }, [activeSymbol, pointerDragging]);

  // Unified pointer-based drag-to-reorder on the grip handle (works smoothly on mobile touch, tablet, and desktop)
  useEffect(() => {
    if (!pointerDragging) return;

    const handlePointerMove = (e: PointerEvent) => {
      const state = pointerDragRef.current;
      if (!state) return;

      // Auto-scroll list container when dragging near top/bottom edges
      const scroller = listScrollRef.current;
      if (scroller) {
        const sRect = scroller.getBoundingClientRect();
        if (e.clientY < sRect.top + 44) {
          scroller.scrollTop -= 12;
        } else if (e.clientY > sRect.bottom - 44) {
          scroller.scrollTop += 12;
        }
      }

      const els = document.elementsFromPoint(e.clientX, e.clientY);
      const rowEl = els.find(
        (el): el is HTMLElement =>
          el instanceof HTMLElement && Boolean(el.dataset.watchlistRowSymbol)
      );
      if (rowEl) {
        const targetSym = rowEl.dataset.watchlistRowSymbol ?? '';
        const rawSec = rowEl.dataset.watchlistRowSection ?? '';
        const targetSectionId = rawSec.length > 0 ? rawSec : null;
        if (targetSym && targetSym !== state.sourceSymbol) {
          const rect = rowEl.getBoundingClientRect();
          const position: 'before' | 'after' =
            e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
          state.targetSymbol = targetSym;
          state.targetSectionId = targetSectionId;
          state.position = position;
          state.sectionDropId = null;
          setDragOverTarget(null);
          setRowDropTarget((prev) =>
            prev &&
            prev.symbol === targetSym &&
            prev.sectionId === targetSectionId &&
            prev.position === position
              ? prev
              : { symbol: targetSym, sectionId: targetSectionId, position }
          );
          return;
        }
      }

      const secEl = els.find(
        (el): el is HTMLElement =>
          el instanceof HTMLElement && el.dataset.watchlistSectionDrop !== undefined
      );
      if (secEl) {
        const rawSecDrop = secEl.dataset.watchlistSectionDrop ?? '';
        const secId = rawSecDrop === '__top__' ? null : rawSecDrop;
        state.targetSymbol = null;
        state.sectionDropId = secId ?? '__top__';
        setRowDropTarget(null);
        setDragOverTarget(secId ?? '__top__');
      }
    };

    const handlePointerUp = () => {
      const state = pointerDragRef.current;
      pointerDragRef.current = null;
      setPointerDragging(false);
      setDraggedSymbol(null);
      setRowDropTarget(null);
      setDragOverTarget(null);
      if (!state) return;

      if (state.targetSymbol && state.targetSymbol !== state.sourceSymbol && onReorderSymbol) {
        if (!isControlledSort && sortState !== null) {
          setUncontrolledSortById((prev) => ({ ...prev, [resolvedWatchlistId]: null }));
        }
        onReorderSymbol(
          state.sourceSymbol,
          state.targetSymbol,
          state.targetSectionId,
          state.position,
          visibleOrderRef.current
        );
        triggerHaptic('light');
      } else if (state.sectionDropId !== null && onMoveSymbolToSection) {
        onMoveSymbolToSection(
          state.sourceSymbol,
          state.sectionDropId === '__top__' ? null : state.sectionDropId
        );
        triggerHaptic('light');
      }
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, [pointerDragging, onReorderSymbol, onMoveSymbolToSection, isControlledSort, sortState, resolvedWatchlistId]);

  const commitAddSection = () => {
    if (!onCreateSection) return;
    onCreateSection(newSectionName.trim());
    setNewSectionName('');
    setAddingSection(false);
  };

  const startRenameSection = (sectionId: string, currentName: string) => {
    setEditingSectionId(sectionId);
    setEditingSectionName(currentName);
  };

  const commitRenameSection = () => {
    if (editingSectionId && onRenameSection) {
      const trimmed = editingSectionName.trim();
      if (trimmed) {
        onRenameSection(editingSectionId, trimmed);
      }
    }
    setEditingSectionId(null);
    setEditingSectionName('');
  };

  const handleDropOnRow = (
    targetSymbol: string,
    targetSectionId: string | null,
    position: 'before' | 'after'
  ) => {
    if (draggedSymbol && draggedSymbol !== targetSymbol && onReorderSymbol) {
      if (!isControlledSort && sortState !== null) {
        setUncontrolledSortById((prev) => ({ ...prev, [resolvedWatchlistId]: null }));
      }
      onReorderSymbol(
        draggedSymbol,
        targetSymbol,
        targetSectionId,
        position,
        visibleOrderRef.current
      );
      triggerHaptic('light');
    }
    setDraggedSymbol(null);
    setDragOverTarget(null);
    setRowDropTarget(null);
  };

  const handleDropOnSection = (targetSectionId: string | null) => {
    if (draggedSymbol && onMoveSymbolToSection) {
      onMoveSymbolToSection(draggedSymbol, targetSectionId);
    }
    setDraggedSymbol(null);
    setDragOverTarget(null);
    setRowDropTarget(null);
  };

  return (
    <div
      aria-label="Bybit Perpetual Watchlist"
      className="w-full flex-1 flex flex-col min-h-0 bg-card text-card-foreground"
    >
      <div className="p-3.5 sm:p-4 border-b border-border space-y-2.5 bg-sidebar/60">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-sentinel text-sm font-bold tracking-wider uppercase text-foreground truncate">
            {activeList?.isRedFlag
              ? 'Red Flagged List'
              : `Watchlist ${activeList?.label ?? '1'}`}
          </h2>
          <div className="flex items-center gap-1.5 shrink-0">
            {onNudgeSymbol && activeSymbolBounds.inActiveList && (
              <div
                className="inline-flex items-center rounded-md border border-border bg-background overflow-hidden"
                role="group"
                aria-label={`Reorder ${formatDisplaySymbol(activeSymbol)}`}
              >
                <button
                  type="button"
                  data-testid="watchlist-move-selected-up"
                  onClick={() => handleNudgeSelected('up')}
                  disabled={!activeSymbolBounds.canMoveUp}
                  title={`Move ${formatDisplaySymbol(activeSymbol)} up`}
                  aria-label={`Move ${formatDisplaySymbol(activeSymbol)} up`}
                  className="h-6 w-6 inline-flex items-center justify-center text-muted-foreground hover:text-primary hover:bg-accent disabled:opacity-30 transition-colors cursor-pointer disabled:cursor-default"
                >
                  <ArrowUp className="w-3 h-3" aria-hidden="true" />
                </button>
                <span className="w-px h-3.5 bg-border" aria-hidden="true" />
                <button
                  type="button"
                  data-testid="watchlist-move-selected-down"
                  onClick={() => handleNudgeSelected('down')}
                  disabled={!activeSymbolBounds.canMoveDown}
                  title={`Move ${formatDisplaySymbol(activeSymbol)} down`}
                  aria-label={`Move ${formatDisplaySymbol(activeSymbol)} down`}
                  className="h-6 w-6 inline-flex items-center justify-center text-muted-foreground hover:text-primary hover:bg-accent disabled:opacity-30 transition-colors cursor-pointer disabled:cursor-default"
                >
                  <ArrowDown className="w-3 h-3" aria-hidden="true" />
                </button>
              </div>
            )}
            {onCreateSection && (
              <Button
                type="button"
                variant={addingSection ? 'secondary' : 'outline'}
                size="xs"
                data-testid="watchlist-add-section-btn"
                onClick={() => setAddingSection((v) => !v)}
                aria-expanded={addingSection}
                aria-label="Add section to watchlist"
                title="Add Section (e.g. PERP, 1K POS, TA)"
                className="h-6 px-2 text-[10px]"
              >
                <FolderPlus className="w-3 h-3" aria-hidden="true" />
                <span>Section</span>
              </Button>
            )}
            <Badge variant="outline" className="text-[10.5px] font-mono-tabular">
              {watchlist.length} / {instruments.length > 0 ? instruments.length : '...'}
            </Badge>
          </div>
        </div>

        {/* Inline Add Section Bar */}
        {addingSection && onCreateSection && (
          <div
            data-testid="watchlist-add-section-bar"
            className="flex items-center gap-1.5 bg-background border border-border rounded-md p-1.5"
          >
            <Input
              ref={sectionInputRef}
              type="text"
              value={newSectionName}
              onChange={(e) => setNewSectionName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commitAddSection();
                } else if (e.key === 'Escape') {
                  setAddingSection(false);
                  setNewSectionName('');
                }
              }}
              placeholder="Section name (e.g. PERP, 1K POS, TA)"
              aria-label="New section name"
              className="flex-1 min-w-0 h-7 text-xs"
            />
            <Button
              type="button"
              size="xs"
              data-testid="watchlist-confirm-section-btn"
              onClick={commitAddSection}
              className="h-7 px-2.5 text-[11px] font-semibold shrink-0"
            >
              Add
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              onClick={() => {
                setAddingSection(false);
                setNewSectionName('');
              }}
              aria-label="Cancel add section"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </Button>
          </div>
        )}

        {/* Search Bybit Linear Perpetuals */}
        <div className="relative">
          <Search
            className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <Input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search Bybit perps or USDT.D"
            aria-label="Search Bybit linear perpetual contracts and CRYPTOCAP:USDT.D"
            className="w-full pl-8 pr-8 h-8 text-xs"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear contract search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
        </div>

        {/* Multiple Watchlists Selector Bar (Red Flag, 1, 2, 3, +) — Optimized for Desktop & Mobile */}
        <div
          role="tablist"
          aria-label="Multiple watchlists"
          data-testid="multi-watchlist-bar"
          className="flex items-center gap-1.5 px-1.5 py-1 bg-background rounded-lg border border-border"
        >
          <button
            type="button"
            onClick={() => setManageOpen((v) => !v)}
            aria-expanded={manageOpen}
            aria-label="Manage watchlists"
            title="Manage watchlists"
            className={`w-7 h-7 rounded-md inline-flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
              manageOpen
                ? 'bg-[#1c2434] text-[#10b981]'
                : 'text-[#8b96a8] hover:text-[#f1f5f9] hover:bg-[#141a25]'
            }`}
          >
            <Menu className="w-3.5 h-3.5" aria-hidden="true" />
          </button>

          <span className="h-4 w-px bg-[#1f2736] shrink-0" aria-hidden="true" />

          <div className="flex-1 min-w-0 flex items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {watchlists.map((list) => {
              const selected = list.id === activeList?.id;
              const displayLabel =
                list.label?.trim() || (list.id === 'list-1' ? '1' : 'List');
              if (list.isRedFlag) {
                return (
                  <button
                    key={list.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    aria-label="Red flagged watchlist"
                    title={`Red Flagged (${list.symbols.length})`}
                    onClick={() => onSelectWatchlist(list.id)}
                    className={`h-7 px-2.5 rounded-full inline-flex items-center justify-center gap-1 shrink-0 transition-colors cursor-pointer ${
                      selected
                        ? 'bg-[#2a1820] ring-1 ring-[#f43f5e]/70 text-[#f43f5e]'
                        : 'text-[#f43f5e]/85 hover:bg-[#171d2a]'
                    }`}
                  >
                    <RedTagFlagIcon className="w-3.5 h-3.5" />
                  </button>
                );
              }
              return (
                <button
                  key={list.id}
                  type="button"
                  role="tab"
                  data-testid={`watchlist-tab-${list.id}`}
                  aria-selected={selected}
                  onClick={() => onSelectWatchlist(list.id)}
                  className={`h-7 min-w-[30px] px-2.5 rounded-full text-xs font-semibold shrink-0 transition-colors cursor-pointer whitespace-nowrap ${
                    selected
                      ? 'bg-[#252d3d] text-[#f1f5f9]'
                      : 'text-[#8b96a8] hover:text-[#e6edf3] hover:bg-[#141a25]'
                  }`}
                >
                  {displayLabel}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            data-testid="add-watchlist-btn"
            onClick={() => onCreateWatchlist()}
            aria-label="Create new watchlist"
            title="Create new watchlist"
            className="w-7 h-7 rounded-full inline-flex items-center justify-center text-[#8b96a8] hover:text-[#10b981] hover:bg-[#141a25] shrink-0 transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>

        {/* Inline Manage Watchlists Drawer */}
        {manageOpen && (
          <div className="bg-popover border border-border rounded-lg p-2.5 space-y-2">
            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
              <span className="font-semibold text-foreground">Manage Watchlists</span>
              <button
                type="button"
                onClick={() => setManageOpen(false)}
                className="text-muted-foreground hover:text-foreground cursor-pointer"
              >
                Done
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={newListName}
                onChange={(e) => setNewListName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && newListName.trim()) {
                    onCreateWatchlist(newListName.trim());
                    setNewListName('');
                  }
                }}
                placeholder="New list label (e.g. 4, Alts)"
                aria-label="New watchlist label"
                className="flex-1 bg-background border border-input rounded px-2 py-1 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-chart-2"
              />
              <button
                type="button"
                onClick={() => {
                  onCreateWatchlist(newListName.trim() || undefined);
                  setNewListName('');
                }}
                className="px-2.5 py-1 rounded bg-primary text-primary-foreground text-xs font-semibold cursor-pointer hover:bg-primary/90"
              >
                Add
              </button>
            </div>

            <div className="space-y-1 max-h-36 overflow-y-auto overscroll-contain touch-pan-y">
              {watchlists.map((w) => (
                <div
                  key={w.id}
                  className="flex items-center justify-between gap-2 text-xs px-2 py-1 rounded bg-secondary/70"
                >
                  {w.isRedFlag ? (
                    <span className="inline-flex items-center gap-1.5 text-rose-400 font-medium">
                      <RedTagFlagIcon className="w-3 h-3" />
                      <span>Red Flagged ({w.symbols.length})</span>
                    </span>
                  ) : (
                    <input
                      type="text"
                      value={w.label}
                      onChange={(e) => onRenameWatchlist(w.id, e.target.value)}
                      aria-label={`Rename watchlist ${w.label}`}
                      className="bg-transparent text-foreground text-xs font-medium w-28 focus:outline-none focus:bg-background rounded px-1"
                    />
                  )}

                  <div className="flex items-center gap-2">
                    <span className="text-[10px] font-mono-tabular text-muted-foreground">
                      {w.symbols.length} pairs
                    </span>
                    {w.id === 'list-1' && onResetDefaultWatchlist && (
                      <button
                        type="button"
                        data-testid="reset-default-watchlist-1-btn"
                        onClick={onResetDefaultWatchlist}
                        aria-label="Restore Watchlist 1 default pairs"
                        title="Restore default 74 pairs"
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-accent text-[10px] font-medium text-chart-1 hover:bg-accent/80 cursor-pointer"
                      >
                        <RotateCcw className="w-2.5 h-2.5" aria-hidden="true" />
                        <span>Default</span>
                      </button>
                    )}
                    {!w.isRedFlag &&
                      w.id !== 'list-1' &&
                      watchlists.filter((x) => !x.isRedFlag).length > 1 && (
                        <button
                          type="button"
                          onClick={() => onDeleteWatchlist(w.id)}
                          aria-label={`Delete watchlist ${w.label}`}
                          className="text-[#64748b] hover:text-[#f43f5e] cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" aria-hidden="true" />
                        </button>
                      )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {syncNotice && (
          <p className="text-[11px] text-[#8b96a8]" role="status">
            {syncNotice}
          </p>
        )}
      </div>

      {isSearching ? (
        <div className="flex-1 overflow-y-auto overscroll-contain touch-pan-y divide-y divide-[#1a2230]">
          <div className="px-4 py-2 text-[11px] text-[#8b96a8] bg-[#0e131b] flex items-center justify-between">
            <span>Bybit Linear Perpetual matches</span>
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="text-[#10b981] hover:underline cursor-pointer"
            >
              Done
            </button>
          </div>
          {searchResults.length === 0 ? (
            <div className="p-6 text-center text-xs text-[#8b96a8]">
              No active Bybit Linear Perpetual contracts match "{searchQuery}".
            </div>
          ) : (
            searchResults.map((inst) => {
              const inList = watchlistSet.has(inst.symbol);
              const isFlagged = redFlagSet.has(inst.symbol);
              return (
                <div
                  key={inst.symbol}
                  data-testid={`watchlist-search-row-${inst.symbol}`}
                  {...getRowPressProps(inst.symbol)}
                  className="px-4 py-2.5 flex items-center justify-between gap-2 hover:bg-[#161d2a] transition-colors select-none"
                >
                  <button
                    type="button"
                    onClick={() => {
                      if (shouldSuppressClick(inst.symbol)) return;
                      onSelectSymbol(inst.symbol);
                      if (!inList) onAddSymbol(inst.symbol);
                      setSearchQuery('');
                    }}
                    className="text-left flex-1 min-w-0 cursor-pointer"
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      {isFlagged && (
                        <RedTagFlagIcon className="w-3 h-3 text-[#ff4d57] shrink-0" />
                      )}
                      <span className="text-xs font-semibold text-[#e6edf3] truncate">
                        {inst.symbol}
                      </span>
                    </div>
                    <div className="text-[11px] text-[#8b96a8]">
                      {inst.exchange === 'CRYPTOCAP' || isCryptocapUsdtD(inst.symbol)
                        ? `CRYPTOCAP · ${inst.instrumentType ?? 'Index crypto'} · %`
                        : `${inst.baseCoin}/${inst.quoteCoin} · Max ${inst.maxLeverage}x`}
                    </div>
                  </button>

                  <button
                    type="button"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (inList) {
                        onRemoveSymbol(inst.symbol);
                      } else {
                        onAddSymbol(inst.symbol);
                      }
                    }}
                    aria-label={
                      inList
                        ? `Remove ${inst.symbol} from watchlist`
                        : `Add ${inst.symbol} to watchlist`
                    }
                    disabled={inList && watchlist.length <= 1 && !activeList?.isRedFlag}
                    className={`p-1.5 rounded border text-xs transition-colors cursor-pointer disabled:opacity-40 ${
                      inList
                        ? 'border-[#2a3447] text-[#8b96a8] hover:text-[#ef4444] hover:border-[#ef4444]/40'
                        : 'border-[#10b981]/40 text-[#10b981] hover:bg-[#10b981]/10'
                    }`}
                  >
                    {inList ? (
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    ) : (
                      <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                  </button>
                </div>
              );
            })
          )}
        </div>
      ) : (
        <div ref={listScrollRef} className="flex-1 overflow-y-auto overscroll-contain touch-pan-y">
          {/* Sortable TradingView-style Watchlist Header: Symbol | Last | Chg | Chg% */}
          <div
            data-testid="watchlist-sort-header"
            className="sticky top-0 z-10 bg-card flex items-center gap-1 px-2 sm:px-2.5 py-2 text-[11px] font-medium text-muted-foreground border-b border-border select-none"
          >
            {canReorder && <span className="w-4 shrink-0" aria-hidden="true" />}
            <span className="w-5 shrink-0" aria-hidden="true" />
            <div
              ref={headerGridRef}
              className="flex-1 grid grid-cols-[var(--watchlist-grid-cols,minmax(0,33fr)_minmax(0,25fr)_minmax(0,22fr)_minmax(0,20fr))] items-center gap-1.5 min-w-0"
            >
              {(
                [
                  {
                    key: 'symbol',
                    nextKey: 'last' as WatchlistColumnKey,
                    label: 'Symbol',
                    align: 'justify-start text-left',
                    title: 'Sort alphabetically by symbol (A–Z / Z–A)',
                  },
                  {
                    key: 'last',
                    nextKey: 'chg' as WatchlistColumnKey,
                    label: 'Last',
                    align: 'justify-end text-right',
                    title: 'Sort by Last Price (High–Low / Low–High)',
                  },
                  {
                    key: 'chg',
                    nextKey: 'chgPct' as WatchlistColumnKey,
                    label: 'Chg',
                    align: 'justify-end text-right',
                    title: 'Sort by Day price change',
                  },
                  {
                    key: 'chgPct',
                    nextKey: null,
                    label: 'Chg%',
                    align: 'justify-end text-right',
                    title: 'Sort by Day percentage change',
                  },
                ] as const
              ).map((col) => {
                const active = sortState?.key === col.key;
                const dir = active ? sortState.dir : null;
                const isDraggingThis = resizingColKey === col.key;
                return (
                  <div
                    key={col.key}
                    className="relative flex items-center min-w-0"
                  >
                    <button
                      type="button"
                      data-testid={`watchlist-sort-${col.key}`}
                      onClick={() => handleToggleSort(col.key)}
                      title={col.title}
                      aria-label={col.title}
                      aria-pressed={active}
                      className={`w-full inline-flex items-center gap-0.5 min-w-0 cursor-pointer transition-colors ${col.align} ${
                        active ? 'text-chart-1 font-semibold' : 'text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      <span className="truncate">{col.label}</span>
                      {dir === 'asc' && <ArrowUp className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />}
                      {dir === 'desc' && <ArrowDown className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />}
                    </button>
                    {col.nextKey && (
                      <div
                        role="separator"
                        tabIndex={0}
                        aria-orientation="vertical"
                        aria-label={`Resize ${col.label} column (double-click to reset)`}
                        data-testid={`watchlist-col-resize-${col.key}`}
                        title={`Drag to resize ${col.label} column · Double-click to reset`}
                        onPointerDown={(e) => startColumnResize(col.key, col.nextKey, e)}
                        onDoubleClick={resetColumnWidths}
                        onKeyDown={(e) => handleColumnSeparatorKeyDown(col.key, col.nextKey, e)}
                        onClick={(e) => e.stopPropagation()}
                        className="hidden sm:flex absolute -right-[7px] top-1/2 -translate-y-1/2 h-5 w-2.5 items-center justify-center cursor-col-resize z-20 group/resizer touch-none focus:outline-none"
                      >
                        <span
                          aria-hidden="true"
                          className={`w-[2px] h-3 rounded-full transition-colors ${
                            isDraggingThis
                              ? 'bg-chart-1 shadow-[0_0_6px_rgba(129,140,248,0.8)]'
                              : 'bg-border group-hover/resizer:bg-chart-2 group-focus-visible/resizer:bg-chart-2'
                          }`}
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            {hasSections && onMoveSymbolToSection && (
              <span className="w-5 shrink-0" aria-hidden="true" />
            )}
            {showRemoveCol && <span className="w-5 shrink-0" aria-hidden="true" />}
          </div>

          {watchlist.length === 0 && sections.length === 0 ? (
            <div className="p-6 text-center text-xs text-muted-foreground">
              No contracts in this watchlist yet. Search above or tap the red flag icon on any pair.
            </div>
          ) : (
            (() => {
              const renderSymbolRow = (symbol: string, currentSectionId: string | null) => {
                const ticker = tickers[symbol];
                const inst = instrumentsBySymbol.get(symbol);
                const isUsdtD = isCryptocapUsdtD(symbol) || inst?.exchange === 'CRYPTOCAP';
                const priceScale = inst?.priceScale ?? (isUsdtD ? 3 : 2);
                const isSelected = symbol === activeSymbol;
                const dayChg = computeTickerDayChange(ticker);
                const dayPct = computeTickerDayChangePcnt(ticker);
                const isUp = (dayPct ?? 0) >= 0;
                const isChgUp = (dayChg ?? dayPct ?? 0) >= 0;
                const isFlagged = redFlagSet.has(symbol);
                const isMoveOpen = movingSymbol === symbol;
                const lastFormatted = formatPrice(ticker?.lastPrice, priceScale);

                const isDropBefore =
                  rowDropTarget?.symbol === symbol && rowDropTarget.position === 'before';
                const isDropAfter =
                  rowDropTarget?.symbol === symbol && rowDropTarget.position === 'after';

                return (
                  <div key={symbol} className="relative">
                    {isDropBefore && (
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute top-0 inset-x-1 h-[2px] bg-chart-1 shadow-[0_0_6px_rgba(129,140,248,0.85)] z-20 rounded-full"
                      />
                    )}
                    <div
                      data-testid={`watchlist-row-${symbol}`}
                      data-watchlist-row-symbol={symbol}
                      data-watchlist-row-section={currentSectionId ?? ''}
                      draggable={!isCoarsePointer && Boolean(canReorder || (hasSections && onMoveSymbolToSection))}
                      {...getRowPressProps(symbol)}
                      onDragStart={(e) => {
                        setDraggedSymbol(symbol);
                        e.dataTransfer.effectAllowed = 'move';
                        try {
                          e.dataTransfer.setData('text/plain', symbol);
                        } catch {
                          // ignore drag data errors
                        }
                      }}
                      onDragOver={(e) => {
                        if (!draggedSymbol || draggedSymbol === symbol || !canReorder) return;
                        e.preventDefault();
                        e.stopPropagation();
                        const rect = e.currentTarget.getBoundingClientRect();
                        const position: 'before' | 'after' =
                          e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
                        setDragOverTarget(null);
                        setRowDropTarget((prev) =>
                          prev &&
                          prev.symbol === symbol &&
                          prev.sectionId === currentSectionId &&
                          prev.position === position
                            ? prev
                            : { symbol, sectionId: currentSectionId, position }
                        );
                      }}
                      onDrop={(e) => {
                        if (!draggedSymbol || draggedSymbol === symbol || !canReorder) return;
                        e.preventDefault();
                        e.stopPropagation();
                        const rect = e.currentTarget.getBoundingClientRect();
                        const position: 'before' | 'after' =
                          e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
                        handleDropOnRow(symbol, currentSectionId, position);
                      }}
                      onDragEnd={() => {
                        setDraggedSymbol(null);
                        setDragOverTarget(null);
                        setRowDropTarget(null);
                      }}
                      className={`group flex items-center gap-1 px-2 sm:px-2.5 py-2 transition-colors select-none ${
                        isSelected ? 'bg-accent' : 'hover:bg-accent/50'
                      } ${draggedSymbol === symbol ? 'opacity-45 bg-accent/80' : ''}`}
                    >
                      {/* Drag handle (works on Desktop mouse & Mobile/Tablet touch) */}
                      {canReorder && (
                        <button
                          type="button"
                          data-testid={`watchlist-drag-handle-${symbol}`}
                          aria-label={`Drag ${formatDisplaySymbol(symbol)} up or down to reorder`}
                          title="Drag up or down to reorder"
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            e.preventDefault();
                            pointerDragRef.current = {
                              sourceSymbol: symbol,
                              targetSymbol: null,
                              targetSectionId: currentSectionId,
                              position: 'before',
                              sectionDropId: null,
                            };
                            setDraggedSymbol(symbol);
                            setPointerDragging(true);
                            triggerHaptic('light');
                          }}
                          onClick={(e) => e.stopPropagation()}
                          className={`w-6 h-7 lg:w-4 lg:h-6 inline-flex items-center justify-center rounded touch-none cursor-grab active:cursor-grabbing shrink-0 transition-colors ${
                            isSelected
                              ? 'text-chart-1 hover:bg-chart-2/15'
                              : 'text-muted-foreground/70 opacity-60 group-hover:opacity-100 hover:text-foreground'
                          }`}
                        >
                          <GripVertical className="w-3 h-3" aria-hidden="true" />
                        </button>
                      )}

                      {/* Quick Red Flag toggle */}
                      <button
                        type="button"
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleRedFlagSymbol(symbol);
                        }}
                        aria-label={
                          isFlagged
                            ? `Remove ${symbol} from Red flagged list`
                            : `Flag ${symbol} to Red list`
                        }
                        title={isFlagged ? 'Remove from Red list' : 'Flag to Red list'}
                        className={`w-5 h-6 inline-flex items-center justify-center rounded transition-colors cursor-pointer shrink-0 ${
                          isFlagged
                            ? 'text-[#ff4d57]'
                            : 'text-muted-foreground opacity-55 group-hover:opacity-100 hover:text-[#ff4d57]'
                        }`}
                      >
                        <RedTagFlagIcon className="w-3 h-3" />
                      </button>

                      <button
                        type="button"
                        title={
                          isUsdtD
                            ? `${symbol} · ${inst?.fullName ?? 'Market Cap USDT Dominance, %'}`
                            : symbol
                        }
                        onClick={() => {
                          if (shouldSuppressClick(symbol)) return;
                          onSelectSymbol(symbol);
                        }}
                        aria-current={isSelected ? 'true' : undefined}
                        className="flex-1 grid grid-cols-[var(--watchlist-grid-cols,minmax(0,33fr)_minmax(0,25fr)_minmax(0,22fr)_minmax(0,20fr))] items-center gap-1.5 text-left min-w-0 cursor-pointer"
                      >
                        <div className="min-w-0 flex items-center gap-1 font-sans text-[11px] font-bold tracking-wide text-foreground">
                          <span className="truncate">{formatDisplaySymbol(symbol)}</span>
                          {isUsdtD && (
                            <span className="px-1 py-px rounded bg-primary/20 text-chart-1 text-[8.5px] font-semibold shrink-0">
                              IDX
                            </span>
                          )}
                        </div>

                        <div className="text-right text-[11px] font-medium text-foreground font-mono-tabular truncate">
                          {isUsdtD && ticker?.lastPrice !== undefined
                            ? `${lastFormatted}%`
                            : lastFormatted}
                        </div>

                        <div
                          className={`text-right text-[11px] font-mono-tabular truncate ${
                            dayChg === undefined
                              ? 'text-muted-foreground'
                              : isChgUp
                                ? 'text-emerald-400'
                                : 'text-rose-400'
                          }`}
                        >
                          {formatPriceChange(dayChg, priceScale)}
                        </div>

                        <div
                          className={`text-right text-[11px] font-mono-tabular truncate ${
                            ticker === undefined
                              ? 'text-muted-foreground'
                              : isUp
                                ? 'text-emerald-400'
                                : 'text-rose-400'
                          }`}
                        >
                          {formatPercent(dayPct)}
                        </div>
                      </button>

                      {hasSections && onMoveSymbolToSection && (
                        <button
                          type="button"
                          data-testid={`watchlist-move-${symbol}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setMovingSymbol((cur) => (cur === symbol ? null : symbol));
                          }}
                          aria-label={`Move ${symbol} to section`}
                          aria-expanded={isMoveOpen}
                          title="Move to section"
                          className={`w-5 h-6 inline-flex items-center justify-center rounded transition-colors cursor-pointer shrink-0 ${
                            isMoveOpen
                              ? 'text-chart-1 bg-chart-2/15'
                              : 'text-muted-foreground opacity-70 group-hover:opacity-100 hover:text-chart-1'
                          }`}
                        >
                          <FolderInput className="w-3 h-3" aria-hidden="true" />
                        </button>
                      )}

                      {showRemoveCol && (
                        <button
                          type="button"
                          onClick={() => onRemoveSymbol(symbol)}
                          aria-label={`Remove ${symbol} from watchlist`}
                          className="w-5 h-6 inline-flex items-center justify-center opacity-60 group-hover:opacity-100 text-muted-foreground hover:text-rose-400 transition-opacity cursor-pointer shrink-0"
                        >
                          <X className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </div>

                    {/* Inline Move-to-Section Picker Strip (touch & desktop friendly) */}
                    {isMoveOpen && onMoveSymbolToSection && (
                      <div
                        data-testid={`watchlist-move-menu-${symbol}`}
                        className="px-3 py-1.5 bg-background/80 border-t border-border flex flex-wrap items-center gap-1"
                      >
                        <span className="text-[10px] text-muted-foreground mr-1">Move to:</span>
                        <button
                          type="button"
                          onClick={() => {
                            onMoveSymbolToSection(symbol, null);
                            setMovingSymbol(null);
                          }}
                          className={`px-2 py-0.5 rounded text-[10px] font-semibold transition-colors cursor-pointer ${
                            currentSectionId === null
                              ? 'bg-chart-2/20 text-chart-1 ring-1 ring-chart-2/50'
                              : 'bg-secondary text-muted-foreground hover:text-foreground'
                          }`}
                        >
                          Top
                        </button>
                        {sections.map((sec) => {
                          const active = currentSectionId === sec.id;
                          return (
                            <button
                              key={sec.id}
                              type="button"
                              onClick={() => {
                                onMoveSymbolToSection(symbol, sec.id);
                                setMovingSymbol(null);
                              }}
                              className={`px-2 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wide transition-colors cursor-pointer ${
                                active
                                  ? 'bg-chart-2/20 text-chart-1 ring-1 ring-chart-2/50'
                                  : 'bg-secondary text-foreground hover:bg-accent'
                              }`}
                            >
                              {sec.name}
                            </button>
                          );
                        })}
                      </div>
                    )}
                    {isDropAfter && (
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute bottom-0 inset-x-1 h-[2px] bg-chart-1 shadow-[0_0_6px_rgba(129,140,248,0.85)] z-20 rounded-full"
                      />
                    )}
                  </div>
                );
              };

              return (
                <div>
                  {/* Top / Ungrouped Symbols (drop target when dragging out of a section) */}
                  <div
                    data-watchlist-section-drop="__top__"
                    onDragOver={(e) => {
                      if (!draggedSymbol) return;
                      e.preventDefault();
                      setDragOverTarget('__top__');
                    }}
                    onDragLeave={() => {
                      if (dragOverTarget === '__top__') setDragOverTarget(null);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      handleDropOnSection(null);
                    }}
                    className={`divide-y divide-border/60 ${
                      dragOverTarget === '__top__' ? 'ring-1 ring-inset ring-chart-2/60 bg-chart-2/10' : ''
                    }`}
                  >
                    {ungroupedSymbols.map((sym) => renderSymbolRow(sym, null))}
                  </div>

                  {/* Custom Collapsible & Renamable Sections (e.g. PERP, 1K POS, IN POS 10K, TA) */}
                  {sortedSections.map((sec) => {
                    const isEditing = editingSectionId === sec.id;
                    const isDropHot = dragOverTarget === sec.id;
                    return (
                      <div
                        key={sec.id}
                        data-testid={`watchlist-section-${sec.id}`}
                        data-watchlist-section-drop={sec.id}
                        onDragOver={(e) => {
                          if (!draggedSymbol) return;
                          e.preventDefault();
                          setDragOverTarget(sec.id);
                        }}
                        onDragLeave={() => {
                          if (dragOverTarget === sec.id) setDragOverTarget(null);
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          handleDropOnSection(sec.id);
                        }}
                        className={`border-t border-border ${
                          isDropHot ? 'ring-1 ring-inset ring-chart-2/70 bg-chart-2/10' : ''
                        }`}
                      >
                        <div className="group/sec flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 bg-secondary/45 hover:bg-secondary/80 transition-colors">
                          <button
                            type="button"
                            onClick={() => onToggleSectionCollapsed?.(sec.id)}
                            aria-expanded={!sec.collapsed}
                            aria-label={`${sec.collapsed ? 'Expand' : 'Collapse'} section ${sec.name}`}
                            className="w-5 h-5 inline-flex items-center justify-center text-muted-foreground hover:text-foreground cursor-pointer shrink-0"
                          >
                            {sec.collapsed ? (
                              <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                            )}
                          </button>

                          {isEditing ? (
                            <div className="flex-1 flex items-center gap-1 min-w-0">
                              <input
                                ref={editSectionInputRef}
                                type="text"
                                data-testid={`watchlist-section-rename-input-${sec.id}`}
                                value={editingSectionName}
                                onChange={(e) => setEditingSectionName(e.target.value)}
                                onBlur={commitRenameSection}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    commitRenameSection();
                                  } else if (e.key === 'Escape') {
                                    setEditingSectionId(null);
                                    setEditingSectionName('');
                                  }
                                }}
                                aria-label={`Rename section ${sec.name}`}
                                className="flex-1 min-w-0 bg-background border border-chart-2/60 rounded px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-foreground focus:outline-none"
                              />
                              <button
                                type="button"
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={commitRenameSection}
                                aria-label="Save section name"
                                className="p-0.5 text-emerald-400 hover:text-emerald-300 cursor-pointer shrink-0"
                              >
                                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => onToggleSectionCollapsed?.(sec.id)}
                              onDoubleClick={(e) => {
                                e.stopPropagation();
                                if (onRenameSection) startRenameSection(sec.id, sec.name);
                              }}
                              title="Click to toggle · Double-click to rename"
                              className="flex-1 flex items-center gap-1.5 text-left min-w-0 cursor-pointer"
                            >
                              <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground group-hover/sec:text-foreground truncate">
                                {sec.name}
                              </span>
                              <span className="text-[10px] font-mono-tabular text-muted-foreground/70 shrink-0">
                                {sec.sortedSymbols.length}
                              </span>
                            </button>
                          )}

                          {!isEditing && onRenameSection && (
                            <button
                              type="button"
                              data-testid={`watchlist-section-rename-btn-${sec.id}`}
                              onClick={() => startRenameSection(sec.id, sec.name)}
                              aria-label={`Rename section ${sec.name}`}
                              title="Rename section"
                              className="w-5 h-5 inline-flex items-center justify-center text-muted-foreground opacity-75 group-hover/sec:opacity-100 hover:text-chart-1 cursor-pointer shrink-0"
                            >
                              <Pencil className="w-3 h-3" aria-hidden="true" />
                            </button>
                          )}

                          {!isEditing && onDeleteSection && (
                            <button
                              type="button"
                              data-testid={`watchlist-section-delete-btn-${sec.id}`}
                              onClick={() => onDeleteSection(sec.id)}
                              aria-label={`Delete section ${sec.name}`}
                              title="Delete section (keeps symbols in watchlist)"
                              className="w-5 h-5 inline-flex items-center justify-center text-muted-foreground opacity-75 group-hover/sec:opacity-100 hover:text-rose-400 cursor-pointer shrink-0"
                            >
                              <Trash2 className="w-3 h-3" aria-hidden="true" />
                            </button>
                          )}
                        </div>

                        {!sec.collapsed && (
                          <div className="divide-y divide-border/60">
                            {sec.sortedSymbols.length === 0 ? (
                              <div className="px-8 py-2 text-[10px] text-muted-foreground italic">
                                Empty section — tap the move icon or drag pairs here
                              </div>
                            ) : (
                              sec.sortedSymbols.map((sym) => renderSymbolRow(sym, sec.id))
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })()
          )}
        </div>
      )}
      <RedListContextMenu
        menu={redListMenu}
        isRedFlagged={redListMenu ? redFlagSet.has(redListMenu.symbol) : false}
        onToggleRedFlag={onToggleRedFlagSymbol}
        onClose={closeRedListMenu}
      />
    </div>
  );
});
