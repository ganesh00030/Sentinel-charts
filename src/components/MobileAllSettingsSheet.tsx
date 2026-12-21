import {
  ArrowLeftRight,
  BarChart3,
  Bell,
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
  Sparkles,
  User,
  X,
} from 'lucide-react';
import type { ChartType, TradingSessionSettings, UserProfile } from '../../shared/types';
import { TradingViewIndicatorsIcon } from './SentinelLogoIcon';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { ScrollArea } from '@/components/ui/scroll-area';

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
  onOpenAppUpdates?: () => void;
  updateAvailable?: boolean;
  onOpenGoToDate: () => void;
  onOpenIndicators: () => void;
  onOpenDrawings: () => void;
  onOpenTradePanel: () => void;
  onOpenSnapshot: () => void;
  onToggleReplay: () => void;
  onToggleFullscreen: () => void;
  onOpenAlerts: () => void;
  onOpenNotes: () => void;
  onOpenWatchlist: () => void;
  onOpenSymbolSearch: () => void;
  onOpenBacktester?: () => void;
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
  onOpenAppUpdates,
  updateAvailable = false,
  onOpenGoToDate,
  onOpenIndicators,
  onOpenDrawings,
  onOpenTradePanel,
  onOpenSnapshot,
  onToggleReplay,
  onToggleFullscreen,
  onOpenAlerts,
  onOpenNotes,
  onOpenWatchlist,
  onOpenSymbolSearch,
  onOpenBacktester,
  onOpenAuth,
  onClose,
}: MobileAllSettingsSheetProps) {
  const runAndClose = (fn: () => void) => {
    onClose();
    fn();
  };

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => !nextOpen && onClose()}>
      <DialogContent
        showCloseButton={false}
        aria-label="All App Settings and Tools"
        data-testid="mobile-all-settings-sheet"
        className="w-full sm:max-w-md max-h-[84dvh] min-h-0 p-0 gap-0 bg-popover text-popover-foreground border-t sm:border border-border rounded-t-2xl sm:rounded-xl shadow-2xl flex flex-col overflow-hidden max-sm:top-auto max-sm:bottom-0 max-sm:left-0 max-sm:right-0 max-sm:translate-x-0 max-sm:translate-y-0 max-sm:max-w-full"
      >
        <div className="sm:hidden flex justify-center pt-2.5 pb-0.5 shrink-0">
          <span className="w-10 h-1 rounded-full bg-muted-foreground/30" aria-hidden="true" />
        </div>

        <div className="px-4 py-3 border-b border-border flex items-center justify-between shrink-0">
          <div>
            <h2 className="text-sm font-bold tracking-wider uppercase text-foreground">
              All Settings & Tools
            </h2>
            <p className="text-[11px] text-muted-foreground">
              Chart settings, candle styles, sessions, trading & backup
            </p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            onClick={onClose}
            aria-label="Close all settings menu"
            className="text-muted-foreground hover:text-foreground"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </Button>
        </div>

        <ScrollArea className="flex-1 min-h-0">
          <div className="p-3.5 pb-6 pb-safe space-y-4">
            {/* Candle Style Selector */}
            <section className="space-y-2">
              <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                <CandlestickChart className="w-3.5 h-3.5 text-chart-2" aria-hidden="true" />
                <span>Chart Style</span>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {CHART_TYPE_OPTIONS.map((opt) => {
                  const active = chartType === opt.id;
                  return (
                    <Button
                      key={opt.id}
                      type="button"
                      variant={active ? 'default' : 'outline'}
                      size="sm"
                      onClick={() => {
                        onChangeChartType(opt.id);
                        onClose();
                      }}
                      className={`px-2 text-[11px] font-medium truncate ${
                        active
                          ? 'bg-primary text-primary-foreground border-primary font-semibold'
                          : 'bg-background/60 border-border text-foreground hover:bg-accent'
                      }`}
                    >
                      {opt.label}
                    </Button>
                  );
                })}
              </div>
            </section>

            {/* Primary Chart & App Settings */}
            <section className="space-y-1.5">
              <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                Chart & App Settings
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => runAndClose(onOpenChartSettings)}
                  className="justify-start gap-2 px-3 py-2.5 h-auto rounded-lg bg-background/60 border-border hover:border-chart-2 text-xs text-foreground"
                >
                  <SlidersHorizontal className="w-4 h-4 text-chart-2 shrink-0" aria-hidden="true" />
                  <span className="truncate font-medium">Chart Settings</span>
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  onClick={() => runAndClose(onOpenWorkspaceSettings)}
                  className="justify-start gap-2 px-3 py-2.5 h-auto rounded-lg bg-background/60 border-border hover:border-chart-2 text-xs text-foreground"
                >
                  <Download className="w-4 h-4 text-chart-1 shrink-0" aria-hidden="true" />
                  <span className="truncate font-medium">Backup & Auto-Save</span>
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  onClick={() => runAndClose(onOpenGoToDate)}
                  className="justify-start gap-2 px-3 py-2.5 h-auto rounded-lg bg-background/60 border-border hover:border-chart-2 text-xs text-foreground"
                >
                  <Calendar className="w-4 h-4 text-chart-2 shrink-0" aria-hidden="true" />
                  <span className="truncate font-medium">Go to Date</span>
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  onClick={() => runAndClose(onToggleFullscreen)}
                  className="justify-start gap-2 px-3 py-2.5 h-auto rounded-lg bg-background/60 border-border hover:border-chart-2 text-xs text-foreground"
                >
                  <Maximize2 className="w-4 h-4 text-muted-foreground shrink-0" aria-hidden="true" />
                  <span className="truncate font-medium">
                    {isFullscreen ? 'Exit Fullscreen' : 'Fullscreen Chart'}
                  </span>
                </Button>

                {onOpenAppUpdates && (
                  <Button
                    type="button"
                    variant="outline"
                    data-testid="mobile-app-updates-btn"
                    onClick={() => runAndClose(onOpenAppUpdates)}
                    className={`col-span-2 justify-between gap-2 px-3 py-2.5 h-auto rounded-lg bg-background/60 text-xs text-foreground ${
                      updateAvailable
                        ? 'border-emerald-500/50 bg-emerald-500/10 hover:border-emerald-400'
                        : 'border-border hover:border-chart-2'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2 min-w-0">
                      <Sparkles className="w-4 h-4 text-chart-2 shrink-0" aria-hidden="true" />
                      <span className="truncate font-medium">App Auto-Updater &amp; APK</span>
                    </span>
                    {updateAvailable && (
                      <span className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                        Update Ready
                      </span>
                    )}
                  </Button>
                )}
              </div>

              {/* Inline Trading Sessions Toggles */}
              <div className="bg-background/60 border border-border rounded-lg px-3 py-2.5 space-y-2.5 mt-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="inline-flex items-center gap-2 text-foreground">
                    <Clock className="w-3.5 h-3.5 text-pink-400" aria-hidden="true" />
                    <span>Running Session Progress Pill</span>
                  </span>
                  <Switch
                    checked={sessionSettings.showClock}
                    onCheckedChange={onToggleSessionClock}
                    aria-label="Running Session Progress Pill"
                  />
                </div>
                <div className="flex items-center justify-between text-xs border-t border-border pt-2">
                  <span className="text-foreground pl-5">Session Boxes on Chart</span>
                  <Switch
                    checked={sessionSettings.showSessionBoxes}
                    onCheckedChange={onToggleSessionBoxes}
                    aria-label="Session Boxes on Chart"
                  />
                </div>
              </div>
            </section>

            {/* Trading, Analysis & Workspace Tools */}
            <section className="space-y-1.5">
              <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                Trading & Analysis Tools
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => runAndClose(onOpenTradePanel)}
                  className="justify-start gap-2 px-3 py-2 h-auto rounded-lg bg-background/60 border-border hover:border-chart-2 text-xs text-foreground"
                >
                  <ArrowLeftRight className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
                  <span className="truncate">Trade (Paper/Bybit)</span>
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  onClick={() => runAndClose(onOpenIndicators)}
                  className="justify-start gap-2 px-3 py-2 h-auto rounded-lg bg-background/60 border-border hover:border-chart-2 text-xs text-foreground"
                >
                  <TradingViewIndicatorsIcon className="w-4 h-4 text-chart-2 shrink-0" />
                  <span className="truncate">Indicators & SMC</span>
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  onClick={() => runAndClose(onOpenDrawings)}
                  className="justify-start gap-2 px-3 py-2 h-auto rounded-lg bg-background/60 border-border hover:border-chart-2 text-xs text-foreground"
                >
                  <PenTool className="w-4 h-4 text-muted-foreground shrink-0" aria-hidden="true" />
                  <span className="truncate">Drawings & Favs</span>
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  onClick={() => runAndClose(onOpenSnapshot)}
                  className="justify-start gap-2 px-3 py-2 h-auto rounded-lg bg-background/60 border-border hover:border-chart-2 text-xs text-foreground"
                >
                  <Camera className="w-4 h-4 text-muted-foreground shrink-0" aria-hidden="true" />
                  <span className="truncate">Snapshot & Share</span>
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  onClick={() => runAndClose(onToggleReplay)}
                  className="justify-start gap-2 px-3 py-2 h-auto rounded-lg bg-background/60 border-border hover:border-chart-2 text-xs text-foreground"
                >
                  <PlayCircle className="w-4 h-4 text-chart-2 shrink-0" aria-hidden="true" />
                  <span className="truncate">Bar Replay</span>
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  onClick={() => runAndClose(onOpenAlerts)}
                  className="justify-start gap-2 px-3 py-2 h-auto rounded-lg bg-background/60 border-border hover:border-chart-2 text-xs text-foreground"
                >
                  <Bell className="w-4 h-4 text-chart-2 shrink-0" aria-hidden="true" />
                  <span className="truncate">SMC Alerts</span>
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  onClick={() => runAndClose(onOpenNotes)}
                  className="justify-start gap-2 px-3 py-2 h-auto rounded-lg bg-background/60 border-border hover:border-chart-2 text-xs text-foreground"
                >
                  <FileText className="w-4 h-4 text-muted-foreground shrink-0" aria-hidden="true" />
                  <span className="truncate">Analysis Notes</span>
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  onClick={() => runAndClose(onOpenWatchlist)}
                  className="justify-start gap-2 px-3 py-2 h-auto rounded-lg bg-background/60 border-border hover:border-chart-2 text-xs text-foreground"
                >
                  <List className="w-4 h-4 text-muted-foreground shrink-0" aria-hidden="true" />
                  <span className="truncate">Watchlists</span>
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  onClick={() => runAndClose(onOpenSymbolSearch)}
                  className="justify-start gap-2 px-3 py-2 h-auto rounded-lg bg-background/60 border-border hover:border-chart-2 text-xs text-foreground"
                >
                  <Search className="w-4 h-4 text-muted-foreground shrink-0" aria-hidden="true" />
                  <span className="truncate">Search Perps</span>
                </Button>

                {onOpenBacktester && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => runAndClose(onOpenBacktester)}
                    className="justify-start gap-2 px-3 py-2 h-auto rounded-lg bg-background/60 border-border hover:border-chart-2 text-xs text-foreground"
                  >
                    <BarChart3 className="w-4 h-4 text-chart-2 shrink-0" aria-hidden="true" />
                    <span className="truncate">Strategy Backtester</span>
                  </Button>
                )}
              </div>
            </section>

            {/* Account */}
            <Button
              type="button"
              variant="secondary"
              onClick={() => runAndClose(onOpenAuth)}
              className="w-full justify-between px-3 py-2.5 h-auto rounded-lg border border-border text-xs"
            >
              <span className="inline-flex items-center gap-2 text-foreground font-medium">
                <User className="w-4 h-4 text-emerald-400" aria-hidden="true" />
                <span>
                  {user
                    ? firebaseUsername
                      ? `@${firebaseUsername} · Profile Settings`
                      : 'Profile Settings'
                    : 'Sign In / Cloud Sync'}
                </span>
              </span>
              <Settings className="w-3.5 h-3.5 text-muted-foreground" aria-hidden="true" />
            </Button>
          </div>
        </ScrollArea>
      </DialogContent>
    </Dialog>
  );
}
