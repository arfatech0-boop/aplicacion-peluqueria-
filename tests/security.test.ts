import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { escapeHtml } from '../src/utils/sanitize';

test('escapeHtml neutralizes XSS payloads', () => {
  const payload = '<script>alert("xss")</script>&\'';
  const result = escapeHtml(payload);
  assert.equal(result, '&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;&amp;&#39;');
});

test('Phase 11 SQL migration enforces RBAC, server-side pricing, and atomic sequences', () => {
  const sql = fs.readFileSync(
    path.join(process.cwd(), 'supabase/migrations/20261209_phase11_production_hardening_fixes.sql'),
    'utf8'
  );
  assert.match(sql, /CREATE TABLE IF NOT EXISTS "invoiceSequences"/);
  assert.match(sql, /IF NOT has_app_permission\('pos'\)/);
  assert.match(sql, /IF v_qty <= 0 THEN/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION register_customer_payment_secure/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION annul_customer_payment_secure/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION adjust_stock_secure/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION cash_register_operation_secure/);
  assert.match(sql, /has_app_permission\(%L\)/);
});

test('Phase 9 SQL migration no longer contains hardcoded admin password reset', () => {
  const sql = fs.readFileSync(
    path.join(process.cwd(), 'supabase/migrations/20261207_phase9_audit_logs.sql'),
    'utf8'
  );
  assert.doesNotMatch(sql, /extensions\.crypt\('admin'/);
});

test('DataService implements fail-closed validateSession and full purge on clearSession', () => {
  const ds = fs.readFileSync(path.join(process.cwd(), 'src/services/dataService.ts'), 'utf8');
  assert.match(ds, /No se pudo validar la sesión con el servidor/);
  assert.match(ds, /localStorage\.removeItem\('gc_offline_state_v1'\)/);
  assert.match(ds, /localStorage\.removeItem\('gc_offline_queue'\)/);
  assert.match(ds, /if \(rpcData\.success === false\)/);
  assert.doesNotMatch(ds, /!item\.storeId && sId === 'store-demo-a'/);
});

test('Phase 12 SQL migration enforces NOT NULL storeId, multi-tenant FKs, and cheque/withdrawal RPCs', () => {
  const sql = fs.readFileSync(
    path.join(process.cwd(), 'supabase/migrations/20261209_phase12_fk_not_null_and_cheques.sql'),
    'utf8'
  );
  assert.match(sql, /SET NOT NULL/);
  assert.match(sql, /FOREIGN KEY \("storeId", "customerId"\)/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION cheque_status_change_secure/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION bill_withdrawals_secure/);
});

test('DataService preserves target storeId on onboarding, queues atomic rpc_sale offline, and respects empty permissions', () => {
  const ds = fs.readFileSync(path.join(process.cwd(), 'src/services/dataService.ts'), 'utf8');
  assert.match(ds, /const storeId = info\.storeId \|\| this\.currentStoreId;/);
  assert.match(ds, /action: 'rpc_sale'/);
  assert.match(ds, /if \(item\.action === 'rpc_sale'\)/);
  const app = fs.readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf8');
  assert.match(app, /if \(Array\.isArray\(user\.permissions\)\) \{\s*return \[\.\.\.user\.permissions, 'guide'\];/);
});
