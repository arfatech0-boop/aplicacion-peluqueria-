import React, { useEffect, useState, useRef, Suspense, lazy } from 'react';
import { AppState, SystemUser } from './types';
import { DataService } from './services/dataService';
import { Navbar, ActiveTab } from './components/Navbar';
import { LoginView } from './components/LoginView';
import { Search, Plus, Store, BookOpen, WifiOff, RefreshCw } from 'lucide-react';
import { modalLoaders, prefetchTab, scheduleBackgroundPrefetch, tabLoaders } from './utils/viewLoaders';
import { AppFeedback } from './utils/appFeedback';

const DashboardView = lazy(tabLoaders.dashboard);
const POSView = lazy(tabLoaders.pos);
const StockView = lazy(tabLoaders.stock);
const SuppliersView = lazy(tabLoaders.suppliers);
const CurrentAccountsView = lazy(tabLoaders.customers);
const WithdrawalsView = lazy(tabLoaders.withdrawals);
const ChequesView = lazy(tabLoaders.cheques);
const CashRegisterView = lazy(tabLoaders.cash);
const AdvancedSearchFilterView = lazy(tabLoaders.search);
const ReportsView = lazy(tabLoaders.reports);
const SecurityAuditView = lazy(tabLoaders.audit);
const UserGuideView = lazy(tabLoaders.guide);
const StoreSettingsModal = lazy(modalLoaders.settings);
const CardRatesModal = lazy(modalLoaders.cardRates);
const UserManagementModal = lazy(modalLoaders.users);
const ClientManagementModal = lazy(modalLoaders.clients);

function getAllowedTabsForUser(user: SystemUser): string[] {
  if (user.role === 'superadmin') {
    const base = ['dashboard', 'pos', 'stock', 'suppliers', 'customers', 'withdrawals', 'cheques', 'cash', 'search', 'reports', 'guide'];
    if (user.username?.toLowerCase() === 'admin') {
      base.push('audit');
    }
    return base;
  }

  if (Array.isArray(user.permissions)) {
    return [...user.permissions, 'guide'];
  }

  const storedPerms = DataService.getUserPermissions(user.id, user.username);
  if (Array.isArray(storedPerms) && storedPerms.length > 0) {
    return [...storedPerms, 'guide'];
  }

  return user.role === 'admin' || user.role === 'manager'
    ? ['dashboard', 'pos', 'stock', 'suppliers', 'customers', 'withdrawals', 'cheques', 'cash', 'search', 'reports', 'guide']
    : ['pos', 'cash', 'guide'];
}

export default function App() {
  const [appState, setAppState] = useState<AppState>(DataService.getState());
  const [activeTab, setActiveTabState] = useState<ActiveTab>(() => {
    try {
      const saved = localStorage.getItem('gc_active_tab');
      return (saved as ActiveTab) || 'pos';
    } catch (e) {
      return 'pos';
    }
  });

  const setActiveTab = (tab: ActiveTab) => {
    setActiveTabState(tab);
    try {
      localStorage.setItem('gc_active_tab', tab);
    } catch (e) {}
  };
  const [quickSearch, setQuickSearch] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [cardRatesOpen, setCardRatesOpen] = useState(false);
  const [usersModalOpen, setUsersModalOpen] = useState(false);
  const [clientsModalOpen, setClientsModalOpen] = useState(false);

  // Active Authenticated User Session
  const [currentUser, setCurrentUser] = useState<SystemUser | null>(() => {
    try {
      const saved = localStorage.getItem('gc_current_user');
      return saved ? JSON.parse(saved) : null;
    } catch (e) {
      return null;
    }
  });

  const currentUserRef = useRef<SystemUser | null>(currentUser);
  currentUserRef.current = currentUser;

  const handleLogout = () => {
    currentUserRef.current = null;
    localStorage.removeItem('gc_current_user');
    setCurrentUser(null);
    DataService.clearSession();
  };

  useEffect(() => {
    // Asegurar que la sesión de tienda esté sincronizada si ya había un usuario logueado
    if (currentUser?.storeId) {
      DataService.setCurrentSession(currentUser.storeId, currentUser.id, DataService.getSessionToken());
    }

    let cancelled = false;
    const verifyActiveSession = async () => {
      if (!currentUserRef.current) return;
      const validation = await DataService.validateSession();
      if (cancelled || !currentUserRef.current) return;
      if (!validation.valid && !validation.legacyMode) {
        handleLogout();
        AppFeedback.info(
          validation.error || 'Tu sesión expiró o fue revocada. Ingresá nuevamente para continuar.',
          'Sesión finalizada'
        );
        return;
      }
      if (validation.valid && validation.user) {
        const syncedUser: SystemUser = {
          ...currentUserRef.current,
          ...validation.user,
          permissions: (Array.isArray(validation.user.permissions) && validation.user.permissions.length > 0)
            ? validation.user.permissions
            : currentUserRef.current.permissions
        };
        currentUserRef.current = syncedUser;
        setCurrentUser(syncedUser);
        localStorage.setItem('gc_current_user', JSON.stringify(syncedUser));
      }
    };

    void verifyActiveSession();

    // Initialize data service & real-time SSE listener
    DataService.init();

    const unsubscribe = DataService.subscribe(newState => {
      setAppState(newState);
      // Synchronize currentUser state if updated
      const activeUser = currentUserRef.current;
      const stored = localStorage.getItem('gc_current_user');
      if (activeUser && stored) {
        let updated = newState.users?.find(u => u.id === activeUser.id || u.username.toLowerCase() === activeUser.username.toLowerCase());
        if (updated) {
          const storedPerms = DataService.getUserPermissions(updated.id, updated.username);
          if (storedPerms && (!updated.permissions || updated.permissions.length === 0)) {
            updated = { ...updated, permissions: storedPerms };
          }
          if (!updated.active) {
            handleLogout();
          } else if (
            updated.name !== activeUser.name || 
            updated.role !== activeUser.role || 
            JSON.stringify(updated.permissions) !== JSON.stringify(activeUser.permissions)
          ) {
            setCurrentUser(updated);
            localStorage.setItem('gc_current_user', JSON.stringify(updated));
          }
        }
      }
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  // Guard activeTab based on user permissions
  useEffect(() => {
    if (!currentUser) return;
    if (currentUser.role === 'superadmin') return;

    const allowed = getAllowedTabsForUser(currentUser);
    if (!allowed.includes(activeTab)) {
      setActiveTab((allowed[0] as ActiveTab) || 'pos');
    }
  }, [currentUser, activeTab]);

  // Preload permitted tabs quietly in background when browser is idle
  useEffect(() => {
    if (!currentUser) return;
    const allowed = getAllowedTabsForUser(currentUser);
    return scheduleBackgroundPrefetch(allowed);
  }, [currentUser?.id, currentUser?.role, currentUser?.permissions]);

  const handleLogin = (user: SystemUser, storeId: string) => {
    const storedPerms = DataService.getUserPermissions(user.id, user.username);
    const fullUser: SystemUser = {
      ...user,
      permissions: (Array.isArray(user.permissions) && user.permissions.length > 0)
        ? user.permissions
        : storedPerms || user.permissions
    };
    currentUserRef.current = fullUser;
    setCurrentUser(fullUser);
    DataService.setCurrentSession(storeId, fullUser.id, DataService.getSessionToken());
    localStorage.setItem('gc_current_user', JSON.stringify(fullUser));
  };

  const handleCreateStore = async (newStore: any, adminUser: SystemUser) => {
    const updatedStores = [...(appState.stores || []), newStore];
    const updatedUsers = [...(appState.users || []), adminUser];
    
    setAppState(prev => ({
      ...prev,
      stores: updatedStores,
      users: updatedUsers
    }));
    
    await DataService.saveStore(newStore);
    await DataService.saveUser(adminUser);
    await DataService.saveStoreInfo({
      storeId: newStore.id,
      name: newStore.name,
      cuit: newStore.cuit,
      businessType: newStore.businessType,
      customCategories: ['General'],
      currencySymbol: '$',
      invoicePrefix: '0001',
      defaultTaxRate: 21,
      cashDiscountPercent: 5,
      cardSurchargePercent: 10,
      defaultCounterInvoiceType: 'FACTURA_B',
      defaultCurrentAccountInvoiceType: 'REMITO',
      defaultRespInscriptoInvoiceType: 'FACTURA_A',
      afipPointOfSale: '0001'
    });

    handleLogin(adminUser, newStore.id);
  };

  const lowStockCount = appState.products.filter(p => p.stock <= p.minStock).length;

  const handleQuickSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (quickSearch.trim()) {
      setActiveTab('search');
    }
  };

  if (!currentUser) {
    return (
      <LoginView 
        appState={appState} 
        onLogin={handleLogin}
        onCreateStore={handleCreateStore}
      />
    );
  }

  return (
    <div className="flex flex-col lg:flex-row h-screen w-full bg-[#F6F8FB] font-sans text-slate-900 overflow-hidden">
      {/* Sidebar Navigation */}
      <Navbar 
        activeTab={activeTab} 
        setActiveTab={setActiveTab} 
        appState={appState} 
        currentUser={currentUser}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenCardRates={() => setCardRatesOpen(true)}
        onOpenUserManagement={() => setUsersModalOpen(true)}
        onLogout={handleLogout}
      />

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col h-full min-w-0 overflow-hidden">
        {/* Clean Modern Glass Topbar */}
        <header className="h-[60px] glass-topbar flex items-center justify-between px-4 sm:px-6 flex-shrink-0 z-10">
          <form onSubmit={handleQuickSearchSubmit} className="flex-1 max-w-md">
            <div className="relative group">
              <Search className="w-4 h-4 text-slate-400 group-focus-within:text-indigo-500 transition-colors absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Buscar producto, SKU, código de barras o cliente..."
                value={quickSearch}
                onChange={e => setQuickSearch(e.target.value)}
                className="w-full pl-10 pr-16 py-2 bg-slate-100/80 hover:bg-slate-200/50 focus:bg-white border border-transparent focus:border-indigo-500/40 rounded-xl text-xs sm:text-[13px] transition-all focus:outline-none focus:ring-4 focus:ring-indigo-500/10 font-medium text-slate-800 placeholder:text-slate-400"
              />
              <span className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded-md bg-white border border-slate-200/80 text-[10px] font-mono font-semibold text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none shadow-2xs">
                ↵ Enter
              </span>
            </div>
          </form>

          <div className="flex items-center space-x-2 sm:space-x-2.5 ml-4">
            {/* Superadmin Multi-Tenant Client Manager */}
            {currentUser.role === 'superadmin' && (
              <button
                onClick={() => setClientsModalOpen(true)}
                className="hidden md:flex items-center space-x-1.5 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200/80 text-slate-700 border border-slate-200/80 transition-all text-xs font-semibold cursor-pointer"
                title="Gestión de Comercios / Clientes SaaS"
              >
                <Store className="w-3.5 h-3.5 text-indigo-600" />
                <span>Comercios</span>
              </button>
            )}

            {/* Subtle Low Stock Indicator */}
            {lowStockCount > 0 && (
              <button
                onClick={() => setActiveTab('stock')}
                onMouseEnter={() => prefetchTab('stock')}
                className="hidden sm:flex items-center space-x-1.5 px-2.5 py-1.5 rounded-xl bg-amber-50/90 hover:bg-amber-100 text-amber-800 border border-amber-200/70 transition-colors text-xs font-semibold cursor-pointer"
                title="Ver productos con stock bajo"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                <span>{lowStockCount} Bajo Stock</span>
              </button>
            )}

            {/* Manual Icon Button */}
            <button
              onClick={() => setActiveTab('guide')}
              onMouseEnter={() => prefetchTab('guide')}
              className="hidden lg:flex items-center justify-center w-9 h-9 rounded-xl bg-white hover:bg-slate-100 text-slate-500 hover:text-indigo-600 border border-slate-200/80 transition-all cursor-pointer"
              title="Manual & Guía Explicativa"
            >
              <BookOpen className="w-4 h-4" />
            </button>

            {/* Primary CTA: Nueva Venta (shown when not already on POS) */}
            {activeTab !== 'pos' && (
              <button
                onClick={() => setActiveTab('pos')}
                onMouseEnter={() => prefetchTab('pos')}
                className="px-3.5 py-2 bg-slate-900 hover:bg-indigo-600 text-white rounded-xl text-xs font-bold shadow-sm transition-all flex items-center space-x-1.5 cursor-pointer active:scale-[0.98]"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Nueva Venta</span>
              </button>
            )}
          </div>
        </header>

        {/* Dashboard / View Content Canvas */}
        <main className="flex-1 p-4 sm:p-6 lg:p-7 overflow-y-auto">
          <div className="max-w-[1600px] mx-auto w-full">
          {(DataService.isNetworkDegraded() || DataService.getOfflinePendingCount() > 0) && (
            <div className="mb-4 px-4 py-3 rounded-2xl bg-amber-50 border border-amber-300/80 text-amber-950 flex flex-col sm:flex-row sm:items-center justify-between gap-2 shadow-xs">
              <div className="flex items-center gap-2.5 text-xs">
                <WifiOff className="w-4 h-4 text-amber-600 flex-shrink-0 animate-pulse" />
                <div>
                  <span className="font-bold">
                    {!DataService.isRealtimeConnected() ? 'Sin conexión a internet.' : 'Conexión inestable con el servidor.'}
                  </span>{' '}
                  <span className="text-amber-800">
                    Tus operaciones se guardan en este equipo y se subirán automáticamente al estabilizarse la red.
                    {DataService.getOfflinePendingCount() > 0 && ` (${DataService.getOfflinePendingCount()} pendiente${DataService.getOfflinePendingCount() > 1 ? 's' : ''})`}
                  </span>
                </div>
              </div>
              {DataService.getOfflinePendingCount() > 0 && DataService.isRealtimeConnected() && (
                <button
                  type="button"
                  onClick={() => void DataService.forceSyncNow()}
                  className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-bold flex items-center gap-1.5 self-start sm:self-auto cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Reintentar ahora</span>
                </button>
              )}
            </div>
          )}
          <Suspense fallback={
            <div className="flex items-center justify-center py-20 text-slate-400 text-xs font-semibold">
              Cargando módulo...
            </div>
          }>
          {activeTab === 'dashboard' && (
            <DashboardView appState={appState} setActiveTab={setActiveTab} />
          )}

          {activeTab === 'pos' && (
            <POSView appState={appState} onOpenCardRates={() => setCardRatesOpen(true)} />
          )}

          {activeTab === 'stock' && (
            <StockView appState={appState} currentUser={currentUser} />
          )}

          {activeTab === 'suppliers' && (
            <SuppliersView appState={appState} />
          )}

          {activeTab === 'customers' && (
            <CurrentAccountsView appState={appState} setActiveTab={setActiveTab} />
          )}

          {activeTab === 'withdrawals' && (
            <WithdrawalsView appState={appState} />
          )}

          {activeTab === 'cheques' && (
            <ChequesView appState={appState} />
          )}

          {activeTab === 'cash' && (
            <CashRegisterView appState={appState} />
          )}

          {activeTab === 'search' && (
            <AdvancedSearchFilterView appState={appState} initialQuery={quickSearch} />
          )}

          {activeTab === 'reports' && (
            <ReportsView appState={appState} />
          )}

          {activeTab === 'audit' && currentUser.role === 'superadmin' && currentUser.username.toLowerCase() === 'admin' && (
            <SecurityAuditView currentUser={currentUser} />
          )}

          {activeTab === 'guide' && (
            <UserGuideView appState={appState} setActiveTab={setActiveTab} />
          )}
          </Suspense>
          </div>
        </main>

        {/* Minimalist Hairline Footer */}
        <footer className="h-7 bg-white/70 text-slate-400 px-4 sm:px-6 flex items-center justify-between text-[10px] flex-shrink-0 border-t border-slate-200/70 select-none">
          <div className="flex items-center space-x-3">
            <span className="flex items-center font-medium text-slate-500">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 mr-1.5" />
              {appState.storeInfo.name}
            </span>
            <span className="text-slate-300">·</span>
            <span className="font-mono text-slate-400">Sesión: {currentUser.username}</span>
          </div>
          <div className="flex items-center space-x-3 font-mono text-slate-400">
            <span className="hidden sm:inline">Gestión Comercio Cloud</span>
            <span>{new Date().toLocaleDateString('es-AR')}</span>
          </div>
        </footer>
      </div>

      <Suspense fallback={null}>
        {settingsOpen && (
          <StoreSettingsModal
            isOpen={settingsOpen}
            onClose={() => setSettingsOpen(false)}
            storeInfo={appState.storeInfo}
            currentUser={currentUser}
          />
        )}

        {cardRatesOpen && (
          <CardRatesModal
            isOpen={cardRatesOpen}
            onClose={() => setCardRatesOpen(false)}
            storeInfo={appState.storeInfo}
          />
        )}

        {usersModalOpen && (
          <UserManagementModal
            isOpen={usersModalOpen}
            onClose={() => setUsersModalOpen(false)}
            appState={appState}
            currentUser={currentUser}
          />
        )}

        {clientsModalOpen && (
          <ClientManagementModal
            isOpen={clientsModalOpen}
            onClose={() => setClientsModalOpen(false)}
            appState={appState}
          />
        )}
      </Suspense>
    </div>
  );
}
