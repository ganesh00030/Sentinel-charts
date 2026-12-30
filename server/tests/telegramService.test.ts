import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  TELEGRAM_PRICE_TOPIC_COLOR,
  TELEGRAM_TOPIC_COLORS,
  cleanTelegramToken,
  escapeTelegramHtml,
  formatTelegramAlertHtml,
  formatTelegramTfLabel,
  isSupergroupChatId,
  isValidTelegramChatId,
  normalizeTelegramTf,
  parseTelegramTopicsEnv,
  resolveAlertTopicSpec,
} from '../alerts/telegramService.ts';
import { AppDatabase } from '../db/database.ts';
import type { AlertRuleRecord } from '../../shared/types.ts';

test('cleanTelegramToken strips quotes, whitespace, and leading bot prefix', () => {
  assert.equal(cleanTelegramToken(' "bot123456:ABC-def " '), '123456:ABC-def');
  assert.equal(cleanTelegramToken("'987654:XYZ_123'"), '987654:XYZ_123');
  assert.equal(cleanTelegramToken(''), '');
});

test('normalizeTelegramTf & formatTelegramTfLabel map Bybit intervals to bot topic labels', () => {
  assert.equal(normalizeTelegramTf('15'), '15m');
  assert.equal(normalizeTelegramTf('60'), '1h');
  assert.equal(normalizeTelegramTf('240'), '4h');
  assert.equal(normalizeTelegramTf('D'), '1d');
  assert.equal(normalizeTelegramTf('W'), '1w');

  assert.equal(formatTelegramTfLabel('15'), '15m');
  assert.equal(formatTelegramTfLabel('60'), 'H1');
  assert.equal(formatTelegramTfLabel('240'), 'H4');
  assert.equal(formatTelegramTfLabel('D'), 'D');
});

test('isValidTelegramChatId and isSupergroupChatId validate Telegram chat IDs safely', () => {
  assert.equal(isValidTelegramChatId('-1001234567890'), true);
  assert.equal(isValidTelegramChatId('123456789'), true);
  assert.equal(isValidTelegramChatId('not-a-chat-id'), false);
  assert.equal(isValidTelegramChatId('12345; DROP TABLE'), false);

  assert.equal(isSupergroupChatId('-1001234567890'), true);
  assert.equal(isSupergroupChatId('123456789'), false);
});

test('parseTelegramTopicsEnv parses valid topic mappings and ignores invalid values', () => {
  const parsed = parseTelegramTopicsEnv(
    JSON.stringify({
      price: 42,
      '15m_bullish': 101,
      '60_bear': 202,
      bad: 'abc',
      zero: 0,
    })
  );
  assert.equal(parsed.price, 42);
  assert.equal(parsed['15m_bullish'], 101);
  assert.equal(parsed['1h_bearish'], 202);
  assert.equal(parsed.bad, undefined);
  assert.equal(parsed.zero, undefined);

  const aliasParsed = parseTelegramTopicsEnv(JSON.stringify({ 'Price Alerts': 77 }));
  assert.equal(aliasParsed.price, 77);
});

test('resolveAlertTopicSpec routes price alerts to Price Alerts and SMC alerts to <TF> Bullish/Bearish', () => {
  const priceSpec = resolveAlertTopicSpec('price_above', '60', 'BTCUSDT Price Cross Above 100000');
  assert.equal(priceSpec.kind, 'price');
  assert.equal(priceSpec.key, 'price');
  assert.equal(priceSpec.name, 'Price Alerts');
  assert.equal(priceSpec.color, TELEGRAM_PRICE_TOPIC_COLOR);

  const bullSpec = resolveAlertTopicSpec('smc_bos_bull', '60', 'BTCUSDT (1H) SMC Bullish BOS');
  assert.equal(bullSpec.kind, 'tf_dir');
  assert.equal(bullSpec.key, '1h_bullish');
  assert.equal(bullSpec.name, 'H1 Bullish');
  assert.equal(bullSpec.color, TELEGRAM_TOPIC_COLORS.bullish);

  const bearSpec = resolveAlertTopicSpec('smc_choch_bear', '240', 'ETHUSDT (4H) SMC Bearish CHoCH');
  assert.equal(bearSpec.kind, 'tf_dir');
  assert.equal(bearSpec.key, '4h_bearish');
  assert.equal(bearSpec.name, 'H4 Bearish');
  assert.equal(bearSpec.color, TELEGRAM_TOPIC_COLORS.bearish);

  const obBearSpec = resolveAlertTopicSpec('smc_ob_tap', '15', 'SOLUSDT (15m) tapped Bearish OB');
  assert.equal(obBearSpec.key, '15m_bearish');
  assert.equal(obBearSpec.name, '15m Bearish');
});

test('formatTelegramAlertHtml safely escapes HTML special characters', () => {
  assert.equal(escapeTelegramHtml('<script>&test</script>'), '&lt;script&gt;&amp;test&lt;/script&gt;');
  const rule: AlertRuleRecord = {
    id: 'r2',
    userId: 'u1',
    symbol: 'BTCUSDT',
    timeframe: '15',
    conditionType: 'smc_bos_bull',
    thresholdValue: 75000,
    channelsJson: '["telegram"]',
    active: true,
    triggeredCount: 0,
    lastTriggeredAt: null,
    createdAt: new Date().toISOString(),
  };
  const spec = resolveAlertTopicSpec(rule.conditionType, rule.timeframe, 'Price > 75000 <alert>');
  const html = formatTelegramAlertHtml({
    rule,
    triggerPrice: 75010.5,
    message: 'Price > 75000 <alert>',
    spec,
  });
  assert.ok(html.includes('BTCUSDT.P'));
  assert.ok(html.includes('Price &gt; 75000 &lt;alert&gt;'));
  assert.ok(!html.includes('<alert>'));
});

test('AppDatabase persists telegram_topics and telegramAutoTopics cleanly', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sentinel-tg-test-'));
  const dbPath = path.join(tmpDir, 'test.sqlite');
  const db = new AppDatabase(dbPath);
  try {
    const user = db.createUser('tg@test.local', 'hash', 'TG Tester');
    db.upsertPushConfig(user.id, {
      telegramChatId: '-100999888777',
      telegramAutoTopics: true,
      platform: 'web',
    });

    const cfg = db.getUserPushConfig(user.id);
    assert.equal(cfg.telegramChatId, '-100999888777');
    assert.equal(cfg.telegramAutoTopics, true);

    db.upsertTelegramTopic('-100999888777', 'price', 11, 'Price Alerts');
    db.upsertTelegramTopic('-100999888777', '1h_bullish', 22, 'H1 Bullish');

    const topics = db.getTelegramTopics('-100999888777');
    assert.deepEqual(topics.price, { threadId: 11, topicName: 'Price Alerts' });
    assert.deepEqual(topics['1h_bullish'], { threadId: 22, topicName: 'H1 Bullish' });

    const chats = db.listConfiguredTelegramChats();
    assert.equal(chats.length, 1);
    assert.equal(chats[0].telegramChatId, '-100999888777');
    assert.equal(chats[0].autoTopics, true);

    db.deleteTelegramTopic('-100999888777', '1h_bullish');
    const afterDelete = db.getTelegramTopics('-100999888777');
    assert.equal(afterDelete['1h_bullish'], undefined);
    assert.equal(afterDelete.price?.threadId, 11);
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('notifyStartup sends connected message on deploy without creating duplicate forum topics', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sentinel-tg-startup-'));
  const dbPath = path.join(tmpDir, 'test.sqlite');
  const db = new AppDatabase(dbPath);

  const prevToken = process.env.TELEGRAM_BOT_TOKEN;
  const prevChat = process.env.TELEGRAM_CHAT_ID;
  const prevAuto = process.env.TELEGRAM_AUTO_TOPICS;
  const prevFetch = globalThis.fetch;

  const calledUrls: string[] = [];
  let sentText = '';

  try {
    process.env.TELEGRAM_BOT_TOKEN = '123456:TEST_TOKEN_VALUE';
    process.env.TELEGRAM_CHAT_ID = '-1001234567890';
    process.env.TELEGRAM_AUTO_TOPICS = 'true';

    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      calledUrls.push(url);
      if (url.endsWith('/getMe')) {
        return new Response(JSON.stringify({ ok: true, result: { username: 'sentinel_test_bot' } }), {
          status: 200,
        });
      }
      if (url.includes('/getChat')) {
        return new Response(
          JSON.stringify({
            ok: true,
            result: { id: -1001234567890, type: 'supergroup', title: 'Sentinel Group', is_forum: true },
          }),
          { status: 200 }
        );
      }
      if (url.endsWith('/sendMessage')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { text?: string };
        sentText = body.text ?? '';
        return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), { status: 200 });
      }
      throw new Error(`Unexpected Telegram API call during deploy startup: ${url}`);
    }) as typeof fetch;

    const { TelegramService } = await import('../alerts/telegramService.ts');
    const tg = new TelegramService(db);
    await tg.notifyStartup([]);

    assert.equal(
      calledUrls.some((u) => u.includes('%3A')),
      false,
      'Telegram API URL must never percent-encode the colon in bot tokens'
    );
    assert.equal(
      calledUrls.some((u) => u.includes('/bot123456:TEST_TOKEN_VALUE/')),
      true,
      'Telegram API URL must contain literal colon in /bot<id>:<secret>/'
    );
    assert.equal(
      calledUrls.some((u) => u.includes('createForumTopic')),
      false,
      'notifyStartup must never call createForumTopic on deploy'
    );
    assert.ok(sentText.includes('Sentinel Chart Bot Connected'));
  } finally {
    globalThis.fetch = prevFetch;
    if (prevToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = prevToken;
    if (prevChat === undefined) delete process.env.TELEGRAM_CHAT_ID;
    else process.env.TELEGRAM_CHAT_ID = prevChat;
    if (prevAuto === undefined) delete process.env.TELEGRAM_AUTO_TOPICS;
    else process.env.TELEGRAM_AUTO_TOPICS = prevAuto;
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('sendAlert recreates stale Price Alerts topic instead of falling back to General', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sentinel-tg-stale-'));
  const dbPath = path.join(tmpDir, 'test.sqlite');
  const db = new AppDatabase(dbPath);

  const prevToken = process.env.TELEGRAM_BOT_TOKEN;
  const prevFetch = globalThis.fetch;
  const threadIdsSent: Array<number | undefined> = [];
  let createdTopicName = '';

  try {
    process.env.TELEGRAM_BOT_TOKEN = '123456:TEST_TOKEN_VALUE';
    db.upsertTelegramTopic('-1001234567890', 'price', 99, 'Price Alerts');

    let pinnedMessageId: number | null = null;
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/getChat')) {
        return new Response(
          JSON.stringify({
            ok: true,
            result: { id: -1001234567890, type: 'supergroup', title: 'Sentinel Group', is_forum: true },
          }),
          { status: 200 }
        );
      }
      if (url.endsWith('/createForumTopic')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { name?: string };
        createdTopicName = body.name ?? '';
        return new Response(
          JSON.stringify({ ok: true, result: { message_thread_id: 777, name: createdTopicName } }),
          { status: 200 }
        );
      }
      if (url.endsWith('/pinChatMessage')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { message_id?: number };
        pinnedMessageId = body.message_id ?? null;
        return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 });
      }
      if (url.endsWith('/setChatDescription')) {
        return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 });
      }
      if (url.endsWith('/sendMessage')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          message_thread_id?: number;
          text?: string;
        };
        if (body.text?.includes('Sentinel Topic Registry')) {
          return new Response(JSON.stringify({ ok: true, result: { message_id: 500 } }), { status: 200 });
        }
        threadIdsSent.push(body.message_thread_id);
        if (body.message_thread_id === 99) {
          return new Response(
            JSON.stringify({ ok: false, description: 'Bad Request: message thread not found' }),
            { status: 400 }
          );
        }
        return new Response(JSON.stringify({ ok: true, result: { message_id: 2 } }), { status: 200 });
      }
      throw new Error(`Unexpected Telegram API call: ${url}`);
    }) as typeof fetch;

    const { TelegramService } = await import('../alerts/telegramService.ts');
    const tg = new TelegramService(db);
    const ok = await tg.sendAlert({
      chatId: '-1001234567890',
      autoTopics: true,
      rule: {
        symbol: 'BTCUSDT',
        timeframe: '15',
        conditionType: 'price_above',
        thresholdValue: 95000,
      },
      triggerPrice: 95010,
      message: 'BTCUSDT crossed above 95000',
    });

    assert.equal(ok, true);
    assert.equal(createdTopicName, 'Price Alerts');
    assert.deepEqual(threadIdsSent, [99, 777]);
    assert.equal(db.getTelegramTopics('-1001234567890').price?.threadId, 777);
    assert.equal(pinnedMessageId, 500);
  } finally {
    globalThis.fetch = prevFetch;
    if (prevToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = prevToken;
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('formatTelegramSmcGroupHtml matches smc_bot format_group exactly and chunks >80 symbols', async () => {
  const { formatTelegramSmcGroupHtml } = await import('../alerts/telegramService.ts');
  const closeMs = Date.UTC(2026, 10, 29, 6, 0, 0); // 11:30 AM IST

  const single = formatTelegramSmcGroupHtml({
    timeframe: '60',
    combo: ['internal_choch'],
    direction: 'bullish',
    symbols: ['WLDUSDT', 'HYPEUSDT', 'LINKUSDT', 'LITUSDT', 'TRXUSDT'],
    closeTimeMs: closeMs,
  });
  assert.equal(single.length, 1);
  assert.ok(single[0].startsWith('🟢 <u><b> # H1 Internal CHoCH Bullish:</b></u>\n\n'));
  assert.ok(
    single[0].includes(
      '▶️ HYPEUSDT.P - 1H\n▶️ LINKUSDT.P - 1H\n▶️ LITUSDT.P - 1H\n▶️ TRXUSDT.P - 1H\n▶️ WLDUSDT.P - 1H'
    )
  );
  assert.ok(single[0].includes('🕒 Candle close: 29 Nov 2026, 11:30 AM IST'));

  const mtf = formatTelegramSmcGroupHtml({
    timeframe: '15',
    combo: ['htf_fvg_dtap'],
    direction: 'bearish',
    symbols: ['BTCUSDT'],
    closeTimeMs: closeMs,
  });
  assert.ok(mtf[0].startsWith('🔴 <u><b> # 15m HTF FVG D-Tap Bearish [H4→15m]:</b></u>'));

  const fib = formatTelegramSmcGroupHtml({
    timeframe: '240',
    combo: ['fib_zone'],
    direction: 'bullish',
    symbols: ['ETHUSDT'],
    closeTimeMs: closeMs,
  });
  assert.ok(fib[0].startsWith('🟢 <u><b> # H4 Fib 62–79 zone Bull wave:</b></u>'));

  const fixedDir = formatTelegramSmcGroupHtml({
    timeframe: '60',
    combo: ['rsi_up'],
    direction: 'bullish',
    symbols: ['SOLUSDT'],
    closeTimeMs: closeMs,
  });
  assert.ok(fixedDir[0].startsWith('🟢 <u><b> # H1 RSI Up:</b></u>'));

  // 85 symbols should chunk into 2 messages (80 + 5)
  const manySyms = Array.from({ length: 85 }, (_, i) => `SYM${String(i).padStart(3, '0')}USDT`);
  const chunks = formatTelegramSmcGroupHtml({
    timeframe: 'W',
    combo: ['fvg_tap'],
    direction: 'bearish',
    symbols: manySyms,
    closeTimeMs: closeMs,
  });
  assert.equal(chunks.length, 2);
  assert.ok(chunks[0].startsWith('🔴 <u><b> # W FVG tap Bearish:</b></u>'));
  assert.ok(chunks[1].includes('SYM084USDT.P - 1W'));
});

test('notifyStartup retries transient fetch failed errors during cold container boot', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sentinel-tg-retry-'));
  const dbPath = path.join(tmpDir, 'test.sqlite');
  const db = new AppDatabase(dbPath);

  const prevToken = process.env.TELEGRAM_BOT_TOKEN;
  const prevChat = process.env.TELEGRAM_CHAT_ID;
  const prevFetch = globalThis.fetch;

  let getMeAttempts = 0;
  let sentStartup = false;

  try {
    process.env.TELEGRAM_BOT_TOKEN = '123456:TEST_TOKEN_VALUE';
    process.env.TELEGRAM_CHAT_ID = '-1001234567890';

    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/getMe')) {
        getMeAttempts += 1;
        if (getMeAttempts < 3) {
          const err = new TypeError('fetch failed') as TypeError & { cause?: unknown };
          err.cause = Object.assign(new Error('getaddrinfo EAI_AGAIN api.telegram.org'), {
            code: 'EAI_AGAIN',
          });
          throw err;
        }
        return new Response(JSON.stringify({ ok: true, result: { username: 'sentinel_test_bot' } }), {
          status: 200,
        });
      }
      if (url.includes('/getChat')) {
        return new Response(
          JSON.stringify({
            ok: true,
            result: { id: -1001234567890, type: 'supergroup', title: 'Sentinel Group', is_forum: true },
          }),
          { status: 200 }
        );
      }
      if (url.endsWith('/sendMessage')) {
        sentStartup = true;
        return new Response(JSON.stringify({ ok: true, result: { message_id: 99 } }), { status: 200 });
      }
      throw new Error(`Unexpected Telegram API call: ${url}`);
    }) as typeof fetch;

    const { TelegramService } = await import('../alerts/telegramService.ts');
    const tg = new TelegramService(db);
    await tg.notifyStartup([], undefined, { retryDelayMs: 50 });

    assert.equal(getMeAttempts, 3);
    assert.equal(sentStartup, true);

    // Exhausted retries should surface err.cause code in diagnostics error
    const failDiag = await (async () => {
      globalThis.fetch = (async () => {
        const err = new TypeError('fetch failed') as TypeError & { cause?: unknown };
        err.cause = Object.assign(new Error('connect ETIMEDOUT'), { code: 'ETIMEDOUT' });
        throw err;
      }) as typeof fetch;
      return tg.diagnose('-1001234567890', { retries: 1, retryDelayMs: 50 });
    })();
    assert.equal(failDiag.ok, false);
    assert.ok(failDiag.error?.includes('ETIMEDOUT'));
  } finally {
    globalThis.fetch = prevFetch;
    if (prevToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = prevToken;
    if (prevChat === undefined) delete process.env.TELEGRAM_CHAT_ID;
    else process.env.TELEGRAM_CHAT_ID = prevChat;
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('parseTelegramTopicsEnv handles quoted JSON, colon/dash keys, nested threadId objects, and key=id lists', () => {
  const quoted = parseTelegramTopicsEnv(`'{"15m:bullish": 11, "H1-Bearish": "22", "4h/bull": {"threadId": 33}, "unknown_bullish": 99}'`);
  assert.equal(quoted['15m_bullish'], 11);
  assert.equal(quoted['1h_bearish'], 22);
  assert.equal(quoted['4h_bullish'], 33);
  assert.equal(quoted['unknown_bullish'], undefined);
  assert.equal(Object.keys(quoted).length, 3);

  const kv = parseTelegramTopicsEnv('15m_bullish=5, H4 Bearish=8, price=12');
  assert.equal(kv['15m_bullish'], 5);
  assert.equal(kv['4h_bearish'], 8);
  assert.equal(kv.price, 12);
});

test('deliverSmcGroupAlert breaks stale TELEGRAM_TOPICS env deadlock by recreating topic instead of sending to General', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sentinel-tg-stale-env-'));
  const dbPath = path.join(tmpDir, 'test.sqlite');
  const db = new AppDatabase(dbPath);

  const prevToken = process.env.TELEGRAM_BOT_TOKEN;
  const prevTopics = process.env.TELEGRAM_TOPICS;
  const prevFetch = globalThis.fetch;
  const threadIdsSent: Array<number | undefined> = [];

  try {
    process.env.TELEGRAM_BOT_TOKEN = '123456:TEST_TOKEN_VALUE';
    process.env.TELEGRAM_TOPICS = JSON.stringify({ '1h_bullish': 55 });

    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/getChat')) {
        return new Response(
          JSON.stringify({
            ok: true,
            result: { id: -1001234567890, type: 'supergroup', title: 'Sentinel Group', is_forum: true },
          }),
          { status: 200 }
        );
      }
      if (url.endsWith('/createForumTopic')) {
        return new Response(
          JSON.stringify({ ok: true, result: { message_thread_id: 888, name: 'H1 Bullish' } }),
          { status: 200 }
        );
      }
      if (url.endsWith('/pinChatMessage') || url.endsWith('/setChatDescription')) {
        return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 });
      }
      if (url.endsWith('/sendMessage')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          message_thread_id?: number;
          text?: string;
        };
        if (body.text?.includes('Sentinel Topic Registry')) {
          return new Response(JSON.stringify({ ok: true, result: { message_id: 501 } }), { status: 200 });
        }
        threadIdsSent.push(body.message_thread_id);
        if (body.message_thread_id === 55) {
          return new Response(
            JSON.stringify({ ok: false, description: 'Bad Request: message thread not found' }),
            { status: 400 }
          );
        }
        return new Response(JSON.stringify({ ok: true, result: { message_id: 42 } }), { status: 200 });
      }
      throw new Error(`Unexpected Telegram API call: ${url}`);
    }) as typeof fetch;

    const { TelegramService } = await import('../alerts/telegramService.ts');
    const tg = new TelegramService(db);
    const res = await tg.deliverSmcGroupAlert({
      chatId: '-1001234567890',
      autoTopics: true,
      timeframe: '60',
      direction: 'bullish',
      combo: ['internal_choch'],
      symbols: ['BTCUSDT'],
      closeTimeMs: Date.UTC(2026, 11, 3, 10, 0, 0),
    });

    assert.equal(res.ok, true);
    assert.equal(res.threadId, 888);
    assert.deepEqual(threadIdsSent, [55, 888]);
    assert.equal(tg.getMergedTopics('-1001234567890')['1h_bullish']?.threadId, 888);
  } finally {
    globalThis.fetch = prevFetch;
    if (prevToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = prevToken;
    if (prevTopics === undefined) delete process.env.TELEGRAM_TOPICS;
    else process.env.TELEGRAM_TOPICS = prevTopics;
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('sendMessage automatically reopens a TOPIC_CLOSED forum topic instead of falling back to General', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sentinel-tg-closed-'));
  const dbPath = path.join(tmpDir, 'test.sqlite');
  const db = new AppDatabase(dbPath);

  const prevToken = process.env.TELEGRAM_BOT_TOKEN;
  const prevFetch = globalThis.fetch;
  let reopened = false;
  const sentThreads: Array<number | undefined> = [];

  try {
    process.env.TELEGRAM_BOT_TOKEN = '123456:TEST_TOKEN_VALUE';

    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/reopenForumTopic')) {
        reopened = true;
        return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 });
      }
      if (url.endsWith('/sendMessage')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { message_thread_id?: number };
        sentThreads.push(body.message_thread_id);
        if (!reopened) {
          return new Response(
            JSON.stringify({ ok: false, description: 'Bad Request: TOPIC_CLOSED' }),
            { status: 400 }
          );
        }
        return new Response(JSON.stringify({ ok: true, result: { message_id: 9 } }), { status: 200 });
      }
      throw new Error(`Unexpected Telegram API call: ${url}`);
    }) as typeof fetch;

    const { TelegramService } = await import('../alerts/telegramService.ts');
    const tg = new TelegramService(db);
    const res = await tg.sendMessage('-1001234567890', '<b>Test</b>', {
      topicId: 77,
      topicKey: '15m_bullish',
      allowFallbackToMain: true,
    });

    assert.equal(res.ok, true);
    assert.equal(res.fellBackToMain, false);
    assert.equal(reopened, true);
    assert.deepEqual(sentThreads, [77, 77]);
  } finally {
    globalThis.fetch = prevFetch;
    if (prevToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = prevToken;
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('fresh ephemeral deploy discovers existing topics from Telegram (description, bot description, and getUpdates) and only creates missing topics', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sentinel-tg-ephemeral-'));
  const db = new AppDatabase(path.join(tmpDir, 'test.sqlite'));

  const prevToken = process.env.TELEGRAM_BOT_TOKEN;
  const prevBotId = process.env.TELEGRAM_BOT_ID;
  const prevChat = process.env.TELEGRAM_CHAT_ID;
  const prevSupergroup = process.env.TELEGRAM_SUPERGROUP_ID;
  const prevTopics = process.env.TELEGRAM_TOPICS;
  const prevAuto = process.env.TELEGRAM_AUTO_TOPICS;
  const prevFetch = globalThis.fetch;
  const createdNames: string[] = [];

  try {
    // Verify Render env var aliases work when only TELEGRAM_BOT_ID and TELEGRAM_SUPERGROUP_ID are set
    delete process.env.TELEGRAM_BOT_TOKEN;
    delete process.env.TELEGRAM_CHAT_ID;
    delete process.env.TELEGRAM_TOPICS;
    delete process.env.TELEGRAM_AUTO_TOPICS;
    process.env.TELEGRAM_BOT_ID = '123456:TEST_TOKEN_VALUE';
    process.env.TELEGRAM_SUPERGROUP_ID = '-1001122334455';

    const {
      TelegramService,
      encodeTopicsToBotDescriptionTag,
      encodeTopicsToChatDescriptionTag,
      parseTopicsFromBotDescription,
      parseTopicsFromChatDescription,
    } = await import('../alerts/telegramService.ts');
    const tg = new TelegramService(db);

    assert.equal(tg.getBotToken(), '123456:TEST_TOKEN_VALUE');
    assert.equal(tg.getDefaultChatId(), '-1001122334455');
    assert.equal(tg.isEnvAutoTopicsEnabled(), true);

    const sampleMap = {
      '15m_bullish': { threadId: 101, topicName: '15m Bullish' },
      price: { threadId: 109, topicName: 'Price Alerts' },
    };
    const tag = encodeTopicsToChatDescriptionTag(sampleMap);
    assert.ok(tag.startsWith('[ST:') && tag.length <= 200);
    const parsedFromDesc = parseTopicsFromChatDescription(`24/7 SMC Alerts ${tag}`);
    assert.equal(parsedFromDesc['15m_bullish'], 101);
    assert.equal(parsedFromDesc.price, 109);

    const botTag = encodeTopicsToBotDescriptionTag('-1001122334455', sampleMap);
    const parsedFromBotDesc = parseTopicsFromBotDescription(
      `Sentinel Bot ${botTag}`,
      '-1001122334455'
    );
    assert.equal(parsedFromBotDesc['15m_bullish'], 101);
    assert.equal(parsedFromBotDesc.price, 109);

    let nextThreadId = 300;
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/getChat')) {
        return new Response(
          JSON.stringify({
            ok: true,
            result: {
              id: -1001122334455,
              type: 'supergroup',
              title: 'Sentinel Forum',
              is_forum: true,
              description: 'SMC Alerts [ST:15m_bull=101]',
            },
          }),
          { status: 200 }
        );
      }
      if (url.endsWith('/getMyDescription')) {
        return new Response(
          JSON.stringify({
            ok: true,
            result: {
              description: 'Bot [ST:-1001122334455:15m_bull=101,15m_bear=102]',
            },
          }),
          { status: 200 }
        );
      }
      if (url.includes('/getUpdates')) {
        return new Response(
          JSON.stringify({
            ok: true,
            result: [
              {
                update_id: 1,
                message: {
                  chat: { id: -1001122334455 },
                  message_thread_id: 103,
                  forum_topic_created: { name: 'H1 Bullish' },
                },
              },
              {
                update_id: 2,
                message: {
                  chat: { id: -1001122334455 },
                  message_thread_id: 109,
                  forum_topic_created: { name: 'Price Alerts' },
                },
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.endsWith('/createForumTopic')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { name?: string };
        const name = body.name ?? 'Topic';
        createdNames.push(name);
        return new Response(
          JSON.stringify({ ok: true, result: { message_thread_id: ++nextThreadId, name } }),
          { status: 200 }
        );
      }
      if (
        url.endsWith('/sendMessage') ||
        url.endsWith('/pinChatMessage') ||
        url.endsWith('/setChatDescription') ||
        url.endsWith('/setMyDescription')
      ) {
        return new Response(JSON.stringify({ ok: true, result: { message_id: 700 } }), { status: 200 });
      }
      throw new Error(`Unexpected Telegram API call: ${url}`);
    }) as typeof fetch;

    // Request 15m Bullish (in description=101), 15m Bearish (in botDescription=102),
    // H1 Bullish (in getUpdates=103), H1 Bearish (MISSING -> should be created), and Price Alerts (in getUpdates=109)
    const specs = tg.buildSetupTopicSpecs(['15m', '1h'], true);
    // Fire two concurrent ensureTopics calls to verify the per-chat lock prevents duplicate creation
    const [resA, resB] = await Promise.all([
      tg.ensureTopics('-1001122334455', specs, { allowAuto: true, createDelayMs: 0 }),
      tg.ensureTopics('-1001122334455', specs, { allowAuto: true, createDelayMs: 0 }),
    ]);

    assert.deepEqual(
      createdNames,
      ['H1 Bearish'],
      'Must select existing topics (15m Bullish, 15m Bearish, H1 Bullish, Price Alerts) and create ONLY missing H1 Bearish once'
    );
    assert.equal(resA.topics['15m_bullish']?.threadId, 101);
    assert.equal(resA.topics['15m_bearish']?.threadId, 102);
    assert.equal(resA.topics['1h_bullish']?.threadId, 103);
    assert.equal(resA.topics['1h_bearish']?.threadId, 301);
    assert.equal(resA.topics.price?.threadId, 109);
    assert.equal(resB.topics['1h_bearish']?.threadId, 301);
  } finally {
    globalThis.fetch = prevFetch;
    if (prevToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = prevToken;
    if (prevBotId === undefined) delete process.env.TELEGRAM_BOT_ID;
    else process.env.TELEGRAM_BOT_ID = prevBotId;
    if (prevChat === undefined) delete process.env.TELEGRAM_CHAT_ID;
    else process.env.TELEGRAM_CHAT_ID = prevChat;
    if (prevSupergroup === undefined) delete process.env.TELEGRAM_SUPERGROUP_ID;
    else process.env.TELEGRAM_SUPERGROUP_ID = prevSupergroup;
    if (prevTopics === undefined) delete process.env.TELEGRAM_TOPICS;
    else process.env.TELEGRAM_TOPICS = prevTopics;
    if (prevAuto === undefined) delete process.env.TELEGRAM_AUTO_TOPICS;
    else process.env.TELEGRAM_AUTO_TOPICS = prevAuto;
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('once-and-for-all Telegram-native persistence: creates topics once, survives ephemeral redeploys with 0 duplicates, and edits pinned registry in-place', async () => {
  const tmpDir1 = fs.mkdtempSync(path.join(os.tmpdir(), 'sentinel-tg-deploy1-'));
  const tmpDir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'sentinel-tg-deploy2-'));
  const db1 = new AppDatabase(path.join(tmpDir1, 'test.sqlite'));
  const db2 = new AppDatabase(path.join(tmpDir2, 'test.sqlite'));

  const prevToken = process.env.TELEGRAM_BOT_TOKEN;
  const prevTopics = process.env.TELEGRAM_TOPICS;
  const prevAuto = process.env.TELEGRAM_AUTO_TOPICS;
  const prevFetch = globalThis.fetch;

  const chatId = '-1009876543210';
  let nextThreadId = 200;
  let nextMsgId = 900;
  let pinnedMessage: { message_id: number; text: string } | undefined;
  let groupDescription = 'Sentinel Alerts Supergroup';
  const createdTopicsDeploy1: string[] = [];
  const createdTopicsDeploy2: string[] = [];
  let currentDeploy = 1;
  let pinCalls = 0;
  let editCalls = 0;

  try {
    process.env.TELEGRAM_BOT_TOKEN = '123456:TEST_TOKEN_VALUE';
    process.env.TELEGRAM_AUTO_TOPICS = 'on';
    delete process.env.TELEGRAM_TOPICS;

    const stripHtml = (html: string) => html.replace(/<[^>]+>/g, '');

    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/getChat')) {
        return new Response(
          JSON.stringify({
            ok: true,
            result: {
              id: Number(chatId),
              type: 'supergroup',
              title: 'Sentinel Alerts',
              is_forum: true,
              description: groupDescription,
              ...(pinnedMessage ? { pinned_message: pinnedMessage } : {}),
            },
          }),
          { status: 200 }
        );
      }
      if (url.endsWith('/createForumTopic')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { name?: string };
        const name = body.name ?? 'Topic';
        const threadId = ++nextThreadId;
        if (currentDeploy === 1) createdTopicsDeploy1.push(name);
        else createdTopicsDeploy2.push(name);
        return new Response(
          JSON.stringify({ ok: true, result: { message_thread_id: threadId, name } }),
          { status: 200 }
        );
      }
      if (url.endsWith('/sendMessage')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { text?: string };
        const message_id = ++nextMsgId;
        // Temporarily stash latest message text until pinChatMessage binds it
        if (body.text?.includes('Sentinel Topic Registry')) {
          pinnedMessage = { message_id, text: stripHtml(body.text) };
        }
        return new Response(JSON.stringify({ ok: true, result: { message_id } }), { status: 200 });
      }
      if (url.endsWith('/pinChatMessage')) {
        pinCalls += 1;
        return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 });
      }
      if (url.endsWith('/editMessageText')) {
        editCalls += 1;
        const body = JSON.parse(String(init?.body ?? '{}')) as { message_id?: number; text?: string };
        if (pinnedMessage && body.message_id === pinnedMessage.message_id && body.text) {
          pinnedMessage = { message_id: pinnedMessage.message_id, text: stripHtml(body.text) };
        }
        return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 });
      }
      if (url.endsWith('/setChatDescription')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { description?: string };
        groupDescription = body.description ?? groupDescription;
        return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 });
      }
      throw new Error(`Unexpected Telegram API call: ${url}`);
    }) as typeof fetch;

    const { TelegramService } = await import('../alerts/telegramService.ts');

    // --- DEPLOY 1: Brand-new supergroup, NO TELEGRAM_TOPICS env var ---
    const tg1 = new TelegramService(db1);
    const specs1 = tg1.buildSetupTopicSpecs(['15m', '1h'], true);
    const res1 = await tg1.ensureTopics(chatId, specs1, { allowAuto: true, createDelayMs: 0 });

    assert.deepEqual(createdTopicsDeploy1, [
      '15m Bullish',
      '15m Bearish',
      'H1 Bullish',
      'H1 Bearish',
      'Price Alerts',
    ]);
    assert.equal(res1.created.length, 5);
    assert.equal(pinCalls, 1, 'Should pin the Sentinel Topic Registry message once');
    assert.ok(pinnedMessage?.text.includes('[ST:'), 'Pinned registry should contain [ST:...] tag');
    assert.ok(
      groupDescription.startsWith('Sentinel Alerts Supergroup [ST:'),
      'Group description should preserve user text and mirror [ST:...]'
    );

    // --- DEPLOY 2: Simulated Render redeploy with completely wiped ephemeral SQLite DB ---
    currentDeploy = 2;
    const tg2 = new TelegramService(db2);
    const res2 = await tg2.ensureTopics(chatId, specs1, { allowAuto: true, createDelayMs: 0 });

    assert.equal(createdTopicsDeploy2.length, 0, 'Deploy #2 must create 0 duplicate topics');
    assert.equal(res2.created.length, 0);
    assert.equal(res2.topics['15m_bullish']?.threadId, res1.topics['15m_bullish']?.threadId);
    assert.equal(res2.topics['1h_bearish']?.threadId, res1.topics['1h_bearish']?.threadId);
    assert.equal(res2.topics.price?.threadId, res1.topics.price?.threadId);
    assert.equal(pinCalls, 1, 'Deploy #2 must not send or pin a new message');

    // --- Later: User enables H4 rule -> creates ONLY H4 topics and edits pinned registry in-place ---
    const specsWithH4 = tg2.buildSetupTopicSpecs(['15m', '1h', '4h'], true);
    const res3 = await tg2.ensureTopics(chatId, specsWithH4, { allowAuto: true, createDelayMs: 0 });
    assert.deepEqual(createdTopicsDeploy2, ['H4 Bullish', 'H4 Bearish']);
    assert.equal(res3.created.length, 2);
    assert.equal(pinCalls, 1, 'Updating registry must NOT pin a second message');
    assert.equal(editCalls, 1, 'Updating registry must edit existing pinned message in-place');
    assert.ok(pinnedMessage?.text.includes('4h_bull='));
  } finally {
    globalThis.fetch = prevFetch;
    if (prevToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = prevToken;
    if (prevTopics === undefined) delete process.env.TELEGRAM_TOPICS;
    else process.env.TELEGRAM_TOPICS = prevTopics;
    if (prevAuto === undefined) delete process.env.TELEGRAM_AUTO_TOPICS;
    else process.env.TELEGRAM_AUTO_TOPICS = prevAuto;
    db1.close();
    db2.close();
    fs.rmSync(tmpDir1, { recursive: true, force: true });
    fs.rmSync(tmpDir2, { recursive: true, force: true });
  }
});

test('ensureTopics refuses to create duplicate topics when getChat fails transiently on cold boot', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sentinel-tg-netfail-'));
  const db = new AppDatabase(path.join(tmpDir, 'test.sqlite'));
  const prevToken = process.env.TELEGRAM_BOT_TOKEN;
  const prevFetch = globalThis.fetch;
  let createCalls = 0;

  try {
    process.env.TELEGRAM_BOT_TOKEN = '123456:TEST_TOKEN_VALUE';
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/getChat')) {
        throw new TypeError('fetch failed');
      }
      if (url.endsWith('/createForumTopic')) {
        createCalls += 1;
        return new Response(JSON.stringify({ ok: true, result: { message_thread_id: 999 } }), {
          status: 200,
        });
      }
      throw new Error(`Unexpected Telegram API call: ${url}`);
    }) as typeof fetch;

    const { TelegramService } = await import('../alerts/telegramService.ts');
    const tg = new TelegramService(db);
    // Use direct hydration with 0 retries first to keep test fast, then ensureTopics
    const hyd = await tg.hydrateTopicsFromTelegram('-1009991112223', { retries: 0, retryDelayMs: 50 });
    assert.equal(hyd.ok, false);

    // Override hydrateTopicsFromTelegram retry behavior via fast mock failure on ensureTopics
    // Note: ensureTopics will call hydrateTopicsFromTelegram and must refuse createForumTopic
    const origHydrate = tg.hydrateTopicsFromTelegram.bind(tg);
    tg.hydrateTopicsFromTelegram = (cid, opts) => origHydrate(cid, { ...opts, retries: 0, retryDelayMs: 50 });

    const ensured = await tg.ensureTopics(
      '-1009991112223',
      tg.buildSetupTopicSpecs(['15m'], false),
      { allowAuto: true, createDelayMs: 0 }
    );
    assert.equal(createCalls, 0, 'Must never call createForumTopic when getChat hydration fails');
    assert.equal(ensured.created.length, 0);
    assert.ok(ensured.error);
  } finally {
    globalThis.fetch = prevFetch;
    if (prevToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = prevToken;
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('concurrent W Bearish alerts racing on a stale topic create ONLY ONE replacement topic (no double W Bearish)', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sentinel-tg-race-wbear-'));
  const db = new AppDatabase(path.join(tmpDir, 'test.sqlite'));
  const prevToken = process.env.TELEGRAM_BOT_TOKEN;
  const prevTopics = process.env.TELEGRAM_TOPICS;
  const prevFetch = globalThis.fetch;

  const chatId = '-1005556667778';
  let createCalls = 0;
  let staleSendCount = 0;
  const deliveredThreads: number[] = [];

  try {
    process.env.TELEGRAM_BOT_TOKEN = '123456:TEST_TOKEN_VALUE';
    delete process.env.TELEGRAM_TOPICS;
    // Both concurrent alerts initially observe stale thread 400 in SQLite
    db.upsertTelegramTopic(chatId, '1w_bearish', 400, 'W Bearish');

    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/getChat')) {
        return new Response(
          JSON.stringify({
            ok: true,
            result: { id: Number(chatId), type: 'supergroup', title: 'Sentinel Alerts', is_forum: true },
          }),
          { status: 200 }
        );
      }
      if (url.endsWith('/getMyDescription')) {
        return new Response(JSON.stringify({ ok: true, result: { description: '' } }), { status: 200 });
      }
      if (url.includes('/getUpdates')) {
        return new Response(JSON.stringify({ ok: true, result: [] }), { status: 200 });
      }
      if (url.endsWith('/createForumTopic')) {
        createCalls += 1;
        return new Response(
          JSON.stringify({ ok: true, result: { message_thread_id: 500 + createCalls, name: 'W Bearish' } }),
          { status: 200 }
        );
      }
      if (
        url.endsWith('/pinChatMessage') ||
        url.endsWith('/setChatDescription') ||
        url.endsWith('/setMyDescription') ||
        url.endsWith('/editMessageText')
      ) {
        return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 });
      }
      if (url.endsWith('/sendMessage')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          message_thread_id?: number;
          text?: string;
        };
        if (body.text?.includes('Sentinel Topic Registry')) {
          return new Response(JSON.stringify({ ok: true, result: { message_id: 901 } }), { status: 200 });
        }
        if (body.message_thread_id === 400) {
          staleSendCount += 1;
          // Stagger second concurrent alert so it fails AFTER first alert already created & saved 501
          if (staleSendCount === 2) {
            await new Promise((r) => setTimeout(r, 40));
          }
          return new Response(
            JSON.stringify({ ok: false, description: 'Bad Request: message thread not found' }),
            { status: 400 }
          );
        }
        if (typeof body.message_thread_id === 'number') {
          deliveredThreads.push(body.message_thread_id);
        }
        return new Response(JSON.stringify({ ok: true, result: { message_id: 10 + deliveredThreads.length } }), {
          status: 200,
        });
      }
      throw new Error(`Unexpected Telegram API call: ${url}`);
    }) as typeof fetch;

    const { TelegramService } = await import('../alerts/telegramService.ts');
    const tg = new TelegramService(db);

    const [r1, r2] = await Promise.all([
      tg.deliverSmcGroupAlert({
        chatId,
        autoTopics: true,
        timeframe: 'W',
        direction: 'bearish',
        combo: ['three_drive'],
        symbols: ['BTCUSDT'],
        closeTimeMs: Date.UTC(2026, 11, 7, 0, 0, 0),
      }),
      tg.deliverSmcGroupAlert({
        chatId,
        autoTopics: true,
        timeframe: 'W',
        direction: 'bearish',
        combo: ['internal_bos'],
        symbols: ['ETHUSDT'],
        closeTimeMs: Date.UTC(2026, 11, 7, 0, 0, 0),
      }),
    ]);

    assert.equal(r1.ok, true);
    assert.equal(r2.ok, true);
    assert.equal(createCalls, 1, 'Concurrent W Bearish failover must create ONLY ONE W Bearish topic');
    assert.deepEqual(deliveredThreads, [501, 501]);
    assert.equal(db.getTelegramTopics(chatId)['1w_bearish']?.threadId, 501);
  } finally {
    globalThis.fetch = prevFetch;
    if (prevToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = prevToken;
    if (prevTopics === undefined) delete process.env.TELEGRAM_TOPICS;
    else process.env.TELEGRAM_TOPICS = prevTopics;
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('freshly created W Bearish topic retries transient Telegram propagation delay without recreating a duplicate topic', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sentinel-tg-prop-delay-'));
  const db = new AppDatabase(path.join(tmpDir, 'test.sqlite'));
  const prevToken = process.env.TELEGRAM_BOT_TOKEN;
  const prevTopics = process.env.TELEGRAM_TOPICS;
  const prevFetch = globalThis.fetch;

  const chatId = '-1004445556667';
  let createCalls = 0;
  let topicSendAttempts = 0;

  try {
    process.env.TELEGRAM_BOT_TOKEN = '123456:TEST_TOKEN_VALUE';
    delete process.env.TELEGRAM_TOPICS;

    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/getChat')) {
        return new Response(
          JSON.stringify({
            ok: true,
            result: { id: Number(chatId), type: 'supergroup', title: 'Sentinel Alerts', is_forum: true },
          }),
          { status: 200 }
        );
      }
      if (url.endsWith('/getMyDescription')) {
        return new Response(JSON.stringify({ ok: true, result: { description: '' } }), { status: 200 });
      }
      if (url.includes('/getUpdates')) {
        return new Response(JSON.stringify({ ok: true, result: [] }), { status: 200 });
      }
      if (url.endsWith('/createForumTopic')) {
        createCalls += 1;
        return new Response(
          JSON.stringify({ ok: true, result: { message_thread_id: 610, name: 'W Bearish' } }),
          { status: 200 }
        );
      }
      if (
        url.endsWith('/pinChatMessage') ||
        url.endsWith('/setChatDescription') ||
        url.endsWith('/setMyDescription')
      ) {
        return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 });
      }
      if (url.endsWith('/sendMessage')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          message_thread_id?: number;
          text?: string;
        };
        if (body.text?.includes('Sentinel Topic Registry')) {
          return new Response(JSON.stringify({ ok: true, result: { message_id: 902 } }), { status: 200 });
        }
        if (body.message_thread_id === 610) {
          topicSendAttempts += 1;
          if (topicSendAttempts === 1) {
            return new Response(
              JSON.stringify({ ok: false, description: 'Bad Request: message thread not found' }),
              { status: 400 }
            );
          }
          return new Response(JSON.stringify({ ok: true, result: { message_id: 77 } }), { status: 200 });
        }
        throw new Error(`Unexpected sendMessage thread: ${body.message_thread_id}`);
      }
      throw new Error(`Unexpected Telegram API call: ${url}`);
    }) as typeof fetch;

    const { TelegramService } = await import('../alerts/telegramService.ts');
    const tg = new TelegramService(db);

    const res = await tg.deliverSmcGroupAlert({
      chatId,
      autoTopics: true,
      timeframe: 'W',
      direction: 'bearish',
      combo: ['internal_bos'],
      symbols: ['SOLUSDT'],
      closeTimeMs: Date.UTC(2026, 11, 7, 0, 0, 0),
    });

    assert.equal(res.ok, true);
    assert.equal(res.threadId, 610);
    assert.equal(createCalls, 1, 'Must never create a duplicate topic on post-creation propagation lag');
    assert.equal(topicSendAttempts, 2, 'Should retry sending to the freshly-created topic once');
    assert.equal(db.getTelegramTopics(chatId)['1w_bearish']?.threadId, 610);
  } finally {
    globalThis.fetch = prevFetch;
    if (prevToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = prevToken;
    if (prevTopics === undefined) delete process.env.TELEGRAM_TOPICS;
    else process.env.TELEGRAM_TOPICS = prevTopics;
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('hydrateTopicsFromTelegram prioritizes botDescription over stale 255-char chat description and syncTopicsToBotDescription preserves other supergroups', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sentinel-tg-precedence-'));
  const db = new AppDatabase(path.join(tmpDir, 'test.sqlite'));
  const prevToken = process.env.TELEGRAM_BOT_TOKEN;
  const prevTopics = process.env.TELEGRAM_TOPICS;
  const prevFetch = globalThis.fetch;

  const chatA = '-1001112223334';
  const chatB = '-1009998887776';
  let savedBotDescription = '';

  try {
    process.env.TELEGRAM_BOT_TOKEN = '123456:TEST_TOKEN_VALUE';
    delete process.env.TELEGRAM_TOPICS;

    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/getChat')) {
        return new Response(
          JSON.stringify({
            ok: true,
            result: {
              id: Number(chatA),
              type: 'supergroup',
              title: 'Sentinel Alerts',
              is_forum: true,
              // Stale 255-char group description still has old threadId 400
              description: 'Alerts [ST:1w_bear=400,15m_bull=10]',
            },
          }),
          { status: 200 }
        );
      }
      if (url.endsWith('/getMyDescription')) {
        return new Response(
          JSON.stringify({
            ok: true,
            result: {
              // Fresher 512-char bot description has 1w_bear=501 AND preserves chatB's scoped tag
              description: `[ST:${chatB}:15m_bull=77] [ST:${chatA}:15m_bull=10,1w_bear=501]`,
            },
          }),
          { status: 200 }
        );
      }
      if (url.includes('/getUpdates')) {
        return new Response(
          JSON.stringify({
            ok: true,
            result: [
              {
                update_id: 1,
                message: {
                  chat: { id: Number(chatA) },
                  message_thread_id: 350,
                  forum_topic_created: { name: 'W Bearish' },
                },
              },
              {
                update_id: 2,
                message: {
                  chat: { id: Number(chatA) },
                  message_thread_id: 88,
                  forum_topic_created: { name: 'D Bearish' },
                },
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.endsWith('/setMyDescription')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { description?: string };
        savedBotDescription = body.description ?? '';
        return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 });
      }
      throw new Error(`Unexpected Telegram API call: ${url}`);
    }) as typeof fetch;

    const { TelegramService, parseTopicsFromBotDescription } = await import('../alerts/telegramService.ts');
    const tg = new TelegramService(db);

    const hyd = await tg.hydrateTopicsFromTelegram(chatA);
    assert.equal(hyd.ok, true);
    const merged = tg.getMergedTopics(chatA);
    assert.equal(merged['1w_bearish']?.threadId, 501, 'botDescription must win over stale chat.description (400) and getUpdates (350)');
    assert.equal(merged['1d_bearish']?.threadId, 88, 'getUpdates must still recover missing topics');

    const synced = await tg.syncTopicsToBotDescription(chatA);
    assert.equal(synced, true);
    assert.equal(
      parseTopicsFromBotDescription(savedBotDescription, chatB)['15m_bullish'],
      77,
      'Updating chatA bot description must NOT clobber chatB scoped topic tag'
    );
    assert.equal(parseTopicsFromBotDescription(savedBotDescription, chatA)['1w_bearish'], 501);
    assert.equal(parseTopicsFromBotDescription(savedBotDescription, chatA)['1d_bearish'], 88);
  } finally {
    globalThis.fetch = prevFetch;
    if (prevToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = prevToken;
    if (prevTopics === undefined) delete process.env.TELEGRAM_TOPICS;
    else process.env.TELEGRAM_TOPICS = prevTopics;
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('formatTelegramAlertHtml renders escaped optional price alert note and omits empty notes', async () => {
  const { formatTelegramAlertHtml, TELEGRAM_PRICE_TOPIC_COLOR } = await import(
    '../alerts/telegramService.ts'
  );
  const spec = {
    kind: 'price' as const,
    key: 'price',
    name: 'Price Alerts',
    color: TELEGRAM_PRICE_TOPIC_COLOR,
  };
  const withNote = formatTelegramAlertHtml({
    triggerPrice: 3420.5,
    message: 'ETHUSDT (15m) · Price Cross Above @ 3420.5',
    spec,
    rule: {
      symbol: 'ETHUSDT',
      conditionType: 'price_above',
      thresholdValue: 3420.5,
      timeframe: '15',
      note: 'Breakout > $3420 <watch>',
    },
  });
  assert.ok(withNote.includes('📝 Note: <i>Breakout &gt; $3420 &lt;watch&gt;</i>'));

  const withoutNote = formatTelegramAlertHtml({
    triggerPrice: 3420.5,
    message: 'ETHUSDT (15m) · Price Cross Above @ 3420.5',
    spec,
    rule: {
      symbol: 'ETHUSDT',
      conditionType: 'price_above',
      thresholdValue: 3420.5,
      timeframe: '15',
      note: '   ',
    },
  });
  assert.equal(withoutNote.includes('Note:'), false);
});

test('formatTelegramAlertHtml and resolveAlertTopicSpec format Rectangle zone alerts cleanly', async () => {
  const { formatTelegramAlertHtml, resolveAlertTopicSpec } = await import(
    '../alerts/telegramService.ts'
  );
  const spec = resolveAlertTopicSpec(
    'rect_enter',
    '15',
    'BTCUSDT (15m) · entered rectangle 60000–62000 @ 61900'
  );
  assert.equal(spec.kind, 'price');
  assert.equal(spec.key, 'price');
  assert.equal(spec.name, 'Price Alerts');

  const html = formatTelegramAlertHtml({
    triggerPrice: 61900,
    message: 'BTCUSDT (15m) · entered rectangle 60000–62000 @ 61900',
    spec,
    rule: {
      symbol: 'BTCUSDT',
      conditionType: 'rect_enter',
      thresholdValue: 60000,
      thresholdUpper: 62000,
      timeframe: '15',
      note: '4H OB Zone',
    },
  });
  assert.ok(html.includes('Rectangle alert: BTCUSDT.P'));
  assert.ok(html.includes('Entering rectangle: <b>60,000 – 62,000</b>'));
  assert.ok(html.includes('📝 Note: <i>4H OB Zone</i>'));
});

test('resolveAlertTopicSpec routes candle_close price alerts to Price Alerts with timeframe formatting', () => {
  const aboveSpec = resolveAlertTopicSpec('candle_close_above', '15', 'TAOUSDT 15m candle closed above 143.46');
  assert.equal(aboveSpec.kind, 'price');
  assert.equal(aboveSpec.key, 'price');
  assert.equal(aboveSpec.name, 'Price Alerts');

  const belowSpec = resolveAlertTopicSpec('candle_close_below', '60', 'TAOUSDT 1H candle closed below 143.46');
  assert.equal(belowSpec.kind, 'price');
  assert.equal(belowSpec.key, 'price');

  const html = formatTelegramAlertHtml({
    triggerPrice: 143.2,
    message: 'TAOUSDT 1H candle closed below 143.46',
    spec: belowSpec,
    rule: {
      symbol: 'TAOUSDT',
      conditionType: 'candle_close_below',
      thresholdValue: 143.46,
      timeframe: '60',
      note: 'Sweep level',
    },
  });
  assert.ok(html.includes('Price alert: TAOUSDT.P (1H)'));
  assert.ok(html.includes('1H Candle closed below <b>143.46</b>'));
  assert.ok(html.includes('📝 Note: <i>Sweep level</i>'));
});

test('sendAlert recovers when Price Alerts topic is closed and General topic is also closed (reopenGeneralForumTopic)', async () => {
  const { TelegramService } = await import('../alerts/telegramService.ts');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sentinel-tg-closed-'));
  const db = new AppDatabase(path.join(tmpDir, 'test.sqlite'));
  const prevToken = process.env.TELEGRAM_BOT_TOKEN;
  const origFetch = globalThis.fetch;

  process.env.TELEGRAM_BOT_TOKEN = '123456:TEST_TOKEN_SECRET';
  db.upsertTelegramTopic('-1001234567890', 'price', 88, 'Price Alerts');

  let generalReopened = false;
  let deliveredCount = 0;

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const body =
      typeof init?.body === 'string'
        ? (JSON.parse(init.body) as Record<string, unknown>)
        : {};

    if (url.includes('/reopenForumTopic')) {
      return new Response(
        JSON.stringify({ ok: false, description: 'Bad Request: not enough rights to manage topics' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('/reopenGeneralForumTopic')) {
      generalReopened = true;
      return new Response(JSON.stringify({ ok: true, result: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.includes('/sendMessage')) {
      if (body.message_thread_id === 88) {
        return new Response(
          JSON.stringify({ ok: false, description: 'Bad Request: TOPIC_CLOSED' }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (!generalReopened) {
        return new Response(
          JSON.stringify({ ok: false, description: 'Bad Request: TOPIC_CLOSED' }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        );
      }
      deliveredCount += 1;
      return new Response(
        JSON.stringify({ ok: true, result: { message_id: 501 } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({ ok: true, result: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    const tg = new TelegramService(db);
    const ok = await tg.sendAlert({
      chatId: '-1001234567890',
      autoTopics: true,
      rule: {
        symbol: 'TAOUSDT',
        timeframe: '15',
        conditionType: 'price_below',
        thresholdValue: 143.46,
        note: null,
      },
      triggerPrice: 143.4,
      message: 'TAOUSDT fell below 143.46',
    });

    assert.equal(ok, true);
    assert.equal(generalReopened, true);
    assert.equal(deliveredCount, 1);
  } finally {
    globalThis.fetch = origFetch;
    if (prevToken !== undefined) process.env.TELEGRAM_BOT_TOKEN = prevToken;
    else delete process.env.TELEGRAM_BOT_TOKEN;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('formatTelegramSmcDigestHtml consolidates events per coin, ranks by confluence, formats USDT.D, and chunks >3800 chars', async () => {
  const { formatTelegramSmcDigestHtml } = await import('../alerts/telegramService.ts');
  const closeMs = Date.UTC(2026, 11, 30, 15, 15, 0); // 30 Dec 2026, 08:45 PM IST

  const single = formatTelegramSmcDigestHtml({
    timeframe: '15',
    direction: 'bearish',
    signalsBySymbol: {
      solusdt: ['internal_bos'],
      HYPEUSDT: ['three_drive', 'mtf_ote', 'internal_ob_tap_cisd', 'mtf_event_1', 'mtf_ote'],
      BTCUSDT: ['internal_choch', 'internal_bos'],
      'CRYPTOCAP:USDT.D': ['internal_choch'],
      EMPTYUSDT: ['  ', ''],
    },
    closeTimeMs: closeMs,
  });

  assert.equal(single.length, 1);
  const msg = single[0];
  assert.ok(msg.startsWith('🔴 <b>15m Bearish</b> · 4 pairs\n🕒 30 Dec 2026, 08:45 PM IST\n\n'));
  const hypeLine = '<b>4×</b> HYPEUSDT.P — OB CISD · MTF OTE · MTF Core · 3-Drive';
  const btcLine = '<b>2×</b> BTCUSDT.P — CHoCH · BOS';
  const usdtLine = '<b>1×</b> CRYPTOCAP:USDT.D — CHoCH';
  const solLine = '<b>1×</b> SOLUSDT.P — BOS';

  assert.ok(msg.includes(hypeLine), `Expected HYPE line in:\n${msg}`);
  assert.ok(msg.includes(btcLine), `Expected BTC line in:\n${msg}`);
  assert.ok(msg.includes(usdtLine), `Expected USDT.D without .P in:\n${msg}`);
  assert.ok(msg.includes(solLine), `Expected SOL line in:\n${msg}`);
  assert.ok(!msg.includes('EMPTYUSDT'));
  assert.ok(
    msg.indexOf(hypeLine) < msg.indexOf(btcLine) &&
      msg.indexOf(btcLine) < msg.indexOf(usdtLine) &&
      msg.indexOf(usdtLine) < msg.indexOf(solLine),
    'Rows must sort by confluence count desc, then alphabetically'
  );

  // Empty input returns []
  assert.deepEqual(
    formatTelegramSmcDigestHtml({
      timeframe: '15',
      direction: 'bullish',
      signalsBySymbol: {},
      closeTimeMs: closeMs,
    }),
    []
  );

  // Large digest exceeding 3,800 chars chunks safely with (1/N) numbering
  const bigSignals: Record<string, string[]> = {};
  for (let i = 0; i < 80; i += 1) {
    bigSignals[`COIN${String(i).padStart(3, '0')}USDT`] = [
      'internal_ob_tap_cisd',
      'mtf_ote',
      'mtf_event_1',
      'htf_fvg_dtap',
      'three_drive_rsi',
      'internal_choch',
    ];
  }
  const chunked = formatTelegramSmcDigestHtml({
    timeframe: '15',
    direction: 'bullish',
    signalsBySymbol: bigSignals,
    closeTimeMs: closeMs,
  });
  assert.ok(chunked.length >= 2, `Expected chunking into >=2 messages, got ${chunked.length}`);
  assert.ok(chunked[0].includes('(1/'));
  assert.ok(chunked[chunked.length - 1].includes(`(${chunked.length}/${chunked.length})`));
  for (const chunk of chunked) {
    assert.ok(chunk.length <= 4096, `Chunk exceeded Telegram limit: ${chunk.length}`);
  }
});

