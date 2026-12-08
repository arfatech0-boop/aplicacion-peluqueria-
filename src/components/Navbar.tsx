import React, { useState } from 'react';
import { 
  LayoutDashboard, 
  ShoppingCart, 
  Package, 
  TrendingUp, 
  Users, 
  PackageMinus, 
  CreditCard, 
  Wallet, 
  Search, 
  BarChart3, 
  Wifi, 
  WifiOff,
  AlertTriangle,
  Store,
  RefreshCw,
  Menu,
  X,
  ChevronRight,
  Settings,
  Building2,
  BookOpen,
  LogOut,
  ShieldCheck
} from 'lucide-react';
import { AppState, SystemUser } from '../types';
import { DataService } from '../services/dataService';
import { AppFeedback } from '../utils/appFeedback';
import { prefetchTab } from '../utils/viewLoaders';

export type ActiveTab = 
  | 'dashboard' 
  | 'pos' 
  | 'stock' 
  | 'suppliers' 
  | 'customers' 
  | 'withdrawals' 
  | 'cheques' 
  | 'cash' 
  | 'search' 
  | 'reports'
  | 'guide'
  | 'audit';

interface NavbarProps {
  activeTab: ActiveTab;
  setActiveTab: (tab: ActiveTab) => void;
  appState: AppState;
  currentUser?: SystemUser | null;
  onOpenSettings?: () => void;
  onOpenCardRates?: () => void;
  onOpenUserManagement?: () => void;
  onLogout?: () => void;
  quickSearchText?: string;
  setQuickSearchText?: (text: string) => void;
}

export const Navbar: React.FC<NavbarProps> = ({ 
  activeTab, 
  setActiveTab, 
  appState,
  currentUser,
  onOpenSettings,
  onOpenCardRates,
  onOpenUserManagement,
  onLogout
}) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const lowStockCount = appState.products.filter(p => p.stock <= p.minStock).length;
  const isConnected = DataService.isRealtimeConnected();
  const pendingOfflineCount = DataService.getOfflinePendingCount();

  const handleForceSync = async () => {
    setIsSyncing(true);
    const res = await DataService.forceSyncNow();
    setIsSyncing(false);
    if (!res.success) {
      AppFeedback.error(res.error || 'No se pudo sincronizar con la nube.');
    } else {
      AppFeedback.success('Todos los cambios pendientes se sincronizaron correctamente.', '¡Sincronización completa!');
    }
  };

  const handleResetDemo = async () => {
    const ok = await AppFeedback.confirm({
      title: 'Restaurar datos demo',
      message: '¿Desea restaurar los datos de demostración iniciales?',
      confirmText: 'Restaurar',
      variant: 'danger'
    });
    if (ok) {
      DataService.resetDemo();
      AppFeedback.info('Los datos de demostración fueron restaurados.', 'Demo restaurada');
    }
  };

  const navItems = [
    { id: 'dashboard', label: 'Dashboard General', icon: LayoutDashboard, section: 'Operación' },
    { id: 'pos', label: 'Punto de Venta (POS)', icon: ShoppingCart, highlight: true, section: 'Operación' },
    { id: 'cash', label: 'Control de Caja Diaria', icon: Wallet, section: 'Operación' },
    { id: 'stock', label: 'Stock & Inventario', icon: Package, badge: lowStockCount > 0 ? lowStockCount : undefined, section: 'Catálogo & Clientes' },
    { id: 'suppliers', label: 'Proveedores & Precios', icon: TrendingUp, section: 'Catálogo & Clientes' },
    { id: 'customers', label: 'Cuentas Corrientes', icon: Users, section: 'Catálogo & Clientes' },
    { id: 'withdrawals', label: 'Mercadería Retirada', icon: PackageMinus, section: 'Catálogo & Clientes' },
    { id: 'cheques', label: 'Cartera de Cheques', icon: CreditCard, section: 'Finanzas & Análisis' },
    { id: 'search', label: 'Buscador Avanzado', icon: Search, section: 'Finanzas & Análisis' },
    { id: 'reports', label: 'Reportes PDF / Excel', icon: BarChart3, section: 'Finanzas & Análisis' },
    { id: 'audit', label: 'Auditoría & Seguridad', icon: ShieldCheck, section: 'Finanzas & Análisis' },
    { id: 'guide', label: 'Guía & Manual de Uso', icon: BookOpen, section: 'Soporte' },
  ];

  const allowedTabs: string[] = React.useMemo(() => {
    if (!currentUser) return ['pos', 'guide'];
    // Superadmin always has access to all modules
    if (currentUser.role === 'superadmin') {
      const base = ['dashboard', 'pos', 'stock', 'suppliers', 'customers', 'withdrawals', 'cheques', 'cash', 'search', 'reports', 'guide'];
      if (currentUser.username?.toLowerCase() === 'admin') {
        base.push('audit');
      }
      return base;
    }

    // Check if user has explicit granular permissions (from object or persistent storage)
    const storedPerms = DataService.getUserPermissions(currentUser.id, currentUser.username);
    const activePerms = (Array.isArray(currentUser.permissions) && currentUser.permissions.length > 0)
      ? currentUser.permissions
      : storedPerms;

    if (Array.isArray(activePerms) && activePerms.length > 0) {
      return [...activePerms, 'guide'];
    }

    if (currentUser.role === 'admin' || currentUser.role === 'manager') {
      return ['dashboard', 'pos', 'stock', 'suppliers', 'customers', 'withdrawals', 'cheques', 'cash', 'search', 'reports', 'guide'];
    }
    // Default cashier
    return ['pos', 'cash', 'guide'];
  }, [currentUser]);

  const visibleNavItems = navItems.filter(item => allowedTabs.includes(item.id));

  return (
    <>
      {/* Mobile Header Topbar (visible only on lg:hidden) */}
      <header className="lg:hidden bg-slate-900 text-white border-b border-slate-800 p-3 flex items-center justify-between sticky top-0 z-40">
        <div className="flex items-center space-x-2">
          <Store className="w-5 h-5 text-indigo-400 flex-shrink-0" />
          <span className="font-bold text-sm tracking-tight text-indigo-400 uppercase truncate max-w-[130px]">
            {appState.storeInfo.name}
          </span>
          {!isConnected && (
            <span className="flex items-center space-x-1 px-1.5 py-0.5 rounded bg-amber-950/80 border border-amber-500/50 text-[10px] text-amber-300 font-bold">
              <WifiOff className="w-3 h-3" />
              <span>Offline</span>
            </span>
          )}
        </div>
        <div className="flex items-center space-x-1.5">
          {onOpenSettings && (
            <button
              onClick={onOpenSettings}
              className="p-1.5 rounded text-indigo-300 hover:text-white bg-indigo-900/40 hover:bg-indigo-800 border border-indigo-700/50"
              title="Configurar Comercio / Rubro"
            >
              <Settings className="w-4 h-4" />
            </button>
          )}
          <button
            onClick={() => setActiveTab('pos')}
            className="px-2.5 py-1 bg-indigo-600 text-white rounded text-xs font-bold"
          >
            + POS
          </button>
          <button
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            className="p-1.5 rounded text-slate-300 hover:text-white hover:bg-slate-800"
          >
            {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </header>

      {/* Mobile Drawer Navigation */}
      {mobileMenuOpen && (
        <div className="lg:hidden bg-slate-900 text-white border-b border-slate-800 px-4 py-3 space-y-1 sticky top-12 z-30">
          {onOpenUserManagement && (currentUser?.role === 'superadmin' || currentUser?.role === 'admin') && (
            <button
              onClick={() => {
                onOpenUserManagement();
                setMobileMenuOpen(false);
              }}
              className="w-full flex items-center justify-between px-3 py-2 rounded-md text-xs font-bold bg-purple-950/70 text-purple-200 border border-purple-700/60 mb-1.5"
            >
              <div className="flex items-center space-x-2">
                <Users className="w-4 h-4 text-purple-400" />
                <span>Usuarios & Permisos</span>
              </div>
              <ChevronRight className="w-3.5 h-3.5 text-purple-300" />
            </button>
          )}

          {onOpenCardRates && (
            <button
              onClick={() => {
                onOpenCardRates();
                setMobileMenuOpen(false);
              }}
              className="w-full flex items-center justify-between px-3 py-2 rounded-md text-xs font-bold bg-indigo-900/50 text-amber-300 border border-indigo-500/40 mb-1.5"
            >
              <div className="flex items-center space-x-2">
                <CreditCard className="w-4 h-4 text-amber-400" />
                <span>Intereses & Cuotas Tarjetas</span>
              </div>
              <ChevronRight className="w-4 h-4 text-amber-300" />
            </button>
          )}

          {onOpenSettings && (
            <button
              onClick={() => {
                onOpenSettings();
                setMobileMenuOpen(false);
              }}
              className="w-full flex items-center justify-between px-3 py-2 rounded-md text-xs font-bold bg-indigo-900/30 text-indigo-300 border border-indigo-500/30 mb-2"
            >
              <div className="flex items-center space-x-2">
                <Settings className="w-4 h-4 text-indigo-400" />
                <span>Configurar Comercio ({appState.storeInfo.businessType || 'Multirrubro'})</span>
              </div>
              <ChevronRight className="w-4 h-4" />
            </button>
          )}

          {visibleNavItems.map(item => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                onTouchStart={() => prefetchTab(item.id)}
                onClick={() => {
                  setActiveTab(item.id as ActiveTab);
                  setMobileMenuOpen(false);
                }}
                className={`w-full flex items-center justify-between px-3 py-2 rounded-md text-xs font-medium transition-colors ${
                  isActive ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-white hover:bg-slate-800'
                }`}
              >
                <div className="flex items-center space-x-3">
                  <span className={`w-2 h-2 rounded-full ${isActive ? 'bg-indigo-500' : 'bg-slate-700'}`} />
                  <Icon className="w-4 h-4 text-slate-400" />
                  <span>{item.label}</span>
                </div>
                {item.badge && (
                  <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-500 text-slate-950">
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}

          {onLogout && (
            <button
              onClick={() => {
                onLogout();
                setMobileMenuOpen(false);
              }}
              className="w-full flex items-center justify-between px-3 py-2 rounded-md text-xs font-bold bg-red-950/60 text-red-300 border border-red-800/50 mt-2"
            >
              <div className="flex items-center space-x-2">
                <LogOut className="w-4 h-4 text-red-400" />
                <span>Cerrar Sesión / Salir</span>
              </div>
            </button>
          )}
        </div>
      )}

      {/* Desktop Sidebar Navigation (visible on lg:flex) */}
      <aside className="hidden lg:flex w-[264px] bg-[#0A0E17] flex-shrink-0 flex-col h-screen sticky top-0 border-r border-white/[0.07] text-white select-none z-20 relative overflow-hidden">
        {/* Subtle top ambient indigo glow */}
        <div className="absolute -top-20 -left-16 w-56 h-56 bg-indigo-600/15 rounded-full blur-3xl pointer-events-none" />

        {/* Brand Header */}
        <div className="p-4 border-b border-white/[0.06] relative z-10">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center space-x-3 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 flex items-center justify-center text-white flex-shrink-0 shadow-lg shadow-indigo-500/25 ring-1 ring-white/20">
                <Store className="w-4.5 h-4.5" />
              </div>
              <div className="min-w-0">
                <h1 className="text-white font-bold text-[13px] tracking-tight leading-tight truncate">
                  {appState.storeInfo.name}
                </h1>
                <span className="text-slate-400 text-[10px] font-medium truncate block mt-0.5">
                  {appState.storeInfo.businessType || 'Comercio Multirrubro'}
                </span>
              </div>
            </div>
            {onOpenSettings && (
              <button
                onClick={onOpenSettings}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] transition-colors flex-shrink-0"
                title="Configurar Comercio / Rubro"
              >
                <Settings className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Grouped Sidebar Nav Items */}
        <nav className="flex-1 px-3 py-3 space-y-4 overflow-y-auto relative z-10">
          {['Operación', 'Catálogo & Clientes', 'Finanzas & Análisis', 'Soporte'].map(sectionName => {
            const sectionItems = visibleNavItems.filter(item => item.section === sectionName);
            if (sectionItems.length === 0) return null;
            return (
              <div key={sectionName} className="space-y-0.5">
                <div className="px-2.5 pb-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-slate-500">
                  {sectionName}
                </div>
                {sectionItems.map(item => {
                  const Icon = item.icon;
                  const isActive = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      onMouseEnter={() => prefetchTab(item.id)}
                      onFocus={() => prefetchTab(item.id)}
                      onClick={() => setActiveTab(item.id as ActiveTab)}
                      className={`relative w-full flex items-center justify-between px-2.5 py-2 rounded-xl text-[12.5px] font-medium transition-all duration-150 group ${
                        isActive
                          ? 'bg-indigo-500/15 text-white border border-indigo-500/30 shadow-sm'
                          : 'text-slate-400 hover:text-slate-100 hover:bg-white/[0.04] border border-transparent'
                      }`}
                    >
                      {isActive && (
                        <span className="absolute left-0 top-1/2 -translate-y-1/2 w-1 h-4 bg-indigo-400 rounded-r-full shadow-[0_0_8px_rgba(129,140,248,0.8)]" />
                      )}
                      <div className="flex items-center space-x-2.5 min-w-0 pl-0.5">
                        <Icon className={`w-4 h-4 flex-shrink-0 transition-colors ${isActive ? 'text-indigo-400' : 'text-slate-500 group-hover:text-slate-300'}`} />
                        <span className="truncate">{item.label}</span>
                      </div>
                      {item.badge ? (
                        <span className="px-1.5 py-0.5 rounded-md text-[10px] font-bold font-mono bg-amber-500/20 text-amber-300 border border-amber-500/30">
                          {item.badge}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </nav>

        {/* Compact Utility Dock + Sync + User Profile */}
        <div className="p-3 border-t border-white/[0.06] bg-black/20 space-y-2.5 relative z-10">
          {/* Sleek Quick Tools Row */}
          <div className="grid grid-cols-3 gap-1.5">
            {onOpenSettings && (
              <button
                onClick={onOpenSettings}
                className="flex flex-col items-center justify-center py-2 px-1 rounded-xl bg-white/[0.03] hover:bg-white/[0.08] border border-white/[0.06] text-slate-300 hover:text-white transition-all text-[10px] font-semibold gap-1"
                title="Ajustes, Datos & AFIP"
              >
                <Building2 className="w-3.5 h-3.5 text-indigo-400" />
                <span>Ajustes</span>
              </button>
            )}
            {onOpenCardRates && (
              <button
                onClick={onOpenCardRates}
                className="flex flex-col items-center justify-center py-2 px-1 rounded-xl bg-white/[0.03] hover:bg-white/[0.08] border border-white/[0.06] text-slate-300 hover:text-white transition-all text-[10px] font-semibold gap-1"
                title="Intereses & Cuotas Tarjetas"
              >
                <CreditCard className="w-3.5 h-3.5 text-amber-400" />
                <span>Tarjetas</span>
              </button>
            )}
            {onOpenUserManagement && (currentUser?.role === 'superadmin' || currentUser?.role === 'admin') && (
              <button
                onClick={onOpenUserManagement}
                className="flex flex-col items-center justify-center py-2 px-1 rounded-xl bg-white/[0.03] hover:bg-white/[0.08] border border-white/[0.06] text-slate-300 hover:text-white transition-all text-[10px] font-semibold gap-1"
                title="Usuarios & Permisos"
              >
                <Users className="w-3.5 h-3.5 text-violet-400" />
                <span>Usuarios</span>
              </button>
            )}
          </div>

          {/* Connection Status Pill */}
          <div className={`px-2.5 py-2 rounded-xl border text-xs flex items-center justify-between ${
            !isConnected 
              ? 'bg-amber-500/10 border-amber-500/30 text-amber-200' 
              : pendingOfflineCount > 0 
                ? 'bg-indigo-500/10 border-indigo-500/30 text-indigo-200' 
                : 'bg-emerald-500/10 border-emerald-500/20 text-emerald-300'
          }`}>
            <div className="flex items-center space-x-2 min-w-0">
              {isConnected ? (
                <span className="relative flex h-2 w-2 flex-shrink-0">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
                </span>
              ) : (
                <WifiOff className="w-3.5 h-3.5 text-amber-400 flex-shrink-0 animate-pulse" />
              )}
              <div className="min-w-0">
                <span className="text-[11px] font-semibold block truncate">
                  {isConnected ? 'Sincronizado' : 'Modo Offline'}
                </span>
                {pendingOfflineCount > 0 && (
                  <span className="text-[9px] text-amber-300 block">
                    {pendingOfflineCount} pendiente{pendingOfflineCount > 1 ? 's' : ''}
                  </span>
                )}
              </div>
            </div>

            <div className="flex items-center space-x-1">
              {pendingOfflineCount > 0 && isConnected && (
                <button
                  onClick={handleForceSync}
                  disabled={isSyncing}
                  className="px-2 py-0.5 bg-indigo-600 hover:bg-indigo-500 text-white text-[10px] font-bold rounded-md transition-colors"
                  title="Sincronizar cambios pendientes"
                >
                  {isSyncing ? '...' : 'Subir'}
                </button>
              )}
              {currentUser?.role === 'superadmin' && (
                <button
                  onClick={handleResetDemo}
                  className="text-slate-500 hover:text-rose-400 p-1 rounded-md hover:bg-white/[0.06] transition-colors"
                  title="Restaurar datos demo (Solo Superadmin)"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* User Profile & Logout Box */}
          {currentUser && (
            <div className="pt-2.5 border-t border-slate-800/80 flex items-center justify-between">
              <div className="flex items-center space-x-2.5 min-w-0">
                <div className="w-8 h-8 rounded-full bg-gradient-to-tr from-indigo-600 to-violet-500 flex items-center justify-center font-bold text-white text-xs shadow-sm">
                  {currentUser.name ? currentUser.name.charAt(0).toUpperCase() : 'U'}
                </div>
                <div className="min-w-0">
                  <span className="text-xs font-bold text-white block truncate leading-tight">
                    {currentUser.name || currentUser.username}
                  </span>
                  <span className={`text-[10px] font-extrabold uppercase px-1.5 py-0.5 rounded inline-block leading-none mt-0.5 ${
                    currentUser.role === 'superadmin' ? 'bg-purple-950 text-purple-300 border border-purple-700/50' :
                    currentUser.role === 'admin' ? 'bg-indigo-950 text-indigo-300 border border-indigo-700/50' :
                    'bg-slate-800 text-slate-300 border border-slate-700'
                  }`}>
                    {currentUser.role}
                  </span>
                </div>
              </div>
              {onLogout && (
                <button
                  onClick={onLogout}
                  className="p-1.5 text-slate-400 hover:text-rose-400 hover:bg-rose-950/40 rounded-lg transition-colors border border-transparent hover:border-rose-900/40"
                  title="Cerrar sesión"
                >
                  <LogOut className="w-4 h-4" />
                </button>
              )}
            </div>
          )}
        </div>
      </aside>
    </>
  );
};

