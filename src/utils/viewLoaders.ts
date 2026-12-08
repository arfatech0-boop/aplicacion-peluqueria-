const prefetchedTabs = new Set<string>();

export const tabLoaders = {
  dashboard: () => import('../components/DashboardView').then(m => ({ default: m.DashboardView })),
  pos: () => import('../components/POSView').then(m => ({ default: m.POSView })),
  stock: () => import('../components/StockView').then(m => ({ default: m.StockView })),
  suppliers: () => import('../components/SuppliersView').then(m => ({ default: m.SuppliersView })),
  customers: () => import('../components/CurrentAccountsView').then(m => ({ default: m.CurrentAccountsView })),
  withdrawals: () => import('../components/WithdrawalsView').then(m => ({ default: m.WithdrawalsView })),
  cheques: () => import('../components/ChequesView').then(m => ({ default: m.ChequesView })),
  cash: () => import('../components/CashRegisterView').then(m => ({ default: m.CashRegisterView })),
  search: () => import('../components/AdvancedSearchFilterView').then(m => ({ default: m.AdvancedSearchFilterView })),
  reports: () => import('../components/ReportsView').then(m => ({ default: m.ReportsView })),
  audit: () => import('../components/SecurityAuditView').then(m => ({ default: m.SecurityAuditView })),
  guide: () => import('../components/UserGuideView').then(m => ({ default: m.UserGuideView }))
};

export const modalLoaders = {
  settings: () => import('../components/StoreSettingsModal').then(m => ({ default: m.StoreSettingsModal })),
  cardRates: () => import('../components/CardRatesModal').then(m => ({ default: m.CardRatesModal })),
  users: () => import('../components/UserManagementModal').then(m => ({ default: m.UserManagementModal })),
  clients: () => import('../components/ClientManagementModal').then(m => ({ default: m.ClientManagementModal }))
};

export type TabLoaderKey = keyof typeof tabLoaders;

/**
 * Triggers the dynamic chunk import once for a given tab so switching is instant.
 */
export function prefetchTab(tab: string) {
  if (prefetchedTabs.has(tab)) return;
  const loader = tabLoaders[tab as TabLoaderKey];
  if (!loader) return;
  prefetchedTabs.add(tab);
  loader().catch(() => {
    prefetchedTabs.delete(tab);
  });
}

/**
 * Gently preloads allowed tabs in the background after initial render when the
 * browser is idle and the user does not have Save-Data enabled.
 */
export function scheduleBackgroundPrefetch(tabs: string[]): () => void {
  const conn = (navigator as any).connection;
  if (conn?.saveData) {
    return () => {};
  }

  const priorityOrder: TabLoaderKey[] = [
    'pos',
    'dashboard',
    'stock',
    'customers',
    'cash',
    'suppliers',
    'withdrawals',
    'cheques',
    'search',
    'reports',
    'guide',
    'audit'
  ];

  const orderedTabs = priorityOrder.filter(t => tabs.includes(t));
  let cancelled = false;
  const timers: number[] = [];

  const startPrefetch = () => {
    orderedTabs.forEach((tab, index) => {
      const t = window.setTimeout(() => {
        if (!cancelled) prefetchTab(tab);
      }, index * 220);
      timers.push(t);
    });
  };

  let idleId: number | null = null;
  let delayId: number | null = null;

  if (typeof (window as any).requestIdleCallback === 'function') {
    idleId = (window as any).requestIdleCallback(
      () => {
        if (!cancelled) startPrefetch();
      },
      { timeout: 1500 }
    );
  } else {
    delayId = window.setTimeout(() => {
      if (!cancelled) startPrefetch();
    }, 900);
  }

  return () => {
    cancelled = true;
    if (idleId !== null && typeof (window as any).cancelIdleCallback === 'function') {
      (window as any).cancelIdleCallback(idleId);
    }
    if (delayId !== null) window.clearTimeout(delayId);
    timers.forEach(id => window.clearTimeout(id));
  };
}
