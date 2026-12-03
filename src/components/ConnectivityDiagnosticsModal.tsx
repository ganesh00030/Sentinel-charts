import { useState } from 'react';
import { Activity, CheckCircle2, Globe, RefreshCw, Server, Wifi, X, AlertTriangle } from 'lucide-react';
import { getApiBaseUrl, resolveApiUrl, resolveWsUrl } from '../lib/nativeBridge';

interface ConnectivityDiagnosticsModalProps {
  open: boolean;
  onClose: () => void;
}

interface TestResult {
  name: string;
  url: string;
  status: 'idle' | 'testing' | 'success' | 'error';
  latencyMs: number | null;
  statusCode: number | string | null;
  details: string;
}

export function ConnectivityDiagnosticsModal({ open, onClose }: ConnectivityDiagnosticsModalProps) {
  const [testing, setTesting] = useState(false);
  const [results, setResults] = useState<TestResult[]>([
    {
      name: 'Bybit V5 Public REST API',
      url: 'https://api.bybit.com/v5/market/time',
      status: 'idle',
      latencyMs: null,
      statusCode: null,
      details: 'Not tested yet',
    },
    {
      name: 'Terminal Backend API',
      url: resolveApiUrl('/api/market/instruments?limit=1'),
      status: 'idle',
      latencyMs: null,
      statusCode: null,
      details: `Resolved base: ${getApiBaseUrl() || 'Same-origin'}`,
    },
    {
      name: 'Bybit Public Linear WebSocket',
      url: 'wss://stream.bybit.com/v5/public/linear',
      status: 'idle',
      latencyMs: null,
      statusCode: null,
      details: 'Not tested yet',
    },
    {
      name: 'Terminal Backend WebSocket',
      url: resolveWsUrl(),
      status: 'idle',
      latencyMs: null,
      statusCode: null,
      details: 'Not tested yet',
    },
  ]);

  if (!open) return null;

  const runDiagnostics = async () => {
    setTesting(true);

    // Helper to update result
    const updateResult = (index: number, partial: Partial<TestResult>) => {
      setResults((prev) => {
        const next = [...prev];
        next[index] = { ...next[index], ...partial };
        return next;
      });
    };

    // 1. Test Bybit Public REST API
    updateResult(0, { status: 'testing', details: 'Connecting to Bybit V5...' });
    const t0 = performance.now();
    try {
      const res = await fetch('https://api.bybit.com/v5/market/time', { method: 'GET' });
      const dt = Math.round(performance.now() - t0);
      if (res.ok) {
        updateResult(0, {
          status: 'success',
          latencyMs: dt,
          statusCode: res.status,
          details: `HTTP ${res.status} OK — Exchange time retrieved successfully`,
        });
      } else {
        updateResult(0, {
          status: 'error',
          latencyMs: dt,
          statusCode: res.status,
          details: `HTTP error status ${res.status} ${res.statusText}`,
        });
      }
    } catch (err) {
      const dt = Math.round(performance.now() - t0);
      updateResult(0, {
        status: 'error',
        latencyMs: dt,
        statusCode: 'ERR',
        details: err instanceof Error ? err.message : 'Network connection failed (CORS or offline)',
      });
    }

    // 2. Test Terminal Backend API
    updateResult(1, { status: 'testing', details: 'Contacting Sentinel backend...' });
    const t1 = performance.now();
    try {
      const apiUrl = resolveApiUrl('/api/market/instruments?limit=1');
      const res = await fetch(apiUrl, { method: 'GET', headers: { 'X-Requested-With': 'SentinelChart' } });
      const dt = Math.round(performance.now() - t1);
      if (res.ok) {
        updateResult(1, {
          status: 'success',
          latencyMs: dt,
          statusCode: res.status,
          details: `HTTP ${res.status} OK — Base URL: ${getApiBaseUrl() || 'same-origin'}`,
        });
      } else {
        updateResult(1, {
          status: 'error',
          latencyMs: dt,
          statusCode: res.status,
          details: `Backend returned HTTP ${res.status} ${res.statusText}`,
        });
      }
    } catch (err) {
      const dt = Math.round(performance.now() - t1);
      updateResult(1, {
        status: 'error',
        latencyMs: dt,
        statusCode: 'ERR',
        details: err instanceof Error ? err.message : 'Failed to reach backend API endpoint',
      });
    }

    // 3. Test Bybit Public Linear WebSocket
    updateResult(2, { status: 'testing', details: 'Handshaking Bybit WS...' });
    const t2 = performance.now();
    await new Promise<void>((resolve) => {
      let ws: WebSocket | null = null;
      let settled = false;
      const timeout = setTimeout(() => {
        if (!settled) {
          settled = true;
          try { ws?.close(); } catch {}
          const dt = Math.round(performance.now() - t2);
          updateResult(2, {
            status: 'error',
            latencyMs: dt,
            statusCode: 'TIMEOUT',
            details: 'WebSocket handshake timed out (5s)',
          });
          resolve();
        }
      }, 5000);

      try {
        ws = new WebSocket('wss://stream.bybit.com/v5/public/linear');
        ws.onopen = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          const dt = Math.round(performance.now() - t2);
          updateResult(2, {
            status: 'success',
            latencyMs: dt,
            statusCode: 101,
            details: 'WebSocket protocol handshake established successfully',
          });
          try { ws?.close(); } catch {}
          resolve();
        };
        ws.onerror = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          const dt = Math.round(performance.now() - t2);
          updateResult(2, {
            status: 'error',
            latencyMs: dt,
            statusCode: 'ERR',
            details: 'WebSocket connection failed or blocked',
          });
          resolve();
        };
      } catch (err) {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        const dt = Math.round(performance.now() - t2);
        updateResult(2, {
          status: 'error',
          latencyMs: dt,
          statusCode: 'ERR',
          details: err instanceof Error ? err.message : 'WebSocket initialization failed',
        });
        resolve();
      }
    });

    // 4. Test Terminal Backend WebSocket
    updateResult(3, { status: 'testing', details: 'Handshaking backend WS...' });
    const t3 = performance.now();
    await new Promise<void>((resolve) => {
      let ws: WebSocket | null = null;
      let settled = false;
      const timeout = setTimeout(() => {
        if (!settled) {
          settled = true;
          try { ws?.close(); } catch {}
          const dt = Math.round(performance.now() - t3);
          updateResult(3, {
            status: 'error',
            latencyMs: dt,
            statusCode: 'TIMEOUT',
            details: 'Backend WS handshake timed out (4s)',
          });
          resolve();
        }
      }, 4000);

      try {
        const wsUrl = resolveWsUrl();
        ws = new WebSocket(wsUrl);
        ws.onopen = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          const dt = Math.round(performance.now() - t3);
          updateResult(3, {
            status: 'success',
            latencyMs: dt,
            statusCode: 101,
            details: `Backend WS connected (${wsUrl})`,
          });
          try { ws?.close(); } catch {}
          resolve();
        };
        ws.onerror = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          const dt = Math.round(performance.now() - t3);
          updateResult(3, {
            status: 'error',
            latencyMs: dt,
            statusCode: 'ERR',
            details: 'Backend WebSocket endpoint unreachable',
          });
          resolve();
        };
      } catch (err) {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        const dt = Math.round(performance.now() - t3);
        updateResult(3, {
          status: 'error',
          latencyMs: dt,
          statusCode: 'ERR',
          details: err instanceof Error ? err.message : 'Backend WS failed',
        });
        resolve();
      }
    });

    setTesting(false);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Bybit & Backend Connectivity Diagnostics"
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg bg-[#0d1118] border border-[#1e293b] rounded-xl overflow-hidden shadow-2xl flex flex-col max-h-[90vh]"
      >
        <div className="px-4 py-3 border-b border-[#1a2232] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-[#10b981]" aria-hidden="true" />
            <h2 className="font-sentinel text-sm font-bold tracking-wider uppercase text-[#f1f5f9]">
              Connectivity & Latency Diagnostics
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close diagnostics"
            className="p-1 text-[#8b96a8] hover:text-[#f1f5f9] cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-4 space-y-4 overflow-y-auto">
          <div className="bg-[#07090e] border border-[#1a2232] rounded-lg p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs text-[#8b96a8]">Configured API Base URL:</span>
              <strong className="text-xs font-mono-tabular text-[#38bdf8] truncate max-w-[260px]">
                {getApiBaseUrl() || 'Same Origin (Web)'}
              </strong>
            </div>
            <p className="text-[11px] text-[#8b96a8]">
              Verify REST endpoints and WebSocket streams in real-time to troubleshoot mobile Android APK or network firewalls.
            </p>
          </div>

          <div className="space-y-2.5">
            {results.map((res, i) => (
              <div key={i} className="bg-[#07090e] border border-[#1a2232] rounded-lg p-3 space-y-1.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    {res.name.includes('WebSocket') ? (
                      <Wifi className="w-3.5 h-3.5 text-[#38bdf8]" aria-hidden="true" />
                    ) : (
                      <Server className="w-3.5 h-3.5 text-[#10b981]" aria-hidden="true" />
                    )}
                    <span className="text-xs font-semibold text-[#f1f5f9]">{res.name}</span>
                  </div>
                  <div className="flex items-center gap-2 font-mono-tabular text-xs">
                    {res.latencyMs !== null && (
                      <span className="text-[#38bdf8] bg-[#38bdf8]/10 px-1.5 py-0.5 rounded border border-[#38bdf8]/30">
                        {res.latencyMs} ms
                      </span>
                    )}
                    {res.statusCode !== null && (
                      <span
                        className={`px-1.5 py-0.5 rounded border text-[11px] font-semibold ${
                          res.status === 'success'
                            ? 'bg-[#10b981]/10 text-[#10b981] border-[#10b981]/30'
                            : res.status === 'error'
                            ? 'bg-[#f43f5e]/10 text-[#f43f5e] border-[#f43f5e]/30'
                            : 'bg-[#1e293b] text-[#8b96a8] border-[#334155]'
                        }`}
                      >
                        {res.statusCode}
                      </span>
                    )}
                  </div>
                </div>

                <div className="text-[11px] font-mono-tabular text-[#8b96a8] truncate">
                  {res.url}
                </div>

                <div className="text-[11px] text-[#cbd5e1] pt-1 border-t border-[#141c2a] flex items-center gap-1.5">
                  {res.status === 'testing' && (
                    <RefreshCw className="w-3 h-3 text-[#38bdf8] animate-spin" aria-hidden="true" />
                  )}
                  {res.status === 'success' && (
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#10b981] shrink-0" aria-hidden="true" />
                  )}
                  {res.status === 'error' && (
                    <AlertTriangle className="w-3.5 h-3.5 text-[#f43f5e] shrink-0" aria-hidden="true" />
                  )}
                  <span className="truncate">{res.details}</span>
                </div>
              </div>
            ))}
          </div>

          <div className="pt-2 flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={runDiagnostics}
              disabled={testing}
              className="flex-1 py-2 px-4 rounded-md bg-[#10b981] hover:bg-[#0ea572] disabled:opacity-50 text-[#07090e] font-semibold text-xs inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${testing ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>{testing ? 'Running Tests...' : 'Test Connection & Latency'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="py-2 px-4 rounded-md bg-[#141c2b] border border-[#243248] text-[#e2e8f0] text-xs font-semibold hover:border-[#38bdf8] cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
