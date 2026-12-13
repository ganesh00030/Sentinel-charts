import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'Unexpected application error',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Sentinel ErrorBoundary caught error:', error, info.componentStack);
  }

  render(): ReactNode {
    if (this.state.hasError) {
      let displayDetail = this.state.errorMessage;
      try {
        const parsed = JSON.parse(this.state.errorMessage) as {
          error?: string;
          operationType?: string;
          path?: string;
        };
        if (parsed && typeof parsed.error === 'string') {
          displayDetail = `${parsed.operationType?.toUpperCase() ?? 'FIRESTORE'} (${parsed.path ?? 'unknown'}): ${parsed.error}`;
        }
      } catch {
        // Non-JSON runtime error
      }

      return (
        <div className="min-h-screen bg-background text-foreground flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-xl border border-border bg-card p-5 space-y-3 shadow-2xl">
            <h1 className="text-sm font-bold tracking-wider uppercase text-destructive">
              Terminal Recovery Needed
            </h1>
            <p className="text-xs text-muted-foreground leading-relaxed">
              A cloud sync or runtime error occurred. Your local chart state is preserved.
            </p>
            <div className="rounded-md bg-background border border-border p-2.5 text-[11px] font-mono-tabular text-foreground break-words">
              {displayDetail}
            </div>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="w-full py-2 text-xs font-semibold rounded-md bg-primary text-primary-foreground hover:bg-primary/90 transition-colors cursor-pointer"
            >
              Reload Sentinel Terminal
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
