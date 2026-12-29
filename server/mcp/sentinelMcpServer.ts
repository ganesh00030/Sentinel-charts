import { GoogleGenAI } from '@google/genai';
import type {
  DeskAiAgentResponse,
  DeskAiToolTrace,
  DeskFilterField,
  DeskFilterOperator,
} from '../../shared/deskTypes.ts';
import type { DeskStore } from '../db/deskStore.ts';
import type { MultiVenueMarketService } from '../market/multiVenueData.ts';
import {
  evaluateStopVsLiquidationGate,
  testCandidateFilter,
} from '../trading/deskRiskEngine.ts';

export interface SentinelMcpContext {
  userId: string;
  deskStore: DeskStore;
  multiVenue: MultiVenueMarketService;
  getOpenPositionsCount: (userId: string) => number;
}

export interface McpToolDefinition {
  type: 'function';
  name: string;
  description: string;
  parameters: {
    type: 'object';
    properties: Record<string, Record<string, unknown>>;
    required?: string[];
  };
}

export const SENTINEL_MCP_TOOLS: McpToolDefinition[] = [
  {
    type: 'function',
    name: 'get_desk_status',
    description:
      'Returns the trader desk rules, emergency mode (active/stop/flat/kill), macro blackout countdown, losing-streak throttle state, rule changes this week, and shadow comparison stats.',
    parameters: { type: 'object', properties: {} },
  },
  {
    type: 'function',
    name: 'get_morning_brief',
    description:
      'Generates the live 10-line Morning Brief from the SQLite database: mode, 24h PnL/R, red trades first, open positions count, top blocked reasons, counterfactuals, and today macro windows.',
    parameters: { type: 'object', properties: {} },
  },
  {
    type: 'function',
    name: 'get_weekly_tear_sheet',
    description:
      'Computes a QuantStats-style performance tear sheet over the trade journal (win rate, profit factor, expectancy R, max drawdown, worst streak, fee/funding drag, R histogram).',
    parameters: {
      type: 'object',
      properties: {
        periodDays: {
          type: 'integer',
          description: 'Lookback window in days (default 30, min 1, max 365).',
        },
      },
    },
  },
  {
    type: 'function',
    name: 'calculate_position_and_liq_gate',
    description:
      'Checks whether a stop loss sits safely before estimated isolated perpetual liquidation price and computes risk-first position size and recommended safe max leverage.',
    parameters: {
      type: 'object',
      properties: {
        side: { type: 'string', enum: ['Buy', 'Sell'], description: 'Order direction.' },
        entryPrice: { type: 'number', description: 'Planned entry price (> 0).' },
        stopLoss: { type: 'number', description: 'Protective stop loss price (> 0).' },
        leverage: { type: 'number', description: 'Intended leverage (e.g. 10).' },
        accountBalanceUsd: { type: 'number', description: 'Optional account balance in USD.' },
        riskPct: { type: 'number', description: 'Optional risk % per trade (e.g. 1).' },
      },
      required: ['side', 'entryPrice', 'stopLoss', 'leverage'],
    },
  },
  {
    type: 'function',
    name: 'get_multi_venue_funding_oi',
    description:
      'Fetches live public perpetual funding rates and Open Interest across Bybit, OKX, and Binance for a symbol, plus crowding signal and FLUSH regime check.',
    parameters: {
      type: 'object',
      properties: {
        symbol: { type: 'string', description: 'Perpetual symbol like BTCUSDT, ETHUSDT, SOLUSDT.' },
      },
      required: ['symbol'],
    },
  },
  {
    type: 'function',
    name: 'get_market_mood',
    description: 'Fetches the live Crypto Fear & Greed Index mood value and classification.',
    parameters: { type: 'object', properties: {} },
  },
  {
    type: 'function',
    name: 'list_blocked_signals',
    description:
      'Lists recent setups blocked by risk brakes, macro blackouts, cooldowns, or liquidation gates along with their counterfactual outcomes.',
    parameters: {
      type: 'object',
      properties: {
        limit: { type: 'integer', description: 'Max records to return (default 20, max 100).' },
      },
    },
  },
  {
    type: 'function',
    name: 'test_candidate_filter',
    description:
      'Backtests a proposed rule filter against the logged trade journal, reporting trades blocked, winners cut %, R saved vs R lost, and add_it/skip verdict.',
    parameters: {
      type: 'object',
      properties: {
        field: {
          type: 'string',
          enum: [
            'fundingRate',
            'rsi',
            'absSlippageBps',
            'leverage',
            'riskPct',
            'session',
            'side',
            'timeframe',
            'mtfBiasAligned',
          ],
        },
        operator: { type: 'string', enum: ['>', '>=', '<', '<=', '==', '!='] },
        value: {
          type: 'string',
          description: 'Threshold value (numeric strings are parsed as numbers; true/false as booleans).',
        },
      },
      required: ['field', 'operator', 'value'],
    },
  },
  {
    type: 'function',
    name: 'get_macro_calendar',
    description: 'Returns configured CPI, NFP, and FOMC macro release blackout windows (UTC).',
    parameters: { type: 'object', properties: {} },
  },
];

function parseFilterValue(raw: unknown): string | number | boolean {
  if (typeof raw === 'number' || typeof raw === 'boolean') return raw;
  const s = String(raw ?? '').trim();
  if (s.toLowerCase() === 'true') return true;
  if (s.toLowerCase() === 'false') return false;
  const n = Number(s);
  if (s !== '' && Number.isFinite(n)) return n;
  return s;
}

export async function executeSentinelMcpTool(
  name: string,
  args: Record<string, unknown>,
  ctx: SentinelMcpContext
): Promise<unknown> {
  switch (name) {
    case 'get_desk_status': {
      const snap = ctx.deskStore.getStatusSnapshot(
        ctx.userId,
        ctx.getOpenPositionsCount(ctx.userId)
      );
      return {
        rules: snap.rules,
        macroStatus: snap.macroStatus,
        losingStreak: snap.losingStreak,
        ruleChangesThisWeek: snap.ruleChangesThisWeek,
        shadow: snap.shadow,
        openPositionsCount: ctx.getOpenPositionsCount(ctx.userId),
      };
    }
    case 'get_morning_brief': {
      const snap = ctx.deskStore.getStatusSnapshot(
        ctx.userId,
        ctx.getOpenPositionsCount(ctx.userId)
      );
      return snap.morningBrief;
    }
    case 'get_weekly_tear_sheet': {
      const days = Math.max(1, Math.min(365, Number(args.periodDays) || 30));
      const { computeWeeklyTearSheet } = await import('../trading/deskRiskEngine.ts');
      return computeWeeklyTearSheet(
        ctx.deskStore.listJournal(ctx.userId, 500),
        ctx.deskStore.listBlockedSignals(ctx.userId, 500),
        days
      );
    }
    case 'calculate_position_and_liq_gate': {
      const rules = ctx.deskStore.getRules(ctx.userId);
      return evaluateStopVsLiquidationGate({
        side: args.side === 'Sell' ? 'Sell' : 'Buy',
        entryPrice: Number(args.entryPrice),
        stopLoss: Number(args.stopLoss),
        leverage: Number(args.leverage),
        accountBalanceUsd:
          args.accountBalanceUsd !== undefined ? Number(args.accountBalanceUsd) : undefined,
        riskPct: args.riskPct !== undefined ? Number(args.riskPct) : rules.riskPerTradePct,
        safetyBufferPct: rules.liqSafetyBufferPct,
      });
    }
    case 'get_multi_venue_funding_oi': {
      const rules = ctx.deskStore.getRules(ctx.userId);
      const symbol = typeof args.symbol === 'string' && args.symbol.trim() ? args.symbol : 'BTCUSDT';
      return ctx.multiVenue.getSymbolSnapshot(symbol, {
        oiDropThresholdPct: rules.flushOiDropThresholdPct,
        priceMoveThresholdPct: rules.flushPriceMoveThresholdPct,
        freezeMinutes: rules.flushFreezeMinutes,
      });
    }
    case 'get_market_mood': {
      return ctx.multiVenue.getMarketMood();
    }
    case 'list_blocked_signals': {
      const limit = Math.max(1, Math.min(100, Number(args.limit) || 20));
      return ctx.deskStore.listBlockedSignals(ctx.userId, limit);
    }
    case 'test_candidate_filter': {
      const field = String(args.field ?? 'fundingRate') as DeskFilterField;
      const operator = String(args.operator ?? '>') as DeskFilterOperator;
      const value = parseFilterValue(args.value);
      return testCandidateFilter(ctx.deskStore.listJournal(ctx.userId, 500), {
        field,
        operator,
        value,
      });
    }
    case 'get_macro_calendar': {
      const snap = ctx.deskStore.getStatusSnapshot(
        ctx.userId,
        ctx.getOpenPositionsCount(ctx.userId)
      );
      return {
        macroBlackoutEnabled: snap.rules.macroBlackoutEnabled,
        macroStatus: snap.macroStatus,
        events: snap.rules.macroEvents,
      };
    }
    default:
      throw new Error(`Unknown MCP tool: ${name}`);
  }
}

export async function handleMcpJsonRpc(
  body: unknown,
  ctx: SentinelMcpContext
): Promise<Record<string, unknown>> {
  const req = (body && typeof body === 'object' ? body : {}) as {
    jsonrpc?: string;
    id?: string | number | null;
    method?: string;
    params?: Record<string, unknown>;
  };
  const id = req.id ?? null;
  const method = req.method ?? '';

  if (method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2025-03-26',
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'sentinel-charts-mcp', version: '1.0.0' },
      },
    };
  }

  if (method === 'notifications/initialized') {
    return { jsonrpc: '2.0', id, result: {} };
  }

  if (method === 'ping') {
    return { jsonrpc: '2.0', id, result: {} };
  }

  if (method === 'tools/list') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        tools: SENTINEL_MCP_TOOLS.map((t) => ({
          name: t.name,
          description: t.description,
          inputSchema: t.parameters,
        })),
      },
    };
  }

  if (method === 'tools/call') {
    const toolName = String(req.params?.name ?? '');
    const toolArgs =
      req.params?.arguments && typeof req.params.arguments === 'object'
        ? (req.params.arguments as Record<string, unknown>)
        : {};
    try {
      const output = await executeSentinelMcpTool(toolName, toolArgs, ctx);
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(output, null, 2) }],
          isError: false,
        },
      };
    } catch (err) {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [
            {
              type: 'text',
              text: err instanceof Error ? err.message : 'Tool execution failed',
            },
          ],
          isError: true,
        },
      };
    }
  }

  return {
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: `Method not found: ${method}` },
  };
}

const DESK_AGENT_MODEL = 'gemini-helium';

function summarizeToolOutput(tool: string, out: unknown): string {
  if (!out || typeof out !== 'object') return 'ok';
  const rec = out as Record<string, unknown>;
  if (tool === 'calculate_position_and_liq_gate') {
    return rec.allowed ? `SAFE · max ${rec.recommendedMaxLeverage}x` : `BLOCKED · <= ${rec.recommendedMaxLeverage}x`;
  }
  if (tool === 'get_multi_venue_funding_oi') {
    const venues = Array.isArray(rec.venues) ? rec.venues.filter((v) => (v as Record<string, unknown>)?.available).length : 0;
    return `${rec.symbol} · ${venues}/3 venues · ${rec.flushRegime}`;
  }
  if (tool === 'test_candidate_filter') {
    return String(rec.verdict ?? 'done').toUpperCase();
  }
  if (tool === 'get_market_mood') {
    return `F&G ${rec.fearGreedValue ?? '—'} (${rec.fearGreedLabel ?? 'n/a'})`;
  }
  if (tool === 'get_weekly_tear_sheet') {
    return `${rec.totalTrades ?? 0} trades · ${rec.winRatePct ?? 0}% WR`;
  }
  if (tool === 'get_morning_brief') {
    return `${Array.isArray(rec.lines) ? rec.lines.length : 0} lines`;
  }
  return 'ok';
}

export async function runGoogleAiDeskAgent(input: {
  prompt: string;
  useGoogleSearch?: boolean;
  ctx: SentinelMcpContext;
}): Promise<DeskAiAgentResponse> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: { 'User-Agent': 'aistudio-build' },
      ...(process.env.GEMINI_API_BASE_URL?.trim()
        ? { baseUrl: process.env.GEMINI_API_BASE_URL.trim() }
        : {}),
    },
  });

  const tools = input.useGoogleSearch
    ? ([{ type: 'google_search' as const }, ...SENTINEL_MCP_TOOLS] as Array<
        McpToolDefinition | { type: 'google_search' }
      >)
    : SENTINEL_MCP_TOOLS;

  const systemInstruction =
    'You are the Sentinel Charts Desk Operator powered by Google AI and connected to read-only MCP desk tools. ' +
    'Always call the relevant tools to fetch real numbers before answering—never invent prices, PnL, funding rates, or trade history. ' +
    'Tag verified tool values concisely (e.g. [SEEN]). Keep answers tight, trader-friendly, and risk-first. ' +
    'Never recommend loosening risk rules or trading without a stop loss.';

  const toolTrace: DeskAiToolTrace[] = [];
  const citations: Array<{ url: string; title?: string }> = [];

  // Stateless multi-turn loop with store: false (replays full step history so no user prompts persist server-side)
  const history: Array<Record<string, unknown>> = [
    { type: 'user_input', content: [{ type: 'text', text: input.prompt }] },
  ];

  let finalText = '';
  const maxRounds = 4;

  for (let round = 0; round < maxRounds; round += 1) {
    const interaction = await ai.interactions.create({
      model: DESK_AGENT_MODEL,
      input: history as never,
      system_instruction: systemInstruction,
      tools: tools as never,
      store: false,
    });

    const steps = (interaction.steps ?? []) as Array<Record<string, unknown>>;
    for (const step of steps) {
      if (step.type === 'model_output' && Array.isArray(step.content)) {
        for (const block of step.content as Array<Record<string, unknown>>) {
          if (block.type === 'text' && Array.isArray(block.annotations)) {
            for (const ann of block.annotations as Array<Record<string, unknown>>) {
              if (ann.type === 'url_citation' && typeof ann.url === 'string') {
                citations.push({
                  url: ann.url,
                  title: typeof ann.title === 'string' ? ann.title : undefined,
                });
              }
            }
          }
        }
      }
    }

    const functionCalls = steps.filter((s) => s.type === 'function_call');
    if (functionCalls.length === 0) {
      finalText = interaction.output_text?.trim() || 'No text response returned by Google AI.';
      break;
    }

    history.push(...steps);

    const resultSteps = await Promise.all(
      functionCalls.map(async (call) => {
        const toolName = String(call.name ?? '');
        const toolArgs =
          call.arguments && typeof call.arguments === 'object'
            ? (call.arguments as Record<string, unknown>)
            : {};
        try {
          const output = await executeSentinelMcpTool(toolName, toolArgs, input.ctx);
          toolTrace.push({
            tool: toolName,
            args: toolArgs,
            ok: true,
            summary: summarizeToolOutput(toolName, output),
          });
          return {
            type: 'function_result' as const,
            call_id: String(call.id ?? ''),
            name: toolName,
            result: JSON.stringify(output),
          };
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Tool error';
          toolTrace.push({ tool: toolName, args: toolArgs, ok: false, summary: msg });
          return {
            type: 'function_result' as const,
            call_id: String(call.id ?? ''),
            name: toolName,
            result: JSON.stringify({ error: msg }),
          };
        }
      })
    );

    history.push(...resultSteps);
    if (round === maxRounds - 1) {
      finalText = interaction.output_text?.trim() || 'Completed tool calls; please re-run for summary.';
    }
  }

  // Deduplicate citation URLs
  const seenUrls = new Set<string>();
  const uniqueCitations = citations.filter((c) => {
    if (seenUrls.has(c.url)) return false;
    seenUrls.add(c.url);
    return true;
  });

  return {
    answer: finalText,
    model: DESK_AGENT_MODEL,
    toolTrace,
    citations: uniqueCitations.slice(0, 8),
    timestamp: new Date().toISOString(),
  };
}
