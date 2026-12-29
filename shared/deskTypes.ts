export type DeskEmergencyMode = 'active' | 'stop' | 'flat' | 'kill';

export type DeskTradeGrade = 'A' | 'B' | 'C' | 'D';

export type DeskCounterfactualOutcome = 'pending' | 'would_win' | 'would_lose' | 'scratch';

export type DeskFilterOperator = '>' | '>=' | '<' | '<=' | '==' | '!=';

export type DeskFilterField =
  | 'fundingRate'
  | 'rsi'
  | 'absSlippageBps'
  | 'leverage'
  | 'riskPct'
  | 'session'
  | 'side'
  | 'timeframe'
  | 'mtfBiasAligned';

export type DeskFlushRegime = 'NORMAL' | 'ELEVATED' | 'FLUSH';

export interface MacroEventWindow {
  id: string;
  label: string;
  category: 'CPI' | 'NFP' | 'FOMC' | 'OTHER';
  timestampUtcIso: string;
  windowBeforeMin: number;
  windowAfterMin: number;
  enabled: boolean;
}

export interface DeskRulesConfig {
  riskPerTradePct: number;
  maxLeverage: number;
  liqSafetyBufferPct: number;
  dailyLossLimitPct: number;
  maxOpenPositions: number;
  maxPerSymbol: number;
  losingStreakTrigger: number;
  losingStreakThrottleFactor: number;
  losingStreakThrottleTrades: number;
  macroBlackoutEnabled: boolean;
  macroWindowBeforeMin: number;
  macroWindowAfterMin: number;
  macroEvents: MacroEventWindow[];
  antiLooseningEnabled: boolean;
  blockSlWidening: boolean;
  blockAddToLoser: boolean;
  maxRuleChangesPerWeek: number;
  shadowModeEnabled: boolean;
  shadowDaysRequired: number;
  flushOiDropThresholdPct: number;
  flushPriceMoveThresholdPct: number;
  flushFreezeMinutes: number;
  emergencyMode: DeskEmergencyMode;
  emergencyUpdatedAt: string | null;
  emergencyReason: string | null;
  updatedAt: string;
}

export interface DeskRuleChangeLogEntry {
  id: string;
  summary: string;
  beforeJson: string;
  afterJson: string;
  isLoosening: boolean;
  overrideReason: string | null;
  createdAt: string;
}

export interface DeskLosingStreakState {
  consecutiveLosses: number;
  throttleRemainingTrades: number;
  activeMultiplier: number;
  isThrottled: boolean;
  lastUpdatedAt: string | null;
}

export interface MacroBlackoutStatus {
  active: boolean;
  activeEvent: MacroEventWindow | null;
  nextEvent: MacroEventWindow | null;
  minutesUntilNext: number | null;
  minutesRemainingInBlackout: number | null;
}

export interface StopVsLiqCheckInput {
  side: 'Buy' | 'Sell';
  entryPrice: number;
  stopLoss: number;
  leverage: number;
  accountBalanceUsd?: number;
  riskPct?: number;
  maintenanceMarginRate?: number;
  safetyBufferPct?: number;
}

export interface StopVsLiqCheckResult {
  allowed: boolean;
  side: 'Buy' | 'Sell';
  entryPrice: number;
  stopLoss: number;
  leverage: number;
  estimatedLiquidationPrice: number;
  stopDistancePct: number;
  liqDistancePct: number;
  bufferMarginPct: number;
  recommendedMaxLeverage: number;
  suggestedQty: number | null;
  suggestedNotionalUsd: number | null;
  riskUsd: number | null;
  reason: string;
}

export interface DeskTradeContextSnapshot {
  mtfBias?: string | null;
  fundingRate?: number | null;
  openInterestValue?: number | null;
  rsi?: number | null;
  emaAlignment?: string | null;
  session?: string | null;
  slippageBps?: number | null;
  headline?: string | null;
  headlineAgeMin?: number | null;
  marketMoodScore?: number | null;
}

export interface DeskTradeJournalEntry {
  id: string;
  tradeRefId: string | null;
  platform: 'paper' | 'bybit_1' | 'bybit_2' | 'shadow';
  symbol: string;
  side: 'Buy' | 'Sell';
  timeframe: string;
  entryPrice: number;
  exitPrice: number;
  stopLoss: number | null;
  qty: number;
  leverage: number;
  pnlUsd: number;
  rMultiple: number;
  feesUsd: number;
  fundingUsd: number;
  minutesHeld: number;
  closingRule: string;
  grade: DeskTradeGrade | null;
  notes: string;
  isShadow: boolean;
  context: DeskTradeContextSnapshot;
  openedAt: string;
  closedAt: string;
}

export interface DeskBlockedSignalRecord {
  id: string;
  symbol: string;
  side: 'Buy' | 'Sell';
  timeframe: string;
  reasonCode: string;
  reasonDetail: string;
  entryPrice: number | null;
  stopLoss: number | null;
  takeProfit: number | null;
  counterfactualOutcome: DeskCounterfactualOutcome;
  counterfactualR: number | null;
  createdAt: string;
  resolvedAt: string | null;
}

export interface DeskShadowComparison {
  enabled: boolean;
  daysRequired: number;
  liveDaysElapsed: number;
  candidateLabel: string;
  candidateConfigJson: string;
  startedAt: string | null;
  liveStats: {
    trades: number;
    winRatePct: number;
    avgR: number;
    totalR: number;
    maxDrawdownR: number;
  };
  shadowStats: {
    trades: number;
    winRatePct: number;
    avgR: number;
    totalR: number;
    maxDrawdownR: number;
  };
  readyToPromote: boolean;
}

export interface DeskFilterRule {
  field: DeskFilterField;
  operator: DeskFilterOperator;
  value: string | number | boolean;
}

export interface DeskFilterTestResult {
  rule: DeskFilterRule;
  evaluatedTrades: number;
  blockedCount: number;
  blockedWins: number;
  blockedLosses: number;
  winnersBlockedPct: number;
  rSaved: number;
  rLost: number;
  netRDelta: number;
  verdict: 'add_it' | 'skip';
  summary: string;
}

export interface DeskDailyReturnCell {
  dateUtc: string;
  pnlUsd: number;
  totalR: number;
  trades: number;
}

export interface DeskRHistogramBucket {
  label: string;
  count: number;
}

export interface DeskWeeklyTearSheet {
  generatedAt: string;
  periodDays: number;
  totalTrades: number;
  wins: number;
  losses: number;
  scratches: number;
  winRatePct: number;
  profitFactor: number;
  expectancyR: number;
  avgWinR: number;
  avgLossR: number;
  totalPnlUsd: number;
  totalR: number;
  maxDrawdownUsd: number;
  maxDrawdownR: number;
  maxDrawdownDurationDays: number;
  worstLosingStreak: number;
  totalFeesUsd: number;
  totalFundingUsd: number;
  netAfterDragUsd: number;
  blockedSummary: {
    total: number;
    wouldWin: number;
    wouldLose: number;
    rSaved: number;
    rLost: number;
  };
  rHistogram: DeskRHistogramBucket[];
  dailyReturns: DeskDailyReturnCell[];
}

export interface DeskMorningBrief {
  generatedAt: string;
  emergencyMode: DeskEmergencyMode;
  lines: string[];
  text: string;
  redTrades: DeskTradeJournalEntry[];
  greenTrades: DeskTradeJournalEntry[];
  topBlockReasons: Array<{ reason: string; count: number }>;
  counterfactualHighlight: {
    bestSavedLoss: DeskBlockedSignalRecord | null;
    costliestBlockedWin: DeskBlockedSignalRecord | null;
  };
  macroToday: MacroEventWindow[];
  openPositionsCount: number;
  recentRuleChanges: number;
}

export interface VenuePerpSnapshot {
  venue: 'bybit' | 'okx' | 'binance';
  available: boolean;
  symbol: string;
  markPrice: number | null;
  fundingRate: number | null;
  fundingIntervalHours: number;
  openInterestUsd: number | null;
  updatedAt: string;
  error?: string;
}

export interface MultiVenueSymbolSnapshot {
  symbol: string;
  fetchedAt: string;
  venues: VenuePerpSnapshot[];
  fundingSpreadBps: number | null;
  crowdingSignal: 'neutral' | 'crowded_long' | 'crowded_short' | 'divergence';
  extremeFundingWarning: boolean;
  flushRegime: DeskFlushRegime;
  oiChangePct: number | null;
  priceChangePct: number | null;
  freezeActiveUntil: string | null;
}

export interface MarketMoodSnapshot {
  fetchedAt: string;
  fearGreedValue: number | null;
  fearGreedLabel: string;
  fearGreedTimestamp: string | null;
  headlines: Array<{
    title: string;
    source: string;
    url: string;
    publishedAt: string;
  }>;
}

export interface DeskMcpTokenMeta {
  id: string;
  label: string;
  scope: 'read_only';
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

export interface DeskAiToolTrace {
  tool: string;
  args: Record<string, unknown>;
  ok: boolean;
  summary: string;
}

export interface DeskAiAgentResponse {
  answer: string;
  model: string;
  toolTrace: DeskAiToolTrace[];
  citations: Array<{ url: string; title?: string }>;
  timestamp: string;
}

export interface DeskEmergencyActionResult {
  mode: DeskEmergencyMode;
  executedAt: string;
  autoTradeDisarmed: boolean;
  paperOrdersCancelled: number;
  paperPositionsClosed: number;
  bybitResults: Array<{
    accountId: 'bybit_1' | 'bybit_2';
    ok: boolean;
    ordersCancelled: number;
    positionsClosed: number;
    error?: string;
  }>;
  summary: string;
}

export interface DeskStatusSnapshot {
  rules: DeskRulesConfig;
  macroStatus: MacroBlackoutStatus;
  losingStreak: DeskLosingStreakState;
  ruleChangesThisWeek: number;
  recentRuleChanges: DeskRuleChangeLogEntry[];
  journal: DeskTradeJournalEntry[];
  blockedSignals: DeskBlockedSignalRecord[];
  shadow: DeskShadowComparison;
  morningBrief: DeskMorningBrief;
  weeklyTearSheet: DeskWeeklyTearSheet;
  mcpTokens: DeskMcpTokenMeta[];
}
