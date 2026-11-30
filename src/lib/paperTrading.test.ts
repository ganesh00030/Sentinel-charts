import test from 'node:test';
import assert from 'node:assert/strict';
import {
  closeAllPaperPositionsForSymbol,
  createDefaultPaperAccount,
  DEFAULT_PAPER_BALANCE_USD,
  evaluatePaperAccountOnPrices,
  placePaperOrder,
  reversePaperPosition,
  updatePaperOrderLevels,
  updatePaperPositionLevels,
} from './paperTrading.ts';

test('Market order fills immediately and sanitizes inverted stale TP/SL levels so it never instant-closes', () => {
  const acc = createDefaultPaperAccount();
  // Switching from a higher Limit drawing to Market at 59200 with stale inverted TP/SL for a Buy
  const placed = placePaperOrder(acc, {
    id: 'pp-mkt-1',
    symbol: 'BTCUSDT',
    side: 'Buy',
    orderType: 'Market',
    qty: 0.1,
    entryPrice: 59200,
    livePrice: 59200,
    leverage: 10,
    takeProfit: 50000, // inverted for Buy
    stopLoss: 81000, // inverted for Buy
  });

  assert.equal(placed.positions.length, 1);
  assert.equal(placed.orders.length, 0);
  assert.equal(placed.positions[0].entryPrice, 59200);
  // Inverted TP/SL are stripped so next tick does NOT immediately close the Market entry
  assert.equal(placed.positions[0].takeProfit, null);
  assert.equal(placed.positions[0].stopLoss, null);

  const afterTick = evaluatePaperAccountOnPrices(placed, { BTCUSDT: 59210 });
  assert.equal(afterTick.changed, false);
  assert.equal(afterTick.next.positions.length, 1);
  assert.equal(afterTick.next.history.length, 0);
});

test('Marketable Limit order fills immediately, while resting Limit order waits and fills on price touch', () => {
  const acc = createDefaultPaperAccount();

  // Buy Limit at 60000 while livePrice is 59000 -> marketable -> fills immediately at 59000
  const marketable = placePaperOrder(acc, {
    id: 'pp-lim-mkt',
    symbol: 'BTCUSDT',
    side: 'Buy',
    orderType: 'Limit',
    qty: 0.1,
    entryPrice: 60000,
    livePrice: 59000,
    leverage: 5,
    takeProfit: 63000,
    stopLoss: 57500,
  });
  assert.equal(marketable.positions.length, 1);
  assert.equal(marketable.orders.length, 0);
  assert.equal(marketable.positions[0].entryPrice, 59000);

  // Resting Sell Limit at 77363 while livePrice is 59200 -> stays open order until price rises to 77363
  const resting = placePaperOrder(acc, {
    id: 'pp-lim-rest',
    symbol: 'BTCUSDT',
    side: 'Sell',
    orderType: 'Limit',
    qty: 0.05,
    entryPrice: 77363,
    livePrice: 59200,
    leverage: 5,
    takeProfit: 68000,
    stopLoss: 81000,
  });
  assert.equal(resting.orders.length, 1);
  assert.equal(resting.positions.length, 0);

  // Price rises to 77500 -> order fills into a Short position
  const filled = evaluatePaperAccountOnPrices(resting, { BTCUSDT: 77500 }).next;
  assert.equal(filled.orders.length, 0);
  assert.equal(filled.positions.length, 1);
  assert.equal(filled.positions[0].side, 'Sell');
  assert.equal(filled.positions[0].entryPrice, 77363);

  // Price drops to TP 67900 -> closes in profit
  const closedTp = evaluatePaperAccountOnPrices(filled, { BTCUSDT: 67900 }).next;
  assert.equal(closedTp.positions.length, 0);
  assert.equal(closedTp.history.length, 1);
  assert.equal(closedTp.history[0].reason, 'take_profit');
  assert.ok(closedTp.balanceUsd > DEFAULT_PAPER_BALANCE_USD);
});

test('Dragging order/position levels and reversing position work accurately across symbols', () => {
  let acc = createDefaultPaperAccount();
  acc = placePaperOrder(acc, {
    id: 'pp-eth-1',
    symbol: 'ETHUSDT',
    side: 'Buy',
    orderType: 'Limit',
    qty: 1,
    entryPrice: 2500,
    livePrice: 2600,
    leverage: 10,
    takeProfit: 2800,
    stopLoss: 2400,
  });

  const ordId = acc.orders[0].id;
  acc = updatePaperOrderLevels(acc, ordId, { price: 2550, takeProfit: 2900 });
  assert.equal(acc.orders[0].price, 2550);
  assert.equal(acc.orders[0].takeProfit, 2900);

  // Fill ETH order
  acc = evaluatePaperAccountOnPrices(acc, { ETHUSDT: 2540 }).next;
  assert.equal(acc.positions.length, 1);
  const posId = acc.positions[0].id;

  // Update position SL/TP via chart drag
  acc = updatePaperPositionLevels(acc, posId, { stopLoss: 2480, takeProfit: 2950 });
  assert.equal(acc.positions[0].stopLoss, 2480);
  assert.equal(acc.positions[0].takeProfit, 2950);

  // Reverse position at 2650 (+$100 realized, new Short at 2650)
  acc = reversePaperPosition(acc, posId, 2650);
  assert.equal(acc.positions.length, 1);
  assert.equal(acc.positions[0].side, 'Sell');
  assert.equal(acc.positions[0].entryPrice, 2650);
  assert.equal(acc.history.length, 1);
  assert.equal(acc.history[0].pnlUsd, 100);
  assert.equal(acc.balanceUsd, DEFAULT_PAPER_BALANCE_USD + 100);
});

test('closeAllPaperPositionsForSymbol liquidates all open positions for target symbol only', () => {
  let acc = createDefaultPaperAccount();
  acc = placePaperOrder(acc, {
    id: 'pp-btc-1',
    symbol: 'BTCUSDT',
    side: 'Buy',
    orderType: 'Market',
    qty: 0.1,
    entryPrice: 60000,
    livePrice: 60000,
    leverage: 10,
    takeProfit: null,
    stopLoss: null,
  });
  acc = placePaperOrder(acc, {
    id: 'pp-btc-2',
    symbol: 'BTCUSDT',
    side: 'Sell',
    orderType: 'Market',
    qty: 0.2,
    entryPrice: 61000,
    livePrice: 61000,
    leverage: 10,
    takeProfit: null,
    stopLoss: null,
  });
  acc = placePaperOrder(acc, {
    id: 'pp-eth-1',
    symbol: 'ETHUSDT',
    side: 'Buy',
    orderType: 'Market',
    qty: 1,
    entryPrice: 3000,
    livePrice: 3000,
    leverage: 5,
    takeProfit: null,
    stopLoss: null,
  });

  // BTC at 61500: +150 on long 0.1, -100 on short 0.2 => +50 net
  const closed = closeAllPaperPositionsForSymbol(acc, 'BTCUSDT', 61500);
  assert.equal(closed.positions.length, 1);
  assert.equal(closed.positions[0].symbol, 'ETHUSDT');
  assert.equal(closed.history.length, 2);
  assert.equal(closed.balanceUsd, DEFAULT_PAPER_BALANCE_USD + 50);
});

test('resolveMergedPaperAccount and sanitizePaperAccountState synchronize desktop and mobile paper orders without blank-state overwrites', async () => {
  const {
    resolveMergedPaperAccount,
    sanitizePaperAccountState,
    hasPaperAccountActivity,
  } = await import('./paperTrading.ts');

  const blankMobile = createDefaultPaperAccount();
  assert.equal(hasPaperAccountActivity(blankMobile), false);

  let desktopWithOrder = createDefaultPaperAccount();
  desktopWithOrder = placePaperOrder(desktopWithOrder, {
    id: 'ord-desktop-1',
    symbol: 'BTCUSDT',
    side: 'Buy',
    orderType: 'Limit',
    qty: 0.25,
    entryPrice: 82500,
    livePrice: 84000,
    leverage: 10,
    takeProfit: 86000,
    stopLoss: 81000,
  });
  desktopWithOrder = { ...desktopWithOrder, updatedAt: 1_700_000_500_000 };
  assert.equal(hasPaperAccountActivity(desktopWithOrder), true);

  // 1. Mobile opens fresh (blank) while cloud has desktop order -> adopts desktop order
  const mergedOnMobile = resolveMergedPaperAccount(blankMobile, desktopWithOrder);
  assert.equal(mergedOnMobile.shouldPushLocalToCloud, false);
  assert.equal(mergedOnMobile.state.orders.length, 1);
  assert.equal(mergedOnMobile.state.orders[0].id, 'ord-desktop-1');
  assert.equal(mergedOnMobile.state.updatedAt, 1_700_000_500_000);

  // 2. Desktop has active local order not yet pushed while cloud is empty -> preserves desktop order
  const mergedOnDesktop = resolveMergedPaperAccount(desktopWithOrder, {
    ...blankMobile,
    updatedAt: 0,
  });
  assert.equal(mergedOnDesktop.shouldPushLocalToCloud, true);
  assert.equal(mergedOnDesktop.state.orders.length, 1);
  assert.equal(mergedOnDesktop.state.orders[0].id, 'ord-desktop-1');

  // 3. Both have activity -> strictly picks newer updatedAt timestamp
  const newerMobileState = {
    ...placePaperOrder(desktopWithOrder, {
      id: 'ord-mobile-2',
      symbol: 'ETHUSDT',
      side: 'Sell',
      orderType: 'Market',
      qty: 1,
      entryPrice: 3100,
      livePrice: 3100,
      leverage: 5,
      takeProfit: 2950,
      stopLoss: 3200,
    }),
    updatedAt: 1_700_000_900_000,
  };
  const resolvedNewer = resolveMergedPaperAccount(desktopWithOrder, newerMobileState);
  assert.equal(resolvedNewer.shouldPushLocalToCloud, false);
  assert.equal(resolvedNewer.state.orders.length, 1);
  assert.equal(resolvedNewer.state.positions.length, 1);
  assert.equal(resolvedNewer.state.positions[0].symbol, 'ETHUSDT');
  assert.equal(resolvedNewer.state.updatedAt, 1_700_000_900_000);

  const sanitized = sanitizePaperAccountState(resolvedNewer.state);
  assert.ok(sanitized);
  assert.equal(sanitized.orders.length, 1);
  assert.equal(sanitized.positions.length, 1);
});

