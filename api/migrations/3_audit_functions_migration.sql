-- Baseline: the functions of schema audit (every function sits here, before the tables that use them).
BEGIN;

SET check_function_bodies = false;

CREATE FUNCTION audit.block_mutation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('audit.rotating', true) = 'on' THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'audit tables are append-only (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
END $$;

CREATE FUNCTION audit.disable(p_schema text, p_table text) RETURNS void
    LANGUAGE plpgsql
    AS $$
BEGIN
  EXECUTE format('DROP TRIGGER IF EXISTS trg_audit ON %I.%I', p_schema, p_table);
  INSERT INTO audit.events (category, event_type, outcome, detail)
  VALUES ('SYSTEM', 'AUDIT_DISABLED', 'SUCCESS', jsonb_build_object('table', p_schema || '.' || p_table, 'db_user', session_user));
END $$;

CREATE FUNCTION audit.enable(p_schema text, p_table text, p_pk text DEFAULT 'id'::text, p_excluded text[] DEFAULT '{}'::text[]) RETURNS void
    LANGUAGE plpgsql
    AS $$
DECLARE v_rel regclass := format('%I.%I', p_schema, p_table)::regclass;
BEGIN
  EXECUTE format('DROP TRIGGER IF EXISTS trg_audit ON %s', v_rel);
  EXECUTE format('CREATE TRIGGER trg_audit AFTER INSERT OR UPDATE OR DELETE ON %s FOR EACH ROW EXECUTE FUNCTION audit.row_change(%L, %L)',
                 v_rel, p_pk, array_to_string(p_excluded, ','));
END $$;

CREATE FUNCTION audit.log_event(p_category text, p_event_type text, p_outcome text, p_resource_id bigint DEFAULT NULL::bigint, p_mapping_id bigint DEFAULT NULL::bigint, p_detail jsonb DEFAULT '{}'::jsonb, p_ip inet DEFAULT NULL::inet, p_user_id bigint DEFAULT NULL::bigint, p_session_id uuid DEFAULT NULL::uuid, p_request_id uuid DEFAULT NULL::uuid, p_user_agent text DEFAULT NULL::text, p_forwarded_for text DEFAULT NULL::text) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  INSERT INTO audit.events (request_id, session_id, user_id, category, event_type, outcome, resource_id,
                            resource_action_mapping_id, ip_address, user_agent, forwarded_for, detail, screen_name)
  VALUES (COALESCE(master.ctx_field(2)::uuid, p_request_id), COALESCE(master.ctx_field(3)::uuid, p_session_id),
          COALESCE(master.current_user_id(), p_user_id), p_category, p_event_type, p_outcome, p_resource_id, p_mapping_id,
          p_ip, left(p_user_agent, 512), left(p_forwarded_for, 512), p_detail,
          left(NULLIF(current_setting('audit.screen', true), ''), 200));
$$;

CREATE FUNCTION audit.rotate(p_log text, p_before timestamp with time zone, p_rows bigint, p_file text, p_sha256 text) RETURNS void
    LANGUAGE plpgsql
    AS $_$
DECLARE v_deleted bigint;
BEGIN
  IF p_log NOT IN ('events','change_log') THEN RAISE EXCEPTION 'bad log'; END IF;
  PERFORM set_config('audit.rotating', 'on', true);
  EXECUTE format('DELETE FROM audit.%I WHERE occurred_at < $1', p_log) USING p_before;
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  PERFORM set_config('audit.rotating', '', true);
  IF v_deleted <> p_rows THEN
    RAISE EXCEPTION 'rotation of % stopped: % rows to delete, % archived', p_log, v_deleted, p_rows;
  END IF;
  INSERT INTO audit.events (category, event_type, outcome, detail)
  VALUES ('SYSTEM', 'AUDIT_ROTATED', 'SUCCESS', jsonb_build_object('log', p_log, 'before', p_before, 'rows', p_rows,
          'file', p_file, 'sha256', p_sha256, 'db_user', session_user));
END $_$;

CREATE FUNCTION audit.row_change() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE v_pk text[] := string_to_array(TG_ARGV[0], ','); v_ex text[] := string_to_array(COALESCE(TG_ARGV[1], ''), ',');
        v_row jsonb; v_old jsonb; v_new jsonb; v_chg text[]; v_pkval text; v_ctx bigint := master.current_user_id();
        v_rid uuid := COALESCE(master.ctx_field(2)::uuid, NULLIF(current_setting('audit.request_id', true), '')::uuid);
        v_job text := NULLIF(current_setting('audit.job', true), '');
BEGIN
  IF TG_OP = 'INSERT' THEN v_row := to_jsonb(NEW); v_new := v_row - v_ex;
  ELSIF TG_OP = 'UPDATE' THEN v_row := to_jsonb(NEW); v_old := to_jsonb(OLD) - v_ex; v_new := v_row - v_ex;
  ELSE v_row := to_jsonb(OLD); v_old := v_row - v_ex; END IF;
  SELECT string_agg(COALESCE(v_row ->> k, ''), '|' ORDER BY ord) INTO v_pkval FROM unnest(v_pk) WITH ORDINALITY AS t(k, ord);
  IF TG_OP = 'UPDATE' THEN
    SELECT array_agg(n.key) INTO v_chg FROM jsonb_each(v_new) n WHERE v_old -> n.key IS DISTINCT FROM n.value;
    IF v_chg IS NULL THEN RETURN NULL; END IF;
    SELECT jsonb_object_agg(k, v_old -> k), jsonb_object_agg(k, v_new -> k) INTO v_old, v_new FROM unnest(v_chg) AS k;
  END IF;
  INSERT INTO audit.change_log (request_id, user_id, session_id, source, screen_name, schema_name, table_name, pk_value,
                                operation, changed_columns, old_data, new_data)
  VALUES (v_rid, COALESCE(v_ctx, NULLIF(current_setting('audit.user_id', true), '')::bigint), master.ctx_field(3)::uuid,
          CASE WHEN v_ctx IS NOT NULL THEN 'APP' WHEN v_rid IS NOT NULL THEN 'AUTH_SVC' WHEN v_job IS NOT NULL THEN 'JOB' ELSE 'DB' END,
          NULLIF(current_setting('audit.screen', true), ''),
          TG_TABLE_SCHEMA, TG_TABLE_NAME, v_pkval, left(TG_OP, 1), v_chg, v_old, v_new);
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION audit.block_mutation() FROM PUBLIC;

REVOKE ALL ON FUNCTION audit.disable(p_schema text, p_table text) FROM PUBLIC;

REVOKE ALL ON FUNCTION audit.enable(p_schema text, p_table text, p_pk text, p_excluded text[]) FROM PUBLIC;

REVOKE ALL ON FUNCTION audit.log_event(p_category text, p_event_type text, p_outcome text, p_resource_id bigint, p_mapping_id bigint, p_detail jsonb, p_ip inet, p_user_id bigint, p_session_id uuid, p_request_id uuid, p_user_agent text, p_forwarded_for text) FROM PUBLIC;
GRANT ALL ON FUNCTION audit.log_event(p_category text, p_event_type text, p_outcome text, p_resource_id bigint, p_mapping_id bigint, p_detail jsonb, p_ip inet, p_user_id bigint, p_session_id uuid, p_request_id uuid, p_user_agent text, p_forwarded_for text) TO portal_app;
GRANT ALL ON FUNCTION audit.log_event(p_category text, p_event_type text, p_outcome text, p_resource_id bigint, p_mapping_id bigint, p_detail jsonb, p_ip inet, p_user_id bigint, p_session_id uuid, p_request_id uuid, p_user_agent text, p_forwarded_for text) TO portal_auth_svc;

REVOKE ALL ON FUNCTION audit.rotate(p_log text, p_before timestamp with time zone, p_rows bigint, p_file text, p_sha256 text) FROM PUBLIC;

REVOKE ALL ON FUNCTION audit.row_change() FROM PUBLIC;

COMMIT;
