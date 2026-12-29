import { createClient, SupabaseClient, RealtimeChannel } from '@supabase/supabase-js';
import { AppState, AuditCategory, AuditLogEntry, AuditSeverity, CashRegister, Cheque, Customer, CustomerTransaction, CustomerWithdrawal, GlobalPriceIncreaseLog, Product, Sale, StockMovement, StoreAccount, StoreInfo, Supplier, SystemUser, WithdrawalStatus } from '../types';
import { initialAppData } from '../data/mockData';
import { SUPABASE_URL, SUPABASE_KEY } from '../config';
import { AppFeedback } from '../utils/appFeedback';
import bcrypt from 'bcryptjs';

interface OfflineSyncItem {
  id: string;
  table: string;
  action: 'upsert' | 'delete' | 'rpc_sale';
  data: any;
  timestamp: number;
  retries?: number;
  lastError?: string;
}

export class DataService {
  private static listeners: ((state: AppState) => void)[] = [];
  
  // Use the same SUPABASE_URL and SUPABASE_KEY from Vite env vars
  private static supabaseUrl = import.meta.env.VITE_SUPABASE_URL || SUPABASE_URL;
  private static supabaseKey = import.meta.env.VITE_SUPABASE_KEY || SUPABASE_KEY;

  private static currentStoreId: string = localStorage.getItem('gc_store_id') || 'store-demo-a';
  private static currentUserId: string = localStorage.getItem('gc_user_id') || '';
  private static sessionToken: string = localStorage.getItem('gc_session_token') || '';

  public static getSessionToken(): string {
    return this.sessionToken;
  }

  public static initClient(storeId?: string, token?: string): SupabaseClient | null {
    if (!this.supabaseUrl || !this.supabaseKey) {
      return null;
    }
    try {
      const sId = storeId !== undefined ? storeId : this.currentStoreId;
      const sToken = token !== undefined ? token : this.sessionToken;
      const headers: Record<string, string> = {};
      if (sId) {
        headers['x-store-id'] = sId;
      }
      if (sToken) {
        headers['x-session-token'] = sToken;
      }
      return createClient(this.supabaseUrl, this.supabaseKey, {
        global: {
          headers
        }
      });
    } catch (err) {
      console.error('[DataService] Error initializing Supabase client:', err);
      return null;
    }
  }

  public static supabase: SupabaseClient | null = DataService.initClient();

  private static state: AppState = {
    stores: [],
    storeInfo: {} as StoreInfo,
    users: [],
    products: [],
    suppliers: [],
    priceIncreaseLogs: [],
    customers: [],
    customerTransactions: [],
    withdrawals: [],
    sales: [],
    cheques: [],
    cashRegisters: [],
    stockMovements: [],
    auditLogs: []
  };

  private static rawStoreInfos: any[] = [];
  private static isInitialized = false;
  private static isOnline = navigator.onLine;
  private static isSyncing = false;
  private static inFlightFetch: Promise<void> | null = null;
  private static realtimeDebounceTimer: number | null = null;
  private static offlineQueue: OfflineSyncItem[] = [];
  private static lastPaymentFingerprint: { key: string; timestamp: number } | null = null;
  private static recentErrorKeys = new Map<string, number>();
  private static isLoggingError = false;
  private static errorMonitoringInstalled = false;
  private static networkDegraded = false;
  private static lastNetworkAlertAt = 0;

  public static async init() {
    if (this.isInitialized) return;
    this.isInitialized = true;
    
    // 1. Cargar caché offline inmediatamente desde localStorage para arrancar al instante (sin esperar internet)
    this.loadFromLocalCache();

    // 2. Cargar cola de sincronización offline
    this.loadOfflineQueue();

    // 3. Configurar listeners de red (cuando vuelve o se va el WiFi)
    this.setupNetworkListeners();

    // 4. Suscribirse a cambios en tiempo real
    this.setupRealtimeSubscription();

    // 5. Si hay internet, traer datos actualizados y procesar pendientes
    if (navigator.onLine) {
      await this.fetchAllData();
      await this.syncOfflineQueue();
    }

    // 6. Sincronización periódica ligera para múltiples usuarios del mismo comercio
    window.setInterval(() => {
      if (
        navigator.onLine &&
        this.supabase &&
        this.sessionToken &&
        document.visibilityState === 'visible' &&
        !this.isSyncing
      ) {
        void this.fetchAllData();
      }
    }, 30000);
  }

  private static realtimeChannel: RealtimeChannel | null = null;

  private static setupRealtimeSubscription() {
    try {
      if (!this.supabase || typeof this.supabase.channel !== 'function') return;
      if (this.realtimeChannel) {
        this.realtimeChannel.unsubscribe();
        this.realtimeChannel = null;
      }
      const sId = this.currentStoreId || 'store-demo-a';
      this.realtimeChannel = this.supabase
        .channel(`store-${sId}-db-changes`)
        .on('postgres_changes', { 
          event: '*', 
          schema: 'public',
          filter: `storeId=eq.${sId}`
        }, () => {
          if (this.realtimeDebounceTimer !== null) {
            window.clearTimeout(this.realtimeDebounceTimer);
          }
          this.realtimeDebounceTimer = window.setTimeout(() => {
            this.realtimeDebounceTimer = null;
            this.fetchAllData().catch(err => console.warn('[DataService] Error on realtime update:', err));
          }, 1500);
        })
        .subscribe();
    } catch (e) {
      console.warn('[DataService] Realtime subscription notice:', e);
    }
  }

  private static loadFromLocalCache() {
    try {
      const cached = localStorage.getItem('gc_offline_state_v1');
      if (cached) {
        const parsed = JSON.parse(cached);
        if (parsed && typeof parsed === 'object') {
          const cachedUsers = (parsed.users || []).map((u: SystemUser) => {
            const safe = { ...u };
            delete (safe as any).password;
            return {
              ...safe,
              permissions: (Array.isArray(u.permissions) && u.permissions.length > 0)
                ? u.permissions
                : DataService.getUserPermissions(u.id, u.username)
            };
          });

          this.state = {
            stores: parsed.stores || [],
            storeInfo: parsed.storeInfo || {} as StoreInfo,
            users: cachedUsers,
            products: parsed.products || [],
            suppliers: parsed.suppliers || [],
            priceIncreaseLogs: parsed.priceIncreaseLogs || [],
            customers: parsed.customers || [],
            customerTransactions: parsed.customerTransactions || [],
            withdrawals: parsed.withdrawals || [],
            sales: parsed.sales || [],
            cheques: parsed.cheques || [],
            cashRegisters: parsed.cashRegisters || [],
            stockMovements: parsed.stockMovements || []
          };
          this.rawStoreInfos = parsed.rawStoreInfos || [];
          this.notify();
          return;
        }
      }
      
      // Si no hay nada guardado aún y no hay Supabase configurado, cargar estructura demo local
      if (!this.supabaseUrl || !this.supabaseKey) {
        this.state = {
          stores: [
            {
              id: 'store-demo-a',
              name: initialAppData.storeInfo.name,
              cuit: initialAppData.storeInfo.cuit,
              businessType: initialAppData.storeInfo.businessType,
              active: true,
              isDemo: true,
              createdAt: new Date().toISOString()
            }
          ],
          storeInfo: initialAppData.storeInfo,
          users: [],
          products: (initialAppData.products || []).map(p => ({ ...p, storeId: 'store-demo-a' })),
          suppliers: (initialAppData.suppliers || []).map(s => ({ ...s, storeId: 'store-demo-a' })),
          priceIncreaseLogs: (initialAppData.priceIncreaseLogs || []).map(l => ({ ...l, storeId: 'store-demo-a' })),
          customers: (initialAppData.customers || []).map(c => ({ ...c, storeId: 'store-demo-a' })),
          customerTransactions: (initialAppData.customerTransactions || []).map(t => ({ ...t, storeId: 'store-demo-a' })),
          withdrawals: (initialAppData.withdrawals || []).map(w => ({ ...w, storeId: 'store-demo-a' })),
          sales: (initialAppData.sales || []).map(s => ({ ...s, storeId: 'store-demo-a' })),
          cheques: (initialAppData.cheques || []).map(c => ({ ...c, storeId: 'store-demo-a' })),
          cashRegisters: (initialAppData.cashRegisters || []).map(r => ({ ...r, storeId: 'store-demo-a' })),
          stockMovements: (initialAppData.stockMovements || []).map(m => ({ ...m, storeId: 'store-demo-a' }))
        };
        this.rawStoreInfos = [{ ...initialAppData.storeInfo, storeId: 'store-demo-a' }];
        this.saveToLocalCache();
        this.notify();
      }
    } catch (e) {
      console.warn('[DataService] Error loading local cache:', e);
    }
  }

  private static saveToLocalCache() {
    try {
      const sanitizedUsers = (this.state.users || []).map(u => {
        const copy = { ...u };
        delete (copy as any).password;
        return copy;
      });
      const sanitizedStoreInfo = { ...this.state.storeInfo };
      delete (sanitizedStoreInfo as any).afipKey;
      const sanitizedRawStoreInfos = (this.rawStoreInfos || []).map(si => {
        const copy = { ...si };
        delete copy.afipKey;
        return copy;
      });

      const dataToSave = {
        ...this.state,
        storeInfo: sanitizedStoreInfo,
        users: sanitizedUsers,
        rawStoreInfos: sanitizedRawStoreInfos
      };
      localStorage.setItem('gc_offline_state_v1', JSON.stringify(dataToSave));
    } catch (e) {
      console.warn('[DataService] LocalStorage quota exceeded or unavailable:', e);
    }
  }

  private static loadOfflineQueue() {
    try {
      const saved = localStorage.getItem('gc_offline_queue');
      this.offlineQueue = saved ? JSON.parse(saved) : [];
    } catch {
      this.offlineQueue = [];
    }
  }

  private static saveOfflineQueue() {
    try {
      localStorage.setItem('gc_offline_queue', JSON.stringify(this.offlineQueue));
    } catch (e) {
      console.warn('[DataService] Error saving offline queue:', e);
    }
  }

  public static getOfflinePendingCount(): number {
    return this.offlineQueue.length;
  }

  public static isRealtimeConnected(): boolean {
    return this.isOnline;
  }

  public static isNetworkDegraded(): boolean {
    return !this.isOnline || this.networkDegraded;
  }

  private static notifyNetworkDegraded(message?: string) {
    this.networkDegraded = true;
    const now = Date.now();
    if (now - this.lastNetworkAlertAt > 60000) {
      this.lastNetworkAlertAt = now;
      AppFeedback.warning(
        message || 'La conexión con el servidor está lenta o inestable. Tus cambios se guardan localmente y se subirán automáticamente cuando mejore la red.',
        'Red inestable'
      );
    }
    this.notify();
  }

  private static setupNetworkListeners() {
    window.addEventListener('online', async () => {
      console.log('📶 [DataService] Internet restablecido - Modo Online');
      this.isOnline = true;
      this.networkDegraded = false;
      AppFeedback.success('Conexión a internet restablecida. Sincronizando cambios pendientes...', 'Conectado');
      this.notify();
      await this.syncOfflineQueue();
      await this.fetchAllData();
    });

    window.addEventListener('offline', () => {
      console.log('📵 [DataService] Sin conexión - Modo Offline activo');
      this.isOnline = false;
      this.networkDegraded = true;
      AppFeedback.warning(
        'Se cortó internet. Podés seguir trabajando: todo queda guardado en este equipo y se subirá al volver la conexión.',
        'Sin conexión a internet'
      );
      this.notify();
    });
  }

  private static async syncOfflineQueue() {
    if (this.isSyncing || this.offlineQueue.length === 0 || !navigator.onLine || !this.supabase) return;
    this.isSyncing = true;
    console.log(`🔄 [DataService] Sincronizando ${this.offlineQueue.length} acciones pendientes con Supabase...`);

    const remainingQueue: OfflineSyncItem[] = [];

    // Ordenamiento topológico: entidades maestras primero, luego transacciones dependientes
    const tablePriority: Record<string, number> = {
      stores: 1,
      storeInfo: 2,
      users: 3,
      suppliers: 4,
      products: 5,
      customers: 6,
      sales: 7,
      stockMovements: 8,
      withdrawals: 9,
      customerTransactions: 10,
      cheques: 11,
      cashRegisters: 12,
      priceIncreaseLogs: 13
    };

    const sortedQueue = [...this.offlineQueue].sort((a, b) => {
      const pA = tablePriority[a.table] || 99;
      const pB = tablePriority[b.table] || 99;
      if (pA !== pB) return pA - pB;
      return a.timestamp - b.timestamp;
    });

    for (const item of sortedQueue) {
      try {
        if (item.action === 'rpc_sale') {
          const { data: rpcRes, error: rpcErr } = await this.supabase.rpc('process_sale_transaction', {
            p_sale: item.data.sale,
            p_items: item.data.items,
            p_store_id: item.data.storeId
          });
          if (rpcErr) throw rpcErr;
          if (rpcRes && rpcRes.success === false) {
            throw new Error(rpcRes.error || 'Venta offline rechazada por el servidor');
          }
          continue;
        }
        if (item.table === 'users') {
          if (item.action === 'upsert') {
            const { data: rpcRes, error: rpcErr } = await this.supabase.rpc('save_user_secure', { p_user: item.data });
            if (rpcErr && this.isMissingRpcError(rpcErr)) {
              const { error } = await this.supabase.from('users').upsert(item.data, { onConflict: 'id' });
              if (error) throw error;
            } else if (rpcErr) {
              throw rpcErr;
            } else if (rpcRes && rpcRes.success === false) {
              throw new Error(rpcRes.error || 'No autorizado para guardar usuario');
            }
          } else if (item.action === 'delete') {
            const { data: rpcRes, error: rpcErr } = await this.supabase.rpc('delete_user_secure', { p_user_id: item.data.id });
            if (rpcErr && this.isMissingRpcError(rpcErr)) {
              const { error } = await this.supabase.from('users').delete().eq('id', item.data.id);
              if (error) throw error;
            } else if (rpcErr) {
              throw rpcErr;
            } else if (rpcRes && rpcRes.success === false) {
              throw new Error(rpcRes.error || 'No autorizado para eliminar usuario');
            }
          }
          continue;
        }
        if (item.table === 'stores' && item.action === 'upsert') {
          const { data: rpcRes, error: rpcErr } = await this.supabase.rpc('save_store_secure', { p_store: item.data });
          if (rpcErr && this.isMissingRpcError(rpcErr)) {
            const { error } = await this.supabase.from('stores').upsert(item.data, { onConflict: 'id' });
            if (error) throw error;
          } else if (rpcErr) {
            throw rpcErr;
          } else if (rpcRes && rpcRes.success === false) {
            throw new Error(rpcRes.error || 'No autorizado para guardar comercio');
          }
          continue;
        }
        if (item.action === 'upsert') {
          const { error } = await this.supabase.from(item.table).upsert(item.data, { onConflict: 'id' });
          if (error) throw error;
        } else if (item.action === 'delete') {
          const { error } = await this.supabase.from(item.table).delete().eq('id', item.data.id);
          if (error) throw error;
        }
      } catch (err: any) {
        console.warn(`[DataService] Error sincronizando ${item.table} (${item.id}):`, err);
        const retries = (item.retries || 0) + 1;
        if (retries < 5) {
          remainingQueue.push({ ...item, retries, lastError: err?.message || String(err) });
          this.logErrorEvent('SYNC_QUEUE_RETRY', err, 'warning', { table: item.table, action: item.action, retries });
        } else {
          console.error(`[DataService] Elemento descartado tras 5 reintentos fallidos:`, item);
          this.logErrorEvent('SYNC_QUEUE_DROPPED', err, 'critical', { table: item.table, action: item.action, id: item.id });
          AppFeedback.error(`No se pudo sincronizar un registro (${item.table}) tras varios intentos: ${err?.message || 'Error de conexión'}.`, 'Error de sincronización');
        }
      }
    }

    this.offlineQueue = remainingQueue;
    this.saveOfflineQueue();
    this.isSyncing = false;
    this.notify();
  }

  private static getStoredCurrentUser(): SystemUser | null {
    try {
      const raw = localStorage.getItem('gc_current_user');
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  private static async fetchAllData(): Promise<void> {
    if (!this.supabase) return;
    if (this.inFlightFetch) return this.inFlightFetch;

    this.inFlightFetch = (async () => {
    try {
      const sId = this.currentStoreId || 'store-demo-a';
      const currentUser = this.state.users?.find(u => u.id === this.currentUserId) || this.getStoredCurrentUser();
      const isSuperAdmin = currentUser?.role === 'superadmin';
      const isPrincipalAdmin = isSuperAdmin && currentUser?.username?.toLowerCase() === 'admin';

      const safeUserColumns = 'id, storeId, username, email, name, role, active, isDemo, trialExpiresAt, createdAt, lastLogin, permissions';

      const results = await Promise.allSettled([
        isSuperAdmin ? this.supabase.from('stores').select('*').limit(500) : this.supabase.from('stores').select('*').eq('id', sId),
        this.supabase.from('storeInfo').select('*').eq('storeId', sId),
        isSuperAdmin ? this.supabase.from('users').select(safeUserColumns).limit(1000) : this.supabase.from('users').select(safeUserColumns).eq('storeId', sId),
        this.supabase.from('products').select('*').eq('storeId', sId).limit(2000),
        this.supabase.from('suppliers').select('*').eq('storeId', sId).limit(500),
        this.supabase.from('priceIncreaseLogs').select('*').eq('storeId', sId).order('date', { ascending: false }).limit(200),
        this.supabase.from('customers').select('*').eq('storeId', sId).limit(2000),
        this.supabase.from('customerTransactions').select('*').eq('storeId', sId).order('date', { ascending: false }).limit(1000),
        this.supabase.from('withdrawals').select('*').eq('storeId', sId).order('date', { ascending: false }).limit(1000),
        this.supabase.from('sales').select('*').eq('storeId', sId).order('date', { ascending: false }).limit(1000),
        this.supabase.from('cheques').select('*').eq('storeId', sId).order('dueDate', { ascending: false }).limit(500),
        this.supabase.from('cashRegisters').select('*').eq('storeId', sId).order('openDate', { ascending: false }).limit(100),
        this.supabase.from('stockMovements').select('*').eq('storeId', sId).order('date', { ascending: false }).limit(1000),
        isPrincipalAdmin
          ? this.supabase.rpc('get_security_audit_logs', { p_requester_username: 'admin', p_limit: 1 })
          : Promise.resolve({ data: null, error: null })
      ]);

      const [
        storesRes,
        storeInfoRes,
        usersRes,
        productsRes,
        suppliersRes,
        priceIncreaseLogsRes,
        customersRes,
        customerTransactionsRes,
        withdrawalsRes,
        salesRes,
        chequesRes,
        cashRegistersRes,
        stockMovementsRes,
        adminDirectoryRes
      ] = results.map(r => r.status === 'fulfilled' ? r.value : { data: null, error: r.reason });

      // Si Supabase no responde o falla la red, NO destruir los datos locales
      const anyError = results.some(r => r.status === 'rejected' || (r.status === 'fulfilled' && (r.value as any)?.error));
      if (anyError) {
        console.warn('⚠️ [DataService] Supabase no disponible o con errores. Conservando datos de caché local intactos.');
      }

      let hasAnySuccess = false;
      const updatedState = { ...this.state };

      if (adminDirectoryRes?.data?.success) {
        if (Array.isArray(adminDirectoryRes.data.stores) && adminDirectoryRes.data.stores.length > 0) {
          updatedState.stores = adminDirectoryRes.data.stores;
          hasAnySuccess = true;
        }
        if (Array.isArray(adminDirectoryRes.data.users) && adminDirectoryRes.data.users.length > 0) {
          updatedState.users = adminDirectoryRes.data.users.map((u: any) => {
            const existing = this.state.users?.find(eu => eu.id === u.id || eu.username.toLowerCase() === u.username.toLowerCase());
            const perms = Array.isArray(u.permissions)
              ? u.permissions
              : Array.isArray(existing?.permissions)
                ? existing.permissions
                : DataService.getUserPermissions(u.id, u.username);
            const safeUser = { ...u, permissions: perms };
            delete safeUser.password;
            return safeUser;
          });
          hasAnySuccess = true;
        }
      } else {
        if (!storesRes?.error && Array.isArray(storesRes?.data)) {
          updatedState.stores = storesRes.data;
          hasAnySuccess = true;
        }
        if (!usersRes?.error && Array.isArray(usersRes?.data)) {
          const mergedUsers = usersRes.data.map((u: any) => {
            const existing = this.state.users?.find(eu => eu.id === u.id || eu.username.toLowerCase() === u.username.toLowerCase());
            const perms = Array.isArray(u.permissions)
              ? u.permissions
              : Array.isArray(existing?.permissions)
                ? existing.permissions
                : DataService.getUserPermissions(u.id, u.username);
            const safeUser = { ...u, permissions: perms };
            delete safeUser.password;
            return safeUser;
          });
          updatedState.users = mergedUsers;
          hasAnySuccess = true;
        }
      }
      if (!storeInfoRes?.error && Array.isArray(storeInfoRes?.data)) {
        this.rawStoreInfos = storeInfoRes.data.map((si: any) => {
          const copy = { ...si };
          delete copy.afipKey;
          return copy;
        });
        hasAnySuccess = true;
      }
      if (!productsRes?.error && Array.isArray(productsRes?.data)) {
        updatedState.products = productsRes.data;
        hasAnySuccess = true;
      }
      if (!suppliersRes?.error && Array.isArray(suppliersRes?.data)) {
        updatedState.suppliers = suppliersRes.data;
        hasAnySuccess = true;
      }
      if (!priceIncreaseLogsRes?.error && Array.isArray(priceIncreaseLogsRes?.data)) {
        updatedState.priceIncreaseLogs = priceIncreaseLogsRes.data;
      }
      if (!customersRes?.error && Array.isArray(customersRes?.data)) {
        updatedState.customers = customersRes.data;
        hasAnySuccess = true;
      }
      if (!customerTransactionsRes?.error && Array.isArray(customerTransactionsRes?.data)) {
        updatedState.customerTransactions = customerTransactionsRes.data;
      }
      if (!withdrawalsRes?.error && Array.isArray(withdrawalsRes?.data)) {
        updatedState.withdrawals = withdrawalsRes.data;
      }
      if (!salesRes?.error && Array.isArray(salesRes?.data)) {
        updatedState.sales = salesRes.data;
        hasAnySuccess = true;
      }
      if (!chequesRes?.error && Array.isArray(chequesRes?.data)) {
        updatedState.cheques = chequesRes.data;
      }
      if (!cashRegistersRes?.error && Array.isArray(cashRegistersRes?.data)) {
        updatedState.cashRegisters = cashRegistersRes.data;
      }
      if (!stockMovementsRes?.error && Array.isArray(stockMovementsRes?.data)) {
        updatedState.stockMovements = stockMovementsRes.data;
      }

      this.state = updatedState;
      if (hasAnySuccess) {
        this.networkDegraded = false;
        this.saveToLocalCache();
      }
      this.notify();
    } catch (err) {
      console.warn('[DataService] Error en fetchAllData, manteniendo datos locales intactos:', err);
      this.notifyNetworkDegraded();
      this.logErrorEvent('SYNC_FETCH_ERROR', err, 'warning');
    }
    })().finally(() => {
      this.inFlightFetch = null;
    });

    return this.inFlightFetch;
  }

  private static notify() {
    const scopedState = this.getStoreScopedState(this.currentStoreId);
    this.listeners.forEach(listener => listener(scopedState));
  }

  public static getState(): AppState {
    if (!this.state.stores || this.state.stores.length === 0) {
      // If we haven't loaded data yet, return empty structured state
      return this.getStoreScopedState(this.currentStoreId);
    }
    return this.getStoreScopedState(this.currentStoreId);
  }

  public static getStoreScopedState(storeId: string): AppState {
    const sId = storeId || this.currentStoreId || 'store-demo-a';
    const currentUser = this.state.users?.find(u => u.id === this.currentUserId) || this.getStoredCurrentUser();
    const isSuperAdmin = currentUser?.role === 'superadmin';
    
    // Filter strictly by storeId (never leak orphan records without storeId)
    const filterByStore = (arr: any[]) => arr?.filter(item => {
      if (!sId) return false;
      return item.storeId === sId;
    }) || [];

    const products = filterByStore(this.state.products);
    const sales = filterByStore(this.state.sales);
    const customers = filterByStore(this.state.customers);
    const customerTransactions = filterByStore(this.state.customerTransactions);
    const suppliers = filterByStore(this.state.suppliers);
    const cheques = filterByStore(this.state.cheques);
    const cashRegisters = filterByStore(this.state.cashRegisters);
    const withdrawals = filterByStore(this.state.withdrawals);
    const priceIncreaseLogs = filterByStore(this.state.priceIncreaseLogs);
    const stockMovements = filterByStore(this.state.stockMovements);

    const currentStore = (this.state.stores || []).find(st => st.id === sId);
    const matchedStoreInfo = (this.rawStoreInfos || []).find((si: any) => si.storeId === sId)
      || ({} as any);

    const storeInfo: StoreInfo = {
      ...matchedStoreInfo,
      name: currentStore ? currentStore.name : (matchedStoreInfo.name || ''),
      cuit: currentStore ? currentStore.cuit : (matchedStoreInfo.cuit || ''),
      businessType: currentStore ? currentStore.businessType : (matchedStoreInfo.businessType || 'Comercio General / Multirrubro')
    };

    return {
      ...this.state,
      stores: isSuperAdmin ? this.state.stores : currentStore ? [currentStore] : [],
      currentStoreId: sId,
      currentUserId: this.currentUserId,
      storeInfo,
      products,
      sales,
      customers,
      customerTransactions,
      suppliers,
      cheques,
      cashRegisters,
      withdrawals,
      priceIncreaseLogs,
      stockMovements,
      users: isSuperAdmin ? this.state.users : (this.state.users || []).filter(u => 
        (sId && u.storeId === sId) || (!u.storeId && sId === 'store-demo-a') || u.role === 'superadmin'
      )
    };
  }

  public static getUserPermissions(userId?: string, username?: string): string[] | undefined {
    try {
      const raw = localStorage.getItem('gc_user_permissions');
      if (!raw) return undefined;
      const map: Record<string, string[]> = JSON.parse(raw);
      if (userId && map[userId] && Array.isArray(map[userId])) return map[userId];
      if (username && map[username.toLowerCase()] && Array.isArray(map[username.toLowerCase()])) return map[username.toLowerCase()];
    } catch (e) {
      console.warn('[DataService] Error reading gc_user_permissions:', e);
    }
    return undefined;
  }

  public static setUserPermissions(userId: string, username: string, permissions: string[]) {
    try {
      const raw = localStorage.getItem('gc_user_permissions');
      const map: Record<string, string[]> = raw ? JSON.parse(raw) : {};
      if (userId) map[userId] = permissions;
      if (username) map[username.toLowerCase()] = permissions;
      localStorage.setItem('gc_user_permissions', JSON.stringify(map));
    } catch (e) {
      console.warn('[DataService] Error saving gc_user_permissions:', e);
    }
  }

  private static isMissingRpcError(error: any): boolean {
    if (!error) return false;
    const code = String(error.code || '');
    const msg = String(error.message || '').toLowerCase();
    return (
      code === 'PGRST202' ||
      msg.includes('could not find the function')
    );
  }

  public static async validateSession(): Promise<{
    valid: boolean;
    legacyMode?: boolean;
    user?: SystemUser;
    error?: string;
  }> {
    if (!this.supabase) {
      return { valid: true, legacyMode: true };
    }
    if (!navigator.onLine) {
      // Offline: solo permitir continuar si ya existe token de sesión emitido previamente
      if (this.sessionToken && this.currentUserId) {
        return { valid: true, legacyMode: true };
      }
      return { valid: false, error: 'Sin conexión y sin sesión local verificada.' };
    }
    try {
      const { data, error } = await this.supabase.rpc('validate_session');
      if (error) {
        return {
          valid: false,
          error: 'No se pudo validar la sesión con el servidor. Iniciá sesión nuevamente.'
        };
      }
      if (data && data.valid === true && data.user) {
        const serverUser: SystemUser = data.user;
        if (Array.isArray(serverUser.permissions) && serverUser.permissions.length > 0) {
          this.setUserPermissions(serverUser.id, serverUser.username, serverUser.permissions);
        }
        if (serverUser.storeId && serverUser.storeId !== this.currentStoreId && serverUser.role !== 'superadmin') {
          this.setCurrentSession(serverUser.storeId, serverUser.id, this.sessionToken);
        }
        return { valid: true, user: serverUser };
      }
      return {
        valid: false,
        error: data?.error || 'Sesión expirada o no autenticada. Volvé a iniciar sesión.'
      };
    } catch {
      return {
        valid: false,
        error: 'Error de red al validar la sesión. Volvé a iniciar sesión.'
      };
    }
  }

  public static async login(username: string, password: string): Promise<{ success: boolean; user?: SystemUser; token?: string; error?: string }> {
    const cleanUsername = username.trim().toLowerCase();
    const cleanPassword = password.trim();

    // 1. Intentar autenticación atómica y segura en el servidor (Supabase RPC)
    if (navigator.onLine && this.supabase) {
      try {
        const { data, error } = await this.supabase.rpc('authenticate_user', {
          p_username: cleanUsername,
          p_password: cleanPassword
        });

        if (!error && data) {
          if (data.success && data.user) {
            const authenticatedUser: SystemUser = data.user;
            const token = typeof data.token === 'string' ? data.token : '';
            const serverPerms = Array.isArray(authenticatedUser.permissions) ? authenticatedUser.permissions : [];
            if (serverPerms.length > 0) {
              this.setUserPermissions(authenticatedUser.id, authenticatedUser.username, serverPerms);
            } else {
              const storedPerms = this.getUserPermissions(authenticatedUser.id, authenticatedUser.username);
              if (storedPerms && storedPerms.length > 0) {
                authenticatedUser.permissions = storedPerms;
              }
            }

            const targetStoreId = authenticatedUser.storeId || `store-${authenticatedUser.id}`;
            this.setCurrentSession(targetStoreId, authenticatedUser.id, token);
            void this.flushPreLoginAuditErrors(targetStoreId, authenticatedUser);

            if (!token) {
              this.logAuditEvent({
                action: 'Inicio de sesión',
                category: 'auth',
                severity: 'info',
                details: `Ingresó al sistema (@${authenticatedUser.username} · Rol: ${authenticatedUser.role})`,
                usernameOverride: authenticatedUser.username,
                userIdOverride: authenticatedUser.id,
                userRoleOverride: authenticatedUser.role,
                storeIdOverride: targetStoreId
              });
            }
            return { success: true, user: authenticatedUser, token };
          } else if (data.error) {
            if (!data.locked) {
              this.logAuditEvent({
                action: 'Intento de acceso fallido',
                category: 'security',
                severity: 'warning',
                details: `Intento fallido para usuario "${cleanUsername}": ${data.error}`,
                usernameOverride: cleanUsername
              });
            }
            return { success: false, error: data.error };
          }
        }
      } catch (rpcErr) {
        console.warn('[DataService] RPC authenticate_user no disponible, usando fallback local/offline:', rpcErr);
      }
    }

    // 2. Si el servidor no está disponible, solo permitir fallback si estamos offline
    if (navigator.onLine && this.supabaseUrl && this.supabaseKey) {
      return { success: false, error: 'No se pudo verificar el acceso con el servidor. Intente nuevamente.' };
    }

    let foundUser = this.getUserByUsername(cleanUsername);
    if (!foundUser) {
      foundUser = (this.state.users || []).find(u => u.username.toLowerCase() === cleanUsername);
    }

    if (!foundUser) {
      return { success: false, error: 'Usuario o contraseña incorrectos.' };
    }

    if (!foundUser.active) {
      return { success: false, error: 'Este usuario ha sido desactivado por administración.' };
    }

    if (foundUser.isDemo && foundUser.trialExpiresAt) {
      if (new Date().getTime() > new Date(foundUser.trialExpiresAt).getTime()) {
        return { success: false, error: 'El período de prueba ha vencido. Póngase en contacto con administración.' };
      }
    }

    let isPasswordValid = false;
    if (foundUser.password && (foundUser.password.startsWith('$2a$') || foundUser.password.startsWith('$2b$'))) {
      try {
        isPasswordValid = bcrypt.compareSync(password, foundUser.password) || bcrypt.compareSync(cleanPassword, foundUser.password);
      } catch (e) {
        isPasswordValid = false;
      }
    }

    if (!isPasswordValid) {
      return { success: false, error: 'Usuario o contraseña incorrectos.' };
    }

    const safeUser: SystemUser = { ...foundUser };
    delete (safeUser as any).password;
    const storedPerms = this.getUserPermissions(safeUser.id, safeUser.username);
    if (storedPerms && storedPerms.length > 0) {
      safeUser.permissions = storedPerms;
    }

    return { success: true, user: safeUser };
  }

  public static getUserByUsername(username: string): SystemUser | undefined {
    const user = this.state.users.find(u => 
      u.username.toLowerCase() === username.toLowerCase() || 
      u.email?.toLowerCase() === username.toLowerCase()
    );
    if (user) {
      const perms = this.getUserPermissions(user.id, user.username);
      if (perms && perms.length > 0 && (!user.permissions || user.permissions.length === 0)) {
        user.permissions = perms;
      }
    }
    return user;
  }

  public static subscribe(listener: (state: AppState) => void): () => void {
    this.listeners.push(listener);
    listener(this.getState());
    return () => {
      this.listeners = this.listeners.filter(l => l !== listener);
    };
  }

  public static async setCurrentStoreId(storeId: string) {
    this.currentStoreId = storeId;
    localStorage.setItem('gc_store_id', storeId);
    this.supabase = this.initClient(storeId);
    this.setupRealtimeSubscription();
    this.notify();
    if (navigator.onLine) {
      await this.fetchAllData();
    }
  }

  public static getCurrentStoreId(): string {
    return this.currentStoreId;
  }

  public static setCurrentUserId(userId: string) {
    this.currentUserId = userId;
    if (userId) {
      localStorage.setItem('gc_user_id', userId);
    } else {
      localStorage.removeItem('gc_user_id');
    }
    this.notify();
  }

  public static getCurrentUserId(): string {
    return this.currentUserId;
  }

  public static setCurrentSession(storeId: string, userId: string, token?: string) {
    const nextStoreId = storeId || 'store-demo-a';
    const nextUserId = userId || '';
    const nextToken = token !== undefined ? token : this.sessionToken;
    const changed =
      this.currentStoreId !== nextStoreId ||
      this.currentUserId !== nextUserId ||
      this.sessionToken !== nextToken;

    this.currentStoreId = nextStoreId;
    localStorage.setItem('gc_store_id', nextStoreId);

    this.currentUserId = nextUserId;
    if (nextUserId) {
      localStorage.setItem('gc_user_id', nextUserId);
    } else {
      localStorage.removeItem('gc_user_id');
    }

    if (token !== undefined) {
      this.sessionToken = nextToken;
      if (nextToken) {
        localStorage.setItem('gc_session_token', nextToken);
      } else {
        localStorage.removeItem('gc_session_token');
      }
    }

    if (changed) {
      this.supabase = this.initClient(nextStoreId, nextToken);
      this.setupRealtimeSubscription();
      this.notify();
      if (navigator.onLine) {
        void this.fetchAllData();
      }
    }
  }

  public static clearSession() {
    if (this.supabase && this.sessionToken && navigator.onLine) {
      this.supabase.rpc('logout_session').then(
        () => {},
        () => {}
      );
    }
    this.sessionToken = '';
    this.currentUserId = '';
    this.currentStoreId = 'store-demo-a';
    this.offlineQueue = [];
    this.rawStoreInfos = [];
    this.state = {
      stores: [],
      storeInfo: {} as StoreInfo,
      users: [],
      products: [],
      suppliers: [],
      priceIncreaseLogs: [],
      customers: [],
      customerTransactions: [],
      withdrawals: [],
      sales: [],
      cheques: [],
      cashRegisters: [],
      stockMovements: [],
      auditLogs: []
    };
    localStorage.removeItem('gc_session_token');
    localStorage.removeItem('gc_user_id');
    localStorage.removeItem('gc_current_user');
    localStorage.removeItem('gc_user_permissions');
    localStorage.removeItem('gc_offline_state_v1');
    localStorage.removeItem('gc_offline_queue');
    localStorage.setItem('gc_store_id', 'store-demo-a');
    this.supabase = this.initClient('store-demo-a', '');
    this.notify();
  }

  // Generic save/upsert function with Offline Queue support
  private static async saveToSupabase(table: string, data: any) {
    // Ensure storeId is present on local data so filterByStore doesn't drop it
    if (!data.storeId && this.currentStoreId) {
      data.storeId = this.currentStoreId;
    }

    // 1. Update local memory optimistically
    const list = (this.state as any)[table];
    if (Array.isArray(list)) {
      const idx = list.findIndex((item: any) => item.id === data.id);
      if (idx >= 0) list[idx] = data;
      else list.push(data);
      this.saveToLocalCache();
      this.notify();
    }

    // Prepare payload matching Supabase table columns exactly
    let supabasePayload = { ...data };
    if (table === 'customerTransactions') {
      supabasePayload = {
        id: data.id,
        storeId: data.storeId || this.currentStoreId,
        customerId: data.customerId,
        type: data.type,
        amount: Number(data.amount) || 0,
        balanceAfter: Number(data.balanceAfter) || 0,
        date: data.date,
        description: data.description || '',
        saleId: data.saleId || null,
        withdrawalId: data.withdrawalId || null,
        receiptNumber: data.receiptNumber || data.reference || null,
        reference: data.reference || data.receiptNumber || null,
        paymentMethod: data.paymentMethod || null,
        isPartial: data.isPartial ?? null,
        remainingBalance: data.remainingBalance !== undefined ? Number(data.remainingBalance) : null,
        nextPromiseDate: data.nextPromiseDate || null,
        paidWithdrawalIds: data.paidWithdrawalIds || null
      };
    } else if (table === 'customers') {
      supabasePayload = {
        id: data.id,
        storeId: data.storeId || this.currentStoreId,
        name: data.name,
        dniCuit: data.dniCuit || '',
        phone: data.phone || '',
        email: data.email || '',
        address: data.address || '',
        creditLimit: Number(data.creditLimit) || 0,
        currentBalance: Number(data.currentBalance) || 0,
        notes: data.notes || '',
        lastPaymentDate: data.lastPaymentDate || null,
        lastPaymentAmount: data.lastPaymentAmount !== undefined ? Number(data.lastPaymentAmount) : null,
        nextPaymentPromiseDate: data.nextPaymentPromiseDate || null,
        updatedAt: data.updatedAt || new Date().toISOString()
      };
    } else if (table === 'users') {
      supabasePayload = {
        id: data.id,
        storeId: data.storeId || this.currentStoreId,
        username: data.username,
        password: data.password,
        name: data.name,
        role: data.role,
        active: data.active ?? true,
        isDemo: data.isDemo ?? false,
        trialExpiresAt: data.trialExpiresAt || null,
        createdAt: data.createdAt || new Date().toISOString(),
        lastLogin: data.lastLogin || null,
        permissions: data.permissions || []
      };
    }

    // 2. If offline or Supabase not configured/fails, save to offlineQueue
    if (!navigator.onLine || !this.supabase) {
      this.enqueueOfflineAction({
        id: `offline-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        table,
        action: 'upsert',
        data: supabasePayload,
        timestamp: Date.now()
      });
      return;
    }

    try {
      const targetClient =
        supabasePayload.storeId && supabasePayload.storeId !== this.currentStoreId
          ? this.initClient(supabasePayload.storeId) || this.supabase
          : this.supabase;

      let error: any = null;
      if (table === 'users' && !supabasePayload.password) {
        const { password, ...updatePayload } = supabasePayload;
        const res = await targetClient.from(table).update(updatePayload).eq('id', supabasePayload.id);
        error = res.error;
      } else {
        const res = await targetClient.from(table).upsert(supabasePayload);
        error = res.error;
      }

      if (error) {
        if (table === 'users' && error.message?.includes('permissions')) {
          const { permissions, ...payloadWithoutPerms } = supabasePayload;
          if (!payloadWithoutPerms.password) {
            const { password, ...updateNoPass } = payloadWithoutPerms;
            const { error: retryErr } = await targetClient.from(table).update(updateNoPass).eq('id', supabasePayload.id);
            if (retryErr) throw retryErr;
          } else {
            const { error: retryErr } = await targetClient.from(table).upsert(payloadWithoutPerms);
            if (retryErr) throw retryErr;
          }
        } else if (table === 'products' && error.message?.includes('imageUrl')) {
          const { imageUrl, ...payloadWithoutImg } = supabasePayload;
          const { error: retryErr } = await this.supabase.from(table).upsert(payloadWithoutImg);
          if (retryErr) throw retryErr;
        } else if (table === 'customers' && (error.message?.includes('lastPayment') || error.message?.includes('nextPaymentPromiseDate'))) {
          const { lastPaymentDate, lastPaymentAmount, nextPaymentPromiseDate, ...baseCustomer } = supabasePayload;
          const { error: retryErr } = await this.supabase.from(table).upsert(baseCustomer);
          if (retryErr) throw retryErr;
        } else if (table === 'customerTransactions' && (error.message?.includes('paymentMethod') || error.message?.includes('isPartial') || error.message?.includes('remainingBalance') || error.message?.includes('nextPromiseDate') || error.message?.includes('paidWithdrawalIds') || error.message?.includes('reference'))) {
          const { paymentMethod, isPartial, remainingBalance, nextPromiseDate, paidWithdrawalIds, reference, ...baseTx } = supabasePayload;
          const { error: retryErr } = await this.supabase.from(table).upsert(baseTx);
          if (retryErr) throw retryErr;
        } else {
          throw error;
        }
      }
    } catch (err: any) {
      console.warn(`[DataService] Supabase network error on ${table}, queueing offline:`, err);
      if (navigator.onLine) {
        AppFeedback.warning(
          `No se pudo guardar en la nube (${err?.message || 'Error de red'}). El cambio quedó guardado localmente para reintentar.`,
          'Sincronización pendiente'
        );
      }
      this.enqueueOfflineAction({
        id: `offline-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        table,
        action: 'upsert',
        data: supabasePayload,
        timestamp: Date.now()
      });
    }
  }

  // Generic delete function with Offline Queue support
  private static async deleteFromSupabase(table: string, id: string, storeIdOverride?: string) {
    // 1. Update local memory optimistically
    const list = (this.state as any)[table];
    if (Array.isArray(list)) {
      (this.state as any)[table] = list.filter((item: any) => item.id !== id);
      this.saveToLocalCache();
      this.notify();
    }

    // 2. If offline or Supabase not configured/fails, queue action
    if (!navigator.onLine || !this.supabase) {
      this.enqueueOfflineAction({
        id: `offline-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        table,
        action: 'delete',
        data: { id },
        timestamp: Date.now()
      });
      return;
    }

    try {
      const targetClient =
        storeIdOverride && storeIdOverride !== this.currentStoreId
          ? this.initClient(storeIdOverride) || this.supabase
          : this.supabase;
      const { error } = await targetClient.from(table).delete().eq('id', id);
      if (error) throw error;
    } catch (err) {
      console.warn(`[DataService] Supabase network error on delete ${table}, queueing offline:`, err);
      this.enqueueOfflineAction({
        id: `offline-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        table,
        action: 'delete',
        data: { id },
        timestamp: Date.now()
      });
    }
  }

  private static enqueueOfflineAction(item: OfflineSyncItem) {
    if (item.action === 'upsert' && item.data?.id) {
      const existingIdx = this.offlineQueue.findIndex(
        q => q.action === 'upsert' && q.table === item.table && q.data?.id === item.data.id
      );
      if (existingIdx >= 0) {
        this.offlineQueue[existingIdx] = {
          ...item,
          retries: this.offlineQueue[existingIdx].retries || 0
        };
        this.saveOfflineQueue();
        this.notify();
        return;
      }
    }
    this.offlineQueue.push(item);
    this.saveOfflineQueue();
    this.notify();
  }

  public static async forceSyncNow(): Promise<{ success: boolean; syncedCount: number; error?: string }> {
    if (!navigator.onLine) {
      return { success: false, syncedCount: 0, error: 'Sin conexión a Internet' };
    }
    const initialCount = this.offlineQueue.length;
    await this.syncOfflineQueue();
    await this.fetchAllData();
    return { success: true, syncedCount: initialCount - this.offlineQueue.length };
  }

  public static async saveProduct(product: Product) {
    await this.saveToSupabase('products', { ...product, storeId: product.storeId || this.currentStoreId });
  }

  public static async replaceProducts(newProducts: Product[], targetStoreId?: string) {
    const storeId = targetStoreId || this.currentStoreId;
    if (!storeId || storeId.trim() === '') {
      console.error('[DataService] Error de seguridad: replaceProducts abortado porque storeId no está definido.');
      return;
    }
    const productsWithStore = newProducts.map(p => ({ ...p, storeId }));

    // Update local state and cache
    this.state.products = [
      ...this.state.products.filter(p => p.storeId !== storeId),
      ...productsWithStore
    ];
    this.saveToLocalCache();
    this.notify();

    if (navigator.onLine && this.supabase) {
      try {
        const targetClient = (storeId !== this.currentStoreId ? this.initClient(storeId) : null) || this.supabase;
        if (productsWithStore.length > 0) {
          const { error: upsertErr } = await targetClient.from('products').upsert(productsWithStore, { onConflict: 'id' });
          if (upsertErr) throw upsertErr;
        }
        const keepIds = new Set(productsWithStore.map(p => p.id));
        const { data: existingRows } = await targetClient.from('products').select('id').eq('storeId', storeId);
        const idsToDelete = (existingRows || []).map((r: any) => r.id).filter((id: string) => !keepIds.has(id));
        if (idsToDelete.length > 0) {
          await targetClient.from('products').delete().eq('storeId', storeId).in('id', idsToDelete);
        }
      } catch (err) {
        console.warn('[DataService] Error syncing replaceProducts to Supabase:', err);
        for (const prod of productsWithStore) {
          this.enqueueOfflineAction({
            id: `offline-prod-${prod.id}`,
            table: 'products',
            action: 'upsert',
            data: prod,
            timestamp: Date.now()
          });
        }
      }
    } else {
      for (const prod of productsWithStore) {
        this.enqueueOfflineAction({
          id: `offline-prod-${prod.id}`,
          table: 'products',
          action: 'upsert',
          data: prod,
          timestamp: Date.now()
        });
      }
    }
  }

  public static async logAuditEvent(params: {
    action: string;
    category: AuditCategory;
    severity?: AuditSeverity;
    details: string;
    entityId?: string;
    usernameOverride?: string;
    userIdOverride?: string;
    userRoleOverride?: string;
    storeIdOverride?: string;
    metadata?: Record<string, any>;
  }) {
    try {
      let activeUser: SystemUser | undefined;
      try {
        const raw = localStorage.getItem('gc_current_user');
        if (raw) activeUser = JSON.parse(raw);
      } catch {}

      const storeId = params.storeIdOverride || activeUser?.storeId || this.currentStoreId || 'unknown';
      const matchedStore = (this.state.stores || []).find(s => s.id === storeId);
      const entry: AuditLogEntry = {
        id: `aud-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
        timestamp: new Date().toISOString(),
        storeId,
        storeName: matchedStore?.name || this.state.storeInfo?.name || storeId,
        userId: params.userIdOverride || activeUser?.id || this.currentUserId || '',
        username: params.usernameOverride || activeUser?.username || 'sistema',
        userRole: params.userRoleOverride || activeUser?.role || 'unknown',
        action: params.action,
        category: params.category,
        severity: params.severity || 'info',
        details: params.details,
        entityId: params.entityId,
        metadata: params.metadata
      };

      if (!Array.isArray(this.state.auditLogs)) this.state.auditLogs = [];
      this.state.auditLogs = [entry, ...this.state.auditLogs].slice(0, 500);
      this.saveToLocalCache();

      if (navigator.onLine && this.supabase && this.sessionToken) {
        const { error } = await this.supabase.from('auditLogs').insert(entry);
        if (error) {
          console.warn('[DataService] auditLogs insert notice:', error.message);
          this.enqueueOfflineAction({
            id: `offline-aud-${entry.id}`,
            table: 'auditLogs',
            action: 'upsert',
            data: entry,
            timestamp: Date.now()
          });
        }
      } else if (this.sessionToken) {
        this.enqueueOfflineAction({
          id: `offline-aud-${entry.id}`,
          table: 'auditLogs',
          action: 'upsert',
          data: entry,
          timestamp: Date.now()
        });
      } else {
        try {
          const rawPre = localStorage.getItem('gc_pending_prelogin_audit');
          const preList: AuditLogEntry[] = rawPre ? JSON.parse(rawPre) : [];
          preList.unshift(entry);
          localStorage.setItem('gc_pending_prelogin_audit', JSON.stringify(preList.slice(0, 20)));
        } catch {}
      }
    } catch (err) {
      console.warn('[DataService] Error logging audit event:', err);
    }
  }

  private static async flushPreLoginAuditErrors(storeId: string, user: SystemUser) {
    if (!navigator.onLine || !this.supabase || !this.sessionToken) return;
    try {
      const rawPre = localStorage.getItem('gc_pending_prelogin_audit');
      if (!rawPre) return;
      const preList: AuditLogEntry[] = JSON.parse(rawPre);
      if (!Array.isArray(preList) || preList.length === 0) return;
      localStorage.removeItem('gc_pending_prelogin_audit');

      const enriched = preList.map(item => ({
        ...item,
        storeId,
        userId: item.userId || user.id,
        username: item.username === 'sistema' ? user.username : item.username,
        userRole: item.userRole === 'unknown' ? user.role : item.userRole
      }));
      await this.supabase.from('auditLogs').insert(enriched);
    } catch (err) {
      console.warn('[DataService] Error flushing pre-login audit logs:', err);
    }
  }

  /** Registra errores técnicos/crashes en auditLogs con deduplicación y protección contra recursión. */
  public static logErrorEvent(
    source: string,
    error: unknown,
    severity: AuditSeverity = 'warning',
    metadata?: Record<string, any>
  ) {
    if (this.isLoggingError) return;
    const rawMsg = error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : (error as any)?.message || JSON.stringify(error) || 'Error desconocido';
    const message = String(rawMsg).slice(0, 500);
    const dedupeKey = `${source}:${message}`;
    const now = Date.now();
    const lastSeen = this.recentErrorKeys.get(dedupeKey);
    if (lastSeen && now - lastSeen < 15000) return;

    this.recentErrorKeys.set(dedupeKey, now);
    if (this.recentErrorKeys.size > 100) {
      const oldestKey = this.recentErrorKeys.keys().next().value;
      if (oldestKey) this.recentErrorKeys.delete(oldestKey);
    }

    const stack = error instanceof Error && error.stack ? error.stack.slice(0, 500) : undefined;
    try {
      this.isLoggingError = true;
      void this.logAuditEvent({
        action: source,
        category: 'error',
        severity,
        details: message,
        metadata: stack ? { ...metadata, stack } : metadata
      });
    } finally {
      this.isLoggingError = false;
    }
  }

  /** Instala listeners globales de errores JS y promesas no capturadas (idempotente). */
  public static installGlobalErrorMonitoring() {
    if (this.errorMonitoringInstalled || typeof window === 'undefined') return;
    this.errorMonitoringInstalled = true;

    window.addEventListener('error', (event) => {
      const err = event.error || event.message || 'Error de ejecución en ventana';
      this.logErrorEvent('JS_RUNTIME_ERROR', err, 'critical', {
        filename: event.filename,
        lineno: event.lineno,
        colno: event.colno
      });
    });

    window.addEventListener('unhandledrejection', (event) => {
      this.logErrorEvent('UNHANDLED_PROMISE_ERROR', event.reason || 'Promesa rechazada sin capturar', 'warning');
    });
  }

  public static async fetchSecurityAuditData(requesterUsername: string, limit = 500): Promise<{
    success: boolean;
    logs: AuditLogEntry[];
    users: SystemUser[];
    stores: StoreAccount[];
    error?: string;
  }> {
    if (requesterUsername.trim().toLowerCase() !== 'admin') {
      return { success: false, logs: [], users: [], stores: [], error: 'Acceso exclusivo para el administrador principal.' };
    }

    if (navigator.onLine && this.supabase) {
      try {
        const { data, error } = await this.supabase.rpc('get_security_audit_logs', {
          p_requester_username: requesterUsername.trim().toLowerCase(),
          p_limit: limit
        });

        if (!error && data?.success) {
          return {
            success: true,
            logs: Array.isArray(data.logs) ? data.logs : [],
            users: Array.isArray(data.users) ? data.users : (this.state.users || []),
            stores: Array.isArray(data.stores) ? data.stores : (this.state.stores || [])
          };
        }
        if (data?.error) {
          return { success: false, logs: [], users: [], stores: [], error: data.error };
        }
      } catch (err: any) {
        console.warn('[DataService] RPC get_security_audit_logs no disponible:', err);
      }
    }

    return {
      success: true,
      logs: this.state.auditLogs || [],
      users: this.state.users || [],
      stores: this.state.stores || []
    };
  }

  public static async deleteProduct(productId: string) {
    const target = this.state.products.find(p => p.id === productId);
    await this.deleteFromSupabase('products', productId);
    this.logAuditEvent({
      action: 'Producto eliminado',
      category: 'stock',
      severity: 'warning',
      details: `Eliminó el artículo "${target?.name || productId}" (Código: ${target?.code || '-'})`,
      entityId: productId
    });
  }

  public static async saveSale(sale: Sale, options?: { skipCurrentAccountCharge?: boolean }) {
    const saleWithStore = { ...sale, storeId: this.currentStoreId };

    // 1. Descuento de stock en memoria local
    for (const item of sale.items) {
      const prod = this.state.products.find(p => p.id === item.productId);
      if (prod) {
        const prevStock = prod.stock;
        prod.stock -= item.quantity;
        this.state.stockMovements.unshift({
          id: `sm-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
          storeId: this.currentStoreId,
          productId: prod.id,
          productName: prod.name,
          type: 'sale',
          quantity: item.quantity,
          previousStock: prevStock,
          newStock: prod.stock,
          date: sale.date,
          reason: `Venta ${sale.invoiceNumber}`
        });
      }
    }

    // 2. Afectación de Cuenta Corriente y Remitos en memoria local
    let ccAmount = 0;
    let customerObj: Customer | undefined;
    let withdrawalObj: CustomerWithdrawal | undefined;
    let txObj: CustomerTransaction | undefined;

    if (sale.customerId && !options?.skipCurrentAccountCharge) {
      if (sale.paymentMethod === 'current_account' || sale.invoiceType === 'REMITO') {
        ccAmount = sale.totalAmount;
      } else if (sale.paymentsBreakdown && sale.paymentsBreakdown.length > 0) {
        const ccPart = sale.paymentsBreakdown.find(p => p.method === 'current_account');
        if (ccPart) ccAmount = ccPart.amount;
      }

      if (ccAmount > 0) {
        customerObj = this.state.customers.find(c => c.id === sale.customerId);
        if (customerObj) {
          const prevBalance = Number(customerObj.currentBalance) || 0;
          const newBalance = prevBalance + ccAmount;
          customerObj.currentBalance = newBalance;
          customerObj.updatedAt = new Date().toISOString();
          customerObj.storeId = customerObj.storeId || this.currentStoreId;

          const retNumber = sale.invoiceType === 'REMITO'
            ? sale.invoiceNumber.replace(/^FC-/, 'REM-')
            : `REM-${sale.invoiceNumber.replace(/^(FC-|TK-|REM-)/, '')}`;
          const withdrawalId = `with-sale-${sale.id}`;

          withdrawalObj = {
            id: withdrawalId,
            withdrawalNumber: retNumber,
            customerId: customerObj.id,
            customerName: customerObj.name,
            date: sale.date || new Date().toISOString(),
            items: sale.items.map(i => ({
              productId: i.productId,
              productCode: i.code,
              productName: i.productName,
              quantity: i.quantity,
              unitPrice: i.unitPrice,
              totalPrice: i.subtotal
            })),
            totalAmount: ccAmount,
            status: 'pending',
            notes: sale.notes ? `${sale.notes} (Venta ${sale.invoiceNumber})` : `Generado automáticamente desde Venta ${sale.invoiceNumber}`,
            authorizedBy: 'Venta Mostrador',
            storeId: this.currentStoreId,
            saleId: sale.id,
            invoiceNumber: sale.invoiceNumber,
            paidAmount: 0,
            remainingAmount: ccAmount
          };
          this.state.withdrawals.unshift(withdrawalObj);

          const itemsSummary = (sale.items || []).map(i => `${i.quantity}x ${i.productName}`).join(', ');
          txObj = {
            id: `tx-sale-${sale.id}`,
            storeId: this.currentStoreId,
            customerId: sale.customerId,
            customerName: customerObj.name,
            type: 'sale',
            amount: ccAmount,
            balanceAfter: newBalance,
            date: sale.date || new Date().toISOString(),
            description: `Venta ${sale.invoiceType === 'REMITO' ? 'Remito' : 'Cta. Cte.'} #${sale.invoiceNumber}${itemsSummary ? ' (' + itemsSummary + ')' : ''}`,
            saleId: sale.id,
            withdrawalId: withdrawalObj.id
          };
          this.state.customerTransactions.unshift(txObj);
        }
      }
    }

    // 3. Impactar en la Caja abierta en memoria local
    let cashPortion = 0;
    if (sale.paymentMethod === 'cash') {
      cashPortion = Number(sale.totalAmount) || 0;
    } else if (sale.paymentMethod === 'mixed' && Array.isArray(sale.paymentsBreakdown)) {
      const cashPart = sale.paymentsBreakdown.find(p => p.method === 'cash');
      if (cashPart) cashPortion = Number(cashPart.amount) || 0;
    }

    let openRegister = this.state.cashRegisters.find(
      c => c.status === 'open' && (!c.storeId || c.storeId === this.currentStoreId)
    );
    if (cashPortion > 0 && openRegister) {
      openRegister.cashSales = (Number(openRegister.cashSales) || 0) + cashPortion;
      openRegister.expectedTotal = (Number(openRegister.expectedTotal) || 0) + cashPortion;
      if (!Array.isArray(openRegister.movements)) {
        openRegister.movements = [];
      }
      openRegister.movements.unshift({
        id: `mov-sale-${sale.id}`,
        type: 'in',
        amount: cashPortion,
        description: `Venta contado #${sale.invoiceNumber}`,
        category: 'sale',
        date: sale.date || new Date().toISOString(),
        paymentMethod: 'cash'
      });
    }

    // Guardar estado local optimista de inmediato
    this.state.sales.unshift(saleWithStore);
    this.saveToLocalCache();
    this.notify();

    // 4. Persistencia en la nube (Transaccional Atómica vía Supabase RPC)
    let rpcSuccessful = false;
    if (navigator.onLine && this.supabase && !options?.skipCurrentAccountCharge) {
      try {
        const { data: rpcData, error: rpcError } = await this.supabase.rpc('process_sale_transaction', {
          p_sale: saleWithStore,
          p_items: sale.items,
          p_store_id: this.currentStoreId
        });
        if (!rpcError && rpcData) {
          if (rpcData.success === false) {
            throw new Error(rpcData.error || 'La venta fue rechazada por el servidor.');
          }
          rpcSuccessful = true;
          if (rpcData.invoiceNumber) {
            saleWithStore.invoiceNumber = rpcData.invoiceNumber;
          }
          if (typeof rpcData.totalAmount === 'number') {
            saleWithStore.totalAmount = rpcData.totalAmount;
          }
          this.saveToLocalCache();
          this.notify();
        } else if (rpcError) {
          if (!this.isMissingRpcError(rpcError)) {
            void this.fetchAllData();
            throw new Error(rpcError.message || 'Error del servidor al procesar la venta.');
          }
          console.warn('[DataService] RPC process_sale_transaction no disponible, usando fallback:', rpcError.message);
        }
      } catch (rpcErr: any) {
        if (rpcErr?.message && !String(rpcErr.message).toLowerCase().includes('fetch') && !String(rpcErr.message).toLowerCase().includes('network')) {
          // Revert optimistic local state when server explicitly rejects the sale
          void this.fetchAllData();
          throw rpcErr;
        }
        console.warn('[DataService] Error de red al invocar RPC process_sale_transaction:', rpcErr);
        this.logErrorEvent('SALE_RPC_NETWORK_FALLBACK', rpcErr, 'warning', { saleId: saleWithStore.id });
      }
    }

    // Si está offline o en modo legacy sin RPC, encolar venta atómica para sincronización
    if (!rpcSuccessful) {
      if (this.supabase && !options?.skipCurrentAccountCharge) {
        this.enqueueOfflineAction({
          id: `offline-sale-${saleWithStore.id}`,
          table: 'sales',
          action: 'rpc_sale',
          data: {
            sale: saleWithStore,
            items: sale.items,
            storeId: saleWithStore.storeId || this.currentStoreId
          },
          timestamp: Date.now()
        });
      } else {
        await this.saveToSupabase('sales', saleWithStore);
        for (const item of sale.items) {
          const prod = this.state.products.find(p => p.id === item.productId);
          if (prod) {
            await this.saveToSupabase('products', prod);
          }
        }
        if (customerObj) {
          await this.saveCustomer(customerObj);
        }
        if (withdrawalObj) {
          await this.saveToSupabase('withdrawals', withdrawalObj);
        }
        if (txObj) {
          await this.saveCustomerTransaction(txObj);
        }
        if (cashPortion > 0 && openRegister) {
          await this.saveCashRegister(openRegister);
        }
      }
    }
    return { success: true, sale: saleWithStore, offlineQueued: !rpcSuccessful };
  }

  public static async saveCustomer(customer: Customer) {
    await this.saveToSupabase('customers', { ...customer, storeId: this.currentStoreId });
  }

  public static async deleteCustomer(customerId: string) {
    const target = this.state.customers.find(c => c.id === customerId);
    await this.deleteFromSupabase('customers', customerId);
    this.logAuditEvent({
      action: 'Cliente eliminado',
      category: 'customer',
      severity: 'critical',
      details: `Eliminó al cliente "${target?.name || customerId}" (Saldo: $${(target?.currentBalance || 0).toLocaleString('es-AR')})`,
      entityId: customerId
    });
  }

  public static async saveCustomerTransaction(tx: CustomerTransaction) {
    await this.saveToSupabase('customerTransactions', { ...tx, storeId: this.currentStoreId });
  }

  public static async registerCustomerCharge(params: {
    customerId: string;
    amount: number;
    description: string;
    date?: string;
    reference?: string;
  }) {
    const customer = this.state.customers.find(c => c.id === params.customerId);
    if (!customer) return;

    const previousBalance = Number(customer.currentBalance) || 0;
    const newBalance = previousBalance + Number(params.amount);
    customer.currentBalance = newBalance;
    customer.updatedAt = new Date().toISOString();

    await this.saveToSupabase('customers', customer);

    const transaction: CustomerTransaction = {
      id: `tx-chg-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      customerId: params.customerId,
      customerName: customer.name,
      date: params.date || new Date().toISOString(),
      type: 'charge',
      amount: Number(params.amount),
      description: params.description || 'Cargo a Cuenta Corriente / Mercadería Retirada',
      balanceAfter: newBalance,
      reference: params.reference
    };

    await this.saveToSupabase('customerTransactions', transaction);
    return transaction;
  }

  public static async registerCustomerPayment(params: {
    customerId: string;
    amount: number;
    paymentMethod: string;
    notes?: string;
    isPartial?: boolean;
    nextPromiseDate?: string;
    date?: string;
    paidWithdrawalIds?: string[];
  }) {
    const customer = this.state.customers.find(c => c.id === params.customerId);
    if (!customer) return;

    const paymentAmt = Number(params.amount) || 0;
    if (paymentAmt <= 0) return;

    // Guard anti-duplicado: bloquea doble cobro idéntico dentro de 4 segundos
    const fingerprintKey = `${params.customerId}:${paymentAmt}:${params.paymentMethod}`;
    const nowMs = Date.now();
    if (
      this.lastPaymentFingerprint &&
      this.lastPaymentFingerprint.key === fingerprintKey &&
      nowMs - this.lastPaymentFingerprint.timestamp < 4000
    ) {
      console.warn('[DataService] Pago duplicado bloqueado automáticamente:', fingerprintKey);
      return;
    }
    this.lastPaymentFingerprint = { key: fingerprintKey, timestamp: nowMs };

    const txId = `tx-pay-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    const refNum = `REC-${Date.now().toString().slice(-6)}`;

    if (navigator.onLine && this.supabase) {
      try {
        const { data: rpcData, error: rpcError } = await this.supabase.rpc('register_customer_payment_secure', {
          p_payload: {
            id: txId,
            storeId: this.currentStoreId,
            customerId: params.customerId,
            amount: paymentAmt,
            paymentMethod: params.paymentMethod,
            description: params.notes || undefined,
            nextPromiseDate: params.nextPromiseDate,
            date: params.date || new Date().toISOString(),
            paidWithdrawalIds: params.paidWithdrawalIds || [],
            reference: refNum
          }
        });
        if (!rpcError && rpcData) {
          if (rpcData.success === false) {
            throw new Error(rpcData.error || 'No se pudo registrar el cobro en el servidor.');
          }
          await this.fetchAllData();
          return {
            id: rpcData.transactionId || txId,
            storeId: this.currentStoreId,
            customerId: params.customerId,
            customerName: customer.name,
            date: params.date || new Date().toISOString(),
            type: 'payment',
            amount: paymentAmt,
            description: params.notes || `Cobro de Cuenta Corriente (${params.paymentMethod})`,
            balanceAfter: typeof rpcData.balanceAfter === 'number' ? rpcData.balanceAfter : Number(customer.currentBalance) - paymentAmt,
            reference: rpcData.reference || refNum,
            paymentMethod: params.paymentMethod
          };
        }
        if (rpcError && !this.isMissingRpcError(rpcError)) {
          throw new Error(rpcError.message || 'Error al registrar cobro en servidor.');
        }
      } catch (rpcErr: any) {
        if (rpcErr?.message && !String(rpcErr.message).toLowerCase().includes('fetch') && !String(rpcErr.message).toLowerCase().includes('network')) {
          throw rpcErr;
        }
      }
    }

    const previousBalance = Number(customer.currentBalance) || 0;
    const newBalance = Math.round((previousBalance - paymentAmt) * 100) / 100;
    customer.currentBalance = newBalance;
    customer.lastPaymentDate = params.date || new Date().toISOString();
    customer.lastPaymentAmount = paymentAmt;
    customer.updatedAt = new Date().toISOString();

    if (params.nextPromiseDate) {
      customer.nextPaymentPromiseDate = params.nextPromiseDate;
    } else if (newBalance <= 0) {
      customer.nextPaymentPromiseDate = undefined;
    }

    await this.saveCustomer(customer);

    // Imputar pago a los remitos seleccionados
    const updatedWithdrawals: CustomerWithdrawal[] = [];
    if (params.paidWithdrawalIds && params.paidWithdrawalIds.length > 0) {
      let remainingMoney = paymentAmt;
      for (const wId of params.paidWithdrawalIds) {
        const w = this.state.withdrawals.find(item => item.id === wId);
        if (!w || remainingMoney <= 0) continue;

        const prevPaid = Number(w.paidAmount) || 0;
        const currentRemaining = w.remainingAmount !== undefined 
          ? Number(w.remainingAmount) 
          : Math.max(0, Number(w.totalAmount) - prevPaid);

        if (currentRemaining <= 0) continue;

        const paymentForThis = Math.min(remainingMoney, currentRemaining);
        const newPaid = Math.round((prevPaid + paymentForThis) * 100) / 100;
        const newRemaining = Math.max(0, Math.round((Number(w.totalAmount) - newPaid) * 100) / 100);

        w.paidAmount = newPaid;
        w.remainingAmount = newRemaining;
        w.status = newRemaining <= 0 ? 'paid' : 'partial';

        await this.saveToSupabase('withdrawals', w);
        updatedWithdrawals.push(w);
        remainingMoney -= paymentForThis;
      }
    }

    const isPartialPayment = params.isPartial !== undefined ? params.isPartial : newBalance > 0;
    
    let defaultDesc = '';
    if (updatedWithdrawals.length > 0) {
      const remitoNums = updatedWithdrawals.map(w => w.withdrawalNumber).join(', ');
      defaultDesc = `Pago de Remito(s) ${remitoNums} (${params.paymentMethod})`;
      if (newBalance < 0) {
        defaultDesc += ` - Saldo a favor resultante: +$${Math.abs(newBalance).toLocaleString('es-AR')}`;
      } else if (newBalance > 0) {
        defaultDesc += ` - Resta saldo total: $${newBalance.toLocaleString('es-AR')}`;
      }
    } else {
      if (newBalance < 0) {
        defaultDesc = `Entrega a cuenta (${params.paymentMethod}) - Saldo a favor: +$${Math.abs(newBalance).toLocaleString('es-AR')}`;
      } else if (isPartialPayment) {
        defaultDesc = `Pago Parcial / Entrega a cuenta (${params.paymentMethod}) - Resta: $${newBalance.toLocaleString('es-AR')}`;
      } else {
        defaultDesc = `Cancelación Total de Saldo (${params.paymentMethod})`;
      }
    }

    const transaction: CustomerTransaction = {
      id: `tx-pay-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      storeId: this.currentStoreId,
      customerId: params.customerId,
      customerName: customer.name,
      date: params.date || new Date().toISOString(),
      type: 'payment',
      amount: paymentAmt,
      description: params.notes ? params.notes : defaultDesc,
      balanceAfter: newBalance,
      reference: `REC-${Date.now().toString().slice(-6)}`,
      paymentMethod: params.paymentMethod,
      isPartial: isPartialPayment,
      remainingBalance: newBalance,
      nextPromiseDate: params.nextPromiseDate,
      paidWithdrawalIds: params.paidWithdrawalIds
    };

    await this.saveCustomerTransaction(transaction);

    // Impactar en la Caja si el pago de cuenta corriente fue en efectivo
    if (params.paymentMethod === 'cash') {
      const openRegister = this.state.cashRegisters.find(
        c => c.status === 'open' && (!c.storeId || c.storeId === this.currentStoreId)
      );
      if (openRegister) {
        openRegister.accountPayments = (Number(openRegister.accountPayments) || 0) + paymentAmt;
        openRegister.expectedTotal = (Number(openRegister.expectedTotal) || 0) + paymentAmt;
        if (!Array.isArray(openRegister.movements)) {
          openRegister.movements = [];
        }
        openRegister.movements.unshift({
          id: `mov-pay-${transaction.id}`,
          type: 'in',
          amount: paymentAmt,
          description: `Cobro Cta. Cte. ${customer.name}`,
          category: 'customer_payment',
          date: transaction.date,
          paymentMethod: 'cash'
        });
        await this.saveCashRegister(openRegister);
      }
    }

    return transaction;
  }

  public static async annulCustomerPayment(transactionId: string): Promise<{ success: boolean; error?: string }> {
    try {
      const tx = this.state.customerTransactions.find(t => t.id === transactionId && t.type === 'payment');
      if (!tx) return { success: false, error: 'Pago no encontrado' };

      if (navigator.onLine && this.supabase) {
        const { data: rpcData, error: rpcError } = await this.supabase.rpc('annul_customer_payment_secure', {
          p_transaction_id: transactionId
        });
        if (!rpcError && rpcData) {
          if (rpcData.success === false) {
            return { success: false, error: rpcData.error || 'No se pudo anular el pago en el servidor.' };
          }
          await this.fetchAllData();
          this.logAuditEvent({
            action: 'Pago de Cta. Cte. anulado',
            category: 'customer',
            severity: 'warning',
            details: `Anuló un pago de $${(tx.amount || 0).toLocaleString('es-AR')} del cliente "${tx.customerName || tx.customerId}"`,
            entityId: transactionId
          });
          return { success: true };
        }
        if (rpcError && !this.isMissingRpcError(rpcError)) {
          return { success: false, error: rpcError.message || 'Error al anular pago en servidor.' };
        }
      }

      const customer = this.state.customers.find(c => c.id === tx.customerId);
      if (customer) {
        const prevBalance = Number(customer.currentBalance) || 0;
        customer.currentBalance = Math.round((prevBalance + (Number(tx.amount) || 0)) * 100) / 100;
        customer.updatedAt = new Date().toISOString();
        await this.saveCustomer(customer);
      }

      // Revertir ingreso en la caja abierta si fue en efectivo
      if (!tx.paymentMethod || tx.paymentMethod === 'cash') {
        const openRegister = this.state.cashRegisters.find(
          c => c.status === 'open' && (!c.storeId || c.storeId === this.currentStoreId)
        );
        if (openRegister) {
          const amt = Number(tx.amount) || 0;
          openRegister.accountPayments = Math.max(0, (Number(openRegister.accountPayments) || 0) - amt);
          openRegister.expectedTotal = (Number(openRegister.expectedTotal) || 0) - amt;
          if (!Array.isArray(openRegister.movements)) openRegister.movements = [];
          openRegister.movements = openRegister.movements.filter(m => m.id !== `mov-pay-${tx.id}`);
          await this.saveCashRegister(openRegister);
        }
      }

      await this.deleteFromSupabase('customerTransactions', transactionId);
      this.logAuditEvent({
        action: 'Pago de Cta. Cte. anulado',
        category: 'customer',
        severity: 'warning',
        details: `Anuló un pago de $${(tx.amount || 0).toLocaleString('es-AR')} del cliente "${customer?.name || tx.customerId}"`,
        entityId: transactionId
      });
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Error al anular el pago' };
    }
  }

  public static async registerWithdrawal(withdrawal: CustomerWithdrawal) {
    const withStore: CustomerWithdrawal = {
      ...withdrawal,
      paidAmount: withdrawal.paidAmount || 0,
      remainingAmount: withdrawal.remainingAmount !== undefined ? withdrawal.remainingAmount : withdrawal.totalAmount,
      storeId: this.currentStoreId
    };
    await this.saveToSupabase('withdrawals', withStore);

    // Deduct stock for withdrawn items
    for (const item of withdrawal.items) {
      const prod = this.state.products.find(p => p.id === item.productId);
      if (prod) {
        const prevStock = prod.stock;
        prod.stock -= item.quantity;
        await this.saveToSupabase('products', prod);

        await this.saveToSupabase('stockMovements', {
          id: `sm-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
          storeId: this.currentStoreId,
          productId: prod.id,
          productName: prod.name,
          type: 'adjustment',
          quantity: item.quantity,
          previousStock: prevStock,
          newStock: prod.stock,
          date: withdrawal.date,
          reason: `Retiro de mercadería #${withdrawal.withdrawalNumber}`
        });
      }
    }

    // Impactar en la cuenta corriente del cliente como mercadería retirada
    if (withdrawal.customerId && withdrawal.totalAmount > 0) {
      const customer = this.state.customers.find(c => c.id === withdrawal.customerId);
      if (customer) {
        const prevBalance = Number(customer.currentBalance) || 0;
        const newBalance = prevBalance + withdrawal.totalAmount;
        customer.currentBalance = newBalance;
        customer.updatedAt = new Date().toISOString();
        await this.saveCustomer(customer);

        const itemsSummary = (withdrawal.items || []).map(i => `${i.quantity}x ${i.productName}`).join(', ');
        const tx: CustomerTransaction = {
          id: `tx-with-${withdrawal.id}`,
          storeId: this.currentStoreId,
          customerId: withdrawal.customerId,
          customerName: customer.name,
          type: 'withdrawal_billing',
          amount: withdrawal.totalAmount,
          balanceAfter: newBalance,
          date: withdrawal.date || new Date().toISOString(),
          description: `Retiro de Mercadería #${withdrawal.withdrawalNumber}${itemsSummary ? ' (' + itemsSummary + ')' : ''}`,
          withdrawalId: withdrawal.id
        };
        await this.saveCustomerTransaction(tx);
      }
    }
  }

  public static async updateWithdrawalStatus(withdrawalId: string, status: WithdrawalStatus) {
    const withdrawal = this.state.withdrawals.find(w => w.id === withdrawalId);
    if (withdrawal) {
      withdrawal.status = status;
      await this.saveToSupabase('withdrawals', withdrawal);
    }
  }

  public static async applyGlobalPriceIncrease(params: {
    supplierId?: string;
    categoryFilter?: string;
    percentage: number;
    applyToCost: boolean;
    applyToSale: boolean;
    recalculateMargin: boolean;
  }): Promise<{ affectedCount: number }> {
    const storeId = this.currentStoreId;
    const targetSupplierId = params.supplierId && params.supplierId !== 'ALL' ? params.supplierId : '';
    const targetCategory = params.categoryFilter && params.categoryFilter !== 'ALL' ? params.categoryFilter : '';
    const modifiedProducts: Product[] = [];

    const updatedProducts = this.state.products.map(product => {
      if (product.storeId && product.storeId !== storeId) return product;
      if (targetSupplierId && product.supplierId !== targetSupplierId) return product;
      if (targetCategory && product.category !== targetCategory) return product;

      const multiplier = 1 + params.percentage / 100;
      const baseCost = Number(product.costPrice) || 0;
      const baseSale = Number(product.salePrice ?? product.price) || 0;
      let newCostPrice = baseCost;
      let newSalePrice = baseSale;

      if (params.applyToCost) {
        newCostPrice = Math.round(baseCost * multiplier * 100) / 100;
      }

      if (params.applyToSale) {
        newSalePrice = Math.round(baseSale * multiplier * 100) / 100;
      } else if (params.applyToCost && params.recalculateMargin) {
        const currentMargin = product.margin !== undefined
          ? product.margin
          : baseCost > 0
            ? ((baseSale - baseCost) / baseCost) * 100
            : 30;
        newSalePrice = Math.round(newCostPrice * (1 + currentMargin / 100) * 100) / 100;
      }

      const updatedProd: Product = {
        ...product,
        storeId: product.storeId || storeId,
        costPrice: newCostPrice,
        salePrice: newSalePrice,
        updatedAt: new Date().toISOString()
      };

      modifiedProducts.push(updatedProd);
      return updatedProd;
    });

    this.state.products = updatedProducts;
    this.saveToLocalCache();
    this.notify();

    // Sincronización en lote (evita N+1 peticiones simultáneas)
    if (modifiedProducts.length > 0) {
      if (navigator.onLine && this.supabase) {
        try {
          const { error } = await this.supabase.from('products').upsert(modifiedProducts, { onConflict: 'id' });
          if (error) throw error;
        } catch (err) {
          console.warn('[DataService] Error syncing batch price increase, queueing offline:', err);
          for (const prod of modifiedProducts) {
            this.enqueueOfflineAction({
              id: `offline-price-${prod.id}-${Date.now()}`,
              table: 'products',
              action: 'upsert',
              data: prod,
              timestamp: Date.now()
            });
          }
        }
      } else {
        for (const prod of modifiedProducts) {
          this.enqueueOfflineAction({
            id: `offline-price-${prod.id}-${Date.now()}`,
            table: 'products',
            action: 'upsert',
            data: prod,
            timestamp: Date.now()
          });
        }
      }
    }

    const log: GlobalPriceIncreaseLog = {
      id: `log-${Date.now()}`,
      storeId,
      date: new Date().toISOString(),
      percentage: params.percentage,
      supplierId: targetSupplierId || 'ALL',
      supplierName: targetSupplierId
        ? (this.state.suppliers.find(s => s.id === targetSupplierId)?.name || 'Proveedor')
        : 'Todos los proveedores',
      categoryFilter: targetCategory || 'ALL',
      applyToCost: params.applyToCost,
      applyToSale: params.applyToSale,
      recalculateMargin: params.recalculateMargin,
      affectedProductsCount: modifiedProducts.length
    };

    await this.saveToSupabase('priceIncreaseLogs', log);
    this.logAuditEvent({
      action: 'Aumento global de precios',
      category: 'stock',
      severity: 'warning',
      details: `Aplicó +${params.percentage}% a ${modifiedProducts.length} producto(s)`
    });
    return { affectedCount: modifiedProducts.length };
  }

  public static async saveWithdrawal(withdrawal: CustomerWithdrawal) {
    await this.saveToSupabase('withdrawals', { ...withdrawal, storeId: this.currentStoreId });
  }

  public static async saveCheque(cheque: Cheque) {
    await this.saveToSupabase('cheques', { ...cheque, storeId: this.currentStoreId });
  }

  public static async changeChequeStatus(chequeId: string, newStatus: string): Promise<{ success: boolean; error?: string }> {
    if (navigator.onLine && this.supabase) {
      const { data, error } = await this.supabase.rpc('cheque_status_change_secure', {
        p_cheque_id: chequeId,
        p_new_status: newStatus
      });
      if (!error && data) {
        if (data.success === false) {
          return { success: false, error: data.error || 'No se pudo actualizar el cheque.' };
        }
        await this.fetchAllData();
        return { success: true };
      }
      if (error && !this.isMissingRpcError(error)) {
        return { success: false, error: error.message };
      }
    }
    const cheque = this.state.cheques.find(c => c.id === chequeId);
    if (!cheque) return { success: false, error: 'Cheque no encontrado.' };
    await this.saveCheque({ ...cheque, status: newStatus as any });
    return { success: true };
  }

  public static async billWithdrawalsUnified(withdrawalIds: string[]): Promise<{ success: boolean; invoiceNumber?: string; error?: string }> {
    if (navigator.onLine && this.supabase) {
      const { data, error } = await this.supabase.rpc('bill_withdrawals_secure', {
        p_withdrawal_ids: withdrawalIds
      });
      if (!error && data) {
        if (data.success === false) {
          return { success: false, error: data.error || 'No se pudieron facturar los remitos.' };
        }
        await this.fetchAllData();
        return { success: true, invoiceNumber: data.invoiceNumber };
      }
      if (error && !this.isMissingRpcError(error)) {
        return { success: false, error: error.message };
      }
    }
    for (const id of withdrawalIds) {
      await this.updateWithdrawalStatus(id, 'billed');
    }
    return { success: true };
  }

  public static async saveSupplier(supplier: Supplier) {
    await this.saveToSupabase('suppliers', { ...supplier, storeId: this.currentStoreId });
  }

  public static async updateStoreInfo(info: Partial<StoreInfo>) {
    await this.saveStoreInfo(info as StoreInfo);
  }

  public static async saveStoreInfo(info: Partial<StoreInfo> & { storeId?: string }) {
    const storeId = info.storeId || this.currentStoreId;
    const isCurrentStore = storeId === this.currentStoreId;
    try {
      const fullStoreInfo = {
        ...(isCurrentStore ? this.state.storeInfo : {}),
        ...info,
        storeId
      };
      // Seguridad: nunca persistir claves privadas AFIP desde el cliente
      delete (fullStoreInfo as any).afipKey;

      // Sync in rawStoreInfos memory cache
      const siIdx = this.rawStoreInfos.findIndex((si: any) => si.storeId === storeId);
      if (siIdx >= 0) {
        this.rawStoreInfos[siIdx] = fullStoreInfo;
      } else {
        this.rawStoreInfos.push(fullStoreInfo);
      }

      // Also sync store name / data in stores table if exists
      const storeIdx = this.state.stores.findIndex(s => s.id === storeId);
      if (storeIdx >= 0) {
        const updatedStore = {
          ...this.state.stores[storeIdx],
          name: info.name !== undefined ? info.name : this.state.stores[storeIdx].name,
          cuit: info.cuit !== undefined ? info.cuit : this.state.stores[storeIdx].cuit,
          businessType: info.businessType !== undefined ? info.businessType : this.state.stores[storeIdx].businessType,
          address: info.address !== undefined ? info.address : this.state.stores[storeIdx].address,
          phone: info.phone !== undefined ? info.phone : this.state.stores[storeIdx].phone,
          email: info.email !== undefined ? info.email : this.state.stores[storeIdx].email,
        };
        this.state.stores[storeIdx] = updatedStore;
      }

      if (isCurrentStore) {
        this.state.storeInfo = fullStoreInfo as StoreInfo;
      }
      this.saveToLocalCache();
      this.notify();

      // Upsert into Supabase storeInfo table using target storeId header
      await this.saveToSupabase('storeInfo', fullStoreInfo);
      if (storeIdx >= 0 && isCurrentStore) {
        await this.saveStore(this.state.stores[storeIdx]);
      }
    } catch (err) {
      console.error('Error saving store info:', err);
      if (isCurrentStore) {
        this.state.storeInfo = { ...this.state.storeInfo, ...info, storeId } as StoreInfo;
      }
      this.saveToLocalCache();
      this.notify();
    }
  }

  public static async saveStore(store: StoreAccount) {
    if (navigator.onLine && this.supabase) {
      try {
        const { data, error } = await this.supabase.rpc('save_store_secure', { p_store: store });
        if (!error && data) {
          if (data.success === false) {
            throw new Error(data.error || 'No tenés permisos para guardar este comercio');
          }
          const idx = (this.state.stores || []).findIndex(s => s.id === store.id);
          if (idx >= 0) this.state.stores[idx] = store;
          else this.state.stores = [...(this.state.stores || []), store];
          this.saveToLocalCache();
          this.notify();
          return;
        }
        if (error && !this.isMissingRpcError(error)) {
          throw error;
        }
      } catch (err: any) {
        if (!this.isMissingRpcError(err)) {
          throw err;
        }
      }
    }
    await this.saveToSupabase('stores', store);
  }

  public static async processSale(sale: Sale, options?: { skipCurrentAccountCharge?: boolean }) {
    return await this.saveSale(sale, options);
  }

  public static async annulSale(saleId: string): Promise<{ success: boolean; error?: string }> {
    try {
      const sale = this.state.sales.find(s => s.id === saleId);
      if (!sale) return { success: false, error: 'Venta no encontrada' };
      if (sale.status === 'cancelled') return { success: false, error: 'La venta ya fue anulada previamente' };

      const updatedSale = { ...sale, status: 'cancelled' as const };
      sale.status = 'cancelled';

      // 1. Restituir el stock de cada producto en la memoria local
      if (Array.isArray(sale.items)) {
        for (const item of sale.items) {
          const prod = this.state.products.find(p => p.id === item.productId);
          if (prod) {
            const prevStock = prod.stock;
            prod.stock += item.quantity;
            this.state.stockMovements.unshift({
              id: `sm-annul-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
              storeId: this.currentStoreId,
              productId: prod.id,
              productName: prod.name,
              type: 'adjust',
              quantity: item.quantity,
              previousStock: prevStock,
              newStock: prod.stock,
              date: new Date().toISOString(),
              reason: `Anulación Venta ${sale.invoiceNumber}`
            });
          }
        }
      }

      // 2. Anular remito si se generó para esta venta en memoria local
      const relatedWithdrawal = this.state.withdrawals.find(w => w.saleId === saleId || w.id === `with-sale-${saleId}`);
      if (relatedWithdrawal) {
        relatedWithdrawal.status = 'cancelled';
      }

      // 3. Revertir saldo de cuenta corriente si aplicaba
      let ccAmount = 0;
      let customerObj: Customer | undefined;
      let txObj: CustomerTransaction | undefined;

      if (sale.customerId) {
        if (sale.paymentMethod === 'current_account' || sale.invoiceType === 'REMITO') {
          ccAmount = sale.totalAmount;
        } else if (sale.paymentsBreakdown) {
          const ccPart = sale.paymentsBreakdown.find(p => p.method === 'current_account');
          if (ccPart) ccAmount = ccPart.amount;
        }

        if (ccAmount > 0) {
          customerObj = this.state.customers.find(c => c.id === sale.customerId);
          if (customerObj) {
            const newBal = Math.round(((customerObj.currentBalance || 0) - ccAmount) * 100) / 100;
            customerObj.currentBalance = newBal;
            customerObj.updatedAt = new Date().toISOString();

            txObj = {
              id: `tx-annul-${Date.now()}`,
              storeId: this.currentStoreId,
              customerId: sale.customerId,
              customerName: customerObj.name,
              type: 'adjustment',
              amount: ccAmount,
              balanceAfter: newBal,
              date: new Date().toISOString(),
              description: `Anulación Venta #${sale.invoiceNumber} (-$${ccAmount.toLocaleString('es-AR')})`,
              saleId: sale.id
            };
            this.state.customerTransactions.unshift(txObj);
          }
        }
      }

      // 4. Revertir efectivo de caja en memoria local si aplicaba
      let cashPortion = 0;
      if (sale.paymentMethod === 'cash') {
        cashPortion = Number(sale.totalAmount) || 0;
      } else if (sale.paymentMethod === 'mixed' && Array.isArray(sale.paymentsBreakdown)) {
        const cashPart = sale.paymentsBreakdown.find(p => p.method === 'cash');
        if (cashPart) cashPortion = Number(cashPart.amount) || 0;
      }

      let openRegister = this.state.cashRegisters.find(
        c => c.status === 'open' && (!c.storeId || c.storeId === this.currentStoreId)
      );
      if (cashPortion > 0 && openRegister) {
        openRegister.cashSales = Math.max(0, (Number(openRegister.cashSales) || 0) - cashPortion);
        openRegister.expectedTotal = (Number(openRegister.expectedTotal) || 0) - cashPortion;
        if (!Array.isArray(openRegister.movements)) openRegister.movements = [];
        openRegister.movements.unshift({
          id: `mov-annul-${sale.id}`,
          type: 'out',
          amount: cashPortion,
          description: `Anulación Venta #${sale.invoiceNumber}`,
          category: 'annulment',
          date: new Date().toISOString(),
          paymentMethod: 'cash'
        });
      }

      this.saveToLocalCache();
      this.notify();

      // 5. Persistencia en la nube (Transaccional Atómica vía Supabase RPC)
      let rpcSuccessful = false;
      if (navigator.onLine && this.supabase) {
        try {
          const { data: rpcData, error: rpcError } = await this.supabase.rpc('annul_sale_transaction', {
            p_sale_id: saleId,
            p_store_id: this.currentStoreId
          });
          if (!rpcError && rpcData) {
            if (rpcData.success === false) {
              return { success: false, error: rpcData.error || 'No se pudo anular la venta en el servidor.' };
            }
            rpcSuccessful = true;
          } else if (rpcError && !this.isMissingRpcError(rpcError)) {
            return { success: false, error: rpcError.message || 'Error al anular venta en servidor.' };
          }
        } catch (rpcErr) {
          console.warn('[DataService] Excepción al invocar RPC annul_sale_transaction:', rpcErr);
        }
      }

      if (!rpcSuccessful) {
        await this.saveToSupabase('sales', updatedSale);
        if (Array.isArray(sale.items)) {
          for (const item of sale.items) {
            const prod = this.state.products.find(p => p.id === item.productId);
            if (prod) await this.saveToSupabase('products', prod);
          }
        }
        if (relatedWithdrawal) await this.saveToSupabase('withdrawals', relatedWithdrawal);
        if (customerObj) await this.saveCustomer(customerObj);
        if (txObj) await this.saveCustomerTransaction(txObj);
        if (cashPortion > 0 && openRegister) await this.saveCashRegister(openRegister);
      }

      this.logAuditEvent({
        action: 'Venta anulada',
        category: 'sale',
        severity: 'warning',
        details: `Anuló la venta #${sale.invoiceNumber} por $${(sale.totalAmount || 0).toLocaleString('es-AR')}`,
        entityId: saleId
      });
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Error al anular venta' };
    }
  }

  public static async refreshAdminDirectory(): Promise<void> {
    const activeUser = this.state.users?.find(u => u.id === this.currentUserId) || this.getStoredCurrentUser();
    if (!activeUser || activeUser.role !== 'superadmin' || activeUser.username?.toLowerCase() !== 'admin') {
      return;
    }
    const res = await this.fetchSecurityAuditData('admin', 1);
    if (res.success) {
      if (Array.isArray(res.stores) && res.stores.length > 0) {
        this.state.stores = res.stores;
      }
      if (Array.isArray(res.users) && res.users.length > 0) {
        this.state.users = res.users.map((u: any) => {
          const existing = this.state.users?.find(eu => eu.id === u.id);
          const perms = (Array.isArray(u.permissions) && u.permissions.length > 0)
            ? u.permissions
            : (Array.isArray(existing?.permissions) && existing.permissions.length > 0)
              ? existing.permissions
              : DataService.getUserPermissions(u.id, u.username);
          const safeUser = { ...u, permissions: perms || u.permissions };
          delete safeUser.password;
          return safeUser;
        });
      }
      this.saveToLocalCache();
      this.notify();
    }
  }

  public static async deleteUser(userId: string): Promise<{ success: boolean; error?: string }> {
    try {
      const target = this.state.users.find(u => u.id === userId);
      let usedSecureRpc = false;

      if (navigator.onLine && this.supabase) {
        const { data, error } = await this.supabase.rpc('delete_user_secure', { p_user_id: userId });
        if (!error && data) {
          if (data.success === false) {
            return { success: false, error: data.error || 'No tenés permisos para eliminar este usuario' };
          }
          usedSecureRpc = true;
          this.state.users = (this.state.users || []).filter(u => u.id !== userId);
          this.saveToLocalCache();
          this.notify();
        } else if (error && !this.isMissingRpcError(error)) {
          return { success: false, error: error.message || 'Error al eliminar usuario' };
        }
      }

      if (!usedSecureRpc) {
        await this.deleteFromSupabase('users', userId, target?.storeId);
      }

      this.logAuditEvent({
        action: 'Usuario eliminado',
        category: 'user',
        severity: 'critical',
        details: `Eliminó la cuenta de usuario "@${target?.username || userId}" (${target?.name || ''})`,
        entityId: userId
      });
      return { success: true };
    } catch (err: any) {
      console.error('Error deleting user:', err);
      return { success: false, error: err?.message || 'Error al eliminar usuario' };
    }
  }

  public static async saveUser(user: SystemUser): Promise<{ success: boolean; error?: string }> {
    try {
      const isExisting = this.state.users.some(u => u.id === user.id);
      if (Array.isArray(user.permissions)) {
        this.setUserPermissions(user.id, user.username, user.permissions);
      }

      let usedSecureRpc = false;
      if (navigator.onLine && this.supabase) {
        const { data, error } = await this.supabase.rpc('save_user_secure', { p_user: user });
        if (!error && data) {
          if (data.success === false) {
            return { success: false, error: data.error || 'No tenés permisos para guardar este usuario' };
          }
          usedSecureRpc = true;
          const savedUser: SystemUser = data.user || { ...user };
          delete (savedUser as any).password;
          const idx = (this.state.users || []).findIndex(u => u.id === savedUser.id);
          if (idx >= 0) this.state.users[idx] = savedUser;
          else this.state.users = [...(this.state.users || []), savedUser];
          this.saveToLocalCache();
          this.notify();
        } else if (error && !this.isMissingRpcError(error)) {
          return { success: false, error: error.message || 'Error al guardar usuario' };
        }
      }

      if (!usedSecureRpc) {
        const secureUser = { ...user };
        if (secureUser.password && !secureUser.password.startsWith('$2a$') && !secureUser.password.startsWith('$2b$')) {
          secureUser.password = bcrypt.hashSync(secureUser.password, 10);
        }
        await this.saveToSupabase('users', secureUser);
      }

      this.logAuditEvent({
        action: isExisting ? 'Usuario / permisos modificados' : 'Usuario creado',
        category: 'user',
        severity: 'warning',
        details: `${isExisting ? 'Actualizó' : 'Creó'} a "@${user.username}" (Rol: ${user.role}, Comercio: ${user.storeId || this.currentStoreId})`,
        entityId: user.id
      });
      return { success: true };
    } catch (err: any) {
      console.error('Error saving user:', err);
      return { success: false, error: err?.message || 'Error al guardar usuario' };
    }
  }

  public static async saveCashRegister(register: CashRegister) {
    await this.saveToSupabase('cashRegisters', { ...register, storeId: this.currentStoreId });
  }

  public static async adjustStock(params: {
    productId: string;
    type: 'in' | 'out' | 'adjust';
    quantity: number;
    reason?: string;
  }): Promise<{ success: boolean; newStock?: number; error?: string }> {
    const prod = this.state.products.find(p => p.id === params.productId);
    if (!prod) return { success: false, error: 'Producto no encontrado' };
    if (params.quantity <= 0) return { success: false, error: 'La cantidad debe ser mayor a 0' };

    if (navigator.onLine && this.supabase) {
      const { data, error } = await this.supabase.rpc('adjust_stock_secure', {
        p_product_id: params.productId,
        p_type: params.type,
        p_quantity: params.quantity,
        p_reason: params.reason || null
      });
      if (!error && data) {
        if (data.success === false) {
          return { success: false, error: data.error || 'Error al ajustar stock' };
        }
        const nextStock = typeof data.newStock === 'number' ? data.newStock : prod.stock;
        const prevStock = prod.stock;
        prod.stock = nextStock;
        prod.updatedAt = new Date().toISOString();
        this.state.stockMovements.unshift({
          id: `sm-${Date.now()}`,
          storeId: this.currentStoreId,
          productId: prod.id,
          productName: prod.name,
          type: params.type,
          quantity: params.quantity,
          previousStock: prevStock,
          newStock: nextStock,
          date: new Date().toISOString(),
          reason: params.reason || (params.type === 'in' ? 'Ingreso de compra' : 'Ajuste manual')
        });
        this.saveToLocalCache();
        this.notify();
        return { success: true, newStock: nextStock };
      }
      if (error && !this.isMissingRpcError(error)) {
        return { success: false, error: error.message };
      }
    }

    const prevStock = prod.stock;
    let newStock = prevStock;
    if (params.type === 'in') newStock += params.quantity;
    else if (params.type === 'out') newStock = Math.max(0, prevStock - params.quantity);
    else newStock = Math.max(0, params.quantity);

    prod.stock = newStock;
    prod.updatedAt = new Date().toISOString();
    await this.saveProduct(prod);
    await this.saveToSupabase('stockMovements', {
      id: `sm-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      storeId: this.currentStoreId,
      productId: prod.id,
      productName: prod.name,
      type: params.type,
      quantity: params.quantity,
      previousStock: prevStock,
      newStock,
      date: new Date().toISOString(),
      reason: params.reason || (params.type === 'in' ? 'Ingreso de compra' : 'Ajuste manual')
    });
    return { success: true, newStock };
  }

  public static async cashRegisterOperation(
    action: 'open' | 'movement' | 'close',
    payload: Record<string, any>
  ): Promise<{ success: boolean; error?: string; difference?: number }> {
    if (navigator.onLine && this.supabase) {
      const { data, error } = await this.supabase.rpc('cash_register_operation_secure', {
        p_action: action,
        p_payload: payload
      });
      if (!error && data) {
        if (data.success === false) {
          return { success: false, error: data.error || 'Error en operación de caja' };
        }
        await this.fetchAllData();
        return { success: true, difference: data.difference };
      }
      if (error && !this.isMissingRpcError(error)) {
        return { success: false, error: error.message };
      }
    }
    return { success: false, error: 'RPC_FALLBACK' };
  }

  public static resetDemo() {
    this.state = {
      stores: [
        {
          id: 'store-demo-a',
          name: initialAppData.storeInfo.name,
          cuit: initialAppData.storeInfo.cuit,
          businessType: initialAppData.storeInfo.businessType,
          active: true,
          isDemo: true,
          createdAt: new Date().toISOString()
        }
      ],
      storeInfo: initialAppData.storeInfo,
      users: initialAppData.users || [],
      products: (initialAppData.products || []).map(p => ({ ...p, storeId: 'store-demo-a' })),
      suppliers: (initialAppData.suppliers || []).map(s => ({ ...s, storeId: 'store-demo-a' })),
      priceIncreaseLogs: (initialAppData.priceIncreaseLogs || []).map(l => ({ ...l, storeId: 'store-demo-a' })),
      customers: (initialAppData.customers || []).map(c => ({ ...c, storeId: 'store-demo-a' })),
      customerTransactions: (initialAppData.customerTransactions || []).map(t => ({ ...t, storeId: 'store-demo-a' })),
      withdrawals: (initialAppData.withdrawals || []).map(w => ({ ...w, storeId: 'store-demo-a' })),
      sales: (initialAppData.sales || []).map(s => ({ ...s, storeId: 'store-demo-a' })),
      cheques: (initialAppData.cheques || []).map(c => ({ ...c, storeId: 'store-demo-a' })),
      cashRegisters: (initialAppData.cashRegisters || []).map(r => ({ ...r, storeId: 'store-demo-a' })),
      stockMovements: (initialAppData.stockMovements || []).map(m => ({ ...m, storeId: 'store-demo-a' }))
    };
    this.rawStoreInfos = [{ ...initialAppData.storeInfo, storeId: 'store-demo-a' }];
    this.saveToLocalCache();
    this.notify();
  }
}
