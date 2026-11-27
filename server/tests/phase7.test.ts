import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateTradeRisk } from '../../src/lib/riskCalculator';
import {
  formatChartTimestampInTimezone,
  formatLiveClockInTimezone,
  formatTickMarkInTimezone,
  getTimezoneOption,
} from '../../src/lib/timezones';

test('calculateTradeRisk computes exact units, margin, risk, reward, and R:R in risk_usd mode (Long)', () => {
  const res = calculateTradeRisk({
    side: 'Buy',
    entryPrice: 100,
    stopLoss: 95, // $5 risk per unit
    takeProfit: 115, // $15 reward per unit -> 1:3 R:R
    accountBalanceUsd: 10000,
    leverage: 10,
    sizingMode: 'risk_usd',
    sizingValue: 200, // risk $200 -> 40 units
    qtyStep: 0.01,
    tickSize: 0.01,
  });

  assert.equal(res.units, 40);
  assert.equal(res.orderValueUsd, 4000);
  assert.equal(res.marginUsd, 400);
  assert.equal(res.pctBalance, 4);
  assert.equal(res.riskUsd, 200);
  assert.equal(res.riskPctBalance, 2);
  assert.equal(res.rewardUsd, 600);
  assert.equal(res.rewardPctBalance, 6);
  assert.equal(res.riskReward, 3);
  assert.equal(res.slPct, 5);
  assert.equal(res.tpPct, 15);
  assert.equal(res.slTicks, 500);
  assert.equal(res.tpTicks, 1500);
});

test('calculateTradeRisk computes risk_pct_balance mode accurately for Short setup', () => {
  const res = calculateTradeRisk({
    side: 'Sell',
    entryPrice: 2000,
    stopLoss: 2050, // $50 risk per unit
    takeProfit: 1875, // $125 reward per unit -> 1:2.5 R:R
    accountBalanceUsd: 5000,
    leverage: 5,
    sizingMode: 'risk_pct_balance',
    sizingValue: 2, // 2% of $5000 = $100 risk -> 2 units
    qtyStep: 0.001,
    tickSize: 0.1,
  });

  assert.equal(res.units, 2);
  assert.equal(res.orderValueUsd, 4000);
  assert.equal(res.marginUsd, 800);
  assert.equal(res.pctBalance, 16);
  assert.equal(res.riskUsd, 100);
  assert.equal(res.riskPctBalance, 2);
  assert.equal(res.rewardUsd, 250);
  assert.equal(res.riskReward, 2.5);
});

test('calculateTradeRisk supports units, usd_margin, and pct_balance sizing modes', () => {
  const byUnits = calculateTradeRisk({
    side: 'Buy',
    entryPrice: 50000,
    stopLoss: 49000,
    takeProfit: 52000,
    accountBalanceUsd: 10000,
    leverage: 20,
    sizingMode: 'units',
    sizingValue: 0.1,
    qtyStep: 0.001,
    tickSize: 0.1,
  });
  assert.equal(byUnits.units, 0.1);
  assert.equal(byUnits.orderValueUsd, 5000);
  assert.equal(byUnits.marginUsd, 250);
  assert.equal(byUnits.riskUsd, 100);
  assert.equal(byUnits.rewardUsd, 200);
  assert.equal(byUnits.riskReward, 2);

  const byMargin = calculateTradeRisk({
    side: 'Buy',
    entryPrice: 100,
    stopLoss: 90,
    takeProfit: 120,
    accountBalanceUsd: 10000,
    leverage: 10,
    sizingMode: 'usd_margin',
    sizingValue: 500, // $500 margin * 10x = $5000 notional -> 50 units
    qtyStep: 1,
    tickSize: 0.01,
  });
  assert.equal(byMargin.units, 50);
  assert.equal(byMargin.marginUsd, 500);
  assert.equal(byMargin.riskUsd, 500);
  assert.equal(byMargin.rewardUsd, 1000);

  const byPctBalance = calculateTradeRisk({
    side: 'Buy',
    entryPrice: 200,
    stopLoss: 190,
    takeProfit: 230,
    accountBalanceUsd: 20000,
    leverage: 4,
    sizingMode: 'pct_balance',
    sizingValue: 5, // 5% of $20000 = $1000 margin * 4x = $4000 notional -> 20 units
    qtyStep: 0.1,
    tickSize: 0.01,
  });
  assert.equal(byPctBalance.units, 20);
  assert.equal(byPctBalance.marginUsd, 1000);
  assert.equal(byPctBalance.pctBalance, 5);
  assert.equal(byPctBalance.riskUsd, 200);
  assert.equal(byPctBalance.rewardUsd, 600);
  assert.equal(byPctBalance.riskReward, 3);
  assert.ok(byPctBalance.estLiquidationPrice !== null && byPctBalance.estLiquidationPrice < 200);

  // Small account risk budget on high-priced BTCUSDT should not collapse units to 0
  const smallRiskBtc = calculateTradeRisk({
    side: 'Buy',
    entryPrice: 60430.7,
    stopLoss: 56208.7,
    takeProfit: 69339.8,
    accountBalanceUsd: 300,
    leverage: 10,
    sizingMode: 'risk_pct_balance',
    sizingValue: 1, // $3 risk / $4,222 SL distance = 0.00071 BTC
    qtyStep: 0.001,
    tickSize: 0.1,
  });
  assert.ok(smallRiskBtc.units > 0);
  assert.ok(smallRiskBtc.orderValueUsd > 0);
  assert.ok(smallRiskBtc.marginUsd > 0);
  assert.ok(smallRiskBtc.riskReward !== null && Math.abs(smallRiskBtc.riskReward - 2.11) < 0.02);
});

test('timezone formatters render UTC, Kolkata (UTC+5:30), and New York clocks & chart labels', () => {
  const sampleMs = Date.UTC(2026, 10, 26, 5, 37, 53); // 05:37:53 UTC = 11:07:53 AM UTC+5:30

  const ist12 = formatLiveClockInTimezone(sampleMs, 'Asia/Kolkata', '12h');
  assert.match(ist12, /11:07:53/);
  assert.match(ist12, /UTC\+5:30/);

  const utc24 = formatLiveClockInTimezone(sampleMs, 'UTC', '24h');
  assert.match(utc24, /05:37:53/);
  assert.match(utc24, /UTC/);

  const hoverIst = formatChartTimestampInTimezone(Math.floor(sampleMs / 1000), 'Asia/Kolkata', {
    timeHoursFormat: '24h',
  });
  assert.match(hoverIst, /11:07/);

  const tickTime = formatTickMarkInTimezone(Math.floor(sampleMs / 1000), 3, 'Asia/Kolkata', '24h');
  assert.match(tickTime, /11:07/);

  const ny = getTimezoneOption('America/New_York');
  assert.equal(ny.id, 'America/New_York');
});
