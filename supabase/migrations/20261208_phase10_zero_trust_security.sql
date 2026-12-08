CREATE EXTENSION IF NOT EXISTS "pgcrypto";

ALTER TABLE IF EXISTS "users" ADD COLUMN IF NOT EXISTS "permissions" jsonb DEFAULT '[]'::jsonb;
ALTER TABLE IF EXISTS "users" ADD COLUMN IF NOT EXISTS "email" text;
ALTER TABLE IF EXISTS "users" ADD COLUMN IF NOT EXISTS "trialStartsAt" text;

CREATE TABLE IF NOT EXISTS "userSessions" (
  "id" text PRIMARY KEY,
  "tokenHash" text UNIQUE NOT NULL,
  "userId" text NOT NULL,
  "storeId" text NOT NULL,
  "role" text NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "lastSeenAt" timestamptz NOT NULL DEFAULT now(),
  "expiresAt" timestamptz NOT NULL,
  "revoked" boolean NOT NULL DEFAULT false,
  "userAgent" text
);
ALTER TABLE "userSessions" ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS idx_user_sessions_token_hash ON "userSessions" ("tokenHash");
CREATE INDEX IF NOT EXISTS idx_user_sessions_user_id ON "userSessions" ("userId");
CREATE INDEX IF NOT EXISTS idx_user_sessions_expires ON "userSessions" ("expiresAt");

CREATE TABLE IF NOT EXISTS "loginAttempts" (
  "usernameKey" text PRIMARY KEY,
  "failedCount" integer NOT NULL DEFAULT 0,
  "firstFailedAt" timestamptz NOT NULL DEFAULT now(),
  "lockedUntil" timestamptz,
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE "loginAttempts" ENABLE ROW LEVEL SECURITY;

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
ALTER TABLE "auditLogs" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "userSessions" FROM anon, authenticated, PUBLIC;
REVOKE ALL ON TABLE "loginAttempts" FROM anon, authenticated, PUBLIC;

UPDATE "users"
SET "password" = extensions.crypt("password", extensions.gen_salt('bf', 10))
WHERE "password" IS NOT NULL
  AND "password" <> ''
  AND "password" NOT LIKE '$2a$%'
  AND "password" NOT LIKE '$2b$%'
  AND "password" NOT LIKE '$2y$%';

CREATE OR REPLACE FUNCTION _extract_request_header(p_header_name text)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_raw text;
  v_headers jsonb;
BEGIN
  v_raw := pg_catalog.current_setting('request.headers', true);
  IF v_raw IS NULL OR trim(v_raw) = '' THEN
    RETURN NULL;
  END IF;
  v_headers := v_raw::jsonb;
  RETURN NULLIF(trim(COALESCE(v_headers->>lower(p_header_name), v_headers->>p_header_name, '')), '');
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION current_app_session_row()
RETURNS TABLE (
  "sessionId" text,
  "userId" text,
  "storeId" text,
  "username" text,
  "userName" text,
  "role" text,
  "permissions" jsonb
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_raw_token text;
  v_token_hash text;
BEGIN
  v_raw_token := _extract_request_header('x-session-token');
  IF v_raw_token IS NULL OR length(v_raw_token) < 32 THEN
    RETURN;
  END IF;

  v_token_hash := encode(digest(v_raw_token, 'sha256'), 'hex');

  RETURN QUERY
  SELECT
    s."id",
    u."id",
    COALESCE(NULLIF(trim(u."storeId"), ''), s."storeId", 'store-' || u."id"),
    u."username",
    u."name",
    u."role",
    COALESCE(u."permissions", '[]'::jsonb)
  FROM "userSessions" s
  INNER JOIN "users" u ON u."id" = s."userId"
  WHERE s."tokenHash" = v_token_hash
    AND s."revoked" = false
    AND s."expiresAt" > now()
    AND COALESCE(u."active", true) = true
    AND (
      NOT COALESCE(u."isDemo", false)
      OR u."trialExpiresAt" IS NULL
      OR trim(u."trialExpiresAt") = ''
      OR now() <= u."trialExpiresAt"::timestamptz
    )
  LIMIT 1;
END;
$$;

CREATE OR REPLACE FUNCTION current_app_user_id()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, extensions
AS $$
  SELECT r."userId" FROM current_app_session_row() r LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION current_app_username()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, extensions
AS $$
  SELECT r."username" FROM current_app_session_row() r LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION current_app_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, extensions
AS $$
  SELECT r."role" FROM current_app_session_row() r LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION is_app_superadmin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, extensions
AS $$
  SELECT EXISTS (
    SELECT 1 FROM current_app_session_row() r
    WHERE r."role" = 'superadmin'
  );
$$;

CREATE OR REPLACE FUNCTION is_app_store_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, extensions
AS $$
  SELECT EXISTS (
    SELECT 1 FROM current_app_session_row() r
    WHERE r."role" IN ('superadmin', 'admin')
  );
$$;

CREATE OR REPLACE FUNCTION current_app_store_id()
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_rec record;
  v_has_session boolean := false;
  v_role text;
  v_store_id text;
  v_hdr_store text;
BEGIN
  FOR v_rec IN SELECT * FROM current_app_session_row() LIMIT 1 LOOP
    v_has_session := true;
    v_role := v_rec."role";
    v_store_id := v_rec."storeId";
  END LOOP;

  IF NOT v_has_session THEN
    RETURN NULL;
  END IF;

  IF v_role = 'superadmin' THEN
    v_hdr_store := _extract_request_header('x-store-id');
    RETURN COALESCE(v_hdr_store, v_store_id);
  END IF;

  RETURN v_store_id;
END;
$$;

CREATE OR REPLACE FUNCTION has_app_permission(p_perm text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, extensions
AS $$
  SELECT EXISTS (
    SELECT 1 FROM current_app_session_row() r
    WHERE r."role" IN ('superadmin', 'admin')
       OR COALESCE(r."permissions" ? p_perm, false)
  );
$$;

CREATE OR REPLACE FUNCTION authenticate_user(p_username text, p_password text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_rec_attempt record;
  v_key text;
  v_has_attempt boolean := false;
  v_prev_failed_count integer := 0;
  v_prev_first_failed timestamptz := NULL;
  v_prev_locked_until timestamptz := NULL;
  v_mins integer;
  v_new_count integer;
  v_locked_until timestamptz;
  v_user record;
  v_found boolean := false;
  v_is_valid boolean := false;
  v_store_id text;
  v_raw_token text;
  v_token_hash text;
  v_expires_at timestamptz;
  v_now_iso text := to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
BEGIN
  v_key := lower(trim(COALESCE(p_username, '')));

  IF v_key = '' OR p_password IS NULL OR p_password = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Usuario o contraseña incorrectos');
  END IF;

  FOR v_rec_attempt IN
    SELECT "failedCount", "firstFailedAt", "lockedUntil"
    FROM "loginAttempts"
    WHERE "usernameKey" = v_key
    FOR UPDATE
  LOOP
    v_has_attempt := true;
    v_prev_failed_count := v_rec_attempt."failedCount";
    v_prev_first_failed := v_rec_attempt."firstFailedAt";
    v_prev_locked_until := v_rec_attempt."lockedUntil";
  END LOOP;

  IF v_has_attempt AND v_prev_locked_until IS NOT NULL AND v_prev_locked_until > now() THEN
    v_mins := GREATEST(1, ceil(extract(epoch FROM (v_prev_locked_until - now())) / 60.0)::integer);
    RETURN jsonb_build_object(
      'success', false,
      'locked', true,
      'error', 'Demasiados intentos fallidos. Por seguridad, reintentá en ' || v_mins || ' minuto(s).'
    );
  END IF;

  FOR v_user IN
    SELECT *
    FROM "users"
    WHERE lower("username") = v_key
       OR ("email" IS NOT NULL AND lower("email") = v_key)
    LIMIT 1
  LOOP
    v_found := true;
    v_store_id := COALESCE(NULLIF(trim(v_user."storeId"), ''), 'store-' || v_user."id");

    IF NOT COALESCE(v_user."active", true) THEN
      INSERT INTO "auditLogs" ("id", "timestamp", "storeId", "userId", "username", "userRole", "action", "category", "severity", "details")
      VALUES (
        'audit-' || encode(gen_random_bytes(8), 'hex'),
        v_now_iso, v_store_id, v_user."id", v_user."username", v_user."role",
        'LOGIN_BLOCKED_INACTIVE', 'auth', 'warning',
        'Intento de acceso con usuario desactivado (' || v_user."username" || ')'
      );
      RETURN jsonb_build_object('success', false, 'error', 'Este usuario ha sido desactivado');
    END IF;

    IF COALESCE(v_user."isDemo", false) AND v_user."trialExpiresAt" IS NOT NULL AND trim(v_user."trialExpiresAt") <> '' THEN
      IF now() > v_user."trialExpiresAt"::timestamptz THEN
        RETURN jsonb_build_object('success', false, 'error', 'El período de prueba ha vencido');
      END IF;
    END IF;

    IF v_user."password" IS NULL OR v_user."password" = '' THEN
      v_is_valid := false;
    ELSIF v_user."password" LIKE '$2a$%' OR v_user."password" LIKE '$2b$%' OR v_user."password" LIKE '$2y$%' THEN
      v_is_valid := (crypt(p_password, v_user."password") = v_user."password")
                 OR (crypt(trim(p_password), v_user."password") = v_user."password");
    ELSE
      v_is_valid := false;
    END IF;

    IF NOT v_is_valid THEN
      IF v_has_attempt THEN
        IF v_prev_first_failed IS NULL OR (now() - v_prev_first_failed) > interval '15 minutes' THEN
          v_new_count := 1;
        ELSE
          v_new_count := COALESCE(v_prev_failed_count, 0) + 1;
        END IF;
      ELSE
        v_new_count := 1;
      END IF;

      v_locked_until := CASE WHEN v_new_count >= 5 THEN now() + interval '5 minutes' ELSE NULL END;

      INSERT INTO "loginAttempts" ("usernameKey", "failedCount", "firstFailedAt", "lockedUntil", "updatedAt")
      VALUES (v_key, v_new_count, now(), v_locked_until, now())
      ON CONFLICT ("usernameKey") DO UPDATE
      SET "failedCount" = EXCLUDED."failedCount",
          "firstFailedAt" = CASE WHEN "loginAttempts"."firstFailedAt" IS NULL OR (now() - "loginAttempts"."firstFailedAt") > interval '15 minutes' THEN now() ELSE "loginAttempts"."firstFailedAt" END,
          "lockedUntil" = EXCLUDED."lockedUntil",
          "updatedAt" = now();

      INSERT INTO "auditLogs" ("id", "timestamp", "storeId", "userId", "username", "userRole", "action", "category", "severity", "details")
      VALUES (
        'audit-' || encode(gen_random_bytes(8), 'hex'),
        v_now_iso, v_store_id, v_user."id", v_user."username", v_user."role",
        CASE WHEN v_locked_until IS NOT NULL THEN 'LOGIN_LOCKED' ELSE 'LOGIN_FAILED' END,
        'auth',
        CASE WHEN v_locked_until IS NOT NULL THEN 'critical' ELSE 'warning' END,
        CASE WHEN v_locked_until IS NOT NULL
          THEN 'Bloqueo temporal (5 min) tras ' || v_new_count || ' intentos fallidos en @' || v_user."username"
          ELSE 'Contraseña incorrecta para @' || v_user."username" || ' (intento ' || v_new_count || '/5)'
        END
      );

      IF v_locked_until IS NOT NULL THEN
        RETURN jsonb_build_object(
          'success', false,
          'locked', true,
          'error', 'Demasiados intentos fallidos. Usuario bloqueado por 5 minutos.'
        );
      END IF;

      RETURN jsonb_build_object('success', false, 'error', 'Usuario o contraseña incorrectos');
    END IF;

    DELETE FROM "loginAttempts" WHERE "usernameKey" = v_key;
    DELETE FROM "userSessions" WHERE "expiresAt" <= now();

    v_raw_token := encode(gen_random_bytes(32), 'hex');
    v_token_hash := encode(digest(v_raw_token, 'sha256'), 'hex');
    v_expires_at := now() + interval '14 days';

    INSERT INTO "userSessions" (
      "id", "tokenHash", "userId", "storeId", "role", "createdAt", "lastSeenAt", "expiresAt", "revoked", "userAgent"
    ) VALUES (
      'sess-' || encode(gen_random_bytes(12), 'hex'),
      v_token_hash,
      v_user."id",
      v_store_id,
      v_user."role",
      now(),
      now(),
      v_expires_at,
      false,
      left(COALESCE(_extract_request_header('user-agent'), ''), 240)
    );

    UPDATE "users"
    SET "lastLogin" = v_now_iso
    WHERE "id" = v_user."id";

    INSERT INTO "auditLogs" ("id", "timestamp", "storeId", "userId", "username", "userRole", "action", "category", "severity", "details")
    VALUES (
      'audit-' || encode(gen_random_bytes(8), 'hex'),
      v_now_iso, v_store_id, v_user."id", v_user."username", v_user."role",
      'LOGIN_SUCCESS', 'auth', 'info',
      'Inicio de sesión verificado con token criptográfico en comercio ' || v_store_id
    );

    RETURN jsonb_build_object(
      'success', true,
      'token', v_raw_token,
      'expiresAt', to_char(v_expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'user', jsonb_build_object(
        'id', v_user."id",
        'storeId', v_store_id,
        'username', v_user."username",
        'name', v_user."name",
        'role', v_user."role",
        'active', v_user."active",
        'isDemo', v_user."isDemo",
        'trialExpiresAt', v_user."trialExpiresAt",
        'permissions', COALESCE(v_user."permissions", '[]'::jsonb)
      )
    );
  END LOOP;

  IF NOT v_found THEN
    INSERT INTO "loginAttempts" ("usernameKey", "failedCount", "firstFailedAt", "lockedUntil", "updatedAt")
    VALUES (
      v_key,
      1,
      now(),
      NULL,
      now()
    )
    ON CONFLICT ("usernameKey") DO UPDATE
    SET "failedCount" = CASE WHEN "loginAttempts"."firstFailedAt" IS NULL OR (now() - "loginAttempts"."firstFailedAt") > interval '15 minutes' THEN 1 ELSE "loginAttempts"."failedCount" + 1 END,
        "firstFailedAt" = CASE WHEN "loginAttempts"."firstFailedAt" IS NULL OR (now() - "loginAttempts"."firstFailedAt") > interval '15 minutes' THEN now() ELSE "loginAttempts"."firstFailedAt" END,
        "lockedUntil" = CASE WHEN (CASE WHEN "loginAttempts"."firstFailedAt" IS NULL OR (now() - "loginAttempts"."firstFailedAt") > interval '15 minutes' THEN 1 ELSE "loginAttempts"."failedCount" + 1 END) >= 5 THEN now() + interval '5 minutes' ELSE NULL END,
        "updatedAt" = now();

    INSERT INTO "auditLogs" ("id", "timestamp", "storeId", "userId", "username", "userRole", "action", "category", "severity", "details")
    VALUES (
      'audit-' || encode(gen_random_bytes(8), 'hex'),
      v_now_iso, 'system', NULL, v_key, 'unknown',
      'LOGIN_UNKNOWN_USER', 'auth', 'warning',
      'Intento de acceso con usuario inexistente: @' || v_key
    );

    RETURN jsonb_build_object('success', false, 'error', 'Usuario o contraseña incorrectos');
  END IF;

  RETURN jsonb_build_object('success', false, 'error', 'Error inesperado de autenticación');
END;
$$;

CREATE OR REPLACE FUNCTION validate_session()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_raw_token text;
  v_token_hash text;
  v_sess_rec record;
  v_has_sess boolean := false;
  v_sess_id text;
  v_sess_user_id text;
  v_sess_store_id text;
  v_sess_expires timestamptz;
  v_user_rec record;
  v_has_user boolean := false;
  v_u_id text;
  v_u_store_id text;
  v_u_username text;
  v_u_name text;
  v_u_role text;
  v_u_active boolean;
  v_u_is_demo boolean;
  v_u_trial_expires text;
  v_u_permissions jsonb;
  v_store_id text;
  v_new_expiry timestamptz;
BEGIN
  v_raw_token := _extract_request_header('x-session-token');
  IF v_raw_token IS NULL OR length(v_raw_token) < 32 THEN
    RETURN jsonb_build_object('valid', false, 'error', 'Sin token de sesión');
  END IF;

  v_token_hash := encode(digest(v_raw_token, 'sha256'), 'hex');

  FOR v_sess_rec IN
    SELECT *
    FROM "userSessions"
    WHERE "tokenHash" = v_token_hash
      AND "revoked" = false
      AND "expiresAt" > now()
    FOR UPDATE
  LOOP
    v_has_sess := true;
    v_sess_id := v_sess_rec."id";
    v_sess_user_id := v_sess_rec."userId";
    v_sess_store_id := v_sess_rec."storeId";
    v_sess_expires := v_sess_rec."expiresAt";
  END LOOP;

  IF NOT v_has_sess THEN
    RETURN jsonb_build_object('valid', false, 'error', 'Sesión inválida o expirada');
  END IF;

  FOR v_user_rec IN
    SELECT *
    FROM "users"
    WHERE "id" = v_sess_user_id
    LIMIT 1
  LOOP
    v_has_user := true;
    v_u_id := v_user_rec."id";
    v_u_store_id := v_user_rec."storeId";
    v_u_username := v_user_rec."username";
    v_u_name := v_user_rec."name";
    v_u_role := v_user_rec."role";
    v_u_active := v_user_rec."active";
    v_u_is_demo := v_user_rec."isDemo";
    v_u_trial_expires := v_user_rec."trialExpiresAt";
    v_u_permissions := COALESCE(v_user_rec."permissions", '[]'::jsonb);
  END LOOP;

  IF NOT v_has_user OR NOT COALESCE(v_u_active, true) THEN
    UPDATE "userSessions" SET "revoked" = true WHERE "id" = v_sess_id;
    RETURN jsonb_build_object('valid', false, 'error', 'Usuario desactivado o eliminado');
  END IF;

  IF COALESCE(v_u_is_demo, false) AND v_u_trial_expires IS NOT NULL AND trim(v_u_trial_expires) <> '' THEN
    IF now() > v_u_trial_expires::timestamptz THEN
      UPDATE "userSessions" SET "revoked" = true WHERE "id" = v_sess_id;
      RETURN jsonb_build_object('valid', false, 'error', 'El período de prueba ha vencido');
    END IF;
  END IF;

  v_new_expiry := CASE
    WHEN v_sess_expires < (now() + interval '7 days') THEN now() + interval '14 days'
    ELSE v_sess_expires
  END;

  UPDATE "userSessions"
  SET "lastSeenAt" = now(),
      "expiresAt" = v_new_expiry
  WHERE "id" = v_sess_id;

  v_store_id := COALESCE(NULLIF(trim(v_u_store_id), ''), v_sess_store_id, 'store-' || v_u_id);

  RETURN jsonb_build_object(
    'valid', true,
    'expiresAt', to_char(v_new_expiry AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'user', jsonb_build_object(
      'id', v_u_id,
      'storeId', v_store_id,
      'username', v_u_username,
      'name', v_u_name,
      'role', v_u_role,
      'active', v_u_active,
      'isDemo', v_u_is_demo,
      'trialExpiresAt', v_u_trial_expires,
      'permissions', v_u_permissions
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION logout_session()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_raw_token text;
  v_token_hash text;
  v_rec record;
  v_has_session boolean := false;
  v_sess_user_id text;
  v_sess_store_id text;
  v_sess_username text;
  v_sess_role text;
  v_now_iso text := to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
BEGIN
  v_raw_token := _extract_request_header('x-session-token');
  IF v_raw_token IS NULL OR length(v_raw_token) < 32 THEN
    RETURN jsonb_build_object('success', true);
  END IF;

  FOR v_rec IN SELECT * FROM current_app_session_row() LIMIT 1 LOOP
    v_has_session := true;
    v_sess_user_id := v_rec."userId";
    v_sess_store_id := v_rec."storeId";
    v_sess_username := v_rec."username";
    v_sess_role := v_rec."role";
  END LOOP;

  v_token_hash := encode(digest(v_raw_token, 'sha256'), 'hex');

  UPDATE "userSessions"
  SET "revoked" = true
  WHERE "tokenHash" = v_token_hash;

  IF v_has_session AND v_sess_user_id IS NOT NULL THEN
    INSERT INTO "auditLogs" ("id", "timestamp", "storeId", "userId", "username", "userRole", "action", "category", "severity", "details")
    VALUES (
      'audit-' || encode(gen_random_bytes(8), 'hex'),
      v_now_iso, v_sess_store_id, v_sess_user_id, v_sess_username, v_sess_role,
      'LOGOUT', 'auth', 'info',
      'Cierre de sesión y revocación de token'
    );
  END IF;

  RETURN jsonb_build_object('success', true);
END;
$$;

CREATE OR REPLACE FUNCTION save_user_secure(p_user jsonb)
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
  v_id text;
  v_user_exists boolean := false;
  v_existing_rec record;
  v_ex_store_id text;
  v_ex_role text;
  v_ex_password text;
  v_target_store_id text;
  v_username text;
  v_name text;
  v_role text;
  v_raw_password text;
  v_final_password text;
  v_active boolean;
  v_is_demo boolean;
  v_trial_expires text;
  v_trial_starts text;
  v_created_at text;
  v_permissions jsonb;
  v_email text;
BEGIN
  FOR v_sess_rec IN SELECT * FROM current_app_session_row() LIMIT 1 LOOP
    v_has_session := true;
    v_sess_role := v_sess_rec."role";
    v_sess_store_id := v_sess_rec."storeId";
  END LOOP;

  IF NOT v_has_session THEN
    RETURN jsonb_build_object('success', false, 'error', 'Sesión no autenticada');
  END IF;

  IF v_sess_role NOT IN ('superadmin', 'admin') THEN
    RETURN jsonb_build_object('success', false, 'error', 'No tenés permisos para crear o editar usuarios');
  END IF;

  v_id := NULLIF(trim(COALESCE(p_user->>'id', '')), '');
  IF v_id IS NULL THEN
    v_id := 'usr-' || encode(gen_random_bytes(8), 'hex');
  END IF;

  FOR v_existing_rec IN SELECT * FROM "users" WHERE "id" = v_id FOR UPDATE LOOP
    v_user_exists := true;
    v_ex_store_id := v_existing_rec."storeId";
    v_ex_role := v_existing_rec."role";
    v_ex_password := v_existing_rec."password";
  END LOOP;

  v_username := trim(COALESCE(p_user->>'username', ''));
  v_name := trim(COALESCE(p_user->>'name', ''));
  v_role := trim(COALESCE(p_user->>'role', 'cashier'));
  v_raw_password := COALESCE(p_user->>'password', '');
  v_active := COALESCE((p_user->>'active')::boolean, true);
  v_is_demo := COALESCE((p_user->>'isDemo')::boolean, false);
  v_trial_expires := NULLIF(trim(COALESCE(p_user->>'trialExpiresAt', '')), '');
  v_trial_starts := NULLIF(trim(COALESCE(p_user->>'trialStartsAt', '')), '');
  v_created_at := COALESCE(NULLIF(trim(COALESCE(p_user->>'createdAt', '')), ''), to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
  v_email := NULLIF(trim(COALESCE(p_user->>'email', '')), '');
  v_permissions := COALESCE(p_user->'permissions', '[]'::jsonb);

  IF v_username = '' OR length(v_username) < 2 THEN
    RETURN jsonb_build_object('success', false, 'error', 'El nombre de usuario es obligatorio (mínimo 2 caracteres)');
  END IF;

  IF v_name = '' THEN
    v_name := v_username;
  END IF;

  IF v_sess_role <> 'superadmin' THEN
    IF v_role = 'superadmin' THEN
      RETURN jsonb_build_object('success', false, 'error', 'Solo el administrador principal puede asignar el rol superadmin');
    END IF;
    v_target_store_id := v_sess_store_id;
    IF v_user_exists AND (v_ex_store_id IS DISTINCT FROM v_sess_store_id OR v_ex_role = 'superadmin') THEN
      RETURN jsonb_build_object('success', false, 'error', 'No tenés permisos para modificar usuarios de otro comercio');
    END IF;
    IF p_user->>'storeId' IS NOT NULL AND trim(p_user->>'storeId') <> '' AND trim(p_user->>'storeId') <> v_sess_store_id THEN
      RETURN jsonb_build_object('success', false, 'error', 'No tenés permisos para crear usuarios en otro comercio');
    END IF;
  ELSE
    v_target_store_id := COALESCE(NULLIF(trim(COALESCE(p_user->>'storeId', '')), ''), CASE WHEN v_user_exists THEN v_ex_store_id ELSE NULL END, v_sess_store_id);
  END IF;

  IF EXISTS (
    SELECT 1 FROM "users"
    WHERE lower("username") = lower(v_username)
      AND "id" <> v_id
  ) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Ya existe otro usuario con el nombre @' || v_username);
  END IF;

  IF NOT v_user_exists THEN
    IF v_raw_password = '' THEN
      RETURN jsonb_build_object('success', false, 'error', 'Debés definir una contraseña de al menos 6 caracteres');
    END IF;
    IF (v_raw_password LIKE '$2a$%' OR v_raw_password LIKE '$2b$%' OR v_raw_password LIKE '$2y$%') AND length(v_raw_password) = 60 THEN
      v_final_password := v_raw_password;
    ELSE
      IF length(v_raw_password) < 6 THEN
        RETURN jsonb_build_object('success', false, 'error', 'La contraseña debe tener al menos 6 caracteres');
      END IF;
      v_final_password := crypt(v_raw_password, gen_salt('bf', 10));
    END IF;
  ELSE
    IF v_raw_password = '' THEN
      v_final_password := v_ex_password;
    ELSIF (v_raw_password LIKE '$2a$%' OR v_raw_password LIKE '$2b$%' OR v_raw_password LIKE '$2y$%') AND length(v_raw_password) = 60 THEN
      v_final_password := v_raw_password;
    ELSE
      IF length(v_raw_password) < 6 THEN
        RETURN jsonb_build_object('success', false, 'error', 'La nueva contraseña debe tener al menos 6 caracteres');
      END IF;
      v_final_password := crypt(v_raw_password, gen_salt('bf', 10));
    END IF;
  END IF;

  INSERT INTO "users" (
    "id", "storeId", "username", "password", "name", "role", "active",
    "isDemo", "trialExpiresAt", "trialStartsAt", "createdAt", "email", "permissions"
  ) VALUES (
    v_id, v_target_store_id, v_username, v_final_password, v_name, v_role, v_active,
    v_is_demo, v_trial_expires, v_trial_starts, v_created_at, v_email, v_permissions
  )
  ON CONFLICT ("id") DO UPDATE
  SET "storeId" = EXCLUDED."storeId",
      "username" = EXCLUDED."username",
      "password" = EXCLUDED."password",
      "name" = EXCLUDED."name",
      "role" = EXCLUDED."role",
      "active" = EXCLUDED."active",
      "isDemo" = EXCLUDED."isDemo",
      "trialExpiresAt" = EXCLUDED."trialExpiresAt",
      "trialStartsAt" = COALESCE(EXCLUDED."trialStartsAt", "users"."trialStartsAt"),
      "email" = COALESCE(EXCLUDED."email", "users"."email"),
      "permissions" = EXCLUDED."permissions";

  IF NOT v_active THEN
    DELETE FROM "userSessions" WHERE "userId" = v_id;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'user', jsonb_build_object(
      'id', v_id,
      'storeId', v_target_store_id,
      'username', v_username,
      'name', v_name,
      'role', v_role,
      'active', v_active,
      'isDemo', v_is_demo,
      'trialExpiresAt', v_trial_expires,
      'createdAt', v_created_at,
      'permissions', v_permissions
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION delete_user_secure(p_user_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_sess_rec record;
  v_has_session boolean := false;
  v_sess_role text;
  v_sess_user_id text;
  v_sess_store_id text;
  v_target_rec record;
  v_has_target boolean := false;
  v_t_username text;
  v_t_role text;
  v_t_store_id text;
BEGIN
  FOR v_sess_rec IN SELECT * FROM current_app_session_row() LIMIT 1 LOOP
    v_has_session := true;
    v_sess_role := v_sess_rec."role";
    v_sess_user_id := v_sess_rec."userId";
    v_sess_store_id := v_sess_rec."storeId";
  END LOOP;

  IF NOT v_has_session THEN
    RETURN jsonb_build_object('success', false, 'error', 'Sesión no autenticada');
  END IF;

  IF v_sess_role NOT IN ('superadmin', 'admin') THEN
    RETURN jsonb_build_object('success', false, 'error', 'No tenés permisos para eliminar usuarios');
  END IF;

  IF p_user_id = v_sess_user_id THEN
    RETURN jsonb_build_object('success', false, 'error', 'No podés eliminar tu propio usuario activo');
  END IF;

  FOR v_target_rec IN SELECT * FROM "users" WHERE "id" = p_user_id FOR UPDATE LOOP
    v_has_target := true;
    v_t_username := v_target_rec."username";
    v_t_role := v_target_rec."role";
    v_t_store_id := v_target_rec."storeId";
  END LOOP;

  IF NOT v_has_target THEN
    RETURN jsonb_build_object('success', false, 'error', 'Usuario no encontrado');
  END IF;

  IF lower(v_t_username) = 'admin' OR v_t_role = 'superadmin' THEN
    IF v_sess_role <> 'superadmin' OR lower(v_t_username) = 'admin' THEN
      RETURN jsonb_build_object('success', false, 'error', 'El administrador principal no puede ser eliminado');
    END IF;
  END IF;

  IF v_sess_role <> 'superadmin' AND v_t_store_id IS DISTINCT FROM v_sess_store_id THEN
    RETURN jsonb_build_object('success', false, 'error', 'No tenés permisos para eliminar usuarios de otro comercio');
  END IF;

  DELETE FROM "userSessions" WHERE "userId" = p_user_id;
  DELETE FROM "users" WHERE "id" = p_user_id;

  RETURN jsonb_build_object('success', true);
END;
$$;

CREATE OR REPLACE FUNCTION save_store_secure(p_store jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_id text;
  v_name text;
BEGIN
  IF NOT is_app_superadmin() THEN
    RETURN jsonb_build_object('success', false, 'error', 'Solo el administrador principal puede crear o editar comercios');
  END IF;

  v_id := NULLIF(trim(COALESCE(p_store->>'id', '')), '');
  v_name := trim(COALESCE(p_store->>'name', ''));
  IF v_id IS NULL OR v_name = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'ID y nombre del comercio son obligatorios');
  END IF;

  INSERT INTO "stores" (
    "id", "name", "cuit", "businessType", "address", "phone", "email",
    "active", "isDemo", "trialExpiresAt", "status", "createdAt"
  ) VALUES (
    v_id,
    v_name,
    NULLIF(trim(COALESCE(p_store->>'cuit', '')), ''),
    NULLIF(trim(COALESCE(p_store->>'businessType', '')), ''),
    NULLIF(trim(COALESCE(p_store->>'address', '')), ''),
    NULLIF(trim(COALESCE(p_store->>'phone', '')), ''),
    NULLIF(trim(COALESCE(p_store->>'email', '')), ''),
    COALESCE((p_store->>'active')::boolean, true),
    COALESCE((p_store->>'isDemo')::boolean, false),
    NULLIF(trim(COALESCE(p_store->>'trialExpiresAt', '')), ''),
    COALESCE(NULLIF(trim(COALESCE(p_store->>'status', '')), ''), 'active'),
    COALESCE(NULLIF(trim(COALESCE(p_store->>'createdAt', '')), ''), to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
  )
  ON CONFLICT ("id") DO UPDATE
  SET "name" = EXCLUDED."name",
      "cuit" = EXCLUDED."cuit",
      "businessType" = EXCLUDED."businessType",
      "address" = EXCLUDED."address",
      "phone" = EXCLUDED."phone",
      "email" = EXCLUDED."email",
      "active" = EXCLUDED."active",
      "isDemo" = EXCLUDED."isDemo",
      "trialExpiresAt" = EXCLUDED."trialExpiresAt",
      "status" = EXCLUDED."status";

  RETURN jsonb_build_object('success', true, 'storeId', v_id);
END;
$$;

DROP FUNCTION IF EXISTS get_security_audit_logs(text, integer);

CREATE OR REPLACE FUNCTION get_security_audit_logs(
  p_requester_username text DEFAULT NULL,
  p_limit int DEFAULT 500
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
  v_sess_username text;
  v_logs jsonb;
  v_users jsonb;
  v_stores jsonb;
BEGIN
  FOR v_sess_rec IN SELECT * FROM current_app_session_row() LIMIT 1 LOOP
    v_has_session := true;
    v_sess_role := v_sess_rec."role";
    v_sess_username := v_sess_rec."username";
  END LOOP;

  IF NOT v_has_session OR v_sess_role <> 'superadmin' OR lower(v_sess_username) <> 'admin' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Acceso denegado: sesión de superadmin principal no verificada.');
  END IF;

  v_logs := COALESCE((
    SELECT jsonb_agg(row_to_json(t))
    FROM (
      SELECT * FROM "auditLogs"
      ORDER BY "timestamp" DESC
      LIMIT LEAST(GREATEST(p_limit, 1), 2000)
    ) t
  ), '[]'::jsonb);

  v_users := COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'id', u."id",
      'storeId', u."storeId",
      'username', u."username",
      'name', u."name",
      'role', u."role",
      'active', u."active",
      'createdAt', u."createdAt",
      'lastLogin', u."lastLogin",
      'permissions', COALESCE(u."permissions", '[]'::jsonb)
    ))
    FROM "users" u
  ), '[]'::jsonb);

  v_stores := COALESCE((
    SELECT jsonb_agg(row_to_json(s))
    FROM "stores" s
  ), '[]'::jsonb);

  RETURN jsonb_build_object(
    'success', true,
    'logs', v_logs,
    'users', v_users,
    'stores', v_stores
  );
END;
$$;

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
  v_prod_rec record;
  v_prod_found boolean := false;
  v_current_stock numeric;
  v_new_stock numeric;
  v_prod_name text;
  v_cc_amount numeric := 0;
  v_cash_amount numeric := 0;
  v_withdrawal_id text;
  v_remito_number text;
  v_cust_rec record;
  v_cust_found boolean := false;
  v_customer_balance numeric;
  v_customer_name text;
  v_reg_rec record;
  v_open_register_id text;
  v_new_movement jsonb;
BEGIN
  FOR v_sess_rec IN SELECT * FROM current_app_session_row() LIMIT 1 LOOP
    v_has_session := true;
    v_sess_role := v_sess_rec."role";
    v_sess_store_id := v_sess_rec."storeId";
  END LOOP;

  IF NOT v_has_session THEN
    RETURN jsonb_build_object('success', false, 'error', 'Sesión expirada o no autenticada. Vuelva a iniciar sesión.');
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

  v_sale_id := p_sale->>'id';
  IF v_sale_id IS NULL OR v_sale_id = '' THEN
    v_sale_id := 'sale-' || round(extract(epoch from now()) * 1000)::text;
  END IF;

  IF EXISTS (SELECT 1 FROM "sales" WHERE "id" = v_sale_id) THEN
    RETURN jsonb_build_object('success', true, 'saleId', v_sale_id, 'alreadyProcessed', true);
  END IF;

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
    COALESCE(p_sale->>'date', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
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

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_prod_id := v_item->>'productId';
    v_qty := (v_item->>'quantity')::numeric;

    v_prod_found := false;
    FOR v_prod_rec IN
      SELECT "stock", "name"
      FROM "products"
      WHERE "id" = v_prod_id AND "storeId" = v_store_id
      FOR UPDATE
    LOOP
      v_prod_found := true;
      v_current_stock := v_prod_rec."stock";
      v_prod_name := v_prod_rec."name";
    END LOOP;

    IF v_prod_found THEN
      v_new_stock := v_current_stock - v_qty;

      UPDATE "products"
      SET "stock" = v_new_stock,
          "updatedAt" = to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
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
        COALESCE(p_sale->>'date', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
        'Venta ' || COALESCE(p_sale->>'invoiceNumber', v_sale_id)
      );
    END IF;
  END LOOP;

  v_customer_id := p_sale->>'customerId';
  IF v_customer_id IS NOT NULL AND v_customer_id <> '' THEN
    IF p_sale->>'paymentMethod' = 'current_account' OR p_sale->>'invoiceType' = 'REMITO' THEN
      v_cc_amount := (p_sale->>'totalAmount')::numeric;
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

      IF v_cust_found THEN
        v_customer_balance := COALESCE(v_customer_balance, 0) + v_cc_amount;

        UPDATE "customers"
        SET "currentBalance" = v_customer_balance,
            "updatedAt" = to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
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
          COALESCE(p_sale->>'date', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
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
          COALESCE(p_sale->>'date', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
          'Venta a Cta Cte ' || COALESCE(p_sale->>'invoiceNumber', v_sale_id),
          v_sale_id
        )
        ON CONFLICT ("id") DO NOTHING;
      END IF;
    END IF;
  END IF;

  IF p_sale->>'paymentMethod' = 'cash' THEN
    v_cash_amount := (p_sale->>'totalAmount')::numeric;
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
        'description', 'Venta ' || COALESCE(p_sale->>'invoiceNumber', v_sale_id),
        'category', 'sale',
        'date', COALESCE(p_sale->>'date', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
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

DROP FUNCTION IF EXISTS annul_sale_transaction(text);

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
BEGIN
  FOR v_sess_rec IN SELECT * FROM current_app_session_row() LIMIT 1 LOOP
    v_has_session := true;
    v_sess_role := v_sess_rec."role";
    v_sess_store_id := v_sess_rec."storeId";
  END LOOP;

  IF NOT v_has_session THEN
    RETURN jsonb_build_object('success', false, 'error', 'Sesión expirada o no autenticada. Vuelva a iniciar sesión.');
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
      v_qty := (v_item->>'quantity')::numeric;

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

      IF v_prod_found THEN
        v_new_stock := v_current_stock + v_qty;

        UPDATE "products"
        SET "stock" = v_new_stock,
            "updatedAt" = to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
        WHERE "id" = v_prod_id AND "storeId" = v_sale_store_id;

        INSERT INTO "stockMovements" (
          "id", "storeId", "productId", "productName", "type",
          "quantity", "previousStock", "newStock", "date", "reason"
        ) VALUES (
          'sm-annul-' || p_sale_id || '-' || v_prod_id || '-' || floor(random() * 10000)::text,
          v_sale_store_id,
          v_prod_id,
          COALESCE(v_prod_name, v_item->>'productName', 'Producto'),
          'adjust',
          v_qty,
          v_current_stock,
          v_new_stock,
          to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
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
        v_customer_balance := COALESCE(v_customer_balance, 0) - v_cc_amount;

        UPDATE "customers"
        SET "currentBalance" = v_customer_balance,
            "updatedAt" = to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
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
          to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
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
        'date', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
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

DO $$
DECLARE
  v_pol record;
  v_tbl text;
  v_safe_user_cols text;
BEGIN
  FOR v_pol IN
    SELECT schemaname, tablename, policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename IN (
        'stores', 'storeInfo', 'users', 'products', 'suppliers',
        'priceIncreaseLogs', 'customers', 'customerTransactions',
        'withdrawals', 'sales', 'cheques', 'cashRegisters',
        'stockMovements', 'purchases', 'auditLogs',
        'userSessions', 'loginAttempts'
      )
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I.%I', v_pol.policyname, v_pol.schemaname, v_pol.tablename);
  END LOOP;

  FOREACH v_tbl IN ARRAY ARRAY[
    'storeInfo', 'products', 'suppliers', 'priceIncreaseLogs',
    'customers', 'customerTransactions', 'withdrawals', 'sales',
    'cheques', 'cashRegisters', 'stockMovements', 'purchases'
  ]
  LOOP
    IF to_regclass('public.' || quote_ident(v_tbl)) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', v_tbl);
      EXECUTE format(
        'CREATE POLICY %I ON %I FOR ALL USING ((SELECT is_app_superadmin()) OR ("storeId" = (SELECT current_app_store_id()) AND (SELECT current_app_store_id()) IS NOT NULL)) WITH CHECK ((SELECT is_app_superadmin()) OR ("storeId" = (SELECT current_app_store_id()) AND (SELECT current_app_store_id()) IS NOT NULL))',
        v_tbl || '_zero_trust_tenant_policy',
        v_tbl
      );
    END IF;
  END LOOP;

  IF to_regclass('public."stores"') IS NOT NULL THEN
    ALTER TABLE "stores" ENABLE ROW LEVEL SECURITY;
    CREATE POLICY "stores_zero_trust_select" ON "stores"
      FOR SELECT
      USING (
        (SELECT is_app_superadmin())
        OR ("id" = (SELECT current_app_store_id()) AND (SELECT current_app_store_id()) IS NOT NULL)
      );
    CREATE POLICY "stores_zero_trust_insert" ON "stores"
      FOR INSERT
      WITH CHECK ((SELECT is_app_superadmin()));
    CREATE POLICY "stores_zero_trust_update" ON "stores"
      FOR UPDATE
      USING ((SELECT is_app_superadmin()))
      WITH CHECK ((SELECT is_app_superadmin()));
    CREATE POLICY "stores_zero_trust_delete" ON "stores"
      FOR DELETE
      USING ((SELECT is_app_superadmin()));
  END IF;

  IF to_regclass('public."users"') IS NOT NULL THEN
    ALTER TABLE "users" ENABLE ROW LEVEL SECURITY;

    v_safe_user_cols := (
      SELECT string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position)
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'users'
        AND column_name <> 'password'
    );

    REVOKE ALL ON TABLE "users" FROM anon, authenticated, PUBLIC;
    IF v_safe_user_cols IS NOT NULL AND v_safe_user_cols <> '' THEN
      EXECUTE 'GRANT SELECT (' || v_safe_user_cols || ') ON TABLE "users" TO anon, authenticated';
    END IF;

    CREATE POLICY "users_zero_trust_select" ON "users"
      FOR SELECT
      USING (
        (SELECT is_app_superadmin())
        OR ("id" = (SELECT current_app_user_id()) AND (SELECT current_app_user_id()) IS NOT NULL)
        OR (
          (SELECT is_app_store_admin())
          AND "storeId" = (SELECT current_app_store_id())
          AND (SELECT current_app_store_id()) IS NOT NULL
          AND COALESCE("role", '') <> 'superadmin'
        )
      );
  END IF;

  IF to_regclass('public."auditLogs"') IS NOT NULL THEN
    ALTER TABLE "auditLogs" ENABLE ROW LEVEL SECURITY;
    CREATE POLICY "auditLogs_zero_trust_select" ON "auditLogs"
      FOR SELECT
      USING ((SELECT is_app_superadmin()));
    CREATE POLICY "auditLogs_zero_trust_insert" ON "auditLogs"
      FOR INSERT
      WITH CHECK (
        (SELECT current_app_user_id()) IS NOT NULL
        AND (
          (SELECT is_app_superadmin())
          OR ("storeId" = (SELECT current_app_store_id()) AND (SELECT current_app_store_id()) IS NOT NULL)
        )
      );
  END IF;
END $$;

GRANT EXECUTE ON FUNCTION authenticate_user(text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION validate_session() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION logout_session() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION save_user_secure(jsonb) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION delete_user_secure(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION save_store_secure(jsonb) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION get_security_audit_logs(text, integer) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION process_sale_transaction(jsonb, jsonb, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION annul_sale_transaction(text, text) TO anon, authenticated;
