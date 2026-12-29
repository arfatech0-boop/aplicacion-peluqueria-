import React, { useEffect, useMemo, useState } from 'react';
import {
  ShieldAlert,
  ShieldCheck,
  Users,
  Download,
  RefreshCw,
  Search,
  AlertTriangle,
  FileWarning,
  Clock,
  Store,
  Lock,
  Filter
} from 'lucide-react';
import { AuditCategory, AuditLogEntry, AuditSeverity, StoreAccount, SystemUser } from '../types';
import { DataService } from '../services/dataService';

interface SecurityAuditViewProps {
  currentUser: SystemUser;
}

const CATEGORY_LABELS: Record<AuditCategory, string> = {
  auth: 'Accesos / Login',
  export: 'Exportación / Posible Fuga',
  sale: 'Ventas y Anulaciones',
  customer: 'Clientes y Cta. Cte.',
  stock: 'Inventario y Precios',
  user: 'Usuarios y Permisos',
  settings: 'Configuración',
  security: 'Seguridad',
  error: 'Errores del Sistema'
};

export const SecurityAuditView: React.FC<SecurityAuditViewProps> = ({ currentUser }) => {
  const isPrincipalAdmin =
    currentUser?.role === 'superadmin' &&
    currentUser?.username?.toLowerCase() === 'admin';

  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [allUsers, setAllUsers] = useState<SystemUser[]>([]);
  const [allStores, setAllStores] = useState<StoreAccount[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [auditLimit, setAuditLimit] = useState<number>(2000);

  // Filters
  const [selectedUser, setSelectedUser] = useState<string>('ALL');
  const [selectedStore, setSelectedStore] = useState<string>('ALL');
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [selectedSeverity, setSelectedSeverity] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  const loadAuditData = async () => {
    if (!isPrincipalAdmin) return;
    setIsLoading(true);
    setErrorMsg('');
    try {
      const res = await DataService.fetchSecurityAuditData(currentUser.username, auditLimit);
      if (!res.success) {
        setErrorMsg(res.error || 'No se pudo cargar la auditoría.');
      } else {
        setLogs(res.logs);
        setAllUsers(res.users);
        setAllStores(res.stores);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Error al consultar la auditoría.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadAuditData();
  }, [isPrincipalAdmin, auditLimit]);

  const storeNameMap = useMemo(() => {
    const map = new Map<string, string>();
    allStores.forEach(s => map.set(s.id, s.name));
    return map;
  }, [allStores]);

  // Per-user security metrics
  const userMetrics = useMemo(() => {
    return allUsers.map(u => {
      const uLogs = logs.filter(l => l.username.toLowerCase() === u.username.toLowerCase());
      const exportCount = uLogs.filter(l => l.category === 'export').length;
      const criticalCount = uLogs.filter(l => l.severity === 'critical').length;
      const warningCount = uLogs.filter(l => l.severity === 'warning').length;
      const lastEvent = uLogs[0]?.timestamp || u.lastLogin || null;
      return {
        user: u,
        storeName: (u.storeId && storeNameMap.get(u.storeId)) || u.storeId || 'Global',
        totalEvents: uLogs.length,
        exportCount,
        criticalCount,
        warningCount,
        lastEvent
      };
    });
  }, [allUsers, logs, storeNameMap]);

  const filteredLogs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return logs.filter(log => {
      if (selectedUser !== 'ALL' && log.username.toLowerCase() !== selectedUser.toLowerCase()) return false;
      if (selectedStore !== 'ALL' && log.storeId !== selectedStore) return false;
      if (selectedCategory !== 'ALL' && log.category !== selectedCategory) return false;
      if (selectedSeverity !== 'ALL' && log.severity !== selectedSeverity) return false;
      if (q) {
        const hay = `${log.username} ${log.action} ${log.details} ${log.storeName || log.storeId}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [logs, selectedUser, selectedStore, selectedCategory, selectedSeverity, searchQuery]);

  const totalExports = logs.filter(l => l.category === 'export').length;
  const totalCritical = logs.filter(l => l.severity === 'critical').length;

  const handleDownloadCsv = () => {
    const headers = ['Fecha', 'Usuario', 'Rol', 'Comercio', 'Categoría', 'Severidad', 'Acción', 'Detalle'];
    const escapeCsv = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = filteredLogs.map(l => [
      new Date(l.timestamp).toLocaleString('es-AR'),
      l.username,
      l.userRole || '',
      storeNameMap.get(l.storeId) || l.storeName || l.storeId,
      CATEGORY_LABELS[l.category] || l.category,
      l.severity.toUpperCase(),
      l.action,
      l.details
    ].map(escapeCsv).join(','));

    const csv = [headers.join(','), ...rows].join('\n');
    const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Auditoria_Seguridad_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (!isPrincipalAdmin) {
    return (
      <div className="max-w-lg mx-auto my-16 bg-white rounded-3xl border border-rose-200 p-8 text-center space-y-3 shadow-sm">
        <div className="w-12 h-12 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center mx-auto">
          <Lock className="w-6 h-6" />
        </div>
        <h2 className="text-lg font-extrabold text-slate-900">Acceso Restringido</h2>
        <p className="text-xs text-slate-500">
          El módulo de Auditoría y Control de Fuga de Información es exclusivo del Administrador Principal.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-slate-900 text-emerald-400 flex items-center justify-center shadow-sm">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight text-slate-900">
              Auditoría y Control de Seguridad
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Monitoreo exclusivo del administrador principal · Seguimiento de usuarios, exportaciones y prevención de fuga de datos
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <select
            value={auditLimit}
            onChange={e => setAuditLimit(Number(e.target.value))}
            className="px-2.5 py-2 rounded-xl bg-white border border-slate-200 text-slate-700 text-xs font-semibold outline-none focus:border-indigo-500"
            title="Cantidad máxima de eventos a cargar"
          >
            <option value={500}>Últimos 500</option>
            <option value={1000}>Últimos 1000</option>
            <option value={2000}>Últimos 2000</option>
          </select>
          <button
            type="button"
            onClick={loadAuditData}
            disabled={isLoading}
            className="px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin text-indigo-600' : 'text-slate-500'}`} />
            <span>Actualizar</span>
          </button>
          <button
            type="button"
            onClick={handleDownloadCsv}
            disabled={filteredLogs.length === 0}
            className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-indigo-600 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Exportar CSV</span>
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium flex items-center gap-2.5">
          <AlertTriangle className="w-4 h-4 flex-shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200/80 p-4 space-y-1">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Usuarios monitoreados</span>
          <div className="flex items-baseline justify-between">
            <span className="text-2xl font-extrabold font-mono text-slate-900">{allUsers.length}</span>
            <Users className="w-4 h-4 text-indigo-500" />
          </div>
          <span className="text-[11px] text-slate-500 block">{allStores.length} comercio(s) en sistema</span>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200/80 p-4 space-y-1">
          <span className="text-[11px] font-bold uppercase tracking-wider text-amber-600">Exportaciones / Fuga</span>
          <div className="flex items-baseline justify-between">
            <span className="text-2xl font-extrabold font-mono text-amber-600">{totalExports}</span>
            <FileWarning className="w-4 h-4 text-amber-500" />
          </div>
          <span className="text-[11px] text-slate-500 block">Descargas de Excel registradas</span>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200/80 p-4 space-y-1">
          <span className="text-[11px] font-bold uppercase tracking-wider text-rose-600">Eventos críticos</span>
          <div className="flex items-baseline justify-between">
            <span className="text-2xl font-extrabold font-mono text-rose-600">{totalCritical}</span>
            <ShieldAlert className="w-4 h-4 text-rose-500" />
          </div>
          <span className="text-[11px] text-slate-500 block">Borrados o descargas masivas</span>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200/80 p-4 space-y-1">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Eventos totales</span>
          <div className="flex items-baseline justify-between">
            <span className="text-2xl font-extrabold font-mono text-slate-900">{logs.length}</span>
            <Clock className="w-4 h-4 text-emerald-500" />
          </div>
          <span className="text-[11px] text-slate-500 block">Últimos 500 movimientos</span>
        </div>
      </div>

      {/* Todos los Usuarios Monitoreados */}
      <div className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold text-slate-900">Todos los Usuarios Registrados</h2>
            <p className="text-[11px] text-slate-500">
              Hacé clic en un usuario para filtrar toda su actividad y detectar posibles fugas de información
            </p>
          </div>
          {selectedUser !== 'ALL' && (
            <button
              type="button"
              onClick={() => setSelectedUser('ALL')}
              className="text-xs font-semibold text-indigo-600 hover:underline cursor-pointer"
            >
              Ver todos los usuarios
            </button>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="bg-slate-50 text-slate-500 uppercase text-[10px] font-bold border-b border-slate-100">
                <th className="px-4 py-2.5">Usuario</th>
                <th className="px-4 py-2.5">Comercio</th>
                <th className="px-4 py-2.5">Rol / Estado</th>
                <th className="px-4 py-2.5 text-center">Exportaciones</th>
                <th className="px-4 py-2.5 text-center">Alertas Críticas</th>
                <th className="px-4 py-2.5 text-center">Eventos</th>
                <th className="px-4 py-2.5">Última Actividad</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {userMetrics.map(({ user, storeName, totalEvents, exportCount, criticalCount, lastEvent }) => {
                const isSelected = selectedUser.toLowerCase() === user.username.toLowerCase();
                return (
                  <tr
                    key={user.id}
                    onClick={() => setSelectedUser(isSelected ? 'ALL' : user.username)}
                    className={`cursor-pointer transition-colors ${
                      isSelected ? 'bg-indigo-50/70' : 'hover:bg-slate-50'
                    }`}
                  >
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2.5">
                        <div className="w-8 h-8 rounded-xl bg-slate-900 text-white font-bold text-xs flex items-center justify-center">
                          {(user.name || user.username).charAt(0).toUpperCase()}
                        </div>
                        <div>
                          <span className="font-bold text-slate-900 block">{user.name}</span>
                          <span className="font-mono text-[11px] text-slate-500">@{user.username}</span>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-100 text-slate-700 font-medium text-[11px]">
                        <Store className="w-3 h-3 text-slate-400" />
                        {storeName}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1.5">
                        <span className="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase bg-indigo-50 text-indigo-700 border border-indigo-100">
                          {user.role}
                        </span>
                        <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                          user.active ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
                        }`}>
                          {user.active ? 'Activo' : 'Inactivo'}
                        </span>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-center">
                      <span className={`px-2 py-0.5 rounded-full font-mono font-bold text-[11px] ${
                        exportCount > 0 ? 'bg-amber-50 text-amber-700 border border-amber-200' : 'text-slate-400'
                      }`}>
                        {exportCount}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-center">
                      <span className={`px-2 py-0.5 rounded-full font-mono font-bold text-[11px] ${
                        criticalCount > 0 ? 'bg-rose-50 text-rose-700 border border-rose-200' : 'text-slate-400'
                      }`}>
                        {criticalCount}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-center font-mono font-bold text-slate-700">
                      {totalEvents}
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px] text-slate-500">
                      {lastEvent ? new Date(lastEvent).toLocaleString('es-AR') : 'Sin actividad aún'}
                    </td>
                  </tr>
                );
              })}
              {userMetrics.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-400">
                    No se encontraron usuarios registrados.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Bitácora de Eventos */}
      <div className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden">
        <div className="p-4 border-b border-slate-100 flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Buscar acción, detalle, usuario..."
              className="w-full pl-9 pr-3 py-2 bg-white border border-slate-200 rounded-xl text-xs focus:outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Filter className="w-3.5 h-3.5 text-slate-400 hidden sm:block" />
            <select
              value={selectedStore}
              onChange={e => setSelectedStore(e.target.value)}
              className="px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-medium text-slate-700 focus:outline-none focus:border-indigo-500"
            >
              <option value="ALL">Todos los comercios</option>
              {allStores.map(s => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>

            <select
              value={selectedCategory}
              onChange={e => setSelectedCategory(e.target.value)}
              className="px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-medium text-slate-700 focus:outline-none focus:border-indigo-500"
            >
              <option value="ALL">Todas las categorías</option>
              {Object.entries(CATEGORY_LABELS).map(([k, label]) => (
                <option key={k} value={k}>{label}</option>
              ))}
            </select>

            <select
              value={selectedSeverity}
              onChange={e => setSelectedSeverity(e.target.value)}
              className="px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-medium text-slate-700 focus:outline-none focus:border-indigo-500"
            >
              <option value="ALL">Todas las severidades</option>
              <option value="critical">Crítico (Alto riesgo)</option>
              <option value="warning">Alerta (Revisar)</option>
              <option value="info">Informativo</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto max-h-[460px] overflow-y-auto">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 z-10">
              <tr className="bg-slate-50 text-slate-500 uppercase text-[10px] font-bold border-b border-slate-100">
                <th className="px-4 py-2.5">Fecha y Hora</th>
                <th className="px-4 py-2.5">Usuario</th>
                <th className="px-4 py-2.5">Comercio</th>
                <th className="px-4 py-2.5">Riesgo</th>
                <th className="px-4 py-2.5">Acción</th>
                <th className="px-4 py-2.5">Detalle</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredLogs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-slate-400">
                    {isLoading ? 'Cargando eventos de auditoría...' : 'No hay eventos que coincidan con el filtro actual.'}
                  </td>
                </tr>
              ) : (
                filteredLogs.map(log => {
                  const sevBadge: Record<AuditSeverity, string> = {
                    critical: 'bg-rose-50 text-rose-700 border-rose-200',
                    warning: 'bg-amber-50 text-amber-700 border-amber-200',
                    info: 'bg-slate-100 text-slate-600 border-slate-200'
                  };
                  return (
                    <tr key={log.id} className="hover:bg-slate-50/80">
                      <td className="px-4 py-2.5 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                        {new Date(log.timestamp).toLocaleString('es-AR')}
                      </td>
                      <td className="px-4 py-2.5 font-mono font-bold text-slate-800 whitespace-nowrap">
                        @{log.username}
                      </td>
                      <td className="px-4 py-2.5 text-slate-600 whitespace-nowrap">
                        {storeNameMap.get(log.storeId) || log.storeName || log.storeId}
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border ${sevBadge[log.severity] || sevBadge.info}`}>
                          {log.severity === 'critical' ? 'Crítico' : log.severity === 'warning' ? 'Alerta' : 'Info'}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 font-semibold text-slate-900 whitespace-nowrap">
                        {log.action}
                      </td>
                      <td className="px-4 py-2.5 text-slate-600">
                        {log.details}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
