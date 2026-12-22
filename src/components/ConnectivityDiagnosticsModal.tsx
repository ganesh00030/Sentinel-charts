import { useState } from 'react';
import { Activity, AlertTriangle, CheckCircle2, RefreshCw, Server, Wifi, X } from 'lucide-react';
import { getApiBaseUrl, resolveApiUrl, resolveWsUrl } from '../lib/nativeBridge';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';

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

  const runDiagnostics = async () => {
    setTesting(true);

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
          try {
            ws?.close();
          } catch {
            // ignore
          }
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
          try {
            ws?.close();
          } catch {
            // ignore
          }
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
          try {
            ws?.close();
          } catch {
            // ignore
          }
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
          try {
            ws?.close();
          } catch {
            // ignore
          }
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
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        showCloseButton={false}
        aria-label="Bybit and Backend Connectivity Diagnostics"
        className="fixed top-auto bottom-0 left-0 right-0 translate-x-0 translate-y-0 max-w-none w-full rounded-t-[24px] rounded-b-none p-px pb-0 sm:top-1/2 sm:bottom-auto sm:left-1/2 sm:right-auto sm:-translate-x-1/2 sm:-translate-y-1/2 sm:max-w-[640px] sm:rounded-[22px] sm:p-px bg-gradient-to-b from-white/[0.22] via-white/[0.08] to-white/[0.04] border-0 ring-0 gap-0 overflow-hidden shadow-[0_32px_90px_-20px_rgba(0,0,0,0.92)] flex flex-col max-h-[88dvh]"
      >
        <div className="relative flex flex-col min-h-0 flex-1 rounded-t-[23px] sm:rounded-[21px] bg-background/88 backdrop-blur-2xl overflow-hidden">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-[radial-gradient(ellipse_75%_65%_at_50%_0%,rgba(52,211,153,0.10),transparent_72%)]"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-10 top-0 h-px bg-gradient-to-r from-transparent via-emerald-400/35 to-transparent"
          />

          <div aria-hidden="true" className="sm:hidden relative flex justify-center pt-2.5 pb-1 shrink-0">
            <span className="h-1 w-9 rounded-full bg-white/20" />
          </div>

          <DialogHeader className="relative px-4 sm:px-6 pt-2 pb-3.5 sm:py-4 border-b border-white/[0.07] flex-row items-center justify-between gap-3 space-y-0 shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              <div
                aria-hidden="true"
                className="size-9 shrink-0 rounded-xl ring-1 ring-inset ring-emerald-400/25 bg-emerald-500/12 text-emerald-400 flex items-center justify-center"
              >
                <Activity className="size-4" />
              </div>
              <div className="min-w-0">
                <DialogTitle className="text-[15.5px] font-semibold tracking-[-0.015em] text-foreground leading-tight">
                  Connectivity &amp; Latency
                </DialogTitle>
                <p className="text-[11.5px] text-muted-foreground mt-0.5 leading-tight truncate">
                  Real-time REST API and WebSocket stream probes
                </p>
              </div>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={onClose}
              aria-label="Close diagnostics"
              className="size-8 rounded-lg text-muted-foreground hover:text-foreground hover:bg-white/[0.08] shrink-0"
            >
              <X className="size-4" aria-hidden="true" />
            </Button>
          </DialogHeader>

          <div className="relative px-4 sm:px-6 pt-4 pb-6 pb-safe space-y-4 overflow-y-auto overscroll-contain touch-pan-y [scrollbar-width:thin]">
            {/* API Base Summary Card */}
            <div className="p-px rounded-2xl bg-gradient-to-b from-white/[0.12] via-white/[0.05] to-white/[0.02]">
              <div className="rounded-[15px] bg-popover/72 backdrop-blur-md px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11.5px] text-muted-foreground">Configured API Base</span>
                <strong className="text-[11.5px] font-mono-tabular font-medium text-chart-1 truncate max-w-[280px]">
                  {getApiBaseUrl() || 'Same Origin (Web)'}
                </strong>
              </div>
            </div>

            <div className="flex items-center gap-3 px-0.5">
              <h3 className="text-[10.5px] font-semibold uppercase tracking-[0.11em] text-muted-foreground/85 shrink-0">
                Endpoints
              </h3>
              <span
                aria-hidden="true"
                className="h-px flex-1 bg-gradient-to-r from-white/[0.12] via-white/[0.05] to-transparent"
              />
            </div>

            {/* 2-Column Endpoint Probe Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {results.map((res, i) => {
                const isWs = res.name.includes('WebSocket');
                const borderGradient =
                  res.status === 'success'
                    ? 'from-emerald-400/35 via-white/[0.06] to-white/[0.02]'
                    : res.status === 'error'
                      ? 'from-destructive/40 via-white/[0.06] to-white/[0.02]'
                      : 'from-white/[0.12] via-white/[0.05] to-white/[0.02]';

                return (
                  <div key={i} className={`p-px rounded-2xl bg-gradient-to-b ${borderGradient}`}>
                    <div className="relative h-full rounded-[15px] bg-popover/72 backdrop-blur-md p-3.5 flex flex-col gap-2.5 overflow-hidden">
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-x-4 top-0 h-px bg-gradient-to-r from-transparent via-white/[0.12] to-transparent"
                      />

                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2.5 min-w-0">
                          <div
                            aria-hidden="true"
                            className={`size-8 shrink-0 rounded-[10px] ring-1 ring-inset flex items-center justify-center ${
                              isWs
                                ? 'bg-chart-2/14 text-chart-1 ring-chart-1/25'
                                : 'bg-emerald-500/12 text-emerald-400 ring-emerald-400/20'
                            }`}
                          >
                            {isWs ? <Wifi className="size-3.5" /> : <Server className="size-3.5" />}
                          </div>
                          <div className="min-w-0">
                            <div className="text-[12.5px] font-semibold text-foreground leading-snug">
                              {res.name}
                            </div>
                            <div className="text-[10.5px] font-mono-tabular text-muted-foreground mt-0.5 truncate">
                              {res.url}
                            </div>
                          </div>
                        </div>
                      </div>

                      <div className="mt-auto pt-2.5 border-t border-white/[0.07] flex items-center justify-between gap-2 text-[11px]">
                        <div className="flex items-center gap-1.5 min-w-0 text-foreground/85">
                          {res.status === 'testing' && (
                            <RefreshCw className="size-3 text-chart-1 animate-spin shrink-0" aria-hidden="true" />
                          )}
                          {res.status === 'success' && (
                            <CheckCircle2 className="size-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
                          )}
                          {res.status === 'error' && (
                            <AlertTriangle className="size-3.5 text-destructive shrink-0" aria-hidden="true" />
                          )}
                          <span className="truncate">{res.details}</span>
                        </div>

                        {(res.latencyMs !== null || res.statusCode !== null) && (
                          <span
                            className={`font-mono-tabular font-medium shrink-0 whitespace-nowrap ${
                              res.status === 'success'
                                ? 'text-emerald-400'
                                : res.status === 'error'
                                  ? 'text-destructive'
                                  : 'text-chart-1'
                            }`}
                          >
                            {[
                              res.latencyMs !== null ? `${res.latencyMs}ms` : null,
                              res.statusCode !== null ? String(res.statusCode) : null,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="pt-1 flex items-center justify-end gap-2.5">
              <Button
                type="button"
                variant="outline"
                onClick={onClose}
                className="h-9 px-4 rounded-xl border-white/[0.14] bg-white/[0.04] hover:bg-white/[0.08] text-xs font-semibold whitespace-nowrap shrink-0"
              >
                Close
              </Button>
              <Button
                type="button"
                onClick={runDiagnostics}
                disabled={testing}
                className="h-9 px-4 rounded-xl bg-emerald-500/16 border border-emerald-500/38 text-emerald-300 hover:bg-emerald-500/24 hover:text-emerald-200 font-semibold text-xs gap-2 whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`size-3.5 ${testing ? 'animate-spin' : ''}`} aria-hidden="true" />
                <span>{testing ? 'Running Tests...' : 'Test Connection & Latency'}</span>
              </Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
