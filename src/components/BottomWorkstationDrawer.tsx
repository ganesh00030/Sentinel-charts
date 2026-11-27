import { useState } from 'react';
import {
  Activity,
  Bell,
  ChevronDown,
  ChevronUp,
  Code2,
  Play,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AlertLogRecord,
  BybitKline,
  CustomIndicatorScript,
  ReplayClosedTrade,
  ReplayPosition,
} from '../../shared/types';
import { DEFAULT_CUSTOM_SCRIPT_CODE, evaluateCustomIndicator } from '../chart/indicators';
import { computeUnrealizedPnl } from '../chart/replay';
import { formatPrice } from '../lib/format';

export type BottomDrawerTab = 'replay' | 'alert_logs' | 'scripts';

interface BottomWorkstationDrawerProps {
  open: boolean;
  activeTab: BottomDrawerTab;
  scripts: CustomIndicatorScript[];
  activeKlines: BybitKline[];
  alertLogs: AlertLogRecord[];
  positions: ReplayPosition[];
  closedTrades: ReplayClosedTrade[];
  currentPricesBySymbol: Record<string, number>;
  replayStats: {
    realizedPnl: number;
    unrealizedPnl: number;
    equity: number;
    winRatePct: number;
    totalTrades: number;
  };
  onChangeTab: (tab: BottomDrawerTab) => void;
  onToggleOpen: () => void;
  onSaveScript: (script: { id?: string; name: string; sourceCode: string; enabled: boolean }) => void;
  onToggleScript: (id: string) => void;
  onDeleteScript: (id: string) => void;
  onClosePosition: (id: string) => void;
}

export function BottomWorkstationDrawer({
  open,
  activeTab,
  scripts,
  activeKlines,
  alertLogs,
  positions,
  closedTrades,
  currentPricesBySymbol,
  replayStats,
  onChangeTab,
  onToggleOpen,
  onSaveScript,
  onToggleScript,
  onDeleteScript,
  onClosePosition,
}: BottomWorkstationDrawerProps) {
  const [selectedId, setSelectedId] = useState<string | null>(scripts[0]?.id ?? null);
  const [name, setName] = useState(scripts[0]?.name ?? 'EMA 9/21 Midline');
  const [code, setCode] = useState(scripts[0]?.sourceCode ?? DEFAULT_CUSTOM_SCRIPT_CODE);
  const [runFeedback, setRunFeedback] = useState<string | null>(null);
  const [runError, setRunError] = useState<string | null>(null);

  const selectScript = (s: CustomIndicatorScript) => {
    setSelectedId(s.id);
    setName(s.name);
    setCode(s.sourceCode);
    setRunFeedback(null);
    setRunError(null);
  };

  const handleNew = () => {
    setSelectedId(null);
    setName('Custom Indicator');
    setCode(DEFAULT_CUSTOM_SCRIPT_CODE);
    setRunFeedback(null);
    setRunError(null);
  };

  const handleValidateAndApply = () => {
    const res = evaluateCustomIndicator(code, activeKlines);
    if (res.error) {
      setRunError(res.error);
      setRunFeedback(null);
      return;
    }
    setRunError(null);
    setRunFeedback(`Compiled "${res.output?.name}" · ${res.output?.data.length ?? 0} plotted points`);
    onSaveScript({
      id: selectedId ?? undefined,
      name: name.trim() || res.output?.name || 'Custom Script',
      sourceCode: code,
      enabled: true,
    });
  };

  const handleTabClick = (tab: BottomDrawerTab) => {
    if (activeTab === tab && open) {
      onToggleOpen();
    } else {
      onChangeTab(tab);
      if (!open) onToggleOpen();
    }
  };

  return (
    <section
      aria-label="Bottom workstation drawer"
      className="border-t sentinel-bar shrink-0"
    >
      {/* Tab Bar */}
      <div className="h-9 px-3 flex items-center justify-between gap-2">
        <div role="tablist" aria-label="Bottom workstation panels" className="flex items-center gap-1">
          <button
            type="button"
            role="tab"
            aria-selected={open && activeTab === 'replay'}
            onClick={() => handleTabClick('replay')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
              open && activeTab === 'replay'
                ? 'bg-[#00e0ff]/12 text-[#00e0ff] ring-1 ring-[#00e0ff]/35'
                : 'text-[#93a7c8] hover:text-[#e6eefc] hover:bg-[#162442]/55'
            }`}
          >
            <Activity className="w-3.5 h-3.5 text-[#f5bf35]" aria-hidden="true" />
            <span>Replay Positions</span>
            <span className="font-mono-tabular text-[11px] text-[#64779a]">({positions.length})</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={open && activeTab === 'alert_logs'}
            onClick={() => handleTabClick('alert_logs')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
              open && activeTab === 'alert_logs'
                ? 'bg-[#00e0ff]/12 text-[#00e0ff] ring-1 ring-[#00e0ff]/35'
                : 'text-[#93a7c8] hover:text-[#e6eefc] hover:bg-[#162442]/55'
            }`}
          >
            <Bell className="w-3.5 h-3.5 text-[#00ff9d]" aria-hidden="true" />
            <span>Alert Log</span>
            <span className="font-mono-tabular text-[11px] text-[#64779a]">({alertLogs.length})</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={open && activeTab === 'scripts'}
            onClick={() => handleTabClick('scripts')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
              open && activeTab === 'scripts'
                ? 'bg-[#00e0ff]/12 text-[#00e0ff] ring-1 ring-[#00e0ff]/35'
                : 'text-[#93a7c8] hover:text-[#e6eefc] hover:bg-[#162442]/55'
            }`}
          >
            <Code2 className="w-3.5 h-3.5 text-[#8b5cf6]" aria-hidden="true" />
            <span>Script Editor</span>
          </button>
        </div>

        <button
          type="button"
          onClick={onToggleOpen}
          aria-expanded={open}
          aria-label={open ? 'Collapse bottom drawer' : 'Expand bottom drawer'}
          className="text-[#93a7c8] hover:text-[#00e0ff] p-1 cursor-pointer"
        >
          {open ? (
            <ChevronDown className="w-4 h-4" aria-hidden="true" />
          ) : (
            <ChevronUp className="w-4 h-4" aria-hidden="true" />
          )}
        </button>
      </div>

      {/* Tab Body */}
      {open && activeTab === 'replay' && (
        <div className="h-56 border-t border-[rgba(110,150,215,0.22)] flex flex-col min-h-0 bg-[#04060d]">
          {/* Paper Account Summary Strip */}
          <div className="px-3 py-1.5 border-b border-[rgba(110,150,215,0.22)] bg-[#090f1e]/90 flex flex-wrap items-center gap-x-5 gap-y-1 text-xs font-mono-tabular">
            <span className="text-[#93a7c8]">
              Equity <strong className="text-[#e6eefc]">${replayStats.equity.toFixed(2)}</strong>
            </span>
            <span className="text-[#93a7c8]">
              Unrealized{' '}
              <strong className={replayStats.unrealizedPnl >= 0 ? 'text-[#00ff9d]' : 'text-[#ff4d6d]'}>
                {replayStats.unrealizedPnl >= 0 ? '+' : ''}${replayStats.unrealizedPnl.toFixed(2)}
              </strong>
            </span>
            <span className="text-[#93a7c8]">
              Realized{' '}
              <strong className={replayStats.realizedPnl >= 0 ? 'text-[#00ff9d]' : 'text-[#ff4d6d]'}>
                {replayStats.realizedPnl >= 0 ? '+' : ''}${replayStats.realizedPnl.toFixed(2)}
              </strong>
            </span>
            <span className="text-[#93a7c8]">
              Win Rate <strong className="text-[#e6eefc]">{replayStats.winRatePct.toFixed(0)}%</strong> ({replayStats.totalTrades})
            </span>
          </div>

          <div className="flex-1 grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-[rgba(110,150,215,0.22)] min-h-0 overflow-hidden">
            {/* Open Positions */}
            <div className="overflow-y-auto p-2.5">
              <div className="font-sentinel text-[11px] font-bold uppercase tracking-wider text-[#93a7c8] mb-1.5">
                Open Paper Positions ({positions.length})
              </div>
              {positions.length === 0 ? (
                <div className="text-xs text-[#64779a] py-4">
                  No open replay positions. Activate Replay mode to simulate Long/Short perpetual entries.
                </div>
              ) : (
                <div className="space-y-1.5">
                  {positions.map((pos) => {
                    const mark = currentPricesBySymbol[pos.symbol] ?? pos.entryPrice;
                    const { pnlUsdt, pnlPct } = computeUnrealizedPnl(pos, mark);
                    return (
                      <div
                        key={pos.id}
                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded sentinel-card text-xs font-mono-tabular"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={`font-sentinel font-bold uppercase ${
                              pos.side === 'long' ? 'text-[#00ff9d]' : 'text-[#ff4d6d]'
                            }`}
                          >
                            {pos.side}
                          </span>
                          <span className="text-[#e6eefc] font-semibold">{pos.symbol}</span>
                          <span className="text-[#93a7c8]">${pos.sizeUsdt}</span>
                          <span className="text-[#64779a]">@{formatPrice(pos.entryPrice, 2)}</span>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <span className={pnlUsdt >= 0 ? 'text-[#00ff9d]' : 'text-[#ff4d6d]'}>
                            {pnlUsdt >= 0 ? '+' : ''}${pnlUsdt.toFixed(2)} ({pnlPct >= 0 ? '+' : ''}
                            {pnlPct.toFixed(2)}%)
                          </span>
                          <button
                            type="button"
                            onClick={() => onClosePosition(pos.id)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] rounded bg-[#162442] text-[#e6eefc] hover:bg-[#ff4d6d] hover:text-white cursor-pointer"
                          >
                            <X className="w-3 h-3" aria-hidden="true" />
                            <span>Close</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Closed Trade Ledger */}
            <div className="overflow-y-auto p-2.5">
              <div className="font-sentinel text-[11px] font-bold uppercase tracking-wider text-[#93a7c8] mb-1.5">
                Closed Trade Ledger ({closedTrades.length})
              </div>
              {closedTrades.length === 0 ? (
                <div className="text-xs text-[#64779a] py-4">
                  Closed paper trades and SL/TP executions will appear here.
                </div>
              ) : (
                <div className="space-y-1.5">
                  {closedTrades.map((trade) => (
                    <div
                      key={`${trade.id}-${trade.closedAtTime}`}
                      className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded sentinel-card text-xs font-mono-tabular"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`font-sentinel font-bold uppercase ${
                            trade.side === 'long' ? 'text-[#00ff9d]' : 'text-[#ff4d6d]'
                          }`}
                        >
                          {trade.side}
                        </span>
                        <span className="text-[#e6eefc]">{trade.symbol}</span>
                        <span className="text-[#64779a] uppercase text-[10px]">{trade.reason.replace('_', ' ')}</span>
                      </div>
                      <span className={trade.pnlUsdt >= 0 ? 'text-[#00ff9d]' : 'text-[#ff4d6d]'}>
                        {trade.pnlUsdt >= 0 ? '+' : ''}${trade.pnlUsdt.toFixed(2)} ({trade.pnlPct >= 0 ? '+' : ''}
                        {trade.pnlPct.toFixed(2)}%)
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {open && activeTab === 'alert_logs' && (
        <div className="h-56 border-t border-[rgba(110,150,215,0.22)] overflow-y-auto bg-[#04060d] divide-y divide-[rgba(110,150,215,0.14)]">
          {alertLogs.length === 0 ? (
            <div className="p-6 text-center text-xs text-[#64779a]">
              No triggered alerts yet. Create an SMC Sentinel or Price alert and click Play to test live delivery.
            </div>
          ) : (
            alertLogs.map((log) => (
              <div
                key={log.id}
                className="px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs hover:bg-[#090f1e]/80"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="font-sentinel font-bold tracking-wide text-[#00e0ff] shrink-0">
                    {log.symbol}
                  </span>
                  <span className="text-[#e6eefc] truncate">{log.message}</span>
                </div>
                <div className="flex items-center gap-3 text-[11px] font-mono-tabular text-[#93a7c8] shrink-0">
                  <span>@{formatPrice(log.triggerPrice, 2)}</span>
                  <span className="text-[#64779a]">{log.deliveredChannels.join(', ')}</span>
                  <span>
                    {new Date(log.triggeredAt).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                    })}
                  </span>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {open && activeTab === 'scripts' && (
        <div className="h-56 border-t border-[rgba(110,150,215,0.22)] grid grid-cols-1 md:grid-cols-[220px_1fr] min-h-0">
          <div className="border-b md:border-b-0 md:border-r border-[rgba(110,150,215,0.22)] flex flex-col min-h-0 bg-[#090f1e]/90">
            <div className="px-3 py-2 border-b border-[rgba(110,150,215,0.22)] flex items-center justify-between">
              <span className="text-[11px] font-medium text-[#93a7c8]">Saved Scripts</span>
              <button
                type="button"
                onClick={handleNew}
                aria-label="Create new indicator script"
                className="inline-flex items-center gap-1 text-[11px] text-[#00e0ff] hover:underline cursor-pointer"
              >
                <Plus className="w-3 h-3" aria-hidden="true" />
                <span>New</span>
              </button>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-[rgba(110,150,215,0.14)]">
              {scripts.map((s) => (
                <div
                  key={s.id}
                  className={`px-3 py-2 flex items-center justify-between gap-2 text-xs ${
                    selectedId === s.id ? 'bg-[#00e0ff]/12' : 'hover:bg-[#162442]/45'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => selectScript(s)}
                    className="flex-1 text-left truncate text-[#e6eefc] cursor-pointer"
                  >
                    {s.name}
                  </button>
                  <input
                    type="checkbox"
                    checked={s.enabled}
                    onChange={() => onToggleScript(s.id)}
                    aria-label={`Toggle ${s.name} on chart`}
                    className="accent-[#00e0ff] cursor-pointer"
                  />
                  <button
                    type="button"
                    onClick={() => onDeleteScript(s.id)}
                    aria-label={`Delete ${s.name}`}
                    className="text-[#93a7c8] hover:text-[#ff4d6d] cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="flex flex-col min-h-0 bg-[#04060d]">
            <div className="px-3 py-1.5 border-b border-[rgba(110,150,215,0.22)] flex flex-wrap items-center justify-between gap-2">
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                aria-label="Indicator script name"
                className="bg-[#040914] border border-[rgba(110,150,215,0.26)] rounded px-2.5 py-1 text-xs text-[#e6eefc] w-52 focus:outline-none focus:border-[#00e0ff]"
              />

              <div className="flex items-center gap-2">
                {runError && (
                  <span className="text-[11px] text-[#ff4d6d]" role="alert">
                    {runError}
                  </span>
                )}
                {runFeedback && (
                  <span className="text-[11px] text-[#00ff9d]" role="status">
                    {runFeedback}
                  </span>
                )}
                <button
                  type="button"
                  onClick={handleValidateAndApply}
                  className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-bold rounded sentinel-grad-btn cursor-pointer"
                >
                  <Play className="w-3 h-3" aria-hidden="true" />
                  <span>Save & Plot</span>
                </button>
              </div>
            </div>

            <textarea
              value={code}
              onChange={(e) => setCode(e.target.value)}
              spellCheck={false}
              aria-label="Custom JavaScript indicator source code"
              className="flex-1 w-full bg-[#04060d] text-[#e6eefc] font-mono-tabular text-xs p-3 resize-none focus:outline-none"
            />
          </div>
        </div>
      )}
    </section>
  );
}
