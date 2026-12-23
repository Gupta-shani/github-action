-- Baseline: the functions of schema auth (every function sits here, before the tables that use them).
BEGIN;

SET check_function_bodies = false;

CREATE FUNCTION auth.on_user_status() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  UPDATE auth.sessions SET revoked_at = now(), revoked_reason = 'USER_' || NEW.status
   WHERE user_id = NEW.user_id AND revoked_at IS NULL;
  RETURN NULL;
END $$;

CREATE FUNCTION auth.session_assignment_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM master.role_assignments ra
                  WHERE ra.assignment_id = NEW.assignment_id AND ra.user_id = NEW.user_id AND ra.valid_during @> now()) THEN
    RAISE EXCEPTION 'assignment does not belong to the session user or is not currently valid';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION auth.on_user_status() FROM PUBLIC;

COMMIT;
