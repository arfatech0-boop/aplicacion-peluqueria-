import React, { useEffect, useState, useRef, Suspense, lazy } from 'react';
import { AppState, SystemUser } from './types';
import { DataService } from './services/dataService';
import { Navbar, ActiveTab } from './components/Navbar';
import { LoginView } from './components/LoginView';
import { Search, Plus, Store, BookOpen } from 'lucide-react';

const DashboardView = lazy(() => import('./components/DashboardView').then(m => ({ default: m.DashboardView })));
const POSView = lazy(() => import('./components/POSView').then(m => ({ default: m.POSView })));
const StockView = lazy(() => import('./components/StockView').then(m => ({ default: m.StockView })));
const SuppliersView = lazy(() => import('./components/SuppliersView').then(m => ({ default: m.SuppliersView })));
const CurrentAccountsView = lazy(() => import('./components/CurrentAccountsView').then(m => ({ default: m.CurrentAccountsView })));
const WithdrawalsView = lazy(() => import('./components/WithdrawalsView').then(m => ({ default: m.WithdrawalsView })));
const ChequesView = lazy(() => import('./components/ChequesView').then(m => ({ default: m.ChequesView })));
const CashRegisterView = lazy(() => import('./components/CashRegisterView').then(m => ({ default: m.CashRegisterView })));
const AdvancedSearchFilterView = lazy(() => import('./components/AdvancedSearchFilterView').then(m => ({ default: m.AdvancedSearchFilterView })));
const ReportsView = lazy(() => import('./components/ReportsView').then(m => ({ default: m.ReportsView })));
const SecurityAuditView = lazy(() => import('./components/SecurityAuditView').then(m => ({ default: m.SecurityAuditView })));
const UserGuideView = lazy(() => import('./components/UserGuideView').then(m => ({ default: m.UserGuideView })));
const StoreSettingsModal = lazy(() => import('./components/StoreSettingsModal').then(m => ({ default: m.StoreSettingsModal })));
const CardRatesModal = lazy(() => import('./components/CardRatesModal').then(m => ({ default: m.CardRatesModal })));
const UserManagementModal = lazy(() => import('./components/UserManagementModal').then(m => ({ default: m.UserManagementModal })));
const ClientManagementModal = lazy(() => import('./components/ClientManagementModal').then(m => ({ default: m.ClientManagementModal })));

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
      DataService.setCurrentSession(currentUser.storeId, currentUser.id);
    }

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

    return () => unsubscribe();
  }, []);

  // Guard activeTab based on user permissions
  useEffect(() => {
    if (!currentUser) return;
    if (currentUser.role === 'superadmin') return;

    const storedPerms = DataService.getUserPermissions(currentUser.id, currentUser.username);
    const activePerms = (Array.isArray(currentUser.permissions) && currentUser.permissions.length > 0)
      ? currentUser.permissions
      : storedPerms;

    const allowed = Array.isArray(activePerms) && activePerms.length > 0
      ? [...activePerms, 'guide']
      : currentUser.role === 'admin' || currentUser.role === 'manager'
        ? ['dashboard', 'pos', 'stock', 'suppliers', 'customers', 'withdrawals', 'cheques', 'cash', 'search', 'reports', 'guide']
        : ['pos', 'cash', 'guide'];

    if (!allowed.includes(activeTab)) {
      setActiveTab((allowed[0] as ActiveTab) || 'pos');
    }
  }, [currentUser, activeTab]);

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
    DataService.setCurrentSession(storeId, fullUser.id);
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
              className="hidden lg:flex items-center justify-center w-9 h-9 rounded-xl bg-white hover:bg-slate-100 text-slate-500 hover:text-indigo-600 border border-slate-200/80 transition-all cursor-pointer"
              title="Manual & Guía Explicativa"
            >
              <BookOpen className="w-4 h-4" />
            </button>

            {/* Primary CTA: Nueva Venta (shown when not already on POS) */}
            {activeTab !== 'pos' && (
              <button
                onClick={() => setActiveTab('pos')}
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
