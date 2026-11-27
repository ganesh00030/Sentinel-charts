interface IconProps {
  className?: string;
}

/**
 * SMC Sentinel Bot crest icon: geometric sentinel shield with emerald SMC structure pulse.
 * Used as the primary icon-only brand mark on mobile and paired with "SENTINEL CHART" on desktop.
 */
export function SentinelBotLogo({ className = 'w-6 h-6' }: IconProps) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="smc-sentinel-grad" x1="4" y1="4" x2="28" y2="28" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#00e0ff" />
          <stop offset="100%" stopColor="#8b5cf6" />
        </linearGradient>
      </defs>
      {/* Obsidian hexagonal sentinel shield */}
      <path
        d="M16 2L28 7.5V16.8C28 23.1 22.9 27.9 16 30C9.1 27.9 4 23.1 4 16.8V7.5L16 2Z"
        fill="#090f1e"
        stroke="url(#smc-sentinel-grad)"
        strokeWidth="1.8"
      />
      {/* Inner SMC radar ring */}
      <path
        d="M16 6.2L24 9.9V16.3C24 20.6 20.6 24.1 16 25.8C11.4 24.1 8 20.6 8 16.3V9.9L16 6.2Z"
        fill="#00e0ff"
        fillOpacity="0.09"
      />
      {/* SMC BOS/CHoCH structural breakout polyline */}
      <path
        d="M9.5 19.5L13.2 15.2L16.3 17.6L22.5 11.2"
        stroke="#00e0ff"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Breakout arrowhead + sentinel eye dot */}
      <path
        d="M18.8 11.2H22.5V14.9"
        stroke="#8b5cf6"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="16" cy="21.8" r="1.7" fill="#00ff9d" />
    </svg>
  );
}

/** SMC Bot Radar / Structure Scanner Icon */
export function SmcBotRadarIcon({ className = 'w-4 h-4' }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <rect x="4" y="6" width="16" height="12" rx="3" stroke="currentColor" strokeWidth="1.8" />
      <path d="M12 3V6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <circle cx="12" cy="2.5" r="1.2" fill="currentColor" />
      <circle cx="9.2" cy="11.5" r="1.25" fill="currentColor" />
      <circle cx="14.8" cy="11.5" r="1.25" fill="currentColor" />
      <path d="M9 15H15" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

/** SMC Candlestick + Structure Pulse Icon */
export function SmcChartIcon({ className = 'w-5 h-5' }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path d="M7 4V7M7 15V20" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
      <rect x="5" y="7" width="4" height="8" rx="1" stroke="currentColor" strokeWidth="1.7" />
      <path d="M17 4V9M17 16V20" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
      <rect x="15" y="9" width="4" height="7" rx="1" fill="currentColor" fillOpacity="0.25" stroke="currentColor" strokeWidth="1.7" />
      <path d="M3 13L11 9L14 11.5L21 6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" strokeDasharray="2 2" />
    </svg>
  );
}

/** SMC Watchlist / Perp Markets Icon */
export function SmcMarketsIcon({ className = 'w-5 h-5' }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <rect x="3.5" y="4.5" width="17" height="4" rx="1.2" stroke="currentColor" strokeWidth="1.7" />
      <rect x="3.5" y="10.2" width="17" height="4" rx="1.2" stroke="currentColor" strokeWidth="1.7" />
      <rect x="3.5" y="15.8" width="11.5" height="3.8" rx="1.2" stroke="currentColor" strokeWidth="1.7" />
      <path d="M17.5 17.7L19 19.2L21.5 16.2" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** SMC Sentinel Alert Bell + Bolt Icon */
export function SmcAlertsIcon({ className = 'w-5 h-5' }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path
        d="M6.5 16.5H17.5L16.3 14.5V10.2C16.3 7.6 14.4 5.6 12 5.6C9.6 5.6 7.7 7.6 7.7 10.2V14.5L6.5 16.5Z"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinejoin="round"
      />
      <path d="M10.2 18.8C10.6 19.6 11.2 20 12 20C12.8 20 13.4 19.6 13.8 18.8" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
      <path d="M12.5 8.2L10.8 11.4H12.8L11.5 14.2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** SMC Trade Notes + Snapshot Frame Icon */
export function SmcNotesIcon({ className = 'w-5 h-5' }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <rect x="4" y="4" width="16" height="16" rx="2.5" stroke="currentColor" strokeWidth="1.7" />
      <path d="M8 9H16M8 12.8H13.5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
      <path d="M14.5 16.5L16.5 14.5L18.5 16.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** SMC Bar Replay Icon */
export function SmcReplayIcon({ className = 'w-5 h-5' }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path d="M5.5 8.5A7.5 7.5 0 1 1 5.2 15" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
      <path d="M5.5 4.5V8.8H9.8" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M10.5 9.5L15.2 12L10.5 14.5V9.5Z" fill="currentColor" />
    </svg>
  );
}

/** TradingView-style Indicators icon (twin oscillating signal waves / chart line) */
export function TradingViewIndicatorsIcon({ className = 'w-4 h-4' }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path
        d="M3 16.5L8.2 10.2L12.6 14.4L19.5 6.5"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M6.5 19.5L11.2 14.2L14.8 17.5L21 10.8"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity="0.72"
      />
    </svg>
  );
}

/** Crisp Bybit emblem icon for the Trade Panel broker dropdown */
export function BybitLogoIcon({ className = 'w-5 h-5' }: IconProps) {
  return (
    <svg viewBox="0 0 32 32" fill="none" className={className} aria-hidden="true">
      <rect x="2" y="2" width="28" height="28" rx="7" fill="#131722" stroke="#f7a600" strokeWidth="1.6" />
      <path
        d="M8.5 10.5H14.2C16.1 10.5 17.3 11.4 17.3 12.9C17.3 14 16.6 14.8 15.6 15.1C16.9 15.4 17.8 16.4 17.8 17.8C17.8 19.6 16.4 20.8 14.2 20.8H8.5V10.5ZM11.2 14.3H13.7C14.5 14.3 14.9 13.9 14.9 13.3C14.9 12.7 14.5 12.4 13.7 12.4H11.2V14.3ZM11.2 18.8H14C14.9 18.8 15.3 18.4 15.3 17.6C15.3 16.9 14.9 16.4 14 16.4H11.2V18.8Z"
        fill="#f8fafc"
      />
      <rect x="20.4" y="9.8" width="2.9" height="11.2" rx="1" fill="#f7a600" />
    </svg>
  );
}

/** Futuristic hexagonal HUD aperture settings icon for bottom-right price axis */
export function FuturisticSettingsIcon({ className = 'w-4 h-4' }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      {/* Outer cyber-hex bezel */}
      <path
        d="M12 2.2L20.4 7.1V16.9L12 21.8L3.6 16.9V7.1L12 2.2Z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      {/* Corner orbital tick accents */}
      <path
        d="M12 4.8V6.6M12 17.4V19.2M5.8 8.4L7.4 9.3M16.6 14.7L18.2 15.6M18.2 8.4L16.6 9.3M7.4 14.7L5.8 15.6"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
        opacity="0.7"
      />
      {/* Precision HUD aperture ring + core */}
      <circle cx="12" cy="12" r="3.4" stroke="#00e0ff" strokeWidth="1.5" />
      <circle cx="12" cy="12" r="1.25" fill="#8b5cf6" />
    </svg>
  );
}


