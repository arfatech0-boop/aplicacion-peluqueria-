export type FeedbackType = 'error' | 'warning' | 'success' | 'info';

export interface ToastItem {
  id: string;
  type: FeedbackType;
  title: string;
  message: string;
  duration: number;
}

export interface ConfirmOptions {
  title?: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  variant?: 'danger' | 'warning' | 'primary';
}

export interface ConfirmRequest {
  id: string;
  title: string;
  message: string;
  confirmText: string;
  cancelText: string;
  variant: 'danger' | 'warning' | 'primary';
  resolve: (accepted: boolean) => void;
}

interface FeedbackState {
  toasts: ToastItem[];
  confirm: ConfirmRequest | null;
}

type FeedbackListener = (state: FeedbackState) => void;

class AppFeedbackManager {
  private toasts: ToastItem[] = [];
  private activeConfirm: ConfirmRequest | null = null;
  private listeners: FeedbackListener[] = [];
  private recentFingerprints = new Map<string, number>();

  private notify() {
    const snapshot: FeedbackState = {
      toasts: [...this.toasts],
      confirm: this.activeConfirm
    };
    this.listeners.forEach(l => l(snapshot));
  }

  public subscribe(listener: FeedbackListener): () => void {
    this.listeners.push(listener);
    listener({ toasts: [...this.toasts], confirm: this.activeConfirm });
    return () => {
      this.listeners = this.listeners.filter(l => l !== listener);
    };
  }

  public dismissToast(id: string) {
    this.toasts = this.toasts.filter(t => t.id !== id);
    this.notify();
  }

  public showToast(params: {
    type: FeedbackType;
    title?: string;
    message: string;
    duration?: number;
  }) {
    const cleanMsg = String(params.message || '').trim();
    if (!cleanMsg) return;

    // Evitar carteles duplicados idénticos en menos de 2.5 segundos
    const fp = `${params.type}:${cleanMsg}`;
    const now = Date.now();
    const prev = this.recentFingerprints.get(fp);
    if (prev && now - prev < 2500) {
      return;
    }
    this.recentFingerprints.set(fp, now);

    const defaultTitles: Record<FeedbackType, string> = {
      error: 'Error',
      warning: 'Atención',
      success: 'Operación exitosa',
      info: 'Información'
    };

    const defaultDurations: Record<FeedbackType, number> = {
      error: 7500,
      warning: 5500,
      success: 4200,
      info: 4500
    };

    const id = `toast-${now}-${Math.random().toString(36).substring(2, 6)}`;
    const duration = params.duration ?? defaultDurations[params.type];

    const item: ToastItem = {
      id,
      type: params.type,
      title: params.title || defaultTitles[params.type],
      message: cleanMsg,
      duration
    };

    this.toasts = [item, ...this.toasts].slice(0, 5);
    this.notify();

    if (duration > 0) {
      setTimeout(() => {
        this.dismissToast(id);
      }, duration);
    }
  }

  public error(message: string, title = 'Error en la aplicación') {
    this.showToast({ type: 'error', title, message });
  }

  public warning(message: string, title = 'Atención') {
    this.showToast({ type: 'warning', title, message });
  }

  public success(message: string, title = '¡Listo!') {
    this.showToast({ type: 'success', title, message });
  }

  public info(message: string, title = 'Aviso') {
    this.showToast({ type: 'info', title, message });
  }

  /**
   * Smart alert helper: detects error/warning/success intent from text
   * and renders a native in-app toast instead of browser window.alert().
   */
  public alert(message: string, title?: string) {
    const msg = String(message || '').trim();
    const lower = msg.toLowerCase();

    if (
      lower.includes('error') ||
      lower.includes('no se pudo') ||
      lower.includes('no puede') ||
      lower.includes('incorrecto') ||
      lower.includes('falló')
    ) {
      this.error(msg, title || 'Error');
    } else if (
      lower.includes('atención') ||
      lower.includes('debe ') ||
      lower.includes('requiere') ||
      lower.includes('obligatorio') ||
      lower.includes('no posee') ||
      lower.includes('no hay ') ||
      lower.includes('válido')
    ) {
      this.warning(msg, title || 'Verificá los datos');
    } else if (
      lower.includes('éxito') ||
      lower.includes('exitosa') ||
      lower.includes('completada') ||
      lower.includes('correctamente') ||
      lower.includes('registrado') ||
      lower.includes('cargados') ||
      lower.includes('actualizado')
    ) {
      this.success(msg, title || '¡Operación exitosa!');
    } else {
      this.info(msg, title || 'Aviso del sistema');
    }
  }

  public confirm(input: string | ConfirmOptions): Promise<boolean> {
    const opts: ConfirmOptions = typeof input === 'string' ? { message: input } : input;

    // Si ya había un diálogo pendiente, resolverlo como false antes de abrir el nuevo
    if (this.activeConfirm) {
      this.activeConfirm.resolve(false);
    }

    const lower = opts.message.toLowerCase();
    const inferredVariant: 'danger' | 'warning' | 'primary' =
      opts.variant ||
      (lower.includes('eliminar') || lower.includes('anular') || lower.includes('deshacer') || lower.includes('vaciar') || lower.includes('restaurar')
        ? 'danger'
        : lower.includes('supera') || lower.includes('atención') || lower.includes('reemplazar')
          ? 'warning'
          : 'primary');

    const defaultTitle =
      opts.title ||
      (inferredVariant === 'danger'
        ? 'Confirmar acción'
        : inferredVariant === 'warning'
          ? 'Confirmación requerida'
          : 'Confirmar operación');

    return new Promise<boolean>((resolve) => {
      this.activeConfirm = {
        id: `confirm-${Date.now()}`,
        title: defaultTitle,
        message: opts.message,
        confirmText: opts.confirmText || (inferredVariant === 'danger' ? 'Sí, confirmar' : 'Confirmar'),
        cancelText: opts.cancelText || 'Cancelar',
        variant: inferredVariant,
        resolve: (accepted: boolean) => {
          this.activeConfirm = null;
          this.notify();
          resolve(accepted);
        }
      };
      this.notify();
    });
  }

  public resolveConfirm(accepted: boolean) {
    if (this.activeConfirm) {
      this.activeConfirm.resolve(accepted);
    }
  }
}

export const AppFeedback = new AppFeedbackManager();
