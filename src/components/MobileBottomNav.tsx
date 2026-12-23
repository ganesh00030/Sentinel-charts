import { memo, type ComponentType } from 'react';
import { BarChart3, Bookmark, Bot, Briefcase, History, Layers } from 'lucide-react';
import { triggerHaptic } from '../lib/nativeBridge';
import {
  SmcAlertsIcon,
  SmcChartIcon,
  SmcMarketsIcon,
  SmcNotesIcon,
  SmcReplayIcon,
} from './SentinelLogoIcon';
import { Badge } from '@/components/ui/badge';

export type MobileViewTab =
  | 'markets'
  | 'chart'
  | 'trade'
  | 'auto-trade'
  | 'positions'
  | 'presets'
  | 'backtest'
  | 'alerts'
  | 'alert-logs'
  | 'notes'
  | 'replay';

interface MobileBottomNavProps {
  activeTab: MobileViewTab;
  positionCount?: number;
  presetCount?: number;
  alertCount: number;
  alertLogCount?: number;
  noteCount: number;
  replayActive: boolean;
  autoTradeArmed?: boolean;
  onSelectTab: (tab: MobileViewTab) => void;
}

export const MobileBottomNav = memo(function MobileBottomNav({
  activeTab,
  positionCount = 0,
  presetCount = 0,
  alertCount,
  alertLogCount = 0,
  noteCount,
  replayActive,
  autoTradeArmed = false,
  onSelectTab,
}: MobileBottomNavProps) {
  const items: Array<{
    id: MobileViewTab;
    label: string;
    icon: ComponentType<{ className?: string }>;
    badge?: number | boolean;
  }> = [
    { id: 'markets', label: 'Watchlist', icon: SmcMarketsIcon },
    { id: 'chart', label: 'Chart', icon: SmcChartIcon },
    { id: 'trade', label: 'Trade', icon: Briefcase },
    { id: 'auto-trade', label: 'Auto', icon: Bot, badge: autoTradeArmed },
    {
      id: 'positions',
      label: 'Positions',
      icon: Layers,
      badge: positionCount > 0 ? positionCount : undefined,
    },
    {
      id: 'alerts',
      label: 'Alerts',
      icon: SmcAlertsIcon,
      badge: alertCount > 0 ? alertCount : undefined,
    },
    {
      id: 'alert-logs',
      label: 'Logs',
      icon: History,
      badge: alertLogCount > 0 ? alertLogCount : undefined,
    },
    {
      id: 'backtest',
      label: 'Backtest',
      icon: BarChart3,
    },
    {
      id: 'presets',
      label: 'Presets',
      icon: Bookmark,
      badge: presetCount > 0 ? presetCount : undefined,
    },
    {
      id: 'notes',
      label: 'Notes',
      icon: SmcNotesIcon,
      badge: noteCount > 0 ? noteCount : undefined,
    },
    { id: 'replay', label: 'Replay', icon: SmcReplayIcon, badge: replayActive },
  ];

  return (
    <nav
      aria-label="Mobile navigation"
      data-testid="mobile-bottom-nav"
      className="lg:hidden border-t border-border bg-sidebar pb-safe shrink-0 z-30 select-none"
    >
      <div className="flex items-center overflow-x-auto overscroll-x-contain touch-pan-x h-[33px] px-1.5 gap-1 no-scrollbar">
        {items.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              data-testid={`mobile-nav-${item.id}`}
              onClick={() => {
                if (!active) {
                  void triggerHaptic('light');
                }
                onSelectTab(item.id);
              }}
              aria-label={item.label}
              title={item.label}
              aria-current={active ? 'page' : undefined}
              className={`relative h-full min-w-[60px] shrink-0 px-2 flex flex-col items-center justify-center gap-[1px] rounded-md touch-manipulation transition-colors active:scale-95 active:bg-accent/50 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring cursor-pointer ${
                active
                  ? 'text-primary'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <div
                className={`relative w-5 h-[14px] rounded flex items-center justify-center transition-colors ${
                  active
                    ? 'bg-primary/15 ring-1 ring-primary/50'
                    : ''
                }`}
              >
                <Icon className="w-3 h-3" aria-hidden="true" />
                {typeof item.badge === 'number' && (
                  <Badge className="absolute -top-0.5 -right-2 min-w-[12px] h-[12px] px-0.5 text-[7.5px] leading-none font-bold font-mono-tabular flex items-center justify-center">
                    {item.badge > 9 ? '9+' : item.badge}
                  </Badge>
                )}
                {item.badge === true && (
                  <span
                    className={`absolute -top-0.5 -right-0.5 w-1.5 h-1.5 rounded-full ${
                      item.id === 'auto-trade' ? 'bg-emerald-400 animate-pulse' : 'bg-primary'
                    }`}
                  />
                )}
              </div>
              <span className="text-[8.5px] font-medium leading-none tracking-tight whitespace-nowrap">
                {item.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
});
