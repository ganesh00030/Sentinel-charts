import type {
  DeskBlockedSignalRecord,
  DeskFilterRule,
  DeskFilterTestResult,
  DeskLosingStreakState,
  DeskMorningBrief,
  DeskRulesConfig,
  DeskShadowComparison,
  DeskTradeJournalEntry,
  DeskWeeklyTearSheet,
  MacroBlackoutStatus,
  MacroEventWindow,
  StopVsLiqCheckInput,
  StopVsLiqCheckResult,
} from '../../shared/deskTypes.ts';

function roundTo(val: number, decimals: number): number {
  const f = 10 ** decimals;
  return Math.round(val * f) / f;
}

export function buildDefaultMacroEvents(nowMs = Date.now()): MacroEventWindow[] {
  // Editable UTC macro release schedule template (CPI, NFP, FOMC)
  const now = new Date(nowMs);
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();

  const nthWeekdayUtc = (y: number, m: number, weekday: number, nth: number, hour: number, min: number) => {
    const d = new Date(Date.UTC(y, m, 1, hour, min, 0, 0));
    let count = 0;
    while (d.getUTCMonth() === m) {
      if (d.getUTCDay() === weekday) {
        count += 1;
        if (count === nth) return d.toISOString();
      }
      d.setUTCDate(d.getUTCDate() + 1);
    }
    return new Date(Date.UTC(y, m, 15, hour, min, 0, 0)).toISOString();
  };

  const nextMonth = (month + 1) % 12;
  const nextMonthYear = month === 11 ? year + 1 : year;

  return [
    {
      id: `nfp-${year}-${month + 1}`,
      label: 'US Non-Farm Payrolls (NFP)',
      category: 'NFP',
      timestampUtcIso: nthWeekdayUtc(year, month, 5, 1, 13, 30),
      windowBeforeMin: 15,
      windowAfterMin: 15,
      enabled: true,
    },
    {
      id: `cpi-${year}-${month + 1}`,
      label: 'US CPI Inflation Release',
      category: 'CPI',
      timestampUtcIso: nthWeekdayUtc(year, month, 3, 2, 13, 30),
      windowBeforeMin: 15,
      windowAfterMin: 15,
      enabled: true,
    },
    {
      id: `fomc-${year}-${month + 1}`,
      label: 'FOMC Rate Decision & Press Conf.',
      category: 'FOMC',
      timestampUtcIso: nthWeekdayUtc(year, month, 3, 3, 19, 0),
      windowBeforeMin: 15,
      windowAfterMin: 30,
      enabled: true,
    },
    {
      id: `nfp-${nextMonthYear}-${nextMonth + 1}`,
      label: 'US Non-Farm Payrolls (NFP)',
      category: 'NFP',
      timestampUtcIso: nthWeekdayUtc(nextMonthYear, nextMonth, 5, 1, 13, 30),
      windowBeforeMin: 15,
      windowAfterMin: 15,
      enabled: true,
    },
    {
      id: `cpi-${nextMonthYear}-${nextMonth + 1}`,
      label: 'US CPI Inflation Release',
      category: 'CPI',
      timestampUtcIso: nthWeekdayUtc(nextMonthYear, nextMonth, 3, 2, 13, 30),
      windowBeforeMin: 15,
      windowAfterMin: 15,
      enabled: true,
    },
  ];
}

export function createDefaultDeskRulesConfig(nowMs = Date.now()): DeskRulesConfig {
  return {
    riskPerTradePct: 1,
    maxLeverage: 10,
    liqSafetyBufferPct: 0.35,
    dailyLossLimitPct: 3,
    maxOpenPositions: 3,
    maxPerSymbol: 1,
    losingStreakTrigger: 4,
    losingStreakThrottleFactor: 0.5,
    losingStreakThrottleTrades: 10,
    macroBlackoutEnabled: true,
    macroWindowBeforeMin: 15,
    macroWindowAfterMin: 15,
    macroEvents: buildDefaultMacroEvents(nowMs),
    antiLooseningEnabled: true,
    blockSlWidening: true,
    blockAddToLoser: true,
    maxRuleChangesPerWeek: 3,
    shadowModeEnabled: false,
    shadowDaysRequired: 3,
    flushOiDropThresholdPct: 4,
    flushPriceMoveThresholdPct: 3.5,
    flushFreezeMinutes: 45,
    emergencyMode: 'active',
    emergencyUpdatedAt: null,
    emergencyReason: null,
    updatedAt: new Date(nowMs).toISOString(),
  };
}

export function evaluateMacroBlackout(
  nowMs: number,
  events: readonly MacroEventWindow[],
  defaultBeforeMin = 15,
  defaultAfterMin = 15,
  enabled = true
): MacroBlackoutStatus {
  if (!enabled) {
    return {
      active: false,
      activeEvent: null,
      nextEvent: null,
      minutesUntilNext: null,
      minutesRemainingInBlackout: null,
    };
  }

  let activeEvent: MacroEventWindow | null = null;
  let minutesRemainingInBlackout: number | null = null;
  let nextEvent: MacroEventWindow | null = null;
  let nextDeltaMs = Infinity;

  for (const ev of events) {
    if (!ev.enabled) continue;
    const evMs = Date.parse(ev.timestampUtcIso);
    if (!Number.isFinite(evMs)) continue;

    const beforeMs = Math.max(0, ev.windowBeforeMin ?? defaultBeforeMin) * 60_000;
    const afterMs = Math.max(0, ev.windowAfterMin ?? defaultAfterMin) * 60_000;
    const startMs = evMs - beforeMs;
    const endMs = evMs + afterMs;

    if (nowMs >= startMs && nowMs <= endMs) {
      const rem = Math.max(0, Math.ceil((endMs - nowMs) / 60_000));
      if (!activeEvent || rem > (minutesRemainingInBlackout ?? 0)) {
        activeEvent = ev;
        minutesRemainingInBlackout = rem;
      }
    } else if (startMs > nowMs && startMs - nowMs < nextDeltaMs) {
      nextDeltaMs = startMs - nowMs;
      nextEvent = ev;
    }
  }

  return {
    active: activeEvent !== null,
    activeEvent,
    nextEvent,
    minutesUntilNext: nextEvent ? Math.max(0, Math.ceil(nextDeltaMs / 60_000)) : null,
    minutesRemainingInBlackout,
  };
}

/**
 * Isolated perpetual futures approximate liquidation price.
 * Long:  entry * (1 - 1/L + MMR)
 * Short: entry * (1 + 1/L - MMR)
 */
export function calculateEstimatedLiquidationPrice(input: {
  side: 'Buy' | 'Sell';
  entryPrice: number;
  leverage: number;
  maintenanceMarginRate?: number;
}): number {
  const entry = Math.max(0, input.entryPrice);
  const lev = Math.max(1, input.leverage);
  const mmr = Math.min(0.1, Math.max(0.001, input.maintenanceMarginRate ?? 0.005));
  if (entry <= 0) return 0;

  const raw =
    input.side === 'Buy'
      ? entry * (1 - 1 / lev + mmr)
      : entry * (1 + 1 / lev - mmr);
  return raw > 0 ? roundTo(raw, entry < 1 ? 6 : entry < 100 ? 4 : 2) : 0;
}

export function evaluateStopVsLiquidationGate(input: StopVsLiqCheckInput): StopVsLiqCheckResult {
  const side = input.side;
  const entry = Number(input.entryPrice);
  const stop = Number(input.stopLoss);
  const leverage = Math.max(1, Number(input.leverage) || 1);
  const mmr = Math.min(0.1, Math.max(0.001, input.maintenanceMarginRate ?? 0.005));
  const bufferPct = Math.max(0, Math.min(10, input.safetyBufferPct ?? 0.35));

  if (!Number.isFinite(entry) || entry <= 0 || !Number.isFinite(stop) || stop <= 0) {
    return {
      allowed: false,
      side,
      entryPrice: entry || 0,
      stopLoss: stop || 0,
      leverage,
      estimatedLiquidationPrice: 0,
      stopDistancePct: 0,
      liqDistancePct: 0,
      bufferMarginPct: 0,
      recommendedMaxLeverage: 1,
      suggestedQty: null,
      suggestedNotionalUsd: null,
      riskUsd: null,
      reason: 'Entry price and stop loss must both be positive numbers.',
    };
  }

  if ((side === 'Buy' && stop >= entry) || (side === 'Sell' && stop <= entry)) {
    return {
      allowed: false,
      side,
      entryPrice: entry,
      stopLoss: stop,
      leverage,
      estimatedLiquidationPrice: calculateEstimatedLiquidationPrice({
        side,
        entryPrice: entry,
        leverage,
        maintenanceMarginRate: mmr,
      }),
      stopDistancePct: 0,
      liqDistancePct: 0,
      bufferMarginPct: 0,
      recommendedMaxLeverage: 1,
      suggestedQty: null,
      suggestedNotionalUsd: null,
      riskUsd: null,
      reason:
        side === 'Buy'
          ? 'Long stop loss must sit strictly below entry price.'
          : 'Short stop loss must sit strictly above entry price.',
    };
  }

  const stopDistFrac = Math.abs(entry - stop) / entry;
  const stopDistancePct = roundTo(stopDistFrac * 100, 4);
  const liqPrice = calculateEstimatedLiquidationPrice({
    side,
    entryPrice: entry,
    leverage,
    maintenanceMarginRate: mmr,
  });
  const liqDistFrac = Math.abs(entry - liqPrice) / entry;
  const liqDistancePct = roundTo(liqDistFrac * 100, 4);
  const bufferMarginPct = roundTo(liqDistancePct - stopDistancePct, 4);

  const requiredLiqDistFrac = stopDistFrac + bufferPct / 100 + mmr;
  const recommendedMaxLeverage = Math.max(
    1,
    Math.floor(1 / Math.max(0.001, requiredLiqDistFrac))
  );

  const allowed =
    (side === 'Buy' ? stop > liqPrice : stop < liqPrice) && bufferMarginPct >= bufferPct;

  let riskUsd: number | null = null;
  let suggestedNotionalUsd: number | null = null;
  let suggestedQty: number | null = null;
  if (
    typeof input.accountBalanceUsd === 'number' &&
    input.accountBalanceUsd > 0 &&
    typeof input.riskPct === 'number' &&
    input.riskPct > 0
  ) {
    riskUsd = roundTo(input.accountBalanceUsd * (input.riskPct / 100), 2);
    suggestedNotionalUsd = roundTo(riskUsd / stopDistFrac, 2);
    suggestedQty = roundTo(suggestedNotionalUsd / entry, 6);
  }

  const reason = allowed
    ? `Safe: SL (${stopDistancePct}%) sits ${bufferMarginPct}% inside estimated liq (${liqDistancePct}%).`
    : `Blocked: at ${leverage}x, SL (${stopDistancePct}%) is too close to or beyond liquidation (${liqDistancePct}%). Lower leverage to <= ${recommendedMaxLeverage}x.`;

  return {
    allowed,
    side,
    entryPrice: entry,
    stopLoss: stop,
    leverage,
    estimatedLiquidationPrice: liqPrice,
    stopDistancePct,
    liqDistancePct,
    bufferMarginPct,
    recommendedMaxLeverage,
    suggestedQty,
    suggestedNotionalUsd,
    riskUsd,
    reason,
  };
}

export function evaluateLosingStreakThrottle(
  recentClosedTrades: readonly Pick<DeskTradeJournalEntry, 'pnlUsd' | 'rMultiple' | 'closedAt'>[],
  rules: Pick<
    DeskRulesConfig,
    'losingStreakTrigger' | 'losingStreakThrottleFactor' | 'losingStreakThrottleTrades'
  >,
  manualResetAtIso?: string | null
): DeskLosingStreakState {
  const trigger = Math.max(1, Math.floor(rules.losingStreakTrigger || 4));
  const factor = Math.max(0.1, Math.min(1, rules.losingStreakThrottleFactor || 0.5));
  const throttleTrades = Math.max(1, Math.floor(rules.losingStreakThrottleTrades || 10));

  const cutoffMs = manualResetAtIso ? Date.parse(manualResetAtIso) : 0;
  const sorted = [...recentClosedTrades]
    .filter((t) => {
      if (!cutoffMs || !Number.isFinite(cutoffMs)) return true;
      return Date.parse(t.closedAt) > cutoffMs;
    })
    .sort((a, b) => Date.parse(a.closedAt) - Date.parse(b.closedAt));

  let consecutiveLosses = 0;
  let throttleRemainingTrades = 0;
  let lastUpdatedAt: string | null = null;

  for (const t of sorted) {
    lastUpdatedAt = t.closedAt;
    const isLoss = t.pnlUsd < -1e-6 || t.rMultiple < -1e-6;
    if (isLoss) {
      consecutiveLosses += 1;
      if (consecutiveLosses >= trigger) {
        throttleRemainingTrades = throttleTrades;
      } else if (throttleRemainingTrades > 0) {
        throttleRemainingTrades = Math.max(0, throttleRemainingTrades - 1);
      }
    } else {
      consecutiveLosses = 0;
      if (throttleRemainingTrades > 0) {
        throttleRemainingTrades = Math.max(0, throttleRemainingTrades - 1);
      }
    }
  }

  const isThrottled = throttleRemainingTrades > 0;
  return {
    consecutiveLosses,
    throttleRemainingTrades,
    activeMultiplier: isThrottled ? factor : 1,
    isThrottled,
    lastUpdatedAt,
  };
}

export function detectAntiLooseningViolations(
  prev: DeskRulesConfig,
  next: DeskRulesConfig,
  changesThisWeek: number
): string[] {
  const violations: string[] = [];

  if (next.riskPerTradePct > prev.riskPerTradePct + 1e-9) {
    violations.push(`Risk per trade increased (${prev.riskPerTradePct}% → ${next.riskPerTradePct}%)`);
  }
  if (next.maxLeverage > prev.maxLeverage) {
    violations.push(`Max leverage increased (${prev.maxLeverage}x → ${next.maxLeverage}x)`);
  }
  if (next.dailyLossLimitPct > prev.dailyLossLimitPct + 1e-9) {
    violations.push(
      `Daily loss limit increased (${prev.dailyLossLimitPct}% → ${next.dailyLossLimitPct}%)`
    );
  }
  if (next.maxOpenPositions > prev.maxOpenPositions) {
    violations.push(
      `Max open positions increased (${prev.maxOpenPositions} → ${next.maxOpenPositions})`
    );
  }
  if (next.liqSafetyBufferPct < prev.liqSafetyBufferPct - 1e-9) {
    violations.push(
      `Liquidation buffer tightened downward (${prev.liqSafetyBufferPct}% → ${next.liqSafetyBufferPct}%)`
    );
  }
  if (prev.macroBlackoutEnabled && !next.macroBlackoutEnabled) {
    violations.push('Macro blackout window disabled');
  }
  if (prev.blockSlWidening && !next.blockSlWidening) {
    violations.push('Stop-loss widening protection disabled');
  }
  if (prev.blockAddToLoser && !next.blockAddToLoser) {
    violations.push('Add-to-loser block disabled');
  }
  if (changesThisWeek >= prev.maxRuleChangesPerWeek) {
    violations.push(
      `Weekly rule-change budget reached (${changesThisWeek}/${prev.maxRuleChangesPerWeek})`
    );
  }

  return violations;
}

function getTradeFieldValue(
  trade: DeskTradeJournalEntry,
  field: DeskFilterRule['field']
): string | number | boolean | null {
  switch (field) {
    case 'fundingRate':
      return trade.context.fundingRate ?? null;
    case 'rsi':
      return trade.context.rsi ?? null;
    case 'absSlippageBps':
      return trade.context.slippageBps != null ? Math.abs(trade.context.slippageBps) : null;
    case 'leverage':
      return trade.leverage;
    case 'riskPct':
      return trade.rMultiple !== 0 && trade.pnlUsd !== 0 ? Math.abs(trade.pnlUsd / Math.max(0.01, Math.abs(trade.rMultiple))) : null;
    case 'session':
      return trade.context.session ?? null;
    case 'side':
      return trade.side;
    case 'timeframe':
      return trade.timeframe;
    case 'mtfBiasAligned': {
      const bias = (trade.context.mtfBias ?? '').toLowerCase();
      if (!bias) return null;
      if (trade.side === 'Buy') return bias.includes('bull');
      return bias.includes('bear');
    }
    default:
      return null;
  }
}

export function testCandidateFilter(
  trades: readonly DeskTradeJournalEntry[],
  rule: DeskFilterRule
): DeskFilterTestResult {
  let evaluatedTrades = 0;
  let blockedCount = 0;
  let blockedWins = 0;
  let blockedLosses = 0;
  let totalWins = 0;
  let rSaved = 0;
  let rLost = 0;

  for (const t of trades) {
    if (t.isShadow) continue;
    const val = getTradeFieldValue(t, rule.field);
    if (val === null || val === undefined) continue;
    evaluatedTrades += 1;

    const isWin = t.rMultiple > 0 || (t.rMultiple === 0 && t.pnlUsd > 0);
    if (isWin) totalWins += 1;

    let matches = false;
    if (typeof rule.value === 'number' && typeof val === 'number') {
      if (rule.operator === '>') matches = val > rule.value;
      else if (rule.operator === '>=') matches = val >= rule.value;
      else if (rule.operator === '<') matches = val < rule.value;
      else if (rule.operator === '<=') matches = val <= rule.value;
      else if (rule.operator === '==') matches = Math.abs(val - rule.value) < 1e-9;
      else if (rule.operator === '!=') matches = Math.abs(val - rule.value) >= 1e-9;
    } else if (typeof rule.value === 'boolean' && typeof val === 'boolean') {
      matches = rule.operator === '==' ? val === rule.value : val !== rule.value;
    } else {
      const lhs = String(val).trim().toLowerCase();
      const rhs = String(rule.value).trim().toLowerCase();
      matches = rule.operator === '==' ? lhs === rhs : rule.operator === '!=' ? lhs !== rhs : false;
    }

    if (matches) {
      blockedCount += 1;
      if (t.rMultiple >= 0 && t.pnlUsd >= 0) {
        blockedWins += 1;
        rLost += Math.max(0, t.rMultiple);
      } else {
        blockedLosses += 1;
        rSaved += Math.abs(t.rMultiple);
      }
    }
  }

  const winnersBlockedPct = totalWins > 0 ? roundTo((blockedWins / totalWins) * 100, 1) : 0;
  const netRDelta = roundTo(rSaved - rLost, 2);
  const verdict: 'add_it' | 'skip' =
    blockedCount > 0 && rSaved > rLost && winnersBlockedPct < 20 ? 'add_it' : 'skip';

  const summary =
    blockedCount === 0
      ? `Rule matched 0 of ${evaluatedTrades} logged trades with that field.`
      : verdict === 'add_it'
        ? `ADD IT: saves ${roundTo(rSaved, 2)}R, costs ${roundTo(rLost, 2)}R (net +${netRDelta}R, blocks ${winnersBlockedPct}% of winners).`
        : `SKIP: saves ${roundTo(rSaved, 2)}R vs costs ${roundTo(rLost, 2)}R (net ${netRDelta >= 0 ? '+' : ''}${netRDelta}R, blocks ${winnersBlockedPct}% of winners).`;

  return {
    rule,
    evaluatedTrades,
    blockedCount,
    blockedWins,
    blockedLosses,
    winnersBlockedPct,
    rSaved: roundTo(rSaved, 2),
    rLost: roundTo(rLost, 2),
    netRDelta,
    verdict,
    summary,
  };
}

export function computeWeeklyTearSheet(
  journal: readonly DeskTradeJournalEntry[],
  blockedSignals: readonly DeskBlockedSignalRecord[],
  periodDays = 30,
  nowMs = Date.now()
): DeskWeeklyTearSheet {
  const cutoffMs = nowMs - Math.max(1, periodDays) * 86_400_000;
  const trades = journal
    .filter((t) => !t.isShadow && Date.parse(t.closedAt) >= cutoffMs)
    .sort((a, b) => Date.parse(a.closedAt) - Date.parse(b.closedAt));

  let wins = 0;
  let losses = 0;
  let scratches = 0;
  let grossWinUsd = 0;
  let grossLossUsd = 0;
  let sumWinR = 0;
  let sumLossR = 0;
  let totalPnlUsd = 0;
  let totalR = 0;
  let totalFeesUsd = 0;
  let totalFundingUsd = 0;

  let curEqUsd = 0;
  let peakEqUsd = 0;
  let peakTimeMs = trades.length > 0 ? Date.parse(trades[0].closedAt) : nowMs;
  let maxDrawdownUsd = 0;
  let maxDrawdownDurationDays = 0;

  let curEqR = 0;
  let peakEqR = 0;
  let maxDrawdownR = 0;

  let curLossStreak = 0;
  let worstLosingStreak = 0;

  const dailyMap = new Map<string, { pnlUsd: number; totalR: number; trades: number }>();
  const buckets = [
    { label: '≤ -2R', min: -Infinity, max: -2, count: 0 },
    { label: '-2R to -1R', min: -2, max: -1, count: 0 },
    { label: '-1R to 0R', min: -1, max: 0, count: 0 },
    { label: '0R to +1R', min: 0, max: 1, count: 0 },
    { label: '+1R to +2R', min: 1, max: 2, count: 0 },
    { label: '> +2R', min: 2, max: Infinity, count: 0 },
  ];

  for (const t of trades) {
    totalPnlUsd += t.pnlUsd;
    totalR += t.rMultiple;
    totalFeesUsd += Math.max(0, t.feesUsd);
    totalFundingUsd += t.fundingUsd;

    if (t.pnlUsd > 1e-6) {
      wins += 1;
      grossWinUsd += t.pnlUsd;
      sumWinR += t.rMultiple;
      curLossStreak = 0;
    } else if (t.pnlUsd < -1e-6) {
      losses += 1;
      grossLossUsd += Math.abs(t.pnlUsd);
      sumLossR += Math.abs(t.rMultiple);
      curLossStreak += 1;
      if (curLossStreak > worstLosingStreak) worstLosingStreak = curLossStreak;
    } else {
      scratches += 1;
      curLossStreak = 0;
    }

    const tMs = Date.parse(t.closedAt);
    curEqUsd += t.pnlUsd;
    if (curEqUsd >= peakEqUsd) {
      peakEqUsd = curEqUsd;
      peakTimeMs = tMs;
    } else {
      maxDrawdownUsd = Math.max(maxDrawdownUsd, peakEqUsd - curEqUsd);
      maxDrawdownDurationDays = Math.max(maxDrawdownDurationDays, (tMs - peakTimeMs) / 86_400_000);
    }

    curEqR += t.rMultiple;
    if (curEqR >= peakEqR) {
      peakEqR = curEqR;
    } else {
      maxDrawdownR = Math.max(maxDrawdownR, peakEqR - curEqR);
    }

    const dateUtc = t.closedAt.slice(0, 10);
    const cell = dailyMap.get(dateUtc) ?? { pnlUsd: 0, totalR: 0, trades: 0 };
    cell.pnlUsd += t.pnlUsd;
    cell.totalR += t.rMultiple;
    cell.trades += 1;
    dailyMap.set(dateUtc, cell);

    for (const b of buckets) {
      if (
        (b.min === -Infinity && t.rMultiple <= b.max) ||
        (b.max === Infinity && t.rMultiple > b.min) ||
        (t.rMultiple > b.min && t.rMultiple <= b.max)
      ) {
        b.count += 1;
        break;
      }
    }
  }

  let wouldWin = 0;
  let wouldLose = 0;
  let rSaved = 0;
  let rLost = 0;
  for (const b of blockedSignals) {
    if (Date.parse(b.createdAt) < cutoffMs) continue;
    if (b.counterfactualOutcome === 'would_win') {
      wouldWin += 1;
      rLost += Math.abs(b.counterfactualR ?? 0);
    } else if (b.counterfactualOutcome === 'would_lose') {
      wouldLose += 1;
      rSaved += Math.abs(b.counterfactualR ?? 0);
    }
  }

  const totalTrades = trades.length;
  const winRatePct = totalTrades > 0 ? roundTo((wins / totalTrades) * 100, 1) : 0;
  const profitFactor =
    grossLossUsd > 0 ? roundTo(grossWinUsd / grossLossUsd, 2) : grossWinUsd > 0 ? 99 : 0;
  const expectancyR = totalTrades > 0 ? roundTo(totalR / totalTrades, 2) : 0;

  return {
    generatedAt: new Date(nowMs).toISOString(),
    periodDays,
    totalTrades,
    wins,
    losses,
    scratches,
    winRatePct,
    profitFactor,
    expectancyR,
    avgWinR: wins > 0 ? roundTo(sumWinR / wins, 2) : 0,
    avgLossR: losses > 0 ? roundTo(sumLossR / losses, 2) : 0,
    totalPnlUsd: roundTo(totalPnlUsd, 2),
    totalR: roundTo(totalR, 2),
    maxDrawdownUsd: roundTo(maxDrawdownUsd, 2),
    maxDrawdownR: roundTo(maxDrawdownR, 2),
    maxDrawdownDurationDays: roundTo(maxDrawdownDurationDays, 1),
    worstLosingStreak,
    totalFeesUsd: roundTo(totalFeesUsd, 2),
    totalFundingUsd: roundTo(totalFundingUsd, 2),
    netAfterDragUsd: roundTo(totalPnlUsd - totalFeesUsd + totalFundingUsd, 2),
    blockedSummary: {
      total: blockedSignals.filter((b) => Date.parse(b.createdAt) >= cutoffMs).length,
      wouldWin,
      wouldLose,
      rSaved: roundTo(rSaved, 2),
      rLost: roundTo(rLost, 2),
    },
    rHistogram: buckets.map((b) => ({ label: b.label, count: b.count })),
    dailyReturns: Array.from(dailyMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([dateUtc, cell]) => ({
        dateUtc,
        pnlUsd: roundTo(cell.pnlUsd, 2),
        totalR: roundTo(cell.totalR, 2),
        trades: cell.trades,
      })),
  };
}

export function buildMorningBrief(input: {
  rules: DeskRulesConfig;
  journal: readonly DeskTradeJournalEntry[];
  blockedSignals: readonly DeskBlockedSignalRecord[];
  openPositionsCount?: number;
  recentRuleChanges?: number;
  nowMs?: number;
}): DeskMorningBrief {
  const nowMs = input.nowMs ?? Date.now();
  const since24h = nowMs - 86_400_000;
  const recent = input.journal
    .filter((t) => !t.isShadow && Date.parse(t.closedAt) >= since24h)
    .sort((a, b) => a.pnlUsd - b.pnlUsd);

  const redTrades = recent.filter((t) => t.pnlUsd < 0);
  const greenTrades = recent.filter((t) => t.pnlUsd >= 0);
  const pnl24h = roundTo(recent.reduce((acc, t) => acc + t.pnlUsd, 0), 2);
  const r24h = roundTo(recent.reduce((acc, t) => acc + t.rMultiple, 0), 2);

  const recentBlocked = input.blockedSignals.filter((b) => Date.parse(b.createdAt) >= since24h);
  const counts = new Map<string, number>();
  for (const b of recentBlocked) {
    counts.set(b.reasonCode, (counts.get(b.reasonCode) ?? 0) + 1);
  }
  const topBlockReasons = Array.from(counts.entries())
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 3);

  const bestSavedLoss =
    recentBlocked
      .filter((b) => b.counterfactualOutcome === 'would_lose')
      .sort((a, b) => Math.abs(b.counterfactualR ?? 0) - Math.abs(a.counterfactualR ?? 0))[0] ??
    null;
  const costliestBlockedWin =
    recentBlocked
      .filter((b) => b.counterfactualOutcome === 'would_win')
      .sort((a, b) => Math.abs(b.counterfactualR ?? 0) - Math.abs(a.counterfactualR ?? 0))[0] ??
    null;

  const todayIso = new Date(nowMs).toISOString().slice(0, 10);
  const macroToday = input.rules.macroEvents.filter(
    (e) => e.enabled && e.timestampUtcIso.slice(0, 10) === todayIso
  );

  const openPositionsCount = input.openPositionsCount ?? 0;
  const recentRuleChanges = input.recentRuleChanges ?? 0;

  const lines: string[] = [
    `1. Mode: ${input.rules.emergencyMode.toUpperCase()} | Risk ${input.rules.riskPerTradePct}% | Max Lev ${input.rules.maxLeverage}x | Daily DD Cap ${input.rules.dailyLossLimitPct}%`,
    `2. 24h Result: ${pnl24h >= 0 ? '+' : ''}$${pnl24h.toFixed(2)} (${r24h >= 0 ? '+' : ''}${r24h.toFixed(2)}R) across ${recent.length} trade(s) (${redTrades.length} red / ${greenTrades.length} green)`,
    redTrades.length > 0
      ? `3. Red First: ${redTrades
          .slice(0, 3)
          .map((t) => `${t.symbol} ${t.side} ${t.rMultiple.toFixed(2)}R ($${t.pnlUsd.toFixed(2)}) [${t.closingRule}]`)
          .join(' | ')}`
      : '3. Red First: None in the last 24h.',
    greenTrades.length > 0
      ? `4. Green: ${greenTrades
          .slice(0, 3)
          .map((t) => `${t.symbol} ${t.side} +${t.rMultiple.toFixed(2)}R (+$${t.pnlUsd.toFixed(2)})`)
          .join(' | ')}`
      : '4. Green: None in the last 24h.',
    `5. Open Positions: ${openPositionsCount} (Max ${input.rules.maxOpenPositions} | Max/coin ${input.rules.maxPerSymbol})`,
    topBlockReasons.length > 0
      ? `6. Top Blocks: ${topBlockReasons.map((r) => `${r.reason} (${r.count})`).join(', ')}`
      : '6. Top Blocks: 0 blocked setups in last 24h.',
    `7. Counterfactuals: Saved=${bestSavedLoss ? `${bestSavedLoss.symbol} ${bestSavedLoss.counterfactualR ?? -1}R` : '—'} | Missed=${costliestBlockedWin ? `${costliestBlockedWin.symbol} +${costliestBlockedWin.counterfactualR ?? 1}R` : '—'}`,
    macroToday.length > 0
      ? `8. Macro Blackouts Today (UTC): ${macroToday.map((m) => `${m.label} @ ${m.timestampUtcIso.slice(11, 16)}`).join(', ')}`
      : '8. Macro Blackouts Today (UTC): None scheduled.',
    `9. Rule Changes (7d): ${recentRuleChanges}/${input.rules.maxRuleChangesPerWeek} | Anti-loosening: ${input.rules.antiLooseningEnabled ? 'ON' : 'OFF'}`,
    '10. Check open stops vs liquidation before starting the session.',
  ];

  return {
    generatedAt: new Date(nowMs).toISOString(),
    emergencyMode: input.rules.emergencyMode,
    lines,
    text: lines.join('\n'),
    redTrades,
    greenTrades,
    topBlockReasons,
    counterfactualHighlight: {
      bestSavedLoss,
      costliestBlockedWin,
    },
    macroToday,
    openPositionsCount,
    recentRuleChanges,
  };
}

export function computeShadowStats(
  trades: readonly DeskTradeJournalEntry[]
): DeskShadowComparison['liveStats'] {
  const sorted = [...trades].sort((a, b) => Date.parse(a.closedAt) - Date.parse(b.closedAt));
  if (sorted.length === 0) {
    return { trades: 0, winRatePct: 0, avgR: 0, totalR: 0, maxDrawdownR: 0 };
  }
  let wins = 0;
  let totalR = 0;
  let eqR = 0;
  let peakR = 0;
  let maxDdR = 0;
  for (const t of sorted) {
    if (t.rMultiple > 0 || (t.rMultiple === 0 && t.pnlUsd > 0)) wins += 1;
    totalR += t.rMultiple;
    eqR += t.rMultiple;
    if (eqR >= peakR) peakR = eqR;
    else maxDdR = Math.max(maxDdR, peakR - eqR);
  }
  return {
    trades: sorted.length,
    winRatePct: roundTo((wins / sorted.length) * 100, 1),
    avgR: roundTo(totalR / sorted.length, 2),
    totalR: roundTo(totalR, 2),
    maxDrawdownR: roundTo(maxDdR, 2),
  };
}

function escHtml(v: unknown): string {
  return String(v ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function formatTearSheetHtml(sheet: DeskWeeklyTearSheet): string {
  const rows = sheet.dailyReturns
    .map(
      (d) =>
        `<tr><td>${escHtml(d.dateUtc)}</td><td>${escHtml(d.trades)}</td><td>${d.pnlUsd >= 0 ? '+' : ''}$${escHtml(d.pnlUsd.toFixed(2))}</td><td>${d.totalR >= 0 ? '+' : ''}${escHtml(d.totalR.toFixed(2))}R</td></tr>`
    )
    .join('');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Sentinel Charts Tear Sheet (${escHtml(sheet.periodDays)}d)</title>
<style>
  body{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;background:#0b0e14;color:#e5e7eb;padding:24px;max-width:960px;margin:0 auto;}
  h1{font-size:20px;margin-bottom:4px;}
  .grid{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin:16px 0;}
  .card{background:#121722;border:1px solid #263042;border-radius:8px;padding:12px;}
  .label{font-size:11px;color:#9ca3af;text-transform:uppercase;}
  .val{font-size:18px;font-weight:700;margin-top:4px;}
  table{width:100%;border-collapse:collapse;margin-top:16px;font-size:12px;}
  th,td{border:1px solid #263042;padding:6px 10px;text-align:right;}
  th:first-child,td:first-child{text-align:left;}
</style>
</head>
<body>
  <h1>Sentinel Charts — Performance Tear Sheet</h1>
  <div>Window: last ${escHtml(sheet.periodDays)} days · Generated ${escHtml(sheet.generatedAt)}</div>
  <div class="grid">
    <div class="card"><div class="label">Trades</div><div class="val">${escHtml(sheet.totalTrades)}</div></div>
    <div class="card"><div class="label">Win Rate</div><div class="val">${escHtml(sheet.winRatePct)}%</div></div>
    <div class="card"><div class="label">Profit Factor</div><div class="val">${escHtml(sheet.profitFactor)}</div></div>
    <div class="card"><div class="label">Expectancy</div><div class="val">${sheet.expectancyR >= 0 ? '+' : ''}${escHtml(sheet.expectancyR)}R</div></div>
    <div class="card"><div class="label">Total PnL</div><div class="val">${sheet.totalPnlUsd >= 0 ? '+' : ''}$${escHtml(sheet.totalPnlUsd.toFixed(2))}</div></div>
    <div class="card"><div class="label">Max Drawdown</div><div class="val">-${escHtml(sheet.maxDrawdownR)}R (-$${escHtml(sheet.maxDrawdownUsd.toFixed(2))})</div></div>
    <div class="card"><div class="label">Worst Streak</div><div class="val">${escHtml(sheet.worstLosingStreak)} losses</div></div>
    <div class="card"><div class="label">Fee + Funding Drag</div><div class="val">-$${escHtml(sheet.totalFeesUsd.toFixed(2))} / ${sheet.totalFundingUsd >= 0 ? '+' : ''}$${escHtml(sheet.totalFundingUsd.toFixed(2))}</div></div>
  </div>
  <h2>Daily Returns</h2>
  <table><thead><tr><th>Date (UTC)</th><th>Trades</th><th>PnL</th><th>Total R</th></tr></thead><tbody>${rows}</tbody></table>
</body>
</html>`;
}
