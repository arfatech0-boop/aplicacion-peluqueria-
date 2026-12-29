import React, { useState, useRef } from 'react';
import { 
  Package, 
  Plus, 
  Search, 
  AlertTriangle, 
  FileSpreadsheet, 
  FileText, 
  Edit, 
  Trash2, 
  ArrowDownRight, 
  ArrowUpRight,
  History,
  X,
  Check,
  Barcode,
  RefreshCw,
  Printer,
  Image as ImageIcon,
  Upload
} from 'lucide-react';
import { AppState, Product, ProductUnit, SystemUser } from '../types';
import { DataService } from '../services/dataService';
import { exportProductsExcel } from '../utils/excelExporter';
import { compressProductImage } from '../utils/imageCompressor';
import { getProductImageUrl } from '../utils/productImageHelper';
import { AppFeedback } from '../utils/appFeedback';
import { BarcodeLabelModal } from './BarcodeLabelModal';
import { BarcodeRenderer } from './BarcodeRenderer';
import { getCatalogForRubro } from '../data/rubroCatalogs';
import { Pagination } from './Pagination';

interface StockViewProps {
  appState: AppState;
  currentUser?: SystemUser | null;
}

export const StockView: React.FC<StockViewProps> = ({ appState, currentUser }) => {
  const isMasterAdmin = Boolean(
    currentUser?.role === 'superadmin'
  );

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [onlyLowStock, setOnlyLowStock] = useState(false);
  const [activeTab, setActiveTab] = useState<'inventory' | 'history'>('inventory');

  // Modal states
  const [isProductModalOpen, setIsProductModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Partial<Product> | null>(null);

  const [isBarcodeModalOpen, setIsBarcodeModalOpen] = useState(false);
  const [barcodeModalProduct, setBarcodeModalProduct] = useState<Product | null>(null);

  const [isStockAdjustModalOpen, setIsStockAdjustModalOpen] = useState(false);
  const [adjustingProduct, setAdjustingProduct] = useState<Product | null>(null);
  const [adjustQuantity, setAdjustQuantity] = useState<number>(0);
  const [adjustType, setAdjustType] = useState<'in' | 'out' | 'adjust'>('in');
  const [adjustReason, setAdjustReason] = useState('');

  // Category addition state
  const [isAddingNewCategory, setIsAddingNewCategory] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const newCategoryInputRef = useRef<HTMLInputElement>(null);

  const categories = Array.from(
    new Set([
      ...(appState.storeInfo.customCategories || []),
      ...appState.products.map(p => p.category).filter(Boolean)
    ])
  ).filter(Boolean).sort((a, b) => a.localeCompare(b));

  const supplierMap = new Map(appState.suppliers.map(s => [s.id, s.name]));

  // Filter products
  const filteredProducts = appState.products.filter(p => {
    const matchesCategory = selectedCategory === 'ALL' || p.category === selectedCategory;
    const matchesLowStock = !onlyLowStock || p.stock <= p.minStock;
    const q = searchQuery.toLowerCase();
    const matchesSearch = 
      p.name.toLowerCase().includes(q) || 
      p.code.toLowerCase().includes(q) ||
      p.category.toLowerCase().includes(q) ||
      (p.size && p.size.toLowerCase().includes(q)) ||
      (p.color && p.color.toLowerCase().includes(q)) ||
      (p.brand && p.brand.toLowerCase().includes(q));
    return matchesCategory && matchesLowStock && matchesSearch;
  });

  // Pagination states
  const [productPage, setProductPage] = useState(1);
  const [productPageSize, setProductPageSize] = useState(20);
  const [historyPage, setHistoryPage] = useState(1);
  const [historyPageSize, setHistoryPageSize] = useState(20);

  // Reset pagination when search or filters change
  React.useEffect(() => {
    setProductPage(1);
  }, [searchQuery, selectedCategory, onlyLowStock]);

  // Paginated product items
  const paginatedProducts = filteredProducts.slice(
    (productPage - 1) * productPageSize,
    productPage * productPageSize
  );

  // Paginated history items
  const paginatedMovements = appState.stockMovements.slice(
    (historyPage - 1) * historyPageSize,
    historyPage * historyPageSize
  );

  const handleOpenNewProduct = () => {
    setIsAddingNewCategory(false);
    setNewCategoryName('');
    setEditingProduct({
      id: `prod-${Date.now()}`,
      code: `779${Math.floor(100000000 + Math.random() * 900000000)}`,
      name: '',
      category: categories[0] || 'General',
      supplierId: appState.suppliers[0]?.id || '',
      costPrice: 0,
      salePrice: 0,
      stock: 0,
      minStock: 5,
      unit: 'un',
      size: '',
      color: '',
      brand: '',
      description: '',
      imageUrl: '',
      updatedAt: new Date().toISOString()
    });
    setIsProductModalOpen(true);
  };

  const handleSaveNewCategory = async () => {
    const trimmed = newCategoryName.trim();
    if (!trimmed) return;

    // Set category for the currently edited product
    setEditingProduct(prev => prev ? { ...prev, category: trimmed } : null);

    // Save permanently to customCategories in storeInfo
    const existing = appState.storeInfo.customCategories || [];
    if (!existing.some(c => c.toLowerCase() === trimmed.toLowerCase())) {
      const updatedCategories = [...existing, trimmed];
      await DataService.saveStoreInfo({
        ...appState.storeInfo,
        customCategories: updatedCategories
      });
    }

    setIsAddingNewCategory(false);
    setNewCategoryName('');
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProduct?.name || !editingProduct?.code) {
      AppFeedback.warning('El nombre y el código de producto son obligatorios.', 'Campos obligatorios');
      return;
    }
    if (
      Number(editingProduct.costPrice) < 0 ||
      Number(editingProduct.salePrice) < 0 ||
      Number(editingProduct.stock) < 0 ||
      Number(editingProduct.minStock) < 0
    ) {
      AppFeedback.warning('Los precios y cantidades de stock no pueden ser negativos.', 'Valores inválidos');
      return;
    }

    const categoryToSave = editingProduct.category?.trim() || 'General';

    const prodToSave: Product = {
      id: editingProduct.id || `prod-${Date.now()}`,
      code: editingProduct.code,
      name: editingProduct.name,
      category: categoryToSave,
      supplierId: editingProduct.supplierId || '',
      costPrice: Number(editingProduct.costPrice) || 0,
      salePrice: Number(editingProduct.salePrice) || 0,
      stock: Number(editingProduct.stock) || 0,
      minStock: Number(editingProduct.minStock) || 0,
      unit: (editingProduct.unit as ProductUnit) || 'un',
      size: editingProduct.size || '',
      color: editingProduct.color || '',
      brand: editingProduct.brand || '',
      description: editingProduct.description || '',
      imageUrl: editingProduct.imageUrl || '',
      updatedAt: new Date().toISOString()
    };

    // Guarantee the category is saved permanently to customCategories
    if (categoryToSave) {
      const existing = appState.storeInfo.customCategories || [];
      if (!existing.some(c => c.toLowerCase() === categoryToSave.toLowerCase())) {
        await DataService.saveStoreInfo({
          ...appState.storeInfo,
          customCategories: [...existing, categoryToSave]
        });
      }
    }

    await DataService.saveProduct(prodToSave);
    setIsProductModalOpen(false);
    setEditingProduct(null);
    setIsAddingNewCategory(false);
    setNewCategoryName('');
  };

  const handleDeleteProduct = async (id: string, name: string) => {
    const confirmed = await AppFeedback.confirm({
      title: 'Eliminar producto',
      message: `¿Desea eliminar el producto "${name}"?`,
      confirmText: 'Sí, eliminar',
      variant: 'danger'
    });
    if (confirmed) {
      await DataService.deleteProduct(id);
      AppFeedback.success(`Producto "${name}" eliminado del inventario.`, 'Producto eliminado');
    }
  };

  const handleSaveStockAdjust = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustingProduct || adjustQuantity <= 0) return;

    const res = await DataService.adjustStock({
      productId: adjustingProduct.id,
      type: adjustType,
      quantity: adjustQuantity,
      reason: adjustReason || (adjustType === 'in' ? 'Ingreso de compra' : 'Ajuste manual')
    });

    if (!res.success) {
      AppFeedback.error(res.error || 'No se pudo ajustar el stock.', 'Error de stock');
      return;
    }

    setIsStockAdjustModalOpen(false);
    setAdjustingProduct(null);
    setAdjustReason('');
    setAdjustQuantity(0);
    AppFeedback.success('Movimiento de stock registrado y sincronizado.', 'Stock actualizado');
  };

  const handleLoadRubroCatalog = async () => {
    const rubroName = appState.storeInfo.businessType || 'Indumentaria / Calzado';
    const confirmed = await AppFeedback.confirm({
      title: 'Cargar catálogo de ejemplo',
      message: `¿Desea cargar el catálogo de productos de ejemplo para el rubro "${rubroName}"?\n\nEsto reemplazará la lista actual con productos característicos de ${rubroName} (talles, colores, categorías y marcas).`,
      confirmText: 'Cargar catálogo',
      variant: 'warning'
    });
    if (confirmed) {
      const catalog = getCatalogForRubro(rubroName);
      await DataService.replaceProducts(catalog);
      AppFeedback.success(`Catálogo de ${rubroName} cargado correctamente.`, 'Catálogo actualizado');
    }
  };

  return (
    <div className="space-y-5">
      {/* Header & Main Actions */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight text-slate-900">Control de Stock e Inventario</h1>
            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-indigo-50 text-indigo-700 border border-indigo-200/70">
              {appState.storeInfo.businessType || 'Comercio General'}
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">Gestione catálogo, precios, alertas de bajo stock y movimientos de mercadería.</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isMasterAdmin && (
            <button
              onClick={handleLoadRubroCatalog}
              className="btn-saas-secondary text-indigo-700 border-indigo-200/80 hover:bg-indigo-50"
              title={`Cargar catálogo de ejemplo para ${appState.storeInfo.businessType || 'el rubro seleccionado'}`}
            >
              <RefreshCw className="w-3.5 h-3.5 text-indigo-600" />
              <span>Cargar Catálogo ({appState.storeInfo.businessType?.split('/')[0] || 'Rubro'})</span>
            </button>
          )}
          <button
            onClick={() => {
              setBarcodeModalProduct(appState.products[0] || null);
              setIsBarcodeModalOpen(true);
            }}
            className="btn-saas-secondary"
            title="Generar e imprimir etiquetas adhesivas con código de barras"
          >
            <Barcode className="w-4 h-4 text-slate-500" />
            <span>Imprimir Barcode</span>
          </button>
          <button
            onClick={() => exportProductsExcel(appState.products, appState.suppliers)}
            className="btn-saas-secondary"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
            <span>Exportar Excel</span>
          </button>
          <button
            onClick={handleOpenNewProduct}
            className="btn-saas-primary"
          >
            <Plus className="w-4 h-4" />
            <span>Nuevo Producto</span>
          </button>
        </div>
      </div>

      {/* Modern Segmented Pill Tabs */}
      <div className="flex items-center justify-between">
        <div className="segmented-tabs">
          <button
            onClick={() => setActiveTab('inventory')}
            className={`segmented-tab ${activeTab === 'inventory' ? 'segmented-tab-active' : ''}`}
          >
            <span>Catálogo & Stock</span>
            <span className="px-1.5 py-0.5 rounded-md text-[10px] font-mono font-bold bg-slate-100 text-slate-600">
              {appState.products.length}
            </span>
          </button>
          <button
            onClick={() => setActiveTab('history')}
            className={`segmented-tab ${activeTab === 'history' ? 'segmented-tab-active' : ''}`}
          >
            <span>Historial Movimientos</span>
            <span className="px-1.5 py-0.5 rounded-md text-[10px] font-mono font-bold bg-slate-100 text-slate-600">
              {appState.stockMovements.length}
            </span>
          </button>
        </div>
      </div>

      {activeTab === 'inventory' ? (
        <div className="saas-card rounded-2xl overflow-hidden">
          {/* Integrated Unified Search & Filter Toolbar */}
          <div className="p-4 border-b border-slate-100 bg-white flex flex-col md:flex-row items-center justify-between gap-3">
            <div className="relative w-full md:max-w-md group">
              <Search className="w-4 h-4 text-slate-400 group-focus-within:text-indigo-500 transition-colors absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Buscar por código SKU, nombre, marca o categoría..."
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                className="w-full pl-10 pr-4 py-2 bg-slate-50/90 hover:bg-slate-100/70 focus:bg-white border border-slate-200/80 focus:border-indigo-500/50 rounded-xl text-xs sm:text-[13px] transition-all focus:outline-none focus:ring-4 focus:ring-indigo-500/10 font-medium text-slate-800 placeholder:text-slate-400"
              />
            </div>

            <div className="flex items-center gap-2 w-full md:w-auto">
              {/* Filter Category */}
              <select
                value={selectedCategory}
                onChange={e => setSelectedCategory(e.target.value)}
                className="flex-1 md:flex-none bg-white hover:bg-slate-50 border border-slate-200/90 rounded-xl px-3 py-2 text-xs font-semibold text-slate-700 focus:outline-none focus:ring-4 focus:ring-indigo-500/10 focus:border-indigo-500/50 transition-all cursor-pointer"
              >
                <option value="ALL">Todas las Categorías</option>
                {categories.map(cat => (
                  <option key={cat} value={cat}>{cat}</option>
                ))}
              </select>

              {/* Toggle Low Stock */}
              <button
                onClick={() => setOnlyLowStock(!onlyLowStock)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold transition-all border cursor-pointer ${
                  onlyLowStock
                    ? 'bg-amber-500 text-white border-amber-600 shadow-xs'
                    : 'bg-white text-slate-700 border-slate-200/90 hover:bg-amber-50 hover:text-amber-700 hover:border-amber-200'
                }`}
              >
                <AlertTriangle className={`w-3.5 h-3.5 ${onlyLowStock ? 'text-white' : 'text-amber-500'}`} />
                <span>Solo Bajo Stock</span>
              </button>
            </div>
          </div>

          {/* Products Table */}
          <div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="uppercase">
                  <tr>
                    <th className="px-5 py-3">Código / SKU</th>
                    <th className="px-4 py-3">Producto</th>
                    <th className="px-4 py-3">Categoría</th>
                    <th className="px-4 py-3">Proveedor</th>
                    <th className="px-4 py-3 text-right">Costo</th>
                    <th className="px-4 py-3 text-right">Venta</th>
                    <th className="px-4 py-3 text-center">Margen</th>
                    <th className="px-4 py-3 text-center">Stock</th>
                    <th className="px-5 py-3 text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredProducts.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="text-center py-12 text-slate-400">
                        No se encontraron productos coincidentes.
                      </td>
                    </tr>
                  ) : (
                    paginatedProducts.map(prod => {
                      const isLow = prod.stock <= prod.minStock;
                      const marginPct = prod.costPrice > 0
                        ? (((prod.salePrice - prod.costPrice) / prod.costPrice) * 100).toFixed(1)
                        : '0.0';

                      return (
                        <tr key={prod.id} className={`group ${isLow ? 'bg-amber-50/30' : ''}`}>
                          <td className="px-5 py-3.5">
                            <div className="flex items-center space-x-2">
                              <Barcode className="w-3.5 h-3.5 text-slate-300 group-hover:text-indigo-400 transition-colors flex-shrink-0" />
                              <span className="font-mono text-[11.5px] font-semibold text-slate-600">{prod.code}</span>
                            </div>
                          </td>
                          <td className="px-4 py-3.5">
                            <div className="flex items-center gap-3">
                              {getProductImageUrl(prod) ? (
                                <img
                                  src={getProductImageUrl(prod)}
                                  alt={prod.name}
                                  loading="lazy"
                                  onError={(e) => {
                                    (e.currentTarget as HTMLImageElement).style.display = 'none';
                                  }}
                                  className="w-10 h-10 rounded-lg object-cover border border-slate-200/80 flex-shrink-0 bg-slate-50"
                                />
                              ) : (
                                <div className="w-10 h-10 rounded-lg border border-slate-200/80 flex-shrink-0 bg-slate-50 flex items-center justify-center">
                                  <Package className="w-4 h-4 text-slate-300" />
                                </div>
                              )}
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="font-bold text-slate-900 text-[13px]">{prod.name}</span>
                                  {prod.brand && (
                                    <span className="px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-slate-100 text-slate-600 border border-slate-200/80">
                                      {prod.brand}
                                    </span>
                                  )}
                                </div>
                                {(prod.size || prod.color) && (
                                  <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                                    {prod.size && (
                                      <span className="text-[11px] font-medium text-indigo-600 bg-indigo-50/70 px-1.5 py-0.2 rounded">
                                        Talle: {prod.size}
                                      </span>
                                    )}
                                    {prod.color && (
                                      <span className="text-[11px] font-medium text-slate-500">
                                        {prod.color}
                                      </span>
                                    )}
                                  </div>
                                )}
                                {prod.description && <span className="text-[11px] text-slate-400 line-clamp-1 mt-0.5">{prod.description}</span>}
                              </div>
                            </div>
                          </td>
                          <td className="px-4 py-3.5">
                            <span className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-slate-100/80 text-slate-600 border border-slate-200/60">
                              {prod.category}
                            </span>
                          </td>
                          <td className="px-4 py-3.5 text-slate-600 font-medium">{supplierMap.get(prod.supplierId) || '—'}</td>
                          <td className="px-4 py-3.5 text-right font-mono text-slate-500">${(prod.costPrice || 0).toLocaleString('es-AR')}</td>
                          <td className="px-4 py-3.5 text-right font-mono font-bold text-slate-900 text-[13px]">${(prod.salePrice || 0).toLocaleString('es-AR')}</td>
                          <td className="px-4 py-3.5 text-center">
                            <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-mono font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200/60">
                              +{marginPct}%
                            </span>
                          </td>
                          <td className="px-4 py-3.5 text-center">
                            <span className={`px-2.5 py-1 rounded-lg text-xs font-mono font-bold inline-block min-w-[68px] border ${
                              isLow
                                ? 'bg-amber-50 text-amber-800 border-amber-200'
                                : 'bg-emerald-50/80 text-emerald-700 border-emerald-200/70'
                            }`}>
                              {prod.stock} {prod.unit}
                            </span>
                            {isLow && (
                              <span className="block text-[10px] text-amber-600 font-semibold mt-0.5">Mín: {prod.minStock}</span>
                            )}
                          </td>
                          <td className="px-5 py-3.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              <button
                                onClick={() => {
                                  setBarcodeModalProduct(prod);
                                  setIsBarcodeModalOpen(true);
                                }}
                                className="p-1.5 rounded-lg text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 transition-colors cursor-pointer"
                                title="Imprimir etiqueta con código de barras"
                              >
                                <Barcode className="w-4 h-4" />
                              </button>
                              <button
                                onClick={() => {
                                  setAdjustingProduct(prod);
                                  setAdjustQuantity(0);
                                  setIsStockAdjustModalOpen(true);
                                }}
                                className="px-2.5 py-1 rounded-lg bg-white hover:bg-indigo-50 text-slate-700 hover:text-indigo-700 border border-slate-200/90 hover:border-indigo-200 font-semibold text-[11px] transition-all cursor-pointer"
                                title="Ingreso / Ajuste de stock"
                              >
                                Ajustar
                              </button>
                              <button
                                onClick={() => {
                                  setEditingProduct(prod);
                                  setIsProductModalOpen(true);
                                }}
                                className="p-1.5 rounded-lg text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 transition-colors cursor-pointer"
                                title="Editar producto"
                              >
                                <Edit className="w-4 h-4" />
                              </button>
                              <button
                                onClick={() => handleDeleteProduct(prod.id, prod.name)}
                                className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                                title="Eliminar producto"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            <Pagination
              currentPage={productPage}
              totalItems={filteredProducts.length}
              pageSize={productPageSize}
              onPageChange={setProductPage}
              onPageSizeChange={setProductPageSize}
              pageSizeOptions={[10, 20, 50, 100]}
              itemLabel="productos"
            />
          </div>
        </div>
      ) : (
        /* Movement History Table */
        <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 uppercase tracking-wider font-semibold border-b border-slate-200">
              <tr>
                <th className="px-4 py-3">Fecha</th>
                <th className="px-4 py-3">Producto</th>
                <th className="px-4 py-3">Tipo Movimiento</th>
                <th className="px-4 py-3 text-center">Cantidad</th>
                <th className="px-4 py-3 text-center">Stock Ant. &rarr; Nuevo</th>
                <th className="px-4 py-3">Motivo / Referencia</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {paginatedMovements.length === 0 ? (
                <tr>
                  <td colSpan={6} className="text-center py-8 text-slate-400">
                    No hay movimientos de stock registrados.
                  </td>
                </tr>
              ) : (
                paginatedMovements.map(sm => (
                  <tr key={sm.id} className="hover:bg-slate-50 transition-colors">
                    <td className="px-4 py-3 text-slate-500">{new Date(sm.date).toLocaleString('es-AR')}</td>
                    <td className="px-4 py-3 font-bold text-slate-900">{sm.productName}</td>
                    <td className="px-4 py-3">
                      <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                        sm.type === 'in' ? 'bg-emerald-100 text-emerald-800' :
                        sm.type === 'sale' ? 'bg-indigo-100 text-indigo-800' :
                        sm.type === 'withdrawal' ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-800'
                      }`}>
                        {sm.type === 'in' ? 'Entrada' : sm.type === 'out' ? 'Salida' : sm.type}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-center font-bold">{sm.quantity}</td>
                    <td className="px-4 py-3 text-center text-slate-600">
                      {sm.previousStock} &rarr; <span className="font-bold text-slate-900">{sm.newStock}</span>
                    </td>
                    <td className="px-4 py-3 text-slate-600">{sm.reason}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>

          <Pagination
            currentPage={historyPage}
            totalItems={appState.stockMovements.length}
            pageSize={historyPageSize}
            onPageChange={setHistoryPage}
            onPageSizeChange={setHistoryPageSize}
            pageSizeOptions={[10, 20, 50, 100]}
            itemLabel="movimientos"
          />
        </div>
      )}

      {/* Product Create/Edit Modal — Alegra-inspired Clean SaaS Layout */}
      {isProductModalOpen && editingProduct && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-3xl w-full shadow-[0_24px_70px_-15px_rgba(15,23,42,0.28)] border border-slate-200/80 overflow-hidden flex flex-col max-h-[92vh]">
            {/* Modal Header */}
            <div className="px-6 py-4 bg-white border-b border-slate-100 flex items-center justify-between flex-shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-600">
                  <Package className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-extrabold text-slate-900 text-base tracking-tight leading-tight">
                    {editingProduct.name ? 'Editar Producto' : 'Nuevo Producto'}
                  </h3>
                  <p className="text-[11px] text-slate-500 font-medium mt-0.5">
                    Completá los datos del artículo para tu inventario y punto de venta
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsProductModalOpen(false)}
                className="w-8 h-8 rounded-xl bg-slate-100/80 hover:bg-slate-200/80 text-slate-500 hover:text-slate-700 flex items-center justify-center transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveProduct} className="flex flex-col flex-1 min-h-0">
              {/* Scrollable 2-Column Body */}
              <div className="p-6 overflow-y-auto grid grid-cols-1 md:grid-cols-12 gap-6">
                {/* LEFT COLUMN: Datos generales, Precios y Stock */}
                <div className="md:col-span-7 space-y-5">
                  {/* Nombre del Producto */}
                  <div className="space-y-1.5">
                    <label className="text-[12px] font-semibold text-slate-700 block">
                      Nombre del producto <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      value={editingProduct.name || ''}
                      onChange={e => setEditingProduct({ ...editingProduct, name: e.target.value })}
                      className="w-full px-3.5 py-2.5 bg-white border border-slate-200 hover:border-slate-300 rounded-xl text-[13px] font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 transition-all"
                      placeholder="Ej. Coca-Cola 2.25L, Remera Algodón, Cemento 50kg..."
                    />
                  </div>

                  {/* Categoría & Unidad */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <label className="text-[12px] font-semibold text-slate-700">Categoría</label>
                        {!isAddingNewCategory && (
                          <button
                            type="button"
                            onClick={() => {
                              setIsAddingNewCategory(true);
                              setTimeout(() => newCategoryInputRef.current?.focus(), 50);
                            }}
                            className="text-[11px] text-indigo-600 hover:text-indigo-700 font-semibold flex items-center gap-0.5 cursor-pointer"
                          >
                            <Plus className="w-3 h-3" />
                            <span>Nueva</span>
                          </button>
                        )}
                      </div>

                      {!isAddingNewCategory ? (
                        <select
                          value={editingProduct.category || ''}
                          onChange={e => {
                            if (e.target.value === '__NEW__') {
                              setIsAddingNewCategory(true);
                              setTimeout(() => newCategoryInputRef.current?.focus(), 50);
                            } else {
                              setEditingProduct({ ...editingProduct, category: e.target.value });
                            }
                          }}
                          className="w-full px-3.5 py-2.5 bg-white border border-slate-200 hover:border-slate-300 rounded-xl text-[13px] font-medium text-slate-800 focus:outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 transition-all cursor-pointer"
                        >
                          <option value="">Seleccionar...</option>
                          {categories.map(cat => (
                            <option key={cat} value={cat}>
                              {cat}
                            </option>
                          ))}
                          <option value="__NEW__" className="text-indigo-600 font-bold">
                            + Crear nueva categoría...
                          </option>
                        </select>
                      ) : (
                        <div className="space-y-2 p-2.5 bg-indigo-50/50 border border-indigo-200/80 rounded-xl">
                          <input
                            ref={newCategoryInputRef}
                            type="text"
                            value={newCategoryName}
                            onChange={e => setNewCategoryName(e.target.value)}
                            onKeyDown={e => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleSaveNewCategory();
                              } else if (e.key === 'Escape') {
                                setIsAddingNewCategory(false);
                                setNewCategoryName('');
                              }
                            }}
                            placeholder="Nombre de categoría..."
                            className="w-full px-3 py-1.5 border border-indigo-300 rounded-lg bg-white text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                            autoFocus
                          />
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={handleSaveNewCategory}
                              disabled={!newCategoryName.trim()}
                              className="flex-1 py-1.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white rounded-lg text-[11px] font-bold flex items-center justify-center gap-1 transition-colors cursor-pointer"
                            >
                              <Check className="w-3 h-3" />
                              <span>Guardar</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setIsAddingNewCategory(false);
                                setNewCategoryName('');
                              }}
                              className="px-2.5 py-1.5 text-slate-600 hover:text-slate-800 bg-white border border-slate-200 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer"
                            >
                              Cancelar
                            </button>
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-[12px] font-semibold text-slate-700 block">Unidad de medida</label>
                      <select
                        value={editingProduct.unit || 'un'}
                        onChange={e => setEditingProduct({ ...editingProduct, unit: e.target.value as ProductUnit })}
                        className="w-full px-3.5 py-2.5 bg-white border border-slate-200 hover:border-slate-300 rounded-xl text-[13px] font-medium text-slate-800 focus:outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 transition-all cursor-pointer"
                      >
                        {(() => {
                          const b = (appState.storeInfo.businessType || '').toLowerCase();
                          if (b.includes('carniceria') || b.includes('carnicería') || b.includes('fiambre') || b.includes('granja')) {
                            return (
                              <>
                                <optgroup label="⭐ RECOMENDADAS PARA CARNICERÍA / FIAMBRERÍA">
                                  <option value="kg">Kilogramos (kg)</option>
                                  <option value="gr">Gramos (gr)</option>
                                  <option value="horma">Horma (queso / fiambre)</option>
                                  <option value="un">Unidad (un)</option>
                                </optgroup>
                                <optgroup label="OTRAS UNIDADES">
                                  <option value="caja">Caja</option>
                                  <option value="pack">Pack / Paquete</option>
                                  <option value="lt">Litros (lt)</option>
                                  <option value="docena">Docena (12 un)</option>
                                </optgroup>
                              </>
                            );
                          }
                          if (b.includes('verduleria') || b.includes('verdulería') || b.includes('fruta')) {
                            return (
                              <>
                                <optgroup label="⭐ RECOMENDADAS PARA VERDULERÍA">
                                  <option value="kg">Kilogramos (kg)</option>
                                  <option value="atado">Atado (verduras)</option>
                                  <option value="cajón">Cajón</option>
                                  <option value="gr">Gramos (gr)</option>
                                  <option value="un">Unidad (un)</option>
                                </optgroup>
                                <optgroup label="OTRAS UNIDADES">
                                  <option value="caja">Caja</option>
                                  <option value="pack">Pack / Paquete</option>
                                </optgroup>
                              </>
                            );
                          }
                          if (b.includes('gastronomia') || b.includes('panaderia') || b.includes('panadería')) {
                            return (
                              <>
                                <optgroup label="⭐ RECOMENDADAS PARA PANADERÍA / GASTRONOMÍA">
                                  <option value="docena">Docena (12 un)</option>
                                  <option value="kg">Kilogramos (kg)</option>
                                  <option value="un">Unidad (un)</option>
                                </optgroup>
                                <optgroup label="OTRAS UNIDADES">
                                  <option value="caja">Caja</option>
                                  <option value="pack">Pack / Paquete</option>
                                  <option value="lt">Litros (lt)</option>
                                </optgroup>
                              </>
                            );
                          }
                          return (
                            <>
                              <option value="un">Unidad (un)</option>
                              <option value="kg">Kilogramos (kg)</option>
                              <option value="gr">Gramos (gr)</option>
                              <option value="horma">Horma</option>
                              <option value="atado">Atado</option>
                              <option value="cajón">Cajón</option>
                              <option value="lt">Litros (lt)</option>
                              <option value="mt">Metros (mt)</option>
                              <option value="m2">Metros Cuadrados (m²)</option>
                              <option value="caja">Caja</option>
                              <option value="pack">Pack / Paquete</option>
                              <option value="docena">Docena (12 un)</option>
                              <option value="hs">Horas (hs)</option>
                              <option value="serv">Servicio</option>
                              <option value="juego">Juego / Set</option>
                            </>
                          );
                        })()}
                      </select>
                    </div>
                  </div>

                  {/* Proveedor */}
                  <div className="space-y-1.5">
                    <label className="text-[12px] font-semibold text-slate-700 block">Proveedor</label>
                    <select
                      value={editingProduct.supplierId || ''}
                      onChange={e => setEditingProduct({ ...editingProduct, supplierId: e.target.value })}
                      className="w-full px-3.5 py-2.5 bg-white border border-slate-200 hover:border-slate-300 rounded-xl text-[13px] font-medium text-slate-800 focus:outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 transition-all cursor-pointer"
                    >
                      <option value="">Sin proveedor asignado</option>
                      {appState.suppliers.map(s => (
                        <option key={s.id} value={s.id}>{s.name}</option>
                      ))}
                    </select>
                  </div>

                  {/* Precios y Rentabilidad */}
                  <div className="p-4 bg-slate-50/80 border border-slate-200/80 rounded-2xl space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                        Precios y Rentabilidad
                      </span>
                      {(() => {
                        const cost = Number(editingProduct.costPrice) || 0;
                        const sale = Number(editingProduct.salePrice) || 0;
                        const profit = sale - cost;
                        const pct = cost > 0 ? ((profit / cost) * 100).toFixed(1) : null;
                        if (sale <= 0) return null;
                        return (
                          <span className={`px-2 py-0.5 rounded-full text-[11px] font-mono font-bold ${
                            profit >= 0
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/80'
                              : 'bg-rose-50 text-rose-700 border border-rose-200/80'
                          }`}>
                            {profit >= 0 ? '+' : ''}${profit.toLocaleString('es-AR')}
                            {pct !== null ? ` (${pct}%)` : ''}
                          </span>
                        );
                      })()}
                    </div>

                    <div className="grid grid-cols-2 gap-3.5">
                      <div className="space-y-1.5">
                        <label className="text-[12px] font-semibold text-slate-700 block">Precio de costo</label>
                        <div className="relative">
                          <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 font-mono text-xs font-semibold">$</span>
                          <input
                            type="number"
                            min="0"
                            step="any"
                            placeholder="0.00"
                            value={editingProduct.costPrice || ''}
                            onChange={e => setEditingProduct({ ...editingProduct, costPrice: Number(e.target.value) })}
                            className="w-full pl-8 pr-3.5 py-2.5 bg-white border border-slate-200 hover:border-slate-300 rounded-xl text-[13px] font-mono font-semibold text-slate-800 placeholder:text-slate-300 focus:outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 transition-all"
                          />
                        </div>
                      </div>
                      <div className="space-y-1.5">
                        <label className="text-[12px] font-semibold text-slate-700 block">
                          Precio de venta <span className="text-rose-500">*</span>
                        </label>
                        <div className="relative">
                          <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-indigo-500 font-mono text-xs font-bold">$</span>
                          <input
                            type="number"
                            min="0"
                            step="any"
                            placeholder="0.00"
                            value={editingProduct.salePrice || ''}
                            onChange={e => setEditingProduct({ ...editingProduct, salePrice: Number(e.target.value) })}
                            className="w-full pl-8 pr-3.5 py-2.5 bg-white border border-slate-200 hover:border-slate-300 rounded-xl text-[13px] font-mono font-bold text-slate-900 placeholder:text-slate-300 focus:outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 transition-all"
                          />
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Inventario */}
                  <div className="grid grid-cols-2 gap-3.5">
                    <div className="space-y-1.5">
                      <label className="text-[12px] font-semibold text-slate-700 block">Stock actual</label>
                      <input
                        type="number"
                        min="0"
                        value={editingProduct.stock ?? 0}
                        onChange={e => setEditingProduct({ ...editingProduct, stock: Number(e.target.value) })}
                        className="w-full px-3.5 py-2.5 bg-white border border-slate-200 hover:border-slate-300 rounded-xl text-[13px] font-mono font-semibold text-slate-800 focus:outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 transition-all"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-[12px] font-semibold text-slate-700 block">Stock mínimo alerta</label>
                      <input
                        type="number"
                        min="0"
                        value={editingProduct.minStock ?? 5}
                        onChange={e => setEditingProduct({ ...editingProduct, minStock: Number(e.target.value) })}
                        className="w-full px-3.5 py-2.5 bg-white border border-slate-200 hover:border-slate-300 rounded-xl text-[13px] font-mono font-semibold text-slate-800 focus:outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 transition-all"
                      />
                    </div>
                  </div>
                </div>

                {/* RIGHT COLUMN: Imagen del Artículo & Código de Barras */}
                <div className="md:col-span-5 space-y-5">
                  {/* Alegra-style Image Upload Card */}
                  <div className="p-4 bg-slate-50/70 border border-slate-200/80 rounded-2xl space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                        Imagen del artículo
                      </span>
                      {editingProduct.imageUrl && (
                        <button
                          type="button"
                          onClick={() => setEditingProduct({ ...editingProduct, imageUrl: '' })}
                          className="text-[11px] font-semibold text-rose-500 hover:text-rose-700 cursor-pointer"
                        >
                          Quitar
                        </button>
                      )}
                    </div>

                    <label className="group relative block w-full h-40 rounded-2xl border-2 border-dashed border-slate-200 hover:border-indigo-400 bg-white overflow-hidden cursor-pointer transition-all">
                      {editingProduct.imageUrl ? (
                        <>
                          <img
                            src={editingProduct.imageUrl}
                            alt="Vista previa"
                            className="w-full h-full object-contain p-2 bg-white"
                          />
                          <div className="absolute inset-0 bg-slate-900/45 opacity-0 group-hover:opacity-100 transition-opacity flex flex-col items-center justify-center text-white gap-1">
                            <Upload className="w-5 h-5" />
                            <span className="text-xs font-bold">Cambiar imagen</span>
                          </div>
                        </>
                      ) : (
                        <div className="w-full h-full flex flex-col items-center justify-center p-4 text-center gap-2">
                          <div className="w-11 h-11 rounded-2xl bg-indigo-50 text-indigo-500 group-hover:bg-indigo-100 group-hover:scale-105 transition-all flex items-center justify-center">
                            <ImageIcon className="w-5 h-5" />
                          </div>
                          <div>
                            <p className="text-xs font-bold text-slate-700 group-hover:text-indigo-600 transition-colors">
                              Subir foto del producto
                            </p>
                            <p className="text-[10px] text-slate-400 mt-0.5">
                              JPG, PNG o WebP · Compresión automática
                            </p>
                          </div>
                        </div>
                      )}
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          try {
                            const compressed = await compressProductImage(file);
                            setEditingProduct(prev => prev ? { ...prev, imageUrl: compressed } : null);
                          } catch (err: any) {
                            AppFeedback.error(err?.message || 'No se pudo cargar la imagen.');
                          }
                          e.target.value = '';
                        }}
                      />
                    </label>

                    <input
                      type="url"
                      placeholder="O pegar URL de imagen (https://...)"
                      value={editingProduct.imageUrl?.startsWith('data:') ? '' : (editingProduct.imageUrl || '')}
                      onChange={e => setEditingProduct({ ...editingProduct, imageUrl: e.target.value })}
                      className="w-full px-3 py-2 bg-white border border-slate-200 hover:border-slate-300 rounded-xl text-[11px] text-slate-700 placeholder:text-slate-400 focus:outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 transition-all"
                    />
                  </div>

                  {/* Código / Barcode Card */}
                  <div className="p-4 bg-slate-50/70 border border-slate-200/80 rounded-2xl space-y-2.5">
                    <div className="flex items-center justify-between">
                      <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                        Código / Barcode <span className="text-rose-500">*</span>
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          const randomCode = `779${Math.floor(100000000 + Math.random() * 900000000)}`;
                          setEditingProduct({ ...editingProduct, code: randomCode });
                        }}
                        className="px-2 py-0.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-[10px] text-indigo-700 font-bold flex items-center gap-1 transition-colors cursor-pointer"
                        title="Generar código de barras aleatorio EAN-13"
                      >
                        <RefreshCw className="w-2.5 h-2.5" />
                        <span>Auto Gen</span>
                      </button>
                    </div>

                    <input
                      type="text"
                      required
                      value={editingProduct.code || ''}
                      onChange={e => setEditingProduct({ ...editingProduct, code: e.target.value })}
                      className="w-full px-3.5 py-2.5 bg-white border border-slate-200 hover:border-slate-300 rounded-xl text-xs font-mono font-bold text-slate-800 focus:outline-none focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 transition-all"
                      placeholder="Ej: 101, 205 o EAN-13..."
                    />

                    {editingProduct.code && (
                      <div className="p-2 bg-white border border-slate-200/80 rounded-xl flex items-center justify-center">
                        <BarcodeRenderer value={editingProduct.code} width={1.2} height={28} fontSize={10} margin={2} />
                      </div>
                    )}

                    <p className="text-[10px] text-slate-500 leading-relaxed">
                      💡 Para balanzas o acceso rápido podés usar un PLU corto (ej: <span className="font-mono font-bold text-indigo-600">101</span>, <span className="font-mono font-bold text-indigo-600">205</span>).
                    </p>
                  </div>
                </div>
              </div>

              {/* Sticky Footer */}
              <div className="px-6 py-4 bg-slate-50/90 border-t border-slate-100 flex items-center justify-end gap-2.5 flex-shrink-0">
                <button
                  type="button"
                  onClick={() => setIsProductModalOpen(false)}
                  className="px-4 py-2.5 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 font-semibold text-xs transition-colors cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs shadow-sm shadow-indigo-600/20 transition-all active:scale-[0.98] cursor-pointer"
                >
                  Guardar Producto
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Manual Stock Adjust Modal */}
      {isStockAdjustModalOpen && adjustingProduct && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-sm w-full p-6 shadow-2xl space-y-4 text-xs">
            <h3 className="font-bold text-slate-900 text-base">Ajuste Manual de Stock</h3>
            <p className="text-slate-600 font-semibold">{adjustingProduct.name}</p>

            <form onSubmit={handleSaveStockAdjust} className="space-y-3">
              <div>
                <label className="font-semibold text-slate-700 block mb-1">Tipo de Ajuste</label>
                <select
                  value={adjustType}
                  onChange={e => setAdjustType(e.target.value as any)}
                  className="w-full px-3 py-1.5 border rounded bg-slate-50 focus:ring-1 focus:ring-indigo-500"
                >
                  <option value="in">Entrada (+ Ingreso de stock)</option>
                  <option value="out">Salida (- Egreso / Rotura)</option>
                  <option value="adjust">Establecer Stock Exacto</option>
                </select>
              </div>

              <div>
                <label className="font-semibold text-slate-700 block mb-1">Cantidad</label>
                <input
                  type="number"
                  min="1"
                  required
                  value={adjustQuantity || ''}
                  onChange={e => setAdjustQuantity(Number(e.target.value))}
                  className="w-full px-3 py-1.5 border rounded bg-slate-50 focus:ring-1 focus:ring-indigo-500"
                />
              </div>

              <div>
                <label className="font-semibold text-slate-700 block mb-1">Motivo / Observación</label>
                <input
                  type="text"
                  value={adjustReason}
                  onChange={e => setAdjustReason(e.target.value)}
                  className="w-full px-3 py-1.5 border rounded bg-slate-50 focus:ring-1 focus:ring-indigo-500"
                  placeholder="Ej. Ingreso según Remito N°445"
                />
              </div>

              <div className="flex justify-end space-x-2 pt-3">
                <button
                  type="button"
                  onClick={() => setIsStockAdjustModalOpen(false)}
                  className="px-4 py-2 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded bg-indigo-600 hover:bg-indigo-500 text-white font-bold"
                >
                  Confirmar Ajuste
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Barcode Label Modal */}
      <BarcodeLabelModal
        isOpen={isBarcodeModalOpen}
        onClose={() => setIsBarcodeModalOpen(false)}
        products={appState.products}
        selectedProduct={barcodeModalProduct}
        storeInfo={appState.storeInfo}
      />
    </div>
  );
};
