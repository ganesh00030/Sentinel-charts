import { Router } from 'express';
import { GoogleGenAI, Type } from '@google/genai';
import type { AiChartBotRequest, AiChartBotResponse } from '../../shared/types.ts';

const GEMINI_MODEL = 'gemini-4-hydrogen';

export function createAiRouter(): Router {
  const router = Router();

  router.post('/chart-bot', async (req, res) => {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      res.status(503).json({
        error:
          'AI Chart Bot is not configured on the server yet. Set GEMINI_API_KEY in server environment secrets.',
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

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

    const systemInstruction = `You are Sentinel AI Chart Bot inside SENTINEL CHARTS, a Bybit V5 Linear Perpetual Futures charting terminal.
You analyze ONLY Bybit Linear Perpetual Futures market structure (SMC: BOS, CHoCH, Order Blocks, Liquidity Sweeps, Volume Heatmap, Funding Rate, Open Interest), edit chart indicators, and write custom JS indicators.

If the user asks to toggle/edit indicators, populate indicatorPatch with the requested booleans (only include keys you want to change). Available indicatorPatch keys: ema20, ema50, ema200, sma50, vwap, bb, volume, priceHeatmap, rsi, macd, atr, smcEnabled.
If the user asks to create or edit a custom indicator script, populate customScript with { name, sourceCode }.
The custom indicator sandbox runs: new Function('candles', 'ema', 'sma', 'rsi', sourceCode) where candles is [{time, open, high, low, close, volume}] and the script MUST return { name: string, color: string, data: [{time, value}] }.
Never output financial guarantees; frame setups as technical market structure analysis.`;

    const contextPayload = {
      symbol,
      interval,
      latestCandle: latest ?? null,
      ticker: body?.ticker ?? null,
      activeIndicators: body?.indicators ?? null,
      smcSummary: body?.smcSummary ?? null,
      recentCandles: compactCandles,
    };

    try {
      const response = await ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: `Market Context (Bybit Linear Perpetual):\n${JSON.stringify(contextPayload)}\n\nUser Request:\n${prompt}`,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: {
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
            },
            required: ['analysis', 'bias', 'keyLevels'],
          },
        },
      });

      const rawText = response.text;
      if (!rawText) {
        res.status(502).json({ error: 'Empty response from AI Chart Bot model.' });
        return;
      }

      const parsed = JSON.parse(rawText) as Omit<AiChartBotResponse, 'model'>;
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
        model: GEMINI_MODEL,
      };

      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'AI Chart Bot request failed';
      res.status(502).json({ error: message });
    }
  });

  return router;
}
