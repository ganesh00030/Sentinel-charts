import { Router } from 'express';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type {
  AiChartBotRequest,
  AiChartBotResponse,
  AiTradeAccountOption,
  AiTradeRuleDraft,
  AiTradeSlAnchor,
  AiTradeSmcTrigger,
  BybitInterval,
} from '../../shared/types.ts';
import {
  normalizeBybitIntervalInput,
  resolveAccountChoice,
} from '../trading/aiTradeRulesEngine.ts';

const PRIMARY_GEMINI_MODEL = 'gemini-4-hydrogen';
const FALLBACK_GEMINI_MODEL = 'gemini-3.1-flash-lite';

const DEPRECATED_MODELS = new Set([
  'gemini-1.5-flash',
  'gemini-1.5-pro',
  'gemini-pro',
  'gemini-2.0-flash',
  'gemini-2.0-pro',
  'gemini-2.0-flash-thinking',
]);

export interface ParsedGeminiError {
  httpCode: number | null;
  status: string;
  message: string;
  rawMessage: string;
}

export interface FormattedGeminiError {
  httpStatus: number;
  code: string;
  error: string;
  retryable: boolean;
}

export function resolveGeminiModelChain(preferredModel?: string): string[] {
  const candidates: string[] = [];
  const trimmed = preferredModel?.trim();
  if (trimmed && !DEPRECATED_MODELS.has(trimmed.toLowerCase())) {
    candidates.push(trimmed);
  }
  if (!candidates.includes(PRIMARY_GEMINI_MODEL)) {
    candidates.push(PRIMARY_GEMINI_MODEL);
  }
  if (!candidates.includes(FALLBACK_GEMINI_MODEL)) {
    candidates.push(FALLBACK_GEMINI_MODEL);
  }
  return candidates;
}

export function parseGeminiErrorDetails(err: unknown): ParsedGeminiError {
  const rawMessage =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : 'AI Chart Bot request failed';

  let httpCode: number | null = null;
  let status = '';
  let message = rawMessage.trim();

  if (err && typeof err === 'object') {
    const rec = err as { status?: unknown; code?: unknown };
    if (typeof rec.status === 'number' && Number.isFinite(rec.status)) {
      httpCode = rec.status;
    } else if (typeof rec.code === 'number' && Number.isFinite(rec.code)) {
      httpCode = rec.code;
    }
  }

  // @google/genai ApiError often embeds JSON inside err.message (sometimes prefixed with "[400 ...] ")
  const firstBrace = message.indexOf('{');
  const lastBrace = message.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    try {
      const parsed = JSON.parse(message.slice(firstBrace, lastBrace + 1)) as {
        error?: { code?: number; message?: string; status?: string };
        code?: number;
        message?: string;
        status?: string;
      };
      const inner = parsed.error ?? parsed;
      if (typeof inner.code === 'number' && Number.isFinite(inner.code)) {
        httpCode = inner.code;
      }
      if (typeof inner.status === 'string' && inner.status.trim()) {
        status = inner.status.trim();
      }
      if (typeof inner.message === 'string' && inner.message.trim()) {
        message = inner.message.trim();
      }
    } catch {
      // Fall back to rawMessage if JSON extraction fails
    }
  }

  return {
    httpCode,
    status,
    message: message || 'AI Chart Bot request failed.',
    rawMessage,
  };
}

export function isRetryableGeminiError(parsed: ParsedGeminiError): boolean {
  const lower = parsed.message.toLowerCase();
  if (parsed.httpCode === 503 || parsed.httpCode === 500 || parsed.httpCode === 502 || parsed.httpCode === 504) {
    return true;
  }
  if (parsed.httpCode === 429 || parsed.status === 'UNAVAILABLE' || parsed.status === 'RESOURCE_EXHAUSTED') {
    return true;
  }
  if (
    lower.includes('high demand') ||
    lower.includes('temporarily unavailable') ||
    lower.includes('fetch failed') ||
    lower.includes('etimedout') ||
    lower.includes('econnreset')
  ) {
    return true;
  }
  return false;
}

export function shouldFallbackToNextModel(parsed: ParsedGeminiError): boolean {
  if (isRetryableGeminiError(parsed)) return true;
  if (parsed.httpCode === 404 || parsed.status === 'NOT_FOUND') return true;
  if (parsed.status === 'FAILED_PRECONDITION') return true;
  return false;
}

export function formatGeminiErrorResponse(err: unknown): FormattedGeminiError {
  const parsed = parseGeminiErrorDetails(err);
  const lower = parsed.message.toLowerCase();

  if (
    parsed.status === 'FAILED_PRECONDITION' &&
    (lower.includes('location is not supported') || lower.includes('user location'))
  ) {
    return {
      httpStatus: 400,
      code: 'LOCATION_NOT_SUPPORTED',
      error:
        "AI service isn't available from this server's current region (location not supported). Deploy the backend in a supported region (such as Singapore, Tokyo, or US) or configure GEMINI_API_BASE_URL to route through a supported region.",
      retryable: false,
    };
  }

  if (
    parsed.httpCode === 403 ||
    parsed.status === 'PERMISSION_DENIED' ||
    lower.includes('api key not valid') ||
    lower.includes('api_key_invalid') ||
    lower.includes('insufficient authentication scopes')
  ) {
    return {
      httpStatus: 403,
      code: 'AUTH_ERROR',
      error:
        'AI Chart Bot could not authenticate with the configured API key. Please check your API key in Settings > Secrets.',
      retryable: false,
    };
  }

  if (parsed.httpCode === 429 || parsed.status === 'RESOURCE_EXHAUSTED') {
    return {
      httpStatus: 429,
      code: 'RATE_LIMITED',
      error:
        'AI Chart Bot rate limit or quota was reached. Please wait a moment and try again, or select a billing-enabled API key in Settings > Secrets.',
      retryable: true,
    };
  }

  if (
    parsed.httpCode === 503 ||
    parsed.status === 'UNAVAILABLE' ||
    lower.includes('high demand') ||
    lower.includes('overloaded')
  ) {
    return {
      httpStatus: 503,
      code: 'MODEL_UNAVAILABLE',
      error: 'AI Chart Bot is experiencing temporary high demand. Please retry in a few seconds.',
      retryable: true,
    };
  }

  return {
    httpStatus: 502,
    code: parsed.status || 'UPSTREAM_ERROR',
    error: parsed.message,
    retryable: isRetryableGeminiError(parsed),
  };
}

export function extractJsonPayload(rawText: string): string {
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenced && fenced[1]) {
    return fenced[1].trim();
  }
  return trimmed;
}

export async function runWithModelFallbackAndRetry<T>(
  models: readonly string[],
  invokeModel: (model: string) => Promise<T>,
  options?: {
    maxRetriesPerModel?: number;
    baseDelayMs?: number;
    sleepFn?: (ms: number) => Promise<void>;
  }
): Promise<{ data: T; model: string }> {
  const maxRetries = options?.maxRetriesPerModel ?? 1;
  const baseDelayMs = options?.baseDelayMs ?? 350;
  const sleep =
    options?.sleepFn ??
    ((ms: number) =>
      new Promise<void>((resolve) => {
        setTimeout(resolve, ms);
      }));

  let lastError: unknown;

  for (let mIdx = 0; mIdx < models.length; mIdx += 1) {
    const model = models[mIdx];
    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      try {
        const data = await invokeModel(model);
        return { data, model };
      } catch (err) {
        lastError = err;
        const parsed = parseGeminiErrorDetails(err);
        const retryable = isRetryableGeminiError(parsed);

        if (retryable && attempt < maxRetries) {
          const delayMs = baseDelayMs * Math.pow(2, attempt);
          await sleep(delayMs);
          continue;
        }

        if (mIdx < models.length - 1 && shouldFallbackToNextModel(parsed)) {
          break;
        }

        throw err;
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error('AI Chart Bot request failed.');
}

export function createAiRouter(): Router {
  const router = Router();

  router.post('/chart-bot', async (req, res) => {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      res.status(503).json({
        error:
          'AI Chart Bot is not configured on the server yet. Check your API key in Settings > Secrets.',
      });
      return;
    }

    const body = req.body as Partial<AiChartBotRequest> | undefined;
    const prompt = typeof body?.prompt === 'string' ? body.prompt.trim() : '';
    const symbol = typeof body?.symbol === 'string' ? body.symbol.trim().toUpperCase() : 'BTCUSDT';
    const interval = typeof body?.interval === 'string' ? body.interval : '15';

    if (!prompt || prompt.length > 2000) {
      res.status(400).json({ error: 'Provide a chart bot question or command (1–2000 chars).' });
      return;
    }

    const candles = Array.isArray(body?.recentCandles) ? body.recentCandles.slice(-60) : [];
    const latest = candles[candles.length - 1];
    const compactCandles = candles.slice(-24).map((c) => ({
      t: c.time,
      o: c.open,
      h: c.high,
      l: c.low,
      c: c.close,
      v: Math.round(c.volume * 100) / 100,
    }));

    const customBaseUrl = process.env.GEMINI_API_BASE_URL?.trim();
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        ...(customBaseUrl ? { baseUrl: customBaseUrl } : {}),
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

    const accountOptions: AiTradeAccountOption[] =
      Array.isArray(body?.accountOptions) && body.accountOptions.length > 0
        ? body.accountOptions.map((opt) => ({
            account:
              opt.account === 'bybit_1' || opt.account === 'bybit_2' ? opt.account : 'paper',
            label: typeof opt.label === 'string' && opt.label.trim() ? opt.label.trim() : opt.account,
            connected: Boolean(opt.connected),
          }))
        : [
            { account: 'paper', label: 'Paper', connected: true },
            { account: 'bybit_1', label: 'Bybit 1', connected: false },
            { account: 'bybit_2', label: 'Bybit 2', connected: false },
          ];
    const defaultAccount: 'paper' | 'bybit_1' | 'bybit_2' =
      body?.defaultAccount === 'bybit_1' || body?.defaultAccount === 'bybit_2'
        ? body.defaultAccount
        : 'paper';
    const defaultRiskUsd =
      typeof body?.defaultRiskUsd === 'number' && Number.isFinite(body.defaultRiskUsd) && body.defaultRiskUsd > 0
        ? Number(body.defaultRiskUsd.toFixed(2))
        : 50;

    const systemInstruction = `You are Sentinel AI Chart Bot inside SENTINEL CHARTS, a Bybit V5 Linear Perpetual Futures charting terminal.
You analyze ONLY Bybit Linear Perpetual Futures market structure (SMC: BOS, CHoCH, CISD, Liquidity Sweeps, Order Blocks, Volume Heatmap, Funding Rate, Open Interest), edit chart indicators, write custom JS indicators, and translate conditional trade automation instructions into structured suggestedTradeRules drafts (never executed without explicit trader confirmation).

If the user asks to toggle/edit indicators, populate indicatorPatch with the requested booleans (only include keys you want to change). Available indicatorPatch keys: ema20, ema50, ema200, sma50, vwap, bb, volume, priceHeatmap, rsi, macd, atr, smcEnabled.
If the user asks to create or edit a custom indicator script, populate customScript with { name, sourceCode }.
The custom indicator sandbox runs: new Function('candles', 'ema', 'sma', 'rsi', sourceCode) where candles is [{time, open, high, low, close, volume}] and the script MUST return { name: string, color: string, data: [{time, value}] }.

If the user asks to automate a conditional trade exit or conditional trade entry (mentioning an account like Paper, Bybit 1, Bybit 2, or custom account label, timeframe, candle-close exit, tapping a level then reaching another level, or tapping a level then waiting for Internal/Swing CHoCH, BOS, 1st BOS, CISD, or CISD after Liquidity Sweep), populate suggestedTradeRules:
- Match account against provided accountOptions (map custom labels or "paper"/"bybit 1"/"bybit 2" to account: 'paper' | 'bybit_1' | 'bybit_2'). If user does not specify an account, default to defaultAccount ('${defaultAccount}').
- Map timeframe to Bybit interval codes: '1' (1m), '3' (3m), '5' (5m), '15' (15m), '30' (30m), '60' (1H), '120' (2H), '240' (4H), '360' (6H), '720' (12H), 'D' (1D), 'W' (1W), 'M' (1M). Default to active chart interval if omitted.
- For closing an existing position on a closed candle: kind='conditional_exit', exitCondition='candle_close_below' | 'candle_close_above', exitLevel=<price>.
- For tapping price A then reaching price B to enter Market: kind='conditional_entry', entryMode='price_then_price', tapPrice=<A>, triggerPrice=<B>.
- For tapping price A then waiting for closed-candle SMC structure: kind='conditional_entry', entryMode='price_then_smc', tapPrice=<A>, smcEvent='internal_choch' | 'internal_bos' | 'internal_bos_first' | 'swing_choch' | 'swing_bos' | 'swing_bos_first' | 'cisd' | 'cisd_after_sweep' ("1st BOS" => internal_bos_first or swing_bos_first; "CISD" => cisd; "CISD after sweep/liquidity sweep" => cisd_after_sweep).
- Stop Loss anchor: slAnchor='swing_low' | 'swing_high' | 'internal_swing_low' | 'internal_swing_high' | 'fixed_price' (set fixedSlPrice if fixed). Infer side='Buy' when SL is swing_low/internal_swing_low (or long), and side='Sell' when SL is swing_high/internal_swing_high (or short).
- Risk & R:R: set rrRatio from ratios like 1:2.1 => 2.1 (default 2), and riskUsd from prompt or defaultRiskUsd (${defaultRiskUsd}).

Never output financial guarantees; frame setups as technical market structure analysis.`;

    const contextPayload = {
      symbol,
      interval,
      latestCandle: latest ?? null,
      ticker: body?.ticker ?? null,
      activeIndicators: body?.indicators ?? null,
      smcSummary: body?.smcSummary ?? null,
      accountOptions,
      defaultAccount,
      defaultRiskUsd,
      recentCandles: compactCandles,
    };

    const contents = `Market Context (Bybit Linear Perpetual):\n${JSON.stringify(contextPayload)}\n\nUser Request:\n${prompt}`;

    const responseSchema = {
      type: Type.OBJECT,
      properties: {
        analysis: {
          type: Type.STRING,
          description:
            'Concise, actionable Smart Money Concepts & perpetual futures technical analysis.',
        },
        bias: {
          type: Type.STRING,
          enum: ['Bullish', 'Bearish', 'Neutral'],
        },
        keyLevels: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              label: { type: Type.STRING },
              price: { type: Type.NUMBER },
            },
            required: ['label', 'price'],
          },
        },
        indicatorPatch: {
          type: Type.OBJECT,
          properties: {
            ema20: { type: Type.BOOLEAN },
            ema50: { type: Type.BOOLEAN },
            ema200: { type: Type.BOOLEAN },
            sma50: { type: Type.BOOLEAN },
            vwap: { type: Type.BOOLEAN },
            bb: { type: Type.BOOLEAN },
            volume: { type: Type.BOOLEAN },
            priceHeatmap: { type: Type.BOOLEAN },
            rsi: { type: Type.BOOLEAN },
            macd: { type: Type.BOOLEAN },
            atr: { type: Type.BOOLEAN },
            smcEnabled: { type: Type.BOOLEAN },
          },
        },
        customScript: {
          type: Type.OBJECT,
          properties: {
            name: { type: Type.STRING },
            sourceCode: { type: Type.STRING },
          },
          required: ['name', 'sourceCode'],
        },
        suggestedAlerts: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              conditionType: {
                type: Type.STRING,
                enum: [
                  'price_above',
                  'price_below',
                  'candle_close_above',
                  'candle_close_below',
                ],
              },
              thresholdValue: { type: Type.NUMBER },
              rationale: { type: Type.STRING },
            },
            required: ['conditionType', 'thresholdValue', 'rationale'],
          },
        },
        suggestedTradeRules: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              account: {
                type: Type.STRING,
                enum: ['paper', 'bybit_1', 'bybit_2'],
              },
              accountLabel: { type: Type.STRING },
              symbol: { type: Type.STRING },
              timeframe: {
                type: Type.STRING,
                enum: ['1', '3', '5', '15', '30', '60', '120', '240', '360', '720', 'D', 'W', 'M'],
              },
              kind: {
                type: Type.STRING,
                enum: ['conditional_exit', 'conditional_entry'],
              },
              side: {
                type: Type.STRING,
                enum: ['Buy', 'Sell'],
              },
              entryMode: {
                type: Type.STRING,
                enum: ['price_then_price', 'price_then_smc'],
              },
              exitCondition: {
                type: Type.STRING,
                enum: ['candle_close_below', 'candle_close_above'],
              },
              exitLevel: { type: Type.NUMBER },
              tapPrice: { type: Type.NUMBER },
              triggerPrice: { type: Type.NUMBER },
              smcEvent: {
                type: Type.STRING,
                enum: [
                  'internal_choch',
                  'internal_bos',
                  'internal_bos_first',
                  'swing_choch',
                  'swing_bos',
                  'swing_bos_first',
                  'cisd',
                  'cisd_after_sweep',
                ],
              },
              slAnchor: {
                type: Type.STRING,
                enum: [
                  'fixed_price',
                  'swing_low',
                  'swing_high',
                  'internal_swing_low',
                  'internal_swing_high',
                ],
              },
              fixedSlPrice: { type: Type.NUMBER },
              riskUsd: { type: Type.NUMBER },
              rrRatio: { type: Type.NUMBER },
              rationale: { type: Type.STRING },
            },
            required: ['account', 'symbol', 'timeframe', 'kind', 'riskUsd', 'rationale'],
          },
        },
      },
      required: ['analysis', 'bias', 'keyLevels'],
    };

    const modelChain = resolveGeminiModelChain(process.env.GEMINI_MODEL);

    try {
      const { data: response, model: usedModel } = await runWithModelFallbackAndRetry(
        modelChain,
        async (model) => {
          const isGemini4 = model.startsWith('gemini-4-');
          return ai.models.generateContent({
            model,
            contents,
            config: {
              systemInstruction,
              ...(isGemini4 ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {}),
              responseMimeType: 'application/json',
              responseSchema,
            },
          });
        }
      );

      const rawText = response.text;
      if (!rawText) {
        res.status(502).json({ error: 'Empty response from AI Chart Bot.' });
        return;
      }

      const parsed = JSON.parse(extractJsonPayload(rawText)) as Omit<AiChartBotResponse, 'model'>;
      const fallbackInterval = normalizeBybitIntervalInput(interval, '15') as BybitInterval;
      const validSmcSet = new Set<AiTradeSmcTrigger>([
        'internal_choch',
        'internal_bos',
        'internal_bos_first',
        'swing_choch',
        'swing_bos',
        'swing_bos_first',
        'cisd',
        'cisd_after_sweep',
      ]);
      const validSlSet = new Set<AiTradeSlAnchor>([
        'fixed_price',
        'swing_low',
        'swing_high',
        'internal_swing_low',
        'internal_swing_high',
      ]);

      const normalizedTradeRules: AiTradeRuleDraft[] | undefined = Array.isArray(
        parsed.suggestedTradeRules
      )
        ? parsed.suggestedTradeRules
            .map((raw): AiTradeRuleDraft | null => {
              if (!raw || typeof raw !== 'object') return null;
              const explicitAccount =
                raw.account === 'paper' || raw.account === 'bybit_1' || raw.account === 'bybit_2'
                  ? raw.account
                  : typeof raw.accountLabel === 'string' && raw.accountLabel.trim()
                    ? raw.accountLabel.trim()
                    : undefined;
              const acctOpt = resolveAccountChoice(
                explicitAccount,
                accountOptions,
                defaultAccount
              );
              const ruleSymbol =
                typeof raw.symbol === 'string' && /^[A-Z0-9]{2,20}$/.test(raw.symbol.trim().toUpperCase())
                  ? raw.symbol.trim().toUpperCase()
                  : symbol;
              const ruleTf = normalizeBybitIntervalInput(raw.timeframe, fallbackInterval);
              const kind = raw.kind === 'conditional_exit' ? 'conditional_exit' : 'conditional_entry';
              const parsedRisk = Number(raw.riskUsd);
              const riskUsd =
                Number.isFinite(parsedRisk) && parsedRisk > 0
                  ? Number(parsedRisk.toFixed(2))
                  : defaultRiskUsd;
              const rationale =
                typeof raw.rationale === 'string' && raw.rationale.trim()
                  ? raw.rationale.trim()
                  : 'AI Conditional Trade Rule';

              if (kind === 'conditional_exit') {
                const exitLevel = Number(raw.exitLevel);
                if (!Number.isFinite(exitLevel) || exitLevel <= 0) return null;
                return {
                  account: acctOpt.account,
                  accountLabel: acctOpt.label,
                  symbol: ruleSymbol,
                  timeframe: ruleTf,
                  kind: 'conditional_exit',
                  side: raw.side === 'Buy' || raw.side === 'Sell' ? raw.side : null,
                  exitCondition:
                    raw.exitCondition === 'candle_close_above'
                      ? 'candle_close_above'
                      : 'candle_close_below',
                  exitLevel,
                  riskUsd,
                  rationale,
                };
              }

              const tapPrice = Number(raw.tapPrice);
              if (!Number.isFinite(tapPrice) || tapPrice <= 0) return null;
              const parsedTrigger = Number(raw.triggerPrice);
              const hasValidSmcEvent = validSmcSet.has(raw.smcEvent as AiTradeSmcTrigger);
              const entryMode =
                raw.entryMode === 'price_then_smc' ||
                (hasValidSmcEvent && (!Number.isFinite(parsedTrigger) || parsedTrigger <= 0))
                  ? 'price_then_smc'
                  : 'price_then_price';
              const slAnchor = validSlSet.has(raw.slAnchor as AiTradeSlAnchor)
                ? (raw.slAnchor as AiTradeSlAnchor)
                : entryMode === 'price_then_smc'
                  ? 'internal_swing_low'
                  : 'swing_low';
              const inferredSide: 'Buy' | 'Sell' =
                raw.side === 'Sell' || raw.side === 'Buy'
                  ? raw.side
                  : slAnchor === 'swing_high' || slAnchor === 'internal_swing_high'
                    ? 'Sell'
                    : 'Buy';
              const parsedRr = Number(raw.rrRatio);
              const parsedFixedSl = Number(raw.fixedSlPrice);

              return {
                account: acctOpt.account,
                accountLabel: acctOpt.label,
                symbol: ruleSymbol,
                timeframe: ruleTf,
                kind: 'conditional_entry',
                side: inferredSide,
                entryMode,
                tapPrice,
                triggerPrice:
                  entryMode === 'price_then_price' && Number.isFinite(parsedTrigger) && parsedTrigger > 0
                    ? parsedTrigger
                    : null,
                smcEvent:
                  entryMode === 'price_then_smc'
                    ? hasValidSmcEvent
                      ? (raw.smcEvent as AiTradeSmcTrigger)
                      : 'internal_choch'
                    : null,
                slAnchor,
                fixedSlPrice:
                  slAnchor === 'fixed_price' && Number.isFinite(parsedFixedSl) && parsedFixedSl > 0
                    ? parsedFixedSl
                    : null,
                riskUsd,
                rrRatio:
                  Number.isFinite(parsedRr) && parsedRr > 0
                    ? Number(parsedRr.toFixed(3))
                    : 2,
                rationale,
              };
            })
            .filter((item): item is AiTradeRuleDraft => Boolean(item))
        : undefined;

      const result: AiChartBotResponse = {
        analysis: String(parsed.analysis ?? ''),
        bias:
          parsed.bias === 'Bullish' || parsed.bias === 'Bearish' ? parsed.bias : 'Neutral',
        keyLevels: Array.isArray(parsed.keyLevels)
          ? parsed.keyLevels.filter(
              (l) => typeof l?.label === 'string' && Number.isFinite(Number(l?.price))
            )
          : [],
        indicatorPatch: parsed.indicatorPatch,
        customScript:
          parsed.customScript?.name && parsed.customScript?.sourceCode
            ? parsed.customScript
            : undefined,
        suggestedAlerts: Array.isArray(parsed.suggestedAlerts)
          ? parsed.suggestedAlerts.filter(
              (a) => Number.isFinite(Number(a?.thresholdValue)) && Number(a.thresholdValue) > 0
            )
          : undefined,
        ...(normalizedTradeRules && normalizedTradeRules.length > 0
          ? { suggestedTradeRules: normalizedTradeRules }
          : {}),
        model: usedModel,
      };

      res.json(result);
    } catch (err) {
      const formatted = formatGeminiErrorResponse(err);
      res.status(formatted.httpStatus).json({
        error: formatted.error,
        code: formatted.code,
        retryable: formatted.retryable,
      });
    }
  });

  return router;
}
