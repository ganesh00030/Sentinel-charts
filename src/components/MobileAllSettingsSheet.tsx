import {
  ArrowLeftRight,
  Bell,
  Bot,
  Calendar,
  Camera,
  CandlestickChart,
  Clock,
  Download,
  FileText,
  List,
  Maximize2,
  PenTool,
  PlayCircle,
  Search,
  Settings,
  SlidersHorizontal,
  User,
  X,
} from 'lucide-react';
import type { ChartType, TradingSessionSettings, UserProfile } from '../../shared/types';
import { TradingViewIndicatorsIcon } from './SentinelLogoIcon';

interface MobileAllSettingsSheetProps {
  open: boolean;
  chartType: ChartType;
  sessionSettings: TradingSessionSettings;
  isFullscreen: boolean;
  user: UserProfile | null;
  firebaseUsername?: string | null;
  onChangeChartType: (ct: ChartType) => void;
  onToggleSessionClock: () => void;
  onToggleSessionBoxes: () => void;
  onOpenChartSettings: () => void;
  onOpenWorkspaceSettings: () => void;
  onOpenGoToDate: () => void;
  onOpenIndicators: () => void;
  onOpenDrawings: () => void;
  onOpenTradePanel: () => void;
  onOpenAiBot: () => void;
  onOpenSnapshot: () => void;
  onToggleReplay: () => void;
  onToggleFullscreen: () => void;
  onOpenAlerts: () => void;
  onOpenNotes: () => void;
  onOpenWatchlist: () => void;
  onOpenSymbolSearch: () => void;
  onOpenAuth: () => void;
  onClose: () => void;
}

const CHART_TYPE_OPTIONS: Array<{ id: ChartType; label: string }> = [
  { id: 'candles', label: 'Candles' },
  { id: 'volume_candles', label: 'Volume Candles' },
  { id: 'footprint', label: 'Footprint' },
  { id: 'hollow', label: 'Hollow' },
  { id: 'bars', label: 'Bars' },
  { id: 'line', label: 'Line' },
  { id: 'area', label: 'Area' },
  { id: 'heikin_ashi', label: 'Heikin Ashi' },
];

/**
 * Comprehensive "All Settings & Tools" sheet opened via the horizontal 3-dots (⋯) icon
 * in the compact mobile roller bar, exposing every app setting and tool cleanly.
 */
export function MobileAllSettingsSheet({
  open,
  chartType,
  sessionSettings,
  isFullscreen,
  user,
  firebaseUsername = null,
  onChangeChartType,
  onToggleSessionClock,
  onToggleSessionBoxes,
  onOpenChartSettings,
  onOpenWorkspaceSettings,
  onOpenGoToDate,
  onOpenIndicators,
  onOpenDrawings,
  onOpenTradePanel,
  onOpenAiBot,
  onOpenSnapshot,
  onToggleReplay,
  onToggleFullscreen,
  onOpenAlerts,
  onOpenNotes,
  onOpenWatchlist,
  onOpenSymbolSearch,
  onOpenAuth,
  onClose,
}: MobileAllSettingsSheetProps) {
  if (!open) return null;

  const runAndClose = (fn: () => void) => {
    onClose();
    fn();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="All App Settings and Tools"
      data-testid="mobile-all-settings-sheet"
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/70 flex items-end sm:items-center justify-center sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-md max-h-[84dvh] bg-[#0d1118] border-t sm:border border-[#242e40] rounded-t-2xl sm:rounded-xl shadow-2xl flex flex-col overflow-hidden"
      >
        <div className="px-4 py-3 border-b border-[#1a2232] flex items-center justify-between">
          <div>
            <h2 className="font-sentinel text-sm font-bold tracking-wider uppercase text-[#f1f5f9]">
              All Settings & Tools
            </h2>
            <p className="text-[11px] text-[#8b96a8]">
              Chart settings, candle styles, sessions, trading & backup
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close all settings menu"
            className="p-1.5 rounded text-[#8b96a8] hover:text-[#f1f5f9] cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-3.5 space-y-4">
          {/* Candle Style Selector (includes Volume Candles) */}
          <section className="space-y-2">
            <div className="flex items-center gap-1.5 text-[10px] font-sentinel font-bold uppercase tracking-wider text-[#8b96a8]">
              <CandlestickChart className="w-3.5 h-3.5 text-[#10b981]" aria-hidden="true" />
              <span>Chart Style</span>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {CHART_TYPE_OPTIONS.map((opt) => {
                const active = chartType === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      onChangeChartType(opt.id);
                      onClose();
                    }}
                    className={`px-2 py-1.5 rounded border text-[11px] font-medium transition-colors cursor-pointer truncate ${
                      active
                        ? 'bg-[#10b981]/15 border-[#10b981] text-[#10b981] font-semibold'
                        : 'bg-[#07090e] border-[#1e293b] text-[#cbd5e1] hover:border-[#334155]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </section>

          {/* Primary Chart & App Settings */}
          <section className="space-y-1.5">
            <div className="text-[10px] font-sentinel font-bold uppercase tracking-wider text-[#8b96a8]">
              Chart & App Settings
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => runAndClose(onOpenChartSettings)}
                className="flex items-center gap-2 px-3 py-2.5 rounded-lg bg-[#07090e] border border-[#1e293b] hover:border-[#10b981] text-left text-xs text-[#f1f5f9] cursor-pointer"
              >
                <SlidersHorizontal className="w-4 h-4 text-[#10b981] shrink-0" aria-hidden="true" />
                <span className="truncate font-medium">Chart Settings</span>
              </button>

              <button
                type="button"
                onClick={() => runAndClose(onOpenWorkspaceSettings)}
                className="flex items-center gap-2 px-3 py-2.5 rounded-lg bg-[#07090e] border border-[#1e293b] hover:border-[#10b981] text-left text-xs text-[#f1f5f9] cursor-pointer"
              >
                <Download className="w-4 h-4 text-[#38bdf8] shrink-0" aria-hidden="true" />
                <span className="truncate font-medium">Backup & Auto-Save</span>
              </button>

              <button
                type="button"
                onClick={() => runAndClose(onOpenGoToDate)}
                className="flex items-center gap-2 px-3 py-2.5 rounded-lg bg-[#07090e] border border-[#1e293b] hover:border-[#10b981] text-left text-xs text-[#f1f5f9] cursor-pointer"
              >
                <Calendar className="w-4 h-4 text-[#00e0ff] shrink-0" aria-hidden="true" />
                <span className="truncate font-medium">Go to Date</span>
              </button>

              <button
                type="button"
                onClick={() => runAndClose(onToggleFullscreen)}
                className="flex items-center gap-2 px-3 py-2.5 rounded-lg bg-[#07090e] border border-[#1e293b] hover:border-[#10b981] text-left text-xs text-[#f1f5f9] cursor-pointer"
              >
                <Maximize2 className="w-4 h-4 text-[#94a3b8] shrink-0" aria-hidden="true" />
                <span className="truncate font-medium">
                  {isFullscreen ? 'Exit Fullscreen' : 'Fullscreen Chart'}
                </span>
              </button>
            </div>

            {/* Inline Trading Sessions Toggles */}
            <div className="bg-[#07090e] border border-[#1e293b] rounded-lg px-3 py-2 space-y-2 mt-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-2 text-[#cbd5e1]">
                  <Clock className="w-3.5 h-3.5 text-[#ec4899]" aria-hidden="true" />
                  <span>Running Session Progress Pill</span>
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={sessionSettings.showClock}
                  onClick={onToggleSessionClock}
                  className={`relative inline-flex h-4 w-8 items-center rounded-full transition-colors cursor-pointer ${
                    sessionSettings.showClock ? 'bg-[#10b981]' : 'bg-[#2a3447]'
                  }`}
                >
                  <span
                    className={`inline-block h-3 w-3 transform rounded-full bg-white transition-transform ${
                      sessionSettings.showClock ? 'translate-x-4' : 'translate-x-0.5'
                    }`}
                  />
                </button>
              </div>
              <div className="flex items-center justify-between text-xs border-t border-[#141b28] pt-2">
                <span className="text-[#cbd5e1] pl-5">Session Boxes on Chart</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={sessionSettings.showSessionBoxes}
                  onClick={onToggleSessionBoxes}
                  className={`relative inline-flex h-4 w-8 items-center rounded-full transition-colors cursor-pointer ${
                    sessionSettings.showSessionBoxes ? 'bg-[#10b981]' : 'bg-[#2a3447]'
                  }`}
                >
                  <span
                    className={`inline-block h-3 w-3 transform rounded-full bg-white transition-transform ${
                      sessionSettings.showSessionBoxes ? 'translate-x-4' : 'translate-x-0.5'
                    }`}
                  />
                </button>
              </div>
            </div>
          </section>

          {/* Trading, Analysis & Workspace Tools */}
          <section className="space-y-1.5">
            <div className="text-[10px] font-sentinel font-bold uppercase tracking-wider text-[#8b96a8]">
              Trading & Analysis Tools
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => runAndClose(onOpenTradePanel)}
                className="flex items-center gap-2 px-3 py-2 rounded-lg bg-[#07090e] border border-[#1e293b] hover:border-[#10b981] text-left text-xs text-[#f1f5f9] cursor-pointer"
              >
                <ArrowLeftRight className="w-4 h-4 text-[#10b981] shrink-0" aria-hidden="true" />
                <span className="truncate">Trade (Paper/Bybit)</span>
              </button>

              <button
                type="button"
                onClick={() => runAndClose(onOpenIndicators)}
                className="flex items-center gap-2 px-3 py-2 rounded-lg bg-[#07090e] border border-[#1e293b] hover:border-[#10b981] text-left text-xs text-[#f1f5f9] cursor-pointer"
              >
                <TradingViewIndicatorsIcon className="w-4 h-4 text-[#10b981] shrink-0" />
                <span className="truncate">Indicators & SMC</span>
              </button>

              <button
                type="button"
                onClick={() => runAndClose(onOpenDrawings)}
                className="flex items-center gap-2 px-3 py-2 rounded-lg bg-[#07090e] border border-[#1e293b] hover:border-[#10b981] text-left text-xs text-[#f1f5f9] cursor-pointer"
              >
                <PenTool className="w-4 h-4 text-[#cbd5e1] shrink-0" aria-hidden="true" />
                <span className="truncate">Drawings & Favs</span>
              </button>

              <button
                type="button"
                onClick={() => runAndClose(onOpenAiBot)}
                className="flex items-center gap-2 px-3 py-2 rounded-lg bg-[#07090e] border border-[#1e293b] hover:border-[#38bdf8] text-left text-xs text-[#f1f5f9] cursor-pointer"
              >
                <Bot className="w-4 h-4 text-[#38bdf8] shrink-0" aria-hidden="true" />
                <span className="truncate">AI Chart Bot</span>
              </button>

              <button
                type="button"
                onClick={() => runAndClose(onOpenSnapshot)}
                className="flex items-center gap-2 px-3 py-2 rounded-lg bg-[#07090e] border border-[#1e293b] hover:border-[#10b981] text-left text-xs text-[#f1f5f9] cursor-pointer"
              >
                <Camera className="w-4 h-4 text-[#94a3b8] shrink-0" aria-hidden="true" />
                <span className="truncate">Snapshot & Share</span>
              </button>

              <button
                type="button"
                onClick={() => runAndClose(onToggleReplay)}
                className="flex items-center gap-2 px-3 py-2 rounded-lg bg-[#07090e] border border-[#1e293b] hover:border-[#00e0ff] text-left text-xs text-[#f1f5f9] cursor-pointer"
              >
                <PlayCircle className="w-4 h-4 text-[#00e0ff] shrink-0" aria-hidden="true" />
                <span className="truncate">Bar Replay</span>
              </button>

              <button
                type="button"
                onClick={() => runAndClose(onOpenAlerts)}
                className="flex items-center gap-2 px-3 py-2 rounded-lg bg-[#07090e] border border-[#1e293b] hover:border-[#00e0ff] text-left text-xs text-[#f1f5f9] cursor-pointer"
              >
                <Bell className="w-4 h-4 text-[#00e0ff] shrink-0" aria-hidden="true" />
                <span className="truncate">SMC Alerts</span>
              </button>

              <button
                type="button"
                onClick={() => runAndClose(onOpenNotes)}
                className="flex items-center gap-2 px-3 py-2 rounded-lg bg-[#07090e] border border-[#1e293b] hover:border-[#10b981] text-left text-xs text-[#f1f5f9] cursor-pointer"
              >
                <FileText className="w-4 h-4 text-[#94a3b8] shrink-0" aria-hidden="true" />
                <span className="truncate">Analysis Notes</span>
              </button>

              <button
                type="button"
                onClick={() => runAndClose(onOpenWatchlist)}
                className="flex items-center gap-2 px-3 py-2 rounded-lg bg-[#07090e] border border-[#1e293b] hover:border-[#10b981] text-left text-xs text-[#f1f5f9] cursor-pointer"
              >
                <List className="w-4 h-4 text-[#cbd5e1] shrink-0" aria-hidden="true" />
                <span className="truncate">Watchlists</span>
              </button>

              <button
                type="button"
                onClick={() => runAndClose(onOpenSymbolSearch)}
                className="flex items-center gap-2 px-3 py-2 rounded-lg bg-[#07090e] border border-[#1e293b] hover:border-[#10b981] text-left text-xs text-[#f1f5f9] cursor-pointer"
              >
                <Search className="w-4 h-4 text-[#cbd5e1] shrink-0" aria-hidden="true" />
                <span className="truncate">Search Perps</span>
              </button>
            </div>
          </section>

          {/* Account */}
          <button
            type="button"
            onClick={() => runAndClose(onOpenAuth)}
            className="w-full flex items-center justify-between px-3 py-2.5 rounded-lg bg-[#111827] border border-[#1e293b] hover:border-[#10b981] text-xs cursor-pointer"
          >
            <span className="inline-flex items-center gap-2 text-[#f1f5f9] font-medium">
              <User className="w-4 h-4 text-[#10b981]" aria-hidden="true" />
              <span>
                {user
                  ? firebaseUsername
                    ? `@${firebaseUsername} · Set Username`
                    : 'Firebase Account · Set Username'
                  : 'Sign In / Cloud Sync'}
              </span>
            </span>
            <Settings className="w-3.5 h-3.5 text-[#8b96a8]" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}
