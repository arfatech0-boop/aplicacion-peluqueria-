-- Migration: 20261229_phase13_fix_invoice_number_collision.sql
-- Description: Prevents duplicate invoiceNumber collisions across different docTypes
--              (e.g. FACTURA_B vs REMITO in Cuenta Corriente), skips any legacy
--              invoiceNumber already present in "sales", and ensures all columns
--              required by phase 11/12 RPCs exist on customerTransactions/customers/withdrawals.

ALTER TABLE IF EXISTS "customers" ADD COLUMN IF NOT EXISTS "lastPaymentDate" text;
ALTER TABLE IF EXISTS "customers" ADD COLUMN IF NOT EXISTS "lastPaymentAmount" numeric;
ALTER TABLE IF EXISTS "customers" ADD COLUMN IF NOT EXISTS "nextPaymentPromiseDate" text;

ALTER TABLE IF EXISTS "customerTransactions" ADD COLUMN IF NOT EXISTS "customerName" text;
ALTER TABLE IF EXISTS "customerTransactions" ADD COLUMN IF NOT EXISTS "withdrawalId" text;
ALTER TABLE IF EXISTS "customerTransactions" ADD COLUMN IF NOT EXISTS "receiptNumber" text;
ALTER TABLE IF EXISTS "customerTransactions" ADD COLUMN IF NOT EXISTS "reference" text;
ALTER TABLE IF EXISTS "customerTransactions" ADD COLUMN IF NOT EXISTS "paymentMethod" text;
ALTER TABLE IF EXISTS "customerTransactions" ADD COLUMN IF NOT EXISTS "isPartial" boolean;
ALTER TABLE IF EXISTS "customerTransactions" ADD COLUMN IF NOT EXISTS "remainingBalance" numeric;
ALTER TABLE IF EXISTS "customerTransactions" ADD COLUMN IF NOT EXISTS "nextPromiseDate" text;
ALTER TABLE IF EXISTS "customerTransactions" ADD COLUMN IF NOT EXISTS "paidWithdrawalIds" jsonb;

ALTER TABLE IF EXISTS "withdrawals" ADD COLUMN IF NOT EXISTS "saleId" text;
ALTER TABLE IF EXISTS "withdrawals" ADD COLUMN IF NOT EXISTS "invoiceNumber" text;
ALTER TABLE IF EXISTS "withdrawals" ADD COLUMN IF NOT EXISTS "paidAmount" numeric DEFAULT 0;
ALTER TABLE IF EXISTS "withdrawals" ADD COLUMN IF NOT EXISTS "remainingAmount" numeric DEFAULT 0;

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
  v_prefix text := CASE
    WHEN p_doc_type = 'RET' THEN 'RET'
    WHEN p_doc_type = 'REMITO' THEN 'REM'
    WHEN p_doc_type = 'TICKET_X' THEN 'TX'
    WHEN p_doc_type = 'FACTURA_A' THEN 'FA'
    WHEN p_doc_type = 'FACTURA_C' THEN 'FCC'
    ELSE COALESCE(NULLIF(trim(p_prefix), ''), 'FC')
  END;
  v_next bigint := 1052;
  v_rec record;
  v_candidate text;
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
    v_next := v_rec."lastNumber" + 1;
  END LOOP;

  -- Skip any number already used in "sales" (e.g., legacy sales before phase11)
  LOOP
    v_candidate := v_prefix || '-' || v_pos || '-' || lpad(v_next::text, p_pad, '0');
    EXIT WHEN p_doc_type = 'RET' OR NOT EXISTS (
      SELECT 1 FROM "sales"
      WHERE "storeId" = p_store_id
        AND "invoiceNumber" = v_candidate
    );
    v_next := v_next + 1;
  END LOOP;

  UPDATE "invoiceSequences"
  SET "lastNumber" = v_next,
      "updatedAt" = now()
  WHERE "storeId" = p_store_id
    AND "docType" = p_doc_type
    AND "pointOfSale" = v_pos;

  RETURN v_candidate;
END;
$$;

GRANT EXECUTE ON FUNCTION next_document_number(text, text, text, text, int) TO anon, authenticated;
