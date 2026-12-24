import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  scope?: string;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'An unexpected rendering error occurred.',
    };
  }

  private handleRetry = () => {
    this.setState({ hasError: false, message: '' });
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div
        role="alert"
        className="w-full h-full flex items-center justify-center p-6 bg-canvas-void/95"
      >
        <div className="glass-panel rounded-2xl border border-rose-500/30 p-5 max-w-md w-full space-y-3 text-slate-200 shadow-2xl">
          <div className="flex items-center gap-2 text-rose-300">
            <AlertTriangle className="w-5 h-5 shrink-0" />
            <h2 className="text-sm font-mono font-semibold uppercase tracking-wide">
              {this.props.scope ? `${this.props.scope} Error` : 'Rendering Error'}
            </h2>
          </div>
          <p className="text-xs font-mono text-slate-400 break-words">{this.state.message}</p>
          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={this.handleRetry}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-200 border border-cyan-400/40 text-xs font-mono transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Retry</span>
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-300 border border-white/10 text-xs font-mono transition-colors"
            >
              Reload App
            </button>
          </div>
        </div>
      </div>
    );
  }
}
