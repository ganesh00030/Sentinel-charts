import crypto from 'node:crypto';
import type {
  BybitOpenOrder,
  BybitPosition,
  BybitTradeDashboard,
  BybitWalletSummary,
  PlaceBybitOrderRequest,
} from '../../shared/types.ts';

const RECV_WINDOW = '5000';
const MAINNET_BASE = 'https://api.bybit.com';
const TESTNET_BASE = 'https://api-testnet.bybit.com';

const FALLBACK_EPHEMERAL_VAULT_SEED = crypto.randomBytes(32).toString('hex');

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

function getVaultKey(): Buffer {
  const seed =
    cleanKeyEnv(process.env.TRADE_ENCRYPTION_KEY) ||
    cleanKeyEnv(process.env.JWT_SECRET) ||
    FALLBACK_EPHEMERAL_VAULT_SEED;
  return crypto.scryptSync(seed, 'sentinel-bybit-vault-salt-v1', 32);
}

export function encryptVaultSecret(plaintext: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getVaultKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64')}.${tag.toString('base64')}.${encrypted.toString('base64')}`;
}

export function decryptVaultSecret(payload: string): string {
  const parts = payload.split('.');
  if (parts.length !== 3) {
    throw new Error('Corrupted encrypted credential payload');
  }
  const [ivB64, tagB64, dataB64] = parts;
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    getVaultKey(),
    Buffer.from(ivB64, 'base64')
  );
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataB64, 'base64')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

export function maskApiKey(apiKey: string): string {
  const trimmed = apiKey.trim();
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
  testnet: boolean;
}

interface BybitV5Envelope<T> {
  retCode: number;
  retMsg: string;
  result: T;
  time?: number;
}

export class BybitPrivateClient {
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly apiSecret: string;
  public readonly testnet: boolean;

  constructor(creds: BybitPrivateCredentials) {
    this.apiKey = creds.apiKey.trim();
    this.apiSecret = creds.apiSecret.trim();
    this.testnet = creds.testnet;
    this.baseUrl = creds.testnet ? TESTNET_BASE : MAINNET_BASE;
  }

  private async signedRequest<T>(
    method: 'GET' | 'POST',
    endpoint: string,
    params?: Record<string, string | number | boolean | undefined>
  ): Promise<T> {
    const timestamp = String(Date.now());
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

    const url = `${this.baseUrl}${endpoint}${queryStr ? `?${queryStr}` : ''}`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12_000);

    try {
      const res = await fetch(url, {
        method,
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          'X-BAPI-API-KEY': this.apiKey,
          'X-BAPI-TIMESTAMP': timestamp,
          'X-BAPI-RECV-WINDOW': RECV_WINDOW,
          'X-BAPI-SIGN': signature,
          'X-BAPI-SIGN-TYPE': '2',
        },
        body: method === 'POST' ? bodyStr : undefined,
      });

      const json = (await res.json().catch(() => null)) as BybitV5Envelope<T> | null;
      if (!res.ok || !json) {
        throw new Error(`Bybit Private API HTTP ${res.status}`);
      }
      if (json.retCode !== 0) {
        throw new Error(`Bybit API (${json.retCode}): ${json.retMsg || 'Request rejected'}`);
      }
      return json.result;
    } finally {
      clearTimeout(timeout);
    }
  }

  public async getWalletBalance(): Promise<BybitWalletSummary> {
    const result = await this.signedRequest<{
      list?: Array<Record<string, string>>;
    }>('GET', '/v5/account/wallet-balance', { accountType: 'UNIFIED' });

    const acct = result.list?.[0];
    return {
      totalEquity: Number(acct?.totalEquity ?? 0) || 0,
      totalAvailableBalance: Number(acct?.totalAvailableBalance ?? 0) || 0,
      totalWalletBalance: Number(acct?.totalWalletBalance ?? 0) || 0,
      totalPerpUPL: Number(acct?.totalPerpUPL ?? 0) || 0,
      accountIMRate: Number(acct?.accountIMRate ?? 0) || 0,
      accountMMRate: Number(acct?.accountMMRate ?? 0) || 0,
    };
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
        return {
          symbol: String(r.symbol ?? ''),
          side: r.side === 'Buy' ? 'Buy' : r.side === 'Sell' ? 'Sell' : 'None',
          size,
          avgPrice: Number(r.avgPrice ?? 0) || 0,
          markPrice: Number(r.markPrice ?? 0) || 0,
          liqPrice: Number.isFinite(liqNum) && liqNum > 0 ? liqNum : null,
          leverage: Number(r.leverage ?? 1) || 1,
          unrealisedPnl: Number(r.unrealisedPnl ?? 0) || 0,
          positionValue: Number(r.positionValue ?? 0) || 0,
          takeProfit: Number.isFinite(tpNum) && tpNum > 0 ? tpNum : null,
          stopLoss: Number.isFinite(slNum) && slNum > 0 ? slNum : null,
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

    return (result.list ?? []).map((r): BybitOpenOrder => ({
      orderId: String(r.orderId ?? ''),
      symbol: String(r.symbol ?? ''),
      side: r.side === 'Sell' ? 'Sell' : 'Buy',
      orderType: r.orderType === 'Limit' ? 'Limit' : 'Market',
      qty: Number(r.qty ?? 0) || 0,
      price: Number(r.price ?? 0) || 0,
      leavesQty: Number(r.leavesQty ?? 0) || 0,
      reduceOnly: Boolean(r.reduceOnly),
      orderStatus: String(r.orderStatus ?? 'New'),
      createdTime: Number(r.createdTime ?? Date.now()) || Date.now(),
    }));
  }

  public async getDashboard(symbol?: string): Promise<BybitTradeDashboard> {
    const [wallet, positions, openOrders] = await Promise.all([
      this.getWalletBalance(),
      this.getPositions(symbol),
      this.getOpenOrders(symbol),
    ]);

    return {
      testnet: this.testnet,
      wallet,
      positions,
      openOrders,
      updatedAt: new Date().toISOString(),
    };
  }

  public async placeOrder(req: PlaceBybitOrderRequest): Promise<{ orderId: string; orderLinkId: string }> {
    const payload: Record<string, string | number | boolean | undefined> = {
      category: 'linear',
      symbol: req.symbol,
      side: req.side,
      orderType: req.orderType,
      qty: String(req.qty),
      timeInForce: req.orderType === 'Limit' ? 'GTC' : 'IOC',
      reduceOnly: Boolean(req.reduceOnly),
    };

    if (req.orderType === 'Limit' && req.price !== undefined) {
      payload.price = String(req.price);
    }
    if (req.takeProfit !== undefined && req.takeProfit > 0) {
      payload.takeProfit = String(req.takeProfit);
    }
    if (req.stopLoss !== undefined && req.stopLoss > 0) {
      payload.stopLoss = String(req.stopLoss);
    }

    const res = await this.signedRequest<{ orderId?: string; orderLinkId?: string }>(
      'POST',
      '/v5/order/create',
      payload
    );

    return {
      orderId: String(res.orderId ?? ''),
      orderLinkId: String(res.orderLinkId ?? ''),
    };
  }

  public async cancelOrder(symbol: string, orderId: string): Promise<{ orderId: string }> {
    const res = await this.signedRequest<{ orderId?: string }>('POST', '/v5/order/cancel', {
      category: 'linear',
      symbol,
      orderId,
    });
    return { orderId: String(res.orderId ?? orderId) };
  }

  public async setTradingStop(params: {
    symbol: string;
    takeProfit?: number | null;
    stopLoss?: number | null;
    positionIdx?: number;
  }): Promise<{ ok: boolean }> {
    const payload: Record<string, string | number | boolean | undefined> = {
      category: 'linear',
      symbol: params.symbol,
      positionIdx: params.positionIdx ?? 0,
      tpslMode: 'Full',
    };
    if (params.takeProfit !== undefined) {
      payload.takeProfit = params.takeProfit === null ? '0' : String(params.takeProfit);
    }
    if (params.stopLoss !== undefined) {
      payload.stopLoss = params.stopLoss === null ? '0' : String(params.stopLoss);
    }

    await this.signedRequest<Record<string, unknown>>(
      'POST',
      '/v5/position/trading-stop',
      payload
    );
    return { ok: true };
  }
}
