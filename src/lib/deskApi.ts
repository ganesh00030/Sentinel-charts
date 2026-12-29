import { getAccessToken } from './api';
import { resolveApiUrl } from './nativeBridge';
import type {
  DeskAiAgentResponse,
  DeskBlockedSignalRecord,
  DeskCounterfactualOutcome,
  DeskEmergencyActionResult,
  DeskEmergencyMode,
  DeskFilterRule,
  DeskFilterTestResult,
  DeskMcpTokenMeta,
  DeskRulesConfig,
  DeskShadowComparison,
  DeskStatusSnapshot,
  DeskTradeGrade,
  DeskTradeJournalEntry,
  MarketMoodSnapshot,
  MultiVenueSymbolSnapshot,
  StopVsLiqCheckInput,
  StopVsLiqCheckResult,
} from '../../shared/deskTypes';

async function deskFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const token = getAccessToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init?.headers as Record<string, string> | undefined) ?? {}),
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(resolveApiUrl(`/api/desk${path}`), {
    ...init,
    credentials: 'include',
    headers,
  });
  const text = await res.text();
  let json: unknown = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { error: text || `Request failed (${res.status})` };
  }
  if (!res.ok) {
    const rec = json as { error?: string; violations?: string[] };
    const extra = Array.isArray(rec.violations) && rec.violations.length > 0
      ? ` (${rec.violations.join('; ')})`
      : '';
    throw new Error(`${rec.error ?? `HTTP ${res.status}`}${extra}`);
  }
  return json as T;
}

export const deskApi = {
  getStatus: () => deskFetch<DeskStatusSnapshot>('/status'),
  updateRules: (patch: Partial<DeskRulesConfig> & { overrideReason?: string; summary?: string }) =>
    deskFetch<{ rules: DeskRulesConfig; violations: string[] }>('/rules', {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),
  triggerEmergency: (mode: DeskEmergencyMode, reason?: string) =>
    deskFetch<DeskEmergencyActionResult>('/emergency', {
      method: 'POST',
      body: JSON.stringify({ mode, reason }),
    }),
  resetLosingStreak: () => deskFetch<{ ok: boolean }>('/streak/reset', { method: 'POST' }),
  checkLiqGate: (input: StopVsLiqCheckInput) =>
    deskFetch<StopVsLiqCheckResult>('/liq-gate', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  addJournalEntry: (entry: Partial<DeskTradeJournalEntry> & { symbol: string }) =>
    deskFetch<{ entry: DeskTradeJournalEntry }>('/journal', {
      method: 'POST',
      body: JSON.stringify(entry),
    }),
  gradeJournalEntry: (id: string, grade: DeskTradeGrade | null, notes?: string) =>
    deskFetch<{ entry: DeskTradeJournalEntry }>(`/journal/${encodeURIComponent(id)}/grade`, {
      method: 'PATCH',
      body: JSON.stringify({ grade, notes }),
    }),
  addBlockedSignal: (signal: {
    symbol: string;
    side: 'Buy' | 'Sell';
    timeframe: string;
    reasonCode: string;
    reasonDetail: string;
    entryPrice?: number | null;
    stopLoss?: number | null;
    takeProfit?: number | null;
  }) =>
    deskFetch<{ signal: DeskBlockedSignalRecord }>('/blocked', {
      method: 'POST',
      body: JSON.stringify(signal),
    }),
  resolveBlockedSignal: (id: string, outcome: DeskCounterfactualOutcome, counterfactualR: number | null) =>
    deskFetch<{ signal: DeskBlockedSignalRecord }>(`/blocked/${encodeURIComponent(id)}/resolve`, {
      method: 'PATCH',
      body: JSON.stringify({ outcome, counterfactualR }),
    }),
  updateShadow: (payload: {
    enabled: boolean;
    candidateLabel: string;
    candidateConfigJson?: string;
    resetTimer?: boolean;
  }) =>
    deskFetch<{ shadow: DeskShadowComparison }>('/shadow', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  promoteShadow: () =>
    deskFetch<{ ok: boolean; promotedLabel: string; shadow: DeskShadowComparison }>(
      '/shadow/promote',
      { method: 'POST' }
    ),
  testFilter: (rule: DeskFilterRule) =>
    deskFetch<DeskFilterTestResult>('/filter-test', {
      method: 'POST',
      body: JSON.stringify(rule),
    }),
  sendMorningBriefTelegram: () =>
    deskFetch<{ ok: boolean; topicId: number | null }>('/brief/telegram', { method: 'POST' }),
  getMultiVenue: (symbol: string, force = false) =>
    deskFetch<MultiVenueSymbolSnapshot>(
      `/multi-venue/${encodeURIComponent(symbol)}${force ? '?force=1' : ''}`
    ),
  getMood: (force = false) => deskFetch<MarketMoodSnapshot>(`/mood${force ? '?force=1' : ''}`),
  createMcpToken: (label: string) =>
    deskFetch<{ meta: DeskMcpTokenMeta; rawToken: string }>('/mcp/tokens', {
      method: 'POST',
      body: JSON.stringify({ label }),
    }),
  revokeMcpToken: (id: string) =>
    deskFetch<{ ok: boolean }>(`/mcp/tokens/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  askGoogleAiAgent: (prompt: string, useGoogleSearch = false) =>
    deskFetch<DeskAiAgentResponse>('/ai-agent', {
      method: 'POST',
      body: JSON.stringify({ prompt, useGoogleSearch }),
    }),
  downloadTearSheet: async (format: 'html' | 'json' | 'csv', days = 30) => {
    const token = getAccessToken();
    const res = await fetch(
      resolveApiUrl(`/api/desk/tear-sheet/export?format=${format}&days=${days}`),
      {
        credentials: 'include',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      }
    );
    if (!res.ok) throw new Error(`Export failed (${res.status})`);
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `sentinel-tear-sheet.${format}`;
    a.click();
    URL.revokeObjectURL(url);
  },
};
