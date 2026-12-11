import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyPnlOutcome,
  estimateBybitTradeOpenedAt,
  formatLeverageLabel,
  formatSignedPnlUsd,
  formatSignedRoi,
  formatTradeCellTimestamp,
  formatTradeDuration,
  PNL_SNAPSHOT_SIZE,
  resolveAutoTagline,
  resolveOutcomeStatusLabel,
  resolveTradeDurationMs,
} from '../../src/chart/pnlSnapshotComposer';
import { appendSymbolToWatchlistCollection } from '../../src/lib/watchlistSort';
import {
  closePaperPosition,
  createDefaultPaperAccount,
  placePaperOrder,
} from '../../src/lib/paperTrading';

test('classifyPnlOutcome automatically classifies closed profit, loss, breakeven, and open states from USDT PnL', () => {
  assert.equal(
    classifyPnlOutcome({
      isOpen: false,
      roiPct: 45.2,
      pnlUsd: 452,
      entryPrice: 60000,
      exitPrice: 62712,
    }),
    'closed_profit'
  );

  assert.equal(
    classifyPnlOutcome({
      isOpen: false,
      roiPct: -18.5,
      pnlUsd: -185,
      entryPrice: 60000,
      exitPrice: 58890,
    }),
    'closed_loss'
  );

  // Tiny slippage/fee near entry counts as BE
  assert.equal(
    classifyPnlOutcome({
      isOpen: false,
      roiPct: -0.12,
      pnlUsd: -0.24,
      entryPrice: 60000,
      exitPrice: 59993,
    }),
    'closed_be'
  );

  // Exact zero PnL counts as BE
  assert.equal(
    classifyPnlOutcome({
      isOpen: false,
      roiPct: 0,
      pnlUsd: 0,
      entryPrice: 60000,
      exitPrice: 60000,
    }),
    'closed_be'
  );

  // Open position states
  assert.equal(
    classifyPnlOutcome({
      isOpen: true,
      roiPct: 12.4,
      pnlUsd: 124,
      entryPrice: 2500,
      exitPrice: 2531,
    }),
    'open_profit'
  );

  assert.equal(
    classifyPnlOutcome({
      isOpen: true,
      roiPct: -8.2,
      pnlUsd: -82,
      entryPrice: 2500,
      exitPrice: 2479.5,
    }),
    'open_loss'
  );
});

test('auto outcome status labels and taglines match profit, loss, and BE automatically', () => {
  assert.equal(resolveOutcomeStatusLabel('closed_be'), 'CLOSED AT BREAKEVEN (BE)');
  assert.equal(
    resolveOutcomeStatusLabel('closed_profit', 'take_profit'),
    'CLOSED IN PROFIT · TAKE PROFIT'
  );
  assert.equal(
    resolveOutcomeStatusLabel('closed_loss', 'stop_loss'),
    'CLOSED IN LOSS · STOP LOSS'
  );
  assert.notEqual(resolveAutoTagline('closed_profit'), resolveAutoTagline('closed_loss'));
  assert.notEqual(resolveAutoTagline('closed_loss'), resolveAutoTagline('closed_be'));
});

test('formatTradeDuration and resolveTradeDurationMs format seconds, minutes, hours, and days', () => {
  assert.equal(formatTradeDuration(400), '< 1s');
  assert.equal(formatTradeDuration(42_000), '42s');
  assert.equal(formatTradeDuration(14 * 60_000 + 20_000), '14m 20s');
  assert.equal(formatTradeDuration(38 * 60_000 + 15_000), '38m');
  assert.equal(formatTradeDuration(3 * 3600_000 + 18 * 60_000), '3h 18m');
  assert.equal(formatTradeDuration(2 * 86_400_000 + 5 * 3600_000), '2d 5h');

  const closedDur = resolveTradeDurationMs({
    isOpen: false,
    openedAtMs: 1_700_000_000_000,
    closedAtMs: 1_700_007_500_000,
  });
  assert.equal(closedDur, 7_500_000);
  assert.equal(formatTradeDuration(closedDur), '2h 5m');

  const openDur = resolveTradeDurationMs(
    {
      isOpen: true,
      openedAtMs: 1_700_000_000_000,
    },
    1_700_000_900_000
  );
  assert.equal(openDur, 900_000);
  assert.equal(formatTradeDuration(openDur), '15m');
});

test('estimateBybitTradeOpenedAt resolves opening fill timestamp before close', () => {
  const openedAt = estimateBybitTradeOpenedAt({
    symbol: 'BTCUSDT',
    positionSide: 'Buy',
    endTimeMs: 1_700_010_000_000,
    executions: [
      {
        execId: 'close-1',
        orderId: 'o3',
        symbol: 'BTCUSDT',
        side: 'Sell',
        execQty: 0.2,
        execPrice: 62000,
        execTime: 1_700_010_000_000,
        closedSize: 0.2,
        execPnl: 400,
      },
      {
        execId: 'open-2',
        orderId: 'o2',
        symbol: 'BTCUSDT',
        side: 'Buy',
        execQty: 0.1,
        execPrice: 60100,
        execTime: 1_700_005_000_000,
        closedSize: 0,
        execPnl: 0,
      },
      {
        execId: 'open-1',
        orderId: 'o1',
        symbol: 'BTCUSDT',
        side: 'Buy',
        execQty: 0.1,
        execPrice: 59900,
        execTime: 1_700_002_000_000,
        closedSize: 0,
        execPnl: 0,
      },
      {
        execId: 'prev-close',
        orderId: 'o0',
        symbol: 'BTCUSDT',
        side: 'Sell',
        execQty: 0.1,
        execPrice: 59000,
        execTime: 1_700_000_000_000,
        closedSize: 0.1,
        execPnl: 50,
      },
    ],
  });
  assert.equal(openedAt, 1_700_002_000_000);
});

test('signed ROI, PnL, leverage formatters, and square dimensions produce crisp output', () => {
  assert.equal(formatSignedRoi(42.85), '+42.85%');
  assert.equal(formatSignedRoi(-12.4), '-12.40%');
  assert.equal(formatSignedRoi(0, true), '0.00%');
  assert.equal(formatSignedPnlUsd(1428.5), '+$1,428.50 USDT');
  assert.equal(formatSignedPnlUsd(-84.25), '-$84.25 USDT');
  assert.equal(formatLeverageLabel(10), '10x');
  assert.equal(formatLeverageLabel(12.5), '12.5x');
  assert.equal(PNL_SNAPSHOT_SIZE, 1080);

  const sampleUtc = Date.UTC(2026, 11, 11, 14, 22, 0);
  assert.equal(formatTradeCellTimestamp(sampleUtc, 'UTC'), '11 Dec · 14:22');
  assert.equal(formatTradeCellTimestamp(sampleUtc, 'Asia/Kolkata'), '11 Dec · 19:52');
  assert.equal(formatTradeCellTimestamp(null, 'UTC'), null);
});

test('appendSymbolToWatchlistCollection appends new ticker to visual bottom (with or without sections)', () => {
  const plain = appendSymbolToWatchlistCollection(
    { id: 'list-1', label: '1', symbols: ['BTCUSDT', 'ETHUSDT'] },
    'SOLUSDT'
  );
  assert.deepEqual(plain.symbols, ['BTCUSDT', 'ETHUSDT', 'SOLUSDT']);

  const sectioned = appendSymbolToWatchlistCollection(
    {
      id: 'list-1',
      label: '1',
      symbols: ['BTCUSDT', 'ETHUSDT', 'SUIUSDT'],
      sections: [
        { id: 'sec-1', name: 'MAJORS', symbols: ['BTCUSDT', 'ETHUSDT'] },
        { id: 'sec-2', name: 'ALTS', symbols: ['SUIUSDT'] },
      ],
    },
    'LINKUSDT'
  );
  assert.deepEqual(sectioned.symbols, ['BTCUSDT', 'ETHUSDT', 'SUIUSDT', 'LINKUSDT']);
  assert.deepEqual(sectioned.sections?.[0].symbols, ['BTCUSDT', 'ETHUSDT']);
  assert.deepEqual(sectioned.sections?.[1].symbols, ['SUIUSDT', 'LINKUSDT']);
});

test('closePaperPosition preserves leverage on closed trade history for accurate PnL snapshot ROI', () => {
  let acc = createDefaultPaperAccount(10_000);
  acc = placePaperOrder(acc, {
    id: 'pos-lev-1',
    symbol: 'BTCUSDT',
    side: 'Buy',
    orderType: 'Market',
    qty: 0.1,
    entryPrice: 60000,
    livePrice: 60000,
    leverage: 20,
    takeProfit: 63000,
    stopLoss: 59000,
    nowMs: 1_700_000_000_000,
  });
  acc = closePaperPosition(acc, 'pos-lev-1', 61200, 'manual', 1_700_003_600_000);
  assert.equal(acc.history.length, 1);
  assert.equal(acc.history[0].leverage, 20);
  assert.equal(acc.history[0].openedAt, 1_700_000_000_000);
  assert.equal(acc.history[0].closedAt, 1_700_003_600_000);
});
