import React, { useState } from 'react';
import { 
  TrendingUp, 
  Plus, 
  Users, 
  Building2, 
  CheckCircle, 
  Percent, 
  Calculator, 
  History, 
  AlertCircle,
  Edit,
  Phone,
  Mail,
  X
} from 'lucide-react';
import { AppState, Supplier, GlobalPriceIncreaseLog } from '../types';
import { DataService } from '../services/dataService';
import { AppFeedback } from '../utils/appFeedback';
import { Pagination } from './Pagination';

interface SuppliersViewProps {
  appState: AppState;
}

export const SuppliersView: React.FC<SuppliersViewProps> = ({ appState }) => {
  const [activeSubTab, setActiveSubTab] = useState<'increase_tool' | 'suppliers_list' | 'increase_history'>('increase_tool');

  // Global Price Increase Form State
  const [selectedSupplierId, setSelectedSupplierId] = useState<string>('ALL');
  const [selectedCategoryFilter, setSelectedCategoryFilter] = useState<string>('ALL');
  const [increasePercentage, setIncreasePercentage] = useState<number>(10);
  const [applyToCost, setApplyToCost] = useState(true);
  const [applyToSale, setApplyToSale] = useState(true);
  const [recalculateMargin, setRecalculateMargin] = useState(true);

  // Simulation preview state
  const [isPreviewModalOpen, setIsPreviewModalOpen] = useState(false);

  // Supplier modal
  const [isSupplierModalOpen, setIsSupplierModalOpen] = useState(false);
  const [editingSupplier, setEditingSupplier] = useState<Partial<Supplier> | null>(null);

  const categories = Array.from(new Set(appState.products.map(p => p.category)));

  // Pagination states
  const [suppliersPage, setSuppliersPage] = useState(1);
  const [suppliersPageSize, setSuppliersPageSize] = useState(12);

  const [logsPage, setLogsPage] = useState(1);
  const [logsPageSize, setLogsPageSize] = useState(10);

  const paginatedSuppliers = appState.suppliers.slice(
    (suppliersPage - 1) * suppliersPageSize,
    suppliersPage * suppliersPageSize
  );

  const paginatedLogs = appState.priceIncreaseLogs.slice(
    (logsPage - 1) * logsPageSize,
    logsPage * logsPageSize
  );

  // Affected products preview calculation
  const getAffectedProductsPreview = () => {
    const factor = 1 + (increasePercentage || 0) / 100;
    return appState.products
      .filter(p => {
        let match = true;
        if (selectedSupplierId !== 'ALL' && p.supplierId !== selectedSupplierId) match = false;
        if (selectedCategoryFilter !== 'ALL' && p.category !== selectedCategoryFilter) match = false;
        return match;
      })
      .map(p => {
        let newCost = p.costPrice;
        let newSale = p.salePrice;

        if (applyToCost) newCost = Math.round(p.costPrice * factor);

        if (applyToSale) {
          if (recalculateMargin && applyToCost) {
            const marginRatio = p.salePrice / (p.costPrice || 1);
            newSale = Math.round(newCost * marginRatio);
          } else {
            newSale = Math.round(p.salePrice * factor);
          }
        }

        return {
          id: p.id,
          code: p.code,
          name: p.name,
          category: p.category,
          currentCost: p.costPrice,
          newCost,
          currentSale: p.salePrice,
          newSale
        };
      });
  };

  const previewItems = getAffectedProductsPreview();

  const handleApplyGlobalIncrease = async () => {
    if (!increasePercentage || increasePercentage <= 0) {
      AppFeedback.warning('Por favor ingrese un porcentaje de aumento válido.', 'Porcentaje inválido');
      return;
    }

    if (previewItems.length === 0) {
      AppFeedback.warning('No hay productos que coincidan con el proveedor y categoría seleccionados.', 'Sin coincidencias');
      return;
    }

    const res = await DataService.applyGlobalPriceIncrease({
      supplierId: selectedSupplierId,
      categoryFilter: selectedCategoryFilter,
      percentage: increasePercentage,
      applyToCost,
      applyToSale,
      recalculateMargin
    });

    setIsPreviewModalOpen(false);
    AppFeedback.success(`Aumento aplicado con éxito a ${res.affectedCount} producto(s).`, 'Precios actualizados');
  };

  const handleSaveSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = editingSupplier?.name?.trim() || '';
    if (!cleanName) {
      AppFeedback.warning('Ingrese el nombre del proveedor.', 'Dato obligatorio');
      return;
    }

    const cleanCuit = (editingSupplier?.cuit || '').trim();
    const normalizedCuit = cleanCuit.replace(/\D/g, '');
    const duplicate = appState.suppliers.find(s => {
      if (editingSupplier?.id && s.id === editingSupplier.id) return false;
      const sameName = s.name.trim().toLowerCase() === cleanName.toLowerCase();
      const existingNormCuit = (s.cuit || '').replace(/\D/g, '');
      const sameCuit = normalizedCuit.length > 0 && existingNormCuit === normalizedCuit;
      return sameName || sameCuit;
    });

    if (duplicate) {
      const reason = duplicate.name.trim().toLowerCase() === cleanName.toLowerCase()
        ? `el nombre "${duplicate.name}"`
        : `el CUIT "${duplicate.cuit}"`;
      AppFeedback.warning(
        `Ya existe un proveedor registrado con ${reason}. Editá el existente en lugar de duplicarlo.`,
        'Proveedor duplicado'
      );
      return;
    }

    const supToSave: Supplier = {
      id: editingSupplier?.id || `sup-${Date.now()}`,
      name: cleanName,
      cuit: cleanCuit,
      phone: (editingSupplier?.phone || '').trim(),
      email: (editingSupplier?.email || '').trim(),
      contact: (editingSupplier?.contact || '').trim(),
      notes: (editingSupplier?.notes || '').trim()
    };

    await DataService.saveSupplier(supToSave);
    setIsSupplierModalOpen(false);
    setEditingSupplier(null);
    AppFeedback.success(`Proveedor "${supToSave.name}" guardado correctamente.`, 'Proveedor guardado');
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight text-slate-900">Proveedores y Aumento Global de Precios</h1>
          <p className="text-xs text-slate-500 mt-0.5">Actualice masivamente precios por proveedor o lista de productos con un solo clic.</p>
        </div>

        <button
          onClick={() => {
            setEditingSupplier({ name: '', cuit: '', phone: '', email: '', contact: '' });
            setIsSupplierModalOpen(true);
          }}
          className="btn-saas-primary"
        >
          <Plus className="w-4 h-4" />
          <span>Nuevo Proveedor</span>
        </button>
      </div>

      {/* Modern Segmented Sub Tabs */}
      <div>
        <div className="segmented-tabs flex-wrap">
          <button
            onClick={() => setActiveSubTab('increase_tool')}
            className={`segmented-tab ${activeSubTab === 'increase_tool' ? 'segmented-tab-active' : ''}`}
          >
            <TrendingUp className="w-3.5 h-3.5 text-indigo-500" />
            <span>Aumento Global %</span>
          </button>
          <button
            onClick={() => setActiveSubTab('suppliers_list')}
            className={`segmented-tab ${activeSubTab === 'suppliers_list' ? 'segmented-tab-active' : ''}`}
          >
            <Building2 className="w-3.5 h-3.5 text-slate-500" />
            <span>Proveedores</span>
            <span className="px-1.5 py-0.5 rounded-md text-[10px] font-mono font-bold bg-slate-100 text-slate-600">
              {appState.suppliers.length}
            </span>
          </button>
          <button
            onClick={() => setActiveSubTab('increase_history')}
            className={`segmented-tab ${activeSubTab === 'increase_history' ? 'segmented-tab-active' : ''}`}
          >
            <History className="w-3.5 h-3.5 text-slate-500" />
            <span>Historial</span>
            <span className="px-1.5 py-0.5 rounded-md text-[10px] font-mono font-bold bg-slate-100 text-slate-600">
              {appState.priceIncreaseLogs.length}
            </span>
          </button>
        </div>
      </div>

      {activeSubTab === 'increase_tool' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Controls Card (5 cols) — Alegra-inspired Clean Form */}
          <div className="lg:col-span-5 bg-white p-6 rounded-2xl shadow-xs border border-slate-200/80 space-y-5">
            <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3.5">
              <div className="w-8 h-8 rounded-xl bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-600">
                <Calculator className="w-4 h-4" />
              </div>
              <div>
                <h3 className="font-bold text-slate-900 text-sm leading-tight">Configuración del Aumento</h3>
                <p className="text-[11px] text-slate-500">Definí el alcance y el porcentaje a aplicar</p>
              </div>
            </div>

            <div className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-[12px] font-semibold text-slate-700 block">Seleccionar proveedor</label>
                <select
                  value={selectedSupplierId}
                  onChange={e => setSelectedSupplierId(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-white border border-slate-200 hover:border-slate-300 rounded-xl text-[13px] font-medium text-slate-800 focus:outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 transition-all cursor-pointer"
                >
                  <option value="ALL">Todos los Proveedores</option>
                  {appState.suppliers.map(s => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="text-[12px] font-semibold text-slate-700 block">Filtrar por categoría (opcional)</label>
                <select
                  value={selectedCategoryFilter}
                  onChange={e => setSelectedCategoryFilter(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-white border border-slate-200 hover:border-slate-300 rounded-xl text-[13px] font-medium text-slate-800 focus:outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 transition-all cursor-pointer"
                >
                  <option value="ALL">Todas las Categorías</option>
                  {categories.map(cat => (
                    <option key={cat} value={cat}>{cat}</option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-[12px] font-semibold text-slate-700">
                    Porcentaje de aumento (%) <span className="text-rose-500">*</span>
                  </label>
                  <div className="flex items-center gap-1">
                    {[5, 10, 15, 20].map(pct => (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => setIncreasePercentage(pct)}
                        className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-bold transition-colors cursor-pointer ${
                          increasePercentage === pct
                            ? 'bg-indigo-600 text-white'
                            : 'bg-slate-100 hover:bg-indigo-50 text-slate-600 hover:text-indigo-700'
                        }`}
                      >
                        +{pct}%
                      </button>
                    ))}
                  </div>
                </div>
                <div className="relative">
                  <input
                    type="number"
                    step="0.1"
                    min="0.1"
                    value={increasePercentage || ''}
                    onChange={e => setIncreasePercentage(Number(e.target.value))}
                    className="w-full pl-3.5 pr-9 py-2.5 bg-white border border-slate-200 hover:border-slate-300 rounded-xl text-sm font-mono font-bold text-slate-900 focus:outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 transition-all"
                    placeholder="Ej. 15"
                  />
                  <Percent className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                </div>
              </div>

              {/* Opciones de Impacto — Tipografía uniforme y tarjetas seleccionables */}
              <div className="space-y-2 pt-1">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block">
                  Opciones de impacto
                </span>

                <div className="space-y-2">
                  <label className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition-all ${
                    applyToCost
                      ? 'bg-indigo-50/50 border-indigo-200'
                      : 'bg-white border-slate-200 hover:border-slate-300'
                  }`}>
                    <input
                      type="checkbox"
                      checked={applyToCost}
                      onChange={e => setApplyToCost(e.target.checked)}
                      className="mt-0.5 w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer accent-indigo-600"
                    />
                    <div className="min-w-0">
                      <span className="block text-[13px] font-semibold text-slate-800 leading-snug">
                        Actualizar precio de costo
                      </span>
                      <span className="block text-[11px] text-slate-500 mt-0.5">
                        Aplica el porcentaje sobre el costo de compra
                      </span>
                    </div>
                  </label>

                  <label className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition-all ${
                    applyToSale
                      ? 'bg-indigo-50/50 border-indigo-200'
                      : 'bg-white border-slate-200 hover:border-slate-300'
                  }`}>
                    <input
                      type="checkbox"
                      checked={applyToSale}
                      onChange={e => setApplyToSale(e.target.checked)}
                      className="mt-0.5 w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer accent-indigo-600"
                    />
                    <div className="min-w-0">
                      <span className="block text-[13px] font-semibold text-slate-800 leading-snug">
                        Actualizar precio de venta al público
                      </span>
                      <span className="block text-[11px] text-slate-500 mt-0.5">
                        Ajusta el precio final exhibido en el POS
                      </span>
                    </div>
                  </label>

                  {applyToCost && applyToSale && (
                    <label className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition-all ${
                      recalculateMargin
                        ? 'bg-emerald-50/50 border-emerald-200'
                        : 'bg-white border-slate-200 hover:border-slate-300'
                    }`}>
                      <input
                        type="checkbox"
                        checked={recalculateMargin}
                        onChange={e => setRecalculateMargin(e.target.checked)}
                        className="mt-0.5 w-4 h-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer accent-emerald-600"
                      />
                      <div className="min-w-0">
                        <span className="block text-[13px] font-semibold text-slate-800 leading-snug">
                          Mantener margen de ganancia original
                        </span>
                        <span className="block text-[11px] text-slate-500 mt-0.5">
                          Conserva el porcentaje de rentabilidad actual de cada artículo
                        </span>
                      </div>
                    </label>
                  )}
                </div>
              </div>
            </div>

            <div className="pt-1">
              <button
                onClick={() => setIsPreviewModalOpen(true)}
                disabled={previewItems.length === 0}
                className={`w-full py-3 rounded-xl font-bold text-xs uppercase tracking-wider shadow-sm flex items-center justify-center gap-2 transition-all cursor-pointer active:scale-[0.99] ${
                  previewItems.length > 0
                    ? 'bg-indigo-600 hover:bg-indigo-500 text-white shadow-indigo-600/20'
                    : 'bg-slate-100 text-slate-400 cursor-not-allowed'
                }`}
              >
                <TrendingUp className="w-4 h-4" />
                <span>Simular y Revisar ({previewItems.length} productos)</span>
              </button>
            </div>
          </div>

          {/* Impact Summary & Live Preview Table (7 cols) */}
          <div className="lg:col-span-7 space-y-4">
            <div className="bg-gradient-to-r from-indigo-900 to-slate-900 text-white rounded-xl p-5 shadow-sm space-y-2">
              <h3 className="font-bold text-base">Resumen del Aumento Proyectado</h3>
              <p className="text-xs text-slate-300">
                Se ajustarán los precios de <span className="font-extrabold text-indigo-300">{previewItems.length} productos</span> un <span className="font-extrabold text-emerald-400">+{increasePercentage}%</span>.
              </p>
            </div>

            {/* Live comparison table */}
            <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
              <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 font-bold text-slate-800 text-xs">
                Vista Previa de Precios Afectados
              </div>

              <div className="max-h-[380px] overflow-y-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-100 text-slate-500 uppercase font-semibold text-[10px]">
                    <tr>
                      <th className="px-4 py-2">Producto</th>
                      <th className="px-4 py-2 text-right">Costo Actual &rarr; Nuevo</th>
                      <th className="px-4 py-2 text-right">Venta Actual &rarr; Nuevo</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {previewItems.length === 0 ? (
                      <tr>
                        <td colSpan={3} className="text-center py-6 text-slate-400">
                          Sin productos para la selección actual.
                        </td>
                      </tr>
                    ) : (
                      previewItems.map(item => (
                        <tr key={item.id} className="hover:bg-slate-50">
                          <td className="px-4 py-2.5">
                            <span className="font-bold text-slate-900 block">{item.name}</span>
                            <span className="text-[10px] text-slate-400">{item.category}</span>
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono">
                            <span className="text-slate-500">${item.currentCost.toLocaleString('es-AR')}</span>
                            <span className="text-slate-400 font-normal mx-1">&rarr;</span>
                            <span className="font-bold text-slate-900">${item.newCost.toLocaleString('es-AR')}</span>
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono">
                            <span className="text-slate-500">${item.currentSale.toLocaleString('es-AR')}</span>
                            <span className="text-slate-400 font-normal mx-1">&rarr;</span>
                            <span className="font-extrabold text-emerald-600">${item.newSale.toLocaleString('es-AR')}</span>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Suppliers Directory List */}
      {activeSubTab === 'suppliers_list' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {paginatedSuppliers.map(supplier => {
              const productCount = appState.products.filter(p => p.supplierId === supplier.id).length;

              return (
                <div key={supplier.id} className="bg-white p-5 rounded-xl shadow-sm border border-slate-200 flex flex-col justify-between space-y-3">
                  <div>
                    <div className="flex items-start justify-between">
                      <h3 className="font-bold text-slate-900 text-base">{supplier.name}</h3>
                      <button
                        onClick={() => {
                          setEditingSupplier(supplier);
                          setIsSupplierModalOpen(true);
                        }}
                        className="p-1 rounded text-slate-400 hover:text-indigo-600"
                      >
                        <Edit className="w-4 h-4" />
                      </button>
                    </div>
                    <span className="text-xs text-slate-500 font-mono">CUIT: {supplier.cuit || 'Sin registrar'}</span>

                    <div className="mt-3 space-y-1.5 text-xs text-slate-600">
                      <div className="flex items-center space-x-2">
                        <Phone className="w-3.5 h-3.5 text-slate-400" />
                        <span>{supplier.phone || '-'}</span>
                      </div>
                      <div className="flex items-center space-x-2">
                        <Mail className="w-3.5 h-3.5 text-slate-400" />
                        <span>{supplier.email || '-'}</span>
                      </div>
                      {supplier.contact && (
                        <p className="text-[11px] text-slate-500 italic pt-1">Contacto: {supplier.contact}</p>
                      )}
                    </div>
                  </div>

                  <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-700">{productCount} productos provistos</span>
                    <button
                      onClick={() => {
                        setSelectedSupplierId(supplier.id);
                        setActiveSubTab('increase_tool');
                      }}
                      className="text-indigo-600 font-bold hover:underline"
                    >
                      Aumentar Precios %
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {appState.suppliers.length > 0 && (
            <div className="bg-white rounded-xl shadow-xs border border-slate-200 overflow-hidden">
              <Pagination
                currentPage={suppliersPage}
                totalItems={appState.suppliers.length}
                pageSize={suppliersPageSize}
                onPageChange={setSuppliersPage}
                onPageSizeChange={setSuppliersPageSize}
                pageSizeOptions={[6, 12, 24, 48]}
                itemLabel="proveedores"
              />
            </div>
          )}
        </div>
      )}

      {/* Increase History */}
      {activeSubTab === 'increase_history' && (
        <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 uppercase tracking-wider font-semibold border-b border-slate-200">
              <tr>
                <th className="px-4 py-3">Fecha</th>
                <th className="px-4 py-3">Proveedor</th>
                <th className="px-4 py-3 text-center">Aumento %</th>
                <th className="px-4 py-3 text-center">Productos Afectados</th>
                <th className="px-4 py-3">Detalle Configuración</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {paginatedLogs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="text-center py-8 text-slate-400">
                    No hay registros históricos de aumentos de precios.
                  </td>
                </tr>
              ) : (
                paginatedLogs.map(log => (
                  <tr key={log.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 text-slate-500">{new Date(log.date).toLocaleString('es-AR')}</td>
                    <td className="px-4 py-3 font-bold text-slate-900">{log.supplierName}</td>
                    <td className="px-4 py-3 text-center">
                      <span className="px-2 py-0.5 rounded font-bold bg-emerald-100 text-emerald-800">
                        +{log.percentage}%
                      </span>
                    </td>
                    <td className="px-4 py-3 text-center font-bold text-slate-800">{log.affectedProductsCount}</td>
                    <td className="px-4 py-3 text-slate-600">
                      Costo: {log.applyToCost ? 'Sí' : 'No'} | Venta: {log.applyToSale ? 'Sí' : 'No'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>

          <Pagination
            currentPage={logsPage}
            totalItems={appState.priceIncreaseLogs.length}
            pageSize={logsPageSize}
            onPageChange={setLogsPage}
            onPageSizeChange={setLogsPageSize}
            pageSizeOptions={[5, 10, 20, 50]}
            itemLabel="registros"
          />
        </div>
      )}

      {/* Confirmation Preview Modal */}
      {isPreviewModalOpen && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-2xl w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b pb-3">
              <h3 className="font-bold text-slate-900 text-base">Confirmar Aumento Global de Precios</h3>
              <button onClick={() => setIsPreviewModalOpen(false)} className="text-slate-400 hover:text-slate-600">
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-slate-600">
              Está a punto de aplicar un incremento de <span className="font-bold text-emerald-600">+{increasePercentage}%</span> a <span className="font-bold text-slate-900">{previewItems.length} productos</span>.
            </p>

            <div className="max-h-60 overflow-y-auto border rounded-lg">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 font-semibold text-slate-600">
                  <tr>
                    <th className="p-2">Producto</th>
                    <th className="p-2 text-right">Precio Costo Nuevo</th>
                    <th className="p-2 text-right">Precio Venta Nuevo</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {previewItems.slice(0, 15).map(i => (
                    <tr key={i.id}>
                      <td className="p-2 font-medium text-slate-800">{i.name}</td>
                      <td className="p-2 text-right text-slate-600">${i.newCost.toLocaleString('es-AR')}</td>
                      <td className="p-2 text-right font-bold text-emerald-600">${i.newSale.toLocaleString('es-AR')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {previewItems.length > 15 && (
                <div className="p-2 text-center text-slate-400 text-[11px] bg-slate-50">
                  ...y {previewItems.length - 15} productos más.
                </div>
              )}
            </div>

            <div className="flex justify-end space-x-2 pt-3">
              <button
                onClick={() => setIsPreviewModalOpen(false)}
                className="px-4 py-2 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-xs"
              >
                Cancelar
              </button>
              <button
                onClick={handleApplyGlobalIncrease}
                className="px-5 py-2 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs shadow"
              >
                ¡Aplicar Aumento Ahora!
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Supplier Modal */}
      {isSupplierModalOpen && editingSupplier && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4 text-xs">
            <h3 className="font-bold text-slate-900 text-base">Registrar / Editar Proveedor</h3>

            <form onSubmit={handleSaveSupplier} className="space-y-3">
              <div>
                <label className="font-semibold text-slate-700 block mb-1">Nombre Proveedor *</label>
                <input
                  type="text"
                  required
                  value={editingSupplier.name || ''}
                  onChange={e => setEditingSupplier({ ...editingSupplier, name: e.target.value })}
                  className="w-full px-3 py-1.5 border rounded bg-slate-50"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">CUIT</label>
                  <input
                    type="text"
                    value={editingSupplier.cuit || ''}
                    onChange={e => setEditingSupplier({ ...editingSupplier, cuit: e.target.value })}
                    className="w-full px-3 py-1.5 border rounded bg-slate-50"
                  />
                </div>
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">Teléfono</label>
                  <input
                    type="text"
                    value={editingSupplier.phone || ''}
                    onChange={e => setEditingSupplier({ ...editingSupplier, phone: e.target.value })}
                    className="w-full px-3 py-1.5 border rounded bg-slate-50"
                  />
                </div>
              </div>

              <div>
                <label className="font-semibold text-slate-700 block mb-1">Email</label>
                <input
                  type="email"
                  value={editingSupplier.email || ''}
                  onChange={e => setEditingSupplier({ ...editingSupplier, email: e.target.value })}
                  className="w-full px-3 py-1.5 border rounded bg-slate-50"
                />
              </div>

              <div>
                <label className="font-semibold text-slate-700 block mb-1">Nombre de Contacto</label>
                <input
                  type="text"
                  value={editingSupplier.contact || ''}
                  onChange={e => setEditingSupplier({ ...editingSupplier, contact: e.target.value })}
                  className="w-full px-3 py-1.5 border rounded bg-slate-50"
                />
              </div>

              <div className="flex justify-end space-x-2 pt-3">
                <button
                  type="button"
                  onClick={() => setIsSupplierModalOpen(false)}
                  className="px-4 py-2 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded bg-indigo-600 hover:bg-indigo-500 text-white font-bold"
                >
                  Guardar Proveedor
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
