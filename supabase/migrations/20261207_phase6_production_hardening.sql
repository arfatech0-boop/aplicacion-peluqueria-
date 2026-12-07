-- Migration: 20261207_phase6_production_hardening.sql
-- Description: Endurecimiento de seguridad para producción:
--   1. Elimina el bypass de superadmin por header HTTP falsificable (x-user-role)
--   2. Convierte contraseñas en texto plano existentes a bcrypt y bloquea passwords vacíos
--   3. Corrige la firma de annul_sale_transaction(p_sale_id, p_store_id) con validación de tenant
--   4. Evita colisiones de IDs y discrepancias en process_sale_transaction

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

ALTER TABLE IF EXISTS "users" ADD COLUMN IF NOT EXISTS "permissions" jsonb DEFAULT '[]'::jsonb;

-- 1. Eliminar privilegios de superadmin vía header HTTP no firmado (x-user-role)
CREATE OR REPLACE FUNCTION is_app_superadmin()
RETURNS boolean
LANGUAGE sql
STABLE
AS $$
  SELECT COALESCE(
    (current_setting('request.jwt.claims', true)::jsonb->'app_metadata'->>'role') = 'superadmin',
    (current_setting('request.jwt.claims', true)::jsonb->>'role') = 'superadmin',
    false
  );
$$;

-- 2. Migrar contraseñas en texto plano existentes en "users" a hash bcrypt
UPDATE "users"
SET "password" = crypt("password", gen_salt('bf', 10))
WHERE "password" IS NOT NULL
  AND "password" <> ''
  AND "password" NOT LIKE '$2a$%'
  AND "password" NOT LIKE '$2b$%'
  AND "password" NOT LIKE '$2y$%';

-- 3. Endurecer authenticate_user: rechazar contraseñas vacías y exigir hash bcrypt
CREATE OR REPLACE FUNCTION authenticate_user(p_username text, p_password text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_user record;
  v_found boolean := false;
  v_is_valid boolean := false;
BEGIN
  IF p_username IS NULL OR trim(p_username) = '' OR p_password IS NULL OR p_password = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Usuario o contraseña incorrectos');
  END IF;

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
        RETURN jsonb_build_object('success', false, 'error', 'El período de prueba ha vencido');
      END IF;
    END IF;

    IF v_user.password IS NULL OR v_user.password = '' THEN
      v_is_valid := false;
    ELSIF v_user.password LIKE '$2a$%' OR v_user.password LIKE '$2b$%' OR v_user.password LIKE '$2y$%' THEN
      v_is_valid := (crypt(p_password, v_user.password) = v_user.password)
                 OR (crypt(trim(p_password), v_user.password) = v_user.password);
    ELSE
      v_is_valid := false;
    END IF;

    IF NOT v_is_valid THEN
      RETURN jsonb_build_object('success', false, 'error', 'Usuario o contraseña incorrectos');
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
    RETURN jsonb_build_object('success', false, 'error', 'Usuario o contraseña incorrectos');
  END IF;

  RETURN jsonb_build_object('success', false, 'error', 'Error inesperado de autenticación');
END;
$$;

-- 4. Corregir process_sale_transaction: ID determinístico de transacción y validación de tenant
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
  v_ctx_store_id text;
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
  v_ctx_store_id := current_app_store_id();

  IF v_store_id IS NULL OR v_store_id = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'storeId requerido');
  END IF;

  IF NOT is_app_superadmin() AND v_ctx_store_id IS NOT NULL AND v_ctx_store_id <> v_store_id THEN
    RETURN jsonb_build_object('success', false, 'error', 'Operación denegada para otro comercio');
  END IF;

  -- Evitar doble procesamiento si la venta ya existe
  IF EXISTS (SELECT 1 FROM "sales" WHERE "id" = v_sale_id) THEN
    RETURN jsonb_build_object('success', true, 'saleId', v_sale_id, 'alreadyProcessed', true);
  END IF;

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
  );

  -- B. Descontar Stock y Registrar Movimientos atómicamente con bloqueo de fila
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_prod_id := v_item->>'productId';
    v_qty := (v_item->>'quantity')::numeric;

    SELECT "stock", "name" INTO v_current_stock, v_prod_name
    FROM "products"
    WHERE "id" = v_prod_id AND "storeId" = v_store_id
    FOR UPDATE;

    IF FOUND THEN
      v_new_stock := v_current_stock - v_qty;

      UPDATE "products"
      SET "stock" = v_new_stock,
          "updatedAt" = to_char(now(), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      WHERE "id" = v_prod_id AND "storeId" = v_store_id;

      INSERT INTO "stockMovements" (
        "id", "storeId", "productId", "productName", "type",
        "quantity", "previousStock", "newStock", "date", "reason"
      ) VALUES (
        'sm-' || v_sale_id || '-' || v_prod_id || '-' || floor(random() * 10000)::text,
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
      WHERE "id" = v_customer_id AND "storeId" = v_store_id
      FOR UPDATE;

      IF FOUND THEN
        v_customer_balance := COALESCE(v_customer_balance, 0) + v_cc_amount;

        UPDATE "customers"
        SET "currentBalance" = v_customer_balance,
            "updatedAt" = to_char(now(), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
        WHERE "id" = v_customer_id AND "storeId" = v_store_id;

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
          'tx-sale-' || v_sale_id,
          v_store_id,
          v_customer_id,
          v_customer_name,
          'sale',
          v_cc_amount,
          v_customer_balance,
          COALESCE(p_sale->>'date', to_char(now(), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
          'Venta a Cta Cte ' || COALESCE(p_sale->>'invoiceNumber', v_sale_id),
          v_sale_id
        )
        ON CONFLICT ("id") DO NOTHING;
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
    WHERE "status" = 'open' AND "storeId" = v_store_id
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

-- 5. Corregir firma de annul_sale_transaction (eliminar overload anterior de 1 parámetro)
DROP FUNCTION IF EXISTS annul_sale_transaction(text);

CREATE OR REPLACE FUNCTION annul_sale_transaction(
  p_sale_id text,
  p_store_id text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sale record;
  v_ctx_store_id text;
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
  v_ctx_store_id := COALESCE(p_store_id, current_app_store_id());

  SELECT * INTO v_sale
  FROM "sales"
  WHERE "id" = p_sale_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Venta no encontrada');
  END IF;

  IF NOT is_app_superadmin() AND v_ctx_store_id IS NOT NULL AND v_sale."storeId" <> v_ctx_store_id THEN
    RETURN jsonb_build_object('success', false, 'error', 'No tiene permisos para anular una venta de otro comercio');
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
      WHERE "id" = v_prod_id AND "storeId" = v_sale."storeId"
      FOR UPDATE;

      IF FOUND THEN
        v_new_stock := v_current_stock + v_qty;

        UPDATE "products"
        SET "stock" = v_new_stock,
            "updatedAt" = to_char(now(), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
        WHERE "id" = v_prod_id AND "storeId" = v_sale."storeId";

        INSERT INTO "stockMovements" (
          "id", "storeId", "productId", "productName", "type",
          "quantity", "previousStock", "newStock", "date", "reason"
        ) VALUES (
          'sm-annul-' || p_sale_id || '-' || v_prod_id || '-' || floor(random() * 10000)::text,
          v_sale."storeId",
          v_prod_id,
          COALESCE(v_prod_name, v_item->>'productName', 'Producto'),
          'adjust',
          v_qty,
          v_current_stock,
          v_new_stock,
          to_char(now(), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
          'Anulación Venta ' || COALESCE(v_sale."invoiceNumber", p_sale_id)
        );
      END IF;
    END LOOP;
  END IF;

  -- 3. Cancelar Remito asociado
  UPDATE "withdrawals"
  SET "status" = 'cancelled'
  WHERE ("saleId" = p_sale_id OR "id" = 'with-sale-' || p_sale_id)
    AND "storeId" = v_sale."storeId";

  -- 4. Revertir saldo de Cuenta Corriente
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
      WHERE "id" = v_sale."customerId" AND "storeId" = v_sale."storeId"
      FOR UPDATE;

      IF FOUND THEN
        v_customer_balance := COALESCE(v_customer_balance, 0) - v_cc_amount;

        UPDATE "customers"
        SET "currentBalance" = v_customer_balance,
            "updatedAt" = to_char(now(), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
        WHERE "id" = v_sale."customerId" AND "storeId" = v_sale."storeId";

        INSERT INTO "customerTransactions" (
          "id", "storeId", "customerId", "customerName", "type",
          "amount", "balanceAfter", "date", "description", "saleId"
        ) VALUES (
          'tx-annul-' || p_sale_id,
          v_sale."storeId",
          v_sale."customerId",
          v_sale."customerName",
          'adjustment',
          v_cc_amount,
          v_customer_balance,
          to_char(now(), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
          'Anulación Venta #' || COALESCE(v_sale."invoiceNumber", p_sale_id),
          p_sale_id
        )
        ON CONFLICT ("id") DO NOTHING;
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
    WHERE "status" = 'open' AND "storeId" = v_sale."storeId"
    ORDER BY "openDate" DESC
    LIMIT 1
    FOR UPDATE;

    IF v_open_register_id IS NOT NULL THEN
      v_reversal_mov := jsonb_build_object(
        'id', 'mov-annul-' || p_sale_id,
        'type', 'out',
        'amount', v_cash_amount,
        'description', 'Anulación Venta #' || COALESCE(v_sale."invoiceNumber", p_sale_id),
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
