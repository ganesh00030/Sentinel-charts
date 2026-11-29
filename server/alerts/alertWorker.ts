import type {
  AlertLogRecord,
  AlertRuleRecord,
  BybitInterval,
  BybitKline,
  BybitTicker,
} from '../../shared/types.ts';
import type { AppDatabase } from '../db/database.ts';
import type { BybitRestClient } from '../bybit/restClient.ts';
import type { BybitWsHub } from '../bybit/wsHub.ts';
import { isValidInterval } from '../bybit/parser.ts';
import { evaluateCandleAlert, evaluatePriceAlert } from './evaluator.ts';
import { TelegramService, isSupergroupChatId } from './telegramService.ts';

const ALERT_COOLDOWN_MS = 60_000;
const MAX_CACHED_CANDLES = 220;

const PRICE_CONDITIONS = new Set(['price_above', 'price_below']);

export class AlertWorker {
  private readonly db: AppDatabase;
  private readonly bybitRest: BybitRestClient;
  private readonly wsHub: BybitWsHub;
  public readonly telegram: TelegramService;

  private activeRules: Array<AlertRuleRecord & { userId: string }> = [];
  private readonly lastPriceBySymbol = new Map<string, number>();
  private readonly candleBuffers = new Map<string, BybitKline[]>();
  private readonly loadingKeys = new Set<string>();
  private readonly cooldowns = new Map<string, number>();

  private unsubTicker: (() => void) | null = null;
  private unsubKline: (() => void) | null = null;

  constructor(
    db: AppDatabase,
    bybitRest: BybitRestClient,
    wsHub: BybitWsHub,
    telegram?: TelegramService
  ) {
    this.db = db;
    this.bybitRest = bybitRest;
    this.wsHub = wsHub;
    this.telegram = telegram ?? new TelegramService(db);
  }

  public start(): void {
    this.unsubTicker = this.wsHub.onTicker((symbol, delta) => {
      this.handleTicker(symbol, delta);
    });
    this.unsubKline = this.wsHub.onKline((symbol, interval, kline) => {
      this.handleKline(symbol, interval, kline);
    });
    this.refresh(false);
    // Notify Telegram on every server boot / deploy / restart & auto-sync forum topics
    void this.telegram.notifyStartup(this.activeRules).catch((err) => {
      console.warn('[AlertWorker] Startup Telegram notification error:', err);
    });
  }

  public stop(): void {
    this.unsubTicker?.();
    this.unsubKline?.();
    this.unsubTicker = null;
    this.unsubKline = null;
    this.wsHub.pinServerTopics('alert-worker', []);
  }

  public getActiveCount(): number {
    return this.activeRules.length;
  }

  public refresh(syncTopics = true): void {
    this.activeRules = this.db.listAllActiveAlerts();
    const topics = new Set<string>();

    for (const rule of this.activeRules) {
      if (PRICE_CONDITIONS.has(rule.conditionType)) {
        topics.add(`tickers.${rule.symbol}`);
      } else if (isValidInterval(rule.timeframe)) {
        topics.add(`kline.${rule.timeframe}.${rule.symbol}`);
        void this.ensureCandleBuffer(rule.symbol, rule.timeframe);
      }
    }

    this.wsHub.pinServerTopics('alert-worker', Array.from(topics));

    if (syncTopics && this.telegram.isServerConfigured()) {
      void this.syncTelegramTopicsForActiveRules();
    }
  }

  private async syncTelegramTopicsForActiveRules(): Promise<void> {
    const byChat = new Map<string, { autoTopics: boolean; rules: AlertRuleRecord[] }>();
    const defaultChat = this.telegram.getDefaultChatId();
    if (defaultChat && isSupergroupChatId(defaultChat) && this.telegram.isEnvAutoTopicsEnabled()) {
      byChat.set(defaultChat, { autoTopics: true, rules: this.activeRules });
    }

    for (const entry of this.db.listConfiguredTelegramChats()) {
      if (!entry.autoTopics || !isSupergroupChatId(entry.telegramChatId)) continue;
      const userRules = this.activeRules.filter((r) => r.userId === entry.userId);
      if (userRules.length === 0) continue;
      const prev = byChat.get(entry.telegramChatId);
      if (prev) {
        prev.rules.push(...userRules);
      } else {
        byChat.set(entry.telegramChatId, { autoTopics: true, rules: userRules });
      }
    }

    for (const [chatId, item] of byChat.entries()) {
      const specs = this.telegram.collectTopicSpecsFromRules(item.rules);
      if (specs.length > 0) {
        await this.telegram.ensureTopics(chatId, specs, { allowAuto: item.autoTopics }).catch(() => {});
      }
    }
  }

  private async ensureCandleBuffer(symbol: string, interval: BybitInterval): Promise<void> {
    const key = `${symbol}:${interval}`;
    if (this.candleBuffers.has(key) || this.loadingKeys.has(key)) return;
    this.loadingKeys.add(key);
    try {
      const result = await this.bybitRest.getKlines({ symbol, interval, limit: 160 });
      this.candleBuffers.set(key, result.klines.slice(-MAX_CACHED_CANDLES));
    } catch {
      // Next live kline or refresh will retry
    } finally {
      this.loadingKeys.delete(key);
    }
  }

  private handleTicker(symbol: string, delta: Partial<BybitTicker>): void {
    const price = delta.lastPrice;
    if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0) return;
    const prev = this.lastPriceBySymbol.get(symbol) ?? null;
    this.lastPriceBySymbol.set(symbol, price);

    const rules = this.activeRules.filter(
      (r) => r.symbol === symbol && PRICE_CONDITIONS.has(r.conditionType)
    );
    if (rules.length === 0) return;

    for (const rule of rules) {
      if (this.isOnCooldown(rule.id)) continue;
      const result = evaluatePriceAlert(rule.conditionType, rule.thresholdValue, symbol, prev, price);
      if (result?.triggered) {
        void this.dispatchAlert(rule, result.triggerPrice, result.message);
      }
    }
  }

  private handleKline(symbol: string, interval: BybitInterval, kline: BybitKline): void {
    const key = `${symbol}:${interval}`;
    const rules = this.activeRules.filter(
      (r) => r.symbol === symbol && r.timeframe === interval && !PRICE_CONDITIONS.has(r.conditionType)
    );
    if (rules.length === 0) return;

    let buf = this.candleBuffers.get(key);
    if (!buf) {
      buf = [kline];
      this.candleBuffers.set(key, buf);
      void this.ensureCandleBuffer(symbol, interval);
    } else {
      const last = buf[buf.length - 1];
      if (last && last.time === kline.time) {
        buf[buf.length - 1] = kline;
      } else if (!last || kline.time > last.time) {
        buf.push(kline);
        if (buf.length > MAX_CACHED_CANDLES) {
          buf.splice(0, buf.length - MAX_CACHED_CANDLES);
        }
      }
    }

    const isConfirmedClose = Boolean(kline.confirm);
    for (const rule of rules) {
      if (this.isOnCooldown(rule.id)) continue;
      const result = evaluateCandleAlert(
        rule.conditionType,
        rule.thresholdValue,
        symbol,
        interval,
        buf,
        isConfirmedClose
      );
      if (result?.triggered) {
        void this.dispatchAlert(rule, result.triggerPrice, result.message);
      }
    }
  }

  private isOnCooldown(ruleId: string): boolean {
    const last = this.cooldowns.get(ruleId);
    return typeof last === 'number' && Date.now() - last < ALERT_COOLDOWN_MS;
  }

  public async triggerTestAlert(userId: string, alertId: string): Promise<AlertLogRecord | null> {
    const rule = this.db.findAlertById(userId, alertId);
    if (!rule) return null;

    let price = this.lastPriceBySymbol.get(rule.symbol) ?? rule.thresholdValue;
    if (!Number.isFinite(price) || price <= 0) {
      try {
        const tickers = await this.bybitRest.getTickers([rule.symbol]);
        price = tickers[0]?.lastPrice ?? 0;
      } catch {
        price = 0;
      }
    }

    const message = `[TEST] ${rule.symbol} (${rule.timeframe}) · ${formatConditionLabel(rule.conditionType)}${
      rule.thresholdValue > 0 ? ` @ ${rule.thresholdValue}` : ''
    }`;

    return this.dispatchAlert({ ...rule, userId }, price, message, true);
  }

  private async dispatchAlert(
    rule: AlertRuleRecord & { userId: string },
    triggerPrice: number,
    message: string,
    skipCooldown = false
  ): Promise<AlertLogRecord> {
    if (!skipCooldown) {
      this.cooldowns.set(rule.id, Date.now());
    }

    let requestedChannels: string[] = ['in_app'];
    try {
      const parsed = JSON.parse(rule.channelsJson);
      if (Array.isArray(parsed) && parsed.length > 0) {
        requestedChannels = parsed.map(String);
      }
    } catch {
      requestedChannels = ['in_app'];
    }

    const deliveredChannels: string[] = [];
    if (requestedChannels.includes('in_app')) {
      deliveredChannels.push('in_app');
    }

    const pushConfig = this.db.getUserPushConfig(rule.userId);

    if (requestedChannels.includes('telegram')) {
      const ok = await this.telegram.sendAlert({
        chatId: pushConfig.telegramChatId,
        autoTopics: pushConfig.telegramAutoTopics,
        rule,
        triggerPrice,
        message,
        isTest: skipCooldown,
      });
      if (ok) deliveredChannels.push('telegram');
    }

    if (requestedChannels.includes('fcm')) {
      const ok = await this.sendFcmAlert(pushConfig.fcmToken, rule.symbol, message);
      if (ok) deliveredChannels.push('fcm');
    }

    const log = this.db.recordAlertTrigger({
      alertId: rule.id,
      userId: rule.userId,
      symbol: rule.symbol,
      triggerPrice,
      message,
      deliveredChannels: deliveredChannels.length > 0 ? deliveredChannels : ['in_app'],
    });

    this.wsHub.sendToUser(rule.userId, {
      type: 'alert_triggered',
      log,
    });

    return log;
  }

  private async sendFcmAlert(fcmToken: string, symbol: string, message: string): Promise<boolean> {
    const serverKey = process.env.FCM_SERVER_KEY?.trim();
    if (!serverKey || !fcmToken.trim()) return false;
    try {
      const res = await fetch('https://fcm.googleapis.com/fcm/send', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `key=${serverKey}`,
        },
        body: JSON.stringify({
          to: fcmToken.trim(),
          notification: {
            title: `SENTINEL CHARTS Alert · ${symbol}`,
            body: message,
          },
          data: { symbol, message },
        }),
      });
      return res.ok;
    } catch {
      return false;
    }
  }
}

function formatConditionLabel(condition: string): string {
  const labels: Record<string, string> = {
    price_above: 'Price Cross Above',
    price_below: 'Price Cross Below',
    candle_close_above: 'Candle Close Above',
    candle_close_below: 'Candle Close Below',
    rsi_above: 'RSI-14 Above',
    rsi_below: 'RSI-14 Below',
    ema_cross_bull: 'EMA 20/50 Bullish Cross',
    ema_cross_bear: 'EMA 20/50 Bearish Cross',
    smc_bos_bull: 'SMC Bullish BOS',
    smc_bos_bear: 'SMC Bearish BOS',
    smc_choch_bull: 'SMC Bullish CHoCH',
    smc_choch_bear: 'SMC Bearish CHoCH',
    smc_ob_tap: 'SMC Order Block Tap',
  };
  return labels[condition] ?? condition;
}
