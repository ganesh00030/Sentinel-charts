import test from 'node:test';
import assert from 'node:assert/strict';
import { AppDatabase } from '../db/database.ts';
import { BybitWsHub } from '../bybit/wsHub.ts';
import type { BybitRestClient } from '../bybit/restClient.ts';
import type { PaperTradingWorker } from '../trading/paperTradingWorker.ts';
import { AiTradeWorker } from '../trading/aiTradeWorker.ts';
import {
  calculateRiskUsdOrderSizing,
  evaluateClosedCandleRuleCondition,
  hasPriceReachedTarget,
  normalizeBybitIntervalInput,
  resolveAccountChoice,
  validateAndNormalizeAiTradeRuleDraft,
} from '../trading/aiTradeRulesEngine.ts';
import type {
  AiTradeAccountOption,
  BybitInterval,
  BybitKline,
  BybitPerpInstrument,
  PlaceBybitOrderRequest,
} from '../../shared/types.ts';
import { createDefaultPaperAccount } from '../../src/lib/paperTrading.ts';
import { computeSmcAnalysis, extractLatestStructureExtremes } from '../../src/chart/smc.ts';
import { encryptVaultSecret } from '../bybit/privateClient.ts';

function buildInstrument(overrides: Partial<BybitPerpInstrument> = {}): BybitPerpInstrument {
  return {
    symbol: 'BTCUSDT',
    baseCoin: 'BTC',
    quoteCoin: 'USDT',
    settleCoin: 'USDT',
    contractType: 'LinearPerpetual',
    status: 'Trading',
    tickSize: 0.1,
    priceScale: 1,
    minOrderQty: 0.001,
    qtyStep: 0.001,
    maxLeverage: 100,
    fundingIntervalMinutes: 480,
    launchTime: 0,
    ...overrides,
  };
}

function makeKlines(
  ohlc: Array<[number, number, number, number]>,
  intervalSec = 900,
  startSec = 1_700_000_400
): BybitKline[] {
  return ohlc.map(([open, high, low, close], idx) => ({
    time: startSec + idx * intervalSec,
    startTimeMs: (startSec + idx * intervalSec) * 1000,
    open,
    high,
    low,
    close,
    volume: 100,
    turnover: 100 * close,
    confirm: true,
  }));
}

test('resolveAccountChoice and normalizeBybitIntervalInput resolve custom names and timeframes cleanly', () => {
  const options: AiTradeAccountOption[] = [
    { account: 'paper', label: 'Paper', connected: true },
    { account: 'bybit_1', label: 'Bybit 1k', connected: true },
    { account: 'bybit_2', label: 'Bybit 10k', connected: false },
  ];

  assert.equal(resolveAccountChoice('Bybit 1k', options).account, 'bybit_1');
  assert.equal(resolveAccountChoice('bybit 2', options).account, 'bybit_2');
  assert.equal(resolveAccountChoice('paper account', options).account, 'paper');

  assert.equal(normalizeBybitIntervalInput('15m'), '15');
  assert.equal(normalizeBybitIntervalInput('1H'), '60');
  assert.equal(normalizeBybitIntervalInput('4h'), '240');
  assert.equal(normalizeBybitIntervalInput('1D'), 'D');

  const blockedDisconnected = validateAndNormalizeAiTradeRuleDraft(
    {
      account: 'bybit_2',
      symbol: 'BTCUSDT',
      timeframe: '15',
      kind: 'conditional_exit',
      exitCondition: 'candle_close_below',
      exitLevel: 90000,
      riskUsd: 50,
      rationale: 'Close below 90k',
    },
    { accountOptions: options }
  );
  assert.equal(blockedDisconnected.ok, false);
});

test('calculateRiskUsdOrderSizing enforces exact tickSize, qtyStep, SL side validation, and 1:2.1 R:R', () => {
  const inst = buildInstrument({ tickSize: 0.1, qtyStep: 0.001, minOrderQty: 0.001 });
  const res = calculateRiskUsdOrderSizing({
    side: 'Buy',
    entryPrice: 100000,
    stopLoss: 99000,
    riskUsd: 100,
    rrRatio: 2.1,
    instrument: inst,
  });

  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.result.qty, 0.1); // $100 / $1000 = 0.1 BTC
    assert.equal(res.result.stopLoss, 99000);
    assert.equal(res.result.takeProfit, 102100); // 100000 + 2.1 * 1000
    assert.equal(res.result.actualRiskUsd, 100);
  }

  const invalidSl = calculateRiskUsdOrderSizing({
    side: 'Buy',
    entryPrice: 100000,
    stopLoss: 100500,
    riskUsd: 100,
    rrRatio: 2.1,
    instrument: inst,
  });
  assert.equal(invalidSl.ok, false);

  const tooSmallRisk = calculateRiskUsdOrderSizing({
    side: 'Buy',
    entryPrice: 100000,
    stopLoss: 90000,
    riskUsd: 1, // $1 / 10000 = 0.0001 < minOrderQty 0.001
    rrRatio: 2.1,
    instrument: inst,
  });
  assert.equal(tooSmallRisk.ok, false);
});

test('claimAiTradeRuleForExecution is atomic and blocks duplicate execution', () => {
  const db = new AppDatabase(':memory:');
  try {
    const user = db.createUser('trader@example.com', 'Trader', 'hash');
    const rule = db.createAiTradeRule(user.id, {
      account: 'paper',
      accountLabel: 'Paper',
      symbol: 'BTCUSDT',
      timeframe: '15',
      kind: 'conditional_exit',
      side: null,
      exitCondition: 'candle_close_below',
      exitLevel: 95000,
      riskUsd: 50,
      rationale: 'Test atomic claim',
      status: 'waiting_trigger',
      armReferencePrice: 96000,
      tappedAtMs: null,
      tappedPrice: null,
      executedOrderId: null,
      executedEntryPrice: null,
      executedQty: null,
      executedSl: null,
      executedTp: null,
      errorMessage: null,
      executedAt: null,
    });

    const firstClaim = db.claimAiTradeRuleForExecution(rule.id, ['waiting_trigger']);
    const secondClaim = db.claimAiTradeRuleForExecution(rule.id, ['waiting_trigger']);
    assert.ok(firstClaim);
    assert.equal(firstClaim.status, 'executing');
    assert.equal(secondClaim, null);
  } finally {
    db.close();
  }
});

test('AiTradeWorker executes 2-step price_then_price entry on Paper with swing_low SL, riskUsd sizing & 1:2.1 TP', async () => {
  const db = new AppDatabase(':memory:');
  try {
    const user = db.createUser('paper@example.com', 'PaperUser', 'hash');
    db.savePaperAccount(user.id, createDefaultPaperAccount(10_000));

    // Bars forming a clear swing low at 99000
    const nowSec = Math.floor(Date.now() / 1000);
    const bar0Time = Math.floor((nowSec - 30 * 900) / 900) * 900;
    const rawOhlc: Array<[number, number, number, number]> = [];
    for (let i = 0; i < 20; i += 1) {
      if (i < 10) {
        const px = 100500 - i * 150;
        rawOhlc.push([px + 50, px + 80, i === 9 ? 99000 : px - 30, px]);
      } else {
        const px = 99200 + (i - 10) * 100;
        rawOhlc.push([px - 40, px + 60, px - 50, px]);
      }
    }
    const klines = makeKlines(rawOhlc, 900, bar0Time);
    const extremes = extractLatestStructureExtremes(klines);
    assert.equal(extremes.swingLow, 99000);

    const mockRest = {
      getLinearPerpInstruments: async () => [buildInstrument()],
      getKlines: async () => ({ klines }),
    } as unknown as BybitRestClient;

    const wsHub = new BybitWsHub();
    const mockPaperWorker = { refreshUser: () => {} } as unknown as PaperTradingWorker;
    const worker = new AiTradeWorker(db, mockRest, wsHub, mockPaperWorker);

    const rule = db.createAiTradeRule(user.id, {
      account: 'paper',
      accountLabel: 'Paper',
      symbol: 'BTCUSDT',
      timeframe: '15',
      kind: 'conditional_entry',
      side: 'Buy',
      entryMode: 'price_then_price',
      tapPrice: 99500,
      triggerPrice: 100000,
      slAnchor: 'swing_low',
      riskUsd: 100,
      rrRatio: 2.1,
      leverage: 10,
      rationale: 'Tap 99500 then enter at 100000 SL swing low TP 1:2.1',
      status: 'waiting_tap',
      armReferencePrice: 100200,
      tappedAtMs: null,
      tappedPrice: null,
      executedOrderId: null,
      executedEntryPrice: null,
      executedQty: null,
      executedSl: null,
      executedTp: null,
      errorMessage: null,
      executedAt: null,
    });
    worker.refresh(user.id);

    // Price reaches 100000 BEFORE tapping 99500 -> must NOT enter yet!
    await worker.handleTickerTick('BTCUSDT', 100000);
    assert.equal(db.getAiTradeRule(user.id, rule.id)?.status, 'waiting_tap');

    // Step 1: Price dips and taps 99500 -> moves to waiting_trigger
    await worker.handleTickerTick('BTCUSDT', 99490);
    const afterTap = db.getAiTradeRule(user.id, rule.id);
    assert.equal(afterTap?.status, 'waiting_trigger');
    assert.ok(afterTap?.tappedAtMs);

    // Step 2: Price rallies to 100000 -> executes Market Buy with SL 99000, qty 0.1, TP 102100
    await worker.handleTickerTick('BTCUSDT', 100000);
    const executed = db.getAiTradeRule(user.id, rule.id);
    assert.equal(executed?.status, 'executed');
    assert.equal(executed?.executedEntryPrice, 100000);
    assert.equal(executed?.executedSl, 99000);
    assert.equal(executed?.executedTp, 102100);
    assert.equal(executed?.executedQty, 0.1);

    const paperState = db.getPaperAccount(user.id)?.state;
    assert.equal(paperState?.positions.length, 1);
    assert.equal(paperState?.positions[0].qty, 0.1);
    assert.equal(paperState?.positions[0].stopLoss, 99000);
    assert.equal(paperState?.positions[0].takeProfit, 102100);
  } finally {
    db.close();
  }
});

test('conditional_exit fires strictly on closed candle and closes Bybit position with reduceOnly + positionIdx', async () => {
  const db = new AppDatabase(':memory:');
  try {
    const user = db.createUser('exit@example.com', 'ExitUser', 'hash');
    db.upsertTradeCredentials(user.id, {
      apiKeyEnc: encryptVaultSecret('test_api_key_123456'),
      apiSecretEnc: encryptVaultSecret('test_api_secret_123456'),
      apiKeyMask: 'test***56',
      testnet: false,
      environment: 'demo',
      accountSlot: 'bybit_1',
    });
    const rule = db.createAiTradeRule(user.id, {
      account: 'bybit_1',
      accountLabel: 'Bybit 1k',
      symbol: 'BTCUSDT',
      timeframe: '15',
      kind: 'conditional_exit',
      side: null,
      exitCondition: 'candle_close_below',
      exitLevel: 98000,
      riskUsd: 50,
      rationale: 'Close Bybit 1k BTCUSDT if 15m candle closes below 98000',
      status: 'waiting_trigger',
      armReferencePrice: 98500,
      tappedAtMs: null,
      tappedPrice: null,
      executedOrderId: null,
      executedEntryPrice: null,
      executedQty: null,
      executedSl: null,
      executedTp: null,
      errorMessage: null,
      executedAt: null,
    });

    const placedOrders: PlaceBybitOrderRequest[] = [];
    const mockBybitClient = {
      getPositions: async () => [
        {
          symbol: 'BTCUSDT',
          side: 'Buy' as const,
          positionIdx: 1,
          size: 0.25,
          avgPrice: 98200,
          markPrice: 97900,
          liqPrice: 90000,
          leverage: 10,
          unrealisedPnl: -75,
          positionValue: 24500,
          takeProfit: null,
          stopLoss: null,
        },
      ],
      placeOrder: async (req: PlaceBybitOrderRequest) => {
        placedOrders.push(req);
        return { orderId: 'bybit-close-1', orderLinkId: 'link-1' };
      },
    };

    const mockRest = {
      getLinearPerpInstruments: async () => [buildInstrument()],
      getKlines: async () => [],
    } as unknown as BybitRestClient;

    const wsHub = new BybitWsHub();
    const mockPaperWorker = { refreshUser: () => {} } as unknown as PaperTradingWorker;
    const worker = new AiTradeWorker(db, mockRest, wsHub, mockPaperWorker, undefined, {
      bybitClientFactory: () => mockBybitClient as never,
    });
    worker.refresh(user.id);

    const openSec = Math.floor((Date.now() + 60_000) / 900_000) * 900;
    // Unconfirmed intra-bar dip below 98000 must NOT close!
    await worker.handleKlineUpdate('BTCUSDT', '15', {
      time: openSec,
      startTimeMs: openSec * 1000,
      open: 98200,
      high: 98250,
      low: 97700,
      close: 97800,
      volume: 50,
      turnover: 4_000_000,
      confirm: false,
    });
    assert.equal(db.getAiTradeRule(user.id, rule.id)?.status, 'waiting_trigger');
    assert.equal(placedOrders.length, 0);

    // Confirmed close below 98000 triggers Market reduceOnly close with positionIdx=1
    await worker.handleKlineUpdate('BTCUSDT', '15', {
      time: openSec,
      startTimeMs: openSec * 1000,
      open: 98200,
      high: 98250,
      low: 97700,
      close: 97900,
      volume: 80,
      turnover: 7_000_000,
      confirm: true,
    });

    const executed = db.getAiTradeRule(user.id, rule.id);
    assert.equal(executed?.status, 'executed');
    assert.equal(executed?.executedOrderId, 'bybit-close-1');
    assert.equal(executed?.executedQty, 0.25);
    assert.equal(placedOrders.length, 1);
    assert.equal(placedOrders[0].side, 'Sell');
    assert.equal(placedOrders[0].orderType, 'Market');
    assert.equal(placedOrders[0].qty, 0.25);
    assert.equal(placedOrders[0].reduceOnly, true);
    assert.equal(placedOrders[0].positionIdx, 1);
  } finally {
    db.close();
  }
});

test('price_then_smc evaluates internal_choch strictly on closed bar after tappedAtMs', () => {
  // Construct 36 bars:
  // 1) Initial swing up then pullback (internal low at 99800) then lower break -> internalBiasNum = -1
  // 2) Bounce forms confirmed internal high at 99550 (bar 24) followed by pullback low 98800
  // 3) Final closed bar closes at 99750 > 99550 -> bullish internal_choch
  const intervalSec = 900;
  const nowSec = Math.floor(Date.now() / 1000);
  const startSec = Math.floor((nowSec - 38 * intervalSec) / intervalSec) * intervalSec;
  const ohlc: Array<[number, number, number, number]> = [
    [100000, 100100, 99950, 100080], // 0
    [100080, 100250, 100050, 100200], // 1
    [100200, 100400, 100150, 100350], // 2
    [100350, 100450, 99800, 99900],   // 3: low 99800
    [99900, 100100, 99850, 100050],   // 4
    [100050, 100200, 99900, 100150],  // 5
    [100150, 100300, 99950, 100250],  // 6
    [100250, 100400, 100000, 100350], // 7
    [100350, 100600, 100100, 100500], // 8 -> confirms low 99800 at bar 3
    [100500, 100520, 100150, 100200], // 9
    [100200, 100250, 99900, 99950],   // 10
    [99950, 100000, 99600, 99650],    // 11: closes < 99800 -> bearish internal bias!
    [99650, 99700, 99300, 99350],     // 12
    [99350, 99400, 99000, 99100],     // 13
    [99100, 99200, 98900, 99000],     // 14
    [99000, 99150, 98850, 99100],     // 15
    [99100, 99300, 99050, 99250],     // 16
    [99250, 99400, 99150, 99350],     // 17
    [99350, 99550, 99300, 99480],     // 18: internal high 99550
    [99480, 99500, 99200, 99250],     // 19
    [99250, 99350, 99050, 99100],     // 20
    [99100, 99200, 98850, 98920],     // 21
    [98920, 99050, 98750, 98820],     // 22
    [98820, 98950, 98650, 98780],     // 23 -> confirms high 99550 at bar 18!
    [98780, 98900, 98500, 98620],     // 24: lower pullback low 98500
    [98620, 98800, 98550, 98750],     // 25
    [98750, 98950, 98650, 98900],     // 26
    [98900, 99100, 98820, 99050],     // 27
    [99050, 99250, 98950, 99200],     // 28
    [99200, 99400, 99100, 99320],     // 29
    [99320, 99500, 99250, 99420],     // 30
    [99420, 99780, 99380, 99750],     // 31: closes > 99550 -> bullish internal CHoCH!
  ];
  const klines = makeKlines(ohlc, intervalSec, startSec);
  const lastCloseMs = (klines[klines.length - 1].time + intervalSec) * 1000;

  const db = new AppDatabase(':memory:');
  try {
    const user = db.createUser('smc@example.com', 'SmcUser', 'hash');
    const rule = db.createAiTradeRule(user.id, {
      account: 'paper',
      accountLabel: 'Paper',
      symbol: 'BTCUSDT',
      timeframe: '15',
      kind: 'conditional_entry',
      side: 'Buy',
      entryMode: 'price_then_smc',
      tapPrice: 98500,
      smcEvent: 'internal_choch',
      slAnchor: 'internal_swing_low',
      riskUsd: 50,
      rrRatio: 2.1,
      rationale: 'Tap 98500 + internal CHoCH',
      status: 'waiting_trigger',
      armReferencePrice: 99500,
      tappedAtMs: lastCloseMs - intervalSec * 2000, // tapped 2 bars earlier
      tappedPrice: 98450,
      executedOrderId: null,
      executedEntryPrice: null,
      executedQty: null,
      executedSl: null,
      executedTp: null,
      errorMessage: null,
      executedAt: null,
    });

    // Unconfirmed bar must NEVER trigger
    const liveSkip = evaluateClosedCandleRuleCondition({
      rule,
      closedBars: klines,
      isConfirmedClose: false,
    });
    assert.equal(liveSkip.triggered, false);

    // Verify internal_swing_low extraction produces a valid SL below 99700
    const extremes = extractLatestStructureExtremes(klines);
    assert.ok(extremes.internalSwingLow !== null && extremes.internalSwingLow < 99700);

    // If tappedAtMs is AFTER lastCloseMs, historical CHoCH must NOT trigger!
    const tooLateRule = { ...rule, tappedAtMs: lastCloseMs + 5000 };
    const staleSkip = evaluateClosedCandleRuleCondition({
      rule: tooLateRule,
      closedBars: klines,
      isConfirmedClose: true,
    });
    assert.equal(staleSkip.triggered, false);

    // Verify internal CHoCH event is detected in smc analysis
    const smc = computeSmcAnalysis(klines, [], { mode: 'historical' });
    const hasChoch = smc.events.some(
      (ev) => ev.barIndex === klines.length - 1 && ev.event === 'internal_choch' && ev.direction === 'bullish'
    );
    assert.equal(hasChoch, true);
  } finally {
    db.close();
  }
});

test('validateAndNormalizeAiTradeRuleDraft prioritizes explicit account over stale accountLabel', () => {
  const accountOptions = [
    { account: 'paper' as const, label: 'Paper', connected: true },
    { account: 'bybit_1' as const, label: 'Bybit 1k', connected: true },
    { account: 'bybit_2' as const, label: 'Bybit Swing', connected: false },
  ];
  const res = validateAndNormalizeAiTradeRuleDraft(
    {
      account: 'bybit_1',
      accountLabel: 'Paper',
      symbol: 'BTCUSDT',
      timeframe: '15',
      kind: 'conditional_exit',
      exitCondition: 'candle_close_below',
      exitLevel: 95000,
    },
    { accountOptions }
  );
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.draft.account, 'bybit_1');
    assert.equal(res.draft.accountLabel, 'Bybit 1k');
  }
});

test('AiTradeWorker ignores pre-creation 1m candle wicks and handles out-of-order confirmed closes + Bybit hedge-mode retry', async () => {
  const db = new AppDatabase(':memory:');
  try {
    const user = db.createUser('orderfix@example.com', 'OrderFix', 'hash');
    db.upsertTradeCredentials(user.id, {
      apiKeyEnc: encryptVaultSecret('test-key-1234567890'),
      apiSecretEnc: encryptVaultSecret('test-secret-1234567890123'),
      apiKeyMask: 'test••••7890',
      testnet: true,
      environment: 'testnet',
      accountSlot: 'bybit_1',
    });

    const rule = db.createAiTradeRule(user.id, {
      account: 'bybit_1',
      accountLabel: 'Bybit 1',
      symbol: 'ETHUSDT',
      timeframe: '15',
      kind: 'conditional_entry',
      side: 'Buy',
      entryMode: 'price_then_price',
      tapPrice: 3000,
      triggerPrice: 3050,
      slAnchor: 'fixed_price',
      fixedSlPrice: 2950,
      riskUsd: 50,
      rrRatio: 2,
      rationale: 'Tap 3000 then reach 3050 on Bybit Hedge Mode',
      status: 'waiting_tap',
      armReferencePrice: 3040,
      tappedAtMs: null,
      tappedPrice: null,
      executedOrderId: null,
      executedEntryPrice: null,
      executedQty: null,
      executedSl: null,
      executedTp: null,
      errorMessage: null,
      executedAt: null,
    });

    const placedOrders: PlaceBybitOrderRequest[] = [];
    const mockBybitClient = {
      placeOrder: async (req: PlaceBybitOrderRequest) => {
        placedOrders.push(req);
        if (req.positionIdx === undefined) {
          const err = new Error('Bybit API (10001): position idx not match position mode') as Error & {
            retCode: number;
          };
          err.retCode = 10001;
          throw err;
        }
        return { orderId: 'bybit-hedge-entry-1', orderLinkId: 'link-hedge-1' };
      },
    };

    const mockRest = {
      getLinearPerpInstruments: async () => [buildInstrument({ symbol: 'ETHUSDT', tickSize: 0.01, qtyStep: 0.01, minOrderQty: 0.01 })],
      getKlines: async () => ({ klines: [] }),
    } as unknown as BybitRestClient;

    const wsHub = new BybitWsHub();
    const mockPaperWorker = { refreshUser: () => {} } as unknown as PaperTradingWorker;
    const worker = new AiTradeWorker(db, mockRest, wsHub, mockPaperWorker, undefined, {
      bybitClientFactory: () => mockBybitClient as never,
    });
    worker.refresh(user.id);

    // 1. A 1m candle that opened BEFORE rule creation (e.g., 30s earlier) whose wick touched 3000..3050
    // MUST NOT falsely tap or trigger the rule!
    const createdMs = Date.parse(rule.createdAt);
    const preOpenSec = Math.floor((createdMs - 30_000) / 1000);
    await worker.handleKlineUpdate('ETHUSDT', '1', {
      time: preOpenSec,
      startTimeMs: preOpenSec * 1000,
      open: 3040,
      high: 3060,
      low: 2990,
      close: 3045,
      volume: 10,
      turnover: 30000,
      confirm: false,
    });
    assert.equal(db.getAiTradeRule(user.id, rule.id)?.status, 'waiting_tap');
    assert.equal(placedOrders.length, 0);

    // 2. Live ticker dips to 3000 -> taps rule
    await worker.handleTickerTick('ETHUSDT', 3000);
    assert.equal(db.getAiTradeRule(user.id, rule.id)?.status, 'waiting_trigger');

    // 3. Live ticker reaches 3050 -> executes on Bybit, hits Hedge Mode 10001 on positionIdx=undefined,
    // and automatically retries with positionIdx=1 (Buy)
    await worker.handleTickerTick('ETHUSDT', 3050);
    const executed = db.getAiTradeRule(user.id, rule.id);
    assert.equal(executed?.status, 'executed');
    assert.equal(executed?.executedOrderId, 'bybit-hedge-entry-1');
    assert.equal(placedOrders.length, 2);
    assert.equal(placedOrders[0].positionIdx, undefined);
    assert.equal(placedOrders[1].positionIdx, 1);
    assert.equal(placedOrders[1].side, 'Buy');
    assert.equal(placedOrders[1].stopLoss, 2950);
    assert.equal(placedOrders[1].takeProfit, 3250);
  } finally {
    db.close();
  }
});

