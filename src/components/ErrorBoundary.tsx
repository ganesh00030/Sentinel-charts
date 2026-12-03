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
        <div className="min-h-screen bg-[#04060d] text-[#e6eefc] flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-xl border border-[#24324d] bg-[#0b101d] p-5 space-y-3 shadow-2xl">
            <h1 className="font-sentinel text-sm font-bold tracking-wider uppercase text-[#ff4d6d]">
              Terminal Recovery Needed
            </h1>
            <p className="text-xs text-[#93a7c8] leading-relaxed">
              A cloud sync or runtime error occurred. Your local chart state is preserved.
            </p>
            <div className="rounded-md bg-[#060912] border border-[#1a2438] p-2.5 text-[11px] font-mono-tabular text-[#cbd5e1] break-words">
              {displayDetail}
            </div>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="w-full py-2 text-xs font-semibold rounded-md bg-[#00e0ff] text-[#04060d] hover:bg-[#38e9ff] transition-colors cursor-pointer"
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
