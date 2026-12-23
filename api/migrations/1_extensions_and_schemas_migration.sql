-- Baseline: PostgreSQL extensions, schemas and default rights. The database starts here; later files add to it.
BEGIN;

-- The database roles (their logins and passwords are set outside the migrations: db:migrate -- --create does it).
-- A role that exists is left alone. Separation of duties at database level.
DO $$ DECLARE r text; BEGIN
  FOREACH r IN ARRAY ARRAY['portal_auth_svc',     -- authentication service only (credentials, sessions)
                           'portal_app',          -- business API (never sees credentials)
                           'portal_tiles',        -- tile server (reads the layer tables only)
                           'portal_authz_admin',  -- kept for compatibility; holds no rights
                           'portal_auditor']      -- kept for compatibility; holds no rights
  LOOP IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
         EXECUTE format('CREATE ROLE %I NOLOGIN', r); END IF; END LOOP;
END $$;

CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA public;
CREATE EXTENSION IF NOT EXISTS citext WITH SCHEMA public;
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA public;
CREATE EXTENSION IF NOT EXISTS postgis WITH SCHEMA public;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;   -- definer functions use search_path incl. public

CREATE SCHEMA audit;
CREATE SCHEMA auth;
CREATE SCHEMA gis;
CREATE SCHEMA gis_stage;
CREATE SCHEMA master;
CREATE SCHEMA survey;
GRANT USAGE ON SCHEMA audit TO portal_app;
GRANT USAGE ON SCHEMA audit TO portal_auth_svc;
GRANT USAGE ON SCHEMA auth TO portal_app;
GRANT USAGE ON SCHEMA auth TO portal_auth_svc;
GRANT USAGE ON SCHEMA gis TO portal_app;
GRANT USAGE ON SCHEMA gis TO portal_tiles;
GRANT USAGE ON SCHEMA gis TO portal_auth_svc;
GRANT USAGE ON SCHEMA gis_stage TO portal_app;
GRANT USAGE ON SCHEMA master TO portal_app;
GRANT USAGE ON SCHEMA master TO portal_auth_svc;
GRANT USAGE ON SCHEMA survey TO portal_app;
GRANT USAGE ON SCHEMA survey TO portal_auth_svc;
ALTER DEFAULT PRIVILEGES REVOKE ALL ON FUNCTIONS FROM PUBLIC;

COMMIT;
