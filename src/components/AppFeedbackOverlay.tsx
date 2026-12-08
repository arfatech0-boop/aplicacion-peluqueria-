import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Info,
  X,
  HelpCircle
} from 'lucide-react';
import { AppFeedback, ConfirmRequest, FeedbackType, ToastItem } from '../utils/appFeedback';

const TOAST_STYLES: Record<FeedbackType, {
  container: string;
  iconBox: string;
  title: string;
  Icon: React.FC<{ className?: string }>;
}> = {
  error: {
    container: 'bg-white border-rose-200 shadow-[0_14px_40px_-10px_rgba(225,29,72,0.22)]',
    iconBox: 'bg-rose-50 text-rose-600 border-rose-200/80',
    title: 'text-rose-900',
    Icon: AlertCircle
  },
  warning: {
    container: 'bg-white border-amber-200 shadow-[0_14px_40px_-10px_rgba(217,119,6,0.2)]',
    iconBox: 'bg-amber-50 text-amber-600 border-amber-200/80',
    title: 'text-amber-900',
    Icon: AlertTriangle
  },
  success: {
    container: 'bg-white border-teal-200 shadow-[0_14px_40px_-10px_rgba(13,148,136,0.2)]',
    iconBox: 'bg-teal-50 text-teal-600 border-teal-200/80',
    title: 'text-slate-900',
    Icon: CheckCircle2
  },
  info: {
    container: 'bg-white border-slate-200 shadow-[0_14px_40px_-10px_rgba(15,23,42,0.14)]',
    iconBox: 'bg-slate-100 text-slate-700 border-slate-200',
    title: 'text-slate-900',
    Icon: Info
  }
};

export const AppFeedbackOverlay: React.FC = () => {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [confirmReq, setConfirmReq] = useState<ConfirmRequest | null>(null);

  useEffect(() => {
    const unsubscribe = AppFeedback.subscribe((state) => {
      setToasts(state.toasts);
      setConfirmReq(state.confirm);
    });

    // Red de seguridad: redirige cualquier alert() residual al sistema nativo de la app
    const originalAlert = window.alert;
    window.alert = (message?: any) => {
      AppFeedback.alert(String(message ?? ''));
    };

    // Captura global de errores no controlados de JS y promesas rechazadas
    const handleWindowError = (event: ErrorEvent) => {
      const msg = event?.error?.message || event?.message;
      if (!msg || msg.includes('ResizeObserver loop')) return;
      AppFeedback.error(msg, 'Error inesperado');
    };

    const handleUnhandledRejection = (event: PromiseRejectionEvent) => {
      const reason = event?.reason;
      const msg =
        typeof reason === 'string'
          ? reason
          : reason?.message || 'Ocurrió un error al procesar la operación.';
      if (!msg || msg.includes('AbortError')) return;
      AppFeedback.error(msg, 'Error de operación');
    };

    window.addEventListener('error', handleWindowError);
    window.addEventListener('unhandledrejection', handleUnhandledRejection);

    return () => {
      unsubscribe();
      window.alert = originalAlert;
      window.removeEventListener('error', handleWindowError);
      window.removeEventListener('unhandledrejection', handleUnhandledRejection);
    };
  }, []);

  useEffect(() => {
    if (!confirmReq) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        AppFeedback.resolveConfirm(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [confirmReq]);

  return (
    <>
      {/* Native In-App Toast Stack (Top-Right, above all modals) */}
      {toasts.length > 0 && (
        <div
          aria-live="polite"
          className="fixed top-4 right-4 z-[120] flex flex-col gap-2.5 w-[calc(100vw-2rem)] max-w-sm pointer-events-none"
        >
          {toasts.map((toast) => {
            const style = TOAST_STYLES[toast.type];
            const Icon = style.Icon;

            return (
              <div
                key={toast.id}
                role={toast.type === 'error' ? 'alert' : 'status'}
                className={`pointer-events-auto rounded-2xl border p-3.5 flex items-start gap-3 transition-all animate-fade-in ${style.container}`}
              >
                <div className={`w-9 h-9 rounded-xl border flex items-center justify-center flex-shrink-0 ${style.iconBox}`}>
                  <Icon className="w-4.5 h-4.5" />
                </div>

                <div className="flex-1 min-w-0 pt-0.5">
                  <p className={`text-xs font-extrabold leading-tight ${style.title}`}>
                    {toast.title}
                  </p>
                  <p className="text-[12px] text-slate-600 mt-1 leading-relaxed whitespace-pre-line break-words">
                    {toast.message}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => AppFeedback.dismissToast(toast.id)}
                  className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer flex-shrink-0"
                  aria-label="Cerrar notificación"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Native In-App Confirmation Dialog */}
      {confirmReq && (
        <div
          className="fixed inset-0 bg-slate-900/55 backdrop-blur-xs z-[130] flex items-center justify-center p-4"
          onClick={() => AppFeedback.resolveConfirm(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-3xl max-w-md w-full border border-slate-200/90 shadow-[0_24px_70px_-15px_rgba(15,23,42,0.35)] overflow-hidden"
          >
            <div className="p-6 flex items-start gap-4">
              <div
                className={`w-11 h-11 rounded-2xl border flex items-center justify-center flex-shrink-0 ${
                  confirmReq.variant === 'danger'
                    ? 'bg-rose-50 text-rose-600 border-rose-200'
                    : confirmReq.variant === 'warning'
                      ? 'bg-amber-50 text-amber-600 border-amber-200'
                      : 'bg-teal-50 text-teal-600 border-teal-200'
                }`}
              >
                {confirmReq.variant === 'primary' ? (
                  <HelpCircle className="w-5 h-5" />
                ) : (
                  <AlertTriangle className="w-5 h-5" />
                )}
              </div>

              <div className="flex-1 min-w-0">
                <h3 className="text-base font-extrabold text-slate-900 leading-tight">
                  {confirmReq.title}
                </h3>
                <p className="text-xs text-slate-600 mt-2 leading-relaxed whitespace-pre-line">
                  {confirmReq.message}
                </p>
              </div>
            </div>

            <div className="px-6 py-4 bg-slate-50/90 border-t border-slate-100 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => AppFeedback.resolveConfirm(false)}
                className="px-4 py-2.5 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 font-semibold text-xs transition-colors cursor-pointer"
              >
                {confirmReq.cancelText}
              </button>
              <button
                type="button"
                autoFocus
                onClick={() => AppFeedback.resolveConfirm(true)}
                className={`px-5 py-2.5 rounded-xl text-white font-bold text-xs shadow-sm transition-all active:scale-[0.98] cursor-pointer ${
                  confirmReq.variant === 'danger'
                    ? 'bg-rose-600 hover:bg-rose-500 shadow-rose-600/20'
                    : confirmReq.variant === 'warning'
                      ? 'bg-amber-600 hover:bg-amber-500 shadow-amber-600/20'
                      : 'bg-indigo-600 hover:bg-indigo-500 shadow-indigo-600/20'
                }`}
              >
                {confirmReq.confirmText}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
