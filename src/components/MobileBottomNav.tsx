import {
  SmcAlertsIcon,
  SmcChartIcon,
  SmcMarketsIcon,
  SmcNotesIcon,
  SmcReplayIcon,
} from './SentinelLogoIcon';
import { triggerHaptic } from '../lib/nativeBridge';

export type MobileViewTab = 'chart' | 'markets' | 'alerts' | 'notes' | 'replay';

interface MobileBottomNavProps {
  activeTab: MobileViewTab;
  alertCount: number;
  noteCount: number;
  replayActive: boolean;
  onSelectTab: (tab: MobileViewTab) => void;
}

export function MobileBottomNav({
  activeTab,
  alertCount,
  noteCount,
  replayActive,
  onSelectTab,
}: MobileBottomNavProps) {
  const items: Array<{
    id: MobileViewTab;
    label: string;
    icon: typeof SmcChartIcon;
    badge?: number | boolean;
  }> = [
    { id: 'markets', label: 'Watchlist', icon: SmcMarketsIcon },
    { id: 'chart', label: 'Chart', icon: SmcChartIcon },
    { id: 'alerts', label: 'SMC Alerts', icon: SmcAlertsIcon, badge: alertCount > 0 ? alertCount : undefined },
    { id: 'notes', label: 'Notes', icon: SmcNotesIcon, badge: noteCount > 0 ? noteCount : undefined },
    { id: 'replay', label: 'Bar Replay', icon: SmcReplayIcon, badge: replayActive },
  ];

  return (
    <nav
      aria-label="Mobile navigation"
      className="lg:hidden border-t sentinel-bar pb-safe shrink-0 z-30"
    >
      <div className="grid grid-cols-5 h-12">
        {items.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                void triggerHaptic('light');
                onSelectTab(item.id);
              }}
              aria-label={item.label}
              title={item.label}
              aria-current={active ? 'page' : undefined}
              className={`relative flex items-center justify-center min-h-[44px] transition-colors cursor-pointer ${
                active ? 'text-[#00e0ff]' : 'text-[#93a7c8] hover:text-[#e6eefc]'
              }`}
            >
              <div
                className={`relative w-9 h-8 rounded-md flex items-center justify-center transition-all ${
                  active
                    ? 'bg-[#00e0ff]/14 ring-1 ring-[#00e0ff]/55 shadow-[0_0_12px_rgba(0,224,255,0.2)]'
                    : ''
                }`}
              >
                <Icon className="w-[20px] h-[20px]" />
                {typeof item.badge === 'number' && (
                  <span className="absolute -top-1 -right-1.5 min-w-[14px] h-[14px] px-0.5 rounded-full sentinel-grad-btn text-[9px] font-bold font-mono-tabular flex items-center justify-center">
                    {item.badge > 9 ? '9+' : item.badge}
                  </span>
                )}
                {item.badge === true && (
                  <span className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-[#f5bf35]" />
                )}
              </div>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
