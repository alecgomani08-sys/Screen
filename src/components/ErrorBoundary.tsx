import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertCircle, RotateCw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    message: '',
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'An unexpected error occurred while displaying this page.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('screenit render error:', error, info.componentStack);
  }

  handleReset = (): void => {
    this.setState({ hasError: false, message: '' });
  };

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div className="p-6 my-8 rounded-2xl bg-[#161920] border border-white/10 text-center space-y-3 max-w-md mx-auto">
          <AlertCircle className="w-7 h-7 text-amber-300 mx-auto" />
          <h2 className="font-display text-base font-bold text-white">Something went wrong</h2>
          <p className="text-xs text-slate-300 leading-relaxed">{this.state.message}</p>
          <div className="flex items-center justify-center gap-2 pt-1">
            <button
              onClick={this.handleReset}
              className="min-h-[42px] px-4 rounded-xl bg-teal-500 hover:bg-teal-400 text-slate-950 font-bold text-xs flex items-center gap-1.5"
            >
              <RotateCw className="w-3.5 h-3.5" />
              Try Again
            </button>
            <button
              onClick={() => window.location.reload()}
              className="min-h-[42px] px-4 rounded-xl bg-white/10 hover:bg-white/15 text-white font-semibold text-xs"
            >
              Reload Page
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
