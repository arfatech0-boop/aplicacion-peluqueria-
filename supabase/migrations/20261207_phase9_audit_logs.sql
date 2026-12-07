CREATE TABLE IF NOT EXISTS "auditLogs" (
  "id" text PRIMARY KEY,
  "timestamp" text NOT NULL,
  "storeId" text NOT NULL,
  "storeName" text,
  "userId" text,
  "username" text NOT NULL,
  "userRole" text,
  "action" text NOT NULL,
  "category" text NOT NULL,
  "severity" text NOT NULL DEFAULT 'info',
  "details" text NOT NULL,
  "entityId" text,
  "metadata" jsonb
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_timestamp ON "auditLogs" ("timestamp" DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_store ON "auditLogs" ("storeId");
CREATE INDEX IF NOT EXISTS idx_audit_logs_username ON "auditLogs" ("username");
CREATE INDEX IF NOT EXISTS idx_audit_logs_severity ON "auditLogs" ("severity");

ALTER TABLE "auditLogs" ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "auditLogs_insert_policy" ON "auditLogs";
DROP POLICY IF EXISTS "auditLogs_select_superadmin" ON "auditLogs";

CREATE POLICY "auditLogs_insert_policy" ON "auditLogs"
  FOR INSERT
  WITH CHECK (true);

CREATE POLICY "auditLogs_select_superadmin" ON "auditLogs"
  FOR SELECT
  USING (is_app_superadmin());

CREATE OR REPLACE FUNCTION get_security_audit_logs(p_requester_username text, p_limit int DEFAULT 500)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_is_principal boolean := false;
  v_logs jsonb;
  v_users jsonb;
  v_stores jsonb;
BEGIN
  SELECT EXISTS (
    SELECT 1
    FROM "users"
    WHERE lower("username") = 'admin'
      AND lower("username") = lower(trim(p_requester_username))
      AND "role" = 'superadmin'
      AND COALESCE("active", true) = true
  ) INTO v_is_principal;

  IF NOT v_is_principal THEN
    RETURN jsonb_build_object('success', false, 'error', 'Acceso denegado: solo el administrador principal puede consultar la auditoría.');
  END IF;

  SELECT COALESCE(jsonb_agg(row_to_json(t)), '[]'::jsonb)
  INTO v_logs
  FROM (
    SELECT * FROM "auditLogs"
    ORDER BY "timestamp" DESC
    LIMIT LEAST(GREATEST(p_limit, 1), 2000)
  ) t;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', u."id",
    'storeId', u."storeId",
    'username', u."username",
    'name', u."name",
    'role', u."role",
    'active', u."active",
    'createdAt', u."createdAt",
    'lastLogin', u."lastLogin",
    'permissions', COALESCE(u."permissions", '[]'::jsonb)
  )), '[]'::jsonb)
  INTO v_users
  FROM "users" u;

  SELECT COALESCE(jsonb_agg(row_to_json(s)), '[]'::jsonb)
  INTO v_stores
  FROM "stores" s;

  RETURN jsonb_build_object(
    'success', true,
    'logs', v_logs,
    'users', v_users,
    'stores', v_stores
  );
END;
$$;

UPDATE "users"
SET "password" = extensions.crypt('admin', extensions.gen_salt('bf', 10)),
    "role" = 'superadmin',
    "active" = true
WHERE lower("username") = 'admin';
