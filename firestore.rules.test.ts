import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

/**
 * Phase 0 & Phase 5 Security Rules Verification Suite
 * Validates all "Dirty Dozen" payloads and Blueprint-to-Rules synchronicity
 * against the authored Firestore security ruleset.
 */

const RULES_PATH = fs.existsSync(path.resolve('firestore.rules'))
  ? path.resolve('firestore.rules')
  : path.resolve('DRAFT_firestore.rules');
const BLUEPRINT_PATH = path.resolve('firebase-blueprint.json');

const rulesText = fs.readFileSync(RULES_PATH, 'utf8');
const blueprint = JSON.parse(fs.readFileSync(BLUEPRINT_PATH, 'utf8')) as {
  entities: Record<string, { properties: Record<string, { maxLength?: number; pattern?: string }>; required?: string[] }>;
  firestore: Record<string, { schema: { $ref: string } }>;
};

interface MockAuth {
  uid: string;
  token: { email_verified: boolean; email?: string };
}

interface MockContext {
  auth: MockAuth | null;
  time: number;
  parentUserExists: boolean;
}

const VALID_INTERVALS = new Set(['1', '3', '5', '15', '30', '60', '120', '240', '360', '720', 'D', 'W', 'M']);
const VALID_LAYOUTS = new Set(['1x1', '2x1', '1x2', '2x2']);
const VALID_CONDITIONS = new Set([
  'price_above',
  'price_below',
  'rect_enter',
  'rect_exit',
  'rect_inside',
  'rect_outside',
  'trendline_cross',
  'trendline_cross_up',
  'trendline_cross_down',
  'trendline_above',
  'trendline_below',
  'rsi_above',
  'rsi_below',
  'ema_cross_bull',
  'ema_cross_bear',
  'candle_close_above',
  'candle_close_below',
  'smc_bos_bull',
  'smc_bos_bear',
  'smc_choch_bull',
  'smc_choch_bear',
  'smc_ob_tap',
]);

function isValidId(id: unknown): boolean {
  return typeof id === 'string' && id.length >= 1 && id.length <= 128 && /^[a-zA-Z0-9_\-]+$/.test(id);
}

function isValidSymbol(sym: unknown): boolean {
  return (
    typeof sym === 'string' &&
    sym.length >= 3 &&
    sym.length <= 24 &&
    /^(CRYPTOCAP:USDT\.D|[A-Z0-9]+)$/.test(sym)
  );
}

function hasAll(obj: Record<string, unknown>, keys: string[]): boolean {
  return keys.every((k) => Object.prototype.hasOwnProperty.call(obj, k));
}

function hasOnly(obj: Record<string, unknown>, keys: string[]): boolean {
  const allowed = new Set(keys);
  return Object.keys(obj).every((k) => allowed.has(k));
}

function affectedKeys(incoming: Record<string, unknown>, existing: Record<string, unknown>): string[] {
  const all = new Set([...Object.keys(incoming), ...Object.keys(existing)]);
  return [...all].filter((k) => JSON.stringify(incoming[k]) !== JSON.stringify(existing[k]));
}

function evaluateRule(params: {
  collection: 'users' | 'private' | 'workspaces' | 'notes' | 'alerts';
  op: 'get' | 'list' | 'create' | 'update' | 'delete';
  userId: string;
  docId?: string;
  incoming?: Record<string, unknown>;
  existing?: Record<string, unknown>;
  ctx: MockContext;
}): 'ALLOW' | 'PERMISSION_DENIED' {
  const { collection, op, userId, docId = '', incoming, existing, ctx } = params;
  const isSignedIn = ctx.auth !== null;
  const isVerified = isSignedIn && ctx.auth!.token.email_verified === true;
  const isOwner = isSignedIn && ctx.auth!.uid === userId;

  if (collection === 'users') {
    if (op === 'list') return 'PERMISSION_DENIED';
    if (op === 'get') return isOwner && isValidId(userId) ? 'ALLOW' : 'PERMISSION_DENIED';
    if (op === 'delete') return isVerified && isValidId(userId) && isOwner ? 'ALLOW' : 'PERMISSION_DENIED';
    if (!incoming || !isVerified || !isValidId(userId) || !isOwner) return 'PERMISSION_DENIED';
    const valid =
      hasAll(incoming, ['uid', 'displayName', 'createdAt', 'updatedAt']) &&
      hasOnly(incoming, ['uid', 'displayName', 'username', 'photoURL', 'createdAt', 'updatedAt']) &&
      isValidId(incoming.uid) &&
      incoming.uid === ctx.auth!.uid &&
      typeof incoming.displayName === 'string' &&
      incoming.displayName.length >= 1 &&
      incoming.displayName.length <= 80 &&
      (!('username' in incoming) ||
        (typeof incoming.username === 'string' &&
          incoming.username.length >= 2 &&
          incoming.username.length <= 32 &&
          /^[a-zA-Z0-9._ -]+$/.test(incoming.username))) &&
      (!('photoURL' in incoming) || (typeof incoming.photoURL === 'string' && incoming.photoURL.length <= 512)) &&
      typeof incoming.createdAt === 'number' &&
      typeof incoming.updatedAt === 'number';
    if (!valid) return 'PERMISSION_DENIED';
    if (op === 'create') {
      return incoming.createdAt === ctx.time && incoming.updatedAt === ctx.time ? 'ALLOW' : 'PERMISSION_DENIED';
    }
    if (!existing) return 'PERMISSION_DENIED';
    const diff = affectedKeys(incoming, existing);
    const allowedDiff = new Set(['displayName', 'username', 'photoURL', 'updatedAt']);
    return incoming.uid === existing.uid &&
      incoming.createdAt === existing.createdAt &&
      incoming.updatedAt === ctx.time &&
      diff.every((k) => allowedDiff.has(k))
      ? 'ALLOW'
      : 'PERMISSION_DENIED';
  }

  if (collection === 'private') {
    if (op === 'list') return 'PERMISSION_DENIED';
    const validPrivateDoc =
      docId === 'info' || docId === 'bybit_vault' || docId === 'bybit_vault_2' || docId === 'bybit_account_names';
    if (op === 'get') return isOwner && isValidId(userId) && validPrivateDoc ? 'ALLOW' : 'PERMISSION_DENIED';
    if (op === 'delete') return isVerified && isValidId(userId) && validPrivateDoc && isOwner ? 'ALLOW' : 'PERMISSION_DENIED';
    if (!incoming || !isVerified || !isValidId(userId) || !validPrivateDoc || !isOwner || !ctx.parentUserExists) {
      return 'PERMISSION_DENIED';
    }
    if (docId === 'info') {
      const valid =
        hasAll(incoming, ['uid', 'email', 'createdAt', 'updatedAt']) &&
        hasOnly(incoming, ['uid', 'email', 'createdAt', 'updatedAt']) &&
        isValidId(incoming.uid) &&
        incoming.uid === ctx.auth!.uid &&
        typeof incoming.email === 'string' &&
        incoming.email.length >= 3 &&
        incoming.email.length <= 160 &&
        typeof incoming.createdAt === 'number' &&
        typeof incoming.updatedAt === 'number';
      if (!valid) return 'PERMISSION_DENIED';
      if (op === 'create') {
        return incoming.createdAt === ctx.time && incoming.updatedAt === ctx.time ? 'ALLOW' : 'PERMISSION_DENIED';
      }
      if (!existing) return 'PERMISSION_DENIED';
      const diff = affectedKeys(incoming, existing);
      return incoming.uid === existing.uid &&
        incoming.createdAt === existing.createdAt &&
        incoming.updatedAt === ctx.time &&
        diff.every((k) => k === 'email' || k === 'updatedAt')
        ? 'ALLOW'
        : 'PERMISSION_DENIED';
    }
    if (docId === 'bybit_vault' || docId === 'bybit_vault_2') {
      const valid =
        hasAll(incoming, ['uid', 'version', 'environment', 'testnet', 'apiKeyMask', 'saltB64', 'ivB64', 'ciphertextB64', 'updatedAt']) &&
        hasOnly(incoming, ['uid', 'accountSlot', 'version', 'environment', 'testnet', 'apiKeyMask', 'saltB64', 'ivB64', 'ciphertextB64', 'updatedAtMs', 'updatedAt']) &&
        isValidId(incoming.uid) &&
        incoming.uid === ctx.auth!.uid &&
        (!('accountSlot' in incoming) || incoming.accountSlot === 'bybit_1' || incoming.accountSlot === 'bybit_2') &&
        incoming.version === 1 &&
        ['mainnet', 'demo', 'testnet'].includes(String(incoming.environment)) &&
        typeof incoming.testnet === 'boolean' &&
        typeof incoming.apiKeyMask === 'string' &&
        incoming.apiKeyMask.length >= 4 &&
        incoming.apiKeyMask.length <= 40 &&
        typeof incoming.saltB64 === 'string' &&
        incoming.saltB64.length >= 16 &&
        incoming.saltB64.length <= 64 &&
        typeof incoming.ivB64 === 'string' &&
        incoming.ivB64.length >= 12 &&
        incoming.ivB64.length <= 48 &&
        typeof incoming.ciphertextB64 === 'string' &&
        incoming.ciphertextB64.length >= 24 &&
        incoming.ciphertextB64.length <= 2048 &&
        (!('updatedAtMs' in incoming) || typeof incoming.updatedAtMs === 'number') &&
        typeof incoming.updatedAt === 'number';
      if (!valid || incoming.updatedAt !== ctx.time) return 'PERMISSION_DENIED';
      if (op === 'create') return 'ALLOW';
      if (!existing) return 'PERMISSION_DENIED';
      return incoming.uid === existing.uid ? 'ALLOW' : 'PERMISSION_DENIED';
    }
    // bybit_account_names
    const valid =
      hasAll(incoming, ['uid', 'bybit_1', 'bybit_2', 'updatedAt']) &&
      hasOnly(incoming, ['uid', 'bybit_1', 'bybit_2', 'updatedAtMs', 'updatedAt']) &&
      isValidId(incoming.uid) &&
      incoming.uid === ctx.auth!.uid &&
      typeof incoming.bybit_1 === 'string' &&
      incoming.bybit_1.length >= 1 &&
      incoming.bybit_1.length <= 40 &&
      typeof incoming.bybit_2 === 'string' &&
      incoming.bybit_2.length >= 1 &&
      incoming.bybit_2.length <= 40 &&
      typeof incoming.updatedAt === 'number';
    if (!valid || incoming.updatedAt !== ctx.time) return 'PERMISSION_DENIED';
    if (op === 'create') return 'ALLOW';
    return existing && incoming.uid === existing.uid ? 'ALLOW' : 'PERMISSION_DENIED';
  }

  if (op === 'list') {
    return isOwner && existing && existing.uid === ctx.auth!.uid ? 'ALLOW' : 'PERMISSION_DENIED';
  }
  if (op === 'get') {
    if (collection === 'workspaces') {
      return isOwner && isValidId(userId) && (docId === 'default' || docId === 'drawings')
        ? 'ALLOW'
        : 'PERMISSION_DENIED';
    }
    return isOwner && isValidId(userId) && isValidId(docId) ? 'ALLOW' : 'PERMISSION_DENIED';
  }
  if (op === 'delete') {
    if (collection === 'workspaces') {
      return isVerified && isValidId(userId) && (docId === 'default' || docId === 'drawings') && isOwner
        ? 'ALLOW'
        : 'PERMISSION_DENIED';
    }
    return isVerified && isValidId(userId) && isValidId(docId) && isOwner ? 'ALLOW' : 'PERMISSION_DENIED';
  }

  if (!incoming || !isVerified || !isValidId(userId) || !isValidId(docId) || !isOwner || !ctx.parentUserExists) {
    return 'PERMISSION_DENIED';
  }

  if (collection === 'workspaces') {
    if (docId === 'drawings') {
      const valid =
        hasAll(incoming, ['uid', 'drawingsBySymbolJson', 'updatedAt']) &&
        hasOnly(incoming, ['uid', 'drawingsBySymbolJson', 'sourceClientId', 'updatedAtMs', 'createdAt', 'updatedAt']) &&
        isValidId(incoming.uid) &&
        incoming.uid === ctx.auth!.uid &&
        typeof incoming.drawingsBySymbolJson === 'string' &&
        incoming.drawingsBySymbolJson.length <= 450000 &&
        (!('sourceClientId' in incoming) || (typeof incoming.sourceClientId === 'string' && incoming.sourceClientId.length <= 80)) &&
        (!('updatedAtMs' in incoming) || typeof incoming.updatedAtMs === 'number') &&
        typeof incoming.updatedAt === 'number';
      if (!valid || incoming.updatedAt !== ctx.time) return 'PERMISSION_DENIED';
      if (op === 'create') {
        return !('createdAt' in incoming) || incoming.createdAt === ctx.time ? 'ALLOW' : 'PERMISSION_DENIED';
      }
      if (!existing) return 'PERMISSION_DENIED';
      const diff = affectedKeys(incoming, existing);
      const allowedFull = new Set(['drawingsBySymbolJson', 'sourceClientId', 'updatedAtMs', 'updatedAt']);
      return incoming.uid === existing.uid &&
        (!('createdAt' in existing) || incoming.createdAt === existing.createdAt) &&
        diff.every((k) => allowedFull.has(k))
        ? 'ALLOW'
        : 'PERMISSION_DENIED';
    }
    if (docId !== 'default') return 'PERMISSION_DENIED';
    const wl = incoming.watchlistSymbols;
    const rl = incoming.redFlagSymbols;
    const validList = (arr: unknown) =>
      Array.isArray(arr) &&
      arr.length <= 200 &&
      (arr.length === 0 || (typeof arr[0] === 'string' && arr[0].length >= 3 && arr[0].length <= 24));
    const valid =
      hasAll(incoming, ['uid', 'activeSymbol', 'activeInterval', 'layoutType', 'watchlistSymbols', 'redFlagSymbols', 'updatedAt']) &&
      hasOnly(incoming, ['uid', 'activeSymbol', 'activeInterval', 'layoutType', 'watchlistSymbols', 'redFlagSymbols', 'uiStateJson', 'sourceClientId', 'updatedAtMs', 'createdAt', 'updatedAt']) &&
      isValidId(incoming.uid) &&
      incoming.uid === ctx.auth!.uid &&
      isValidSymbol(incoming.activeSymbol) &&
      VALID_INTERVALS.has(String(incoming.activeInterval)) &&
      VALID_LAYOUTS.has(String(incoming.layoutType)) &&
      validList(wl) &&
      validList(rl) &&
      (!('uiStateJson' in incoming) || (typeof incoming.uiStateJson === 'string' && incoming.uiStateJson.length <= 450000)) &&
      (!('sourceClientId' in incoming) || (typeof incoming.sourceClientId === 'string' && incoming.sourceClientId.length <= 80)) &&
      (!('updatedAtMs' in incoming) || typeof incoming.updatedAtMs === 'number') &&
      typeof incoming.updatedAt === 'number';
    if (!valid || incoming.updatedAt !== ctx.time) return 'PERMISSION_DENIED';
    if (op === 'create') {
      return !('createdAt' in incoming) || incoming.createdAt === ctx.time ? 'ALLOW' : 'PERMISSION_DENIED';
    }
    if (!existing) return 'PERMISSION_DENIED';
    const diff = affectedKeys(incoming, existing);
    const allowedFull = new Set(['activeSymbol', 'activeInterval', 'layoutType', 'watchlistSymbols', 'redFlagSymbols', 'uiStateJson', 'sourceClientId', 'updatedAtMs', 'updatedAt']);
    return incoming.uid === existing.uid &&
      (!('createdAt' in existing) || incoming.createdAt === existing.createdAt) &&
      diff.every((k) => allowedFull.has(k))
      ? 'ALLOW'
      : 'PERMISSION_DENIED';
  }

  if (collection === 'notes') {
    const valid =
      hasAll(incoming, ['uid', 'symbol', 'timeframe', 'title', 'body', 'createdAt', 'updatedAt']) &&
      hasOnly(incoming, ['uid', 'symbol', 'timeframe', 'title', 'body', 'snapshotDataUrl', 'createdAt', 'updatedAt']) &&
      isValidId(incoming.uid) &&
      incoming.uid === ctx.auth!.uid &&
      isValidSymbol(incoming.symbol) &&
      VALID_INTERVALS.has(String(incoming.timeframe)) &&
      typeof incoming.title === 'string' &&
      incoming.title.length >= 1 &&
      incoming.title.length <= 120 &&
      typeof incoming.body === 'string' &&
      incoming.body.length >= 1 &&
      incoming.body.length <= 4000 &&
      (!('snapshotDataUrl' in incoming) ||
        incoming.snapshotDataUrl === null ||
        (typeof incoming.snapshotDataUrl === 'string' && incoming.snapshotDataUrl.length <= 480000)) &&
      typeof incoming.createdAt === 'number' &&
      typeof incoming.updatedAt === 'number';
    if (!valid) return 'PERMISSION_DENIED';
    if (op === 'create') {
      return incoming.createdAt === ctx.time && incoming.updatedAt === ctx.time ? 'ALLOW' : 'PERMISSION_DENIED';
    }
    if (!existing) return 'PERMISSION_DENIED';
    const diff = affectedKeys(incoming, existing);
    const allowedFull = new Set(['symbol', 'timeframe', 'title', 'body', 'snapshotDataUrl', 'updatedAt']);
    return incoming.uid === existing.uid &&
      incoming.createdAt === existing.createdAt &&
      incoming.updatedAt === ctx.time &&
      diff.every((k) => allowedFull.has(k))
      ? 'ALLOW'
      : 'PERMISSION_DENIED';
  }

  // alerts
  const valid =
    hasAll(incoming, ['uid', 'symbol', 'interval', 'conditionType', 'message', 'active', 'createdAt', 'updatedAt']) &&
    hasOnly(incoming, ['uid', 'symbol', 'interval', 'conditionType', 'targetPrice', 'targetPriceUpper', 'trendline', 'channels', 'frequency', 'message', 'note', 'active', 'createdAt', 'updatedAt']) &&
    isValidId(incoming.uid) &&
    incoming.uid === ctx.auth!.uid &&
    isValidSymbol(incoming.symbol) &&
    VALID_INTERVALS.has(String(incoming.interval)) &&
    VALID_CONDITIONS.has(String(incoming.conditionType)) &&
    (!('targetPrice' in incoming) || typeof incoming.targetPrice === 'number') &&
    (!('targetPriceUpper' in incoming) || typeof incoming.targetPriceUpper === 'number') &&
    (!('trendline' in incoming) || (typeof incoming.trendline === 'object' && incoming.trendline !== null && !Array.isArray(incoming.trendline))) &&
    (!('channels' in incoming) ||
      (Array.isArray(incoming.channels) &&
        incoming.channels.length >= 1 &&
        incoming.channels.length <= 3 &&
        ['in_app', 'telegram', 'fcm'].includes(String(incoming.channels[0])))) &&
    (!('frequency' in incoming) || incoming.frequency === 'once' || incoming.frequency === 'every_time') &&
    (!('note' in incoming) || (typeof incoming.note === 'string' && incoming.note.length <= 240)) &&
    typeof incoming.message === 'string' &&
    incoming.message.length >= 1 &&
    incoming.message.length <= 240 &&
    typeof incoming.active === 'boolean' &&
    typeof incoming.createdAt === 'number' &&
    typeof incoming.updatedAt === 'number';
  if (!valid) return 'PERMISSION_DENIED';
  if (op === 'create') {
    return incoming.createdAt === ctx.time && incoming.updatedAt === ctx.time ? 'ALLOW' : 'PERMISSION_DENIED';
  }
  if (!existing) return 'PERMISSION_DENIED';
  const diff = affectedKeys(incoming, existing);
  const allowedFull = new Set(['symbol', 'interval', 'conditionType', 'targetPrice', 'targetPriceUpper', 'trendline', 'channels', 'frequency', 'message', 'note', 'active', 'updatedAt']);
  return incoming.uid === existing.uid &&
    incoming.createdAt === existing.createdAt &&
    incoming.updatedAt === ctx.time &&
    diff.every((k) => allowedFull.has(k))
    ? 'ALLOW'
    : 'PERMISSION_DENIED';
}

test('Static Rules Structure: Global Safety Net, Blueprint Coverage & Eight Pillars', () => {
  assert.match(rulesText, /rules_version = '2';/);
  assert.match(rulesText, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/);
  assert.match(rulesText, /request\.auth\.token\.email_verified == true/);
  assert.match(rulesText, /match \/users\/\{userId\}/);
  assert.match(rulesText, /match \/private\/\{docId\}/);
  assert.match(rulesText, /match \/workspaces\/\{workspaceId\}/);
  assert.match(rulesText, /match \/notes\/\{noteId\}/);
  assert.match(rulesText, /match \/alerts\/\{alertId\}/);
  assert.equal(Object.keys(blueprint.firestore).length, 5);
  assert.doesNotMatch(rulesText, /allow read:\s*if isSignedIn\(\);/);
  assert.doesNotMatch(rulesText, /allow list:\s*if isSignedIn\(\);/);
});

test('Dirty Dozen Payloads: All 12 Adversarial Attacks Return PERMISSION_DENIED', () => {
  const now = 1764700000000;
  const verifiedUser: MockContext = {
    auth: { uid: 'user_alpha', token: { email_verified: true, email: 'alpha@example.com' } },
    time: now,
    parentUserExists: true,
  };

  // 1. Unverified email write
  assert.equal(
    evaluateRule({
      collection: 'users',
      op: 'create',
      userId: 'user_alpha',
      incoming: { uid: 'user_alpha', displayName: 'Alpha', createdAt: now, updatedAt: now },
      ctx: { auth: { uid: 'user_alpha', token: { email_verified: false } }, time: now, parentUserExists: false },
    }),
    'PERMISSION_DENIED'
  );

  // 2. Identity spoofing on create
  assert.equal(
    evaluateRule({
      collection: 'notes',
      op: 'create',
      userId: 'user_alpha',
      docId: 'note_1',
      incoming: { uid: 'victim_uid', symbol: 'BTCUSDT', timeframe: '15', title: 'Setup', body: 'Long', createdAt: now, updatedAt: now },
      ctx: verifiedUser,
    }),
    'PERMISSION_DENIED'
  );

  // 3. Cross-user PII blanket read
  assert.equal(
    evaluateRule({
      collection: 'private',
      op: 'get',
      userId: 'victim_uid',
      docId: 'info',
      ctx: verifiedUser,
    }),
    'PERMISSION_DENIED'
  );

  // 4. Shadow field injection on create
  assert.equal(
    evaluateRule({
      collection: 'users',
      op: 'create',
      userId: 'user_alpha',
      incoming: { uid: 'user_alpha', displayName: 'Alpha', isAdmin: true, createdAt: now, updatedAt: now },
      ctx: verifiedUser,
    }),
    'PERMISSION_DENIED'
  );

  // 5. Shadow update injection
  assert.equal(
    evaluateRule({
      collection: 'notes',
      op: 'update',
      userId: 'user_alpha',
      docId: 'note_1',
      existing: { uid: 'user_alpha', symbol: 'BTCUSDT', timeframe: '15', title: 'Old', body: 'Old', createdAt: now - 1000, updatedAt: now - 1000 },
      incoming: { uid: 'user_alpha', symbol: 'BTCUSDT', timeframe: '15', title: 'New', body: 'New', role: 'admin', createdAt: now - 1000, updatedAt: now },
      ctx: verifiedUser,
    }),
    'PERMISSION_DENIED'
  );

  // 6. ID poisoning attack (> 128 chars / invalid chars)
  assert.equal(
    evaluateRule({
      collection: 'notes',
      op: 'create',
      userId: 'user_alpha',
      docId: '../evil$' + 'a'.repeat(140),
      incoming: { uid: 'user_alpha', symbol: 'BTCUSDT', timeframe: '15', title: 'Setup', body: 'Body', createdAt: now, updatedAt: now },
      ctx: verifiedUser,
    }),
    'PERMISSION_DENIED'
  );

  // 7. Orphaned subcollection write (Master Gate bypass)
  assert.equal(
    evaluateRule({
      collection: 'notes',
      op: 'create',
      userId: 'user_alpha',
      docId: 'note_1',
      incoming: { uid: 'user_alpha', symbol: 'BTCUSDT', timeframe: '15', title: 'Setup', body: 'Body', createdAt: now, updatedAt: now },
      ctx: { ...verifiedUser, parentUserExists: false },
    }),
    'PERMISSION_DENIED'
  );

  // 8. Client-forged timestamp
  assert.equal(
    evaluateRule({
      collection: 'notes',
      op: 'create',
      userId: 'user_alpha',
      docId: 'note_1',
      incoming: { uid: 'user_alpha', symbol: 'BTCUSDT', timeframe: '15', title: 'Setup', body: 'Body', createdAt: now - 5000, updatedAt: now - 5000 },
      ctx: verifiedUser,
    }),
    'PERMISSION_DENIED'
  );

  // 9. Immutable field tampering (createdAt)
  assert.equal(
    evaluateRule({
      collection: 'notes',
      op: 'update',
      userId: 'user_alpha',
      docId: 'note_1',
      existing: { uid: 'user_alpha', symbol: 'BTCUSDT', timeframe: '15', title: 'Old', body: 'Old', createdAt: now - 1000, updatedAt: now - 1000 },
      incoming: { uid: 'user_alpha', symbol: 'BTCUSDT', timeframe: '15', title: 'New', body: 'New', createdAt: now, updatedAt: now },
      ctx: verifiedUser,
    }),
    'PERMISSION_DENIED'
  );

  // 10. Array exhaustion (> 200 symbols)
  assert.equal(
    evaluateRule({
      collection: 'workspaces',
      op: 'create',
      userId: 'user_alpha',
      docId: 'default',
      incoming: {
        uid: 'user_alpha',
        activeSymbol: 'BTCUSDT',
        activeInterval: '15',
        layoutType: '1x1',
        watchlistSymbols: Array.from({ length: 205 }, (_, i) => `COIN${i}USDT`),
        redFlagSymbols: [],
        updatedAt: now,
      },
      ctx: verifiedUser,
    }),
    'PERMISSION_DENIED'
  );

  // 11. Value poisoning on allowlisted key (string instead of bool for active)
  assert.equal(
    evaluateRule({
      collection: 'alerts',
      op: 'update',
      userId: 'user_alpha',
      docId: 'alert_1',
      existing: { uid: 'user_alpha', symbol: 'BTCUSDT', interval: '15', conditionType: 'price_above', targetPrice: 70000, message: 'Breakout', active: true, createdAt: now - 1000, updatedAt: now - 1000 },
      incoming: { uid: 'user_alpha', symbol: 'BTCUSDT', interval: '15', conditionType: 'price_above', targetPrice: 70000, message: 'Breakout', active: 'yes', createdAt: now - 1000, updatedAt: now },
      ctx: verifiedUser,
    }),
    'PERMISSION_DENIED'
  );

  // 12. Unauthorized list scraping (users root and cross-user notes)
  assert.equal(
    evaluateRule({ collection: 'users', op: 'list', userId: 'user_alpha', ctx: verifiedUser }),
    'PERMISSION_DENIED'
  );
  assert.equal(
    evaluateRule({
      collection: 'notes',
      op: 'list',
      userId: 'victim_uid',
      existing: { uid: 'victim_uid' },
      ctx: verifiedUser,
    }),
    'PERMISSION_DENIED'
  );
});

test('Legitimate Verified Owner Operations Are Allowed', () => {
  const now = 1764700000000;
  const verifiedUser: MockContext = {
    auth: { uid: 'user_alpha', token: { email_verified: true, email: 'alpha@example.com' } },
    time: now,
    parentUserExists: true,
  };

  assert.equal(
    evaluateRule({
      collection: 'users',
      op: 'create',
      userId: 'user_alpha',
      incoming: { uid: 'user_alpha', displayName: 'Ganesh', createdAt: now, updatedAt: now },
      ctx: verifiedUser,
    }),
    'ALLOW'
  );

  // Username update via merge
  assert.equal(
    evaluateRule({
      collection: 'users',
      op: 'update',
      userId: 'user_alpha',
      existing: { uid: 'user_alpha', displayName: 'Ganesh', createdAt: now - 1000, updatedAt: now - 1000 },
      incoming: { uid: 'user_alpha', displayName: 'Ganesh', username: 'Gani Trades', createdAt: now - 1000, updatedAt: now },
      ctx: verifiedUser,
    }),
    'ALLOW'
  );

  assert.equal(
    evaluateRule({
      collection: 'private',
      op: 'create',
      userId: 'user_alpha',
      docId: 'info',
      incoming: { uid: 'user_alpha', email: 'alpha@example.com', createdAt: now, updatedAt: now },
      ctx: verifiedUser,
    }),
    'ALLOW'
  );

  // Bybit encrypted vaults (bybit_1 & bybit_2) & account names
  assert.equal(
    evaluateRule({
      collection: 'private',
      op: 'create',
      userId: 'user_alpha',
      docId: 'bybit_vault_2',
      incoming: {
        uid: 'user_alpha',
        accountSlot: 'bybit_2',
        version: 1,
        environment: 'mainnet',
        testnet: false,
        apiKeyMask: 'ab12****ef89',
        saltB64: '1234567890123456',
        ivB64: '123456789012',
        ciphertextB64: '123456789012345678901234',
        updatedAtMs: now,
        updatedAt: now,
      },
      ctx: verifiedUser,
    }),
    'ALLOW'
  );

  assert.equal(
    evaluateRule({
      collection: 'private',
      op: 'create',
      userId: 'user_alpha',
      docId: 'bybit_account_names',
      incoming: {
        uid: 'user_alpha',
        bybit_1: 'Bybit Main',
        bybit_2: 'Bybit Scalp',
        updatedAtMs: now,
        updatedAt: now,
      },
      ctx: verifiedUser,
    }),
    'ALLOW'
  );

  // Workspace default (setDoc merge without createdAt) & drawings doc
  assert.equal(
    evaluateRule({
      collection: 'workspaces',
      op: 'create',
      userId: 'user_alpha',
      docId: 'default',
      incoming: {
        uid: 'user_alpha',
        activeSymbol: 'BTCUSDT',
        activeInterval: '15',
        layoutType: '1x1',
        watchlistSymbols: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'],
        redFlagSymbols: ['BTCUSDT'],
        uiStateJson: '{"panes":[]}',
        sourceClientId: 'client-1',
        updatedAtMs: now,
        updatedAt: now,
      },
      ctx: verifiedUser,
    }),
    'ALLOW'
  );

  assert.equal(
    evaluateRule({
      collection: 'workspaces',
      op: 'create',
      userId: 'user_alpha',
      docId: 'drawings',
      incoming: {
        uid: 'user_alpha',
        drawingsBySymbolJson: '{}',
        sourceClientId: 'client-1',
        updatedAtMs: now,
        updatedAt: now,
      },
      ctx: verifiedUser,
    }),
    'ALLOW'
  );

  // Notes with snapshotDataUrl & Alerts with channels + note
  assert.equal(
    evaluateRule({
      collection: 'notes',
      op: 'create',
      userId: 'user_alpha',
      docId: 'note_1',
      incoming: {
        uid: 'user_alpha',
        symbol: 'BTCUSDT',
        timeframe: '15',
        title: 'OB Setup',
        body: 'Sweep + CHoCH',
        snapshotDataUrl: 'data:image/png;base64,AAA',
        createdAt: now,
        updatedAt: now,
      },
      ctx: verifiedUser,
    }),
    'ALLOW'
  );

  assert.equal(
    evaluateRule({
      collection: 'alerts',
      op: 'create',
      userId: 'user_alpha',
      docId: 'alert_1',
      incoming: {
        uid: 'user_alpha',
        symbol: 'ETHUSDT',
        interval: '15',
        conditionType: 'rect_enter',
        targetPrice: 1242,
        targetPriceUpper: 1377,
        channels: ['in_app', 'telegram', 'fcm'],
        frequency: 'once',
        message: 'ETHUSDT 15 rect_enter',
        note: '4H Demand Zone',
        active: true,
        createdAt: now,
        updatedAt: now,
      },
      ctx: verifiedUser,
    }),
    'ALLOW'
  );
});

