import crypto from 'node:crypto';
import type {
  BybitAccountEnvironment,
  BybitClosedPnlRecord,
  BybitExecutionFill,
  BybitOpenOrder,
  BybitPosition,
  BybitTradeDashboard,
  BybitWalletSummary,
  PlaceBybitOrderRequest,
} from '../../shared/types.ts';

const RECV_WINDOW = '20000';
const MAINNET_BASES = ['https://api.bybit.com', 'https://api.bytick.com'] as const;
const DEMO_BASES = ['https://api-demo.bybit.com'] as const;
const TESTNET_BASES = ['https://api-testnet.bybit.com'] as const;
const USER_AGENT = 'SentinelCharts/1.0';
const TIME_OFFSET_TTL_MS = 5 * 60 * 1000;

const FALLBACK_EPHEMERAL_VAULT_SEED = crypto.randomBytes(32).toString('hex');
const VAULT_SALT = 'sentinel-bybit-vault-salt-v1';

const serverTimeOffsetCache = new Map<BybitAccountEnvironment, { offsetMs: number; syncedAt: number }>();

function cleanKeyEnv(raw: string | undefined): string {
  if (!raw) return '';
  let val = raw.trim();
  if (
    (val.startsWith('"') && val.endsWith('"')) ||
    (val.startsWith("'") && val.endsWith("'"))
  ) {
    val = val.slice(1, -1).trim();
  }
  return val;
}

export function sanitizeApiCredential(raw: string): string {
  return raw.replace(/\s+/g, '');
}

/**
 * Formats numbers as plain decimal strings without JS scientific notation (e.g. 8e-7 -> "0.0000008"),
 * which Bybit V5 rejects with retCode 10001 on small-price perpetuals like SHIB/PEPE/BONK.
 */
export function formatBybitDecimal(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0';
  const fixed = value.toFixed(10);
  return fixed.replace(/(\.\d*?[1-9])0+$/, '$1').replace(/\.0+$/, '');
}

export function resolveBybitEnvironment(
  environment?: unknown,
  testnet?: boolean
): BybitAccountEnvironment {
  if (environment === 'mainnet' || environment === 'demo' || environment === 'testnet') {
    return environment;
  }
  if (typeof environment === 'string') {
    const normalized = environment.trim().toLowerCase();
    if (normalized === 'mainnet' || normalized === 'demo' || normalized === 'testnet') {
      return normalized;
    }
  }
  return testnet ? 'testnet' : 'mainnet';
}

export function getBybitBaseUrls(environment: BybitAccountEnvironment): readonly string[] {
  if (environment === 'demo') return DEMO_BASES;
  if (environment === 'testnet') return TESTNET_BASES;
  return MAINNET_BASES;
}

export function formatBybitEnvironmentLabel(environment: BybitAccountEnvironment): string {
  if (environment === 'demo') return 'Bybit Demo Trading';
  if (environment === 'testnet') return 'Bybit Testnet';
  return 'Bybit Mainnet';
}

let warnedMissingVaultKey = false;
let cachedVaultKeySig = '';
let cachedVaultKeys: Buffer[] = [];

function getVaultKeys(): Buffer[] {
  const dedicated = cleanKeyEnv(process.env.TRADE_ENCRYPTION_KEY);
  const jwtFallback = cleanKeyEnv(process.env.JWT_SECRET);
  if (!dedicated && process.env.NODE_ENV === 'production') {
    if (!jwtFallback) {
      throw new Error(
        'TRADE_ENCRYPTION_KEY is required in production (or JWT_SECRET for legacy vault migration).'
      );
    }
    if (!warnedMissingVaultKey) {
      warnedMissingVaultKey = true;
      console.warn(
        '[Vault] TRADE_ENCRYPTION_KEY is not set; falling back to JWT_SECRET. Set a dedicated 32+ char TRADE_ENCRYPTION_KEY env var.'
      );
    }
  }

  const seeds: string[] = [];
  if (dedicated) seeds.push(dedicated);
  if (jwtFallback && jwtFallback !== dedicated) seeds.push(jwtFallback);
  if (seeds.length === 0) seeds.push(FALLBACK_EPHEMERAL_VAULT_SEED);

  const sig = seeds.join('\0');
  if (sig === cachedVaultKeySig && cachedVaultKeys.length > 0) {
    return cachedVaultKeys;
  }
  cachedVaultKeys = seeds.map((seed) => crypto.scryptSync(seed, VAULT_SALT, 32));
  cachedVaultKeySig = sig;
  return cachedVaultKeys;
}

export function encryptVaultSecret(plaintext: string): string {
  const [primaryKey] = getVaultKeys();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', primaryKey, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64')}.${tag.toString('base64')}.${encrypted.toString('base64')}`;
}

export function decryptVaultSecretWithInfo(payload: string): {
  plaintext: string;
  usedPrimaryKey: boolean;
} {
  const parts = payload.split('.');
  if (parts.length !== 3) {
    throw new Error('Corrupted encrypted credential payload');
  }
  const [ivB64, tagB64, dataB64] = parts;
  const iv = Buffer.from(ivB64, 'base64');
  const tag = Buffer.from(tagB64, 'base64');
  const ciphertext = Buffer.from(dataB64, 'base64');

  const keys = getVaultKeys();
  let lastErr: unknown = null;
  for (let i = 0; i < keys.length; i += 1) {
    try {
      const decipher = crypto.createDecipheriv('aes-256-gcm', keys[i], iv);
      decipher.setAuthTag(tag);
      const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
      return { plaintext: decrypted.toString('utf8'), usedPrimaryKey: i === 0 };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Failed to decrypt vault credential');
}

export function decryptVaultSecret(payload: string): string {
  return decryptVaultSecretWithInfo(payload).plaintext;
}

export function maskApiKey(apiKey: string): string {
  const trimmed = sanitizeApiCredential(apiKey);
  if (trimmed.length <= 6) return '••••••';
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

export function signBybitV5Request(params: {
  timestamp: string;
  apiKey: string;
  apiSecret: string;
  recvWindow?: string;
  payload: string;
}): string {
  const recvWindow = params.recvWindow ?? RECV_WINDOW;
  const prehash = `${params.timestamp}${params.apiKey}${recvWindow}${params.payload}`;
  return crypto.createHmac('sha256', params.apiSecret).update(prehash).digest('hex');
}

export interface BybitPrivateCredentials {
  apiKey: string;
  apiSecret: string;
  testnet?: boolean;
  environment?: BybitAccountEnvironment;
}

interface BybitV5Envelope<T> {
  retCode: number;
  retMsg: string;
  result: T;
  time?: number;
}

export class BybitApiError extends Error {
  public readonly httpStatus?: number;
  public readonly retCode?: number;
  public readonly retMsg?: string;
  public readonly environment: BybitAccountEnvironment;

  constructor(
    message: string,
    options: {
      httpStatus?: number;
      retCode?: number;
      retMsg?: string;
      environment: BybitAccountEnvironment;
    }
  ) {
    super(message);
    this.name = 'BybitApiError';
    this.httpStatus = options.httpStatus;
    this.retCode = options.retCode;
    this.retMsg = options.retMsg;
    this.environment = options.environment;
  }
}

export function formatBybitApiError(params: {
  httpStatus?: number;
  retCode?: number;
  retMsg?: string;
  environment: BybitAccountEnvironment;
}): string {
  const envLabel = formatBybitEnvironmentLabel(params.environment);
  const code = params.retCode;
  const rawMsg = (params.retMsg || '').trim();

  if (code === 10003) {
    return `Invalid API key for ${envLabel}. Verify the key and make sure Mainnet / Demo / Testnet matches where you created it.`;
  }
  if (code === 10004) {
    return `Invalid API secret (signature mismatch) for ${envLabel}. Re-copy your API Secret without extra spaces or line breaks.`;
  }
  if (code === 10005) {
    return `API key lacks required Bybit permissions (${rawMsg || 'Permission denied'}). Enable Read-Write, Contract/Derivatives Orders & Positions, and Wallet Read.`;
  }
  if (code === 10010) {
    return `IP address not whitelisted on this Bybit API key. Add your server's outbound IP to the IP whitelist in Bybit API Management.`;
  }
  if (code === 10002) {
    return `Server clock sync mismatch with ${envLabel}. Please try again.`;
  }
  if (code === 33004) {
    return `This Bybit API key has expired. Generate a new API key in Bybit API Management.`;
  }
  if (code === 10006) {
    return `Bybit rate limit reached. Wait a moment and try again.`;
  }
  if (code !== undefined && code !== 0) {
    return `Bybit API (${code}): ${rawMsg || 'Request rejected'}`;
  }
  if (params.httpStatus === 401) {
    return `Bybit rejected these credentials on ${envLabel} (HTTP 401). Double-check your API Key, API Secret, and selected network (Mainnet / Demo / Testnet).`;
  }
  if (params.httpStatus === 403) {
    return `Bybit edge host blocked the request (HTTP 403) on ${envLabel}. Check regional access or IP restrictions on your API key.`;
  }
  return `Bybit Private API HTTP ${params.httpStatus ?? 'error'}${rawMsg ? `: ${rawMsg}` : ''}`;
}

export function clearBybitTimeOffsetCache(): void {
  serverTimeOffsetCache.clear();
}

export class BybitPrivateClient {
  private readonly baseUrls: readonly string[];
  private readonly apiKey: string;
  private readonly apiSecret: string;
  public readonly environment: BybitAccountEnvironment;
  public readonly testnet: boolean;
  private readonly fetchImpl: typeof fetch;

  constructor(creds: BybitPrivateCredentials, fetchImpl: typeof fetch = fetch) {
    this.apiKey = sanitizeApiCredential(creds.apiKey);
    this.apiSecret = sanitizeApiCredential(creds.apiSecret);
    this.environment = resolveBybitEnvironment(creds.environment, creds.testnet);
    this.testnet = this.environment === 'testnet';
    this.baseUrls = getBybitBaseUrls(this.environment);
    this.fetchImpl = fetchImpl;
  }

  private async getServerTimeOffsetMs(forceSync = false): Promise<number> {
    const cached = serverTimeOffsetCache.get(this.environment);
    const now = Date.now();
    if (!forceSync && cached && now - cached.syncedAt < TIME_OFFSET_TTL_MS) {
      return cached.offsetMs;
    }

    for (const baseUrl of this.baseUrls) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5_000);
      try {
        const res = await this.fetchImpl(`${baseUrl}/v5/market/time`, {
          method: 'GET',
          signal: controller.signal,
          headers: {
            Accept: 'application/json',
            'User-Agent': USER_AGENT,
          },
        });
        if (!res.ok) continue;
        const json = (await res.json().catch(() => null)) as {
          retCode?: number;
          time?: number;
          result?: { timeSecond?: string; timeNano?: string };
        } | null;
        const serverMs =
          typeof json?.time === 'number' && Number.isFinite(json.time) && json.time > 0
            ? json.time
            : json?.result?.timeNano
              ? Math.floor(Number(json.result.timeNano) / 1e6)
              : json?.result?.timeSecond
                ? Number(json.result.timeSecond) * 1000
                : 0;
        if (Number.isFinite(serverMs) && serverMs > 0) {
          const offsetMs = Math.round(serverMs - Date.now());
          serverTimeOffsetCache.set(this.environment, { offsetMs, syncedAt: Date.now() });
          return offsetMs;
        }
      } catch {
        // Try next failover host
      } finally {
        clearTimeout(timeout);
      }
    }

    return cached?.offsetMs ?? 0;
  }

  private async signedRequest<T>(
    method: 'GET' | 'POST',
    endpoint: string,
    params?: Record<string, string | number | boolean | undefined>,
    retriedTimeSync = false
  ): Promise<T> {
    const offsetMs = await this.getServerTimeOffsetMs(retriedTimeSync);
    const timestamp = String(Date.now() + offsetMs);
    let queryStr = '';
    let bodyStr = '';

    if (method === 'GET' && params) {
      const qs = new URLSearchParams();
      for (const [k, v] of Object.entries(params)) {
        if (v !== undefined && v !== '') qs.set(k, String(v));
      }
      queryStr = qs.toString();
    } else if (method === 'POST' && params) {
      const cleaned: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(params)) {
        if (v !== undefined && v !== '') cleaned[k] = v;
      }
      bodyStr = JSON.stringify(cleaned);
    }

    const payloadToSign = method === 'GET' ? queryStr : bodyStr;
    const signature = signBybitV5Request({
      timestamp,
      apiKey: this.apiKey,
      apiSecret: this.apiSecret,
      recvWindow: RECV_WINDOW,
      payload: payloadToSign,
    });

    let lastError: unknown = null;

    for (let i = 0; i < this.baseUrls.length; i += 1) {
      const baseUrl = this.baseUrls[i];
      const hasFallbackHost = i < this.baseUrls.length - 1;
      const url = `${baseUrl}${endpoint}${queryStr ? `?${queryStr}` : ''}`;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 12_000);

      try {
        const res = await this.fetchImpl(url, {
          method,
          signal: controller.signal,
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            'User-Agent': USER_AGENT,
            'X-BAPI-API-KEY': this.apiKey,
            'X-BAPI-TIMESTAMP': timestamp,
            'X-BAPI-RECV-WINDOW': RECV_WINDOW,
            'X-BAPI-SIGN': signature,
            'X-BAPI-SIGN-TYPE': '2',
          },
          body: method === 'POST' ? bodyStr : undefined,
        });

        const rawText = await res.text().catch(() => '');
        let json: BybitV5Envelope<T> | null = null;
        if (rawText) {
          try {
            const parsed = JSON.parse(rawText);
            if (parsed && typeof parsed === 'object') {
              json = parsed as BybitV5Envelope<T>;
            }
          } catch {
            json = null;
          }
        }

        if (json && typeof json.retCode === 'number' && json.retCode !== 0) {
          if (json.retCode === 10002 && !retriedTimeSync) {
            return await this.signedRequest<T>(method, endpoint, params, true);
          }
          const message = formatBybitApiError({
            httpStatus: res.status,
            retCode: json.retCode,
            retMsg: json.retMsg,
            environment: this.environment,
          });
          throw new BybitApiError(message, {
            httpStatus: res.status,
            retCode: json.retCode,
            retMsg: json.retMsg,
            environment: this.environment,
          });
        }

        if (!res.ok || !json) {
          if (hasFallbackHost && (res.status === 403 || res.status >= 500)) {
            lastError = new BybitApiError(
              formatBybitApiError({ httpStatus: res.status, environment: this.environment }),
              { httpStatus: res.status, environment: this.environment }
            );
            continue;
          }
          const message = formatBybitApiError({
            httpStatus: res.status,
            environment: this.environment,
          });
          throw new BybitApiError(message, {
            httpStatus: res.status,
            environment: this.environment,
          });
        }

        return json.result;
      } catch (err) {
        if (err instanceof BybitApiError) {
          throw err;
        }
        lastError = err;
        if (hasFallbackHost) {
          continue;
        }
        const detail =
          err instanceof Error && err.name === 'AbortError'
            ? `Timed out reaching ${formatBybitEnvironmentLabel(this.environment)}.`
            : err instanceof Error
              ? err.message
              : `Network error reaching ${formatBybitEnvironmentLabel(this.environment)}.`;
        throw new BybitApiError(detail, { environment: this.environment });
      } finally {
        clearTimeout(timeout);
      }
    }

    if (lastError instanceof BybitApiError) {
      throw lastError;
    }
    throw new BybitApiError(`Unable to reach ${formatBybitEnvironmentLabel(this.environment)}.`, {
      environment: this.environment,
    });
  }

  public async getWalletBalance(): Promise<BybitWalletSummary> {
    let result: { list?: Array<Record<string, unknown>> };
    try {
      result = await this.signedRequest<{
        list?: Array<Record<string, unknown>>;
      }>('GET', '/v5/account/wallet-balance', { accountType: 'UNIFIED' });
    } catch (err) {
      if (err instanceof BybitApiError && err.retCode === 10001) {
        result = await this.signedRequest<{
          list?: Array<Record<string, unknown>>;
        }>('GET', '/v5/account/wallet-balance', { accountType: 'CONTRACT', coin: 'USDT' });
      } else {
        throw err;
      }
    }

    const acct = result.list?.[0] as Record<string, unknown> | undefined;
    const coinList = Array.isArray(acct?.coin)
      ? (acct.coin as Array<Record<string, unknown>>)
      : [];
    const usdtCoin = coinList.find((c) => String(c.coin ?? '').toUpperCase() === 'USDT');

    const totalEquity = Number(acct?.totalEquity ?? usdtCoin?.equity ?? 0) || 0;
    const totalAvailableBalance =
      Number(acct?.totalAvailableBalance ?? usdtCoin?.availableToWithdraw ?? usdtCoin?.walletBalance ?? 0) || 0;
    const totalWalletBalance = Number(acct?.totalWalletBalance ?? usdtCoin?.walletBalance ?? 0) || 0;
    const totalPerpUPL = Number(acct?.totalPerpUPL ?? usdtCoin?.unrealisedPnl ?? 0) || 0;

    return {
      totalEquity,
      totalAvailableBalance,
      totalWalletBalance,
      totalPerpUPL,
      accountIMRate: Number(acct?.accountIMRate ?? 0) || 0,
      accountMMRate: Number(acct?.accountMMRate ?? 0) || 0,
    };
  }

  public async verifyCredentials(): Promise<void> {
    try {
      await this.getWalletBalance();
      return;
    } catch (err) {
      if (
        err instanceof BybitApiError &&
        (err.retCode === 10005 || err.retCode === 10001)
      ) {
        // Some traders create Derivatives-only API keys without Wallet Read permission.
        // Fall back to /v5/user/query-api, then /v5/position/list.
        try {
          await this.signedRequest<Record<string, unknown>>('GET', '/v5/user/query-api');
          return;
        } catch (queryErr) {
          if (queryErr instanceof BybitApiError && queryErr.retCode === 10005) {
            await this.getPositions();
            return;
          }
          throw err;
        }
      }
      throw err;
    }
  }

  public async inspectApiKey(): Promise<{
    canWithdraw: boolean;
    canTransfer: boolean;
    readOnly: boolean;
    ipRestricted: boolean;
  } | null> {
    try {
      const info = await this.signedRequest<Record<string, unknown>>('GET', '/v5/user/query-api');
      const perms =
        info && typeof info.permissions === 'object' && info.permissions !== null
          ? (info.permissions as Record<string, unknown>)
          : {};
      const readList = (k: string): string[] =>
        Array.isArray(perms[k]) ? (perms[k] as unknown[]).map((v) => String(v)) : [];
      const walletPerms = readList('Wallet');
      const canWithdraw =
        walletPerms.some((p) => /withdraw/i.test(p)) ||
        readList('AccountTransfer').some((p) => /withdraw/i.test(p));
      const canTransfer =
        walletPerms.some((p) => /transfer/i.test(p)) ||
        readList('AccountTransfer').length > 0;
      const ips = Array.isArray(info?.ips)
        ? (info.ips as unknown[]).map((v) => String(v).trim()).filter(Boolean)
        : [];
      const ipRestricted = ips.length > 0 && !ips.includes('*');
      const readOnly = Number(info?.readOnly) === 1;
      return { canWithdraw, canTransfer, readOnly, ipRestricted };
    } catch {
      return null;
    }
  }

  public async getPositions(symbol?: string): Promise<BybitPosition[]> {
    const params: Record<string, string> = { category: 'linear' };
    if (symbol) {
      params.symbol = symbol;
    } else {
      params.settleCoin = 'USDT';
    }

    const result = await this.signedRequest<{
      list?: Array<Record<string, string>>;
    }>('GET', '/v5/position/list', params);

    const rows = result.list ?? [];
    return rows
      .map((r): BybitPosition => {
        const size = Number(r.size ?? 0) || 0;
        const liqNum = Number(r.liqPrice);
        const tpNum = Number(r.takeProfit);
        const slNum = Number(r.stopLoss);
        const posIdxNum = Number(r.positionIdx);
        const createdTimeNum = Number(r.createdTime);
        const updatedTimeNum = Number(r.updatedTime);
        return {
          symbol: String(r.symbol ?? ''),
          side: r.side === 'Buy' ? 'Buy' : r.side === 'Sell' ? 'Sell' : 'None',
          positionIdx: Number.isFinite(posIdxNum) ? posIdxNum : undefined,
          size,
          avgPrice: Number(r.avgPrice ?? 0) || 0,
          markPrice: Number(r.markPrice ?? 0) || 0,
          liqPrice: Number.isFinite(liqNum) && liqNum > 0 ? liqNum : null,
          leverage: Number(r.leverage ?? 1) || 1,
          unrealisedPnl: Number(r.unrealisedPnl ?? 0) || 0,
          positionValue: Number(r.positionValue ?? 0) || 0,
          takeProfit: Number.isFinite(tpNum) && tpNum > 0 ? tpNum : null,
          stopLoss: Number.isFinite(slNum) && slNum > 0 ? slNum : null,
          ...(Number.isFinite(createdTimeNum) && createdTimeNum > 0
            ? { createdTime: Math.round(createdTimeNum) }
            : {}),
          ...(Number.isFinite(updatedTimeNum) && updatedTimeNum > 0
            ? { updatedTime: Math.round(updatedTimeNum) }
            : {}),
        };
      })
      .filter((p) => p.size > 0 && p.side !== 'None');
  }

  public async getOpenOrders(symbol?: string): Promise<BybitOpenOrder[]> {
    const params: Record<string, string> = {
      category: 'linear',
      openOnly: '0',
      limit: '50',
    };
    if (symbol) {
      params.symbol = symbol;
    } else {
      params.settleCoin = 'USDT';
    }

    const result = await this.signedRequest<{
      list?: Array<Record<string, string>>;
    }>('GET', '/v5/order/realtime', params);

    const isTruthyFlag = (value: unknown): boolean =>
      value === true || String(value ?? '').trim().toLowerCase() === 'true';

    return (result.list ?? []).map((r): BybitOpenOrder => {
      const tpNum = Number(r.takeProfit);
      const slNum = Number(r.stopLoss);
      const stopType = String(r.stopOrderType ?? '').trim();
      const rawPrice = Number(r.price);
      const rawTriggerPrice = Number(r.triggerPrice);
      const resolvedPrice =
        Number.isFinite(rawPrice) && rawPrice > 0
          ? rawPrice
          : Number.isFinite(rawTriggerPrice) && rawTriggerPrice > 0
            ? rawTriggerPrice
            : 0;
      const isConditionalStop =
        (stopType !== '' && stopType !== 'UNKNOWN') ||
        (Number.isFinite(rawTriggerPrice) && rawTriggerPrice > 0 && (!Number.isFinite(rawPrice) || rawPrice <= 0));
      const orderType: BybitOpenOrder['orderType'] = isConditionalStop
        ? 'Stop'
        : r.orderType === 'Limit'
          ? 'Limit'
          : 'Market';
      const orderLinkId = String(r.orderLinkId ?? '').trim();
      return {
        orderId: String(r.orderId ?? ''),
        ...(orderLinkId ? { orderLinkId } : {}),
        symbol: String(r.symbol ?? ''),
        side: r.side === 'Sell' ? 'Sell' : 'Buy',
        orderType,
        ...(stopType && stopType !== 'UNKNOWN' ? { stopOrderType: stopType } : {}),
        qty: Number(r.qty ?? 0) || 0,
        price: resolvedPrice,
        leavesQty: Number(r.leavesQty ?? 0) || 0,
        reduceOnly: isTruthyFlag(r.reduceOnly),
        closeOnTrigger: isTruthyFlag(r.closeOnTrigger),
        takeProfit: Number.isFinite(tpNum) && tpNum > 0 ? tpNum : null,
        stopLoss: Number.isFinite(slNum) && slNum > 0 ? slNum : null,
        orderStatus: String(r.orderStatus ?? 'New'),
        createdTime: Number(r.createdTime ?? Date.now()) || Date.now(),
      };
    });
  }

  public async getExecutions(symbol?: string): Promise<BybitExecutionFill[]> {
    const params: Record<string, string> = {
      category: 'linear',
      execType: 'Trade',
      limit: '100',
    };
    if (symbol) {
      params.symbol = symbol;
    }

    const result = await this.signedRequest<{
      list?: Array<Record<string, string>>;
    }>('GET', '/v5/execution/list', params);

    return (result.list ?? [])
      .map((r): BybitExecutionFill => {
        const rawStopType = typeof r.stopOrderType === 'string' ? r.stopOrderType.trim() : '';
        const rawCreateType = typeof r.createType === 'string' ? r.createType.trim() : '';
        return {
          execId: String(r.execId ?? `${r.orderId ?? 'ord'}-${r.execTime ?? Date.now()}`),
          orderId: String(r.orderId ?? ''),
          symbol: String(r.symbol ?? ''),
          side: r.side === 'Sell' ? 'Sell' : 'Buy',
          execQty: Number(r.execQty ?? 0) || 0,
          execPrice: Number(r.execPrice ?? 0) || 0,
          execTime: Number(r.execTime ?? 0) || 0,
          closedSize: Number(r.closedSize ?? 0) || 0,
          execPnl: Number(r.execPnl ?? 0) || 0,
          orderType: r.orderType === 'Limit' ? 'Limit' : r.orderType === 'Market' ? 'Market' : undefined,
          execType: typeof r.execType === 'string' ? r.execType : undefined,
          ...(rawStopType && rawStopType !== 'UNKNOWN' ? { stopOrderType: rawStopType } : {}),
          ...(rawCreateType ? { createType: rawCreateType } : {}),
        };
      })
      .filter((f) => f.symbol.length > 0 && f.execQty > 0 && f.execPrice > 0 && f.execTime > 0);
  }

  public async getClosedPnl(
    symbol?: string,
    limit = 50,
    startTimeMs?: number
  ): Promise<BybitClosedPnlRecord[]> {
    const safeLimit = Math.max(1, Math.min(100, Math.round(limit)));
    const params: Record<string, string> = {
      category: 'linear',
      limit: String(safeLimit),
    };
    if (symbol) {
      params.symbol = symbol;
    }
    if (typeof startTimeMs === 'number' && Number.isFinite(startTimeMs) && startTimeMs > 0) {
      params.startTime = String(Math.floor(startTimeMs));
    }

    const result = await this.signedRequest<{
      list?: Array<Record<string, string>>;
    }>('GET', '/v5/position/closed-pnl', params);

    return (result.list ?? [])
      .map((r, idx): BybitClosedPnlRecord => {
        // In Bybit V5 /v5/position/closed-pnl, `side` is the closing order side:
        // "Sell" closes a LONG ('Buy') position, "Buy" closes a SHORT ('Sell') position.
        const positionSide: 'Buy' | 'Sell' = r.side === 'Sell' ? 'Buy' : 'Sell';
        const updatedTime = Number(r.updatedTime ?? r.createdTime ?? 0) || 0;
        const createdTime = Number(r.createdTime ?? updatedTime) || updatedTime;
        const orderId = String(r.orderId ?? '');
        return {
          id: `${orderId || 'cpnl'}-${updatedTime || idx}-${idx}`,
          orderId,
          symbol: String(r.symbol ?? ''),
          side: positionSide,
          qty: Number(r.closedSize ?? r.qty ?? 0) || 0,
          avgEntryPrice: Number(r.avgEntryPrice ?? 0) || 0,
          avgExitPrice: Number(r.avgExitPrice ?? 0) || 0,
          closedPnl: Number(r.closedPnl ?? 0) || 0,
          leverage: Number(r.leverage ?? 1) || 1,
          orderType: String(r.orderType ?? 'Market'),
          execType: String(r.execType ?? 'Trade'),
          createdTime,
          updatedTime,
        };
      })
      .filter((c) => c.symbol.length > 0 && c.qty > 0);
  }

  public async getDashboard(
    symbol?: string,
    options?: { includeHistory?: boolean }
  ): Promise<BybitTradeDashboard> {
    const includeHistory = options?.includeHistory !== false;
    const emptyWallet: BybitWalletSummary = {
      totalEquity: 0,
      totalAvailableBalance: 0,
      totalWalletBalance: 0,
      totalPerpUPL: 0,
      accountIMRate: 0,
      accountMMRate: 0,
    };

    const [wallet, positions, openOrders, executions, closedPnl] = await Promise.all([
      this.getWalletBalance().catch((err) => {
        if (err instanceof BybitApiError && err.retCode === 10005) {
          return emptyWallet;
        }
        throw err;
      }),
      this.getPositions(symbol),
      this.getOpenOrders(symbol),
      includeHistory
        ? this.getExecutions(symbol).catch(() => [] as BybitExecutionFill[])
        : Promise.resolve([] as BybitExecutionFill[]),
      includeHistory
        ? this.getClosedPnl(symbol).catch(() => [] as BybitClosedPnlRecord[])
        : Promise.resolve([] as BybitClosedPnlRecord[]),
    ]);

    return {
      testnet: this.testnet,
      environment: this.environment,
      wallet,
      positions,
      openOrders,
      executions,
      closedPnl,
      ...(includeHistory ? {} : { historySkipped: true }),
      updatedAt: new Date().toISOString(),
    };
  }

  public async placeOrder(req: PlaceBybitOrderRequest): Promise<{ orderId: string; orderLinkId: string }> {
    const isStopOrder = req.orderType === 'Stop';
    const bybitOrderType: 'Market' | 'Limit' = req.orderType === 'Limit' ? 'Limit' : 'Market';
    const resolvedTimeInForce =
      bybitOrderType === 'Limit'
        ? req.postOnly
          ? 'PostOnly'
          : (req.timeInForce ?? 'GTC')
        : (req.timeInForce === 'FOK' || req.timeInForce === 'IOC' ? req.timeInForce : 'IOC');
    const resolvedOrderLinkId =
      typeof req.orderLinkId === 'string' && /^[a-zA-Z0-9_-]{1,36}$/.test(req.orderLinkId)
        ? req.orderLinkId
        : crypto.randomUUID();
    const payload: Record<string, string | number | boolean | undefined> = {
      category: 'linear',
      symbol: req.symbol,
      side: req.side,
      orderType: bybitOrderType,
      qty: formatBybitDecimal(req.qty),
      timeInForce: resolvedTimeInForce,
      reduceOnly: Boolean(req.reduceOnly),
      orderLinkId: resolvedOrderLinkId,
      ...(typeof req.positionIdx === 'number' && Number.isInteger(req.positionIdx) && req.positionIdx >= 0
        ? { positionIdx: req.positionIdx }
        : {}),
    };

    if (isStopOrder) {
      const triggerPx = req.triggerPrice ?? req.price;
      if (triggerPx === undefined || !Number.isFinite(triggerPx) || triggerPx <= 0) {
        throw new BybitApiError('Stop orders require a valid positive triggerPrice.', {
          environment: this.environment,
        });
      }
      payload.triggerPrice = formatBybitDecimal(triggerPx);
      payload.triggerDirection = req.triggerDirection ?? (req.side === 'Buy' ? 1 : 2);
      payload.triggerBy = req.triggerBy ?? 'LastPrice';
    } else if (req.orderType === 'Limit' && req.price !== undefined) {
      payload.price = formatBybitDecimal(req.price);
    }

    const hasTp = !req.reduceOnly && req.takeProfit !== undefined && req.takeProfit > 0;
    const hasSl = !req.reduceOnly && req.stopLoss !== undefined && req.stopLoss > 0;
    if (hasTp || hasSl) {
      // Explicit Full + LastPrice + Market conditional triggers so Limit/Stop fills activate
      // immediate market TP/SL protection aligned with chart LastPrice (never silent MarkPrice lag).
      payload.tpslMode = 'Full';
      if (hasTp && req.takeProfit !== undefined) {
        payload.takeProfit = formatBybitDecimal(req.takeProfit);
        payload.tpTriggerBy = 'LastPrice';
        payload.tpOrderType = 'Market';
      }
      if (hasSl && req.stopLoss !== undefined) {
        payload.stopLoss = formatBybitDecimal(req.stopLoss);
        payload.slTriggerBy = 'LastPrice';
        payload.slOrderType = 'Market';
      }
    }

    try {
      const res = await this.signedRequest<{ orderId?: string; orderLinkId?: string }>(
        'POST',
        '/v5/order/create',
        payload
      );

      return {
        orderId: String(res.orderId ?? ''),
        orderLinkId: String(res.orderLinkId ?? resolvedOrderLinkId),
      };
    } catch (err) {
      // If a host failover retry hit Bybit after the first host already accepted the order,
      // Bybit returns 110072 (duplicate orderLinkId). Look up the existing order instead of failing.
      if (err instanceof BybitApiError && err.retCode === 110072) {
        const lookup = await this.signedRequest<{ list?: Array<Record<string, string>> }>(
          'GET',
          '/v5/order/realtime',
          { category: 'linear', symbol: req.symbol, orderLinkId: resolvedOrderLinkId }
        ).catch(() => null);
        const existing = lookup?.list?.[0];
        if (existing?.orderId) {
          return {
            orderId: String(existing.orderId),
            orderLinkId: String(existing.orderLinkId ?? resolvedOrderLinkId),
          };
        }
      }
      throw err;
    }
  }

  public async cancelOrder(symbol: string, orderId: string): Promise<{ orderId: string }> {
    const res = await this.signedRequest<{ orderId?: string }>('POST', '/v5/order/cancel', {
      category: 'linear',
      symbol,
      orderId,
    });
    return { orderId: String(res.orderId ?? orderId) };
  }

  /**
   * Cancels all unfilled working ENTRY orders (never touching reduceOnly / TP / SL exit protection).
   */
  public async cancelPendingEntryOrders(): Promise<{ cancelledOrderIds: string[]; failedCount: number }> {
    const openOrders = await this.getOpenOrders();
    const entryOrders = openOrders.filter((ord) => {
      if (ord.reduceOnly || ord.closeOnTrigger) return false;
      const stopType = (ord.stopOrderType ?? '').toLowerCase();
      if (
        stopType.includes('takeprofit') ||
        stopType.includes('stoploss') ||
        stopType.includes('trailing') ||
        stopType.includes('tpsl')
      ) {
        return false;
      }
      return true;
    });

    const cancelledOrderIds: string[] = [];
    let failedCount = 0;
    for (const ord of entryOrders) {
      try {
        await this.cancelOrder(ord.symbol, ord.orderId);
        cancelledOrderIds.push(ord.orderId);
      } catch {
        failedCount += 1;
      }
    }
    return { cancelledOrderIds, failedCount };
  }

  /**
   * Flattens an open position with a reduce-only Market order (used only when flatten_on_breach is enabled).
   */
  public async closePositionMarket(pos: BybitPosition): Promise<{ orderId: string; orderLinkId: string }> {
    const closeSide: 'Buy' | 'Sell' = pos.side === 'Buy' ? 'Sell' : 'Buy';
    return await this.placeOrder({
      symbol: pos.symbol,
      side: closeSide,
      orderType: 'Market',
      qty: pos.size,
      reduceOnly: true,
      ...(typeof pos.positionIdx === 'number' ? { positionIdx: pos.positionIdx } : {}),
    });
  }

  public async amendOrder(params: {
    symbol: string;
    orderId: string;
    qty?: number;
    price?: number;
    triggerPrice?: number;
    takeProfit?: number | null;
    stopLoss?: number | null;
  }): Promise<{ orderId: string }> {
    const payload: Record<string, string | number | boolean | undefined> = {
      category: 'linear',
      symbol: params.symbol,
      orderId: params.orderId,
    };
    if (typeof params.qty === 'number' && Number.isFinite(params.qty) && params.qty > 0) {
      payload.qty = formatBybitDecimal(params.qty);
    }
    if (typeof params.price === 'number' && Number.isFinite(params.price) && params.price > 0) {
      payload.price = formatBybitDecimal(params.price);
    }
    if (
      typeof params.triggerPrice === 'number' &&
      Number.isFinite(params.triggerPrice) &&
      params.triggerPrice > 0
    ) {
      payload.triggerPrice = formatBybitDecimal(params.triggerPrice);
    }
    if (params.takeProfit !== undefined) {
      payload.takeProfit = params.takeProfit === null ? '0' : formatBybitDecimal(params.takeProfit);
    }
    if (params.stopLoss !== undefined) {
      payload.stopLoss = params.stopLoss === null ? '0' : formatBybitDecimal(params.stopLoss);
    }
    const res = await this.signedRequest<Record<string, unknown>>(
      'POST',
      '/v5/order/amend',
      payload
    );
    return { orderId: String(res.orderId ?? params.orderId) };
  }

  public async setTradingStop(params: {
    symbol: string;
    takeProfit?: number | null;
    stopLoss?: number | null;
    trailingStop?: number | null;
    activePrice?: number | null;
    positionIdx?: number;
  }): Promise<{ ok: boolean }> {
    const buildPayload = (positionIdx: number): Record<string, string | number | boolean | undefined> => {
      const p: Record<string, string | number | boolean | undefined> = {
        category: 'linear',
        symbol: params.symbol,
        positionIdx,
        tpslMode: 'Full',
      };
      if (params.takeProfit !== undefined) {
        p.takeProfit = params.takeProfit === null ? '0' : formatBybitDecimal(params.takeProfit);
        if (params.takeProfit !== null && params.takeProfit > 0) {
          p.tpTriggerBy = 'LastPrice';
          p.tpOrderType = 'Market';
        }
      }
      if (params.stopLoss !== undefined) {
        p.stopLoss = params.stopLoss === null ? '0' : formatBybitDecimal(params.stopLoss);
        if (params.stopLoss !== null && params.stopLoss > 0) {
          p.slTriggerBy = 'LastPrice';
          p.slOrderType = 'Market';
        }
      }
      if (params.trailingStop !== undefined) {
        p.trailingStop =
          params.trailingStop === null ? '0' : formatBybitDecimal(params.trailingStop);
        if (
          params.trailingStop !== null &&
          params.trailingStop > 0 &&
          typeof params.activePrice === 'number' &&
          Number.isFinite(params.activePrice) &&
          params.activePrice > 0
        ) {
          p.activePrice = formatBybitDecimal(params.activePrice);
        }
      }
      return p;
    };

    try {
      await this.signedRequest<Record<string, unknown>>(
        'POST',
        '/v5/position/trading-stop',
        buildPayload(params.positionIdx ?? 0)
      );
      return { ok: true };
    } catch (err) {
      // Hedge Mode accounts reject positionIdx=0 with retCode 10001; resolve live positionIdx and retry once.
      if (params.positionIdx === undefined && err instanceof BybitApiError && err.retCode === 10001) {
        const positions = await this.getPositions(params.symbol).catch(() => [] as BybitPosition[]);
        const resolvedIdx = positions.find((pos) => typeof pos.positionIdx === 'number' && pos.positionIdx !== 0)?.positionIdx;
        if (typeof resolvedIdx === 'number') {
          await this.signedRequest<Record<string, unknown>>(
            'POST',
            '/v5/position/trading-stop',
            buildPayload(resolvedIdx)
          );
          return { ok: true };
        }
      }
      throw err;
    }
  }

  /**
   * Sets buy & sell leverage on a linear perpetual symbol.
   * Treats Bybit retCode 110043 ("Set leverage not modified") as idempotent success.
   */
  public async setLeverage(
    symbol: string,
    leverage: number
  ): Promise<{ ok: boolean; unchanged?: boolean }> {
    const safeLev = Math.max(1, Math.min(100, Math.round(leverage)));
    if (!Number.isFinite(safeLev) || safeLev < 1) {
      throw new BybitApiError('Leverage must be a positive integer.', {
        environment: this.environment,
      });
    }
    const levStr = String(safeLev);
    try {
      await this.signedRequest<Record<string, unknown>>(
        'POST',
        '/v5/position/set-leverage',
        {
          category: 'linear',
          symbol,
          buyLeverage: levStr,
          sellLeverage: levStr,
        }
      );
      return { ok: true };
    } catch (err) {
      if (err instanceof BybitApiError && err.retCode === 110043) {
        return { ok: true, unchanged: true };
      }
      throw err;
    }
  }
}

export async function detectAlternateBybitEnvironment(
  apiKey: string,
  apiSecret: string,
  failedEnvironment: BybitAccountEnvironment,
  fetchImpl: typeof fetch = fetch
): Promise<BybitAccountEnvironment | null> {
  const candidates: BybitAccountEnvironment[] = (['demo', 'testnet', 'mainnet'] as const).filter(
    (env) => env !== failedEnvironment
  );

  for (const env of candidates) {
    try {
      const probe = new BybitPrivateClient({ apiKey, apiSecret, environment: env }, fetchImpl);
      await probe.verifyCredentials();
      return env;
    } catch {
      // Continue probing remaining allowlisted Bybit environments
    }
  }
  return null;
}
