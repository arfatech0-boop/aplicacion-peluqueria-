/**
 * Script de verificación cruzada Multi-Tenant (Tenant A vs Tenant B) para Staging aislado.
 * Uso:
 *   STAGING_SUPABASE_URL=... STAGING_SUPABASE_ANON_KEY=... \
 *   TENANT_A_USER=... TENANT_A_PASS=... TENANT_B_USER=... TENANT_B_PASS=... \
 *   npx tsx scripts/testMultiTenantIsolation.ts
 *
 * IMPORTANTE: Ejecutar exclusivamente contra un proyecto Supabase de Staging/Testing aislado.
 */
import { createClient } from '@supabase/supabase-js';
import assert from 'node:assert/strict';

const URL = process.env.STAGING_SUPABASE_URL || '';
const KEY = process.env.STAGING_SUPABASE_ANON_KEY || '';
const USER_A = process.env.TENANT_A_USER || '';
const PASS_A = process.env.TENANT_A_PASS || '';
const USER_B = process.env.TENANT_B_USER || '';
const PASS_B = process.env.TENANT_B_PASS || '';

if (!URL || !KEY || !USER_A || !PASS_A || !USER_B || !PASS_B) {
  console.error('Faltan variables de entorno STAGING_SUPABASE_* o TENANT_A/B_*. Abortado por seguridad.');
  process.exit(1);
}

async function login(username: string, password: string) {
  const anon = createClient(URL, KEY);
  const { data, error } = await anon.rpc('authenticate_user', { p_username: username, p_password: password });
  assert.equal(error, null, `Error login ${username}: ${error?.message}`);
  assert.equal(data?.success, true, `Login rechazado para ${username}: ${data?.error}`);
  return {
    token: data.token as string,
    storeId: data.user.storeId as string,
    userId: data.user.id as string,
  };
}

async function run() {
  console.log('1. Autenticando Tenant A y Tenant B...');
  const a = await login(USER_A, PASS_A);
  const b = await login(USER_B, PASS_B);
  assert.notEqual(a.storeId, b.storeId, 'Tenant A y Tenant B deben pertenecer a comercios distintos');

  // Cliente de Tenant A intentando suplantar header x-store-id de Tenant B
  const clientA = createClient(URL, KEY, {
    global: { headers: { 'x-session-token': a.token, 'x-store-id': b.storeId } },
  });

  console.log('2. Verificando aislamiento de lectura (Tenant A con x-store-id=B)...');
  const { data: leakedProducts, error: prodErr } = await clientA
    .from('products')
    .select('id, storeId')
    .eq('storeId', b.storeId);
  assert.equal(prodErr, null);
  assert.equal((leakedProducts || []).length, 0, 'CRÍTICO: Tenant A pudo leer productos de Tenant B');

  const { data: leakedSales } = await clientA
    .from('sales')
    .select('id, storeId')
    .eq('storeId', b.storeId);
  assert.equal((leakedSales || []).length, 0, 'CRÍTICO: Tenant A pudo leer ventas de Tenant B');

  console.log('3. Verificando rechazo de escritura cruzada en RPC process_sale_transaction...');
  const { data: crossSale } = await clientA.rpc('process_sale_transaction', {
    p_sale: { id: `test-cross-${Date.now()}`, storeId: b.storeId, paymentMethod: 'cash', totalAmount: 1 },
    p_items: [{ productId: 'non-existent', quantity: 1 }],
    p_store_id: b.storeId,
  });
  assert.equal(crossSale?.success, false, 'CRÍTICO: Tenant A pudo ejecutar venta sobre Tenant B');

  console.log('4. Verificando rechazo de cantidades negativas en process_sale_transaction...');
  const { data: negSale } = await clientA.rpc('process_sale_transaction', {
    p_sale: { id: `test-neg-${Date.now()}`, storeId: a.storeId, paymentMethod: 'cash', totalAmount: 1 },
    p_items: [{ productId: 'non-existent', quantity: -5 }],
    p_store_id: a.storeId,
  });
  assert.equal(negSale?.success, false, 'CRÍTICO: Se permitió cantidad negativa en venta');

  console.log('PASS: Todas las pruebas de aislamiento multi-tenant y validación pasaron.');
}

run().catch((err) => {
  console.error('FAIL:', err);
  process.exit(1);
});
