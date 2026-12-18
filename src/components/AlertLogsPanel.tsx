import { memo, useState, useMemo } from 'react';
import { History, Search, Trash2, ExternalLink } from 'lucide-react';
import type { AlertLogRecord } from '../../shared/types';
import type { MutedAlertFilters } from '../lib/alertToastFilters';
import { formatPrice } from '../lib/format';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';

interface AlertLogsPanelProps {
  alertLogs: AlertLogRecord[];
  priceScale: number;
  onSelectSymbol?: (symbol: string) => void;
  onClearLogs?: () => void;
  mutedAlertFilters?: MutedAlertFilters;
  onUnmuteAlertRule?: (ruleId: string) => void;
  onUnmuteAlertEvent?: (eventId: string) => void;
  onClearMutedAlertFilters?: () => void;
}

function formatLogTimestamp(isoOrMs?: string | number | null): string {
  if (isoOrMs === undefined || isoOrMs === null || isoOrMs === '') return 'Just now';
  const d = new Date(isoOrMs);
  if (Number.isNaN(d.getTime())) return String(isoOrMs);
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) {
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
  }
  return `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${d.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })}`;
}

function AlertLogsPanelView({
  alertLogs,
  priceScale,
  onSelectSymbol,
  onClearLogs,
  mutedAlertFilters,
  onClearMutedAlertFilters,
}: AlertLogsPanelProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [symbolFilter, setSymbolFilter] = useState<string>('all');
  const [channelFilter, setChannelFilter] = useState<string>('all');

  const symbolsList = useMemo(() => {
    const set = new Set<string>();
    for (const log of alertLogs) {
      if (log.symbol) set.add(log.symbol);
    }
    return Array.from(set).sort();
  }, [alertLogs]);

  const filteredLogs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return alertLogs.filter((log) => {
      if (symbolFilter !== 'all' && log.symbol !== symbolFilter) return false;
      if (channelFilter !== 'all' && !log.deliveredChannels?.includes(channelFilter)) return false;
      if (!q) return true;
      if ((log.symbol ?? '').toLowerCase().includes(q)) return true;
      if ((log.message ?? '').toLowerCase().includes(q)) return true;
      if (log.ruleName && log.ruleName.toLowerCase().includes(q)) return true;
      if (log.note && log.note.toLowerCase().includes(q)) return true;
      return false;
    });
  }, [alertLogs, searchQuery, symbolFilter, channelFilter]);

  return (
    <div
      data-testid="alert-logs-panel"
      className="flex-1 flex flex-col min-h-0 min-w-0 w-full bg-background text-foreground overflow-hidden"
    >
      {/* Header Bar */}
      <div className="px-3.5 py-2.5 border-b border-border bg-card/85 shrink-0 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-[var(--chart-1)]/15 border border-[var(--chart-2)]/40 flex items-center justify-center text-[var(--chart-1)]">
            <History className="w-4 h-4" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-xs font-semibold uppercase tracking-wider text-foreground inline-flex items-center gap-2">
              <span>Alert Trigger Logs</span>
              <Badge className="font-mono-tabular text-[10px] px-1.5 py-0.2 bg-primary/20 text-[var(--chart-1)] border border-[var(--chart-2)]/50">
                {alertLogs.length}
              </Badge>
            </h2>
            <p className="text-[11px] text-muted-foreground leading-none mt-0.5">
              Real-time dispatch audit trail &amp; multi-channel delivery history
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {onClearLogs && alertLogs.length > 0 && (
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={onClearLogs}
              className="h-7 px-2.5 text-[11px] font-medium text-muted-foreground hover:text-destructive hover:border-destructive/40"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Clear Logs</span>
            </Button>
          )}
        </div>
      </div>

      {/* Filter / Search Bar */}
      <div className="px-3.5 py-2 border-b border-border/80 bg-card/45 shrink-0 flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search
            className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <Input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search logs by symbol, event, rule or note..."
            aria-label="Search logs"
            className="w-full h-8 pl-8 pr-7 text-xs bg-card/90"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground text-xs"
            >
              ✕
            </button>
          )}
        </div>

        {symbolsList.length > 0 && (
          <select
            value={symbolFilter}
            onChange={(e) => setSymbolFilter(e.target.value)}
            aria-label="Filter logs by symbol"
            className="h-8 px-2.5 rounded-md border border-border bg-card text-xs text-foreground font-mono-tabular"
          >
            <option value="all">All Symbols ({symbolsList.length})</option>
            {symbolsList.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        )}

        <select
          value={channelFilter}
          onChange={(e) => setChannelFilter(e.target.value)}
          aria-label="Filter logs by channel"
          className="h-8 px-2.5 rounded-md border border-border bg-card text-xs text-foreground"
        >
          <option value="all">All Channels</option>
          <option value="in_app">In-App</option>
          <option value="telegram">Telegram</option>
          <option value="fcm">FCM Push</option>
        </select>
      </div>

      {/* Muted alert filters strip if present */}
      {mutedAlertFilters &&
        mutedAlertFilters.ruleIds.length + mutedAlertFilters.eventIds.length > 0 && (
          <div className="px-3.5 py-2 bg-amber-500/10 border-b border-amber-500/30 flex items-center justify-between gap-2 text-xs">
            <span className="text-amber-300 font-mono-tabular">
              {mutedAlertFilters.ruleIds.length + mutedAlertFilters.eventIds.length} alert rule(s) muted for toasts.
            </span>
            {onClearMutedAlertFilters && (
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={onClearMutedAlertFilters}
                className="h-6 px-2 text-[10.5px] border-amber-500/40 text-amber-300 hover:bg-amber-500/20"
              >
                Clear Mutes
              </Button>
            )}
          </div>
        )}

      {/* Log Cards List */}
      <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden p-3.5 space-y-2.5">
        {filteredLogs.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 px-4 text-center space-y-3 rounded-xl border border-dashed border-border bg-card/40">
            <div className="w-12 h-12 rounded-full bg-accent flex items-center justify-center text-muted-foreground">
              <History className="w-6 h-6" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <h3 className="text-sm font-semibold text-foreground">No Alert Logs Found</h3>
              <p className="text-xs text-muted-foreground max-w-sm">
                {alertLogs.length === 0
                  ? 'Triggered SMC and price alert events will be recorded here in real time.'
                  : 'No logs match your current search or filter criteria.'}
              </p>
            </div>
            {alertLogs.length > 0 && (
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={() => {
                  setSearchQuery('');
                  setSymbolFilter('all');
                  setChannelFilter('all');
                }}
              >
                Reset Filters
              </Button>
            )}
          </div>
        ) : (
          filteredLogs.map((log) => {
            const hasSymbol = Boolean(log.symbol);
            const priceStr =
              typeof log.triggerPrice === 'number' && Number.isFinite(log.triggerPrice)
                ? formatPrice(log.triggerPrice, priceScale)
                : null;
            return (
              <div
                key={log.id}
                className="rounded-xl border border-border/85 bg-card/85 hover:border-[var(--chart-2)]/50 transition-all p-3 space-y-2 shadow-xs"
              >
                {/* Top Row: Symbol, Time, Direction / Timeframe */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {hasSymbol ? (
                      <button
                        type="button"
                        onClick={() => onSelectSymbol?.(log.symbol)}
                        className="font-mono-tabular font-bold text-xs text-[var(--chart-1)] hover:underline inline-flex items-center gap-1 cursor-pointer"
                        title="Open symbol on chart"
                      >
                        <span>{log.symbol}</span>
                        <ExternalLink className="w-3 h-3 opacity-70" aria-hidden="true" />
                      </button>
                    ) : (
                      <span className="font-mono-tabular font-bold text-xs text-foreground">Alert</span>
                    )}

                    {log.timeframe && (
                      <Badge className="font-mono-tabular text-[9.5px] px-1.5 py-0.2 bg-accent text-muted-foreground">
                        {log.timeframe}
                      </Badge>
                    )}

                    {log.direction && (
                      <Badge
                        className={`font-mono-tabular text-[9.5px] px-1.5 py-0.2 uppercase ${
                          log.direction === 'bullish'
                            ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                            : 'bg-rose-500/15 text-rose-400 border-rose-500/30'
                        }`}
                      >
                        {log.direction}
                      </Badge>
                    )}
                  </div>

                  <span className="font-mono-tabular text-[11px] text-muted-foreground flex items-center gap-1 shrink-0">
                    <span>{formatLogTimestamp(log.triggeredAt)}</span>
                  </span>
                </div>

                {/* Middle Row: Message & Rule Name */}
                <div className="space-y-1">
                  <p className="text-xs font-medium text-foreground leading-snug">
                    {log.message}
                  </p>
                  {log.ruleName && (
                    <p className="text-[10.5px] font-mono-tabular text-muted-foreground">
                      Rule: <span className="text-foreground">{log.ruleName}</span>
                    </p>
                  )}
                  {log.note && (
                    <p className="text-[11px] text-muted-foreground italic bg-background/50 px-2 py-1 rounded border border-border/50">
                      &ldquo;{log.note}&rdquo;
                    </p>
                  )}
                </div>

                {/* Bottom Row: Price & Delivered Channels */}
                <div className="pt-2 border-t border-border/60 flex items-center justify-between gap-2 text-[11px]">
                  {priceStr ? (
                    <span className="font-mono-tabular text-xs font-semibold text-foreground">
                      Trigger Price: <span className="text-[var(--chart-1)]">{priceStr}</span>
                    </span>
                  ) : (
                    <span />
                  )}

                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-[10px] text-muted-foreground font-mono-tabular">Delivered:</span>
                    {Array.isArray(log.deliveredChannels) && log.deliveredChannels.length > 0 ? (
                      log.deliveredChannels.map((ch) => (
                        <Badge
                          key={ch}
                          className="font-mono-tabular text-[9.5px] px-1.5 py-0.2 bg-emerald-500/15 text-emerald-400 border-emerald-500/30 capitalize"
                        >
                          {ch.replace('_', ' ')}
                        </Badge>
                      ))
                    ) : (
                      <Badge className="font-mono-tabular text-[9.5px] px-1.5 py-0.2 bg-accent text-muted-foreground">
                        In-App
                      </Badge>
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

export const AlertLogsPanel = memo(AlertLogsPanelView);
