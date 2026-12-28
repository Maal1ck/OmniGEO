import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { I18nProvider } from './core/i18n';
import { ThemeProvider } from './core/theme';
import { clearWorkspaceStorage } from './core/workspaceHistory';

interface ErrorBoundaryState {
  error: Error | null;
}

class AppErrorBoundary extends React.Component<{ children: React.ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('OmniGeo runtime error:', error, info);
  }

  private handleResetAndReload = async () => {
    try {
      await clearWorkspaceStorage();
    } catch {
      // ignore
    }
    window.location.reload();
  };

  render() {
    if (this.state.error) {
      return (
        <div className="min-h-screen w-full flex items-center justify-center bg-[#0D1413] text-[#EAEEE8] p-6">
          <div className="max-w-lg w-full rounded-2xl border border-stone-700 bg-[#121C1A] p-6 shadow-2xl space-y-4">
            <h1 className="text-lg font-semibold text-amber-400">OmniGeo encountered a runtime error</h1>
            <pre className="text-[11px] leading-relaxed text-stone-300 font-mono whitespace-pre-wrap break-words bg-black/40 p-3 rounded-lg border border-stone-800 max-h-64 overflow-auto">
              {this.state.error.stack || this.state.error.message || String(this.state.error)}
            </pre>
            <div className="flex items-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-medium cursor-pointer"
              >
                Reload app
              </button>
              <button
                type="button"
                onClick={() => void this.handleResetAndReload()}
                className="px-4 py-2 rounded-lg border border-stone-600 hover:bg-stone-800 text-stone-200 text-xs font-medium cursor-pointer"
              >
                Clear cached workspace &amp; reload
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('root')!).render(
  <AppErrorBoundary>
    <ThemeProvider>
      <I18nProvider>
        <App />
      </I18nProvider>
    </ThemeProvider>
  </AppErrorBoundary>
);
