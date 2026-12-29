import assert from 'node:assert/strict';
import test from 'node:test';
import { AppDatabase } from '../db/database.ts';
import { DeskStore } from '../db/deskStore.ts';
import {
  buildMorningBrief,
  computeWeeklyTearSheet,
  createDefaultDeskRulesConfig,
  detectAntiLooseningViolations,
  evaluateLosingStreakThrottle,
  evaluateMacroBlackout,
  evaluateStopVsLiquidationGate,
  formatTearSheetHtml,
  testCandidateFilter,
} from '../trading/deskRiskEngine.ts';
import { handleMcpJsonRpc } from '../mcp/sentinelMcpServer.ts';
import { MultiVenueMarketService } from '../market/multiVenueData.ts';
import { computeBacktestRealismAudit } from '../../src/lib/backtestRealism.ts';
import { DEFAULT_BACKTEST_CONFIG } from '../../src/chart/backtester.ts';

test('Stop-vs-Liquidation gate allows safe stops and blocks stops near/beyond liquidation', () => {
  const safe = evaluateStopVsLiquidationGate({
    side: 'Buy',
    entryPrice: 100,
    stopLoss: 98,
    leverage: 10,
    accountBalanceUsd: 1000,
    riskPct: 1,
    safetyBufferPct: 0.35,
  });
  assert.equal(safe.allowed, true);
  assert.equal(safe.stopDistancePct, 2);
  assert.ok(safe.estimatedLiquidationPrice < safe.stopLoss);
  assert.equal(safe.riskUsd, 10);
  assert.equal(safe.suggestedQty, 5);

  const unsafe = evaluateStopVsLiquidationGate({
    side: 'Buy',
    entryPrice: 100,
    stopLoss: 95,
    leverage: 50,
    safetyBufferPct: 0.35,
  });
  assert.equal(unsafe.allowed, false);
  assert.ok(unsafe.recommendedMaxLeverage < 50);

  const shortSafe = evaluateStopVsLiquidationGate({
    side: 'Sell',
    entryPrice: 100,
    stopLoss: 102,
    leverage: 10,
  });
  assert.equal(shortSafe.allowed, true);
  assert.ok(shortSafe.estimatedLiquidationPrice > shortSafe.stopLoss);
});

test('Macro blackout window detects active release window and upcoming countdown', () => {
  const nowMs = Date.parse('2026-12-29T13:20:00.000Z');
  const events = [
    {
      id: 'cpi',
      label: 'US CPI',
      category: 'CPI' as const,
      timestampUtcIso: '2026-12-29T13:30:00.000Z',
      windowBeforeMin: 15,
      windowAfterMin: 15,
      enabled: true,
    },
  ];
  const active = evaluateMacroBlackout(nowMs, events, 15, 15, true);
  assert.equal(active.active, true);
  assert.equal(active.minutesRemainingInBlackout, 25);

  const disabled = evaluateMacroBlackout(nowMs, events, 15, 15, false);
  assert.equal(disabled.active, false);

  const upcoming = evaluateMacroBlackout(nowMs - 60 * 60_000, events, 15, 15, true);
  assert.equal(upcoming.active, false);
  assert.equal(upcoming.minutesUntilNext, 55);
});

test('Losing-streak auto-throttle halves risk after trigger count', () => {
  const rules = createDefaultDeskRulesConfig();
  const base = Date.now() - 10_000;
  const trades = [1, 2, 3, 4].map((i) => ({
    pnlUsd: -50,
    rMultiple: -1,
    closedAt: new Date(base + i * 1000).toISOString(),
  }));
  const state = evaluateLosingStreakThrottle(trades, rules);
  assert.equal(state.consecutiveLosses, 4);
  assert.equal(state.isThrottled, true);
  assert.equal(state.activeMultiplier, 0.5);
  assert.equal(state.throttleRemainingTrades, 10);

  const afterReset = evaluateLosingStreakThrottle(
    trades,
    rules,
    new Date(base + 5000).toISOString()
  );
  assert.equal(afterReset.isThrottled, false);
  assert.equal(afterReset.activeMultiplier, 1);
});

test('Anti-loosening guard detects risk increases and weekly rule budget', () => {
  const prev = createDefaultDeskRulesConfig();
  const next = {
    ...prev,
    riskPerTradePct: prev.riskPerTradePct + 1,
    maxLeverage: prev.maxLeverage + 10,
    macroBlackoutEnabled: false,
  };
  const v = detectAntiLooseningViolations(prev, next, 3);
  assert.ok(v.some((m) => m.includes('Risk per trade')));
  assert.ok(v.some((m) => m.includes('Max leverage')));
  assert.ok(v.some((m) => m.includes('Macro blackout')));
  assert.ok(v.some((m) => m.includes('Weekly rule-change budget')));
});

test('Candidate rule filter tester computes R saved vs lost and add_it/skip verdict', () => {
  const now = new Date().toISOString();
  const trades = [
    {
      id: '1', tradeRefId: null, platform: 'paper' as const, symbol: 'BTCUSDT', side: 'Buy' as const,
      timeframe: '15m', entryPrice: 100, exitPrice: 99, stopLoss: 99, qty: 1, leverage: 5,
      pnlUsd: -10, rMultiple: -1, feesUsd: 0.5, fundingUsd: 0, minutesHeld: 10, closingRule: 'sl',
      grade: 'C' as const, notes: '', isShadow: false, context: { fundingRate: 0.001 }, openedAt: now, closedAt: now,
    },
    {
      id: '2', tradeRefId: null, platform: 'paper' as const, symbol: 'ETHUSDT', side: 'Buy' as const,
      timeframe: '15m', entryPrice: 100, exitPrice: 98, stopLoss: 98, qty: 1, leverage: 5,
      pnlUsd: -20, rMultiple: -1, feesUsd: 0.5, fundingUsd: 0, minutesHeld: 10, closingRule: 'sl',
      grade: 'D' as const, notes: '', isShadow: false, context: { fundingRate: 0.0009 }, openedAt: now, closedAt: now,
    },
    {
      id: '3', tradeRefId: null, platform: 'paper' as const, symbol: 'SOLUSDT', side: 'Buy' as const,
      timeframe: '15m', entryPrice: 100, exitPrice: 103, stopLoss: 99, qty: 1, leverage: 5,
      pnlUsd: 30, rMultiple: 3, feesUsd: 0.5, fundingUsd: 0, minutesHeld: 30, closingRule: 'tp',
      grade: 'A' as const, notes: '', isShadow: false, context: { fundingRate: 0.0001 }, openedAt: now, closedAt: now,
    },
  ];
  const res = testCandidateFilter(trades, { field: 'fundingRate', operator: '>', value: 0.0006 });
  assert.equal(res.blockedCount, 2);
  assert.equal(res.blockedLosses, 2);
  assert.equal(res.blockedWins, 0);
  assert.equal(res.rSaved, 2);
  assert.equal(res.verdict, 'add_it');

  const sheet = computeWeeklyTearSheet(trades, [], 30);
  assert.equal(sheet.totalTrades, 3);
  assert.equal(sheet.worstLosingStreak, 2);
  const html = formatTearSheetHtml(sheet);
  assert.ok(html.includes('Sentinel Charts'));

  const brief = buildMorningBrief({ rules: createDefaultDeskRulesConfig(), journal: trades, blockedSignals: [] });
  assert.equal(brief.lines.length, 10);
  assert.ok(brief.lines[2].includes('Red First'));
});

test('DeskStore hashed MCP tokens & MCP JSON-RPC initialize / tools/list / tools/call work end-to-end', async () => {
  const db = new AppDatabase(':memory:');
  const user = db.createUser('desk@example.com', 'Desk Trader', 'hash123');
  const store = new DeskStore(db.getConnection());
  const multiVenue = new MultiVenueMarketService();

  const { meta, rawToken } = store.createMcpToken(user.id, 'Test Client');
  assert.ok(rawToken.startsWith('snt_mcp_'));
  assert.equal(store.verifyMcpToken(rawToken)?.userId, user.id);

  const ctx = {
    userId: user.id,
    deskStore: store,
    multiVenue,
    getOpenPositionsCount: () => 2,
  };

  const initRes = await handleMcpJsonRpc({ jsonrpc: '2.0', id: 1, method: 'initialize' }, ctx);
  assert.equal((initRes.result as { serverInfo: { name: string } }).serverInfo.name, 'sentinel-charts-mcp');

  const listRes = await handleMcpJsonRpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, ctx);
  const tools = (listRes.result as { tools: Array<{ name: string }> }).tools;
  assert.ok(tools.some((t) => t.name === 'calculate_position_and_liq_gate'));
  assert.ok(tools.some((t) => t.name === 'get_morning_brief'));

  const callRes = await handleMcpJsonRpc(
    {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'calculate_position_and_liq_gate',
        arguments: { side: 'Buy', entryPrice: 100, stopLoss: 98, leverage: 10 },
      },
    },
    ctx
  );
  const content = (callRes.result as { content: Array<{ text: string }> }).content[0].text;
  assert.equal(JSON.parse(content).allowed, true);

  assert.equal(store.revokeMcpToken(user.id, meta.id), true);
  assert.equal(store.verifyMcpToken(rawToken), null);
  db.close();
});

test('computeBacktestRealismAudit flags slippage/funding drag and computes worst streak', () => {
  const audit = computeBacktestRealismAudit(
    {
      strategyId: 'smc_choch_ob',
      candlesEvaluated: 200,
      totalTrades: 5,
      wins: 2,
      losses: 3,
      winRatePct: 40,
      initialEquityUsd: 10_000,
      finalEquityUsd: 10_020,
      netPnlUsd: 20,
      returnPct: 0.2,
      profitFactor: 1.1,
      maxDrawdownPct: 4,
      expectancyUsd: 4,
      equityCurve: [],
      trades: [
        {
          id: 't1', strategyId: 'smc_choch_ob', side: 'Buy', entryTimeSec: 0, exitTimeSec: 28800,
          entryPrice: 100, exitPrice: 99, stopLoss: 99, takeProfit: 103, qty: 100,
          netPnlUsd: -100, rMultiple: -1, feesUsd: 11, reason: 'stop_loss', partialTpHit: false,
        },
        {
          id: 't2', strategyId: 'smc_choch_ob', side: 'Buy', entryTimeSec: 30000, exitTimeSec: 58800,
          entryPrice: 100, exitPrice: 99, stopLoss: 99, takeProfit: 103, qty: 100,
          netPnlUsd: -100, rMultiple: -1, feesUsd: 11, reason: 'stop_loss', partialTpHit: false,
        },
      ],
    },
    DEFAULT_BACKTEST_CONFIG
  );
  assert.equal(audit.nextCandleEntryEnforced, true);
  assert.equal(audit.worstLosingStreak, 2);
  assert.equal(audit.auditGrade, 'WARN');
  assert.ok(audit.estimatedSlippageCostUsd > 0);
  assert.ok(audit.estimatedFundingDragUsd > 0);
});
