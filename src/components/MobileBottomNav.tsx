import type { ComponentType } from 'react';
import { BookOpen, Bookmark, Briefcase, Flame, Layers } from 'lucide-react';
import {
  SmcAlertsIcon,
  SmcChartIcon,
  SmcMarketsIcon,
  SmcNotesIcon,
  SmcReplayIcon,
} from './SentinelLogoIcon';
import { triggerHaptic } from '../lib/nativeBridge';

export type MobileViewTab =
  | 'markets'
  | 'chart'
  | 'trade'
  | 'positions'
  | 'presets'
  | 'alerts'
  | 'heatmap'
  | 'notes'
  | 'depth'
  | 'replay';

interface MobileBottomNavProps {
  activeTab: MobileViewTab;
  positionCount?: number;
  presetCount?: number;
  alertCount: number;
  noteCount: number;
  replayActive: boolean;
  onSelectTab: (tab: MobileViewTab) => void;
}

export function MobileBottomNav({
  activeTab,
  positionCount = 0,
  presetCount = 0,
  alertCount,
  noteCount,
  replayActive,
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
      id: 'heatmap',
      label: 'Heatmap',
      icon: Flame,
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
    { id: 'depth', label: 'DOM', icon: BookOpen },
    { id: 'replay', label: 'Replay', icon: SmcReplayIcon, badge: replayActive },
  ];

  return (
    <nav
      aria-label="Mobile navigation"
      data-testid="mobile-bottom-nav"
      className="lg:hidden border-t sentinel-bar pb-safe shrink-0 z-30"
    >
      <div className="flex items-center overflow-x-auto h-11 px-1 gap-0.5 snap-x [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {items.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              data-testid={`mobile-nav-${item.id}`}
              onClick={() => {
                void triggerHaptic('light');
                onSelectTab(item.id);
              }}
              aria-label={item.label}
              title={item.label}
              aria-current={active ? 'page' : undefined}
              className={`relative min-w-[52px] shrink-0 snap-start px-1 py-0.5 flex flex-col items-center justify-center gap-0.5 rounded-md transition-colors cursor-pointer ${
                active ? 'text-[#00e0ff]' : 'text-[#93a7c8] hover:text-[#e6eefc]'
              }`}
            >
              <div
                className={`relative w-6 h-5 rounded flex items-center justify-center transition-all ${
                  active
                    ? 'bg-[#00e0ff]/14 ring-1 ring-[#00e0ff]/55 shadow-[0_0_10px_rgba(0,224,255,0.2)]'
                    : ''
                }`}
              >
                <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                {typeof item.badge === 'number' && (
                  <span className="absolute -top-1 -right-1.5 min-w-[12px] h-[12px] px-0.5 rounded-full sentinel-grad-btn text-[8px] font-bold font-mono-tabular flex items-center justify-center">
                    {item.badge > 9 ? '9+' : item.badge}
                  </span>
                )}
                {item.badge === true && (
                  <span className="absolute -top-0.5 -right-0.5 w-1.5 h-1.5 rounded-full bg-[#f5bf35]" />
                )}
              </div>
              <span className="text-[9px] font-medium leading-none tracking-tight whitespace-nowrap">
                {item.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}

