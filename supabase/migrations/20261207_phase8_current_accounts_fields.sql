ALTER TABLE IF EXISTS "customers" ADD COLUMN IF NOT EXISTS "lastPaymentDate" text;
ALTER TABLE IF EXISTS "customers" ADD COLUMN IF NOT EXISTS "lastPaymentAmount" numeric;
ALTER TABLE IF EXISTS "customers" ADD COLUMN IF NOT EXISTS "nextPaymentPromiseDate" text;

ALTER TABLE IF EXISTS "customerTransactions" ADD COLUMN IF NOT EXISTS "paymentMethod" text;
ALTER TABLE IF EXISTS "customerTransactions" ADD COLUMN IF NOT EXISTS "isPartial" boolean;
ALTER TABLE IF EXISTS "customerTransactions" ADD COLUMN IF NOT EXISTS "remainingBalance" numeric;
ALTER TABLE IF EXISTS "customerTransactions" ADD COLUMN IF NOT EXISTS "nextPromiseDate" text;
ALTER TABLE IF EXISTS "customerTransactions" ADD COLUMN IF NOT EXISTS "paidWithdrawalIds" jsonb;
ALTER TABLE IF EXISTS "customerTransactions" ADD COLUMN IF NOT EXISTS "reference" text;
