-- Migration: 20261119_phase4_atomic_transactions_and_indexes.sql
-- Description: Transacciones ACID Atómicas para Ventas, Anulaciones, Índices de Rendimiento y Fix de Email

-- 1. EXTENDER COLUMNA EMAIL EN USERS Y COLUMNAS EN WITHDRAWALS
ALTER TABLE IF EXISTS "users" ADD COLUMN IF NOT EXISTS "email" text;
ALTER TABLE IF EXISTS "withdrawals" ADD COLUMN IF NOT EXISTS "saleId" text;
ALTER TABLE IF EXISTS "withdrawals" ADD COLUMN IF NOT EXISTS "invoiceNumber" text;
ALTER TABLE IF EXISTS "withdrawals" ADD COLUMN IF NOT EXISTS "paidAmount" numeric DEFAULT 0;
ALTER TABLE IF EXISTS "withdrawals" ADD COLUMN IF NOT EXISTS "remainingAmount" numeric;

-- 2. ÍNDICES DE ALTO RENDIMIENTO POR COMERCIO (MULTI-TENANT OPTIMIZATION)
CREATE INDEX IF NOT EXISTS idx_products_store_code ON "products" ("storeId", "code");
CREATE INDEX IF NOT EXISTS idx_products_store_category ON "products" ("storeId", "category");
CREATE INDEX IF NOT EXISTS idx_products_store_name ON "products" ("storeId", "name");

CREATE INDEX IF NOT EXISTS idx_sales_store_date ON "sales" ("storeId", "date");
CREATE INDEX IF NOT EXISTS idx_sales_store_customer ON "sales" ("storeId", "customerId");
CREATE INDEX IF NOT EXISTS idx_sales_invoice ON "sales" ("invoiceNumber");

CREATE INDEX IF NOT EXISTS idx_customers_store_dni ON "customers" ("storeId", "dniCuit");
CREATE INDEX IF NOT EXISTS idx_customers_store_name ON "customers" ("storeId", "name");

CREATE INDEX IF NOT EXISTS idx_customer_tx_store_cust ON "customerTransactions" ("storeId", "customerId");
CREATE INDEX IF NOT EXISTS idx_customer_tx_sale ON "customerTransactions" ("saleId");

CREATE INDEX IF NOT EXISTS idx_withdrawals_store_cust ON "withdrawals" ("storeId", "customerId");
CREATE INDEX IF NOT EXISTS idx_withdrawals_sale ON "withdrawals" ("saleId");
CREATE INDEX IF NOT EXISTS idx_withdrawals_status ON "withdrawals" ("status");

CREATE INDEX IF NOT EXISTS idx_cash_registers_store_status ON "cashRegisters" ("storeId", "status");

CREATE INDEX IF NOT EXISTS idx_stock_movements_prod_date ON "stockMovements" ("productId", "date");
CREATE INDEX IF NOT EXISTS idx_stock_movements_store ON "stockMovements" ("storeId");

-- 3. ACTUALIZAR FUNCIÓN DE AUTENTICACIÓN SEGURA
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE OR REPLACE FUNCTION authenticate_user(p_username text, p_password text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user record;
  v_found boolean := false;
  v_is_valid boolean := false;
BEGIN
  FOR v_user IN
    SELECT *
    FROM "users"
    WHERE lower("username") = lower(trim(p_username))
       OR (email IS NOT NULL AND lower("email") = lower(trim(p_username)))
    LIMIT 1
  LOOP
    v_found := true;

    IF NOT COALESCE(v_user.active, true) THEN
      RETURN jsonb_build_object('success', false, 'error', 'Este usuario ha sido desactivado');
    END IF;

    IF COALESCE(v_user."isDemo", false) AND v_user."trialExpiresAt" IS NOT NULL THEN
      IF now() > v_user."trialExpiresAt"::timestamptz THEN
        RETURN jsonb_build_object('success', false, 'error', 'El periodo de prueba ha vencido');
      END IF;
    END IF;

    IF v_user.password IS NULL OR v_user.password = '' THEN
      v_is_valid := true;
    ELSIF v_user.password = p_password OR v_user.password = trim(p_password) THEN
      v_is_valid := true;
    ELSIF v_user.password LIKE '$2a$%' OR v_user.password LIKE '$2b$%' OR v_user.password LIKE '$2y$%' THEN
      v_is_valid := (crypt(p_password, v_user.password) = v_user.password);
    END IF;

    IF NOT v_is_valid THEN
      RETURN jsonb_build_object('success', false, 'error', 'Usuario o contrasena incorrectos');
    END IF;

    UPDATE "users"
    SET "lastLogin" = to_char(now(), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    WHERE "id" = v_user.id;

    RETURN jsonb_build_object(
      'success', true,
      'user', jsonb_build_object(
        'id', v_user.id,
        'storeId', COALESCE(v_user."storeId", 'store-' || v_user.id),
        'username', v_user.username,
        'name', v_user.name,
        'role', v_user.role,
        'active', v_user.active,
        'isDemo', v_user."isDemo",
        'trialExpiresAt', v_user."trialExpiresAt",
        'permissions', COALESCE(v_user.permissions, '[]'::jsonb)
      )
    );
  END LOOP;

  IF NOT v_found THEN
    RETURN jsonb_build_object('success', false, 'error', 'Usuario o contrasena incorrectos');
  END IF;

  RETURN jsonb_build_object('success', false, 'error', 'Error inesperado de autenticacion');
END;
$$;

-- 4. PROCEDIMIENTO TRANSACCIONAL: process_sale_transaction
CREATE OR REPLACE FUNCTION process_sale_transaction(
  p_sale jsonb,
  p_items jsonb,
  p_store_id text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sale_id text;
  v_store_id text;
  v_customer_id text;
  v_item jsonb;
  v_prod_id text;
  v_qty numeric;
  v_current_stock numeric;
  v_new_stock numeric;
  v_prod_name text;
  v_cc_amount numeric := 0;
  v_cash_amount numeric := 0;
  v_withdrawal_id text;
  v_remito_number text;
  v_customer_balance numeric;
  v_customer_name text;
  v_open_register_id text;
  v_new_movement jsonb;
BEGIN
  v_sale_id := p_sale->>'id';
  IF v_sale_id IS NULL OR v_sale_id = '' THEN
    v_sale_id := 'sale-' || round(extract(epoch from now()) * 1000)::text;
  END IF;

  v_store_id := COALESCE(p_store_id, p_sale->>'storeId');

  -- A. Insertar venta
  INSERT INTO "sales" (
    "id", "storeId", "invoiceNumber", "invoiceType", "cae", "caeDueDate",
    "customerCuitDni", "customerTaxCondition", "date", "customerId", "customerName",
    "items", "subtotal", "discount", "surcharge", "cardBankName", "totalAmount",
    "paymentMethod", "paymentsBreakdown", "notes", "status", "amountPaidCash", "changeDue"
  ) VALUES (
    v_sale_id,
    v_store_id,
    p_sale->>'invoiceNumber',
    p_sale->>'invoiceType',
    p_sale->>'cae',
    p_sale->>'caeDueDate',
    p_sale->>'customerCuitDni',
    p_sale->>'customerTaxCondition',
    COALESCE(p_sale->>'date', to_char(now(), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
    p_sale->>'customerId',
    p_sale->>'customerName',
    p_items,
    (p_sale->>'subtotal')::numeric,
    COALESCE((p_sale->>'discount')::numeric, 0),
    COALESCE((p_sale->>'surcharge')::numeric, 0),
    p_sale->>'cardBankName',
    (p_sale->>'totalAmount')::numeric,
    p_sale->>'paymentMethod',
    p_sale->'paymentsBreakdown',
    p_sale->>'notes',
    COALESCE(p_sale->>'status', 'completed'),
    (p_sale->>'amountPaidCash')::numeric,
    (p_sale->>'changeDue')::numeric
  )
  ON CONFLICT ("id") DO UPDATE SET
    "status" = EXCLUDED."status",
    "totalAmount" = EXCLUDED."totalAmount";

  -- B. Descontar Stock y Registrar Movimientos atómicamente con bloqueo de fila (FOR UPDATE)
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_prod_id := v_item->>'productId';
    v_qty := (v_item->>'quantity')::numeric;

    SELECT "stock", "name" INTO v_current_stock, v_prod_name
    FROM "products"
    WHERE "id" = v_prod_id
    FOR UPDATE;

    IF FOUND THEN
      v_new_stock := v_current_stock - v_qty;

      UPDATE "products"
      SET "stock" = v_new_stock,
          "updatedAt" = to_char(now(), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      WHERE "id" = v_prod_id;

      INSERT INTO "stockMovements" (
        "id", "storeId", "productId", "productName", "type",
        "quantity", "previousStock", "newStock", "date", "reason"
      ) VALUES (
        'sm-' || round(extract(epoch from now()) * 1000)::text || '-' || floor(random() * 1000)::text,
        v_store_id,
        v_prod_id,
        COALESCE(v_prod_name, v_item->>'productName', 'Producto'),
        'sale',
        v_qty,
        v_current_stock,
        v_new_stock,
        COALESCE(p_sale->>'date', to_char(now(), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
        'Venta ' || COALESCE(p_sale->>'invoiceNumber', v_sale_id)
      );
    END IF;
  END LOOP;

  -- C. Cuenta Corriente y Remitos
  v_customer_id := p_sale->>'customerId';
  IF v_customer_id IS NOT NULL AND v_customer_id <> '' THEN
    IF p_sale->>'paymentMethod' = 'current_account' OR p_sale->>'invoiceType' = 'REMITO' THEN
      v_cc_amount := (p_sale->>'totalAmount')::numeric;
    ELSIF p_sale->'paymentsBreakdown' IS NOT NULL THEN
      SELECT COALESCE(SUM((val->>'amount')::numeric), 0) INTO v_cc_amount
      FROM jsonb_array_elements(p_sale->'paymentsBreakdown') AS val
      WHERE val->>'method' = 'current_account';
    END IF;

    IF v_cc_amount > 0 THEN
      SELECT "currentBalance", "name" INTO v_customer_balance, v_customer_name
      FROM "customers"
      WHERE "id" = v_customer_id
      FOR UPDATE;

      IF FOUND THEN
        v_customer_balance := COALESCE(v_customer_balance, 0) + v_cc_amount;

        UPDATE "customers"
        SET "currentBalance" = v_customer_balance,
            "updatedAt" = to_char(now(), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
        WHERE "id" = v_customer_id;

        v_withdrawal_id := 'with-sale-' || v_sale_id;
        v_remito_number := CASE 
          WHEN p_sale->>'invoiceType' = 'REMITO' THEN regexp_replace(COALESCE(p_sale->>'invoiceNumber', ''), '^FC-', 'REM-')
          ELSE 'REM-' || regexp_replace(COALESCE(p_sale->>'invoiceNumber', ''), '^(FC-|TK-|REM-)', '')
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
          COALESCE(p_sale->>'date', to_char(now(), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
          p_items,
          v_cc_amount,
          'pending',
          'Generado automáticamente desde Venta ' || COALESCE(p_sale->>'invoiceNumber', ''),
          'Venta Mostrador',
          v_sale_id,
          p_sale->>'invoiceNumber',
          0,
          v_cc_amount
        )
        ON CONFLICT ("id") DO NOTHING;

        INSERT INTO "customerTransactions" (
          "id", "storeId", "customerId", "customerName", "type",
          "amount", "balanceAfter", "date", "description", "saleId"
        ) VALUES (
          'tx-' || round(extract(epoch from now()) * 1000)::text,
          v_store_id,
          v_customer_id,
          v_customer_name,
          'charge',
          v_cc_amount,
          v_customer_balance,
          COALESCE(p_sale->>'date', to_char(now(), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
          'Venta a Cta Cte ' || COALESCE(p_sale->>'invoiceNumber', v_sale_id),
          v_sale_id
        );
      END IF;
    END IF;
  END IF;

  -- D. Actualización de Caja Diaria en Efectivo
  IF p_sale->>'paymentMethod' = 'cash' THEN
    v_cash_amount := (p_sale->>'totalAmount')::numeric;
  ELSIF p_sale->'paymentsBreakdown' IS NOT NULL THEN
    SELECT COALESCE(SUM((val->>'amount')::numeric), 0) INTO v_cash_amount
    FROM jsonb_array_elements(p_sale->'paymentsBreakdown') AS val
    WHERE val->>'method' = 'cash';
  END IF;

  IF v_cash_amount > 0 THEN
    SELECT "id" INTO v_open_register_id
    FROM "cashRegisters"
    WHERE "status" = 'open' 
      AND ("storeId" = v_store_id OR v_store_id IS NULL OR "storeId" IS NULL)
    ORDER BY "openDate" DESC
    LIMIT 1
    FOR UPDATE;

    IF v_open_register_id IS NOT NULL THEN
      v_new_movement := jsonb_build_object(
        'id', 'mov-sale-' || v_sale_id,
        'type', 'in',
        'amount', v_cash_amount,
        'description', 'Venta ' || COALESCE(p_sale->>'invoiceNumber', v_sale_id),
        'category', 'sale',
        'date', COALESCE(p_sale->>'date', to_char(now(), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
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

  RETURN jsonb_build_object('success', true, 'saleId', v_sale_id);
END;
$$;

-- 5. PROCEDIMIENTO TRANSACCIONAL: annul_sale_transaction
CREATE OR REPLACE FUNCTION annul_sale_transaction(
  p_sale_id text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sale record;
  v_item jsonb;
  v_prod_id text;
  v_qty numeric;
  v_current_stock numeric;
  v_new_stock numeric;
  v_prod_name text;
  v_cc_amount numeric := 0;
  v_cash_amount numeric := 0;
  v_customer_balance numeric;
  v_open_register_id text;
  v_reversal_mov jsonb;
BEGIN
  SELECT * INTO v_sale
  FROM "sales"
  WHERE "id" = p_sale_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Venta no encontrada');
  END IF;

  IF v_sale.status = 'cancelled' THEN
    RETURN jsonb_build_object('success', false, 'error', 'La venta ya fue anulada');
  END IF;

  -- 1. Marcar venta cancelada
  UPDATE "sales"
  SET "status" = 'cancelled'
  WHERE "id" = p_sale_id;

  -- 2. Restituir Stock con bloqueo de fila
  IF v_sale.items IS NOT NULL THEN
    FOR v_item IN SELECT * FROM jsonb_array_elements(v_sale.items)
    LOOP
      v_prod_id := v_item->>'productId';
      v_qty := (v_item->>'quantity')::numeric;

      SELECT "stock", "name" INTO v_current_stock, v_prod_name
      FROM "products"
      WHERE "id" = v_prod_id
      FOR UPDATE;

      IF FOUND THEN
        v_new_stock := v_current_stock + v_qty;

        UPDATE "products"
        SET "stock" = v_new_stock,
            "updatedAt" = to_char(now(), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
        WHERE "id" = v_prod_id;

        INSERT INTO "stockMovements" (
          "id", "storeId", "productId", "productName", "type",
          "quantity", "previousStock", "newStock", "date", "reason"
        ) VALUES (
          'sm-annul-' || round(extract(epoch from now()) * 1000)::text || '-' || floor(random() * 1000)::text,
          v_sale."storeId",
          v_prod_id,
          COALESCE(v_prod_name, v_item->>'productName', 'Producto'),
          'adjustment',
          v_qty,
          v_current_stock,
          v_new_stock,
          to_char(now(), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
          'Anulacion Venta ' || COALESCE(v_sale."invoiceNumber", p_sale_id)
        );
      END IF;
    END LOOP;
  END IF;

  -- 3. Cancelar Remito de entrega asociado
  UPDATE "withdrawals"
  SET "status" = 'cancelled'
  WHERE "saleId" = p_sale_id OR "id" = 'with-sale-' || p_sale_id;

  -- 4. Revertir saldo de Cuenta Corriente del cliente
  IF v_sale."customerId" IS NOT NULL AND v_sale."customerId" <> '' THEN
    IF v_sale."paymentMethod" = 'current_account' OR v_sale."invoiceType" = 'REMITO' THEN
      v_cc_amount := COALESCE(v_sale."totalAmount", 0);
    ELSIF v_sale."paymentsBreakdown" IS NOT NULL THEN
      SELECT COALESCE(SUM((val->>'amount')::numeric), 0) INTO v_cc_amount
      FROM jsonb_array_elements(v_sale."paymentsBreakdown") AS val
      WHERE val->>'method' = 'current_account';
    END IF;

    IF v_cc_amount > 0 THEN
      SELECT "currentBalance" INTO v_customer_balance
      FROM "customers"
      WHERE "id" = v_sale."customerId"
      FOR UPDATE;

      IF FOUND THEN
        v_customer_balance := COALESCE(v_customer_balance, 0) - v_cc_amount;

        UPDATE "customers"
        SET "currentBalance" = v_customer_balance,
            "updatedAt" = to_char(now(), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
        WHERE "id" = v_sale."customerId";

        INSERT INTO "customerTransactions" (
          "id", "storeId", "customerId", "customerName", "type",
          "amount", "balanceAfter", "date", "description", "saleId"
        ) VALUES (
          'tx-annul-' || round(extract(epoch from now()) * 1000)::text,
          v_sale."storeId",
          v_sale."customerId",
          v_sale."customerName",
          'adjustment',
          v_cc_amount,
          v_customer_balance,
          to_char(now(), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
          'Anulacion Venta #' || COALESCE(v_sale."invoiceNumber", p_sale_id),
          p_sale_id
        );
      END IF;
    END IF;
  END IF;

  -- 5. Revertir movimiento de Caja Diaria
  IF v_sale."paymentMethod" = 'cash' THEN
    v_cash_amount := COALESCE(v_sale."totalAmount", 0);
  ELSIF v_sale."paymentsBreakdown" IS NOT NULL THEN
    SELECT COALESCE(SUM((val->>'amount')::numeric), 0) INTO v_cash_amount
    FROM jsonb_array_elements(v_sale."paymentsBreakdown") AS val
    WHERE val->>'method' = 'cash';
  END IF;

  IF v_cash_amount > 0 THEN
    SELECT "id" INTO v_open_register_id
    FROM "cashRegisters"
    WHERE "status" = 'open' 
      AND ("storeId" = v_sale."storeId" OR v_sale."storeId" IS NULL OR "storeId" IS NULL)
    ORDER BY "openDate" DESC
    LIMIT 1
    FOR UPDATE;

    IF v_open_register_id IS NOT NULL THEN
      v_reversal_mov := jsonb_build_object(
        'id', 'mov-annul-' || p_sale_id,
        'type', 'out',
        'amount', v_cash_amount,
        'description', 'Anulacion Venta #' || COALESCE(v_sale."invoiceNumber", p_sale_id),
        'category', 'annulment',
        'date', to_char(now(), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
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
