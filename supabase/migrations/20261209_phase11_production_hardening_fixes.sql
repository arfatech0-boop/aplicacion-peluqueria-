-- Migration: 20261209_phase11_production_hardening_fixes.sql
-- Description: Server-side financial validation, atomic sequences, RBAC in RLS,
--              ACID RPCs for payments/withdrawals/cash/stock, and DB integrity constraints.

-- 1. UNIQUE INDEXES & AUDIT LOG PERFORMANCE INDEXES
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_lower_unique
  ON "users" (lower("username"));

CREATE UNIQUE INDEX IF NOT EXISTS idx_sales_store_invoice_unique
  ON "sales" ("storeId", "invoiceNumber")
  WHERE "status" <> 'cancelled' AND "invoiceNumber" IS NOT NULL AND "invoiceNumber" <> '';

CREATE INDEX IF NOT EXISTS idx_audit_logs_store_ts
  ON "auditLogs" ("storeId", "timestamp" DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_ts
  ON "auditLogs" ("timestamp" DESC);

-- 2. ATOMIC DOCUMENT SEQUENCES PER TENANT
CREATE TABLE IF NOT EXISTS "invoiceSequences" (
  "storeId" text NOT NULL,
  "docType" text NOT NULL,
  "pointOfSale" text NOT NULL DEFAULT '0001',
  "lastNumber" bigint NOT NULL DEFAULT 1051,
  "updatedAt" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("storeId", "docType", "pointOfSale")
);
ALTER TABLE "invoiceSequences" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "invoiceSequences" FROM anon, authenticated, PUBLIC;

CREATE OR REPLACE FUNCTION next_document_number(
  p_store_id text,
  p_doc_type text,
  p_pos text DEFAULT '0001',
  p_prefix text DEFAULT 'FC',
  p_pad int DEFAULT 8
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_pos text := COALESCE(NULLIF(trim(p_pos), ''), '0001');
  v_next bigint;
  v_rec record;
  v_found boolean := false;
BEGIN
  INSERT INTO "invoiceSequences" ("storeId", "docType", "pointOfSale", "lastNumber")
  VALUES (p_store_id, p_doc_type, v_pos, CASE WHEN p_doc_type = 'RET' THEN 45 ELSE 1051 END)
  ON CONFLICT ("storeId", "docType", "pointOfSale") DO NOTHING;

  FOR v_rec IN
    SELECT "lastNumber"
    FROM "invoiceSequences"
    WHERE "storeId" = p_store_id
      AND "docType" = p_doc_type
      AND "pointOfSale" = v_pos
    FOR UPDATE
  LOOP
    v_found := true;
    v_next := v_rec."lastNumber" + 1;
  END LOOP;

  UPDATE "invoiceSequences"
  SET "lastNumber" = v_next,
      "updatedAt" = now()
  WHERE "storeId" = p_store_id
    AND "docType" = p_doc_type
    AND "pointOfSale" = v_pos;

  RETURN p_prefix || '-' || v_pos || '-' || lpad(v_next::text, p_pad, '0');
END;
$$;

-- 3. HARDENED process_sale_transaction (Server-side price & qty validation + atomic numbering + RBAC)
CREATE OR REPLACE FUNCTION process_sale_transaction(
  p_sale jsonb,
  p_items jsonb,
  p_store_id text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_sess_rec record;
  v_has_session boolean := false;
  v_sess_role text;
  v_sess_store_id text;
  v_sale_id text;
  v_store_id text;
  v_requested_store text;
  v_customer_id text;
  v_item jsonb;
  v_prod_id text;
  v_qty numeric;
  v_unit_price numeric;
  v_item_subtotal numeric;
  v_computed_subtotal numeric := 0;
  v_discount numeric := 0;
  v_surcharge numeric := 0;
  v_computed_total numeric := 0;
  v_breakdown_sum numeric := 0;
  v_prod_rec record;
  v_prod_found boolean := false;
  v_current_stock numeric;
  v_new_stock numeric;
  v_prod_name text;
  v_db_sale_price numeric;
  v_cc_amount numeric := 0;
  v_cash_amount numeric := 0;
  v_withdrawal_id text;
  v_remito_number text;
  v_invoice_number text;
  v_pos text;
  v_cust_rec record;
  v_cust_found boolean := false;
  v_customer_balance numeric;
  v_customer_name text;
  v_reg_rec record;
  v_open_register_id text;
  v_new_movement jsonb;
  v_now_iso text := to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
BEGIN
  FOR v_sess_rec IN SELECT * FROM current_app_session_row() LIMIT 1 LOOP
    v_has_session := true;
    v_sess_role := v_sess_rec."role";
    v_sess_store_id := v_sess_rec."storeId";
  END LOOP;

  IF NOT v_has_session THEN
    RETURN jsonb_build_object('success', false, 'error', 'Sesión expirada o no autenticada. Vuelva a iniciar sesión.');
  END IF;

  IF NOT has_app_permission('pos') THEN
    RETURN jsonb_build_object('success', false, 'error', 'No tenés permisos para registrar ventas.');
  END IF;

  v_requested_store := NULLIF(trim(COALESCE(p_store_id, p_sale->>'storeId', '')), '');

  IF v_sess_role = 'superadmin' THEN
    v_store_id := COALESCE(v_requested_store, current_app_store_id(), v_sess_store_id);
  ELSE
    IF v_requested_store IS NOT NULL AND v_requested_store <> v_sess_store_id THEN
      RETURN jsonb_build_object('success', false, 'error', 'Operación denegada para otro comercio');
    END IF;
    v_store_id := v_sess_store_id;
  END IF;

  IF v_store_id IS NULL OR v_store_id = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'storeId requerido');
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RETURN jsonb_build_object('success', false, 'error', 'La venta debe contener al menos un ítem válido.');
  END IF;

  v_sale_id := NULLIF(trim(COALESCE(p_sale->>'id', '')), '');
  IF v_sale_id IS NULL THEN
    v_sale_id := 'sale-' || encode(gen_random_bytes(8), 'hex');
  END IF;

  IF EXISTS (SELECT 1 FROM "sales" WHERE "id" = v_sale_id) THEN
    SELECT "invoiceNumber", "totalAmount" INTO v_invoice_number, v_computed_total
    FROM "sales" WHERE "id" = v_sale_id LIMIT 1;
    RETURN jsonb_build_object(
      'success', true,
      'saleId', v_sale_id,
      'invoiceNumber', v_invoice_number,
      'totalAmount', v_computed_total,
      'alreadyProcessed', true
    );
  END IF;

  -- Validate & compute authoritative subtotal on server
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_prod_id := NULLIF(trim(COALESCE(v_item->>'productId', '')), '');
    v_qty := COALESCE((v_item->>'quantity')::numeric, 0);

    IF v_qty <= 0 THEN
      RETURN jsonb_build_object('success', false, 'error', 'La cantidad de cada producto debe ser mayor a 0.');
    END IF;

    v_prod_found := false;
    FOR v_prod_rec IN
      SELECT "stock", "name", "salePrice"
      FROM "products"
      WHERE "id" = v_prod_id AND "storeId" = v_store_id
      FOR UPDATE
    LOOP
      v_prod_found := true;
      v_current_stock := COALESCE(v_prod_rec."stock", 0);
      v_prod_name := v_prod_rec."name";
      v_db_sale_price := COALESCE(v_prod_rec."salePrice", 0);
    END LOOP;

    IF v_prod_found THEN
      v_unit_price := v_db_sale_price;
      v_item_subtotal := round(v_unit_price * v_qty, 2);
      v_computed_subtotal := v_computed_subtotal + v_item_subtotal;

      v_new_stock := v_current_stock - v_qty;

      UPDATE "products"
      SET "stock" = v_new_stock,
          "updatedAt" = v_now_iso
      WHERE "id" = v_prod_id AND "storeId" = v_store_id;

      INSERT INTO "stockMovements" (
        "id", "storeId", "productId", "productName", "type",
        "quantity", "previousStock", "newStock", "date", "reason"
      ) VALUES (
        'sm-' || v_sale_id || '-' || v_prod_id || '-' || encode(gen_random_bytes(3), 'hex'),
        v_store_id,
        v_prod_id,
        COALESCE(v_prod_name, v_item->>'productName', 'Producto'),
        'sale',
        v_qty,
        v_current_stock,
        v_new_stock,
        COALESCE(p_sale->>'date', v_now_iso),
        'Venta ' || COALESCE(p_sale->>'invoiceNumber', v_sale_id)
      );
    ELSE
      -- Service / manual billing item (e.g., billing-* from CurrentAccountsView)
      IF v_prod_id NOT LIKE 'billing-%' THEN
        RETURN jsonb_build_object('success', false, 'error', 'Producto inexistente o perteneciente a otro comercio: ' || COALESCE(v_prod_id, 'desconocido'));
      END IF;
      v_unit_price := COALESCE((v_item->>'unitPrice')::numeric, 0);
      IF v_unit_price < 0 THEN
        RETURN jsonb_build_object('success', false, 'error', 'El importe de facturación no puede ser negativo.');
      END IF;
      v_computed_subtotal := v_computed_subtotal + round(v_unit_price * v_qty, 2);
    END IF;
  END LOOP;

  v_discount := COALESCE((p_sale->>'discount')::numeric, 0);
  v_surcharge := COALESCE((p_sale->>'surcharge')::numeric, 0);

  IF v_discount < 0 OR v_surcharge < 0 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Descuentos y recargos no pueden ser negativos.');
  END IF;

  IF v_discount > v_computed_subtotal THEN
    RETURN jsonb_build_object('success', false, 'error', 'El descuento no puede superar el subtotal.');
  END IF;

  v_computed_total := round(GREATEST(0, v_computed_subtotal - v_discount + v_surcharge), 2);

  IF p_sale->'paymentsBreakdown' IS NOT NULL AND jsonb_typeof(p_sale->'paymentsBreakdown') = 'array' THEN
    SELECT COALESCE(SUM((val->>'amount')::numeric), 0) INTO v_breakdown_sum
    FROM jsonb_array_elements(p_sale->'paymentsBreakdown') AS val;
    IF abs(v_breakdown_sum - v_computed_total) > 0.05 THEN
      RETURN jsonb_build_object('success', false, 'error', 'El desglose de pagos no coincide con el total calculado en servidor.');
    END IF;
  END IF;

  SELECT COALESCE(NULLIF(trim("invoicePrefix"), ''), '0001') INTO v_pos
  FROM "storeInfo" WHERE "storeId" = v_store_id LIMIT 1;
  v_pos := COALESCE(v_pos, '0001');

  v_invoice_number := next_document_number(v_store_id, COALESCE(p_sale->>'invoiceType', 'FACTURA_B'), v_pos, 'FC', 8);

  INSERT INTO "sales" (
    "id", "storeId", "invoiceNumber", "invoiceType", "cae", "caeDueDate",
    "customerCuitDni", "customerTaxCondition", "date", "customerId", "customerName",
    "items", "subtotal", "discount", "surcharge", "cardBankName", "totalAmount",
    "paymentMethod", "paymentsBreakdown", "notes", "status", "amountPaidCash", "changeDue"
  ) VALUES (
    v_sale_id,
    v_store_id,
    v_invoice_number,
    p_sale->>'invoiceType',
    p_sale->>'cae',
    p_sale->>'caeDueDate',
    p_sale->>'customerCuitDni',
    p_sale->>'customerTaxCondition',
    COALESCE(p_sale->>'date', v_now_iso),
    p_sale->>'customerId',
    p_sale->>'customerName',
    p_items,
    round(v_computed_subtotal, 2),
    round(v_discount, 2),
    round(v_surcharge, 2),
    p_sale->>'cardBankName',
    v_computed_total,
    p_sale->>'paymentMethod',
    p_sale->'paymentsBreakdown',
    p_sale->>'notes',
    COALESCE(p_sale->>'status', 'completed'),
    (p_sale->>'amountPaidCash')::numeric,
    (p_sale->>'changeDue')::numeric
  );

  v_customer_id := NULLIF(trim(COALESCE(p_sale->>'customerId', '')), '');
  IF v_customer_id IS NOT NULL THEN
    IF p_sale->>'paymentMethod' = 'current_account' OR p_sale->>'invoiceType' = 'REMITO' THEN
      v_cc_amount := v_computed_total;
    ELSIF p_sale->'paymentsBreakdown' IS NOT NULL THEN
      v_cc_amount := COALESCE((
        SELECT SUM((val->>'amount')::numeric)
        FROM jsonb_array_elements(p_sale->'paymentsBreakdown') AS val
        WHERE val->>'method' = 'current_account'
      ), 0);
    END IF;

    IF v_cc_amount > 0 THEN
      v_cust_found := false;
      FOR v_cust_rec IN
        SELECT "currentBalance", "name"
        FROM "customers"
        WHERE "id" = v_customer_id AND "storeId" = v_store_id
        FOR UPDATE
      LOOP
        v_cust_found := true;
        v_customer_balance := v_cust_rec."currentBalance";
        v_customer_name := v_cust_rec."name";
      END LOOP;

      IF NOT v_cust_found THEN
        RAISE EXCEPTION 'Cliente inexistente en este comercio';
      END IF;

      v_customer_balance := round(COALESCE(v_customer_balance, 0) + v_cc_amount, 2);

      UPDATE "customers"
      SET "currentBalance" = v_customer_balance,
          "updatedAt" = v_now_iso
      WHERE "id" = v_customer_id AND "storeId" = v_store_id;

      v_withdrawal_id := 'with-sale-' || v_sale_id;
      v_remito_number := CASE
        WHEN p_sale->>'invoiceType' = 'REMITO' THEN regexp_replace(v_invoice_number, '^FC-', 'REM-')
        ELSE 'REM-' || regexp_replace(v_invoice_number, '^(FC-|TK-|REM-)', '')
      END;

      INSERT INTO "withdrawals" (
        "id", "storeId", "withdrawalNumber", "customerId", "customerName",
        "date", "items", "totalAmount", "status", "notes", "authorizedBy",
        "saleId", "invoiceNumber", "paidAmount", "remainingAmount"
      ) VALUES (
        v_withdrawal_id,
        v_store_id,
        v_remito_number,
        v_customer_id,
        v_customer_name,
        COALESCE(p_sale->>'date', v_now_iso),
        p_items,
        v_cc_amount,
        'pending',
        'Generado automáticamente desde Venta ' || v_invoice_number,
        'Venta Mostrador',
        v_sale_id,
        v_invoice_number,
        0,
        v_cc_amount
      )
      ON CONFLICT ("id") DO NOTHING;

      INSERT INTO "customerTransactions" (
        "id", "storeId", "customerId", "customerName", "type",
        "amount", "balanceAfter", "date", "description", "saleId", "withdrawalId"
      ) VALUES (
        'tx-sale-' || v_sale_id,
        v_store_id,
        v_customer_id,
        v_customer_name,
        'sale',
        v_cc_amount,
        v_customer_balance,
        COALESCE(p_sale->>'date', v_now_iso),
        'Venta a Cta Cte ' || v_invoice_number,
        v_sale_id,
        v_withdrawal_id
      )
      ON CONFLICT ("id") DO NOTHING;
    END IF;
  END IF;

  IF p_sale->>'paymentMethod' = 'cash' THEN
    v_cash_amount := v_computed_total;
  ELSIF p_sale->'paymentsBreakdown' IS NOT NULL THEN
    v_cash_amount := COALESCE((
      SELECT SUM((val->>'amount')::numeric)
      FROM jsonb_array_elements(p_sale->'paymentsBreakdown') AS val
      WHERE val->>'method' = 'cash'
    ), 0);
  END IF;

  IF v_cash_amount > 0 THEN
    v_open_register_id := NULL;
    FOR v_reg_rec IN
      SELECT "id"
      FROM "cashRegisters"
      WHERE "status" = 'open' AND "storeId" = v_store_id
      ORDER BY "openDate" DESC
      LIMIT 1
      FOR UPDATE
    LOOP
      v_open_register_id := v_reg_rec."id";
    END LOOP;

    IF v_open_register_id IS NOT NULL THEN
      v_new_movement := jsonb_build_object(
        'id', 'mov-sale-' || v_sale_id,
        'type', 'in',
        'amount', v_cash_amount,
        'description', 'Venta ' || v_invoice_number,
        'category', 'sale',
        'date', COALESCE(p_sale->>'date', v_now_iso),
        'paymentMethod', 'cash'
      );

      UPDATE "cashRegisters"
      SET "cashSales" = COALESCE("cashSales", 0) + v_cash_amount,
          "expectedTotal" = COALESCE("expectedTotal", 0) + v_cash_amount,
          "movements" = jsonb_insert(
            COALESCE("movements", '[]'::jsonb),
            '{0}',
            v_new_movement
          )
      WHERE "id" = v_open_register_id;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'saleId', v_sale_id,
    'invoiceNumber', v_invoice_number,
    'subtotal', round(v_computed_subtotal, 2),
    'totalAmount', v_computed_total
  );
END;
$$;

-- 4. HARDEN annul_sale_transaction WITH RBAC
CREATE OR REPLACE FUNCTION annul_sale_transaction(
  p_sale_id text,
  p_store_id text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_sess_rec record;
  v_has_session boolean := false;
  v_sess_role text;
  v_sess_store_id text;
  v_sale_rec record;
  v_has_sale boolean := false;
  v_sale_store_id text;
  v_sale_status text;
  v_sale_items jsonb;
  v_sale_customer_id text;
  v_sale_customer_name text;
  v_sale_payment_method text;
  v_sale_invoice_type text;
  v_sale_invoice_number text;
  v_sale_total_amount numeric;
  v_sale_payments_breakdown jsonb;
  v_item jsonb;
  v_prod_id text;
  v_qty numeric;
  v_prod_rec record;
  v_prod_found boolean := false;
  v_current_stock numeric;
  v_new_stock numeric;
  v_prod_name text;
  v_cc_amount numeric := 0;
  v_cash_amount numeric := 0;
  v_cust_rec record;
  v_cust_found boolean := false;
  v_customer_balance numeric;
  v_reg_rec record;
  v_open_register_id text;
  v_reversal_mov jsonb;
  v_now_iso text := to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
BEGIN
  FOR v_sess_rec IN SELECT * FROM current_app_session_row() LIMIT 1 LOOP
    v_has_session := true;
    v_sess_role := v_sess_rec."role";
    v_sess_store_id := v_sess_rec."storeId";
  END LOOP;

  IF NOT v_has_session THEN
    RETURN jsonb_build_object('success', false, 'error', 'Sesión expirada o no autenticada. Vuelva a iniciar sesión.');
  END IF;

  IF NOT (has_app_permission('pos') OR is_app_store_admin()) THEN
    RETURN jsonb_build_object('success', false, 'error', 'No tenés permisos para anular ventas.');
  END IF;

  FOR v_sale_rec IN
    SELECT *
    FROM "sales"
    WHERE "id" = p_sale_id
    FOR UPDATE
  LOOP
    v_has_sale := true;
    v_sale_store_id := v_sale_rec."storeId";
    v_sale_status := v_sale_rec."status";
    v_sale_items := v_sale_rec."items";
    v_sale_customer_id := v_sale_rec."customerId";
    v_sale_customer_name := v_sale_rec."customerName";
    v_sale_payment_method := v_sale_rec."paymentMethod";
    v_sale_invoice_type := v_sale_rec."invoiceType";
    v_sale_invoice_number := v_sale_rec."invoiceNumber";
    v_sale_total_amount := v_sale_rec."totalAmount";
    v_sale_payments_breakdown := v_sale_rec."paymentsBreakdown";
  END LOOP;

  IF NOT v_has_sale THEN
    RETURN jsonb_build_object('success', false, 'error', 'Venta no encontrada');
  END IF;

  IF v_sess_role <> 'superadmin' AND v_sale_store_id <> v_sess_store_id THEN
    RETURN jsonb_build_object('success', false, 'error', 'No tiene permisos para anular una venta de otro comercio');
  END IF;

  IF v_sale_status = 'cancelled' THEN
    RETURN jsonb_build_object('success', false, 'error', 'La venta ya fue anulada');
  END IF;

  UPDATE "sales"
  SET "status" = 'cancelled'
  WHERE "id" = p_sale_id;

  IF v_sale_items IS NOT NULL THEN
    FOR v_item IN SELECT * FROM jsonb_array_elements(v_sale_items)
    LOOP
      v_prod_id := v_item->>'productId';
      v_qty := COALESCE((v_item->>'quantity')::numeric, 0);

      v_prod_found := false;
      FOR v_prod_rec IN
        SELECT "stock", "name"
        FROM "products"
        WHERE "id" = v_prod_id AND "storeId" = v_sale_store_id
        FOR UPDATE
      LOOP
        v_prod_found := true;
        v_current_stock := v_prod_rec."stock";
        v_prod_name := v_prod_rec."name";
      END LOOP;

      IF v_prod_found AND v_qty > 0 THEN
        v_new_stock := v_current_stock + v_qty;

        UPDATE "products"
        SET "stock" = v_new_stock,
            "updatedAt" = v_now_iso
        WHERE "id" = v_prod_id AND "storeId" = v_sale_store_id;

        INSERT INTO "stockMovements" (
          "id", "storeId", "productId", "productName", "type",
          "quantity", "previousStock", "newStock", "date", "reason"
        ) VALUES (
          'sm-annul-' || p_sale_id || '-' || v_prod_id || '-' || encode(gen_random_bytes(3), 'hex'),
          v_sale_store_id,
          v_prod_id,
          COALESCE(v_prod_name, v_item->>'productName', 'Producto'),
          'adjust',
          v_qty,
          v_current_stock,
          v_new_stock,
          v_now_iso,
          'Anulación Venta ' || COALESCE(v_sale_invoice_number, p_sale_id)
        );
      END IF;
    END LOOP;
  END IF;

  UPDATE "withdrawals"
  SET "status" = 'cancelled'
  WHERE ("saleId" = p_sale_id OR "id" = 'with-sale-' || p_sale_id)
    AND "storeId" = v_sale_store_id;

  IF v_sale_customer_id IS NOT NULL AND v_sale_customer_id <> '' THEN
    IF v_sale_payment_method = 'current_account' OR v_sale_invoice_type = 'REMITO' THEN
      v_cc_amount := COALESCE(v_sale_total_amount, 0);
    ELSIF v_sale_payments_breakdown IS NOT NULL THEN
      v_cc_amount := COALESCE((
        SELECT SUM((val->>'amount')::numeric)
        FROM jsonb_array_elements(v_sale_payments_breakdown) AS val
        WHERE val->>'method' = 'current_account'
      ), 0);
    END IF;

    IF v_cc_amount > 0 THEN
      v_cust_found := false;
      FOR v_cust_rec IN
        SELECT "currentBalance"
        FROM "customers"
        WHERE "id" = v_sale_customer_id AND "storeId" = v_sale_store_id
        FOR UPDATE
      LOOP
        v_cust_found := true;
        v_customer_balance := v_cust_rec."currentBalance";
      END LOOP;

      IF v_cust_found THEN
        v_customer_balance := round(COALESCE(v_customer_balance, 0) - v_cc_amount, 2);

        UPDATE "customers"
        SET "currentBalance" = v_customer_balance,
            "updatedAt" = v_now_iso
        WHERE "id" = v_sale_customer_id AND "storeId" = v_sale_store_id;

        INSERT INTO "customerTransactions" (
          "id", "storeId", "customerId", "customerName", "type",
          "amount", "balanceAfter", "date", "description", "saleId"
        ) VALUES (
          'tx-annul-' || p_sale_id,
          v_sale_store_id,
          v_sale_customer_id,
          v_sale_customer_name,
          'adjustment',
          v_cc_amount,
          v_customer_balance,
          v_now_iso,
          'Anulación Venta #' || COALESCE(v_sale_invoice_number, p_sale_id),
          p_sale_id
        )
        ON CONFLICT ("id") DO NOTHING;
      END IF;
    END IF;
  END IF;

  IF v_sale_payment_method = 'cash' THEN
    v_cash_amount := COALESCE(v_sale_total_amount, 0);
  ELSIF v_sale_payments_breakdown IS NOT NULL THEN
    v_cash_amount := COALESCE((
      SELECT SUM((val->>'amount')::numeric)
      FROM jsonb_array_elements(v_sale_payments_breakdown) AS val
      WHERE val->>'method' = 'cash'
    ), 0);
  END IF;

  IF v_cash_amount > 0 THEN
    v_open_register_id := NULL;
    FOR v_reg_rec IN
      SELECT "id"
      FROM "cashRegisters"
      WHERE "status" = 'open' AND "storeId" = v_sale_store_id
      ORDER BY "openDate" DESC
      LIMIT 1
      FOR UPDATE
    LOOP
      v_open_register_id := v_reg_rec."id";
    END LOOP;

    IF v_open_register_id IS NOT NULL THEN
      v_reversal_mov := jsonb_build_object(
        'id', 'mov-annul-' || p_sale_id,
        'type', 'out',
        'amount', v_cash_amount,
        'description', 'Anulación Venta #' || COALESCE(v_sale_invoice_number, p_sale_id),
        'category', 'annulment',
        'date', v_now_iso,
        'paymentMethod', 'cash'
      );

      UPDATE "cashRegisters"
      SET "cashSales" = GREATEST(0, COALESCE("cashSales", 0) - v_cash_amount),
          "expectedTotal" = COALESCE("expectedTotal", 0) - v_cash_amount,
          "movements" = jsonb_insert(
            COALESCE("movements", '[]'::jsonb),
            '{0}',
            v_reversal_mov
          )
      WHERE "id" = v_open_register_id;
    END IF;
  END IF;

  RETURN jsonb_build_object('success', true);
END;
$$;

-- 5. ATOMIC RPC: register_customer_payment_secure
CREATE OR REPLACE FUNCTION register_customer_payment_secure(p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_sess_rec record;
  v_has_session boolean := false;
  v_store_id text;
  v_tx_id text;
  v_customer_id text;
  v_amount numeric;
  v_method text;
  v_cust_rec record;
  v_cust_found boolean := false;
  v_prev_bal numeric;
  v_new_bal numeric;
  v_cust_name text;
  v_rem_money numeric;
  v_w_id text;
  v_w_rec record;
  v_prev_paid numeric;
  v_curr_rem numeric;
  v_pay_for_this numeric;
  v_new_paid numeric;
  v_new_rem numeric;
  v_open_reg_id text;
  v_reg_rec record;
  v_mov jsonb;
  v_now_iso text := COALESCE(NULLIF(trim(COALESCE(p_payload->>'date', '')), ''), to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
  v_ref text;
BEGIN
  FOR v_sess_rec IN SELECT * FROM current_app_session_row() LIMIT 1 LOOP
    v_has_session := true;
    v_store_id := v_sess_rec."storeId";
  END LOOP;

  IF NOT v_has_session THEN
    RETURN jsonb_build_object('success', false, 'error', 'Sesión expirada o no autenticada.');
  END IF;

  IF NOT has_app_permission('customers') THEN
    RETURN jsonb_build_object('success', false, 'error', 'No tenés permisos para registrar cobros.');
  END IF;

  IF v_sess_rec."role" = 'superadmin' THEN
    v_store_id := COALESCE(NULLIF(trim(COALESCE(p_payload->>'storeId', '')), ''), current_app_store_id(), v_store_id);
  END IF;

  v_tx_id := NULLIF(trim(COALESCE(p_payload->>'id', '')), '');
  IF v_tx_id IS NULL THEN
    v_tx_id := 'tx-pay-' || encode(gen_random_bytes(8), 'hex');
  END IF;

  IF EXISTS (SELECT 1 FROM "customerTransactions" WHERE "id" = v_tx_id) THEN
    RETURN jsonb_build_object('success', true, 'transactionId', v_tx_id, 'alreadyProcessed', true);
  END IF;

  v_customer_id := NULLIF(trim(COALESCE(p_payload->>'customerId', '')), '');
  v_amount := round(COALESCE((p_payload->>'amount')::numeric, 0), 2);
  v_method := COALESCE(NULLIF(trim(COALESCE(p_payload->>'paymentMethod', '')), ''), 'cash');

  IF v_customer_id IS NULL OR v_amount <= 0 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Cliente e importe mayor a 0 son obligatorios.');
  END IF;

  FOR v_cust_rec IN
    SELECT "currentBalance", "name"
    FROM "customers"
    WHERE "id" = v_customer_id AND "storeId" = v_store_id
    FOR UPDATE
  LOOP
    v_cust_found := true;
    v_prev_bal := COALESCE(v_cust_rec."currentBalance", 0);
    v_cust_name := v_cust_rec."name";
  END LOOP;

  IF NOT v_cust_found THEN
    RETURN jsonb_build_object('success', false, 'error', 'Cliente no encontrado en este comercio.');
  END IF;

  v_new_bal := round(v_prev_bal - v_amount, 2);

  UPDATE "customers"
  SET "currentBalance" = v_new_bal,
      "lastPaymentDate" = v_now_iso,
      "lastPaymentAmount" = v_amount,
      "nextPaymentPromiseDate" = CASE
        WHEN NULLIF(trim(COALESCE(p_payload->>'nextPromiseDate', '')), '') IS NOT NULL THEN p_payload->>'nextPromiseDate'
        WHEN v_new_bal <= 0 THEN NULL
        ELSE "nextPaymentPromiseDate"
      END,
      "updatedAt" = v_now_iso
  WHERE "id" = v_customer_id AND "storeId" = v_store_id;

  IF p_payload->'paidWithdrawalIds' IS NOT NULL AND jsonb_typeof(p_payload->'paidWithdrawalIds') = 'array' THEN
    v_rem_money := v_amount;
    FOR v_w_id IN SELECT jsonb_array_elements_text(p_payload->'paidWithdrawalIds')
    LOOP
      EXIT WHEN v_rem_money <= 0;
      FOR v_w_rec IN
        SELECT "paidAmount", "remainingAmount", "totalAmount"
        FROM "withdrawals"
        WHERE "id" = v_w_id AND "storeId" = v_store_id
        FOR UPDATE
      LOOP
        v_prev_paid := COALESCE(v_w_rec."paidAmount", 0);
        v_curr_rem := COALESCE(v_w_rec."remainingAmount", GREATEST(0, COALESCE(v_w_rec."totalAmount", 0) - v_prev_paid));
        IF v_curr_rem > 0 THEN
          v_pay_for_this := LEAST(v_rem_money, v_curr_rem);
          v_new_paid := round(v_prev_paid + v_pay_for_this, 2);
          v_new_rem := GREATEST(0, round(COALESCE(v_w_rec."totalAmount", 0) - v_new_paid, 2));
          UPDATE "withdrawals"
          SET "paidAmount" = v_new_paid,
              "remainingAmount" = v_new_rem,
              "status" = CASE WHEN v_new_rem <= 0 THEN 'paid' ELSE 'partial' END
          WHERE "id" = v_w_id AND "storeId" = v_store_id;
          v_rem_money := v_rem_money - v_pay_for_this;
        END IF;
      END LOOP;
    END LOOP;
  END IF;

  v_ref := COALESCE(NULLIF(trim(COALESCE(p_payload->>'reference', '')), ''), 'REC-' || right(v_tx_id, 6));

  INSERT INTO "customerTransactions" (
    "id", "storeId", "customerId", "customerName", "date", "type", "amount",
    "description", "balanceAfter", "receiptNumber", "reference", "paymentMethod",
    "isPartial", "remainingBalance", "nextPromiseDate", "paidWithdrawalIds"
  ) VALUES (
    v_tx_id, v_store_id, v_customer_id, v_cust_name, v_now_iso, 'payment', v_amount,
    COALESCE(NULLIF(trim(COALESCE(p_payload->>'description', '')), ''), 'Cobro de Cuenta Corriente (' || v_method || ')'),
    v_new_bal, v_ref, v_ref, v_method,
    (v_new_bal > 0), v_new_bal, NULLIF(trim(COALESCE(p_payload->>'nextPromiseDate', '')), ''),
    p_payload->'paidWithdrawalIds'
  );

  IF v_method = 'cash' THEN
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
        'id', 'mov-pay-' || v_tx_id,
        'type', 'in',
        'amount', v_amount,
        'description', 'Cobro Cta. Cte. ' || v_cust_name,
        'category', 'customer_payment',
        'date', v_now_iso,
        'paymentMethod', 'cash'
      );
      UPDATE "cashRegisters"
      SET "accountPayments" = COALESCE("accountPayments", 0) + v_amount,
          "expectedTotal" = COALESCE("expectedTotal", 0) + v_amount,
          "movements" = jsonb_insert(COALESCE("movements", '[]'::jsonb), '{0}', v_mov)
      WHERE "id" = v_open_reg_id;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'transactionId', v_tx_id,
    'balanceAfter', v_new_bal,
    'reference', v_ref
  );
END;
$$;

-- 6. ATOMIC RPC: annul_customer_payment_secure (Immutable ledger reversal, never DELETE)
CREATE OR REPLACE FUNCTION annul_customer_payment_secure(p_transaction_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_sess_rec record;
  v_has_session boolean := false;
  v_store_id text;
  v_tx_rec record;
  v_has_tx boolean := false;
  v_cust_rec record;
  v_new_bal numeric;
  v_open_reg_id text;
  v_reg_rec record;
  v_rev_mov jsonb;
  v_now_iso text := to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
BEGIN
  FOR v_sess_rec IN SELECT * FROM current_app_session_row() LIMIT 1 LOOP
    v_has_session := true;
    v_store_id := v_sess_rec."storeId";
  END LOOP;

  IF NOT v_has_session THEN
    RETURN jsonb_build_object('success', false, 'error', 'Sesión expirada o no autenticada.');
  END IF;

  IF NOT (has_app_permission('customers') OR is_app_store_admin()) THEN
    RETURN jsonb_build_object('success', false, 'error', 'No tenés permisos para anular cobros.');
  END IF;

  FOR v_tx_rec IN
    SELECT * FROM "customerTransactions"
    WHERE "id" = p_transaction_id AND "type" = 'payment'
    FOR UPDATE
  LOOP
    v_has_tx := true;
  END LOOP;

  IF NOT v_has_tx THEN
    RETURN jsonb_build_object('success', false, 'error', 'Pago no encontrado.');
  END IF;

  IF v_sess_rec."role" <> 'superadmin' AND v_tx_rec."storeId" <> v_store_id THEN
    RETURN jsonb_build_object('success', false, 'error', 'Operación denegada para otro comercio.');
  END IF;

  IF EXISTS (SELECT 1 FROM "customerTransactions" WHERE "id" = 'tx-annul-pay-' || p_transaction_id) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Este pago ya fue anulado previamente.');
  END IF;

  FOR v_cust_rec IN
    SELECT "currentBalance" FROM "customers"
    WHERE "id" = v_tx_rec."customerId" AND "storeId" = v_tx_rec."storeId"
    FOR UPDATE
  LOOP
    v_new_bal := round(COALESCE(v_cust_rec."currentBalance", 0) + COALESCE(v_tx_rec."amount", 0), 2);
    UPDATE "customers"
    SET "currentBalance" = v_new_bal,
        "updatedAt" = v_now_iso
    WHERE "id" = v_tx_rec."customerId" AND "storeId" = v_tx_rec."storeId";
  END LOOP;

  INSERT INTO "customerTransactions" (
    "id", "storeId", "customerId", "customerName", "date", "type", "amount",
    "description", "balanceAfter", "reference"
  ) VALUES (
    'tx-annul-pay-' || p_transaction_id,
    v_tx_rec."storeId",
    v_tx_rec."customerId",
    v_tx_rec."customerName",
    v_now_iso,
    'adjustment',
    v_tx_rec."amount",
    'Anulación de cobro #' || COALESCE(v_tx_rec."reference", p_transaction_id),
    COALESCE(v_new_bal, 0),
    'ANUL-' || COALESCE(v_tx_rec."reference", right(p_transaction_id, 6))
  );

  IF COALESCE(v_tx_rec."paymentMethod", 'cash') = 'cash' THEN
    FOR v_reg_rec IN
      SELECT "id" FROM "cashRegisters"
      WHERE "status" = 'open' AND "storeId" = v_tx_rec."storeId"
      ORDER BY "openDate" DESC LIMIT 1 FOR UPDATE
    LOOP
      v_open_reg_id := v_reg_rec."id";
    END LOOP;

    IF v_open_reg_id IS NOT NULL THEN
      v_rev_mov := jsonb_build_object(
        'id', 'mov-annul-pay-' || p_transaction_id,
        'type', 'out',
        'amount', v_tx_rec."amount",
        'description', 'Anulación cobro Cta. Cte. ' || COALESCE(v_tx_rec."customerName", ''),
        'category', 'annulment',
        'date', v_now_iso,
        'paymentMethod', 'cash'
      );
      UPDATE "cashRegisters"
      SET "accountPayments" = GREATEST(0, COALESCE("accountPayments", 0) - COALESCE(v_tx_rec."amount", 0)),
          "expectedTotal" = COALESCE("expectedTotal", 0) - COALESCE(v_tx_rec."amount", 0),
          "movements" = jsonb_insert(COALESCE("movements", '[]'::jsonb), '{0}', v_rev_mov)
      WHERE "id" = v_open_reg_id;
    END IF;
  END IF;

  RETURN jsonb_build_object('success', true, 'balanceAfter', v_new_bal);
END;
$$;

-- 7. ATOMIC RPC: adjust_stock_secure
CREATE OR REPLACE FUNCTION adjust_stock_secure(
  p_product_id text,
  p_type text,
  p_quantity numeric,
  p_reason text DEFAULT NULL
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
  v_prod_rec record;
  v_prod_found boolean := false;
  v_new_stock numeric;
  v_now_iso text := to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
BEGIN
  FOR v_sess_rec IN SELECT * FROM current_app_session_row() LIMIT 1 LOOP
    v_has_session := true;
    v_store_id := COALESCE(current_app_store_id(), v_sess_rec."storeId");
  END LOOP;

  IF NOT v_has_session THEN
    RETURN jsonb_build_object('success', false, 'error', 'Sesión expirada o no autenticada.');
  END IF;

  IF NOT has_app_permission('stock') THEN
    RETURN jsonb_build_object('success', false, 'error', 'No tenés permisos para ajustar stock.');
  END IF;

  IF p_quantity IS NULL OR p_quantity <= 0 THEN
    RETURN jsonb_build_object('success', false, 'error', 'La cantidad debe ser mayor a 0.');
  END IF;

  FOR v_prod_rec IN
    SELECT "stock", "name" FROM "products"
    WHERE "id" = p_product_id AND "storeId" = v_store_id
    FOR UPDATE
  LOOP
    v_prod_found := true;
  END LOOP;

  IF NOT v_prod_found THEN
    RETURN jsonb_build_object('success', false, 'error', 'Producto no encontrado.');
  END IF;

  IF p_type = 'in' THEN
    v_new_stock := COALESCE(v_prod_rec."stock", 0) + p_quantity;
  ELSIF p_type = 'out' THEN
    v_new_stock := GREATEST(0, COALESCE(v_prod_rec."stock", 0) - p_quantity);
  ELSIF p_type = 'adjust' THEN
    v_new_stock := GREATEST(0, p_quantity);
  ELSE
    RETURN jsonb_build_object('success', false, 'error', 'Tipo de ajuste inválido.');
  END IF;

  UPDATE "products"
  SET "stock" = v_new_stock, "updatedAt" = v_now_iso
  WHERE "id" = p_product_id AND "storeId" = v_store_id;

  INSERT INTO "stockMovements" (
    "id", "storeId", "productId", "productName", "type",
    "quantity", "previousStock", "newStock", "date", "reason"
  ) VALUES (
    'sm-' || encode(gen_random_bytes(6), 'hex'),
    v_store_id, p_product_id, v_prod_rec."name", p_type,
    p_quantity, COALESCE(v_prod_rec."stock", 0), v_new_stock, v_now_iso,
    COALESCE(NULLIF(trim(COALESCE(p_reason, '')), ''), CASE WHEN p_type = 'in' THEN 'Ingreso de compra' ELSE 'Ajuste manual' END)
  );

  RETURN jsonb_build_object('success', true, 'newStock', v_new_stock);
END;
$$;

-- 8. ATOMIC RPC: cash_register_operation_secure (Eliminates Lost Update on movements JSON)
CREATE OR REPLACE FUNCTION cash_register_operation_secure(
  p_action text,
  p_payload jsonb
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
  v_reg_id text;
  v_reg_rec record;
  v_found boolean := false;
  v_amt numeric;
  v_mov_type text;
  v_mov jsonb;
  v_now_iso text := to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
BEGIN
  FOR v_sess_rec IN SELECT * FROM current_app_session_row() LIMIT 1 LOOP
    v_has_session := true;
    v_store_id := COALESCE(current_app_store_id(), v_sess_rec."storeId");
  END LOOP;

  IF NOT v_has_session THEN
    RETURN jsonb_build_object('success', false, 'error', 'Sesión expirada o no autenticada.');
  END IF;

  IF NOT has_app_permission('cash') THEN
    RETURN jsonb_build_object('success', false, 'error', 'No tenés permisos para operar la caja.');
  END IF;

  IF p_action = 'open' THEN
    IF EXISTS (SELECT 1 FROM "cashRegisters" WHERE "storeId" = v_store_id AND "status" = 'open') THEN
      RETURN jsonb_build_object('success', false, 'error', 'Ya existe una caja abierta en este comercio.');
    END IF;
    v_reg_id := COALESCE(NULLIF(trim(COALESCE(p_payload->>'id', '')), ''), 'cash-' || encode(gen_random_bytes(6), 'hex'));
    v_amt := GREATEST(0, COALESCE((p_payload->>'initialAmount')::numeric, 0));
    INSERT INTO "cashRegisters" (
      "id", "storeId", "openDate", "initialAmount", "cashSales", "accountPayments",
      "cashExpenses", "expectedTotal", "actualTotal", "difference", "status", "movements"
    ) VALUES (
      v_reg_id, v_store_id, COALESCE(p_payload->>'openDate', v_now_iso), v_amt, 0, 0, 0, v_amt, 0, 0, 'open', '[]'::jsonb
    );
    RETURN jsonb_build_object('success', true, 'registerId', v_reg_id);

  ELSIF p_action = 'movement' THEN
    v_amt := COALESCE((p_payload->>'amount')::numeric, 0);
    v_mov_type := COALESCE(p_payload->>'type', 'out');
    IF v_amt <= 0 OR v_mov_type NOT IN ('in', 'out') THEN
      RETURN jsonb_build_object('success', false, 'error', 'Movimiento o importe inválido.');
    END IF;
    FOR v_reg_rec IN
      SELECT * FROM "cashRegisters"
      WHERE "storeId" = v_store_id AND "status" = 'open'
      ORDER BY "openDate" DESC LIMIT 1 FOR UPDATE
    LOOP
      v_found := true;
    END LOOP;
    IF NOT v_found THEN
      RETURN jsonb_build_object('success', false, 'error', 'No hay caja abierta.');
    END IF;

    v_mov := jsonb_build_object(
      'id', COALESCE(NULLIF(trim(COALESCE(p_payload->>'id', '')), ''), 'mov-' || encode(gen_random_bytes(6), 'hex')),
      'type', v_mov_type,
      'amount', v_amt,
      'description', COALESCE(NULLIF(trim(COALESCE(p_payload->>'description', '')), ''), 'Movimiento de caja'),
      'category', COALESCE(NULLIF(trim(COALESCE(p_payload->>'category', '')), ''), 'expense'),
      'date', COALESCE(p_payload->>'date', v_now_iso),
      'paymentMethod', 'cash'
    );

    UPDATE "cashRegisters"
    SET "cashExpenses" = CASE WHEN v_mov_type = 'out' THEN COALESCE("cashExpenses", 0) + v_amt ELSE COALESCE("cashExpenses", 0) END,
        "expectedTotal" = CASE WHEN v_mov_type = 'in' THEN COALESCE("expectedTotal", 0) + v_amt ELSE COALESCE("expectedTotal", 0) - v_amt END,
        "movements" = jsonb_insert(COALESCE("movements", '[]'::jsonb), '{0}', v_mov)
    WHERE "id" = v_reg_rec."id";

    RETURN jsonb_build_object('success', true, 'registerId', v_reg_rec."id");

  ELSIF p_action = 'close' THEN
    v_amt := COALESCE((p_payload->>'actualTotal')::numeric, 0);
    FOR v_reg_rec IN
      SELECT * FROM "cashRegisters"
      WHERE "storeId" = v_store_id AND "status" = 'open'
      ORDER BY "openDate" DESC LIMIT 1 FOR UPDATE
    LOOP
      v_found := true;
    END LOOP;
    IF NOT v_found THEN
      RETURN jsonb_build_object('success', false, 'error', 'No hay caja abierta para cerrar.');
    END IF;

    UPDATE "cashRegisters"
    SET "actualTotal" = v_amt,
        "difference" = round(v_amt - COALESCE("expectedTotal", 0), 2),
        "status" = 'closed',
        "closeDate" = v_now_iso
    WHERE "id" = v_reg_rec."id";

    RETURN jsonb_build_object('success', true, 'difference', round(v_amt - COALESCE(v_reg_rec."expectedTotal", 0), 2));
  END IF;

  RETURN jsonb_build_object('success', false, 'error', 'Acción de caja desconocida.');
END;
$$;

-- 9. GRANULAR RBAC RLS POLICIES (Replace permissive FOR ALL policies)
DO $$
DECLARE
  v_tbl text;
  v_pol record;
  v_perm_map jsonb := '{
    "storeInfo": "settings",
    "products": "stock",
    "suppliers": "suppliers",
    "priceIncreaseLogs": "suppliers",
    "customers": "customers",
    "customerTransactions": "customers",
    "withdrawals": "withdrawals",
    "sales": "pos",
    "cheques": "cheques",
    "cashRegisters": "cash",
    "stockMovements": "stock",
    "purchases": "suppliers"
  }'::jsonb;
  v_perm text;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY[
    'storeInfo', 'products', 'suppliers', 'priceIncreaseLogs',
    'customers', 'customerTransactions', 'withdrawals', 'sales',
    'cheques', 'cashRegisters', 'stockMovements', 'purchases'
  ]
  LOOP
    IF to_regclass('public.' || quote_ident(v_tbl)) IS NOT NULL THEN
      FOR v_pol IN
        SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = v_tbl
      LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON %I', v_pol.policyname, v_tbl);
      END LOOP;

      v_perm := v_perm_map->>v_tbl;

      -- SELECT: any authenticated user of the tenant
      EXECUTE format(
        'CREATE POLICY %I ON %I FOR SELECT USING ((SELECT is_app_superadmin()) OR ("storeId" = (SELECT current_app_store_id()) AND (SELECT current_app_store_id()) IS NOT NULL))',
        v_tbl || '_rbac_select', v_tbl
      );

      -- INSERT: requires matching tenant + module permission
      EXECUTE format(
        'CREATE POLICY %I ON %I FOR INSERT WITH CHECK ((SELECT is_app_superadmin()) OR ("storeId" = (SELECT current_app_store_id()) AND (SELECT current_app_store_id()) IS NOT NULL AND (SELECT has_app_permission(%L))))',
        v_tbl || '_rbac_insert', v_tbl, v_perm
      );

      -- UPDATE: requires matching tenant + module permission
      EXECUTE format(
        'CREATE POLICY %I ON %I FOR UPDATE USING ((SELECT is_app_superadmin()) OR ("storeId" = (SELECT current_app_store_id()) AND (SELECT current_app_store_id()) IS NOT NULL AND (SELECT has_app_permission(%L)))) WITH CHECK ((SELECT is_app_superadmin()) OR ("storeId" = (SELECT current_app_store_id()) AND (SELECT current_app_store_id()) IS NOT NULL AND (SELECT has_app_permission(%L))))',
        v_tbl || '_rbac_update', v_tbl, v_perm, v_perm
      );

      -- DELETE: forbidden on immutable financial/ledger tables; admin-only on master catalogs
      IF v_tbl NOT IN ('sales', 'customerTransactions', 'stockMovements', 'cashRegisters', 'priceIncreaseLogs') THEN
        EXECUTE format(
          'CREATE POLICY %I ON %I FOR DELETE USING ((SELECT is_app_superadmin()) OR ("storeId" = (SELECT current_app_store_id()) AND (SELECT current_app_store_id()) IS NOT NULL AND (SELECT is_app_store_admin())))',
          v_tbl || '_rbac_delete', v_tbl
        );
      END IF;
    END IF;
  END LOOP;
END $$;

GRANT EXECUTE ON FUNCTION next_document_number(text, text, text, text, int) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION register_customer_payment_secure(jsonb) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION annul_customer_payment_secure(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION adjust_stock_secure(text, text, numeric, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION cash_register_operation_secure(text, jsonb) TO anon, authenticated;
