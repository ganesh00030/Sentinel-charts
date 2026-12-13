import { useState } from 'react';
import { Activity, AlertTriangle, CheckCircle2, RefreshCw, Server, Wifi, X } from 'lucide-react';
import { getApiBaseUrl, resolveApiUrl, resolveWsUrl } from '../lib/nativeBridge';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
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
        className="sm:max-w-lg bg-popover border border-border rounded-xl p-0 gap-0 overflow-hidden shadow-2xl flex flex-col max-h-[90dvh]"
      >
        <DialogHeader className="px-4 py-3 border-b border-border flex-row items-center justify-between space-y-0">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-emerald-400" aria-hidden="true" />
            <DialogTitle className="text-sm font-semibold tracking-wide text-foreground">
              Connectivity &amp; Latency Diagnostics
            </DialogTitle>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={onClose}
            aria-label="Close diagnostics"
            className="text-muted-foreground hover:text-foreground"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </Button>
        </DialogHeader>

        <div className="p-4 space-y-3.5 overflow-y-auto overscroll-contain touch-pan-y">
          <div className="bg-background/70 border border-border rounded-lg p-3 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-muted-foreground">Configured API Base URL:</span>
              <strong className="text-xs font-mono-tabular text-chart-1 truncate max-w-[260px]">
                {getApiBaseUrl() || 'Same Origin (Web)'}
              </strong>
            </div>
            <p className="text-[11px] text-muted-foreground">
              Verify REST endpoints and WebSocket streams in real-time to troubleshoot mobile Android APK or network firewalls.
            </p>
          </div>

          <div className="space-y-2.5">
            {results.map((res, i) => (
              <div key={i} className="bg-background/70 border border-border rounded-lg p-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    {res.name.includes('WebSocket') ? (
                      <Wifi className="w-3.5 h-3.5 text-chart-2 shrink-0" aria-hidden="true" />
                    ) : (
                      <Server className="w-3.5 h-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
                    )}
                    <span className="text-xs font-semibold text-foreground truncate">{res.name}</span>
                  </div>
                  <div className="flex items-center gap-1.5 font-mono-tabular text-xs shrink-0">
                    {res.latencyMs !== null && (
                      <Badge
                        variant="outline"
                        className="text-chart-1 bg-primary/15 border-chart-2/40 text-[11px]"
                      >
                        {res.latencyMs} ms
                      </Badge>
                    )}
                    {res.statusCode !== null && (
                      <Badge
                        variant="outline"
                        className={
                          res.status === 'success'
                            ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/35 text-[11px] font-semibold'
                            : res.status === 'error'
                            ? 'bg-destructive/10 text-destructive border-destructive/35 text-[11px] font-semibold'
                            : 'bg-muted text-muted-foreground border-border text-[11px] font-semibold'
                        }
                      >
                        {res.statusCode}
                      </Badge>
                    )}
                  </div>
                </div>

                <div className="text-[11px] font-mono-tabular text-muted-foreground truncate">
                  {res.url}
                </div>

                <div className="text-[11px] text-foreground/90 pt-1.5 border-t border-border flex items-center gap-1.5">
                  {res.status === 'testing' && (
                    <RefreshCw className="w-3 h-3 text-chart-1 animate-spin shrink-0" aria-hidden="true" />
                  )}
                  {res.status === 'success' && (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
                  )}
                  {res.status === 'error' && (
                    <AlertTriangle className="w-3.5 h-3.5 text-destructive shrink-0" aria-hidden="true" />
                  )}
                  <span className="truncate">{res.details}</span>
                </div>
              </div>
            ))}
          </div>

          <div className="pt-1 flex items-center justify-between gap-3">
            <Button
              type="button"
              onClick={runDiagnostics}
              disabled={testing}
              className="flex-1 bg-emerald-500/15 border border-emerald-500/45 text-emerald-400 hover:bg-emerald-500/25 hover:text-emerald-300 font-semibold text-xs gap-2"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${testing ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>{testing ? 'Running Tests...' : 'Test Connection & Latency'}</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={onClose}
              className="text-xs font-semibold"
            >
              Close
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
