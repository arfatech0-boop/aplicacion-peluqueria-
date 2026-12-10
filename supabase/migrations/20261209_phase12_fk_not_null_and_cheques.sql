-- Migration: 20261209_phase12_fk_not_null_and_cheques.sql
-- Description: Cleans up null storeIds/orphans safely, enforces NOT NULL on storeId,
--              adds Foreign Keys with ON DELETE RESTRICT/CASCADE, and adds atomic RPCs
--              for cheque status transitions and unified withdrawal billing.

-- 1. SAFE CLEANUP OF NULL storeId BEFORE ENFORCING NOT NULL
DO $$
DECLARE
  v_fallback_store text;
  v_tbl text;
BEGIN
  SELECT "id" INTO v_fallback_store FROM "stores" ORDER BY "createdAt" ASC LIMIT 1;
  IF v_fallback_store IS NOT NULL THEN
    FOREACH v_tbl IN ARRAY ARRAY[
      'users', 'products', 'suppliers', 'priceIncreaseLogs',
      'customers', 'customerTransactions', 'withdrawals', 'sales',
      'cheques', 'cashRegisters', 'stockMovements'
    ]
    LOOP
      IF to_regclass('public.' || quote_ident(v_tbl)) IS NOT NULL THEN
        EXECUTE format(
          'UPDATE %I SET "storeId" = %L WHERE "storeId" IS NULL OR trim("storeId") = ''''',
          v_tbl, v_fallback_store
        );
      END IF;
    END LOOP;
  END IF;
END $$;

-- 2. ENFORCE NOT NULL ON storeId FOR TENANT TABLES
DO $$
DECLARE
  v_tbl text;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY[
    'storeInfo', 'products', 'suppliers', 'priceIncreaseLogs',
    'customers', 'customerTransactions', 'withdrawals', 'sales',
    'cheques', 'cashRegisters', 'stockMovements', 'auditLogs'
  ]
  LOOP
    IF to_regclass('public.' || quote_ident(v_tbl)) IS NOT NULL THEN
      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = v_tbl AND column_name = 'storeId' AND is_nullable = 'NO'
      ) THEN
        BEGIN
          EXECUTE format('ALTER TABLE %I ALTER COLUMN "storeId" SET NOT NULL', v_tbl);
        EXCEPTION WHEN OTHERS THEN
          RAISE NOTICE 'Could not set NOT NULL on %.storeId: %', v_tbl, SQLERRM;
        END;
      END IF;
    END IF;
  END LOOP;
END $$;

-- 3. ADD COMPOSITE UNIQUE (storeId, id) TO ENABLE MULTI-TENANT FKs + SAFE FKs
CREATE UNIQUE INDEX IF NOT EXISTS idx_stores_id_unique ON "stores" ("id");
CREATE UNIQUE INDEX IF NOT EXISTS idx_customers_store_id_unique ON "customers" ("storeId", "id");
CREATE UNIQUE INDEX IF NOT EXISTS idx_products_store_id_unique ON "products" ("storeId", "id");
CREATE UNIQUE INDEX IF NOT EXISTS idx_sales_store_id_unique ON "sales" ("storeId", "id");
CREATE UNIQUE INDEX IF NOT EXISTS idx_suppliers_store_id_unique ON "suppliers" ("storeId", "id");

-- Add FKs safely using NOT VALID + VALIDATE (or skip if legacy orphans exist)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_customer_tx_customer_tenant') THEN
    BEGIN
      ALTER TABLE "customerTransactions"
        ADD CONSTRAINT fk_customer_tx_customer_tenant
        FOREIGN KEY ("storeId", "customerId") REFERENCES "customers" ("storeId", "id")
        ON DELETE RESTRICT NOT VALID;
      ALTER TABLE "customerTransactions" VALIDATE CONSTRAINT fk_customer_tx_customer_tenant;
    EXCEPTION WHEN OTHERS THEN
      RAISE NOTICE 'fk_customer_tx_customer_tenant left NOT VALID or skipped: %', SQLERRM;
    END;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_withdrawals_customer_tenant') THEN
    BEGIN
      ALTER TABLE "withdrawals"
        ADD CONSTRAINT fk_withdrawals_customer_tenant
        FOREIGN KEY ("storeId", "customerId") REFERENCES "customers" ("storeId", "id")
        ON DELETE RESTRICT NOT VALID;
      ALTER TABLE "withdrawals" VALIDATE CONSTRAINT fk_withdrawals_customer_tenant;
    EXCEPTION WHEN OTHERS THEN
      RAISE NOTICE 'fk_withdrawals_customer_tenant left NOT VALID or skipped: %', SQLERRM;
    END;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_stock_movements_product_tenant') THEN
    BEGIN
      ALTER TABLE "stockMovements"
        ADD CONSTRAINT fk_stock_movements_product_tenant
        FOREIGN KEY ("storeId", "productId") REFERENCES "products" ("storeId", "id")
        ON DELETE RESTRICT NOT VALID;
      ALTER TABLE "stockMovements" VALIDATE CONSTRAINT fk_stock_movements_product_tenant;
    EXCEPTION WHEN OTHERS THEN
      RAISE NOTICE 'fk_stock_movements_product_tenant left NOT VALID or skipped: %', SQLERRM;
    END;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_user_sessions_user') THEN
    BEGIN
      ALTER TABLE "userSessions"
        ADD CONSTRAINT fk_user_sessions_user
        FOREIGN KEY ("userId") REFERENCES "users" ("id")
        ON DELETE CASCADE NOT VALID;
      ALTER TABLE "userSessions" VALIDATE CONSTRAINT fk_user_sessions_user;
    EXCEPTION WHEN OTHERS THEN
      RAISE NOTICE 'fk_user_sessions_user skipped: %', SQLERRM;
    END;
  END IF;
END $$;

-- 4. ATOMIC RPC: cheque_status_change_secure (Impacts cash register or customer balance)
CREATE OR REPLACE FUNCTION cheque_status_change_secure(
  p_cheque_id text,
  p_new_status text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_sess_rec record;
  v_has_session boolean := false;
  v_store_id text;
  v_chq record;
  v_found boolean := false;
  v_open_reg_id text;
  v_reg_rec record;
  v_mov jsonb;
  v_cust_rec record;
  v_new_bal numeric;
  v_now_iso text := to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
BEGIN
  FOR v_sess_rec IN SELECT * FROM current_app_session_row() LIMIT 1 LOOP
    v_has_session := true;
    v_store_id := COALESCE(current_app_store_id(), v_sess_rec."storeId");
  END LOOP;

  IF NOT v_has_session THEN
    RETURN jsonb_build_object('success', false, 'error', 'Sesión expirada o no autenticada.');
  END IF;

  IF NOT has_app_permission('cheques') THEN
    RETURN jsonb_build_object('success', false, 'error', 'No tenés permisos para gestionar cheques.');
  END IF;

  IF p_new_status NOT IN ('in_wallet', 'pending', 'cashed', 'deposited', 'endorsed', 'rejected') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Estado de cheque inválido.');
  END IF;

  FOR v_chq IN
    SELECT * FROM "cheques"
    WHERE "id" = p_cheque_id AND "storeId" = v_store_id
    FOR UPDATE
  LOOP
    v_found := true;
  END LOOP;

  IF NOT v_found THEN
    RETURN jsonb_build_object('success', false, 'error', 'Cheque no encontrado.');
  END IF;

  IF v_chq."status" = p_new_status THEN
    RETURN jsonb_build_object('success', true, 'alreadyUpdated', true);
  END IF;

  UPDATE "cheques"
  SET "status" = p_new_status
  WHERE "id" = p_cheque_id AND "storeId" = v_store_id;

  -- Si pasa a COBRADO en efectivo, impactar en caja abierta
  IF p_new_status = 'cashed' AND COALESCE(v_chq."amount", 0) > 0 THEN
    v_open_reg_id := NULL;
    FOR v_reg_rec IN
      SELECT "id" FROM "cashRegisters"
      WHERE "status" = 'open' AND "storeId" = v_store_id
      ORDER BY "openDate" DESC LIMIT 1 FOR UPDATE
    LOOP
      v_open_reg_id := v_reg_rec."id";
    END LOOP;

    IF v_open_reg_id IS NOT NULL THEN
      v_mov := jsonb_build_object(
        'id', 'mov-chq-' || p_cheque_id,
        'type', 'in',
        'amount', v_chq."amount",
        'description', 'Cobro Cheque N° ' || COALESCE(v_chq."number", p_cheque_id) || ' (' || COALESCE(v_chq."bank", '') || ')',
        'category', 'cheque_cashed',
        'date', v_now_iso,
        'paymentMethod', 'cash'
      );
      UPDATE "cashRegisters"
      SET "expectedTotal" = COALESCE("expectedTotal", 0) + v_chq."amount",
          "movements" = jsonb_insert(COALESCE("movements", '[]'::jsonb), '{0}', v_mov)
      WHERE "id" = v_open_reg_id;
    END IF;
  END IF;

  -- Si pasa a RECHAZADO y tiene cliente asociado, re-imputar deuda en cuenta corriente
  IF p_new_status = 'rejected' AND v_chq."customerId" IS NOT NULL AND trim(v_chq."customerId") <> '' AND COALESCE(v_chq."amount", 0) > 0 THEN
    FOR v_cust_rec IN
      SELECT "currentBalance", "name" FROM "customers"
      WHERE "id" = v_chq."customerId" AND "storeId" = v_store_id
      FOR UPDATE
    LOOP
      v_new_bal := round(COALESCE(v_cust_rec."currentBalance", 0) + v_chq."amount", 2);
      UPDATE "customers"
      SET "currentBalance" = v_new_bal, "updatedAt" = v_now_iso
      WHERE "id" = v_chq."customerId" AND "storeId" = v_store_id;

      INSERT INTO "customerTransactions" (
        "id", "storeId", "customerId", "customerName", "date", "type", "amount",
        "description", "balanceAfter", "reference"
      ) VALUES (
        'tx-chq-rej-' || p_cheque_id,
        v_store_id,
        v_chq."customerId",
        v_cust_rec."name",
        v_now_iso,
        'charge',
        v_chq."amount",
        'Cheque rechazado N° ' || COALESCE(v_chq."number", p_cheque_id),
        v_new_bal,
        'CHQ-REJ-' || COALESCE(v_chq."number", right(p_cheque_id, 6))
      ) ON CONFLICT ("id") DO NOTHING;
    END LOOP;
  END IF;

  RETURN jsonb_build_object('success', true, 'status', p_new_status);
END;
$$;

-- 5. ATOMIC RPC: bill_withdrawals_secure (Creates unified Sale + marks withdrawals billed)
CREATE OR REPLACE FUNCTION bill_withdrawals_secure(p_withdrawal_ids jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_sess_rec record;
  v_has_session boolean := false;
  v_store_id text;
  v_w_id text;
  v_w_rec record;
  v_total numeric := 0;
  v_all_items jsonb := '[]'::jsonb;
  v_customer_id text := NULL;
  v_customer_name text := NULL;
  v_pos text := '0001';
  v_invoice_number text;
  v_sale_id text := 'sale-rem-' || encode(gen_random_bytes(6), 'hex');
  v_now_iso text := to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
BEGIN
  FOR v_sess_rec IN SELECT * FROM current_app_session_row() LIMIT 1 LOOP
    v_has_session := true;
    v_store_id := COALESCE(current_app_store_id(), v_sess_rec."storeId");
  END LOOP;

  IF NOT v_has_session THEN
    RETURN jsonb_build_object('success', false, 'error', 'Sesión expirada o no autenticada.');
  END IF;

  IF NOT (has_app_permission('withdrawals') OR has_app_permission('pos')) THEN
    RETURN jsonb_build_object('success', false, 'error', 'No tenés permisos para facturar remitos.');
  END IF;

  IF p_withdrawal_ids IS NULL OR jsonb_typeof(p_withdrawal_ids) <> 'array' OR jsonb_array_length(p_withdrawal_ids) = 0 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Seleccioná al menos un remito pendiente.');
  END IF;

  FOR v_w_id IN SELECT jsonb_array_elements_text(p_withdrawal_ids)
  LOOP
    FOR v_w_rec IN
      SELECT * FROM "withdrawals"
      WHERE "id" = v_w_id AND "storeId" = v_store_id AND "status" = 'pending'
      FOR UPDATE
    LOOP
      v_total := v_total + COALESCE(v_w_rec."totalAmount", 0);
      v_customer_id := COALESCE(v_customer_id, v_w_rec."customerId");
      v_customer_name := COALESCE(v_customer_name, v_w_rec."customerName");
      IF v_w_rec."items" IS NOT NULL AND jsonb_typeof(v_w_rec."items") = 'array' THEN
        v_all_items := v_all_items || v_w_rec."items";
      END IF;
      UPDATE "withdrawals" SET "status" = 'billed', "saleId" = v_sale_id WHERE "id" = v_w_id AND "storeId" = v_store_id;
    END LOOP;
  END LOOP;

  IF v_total <= 0 THEN
    RETURN jsonb_build_object('success', false, 'error', 'No se encontraron remitos pendientes válidos para facturar.');
  END IF;

  SELECT COALESCE(NULLIF(trim("invoicePrefix"), ''), '0001') INTO v_pos
  FROM "storeInfo" WHERE "storeId" = v_store_id LIMIT 1;
  v_pos := COALESCE(v_pos, '0001');

  v_invoice_number := next_document_number(v_store_id, 'FACTURA_B', v_pos, 'FC', 8);

  INSERT INTO "sales" (
    "id", "storeId", "invoiceNumber", "invoiceType", "date",
    "customerId", "customerName", "items", "subtotal", "discount", "surcharge",
    "totalAmount", "paymentMethod", "notes", "status"
  ) VALUES (
    v_sale_id, v_store_id, v_invoice_number, 'FACTURA_B', v_now_iso,
    v_customer_id, COALESCE(v_customer_name, 'Cliente'), v_all_items,
    round(v_total, 2), 0, 0, round(v_total, 2), 'current_account',
    'Facturación unificada de remitos', 'completed'
  );

  RETURN jsonb_build_object('success', true, 'saleId', v_sale_id, 'invoiceNumber', v_invoice_number, 'totalAmount', round(v_total, 2));
END;
$$;

GRANT EXECUTE ON FUNCTION cheque_status_change_secure(text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION bill_withdrawals_secure(jsonb) TO anon, authenticated;
