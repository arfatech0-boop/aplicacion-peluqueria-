import React, { useMemo } from 'react';
import { 
  ShoppingCart, 
  TrendingUp, 
  Users, 
  PackageMinus, 
  CreditCard, 
  Wallet, 
  AlertTriangle, 
  DollarSign,
  ChevronRight,
  Calendar,
  BarChart3,
  ArrowUpRight,
  Sparkles
} from 'lucide-react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid
} from 'recharts';
import { AppState } from '../types';
import { ActiveTab } from './Navbar';

interface DashboardViewProps {
  appState: AppState;
  setActiveTab: (tab: ActiveTab) => void;
}

const PAYMENT_LABELS: Record<string, { label: string; style: string }> = {
  cash: { label: 'Efectivo', style: 'bg-emerald-50 text-emerald-700 border-emerald-200/70' },
  card: { label: 'Tarjeta', style: 'bg-indigo-50 text-indigo-700 border-indigo-200/70' },
  transfer: { label: 'Transferencia', style: 'bg-sky-50 text-sky-700 border-sky-200/70' },
  current_account: { label: 'Cuenta Cte.', style: 'bg-amber-50 text-amber-700 border-amber-200/70' },
  cheque: { label: 'Cheque', style: 'bg-violet-50 text-violet-700 border-violet-200/70' },
  mixed: { label: 'Cobro Mixto', style: 'bg-slate-100 text-slate-700 border-slate-200' },
};

export const DashboardView: React.FC<DashboardViewProps> = ({ appState, setActiveTab }) => {
  const isToday = (dateStr: string) => {
    if (!dateStr) return false;
    try {
      const saleDate = new Date(dateStr);
      const now = new Date();
      return (
        saleDate.getFullYear() === now.getFullYear() &&
        saleDate.getMonth() === now.getMonth() &&
        saleDate.getDate() === now.getDate()
      );
    } catch {
      return false;
    }
  };

  // Stats Calculations
  const completedSales = useMemo(
    () => appState.sales.filter(s => s.status !== 'cancelled'),
    [appState.sales]
  );

  const todaySales = completedSales.filter(s => isToday(s.date));
  const totalSalesTodayAmount = todaySales.reduce((acc, s) => acc + (s.totalAmount || 0), 0);

  const totalCustomerDebt = appState.customers.reduce((acc, c) => acc + (c.currentBalance || 0), 0);
  const lowStockProducts = appState.products.filter(p => p.stock <= p.minStock);
  const walletCheques = appState.cheques.filter(c => c.status === 'in_wallet' || c.status === 'pending');
  const walletChequesTotal = walletCheques.reduce((acc, c) => acc + (c.amount || 0), 0);
  const pendingWithdrawals = appState.withdrawals.filter(w => w.status === 'pending');

  // 7-Day Sales Trend Data for AreaChart
  const last7DaysData = useMemo(() => {
    const days: { label: string; key: string; total: number; count: number }[] = [];
    const now = new Date();
    for (let i = 6; i >= 0; i--) {
      const d = new Date(now);
      d.setDate(now.getDate() - i);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const label = d.toLocaleDateString('es-AR', { weekday: 'short', day: 'numeric' });
      days.push({ label, key, total: 0, count: 0 });
    }

    completedSales.forEach(s => {
      if (!s.date) return;
      const d = new Date(s.date);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const bucket = days.find(b => b.key === key);
      if (bucket) {
        bucket.total += Number(s.totalAmount) || 0;
        bucket.count += 1;
      }
    });

    return days;
  }, [completedSales]);

  const weeklyTotal = last7DaysData.reduce((acc, d) => acc + d.total, 0);

  const formattedDate = new Date().toLocaleDateString('es-AR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });

  return (
    <div className="space-y-6">
      {/* Clean Modern Executive Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-1">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200/70">
              <Sparkles className="w-3 h-3 text-indigo-500" />
              {appState.storeInfo.businessType || 'Comercio Multirrubro'}
            </span>
            <span className="text-xs text-slate-400 font-medium capitalize flex items-center gap-1">
              <Calendar className="w-3.5 h-3.5" />
              {formattedDate}
            </span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900">
            {appState.storeInfo.name}
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            Resumen operativo en tiempo real · Ventas, stock, caja y cuentas corrientes.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            onClick={() => setActiveTab('suppliers')}
            className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-white hover:bg-slate-50 font-semibold text-slate-700 border border-slate-200/90 shadow-2xs transition-all text-xs sm:text-sm cursor-pointer"
          >
            <TrendingUp className="w-4 h-4 text-indigo-600" />
            <span>Aumento Precios</span>
          </button>
          <button
            onClick={() => setActiveTab('pos')}
            className="flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-500 hover:to-violet-500 font-bold text-white shadow-md shadow-indigo-600/20 transition-all text-xs sm:text-sm cursor-pointer active:scale-[0.98]"
          >
            <ShoppingCart className="w-4 h-4" />
            <span>Abrir Punto de Venta</span>
          </button>
        </div>
      </div>

      {/* Bento KPI Cards Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Sales Today */}
        <div className="saas-card saas-card-hover rounded-2xl p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Ventas de Hoy</span>
            <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-600 border border-emerald-100 flex items-center justify-center">
              <DollarSign className="w-4.5 h-4.5" />
            </div>
          </div>
          <div className="mt-3">
            <span className="text-2xl sm:text-3xl font-extrabold font-mono text-slate-900 tracking-tight block">
              ${totalSalesTodayAmount.toLocaleString('es-AR')}
            </span>
            <span className="text-xs font-medium text-slate-500 mt-1 block">
              {todaySales.length} {todaySales.length === 1 ? 'comprobante emitido' : 'comprobantes emitidos'}
            </span>
          </div>
          <button
            onClick={() => setActiveTab('reports')}
            className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between text-xs font-semibold text-emerald-600 hover:text-emerald-700 transition-colors cursor-pointer"
          >
            <span>Ver reportes de ventas</span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Customer Debt */}
        <div className="saas-card saas-card-hover rounded-2xl p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Cuentas Corrientes</span>
            <div className="w-9 h-9 rounded-xl bg-sky-50 text-sky-600 border border-sky-100 flex items-center justify-center">
              <Users className="w-4.5 h-4.5" />
            </div>
          </div>
          <div className="mt-3">
            <span className="text-2xl sm:text-3xl font-extrabold font-mono text-slate-900 tracking-tight block">
              ${totalCustomerDebt.toLocaleString('es-AR')}
            </span>
            <span className="text-xs font-medium text-slate-500 mt-1 block">
              Saldo pendiente por cobrar
            </span>
          </div>
          <button
            onClick={() => setActiveTab('customers')}
            className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between text-xs font-semibold text-sky-600 hover:text-sky-700 transition-colors cursor-pointer"
          >
            <span>Gestionar cuentas y cobros</span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Low Stock Alerts */}
        <div className="saas-card saas-card-hover rounded-2xl p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Stock Crítico</span>
            <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-600 border border-amber-100 flex items-center justify-center">
              <AlertTriangle className="w-4.5 h-4.5" />
            </div>
          </div>
          <div className="mt-3">
            <span className={`text-2xl sm:text-3xl font-extrabold font-mono tracking-tight block ${lowStockProducts.length > 0 ? 'text-amber-600' : 'text-slate-900'}`}>
              {lowStockProducts.length}
            </span>
            <span className="text-xs font-medium text-slate-500 mt-1 block">
              {lowStockProducts.length === 0 ? 'Todo el inventario saludable' : 'Artículos por debajo del mínimo'}
            </span>
          </div>
          <button
            onClick={() => setActiveTab('stock')}
            className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between text-xs font-semibold text-amber-600 hover:text-amber-700 transition-colors cursor-pointer"
          >
            <span>Revisar inventario</span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Cheques en cartera */}
        <div className="saas-card saas-card-hover rounded-2xl p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Cheques en Cartera</span>
            <div className="w-9 h-9 rounded-xl bg-indigo-50 text-indigo-600 border border-indigo-100 flex items-center justify-center">
              <CreditCard className="w-4.5 h-4.5" />
            </div>
          </div>
          <div className="mt-3">
            <span className="text-2xl sm:text-3xl font-extrabold font-mono text-slate-900 tracking-tight block">
              ${walletChequesTotal.toLocaleString('es-AR')}
            </span>
            <span className="text-xs font-medium text-slate-500 mt-1 block">
              {walletCheques.length} {walletCheques.length === 1 ? 'cheque activo' : 'cheques activos'}
            </span>
          </div>
          <button
            onClick={() => setActiveTab('cheques')}
            className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between text-xs font-semibold text-indigo-600 hover:text-indigo-700 transition-colors cursor-pointer"
          >
            <span>Ver cartera de cheques</span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Main Analytics & Activity Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left 2 Columns: Sales Trend Chart + Recent Sales */}
        <div className="lg:col-span-2 space-y-6">
          {/* 7-Day Sales Area Chart */}
          <div className="saas-card rounded-2xl p-5 sm:p-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-5">
              <div>
                <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2">
                  <span>Evolución de Ventas (Últimos 7 días)</span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">Facturación diaria completada del comercio</p>
              </div>
              <div className="text-left sm:text-right">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">Total 7 días</span>
                <span className="text-lg font-extrabold font-mono text-indigo-600">
                  ${weeklyTotal.toLocaleString('es-AR')}
                </span>
              </div>
            </div>

            <div className="h-[220px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={last7DaysData} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                  <defs>
                    <linearGradient id="salesGradient" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#4f46e5" stopOpacity={0.25} />
                      <stop offset="95%" stopColor="#4f46e5" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                  <XAxis
                    dataKey="label"
                    axisLine={false}
                    tickLine={false}
                    tick={{ fill: '#64748b', fontSize: 11, fontWeight: 500 }}
                    dy={6}
                  />
                  <YAxis
                    axisLine={false}
                    tickLine={false}
                    tick={{ fill: '#94a3b8', fontSize: 11, fontFamily: 'JetBrains Mono' }}
                    tickFormatter={(v) => v >= 1000 ? `$${(v / 1000).toFixed(0)}k` : `$${v}`}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      border: '1px solid rgba(255,255,255,0.1)',
                      borderRadius: '12px',
                      boxShadow: '0 10px 25px -5px rgba(15,23,42,0.4)',
                      color: '#f8fafc',
                      fontSize: '12px',
                      padding: '10px 14px',
                    }}
                    labelStyle={{ color: '#94a3b8', fontWeight: 600, marginBottom: '4px', textTransform: 'capitalize' }}
                    formatter={(value: any) => [`$${Number(value || 0).toLocaleString('es-AR')}`, 'Facturado']}
                  />
                  <Area
                    type="monotone"
                    dataKey="total"
                    stroke="#4f46e5"
                    strokeWidth={2.5}
                    fillOpacity={1}
                    fill="url(#salesGradient)"
                    activeDot={{ r: 5, fill: '#4f46e5', stroke: '#ffffff', strokeWidth: 2 }}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Recent Sales Activity Table */}
          <div className="saas-card rounded-2xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="font-bold text-slate-900 text-sm">Últimas Ventas Emitidas</h3>
                <p className="text-[11px] text-slate-400">Actividad reciente en mostrador</p>
              </div>
              <button
                onClick={() => setActiveTab('search')}
                className="text-xs font-semibold text-indigo-600 hover:text-indigo-700 flex items-center gap-1 cursor-pointer"
              >
                <span>Ver historial</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50/80 text-slate-500 uppercase tracking-wider text-[10px] font-bold">
                  <tr>
                    <th className="px-6 py-3">Comprobante</th>
                    <th className="px-6 py-3">Fecha y Hora</th>
                    <th className="px-6 py-3">Cliente</th>
                    <th className="px-6 py-3">Medio de Pago</th>
                    <th className="px-6 py-3 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {appState.sales.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-6 py-8 text-center text-slate-400 text-xs">
                        Aún no hay ventas registradas hoy.
                      </td>
                    </tr>
                  ) : (
                    appState.sales.slice(0, 6).map(sale => {
                      const pm = PAYMENT_LABELS[sale.paymentMethod] || { label: sale.paymentMethod, style: 'bg-slate-100 text-slate-700 border-slate-200' };
                      return (
                        <tr key={sale.id} className="hover:bg-slate-50/80 transition-colors">
                          <td className="px-6 py-3.5 font-mono font-semibold text-slate-900">
                            {sale.invoiceNumber}
                            {sale.status === 'cancelled' && (
                              <span className="ml-2 px-1.5 py-0.5 rounded text-[9px] font-bold bg-rose-50 text-rose-600 border border-rose-200 uppercase">
                                Anulada
                              </span>
                            )}
                          </td>
                          <td className="px-6 py-3.5 text-slate-500 font-mono text-[11px]">
                            {new Date(sale.date).toLocaleString('es-AR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                          </td>
                          <td className="px-6 py-3.5 text-slate-700 font-medium">{sale.customerName || 'Consumidor Final'}</td>
                          <td className="px-6 py-3.5">
                            <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold border ${pm.style}`}>
                              {pm.label}
                            </span>
                          </td>
                          <td className="px-6 py-3.5 text-right font-mono font-bold text-slate-900">
                            ${(sale.totalAmount || 0).toLocaleString('es-AR')}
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

        {/* Right Column: Low Stock + Pending Withdrawals + Quick Modules */}
        <div className="space-y-6">
          {/* Low Stock Compact Alert Card */}
          {lowStockProducts.length > 0 && (
            <div className="saas-card rounded-2xl p-5 border-amber-200/80 bg-gradient-to-b from-amber-50/40 to-white">
              <div className="flex items-center justify-between mb-3.5">
                <div className="flex items-center space-x-2">
                  <div className="w-7 h-7 rounded-lg bg-amber-100 text-amber-600 flex items-center justify-center">
                    <AlertTriangle className="w-4 h-4" />
                  </div>
                  <h3 className="font-bold text-slate-900 text-sm">Reposición Urgente</h3>
                </div>
                <button
                  onClick={() => setActiveTab('stock')}
                  className="text-xs font-semibold text-amber-700 hover:underline cursor-pointer"
                >
                  Ver ({lowStockProducts.length})
                </button>
              </div>

              <div className="space-y-2">
                {lowStockProducts.slice(0, 4).map(prod => (
                  <div key={prod.id} className="bg-white p-2.5 rounded-xl border border-slate-200/80 flex items-center justify-between text-xs">
                    <div className="min-w-0 pr-2">
                      <span className="font-semibold text-slate-800 block truncate">{prod.name}</span>
                      <span className="text-[11px] text-slate-400">Mínimo: {prod.minStock} {prod.unit}</span>
                    </div>
                    <span className="px-2 py-0.5 rounded-md bg-rose-50 text-rose-700 border border-rose-200/70 font-mono font-bold flex-shrink-0">
                      {prod.stock} {prod.unit}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Mercadería Retirada Pending Card */}
          <div className="saas-card rounded-2xl p-5">
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center space-x-2">
                <div className="w-7 h-7 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center">
                  <PackageMinus className="w-4 h-4" />
                </div>
                <h3 className="font-bold text-slate-900 text-sm">Retiros por Facturar</h3>
              </div>
              <span className="px-2 py-0.5 rounded-full text-xs font-mono font-bold bg-indigo-50 text-indigo-700 border border-indigo-200/70">
                {pendingWithdrawals.length}
              </span>
            </div>

            {pendingWithdrawals.length === 0 ? (
              <p className="text-xs text-slate-400 py-2">No hay remitos pendientes de facturación.</p>
            ) : (
              <div className="space-y-2.5">
                {pendingWithdrawals.slice(0, 3).map(w => (
                  <div key={w.id} className="p-3 bg-slate-50/80 hover:bg-slate-100/80 transition-colors rounded-xl border border-slate-200/70 text-xs space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-bold text-slate-800">{w.withdrawalNumber}</span>
                      <span className="text-[11px] text-slate-400">{new Date(w.date).toLocaleDateString('es-AR')}</span>
                    </div>
                    <p className="text-slate-700 font-medium truncate">{w.customerName}</p>
                    <div className="flex items-center justify-between text-slate-500 pt-1.5 border-t border-slate-200/60">
                      <span>{w.items?.length || 0} artículos</span>
                      <span className="font-mono font-bold text-indigo-600">${(w.totalAmount || 0).toLocaleString('es-AR')}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <button
              onClick={() => setActiveTab('withdrawals')}
              className="mt-4 w-full py-2 rounded-xl bg-slate-100 hover:bg-slate-200/80 text-slate-700 font-semibold text-xs transition-colors cursor-pointer"
            >
              Gestionar todos los retiros
            </button>
          </div>

          {/* Business Modules Shortcuts */}
          <div className="saas-card rounded-2xl p-5">
            <h3 className="font-bold text-slate-900 text-sm mb-3.5">Accesos Rápidos</h3>
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <button
                onClick={() => setActiveTab('suppliers')}
                className="p-3 rounded-xl bg-slate-50/80 hover:bg-indigo-50/80 hover:text-indigo-700 border border-slate-200/70 hover:border-indigo-200 text-left font-semibold transition-all flex flex-col gap-1.5 cursor-pointer"
              >
                <TrendingUp className="w-4 h-4 text-indigo-500" />
                <span>Aumento Global %</span>
              </button>
              <button
                onClick={() => setActiveTab('cash')}
                className="p-3 rounded-xl bg-slate-50/80 hover:bg-emerald-50/80 hover:text-emerald-700 border border-slate-200/70 hover:border-emerald-200 text-left font-semibold transition-all flex flex-col gap-1.5 cursor-pointer"
              >
                <Wallet className="w-4 h-4 text-emerald-500" />
                <span>Arqueo de Caja</span>
              </button>
              <button
                onClick={() => setActiveTab('cheques')}
                className="p-3 rounded-xl bg-slate-50/80 hover:bg-violet-50/80 hover:text-violet-700 border border-slate-200/70 hover:border-violet-200 text-left font-semibold transition-all flex flex-col gap-1.5 cursor-pointer"
              >
                <CreditCard className="w-4 h-4 text-violet-500" />
                <span>Ingreso Cheques</span>
              </button>
              <button
                onClick={() => setActiveTab('reports')}
                className="p-3 rounded-xl bg-slate-50/80 hover:bg-sky-50/80 hover:text-sky-700 border border-slate-200/70 hover:border-sky-200 text-left font-semibold transition-all flex flex-col gap-1.5 cursor-pointer"
              >
                <BarChart3 className="w-4 h-4 text-sky-500" />
                <span>Reporte Mensual</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
