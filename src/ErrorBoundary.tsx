import React, { Component, ErrorInfo, ReactNode } from 'react';
import { DataService } from './services/dataService';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
  errorInfo: ErrorInfo | null;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    error: null,
    errorInfo: null
  };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error, errorInfo: null };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('Uncaught error:', error, errorInfo);
    DataService.logErrorEvent('UI_CRASH_REACT', error, 'critical', {
      componentStack: errorInfo?.componentStack?.slice(0, 500)
    });
    (this as any).setState({ errorInfo });
  }

  private handleReload = () => {
    window.location.reload();
  };

  private handleResetSession = () => {
    // Limpia toda la sesión y caché del tenant al reiniciar sesión
    localStorage.removeItem('gc_current_user');
    localStorage.removeItem('gc_session_token');
    localStorage.removeItem('gc_user_id');
    localStorage.removeItem('gc_store_id');
    localStorage.removeItem('gc_user_permissions');
    localStorage.removeItem('gc_offline_state_v1');
    localStorage.removeItem('gc_offline_queue');
    localStorage.removeItem('gc_active_tab');
    window.location.reload();
  };

  public render() {
    if (this.state.hasError) {
      const isDev = import.meta.env.DEV;
      return (
        <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-6 font-sans">
          <div className="max-w-md w-full bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-4 shadow-2xl">
            <h2 className="text-lg font-bold text-rose-400">Ocurrió un error inesperado</h2>
            <p className="text-xs text-slate-300 leading-relaxed">
              La aplicación encontró un problema al renderizar esta vista. Tus datos locales y ventas pendientes de sincronización se mantienen a salvo.
            </p>
            {isDev && this.state.error && (
              <details className="text-[11px] font-mono bg-black/40 p-3 rounded-lg text-rose-300 whitespace-pre-wrap overflow-auto max-h-48">
                <summary className="cursor-pointer font-semibold">{this.state.error.toString()}</summary>
                <br />
                {this.state.errorInfo?.componentStack}
              </details>
            )}
            <div className="flex items-center gap-2 pt-2">
              <button
                onClick={this.handleReload}
                className="flex-1 py-2.5 px-4 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold rounded-xl transition-colors cursor-pointer"
              >
                Recargar Aplicación
              </button>
              <button
                onClick={this.handleResetSession}
                className="py-2.5 px-4 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold rounded-xl transition-colors cursor-pointer"
              >
                Cerrar Sesión
              </button>
            </div>
          </div>
        </div>
      );
    }
    return (this as any).props.children;
  }
}
