import express, { Router } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { z } from 'zod';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type { AiChartBotResponse } from '../../shared/types.ts';
import type { AppDatabase } from '../db/database.ts';
import { createAuthMiddleware, type AuthenticatedRequest } from '../auth/authService.ts';

const ALLOWED_INDICATOR_PATCH_KEYS = [
  'ema20',
  'ema50',
  'ema200',
  'sma50',
  'vwap',
  'bb',
  'volume',
  'rsi',
  'macd',
  'atr',
  'smcEnabled',
] as const;

const ALLOWED_ALERT_CONDITIONS = new Set([
  'price_above',
  'price_below',
  'candle_close_above',
  'candle_close_below',
]);

const CandleSchema = z.object({
  time: z.number().finite(),
  open: z.number().finite(),
  high: z.number().finite(),
  low: z.number().finite(),
  close: z.number().finite(),
  volume: z.number().finite().nonnegative(),
});

const AiChartBotBodySchema = z.object({
  prompt: z.string().trim().min(1).max(2000),
  symbol: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^(CRYPTOCAP:USDT\.D|[A-Z0-9]{2,20})$/)
    .default('BTCUSDT'),
  interval: z
    .enum(['1', '3', '5', '15', '30', '60', '120', '240', '360', '720', 'D', 'W', 'M'])
    .default('15'),
  recentCandles: z.array(CandleSchema).max(200).default([]),
  ticker: z
    .record(z.string(), z.union([z.string().max(64), z.number().finite(), z.null()]))
    .optional(),
  indicators: z.record(z.string(), z.unknown()).optional(),
  smcSummary: z
    .unknown()
    .refine((v) => {
      try {
        return JSON.stringify(v ?? null).length < 4000;
      } catch {
        return false;
      }
    }, 'smcSummary too large')
    .optional(),
});

const PRIMARY_GEMINI_MODEL = 'gemini-4-helium';
const FALLBACK_GEMINI_MODEL = 'gemini-4-hydrogen';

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
    error: 'AI request failed.',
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

export function createAiRouter(db: AppDatabase): Router {
  const router = Router();
  router.use(createAuthMiddleware(db));
  const dailyLimitRaw = Number(process.env.AI_PER_DAY);
  const dailyLimit = Number.isFinite(dailyLimitRaw) && dailyLimitRaw > 0 ? Math.floor(dailyLimitRaw) : 100;
  const aiRateLimitKey = (req: express.Request): string =>
    (req as AuthenticatedRequest).user?.id ?? ipKeyGenerator(req.ip ?? '');
  router.use(
    rateLimit({
      windowMs: 60_000,
      limit: 10,
      standardHeaders: true,
      legacyHeaders: false,
      keyGenerator: aiRateLimitKey,
    })
  );
  router.use(
    rateLimit({
      windowMs: 24 * 60 * 60_000,
      limit: dailyLimit,
      standardHeaders: true,
      legacyHeaders: false,
      keyGenerator: aiRateLimitKey,
      message: { error: 'Daily AI analysis limit reached. Please try again tomorrow.' },
    })
  );
  router.use(express.json({ limit: '64kb' }));

  router.get('/status', (_req, res) => {
    res.json({
      configured: Boolean(process.env.GEMINI_API_KEY?.trim()),
    });
  });

  router.post('/chart-bot', async (req, res) => {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      res.status(503).json({
        error:
          'AI Chart Bot is not configured on the server yet. Check your API key in Settings > Secrets.',
      });
      return;
    }

    const parsedBody = AiChartBotBodySchema.safeParse(req.body);
    if (!parsedBody.success) {
      res.status(400).json({ error: 'Invalid chart bot request.' });
      return;
    }

    const { prompt, symbol, interval, recentCandles, ticker, indicators, smcSummary } =
      parsedBody.data;

    const candles = recentCandles.slice(-60);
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
        timeout: 20_000,
        ...(customBaseUrl ? { baseUrl: customBaseUrl } : {}),
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

    const systemInstruction = `You are Sentinel AI Chart Bot inside SENTINEL CHARTS, a Bybit V5 Linear Perpetual Futures charting terminal.
You analyze ONLY Bybit Linear Perpetual Futures market structure (SMC: BOS, CHoCH, CISD, Liquidity Sweeps, Order Blocks, Funding Rate, Open Interest), edit chart indicators, write custom JS indicators, and suggest price/candle-close alerts.

If the user asks to toggle/edit indicators, populate indicatorPatch with the requested booleans (only include keys you want to change). Available indicatorPatch keys: ema20, ema50, ema200, sma50, vwap, bb, volume, rsi, macd, atr, smcEnabled.
If the user asks to create or edit a custom indicator script, populate customScript with { name, sourceCode }.
The custom indicator sandbox runs: new Function('candles', 'ema', 'sma', 'rsi', sourceCode) where candles is [{time, open, high, low, close, volume}] and the script MUST return { name: string, color: string, data: [{time, value}] }.

Never output financial guarantees; frame setups as technical market structure analysis.`;

    const sanitizedIndicators = indicators
      ? Object.fromEntries(
          Object.entries(indicators).filter(([, v]) => typeof v === 'boolean')
        )
      : null;

    const contextPayload = {
      symbol,
      interval,
      latestCandle: latest ?? null,
      ticker: ticker ?? null,
      activeIndicators: sanitizedIndicators,
      smcSummary: smcSummary ?? null,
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

      const sanitizedPatch =
        parsed.indicatorPatch && typeof parsed.indicatorPatch === 'object'
          ? Object.fromEntries(
              ALLOWED_INDICATOR_PATCH_KEYS.filter(
                (k) => typeof (parsed.indicatorPatch as Record<string, unknown>)[k] === 'boolean'
              ).map((k) => [k, (parsed.indicatorPatch as Record<string, boolean>)[k]])
            )
          : undefined;

      const rawScript = parsed.customScript;
      const sanitizedScript =
        rawScript &&
        typeof rawScript.name === 'string' &&
        rawScript.name.trim().length > 0 &&
        rawScript.name.trim().length <= 60 &&
        typeof rawScript.sourceCode === 'string' &&
        rawScript.sourceCode.trim().length > 0 &&
        rawScript.sourceCode.length <= 20_000
          ? { name: rawScript.name.trim(), sourceCode: rawScript.sourceCode }
          : undefined;

      const result: AiChartBotResponse = {
        analysis: String(parsed.analysis ?? '').slice(0, 8_000),
        bias:
          parsed.bias === 'Bullish' || parsed.bias === 'Bearish' ? parsed.bias : 'Neutral',
        keyLevels: Array.isArray(parsed.keyLevels)
          ? parsed.keyLevels
              .filter(
                (l) => typeof l?.label === 'string' && Number.isFinite(Number(l?.price))
              )
              .slice(0, 20)
          : [],
        indicatorPatch:
          sanitizedPatch && Object.keys(sanitizedPatch).length > 0 ? sanitizedPatch : undefined,
        customScript: sanitizedScript,
        suggestedAlerts: Array.isArray(parsed.suggestedAlerts)
          ? parsed.suggestedAlerts
              .filter(
                (a) =>
                  a &&
                  typeof a.conditionType === 'string' &&
                  ALLOWED_ALERT_CONDITIONS.has(a.conditionType) &&
                  Number.isFinite(Number(a.thresholdValue)) &&
                  Number(a.thresholdValue) > 0
              )
              .slice(0, 10)
          : undefined,
        model: usedModel,
      };

      res.json(result);
    } catch (err) {
      console.error('[AI Chart Bot] Request error:', err);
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
