-- Baseline: the functions of schema master (every function sits here, before the tables that use them).
BEGIN;

SET check_function_bodies = false;

CREATE FUNCTION master.admin_covers_node(p_node_cd integer) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT EXISTS (SELECT 1 FROM master.session_places() p WHERE master.node_under(p_node_cd, p.node_cd, p.node_level));
$$;

CREATE FUNCTION master.admin_covers_user(p_user_id bigint) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT NOT EXISTS (SELECT 1 FROM master.data_assignment t
                      WHERE t.user_id = p_user_id AND t.status = 'ACTIVE'
                        AND t.valid_from <= now() AND t.valid_upto > now()
                        AND NOT master.admin_covers_node(t.node_cd));
$$;

CREATE FUNCTION master.admin_is_global() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT EXISTS (SELECT 1 FROM master.session_places() p WHERE p.node_level = 1);
$$;

CREATE FUNCTION master.authorize(p_mapping_code text, p_node_cd integer, p_resource jsonb DEFAULT '{}'::jsonb, p_env jsonb DEFAULT '{}'::jsonb, OUT allowed boolean, OUT reason text, OUT policy_code text, OUT obligations jsonb) RETURNS record
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE v_me bigint := master.current_user_id(); v_sid uuid := master.current_session_id();
        v_map bigint; v_roles bigint[]; a jsonb; pol record; r boolean;
BEGIN
  allowed := false; obligations := '{}'::jsonb;
  IF v_me IS NULL OR v_sid IS NULL THEN reason := 'NO_CONTEXT'; RETURN; END IF;
  IF NOT master.rbac_allows(p_mapping_code, p_node_cd) THEN reason := 'RBAC'; RETURN; END IF;
  -- Policy administration is decided by the role alone: a policy must never lock out the people who can switch it off.
  IF p_mapping_code LIKE 'policy\_admin.%' THEN allowed := true; reason := 'OK'; RETURN; END IF;

  SELECT m.resource_action_mapping_id INTO v_map FROM master.resource_action_mapping m WHERE m.mapping_code = p_mapping_code;

  FOR pol IN
    SELECT p.policy_code, p.effect, p.role_id, p.node_cd, pv.condition, pv.obligations
      FROM master.policies p
      JOIN master.policy_versions pv ON pv.version_id = p.current_version_id AND pv.status = 'ACTIVE'
     WHERE (p.resource_action_mapping_id IS NULL OR p.resource_action_mapping_id = v_map)
       AND (p.target_user_id IS NULL OR p.target_user_id = v_me)
     ORDER BY p.policy_id
  LOOP
    IF a IS NULL THEN   -- built once, and only when at least one policy may apply
      SELECT array_agg(DISTINCT ra.role_id), jsonb_agg(DISTINCT ro.role_code) INTO v_roles, a
        FROM auth.sessions se
        JOIN master.role_assignments ra ON ra.assignment_id = se.assignment_id AND ra.valid_during @> now()
        JOIN master.roles ro ON ro.role_id = ra.role_id AND ro.is_active
       WHERE se.session_id = v_sid;
      SELECT jsonb_build_object('subject.role_code', COALESCE(a, '[]'::jsonb), 'subject.user_id', u.user_id,
                                'subject.designation', u.designation, 'subject.status', u.status,
                                'env.hour_of_day', extract(hour FROM now() AT TIME ZONE 'Asia/Kolkata')::int,
                                'env.trusted_network', COALESCE((p_env ->> 'trusted_network')::boolean, false))
             || COALESCE(master.node_attrs(p_node_cd), '{}'::jsonb)
             || COALESCE((SELECT jsonb_object_agg('resource.' || e.key, e.value) FROM jsonb_each(p_resource) e), '{}'::jsonb)
        INTO a FROM auth.users u WHERE u.user_id = v_me;
    END IF;
    CONTINUE WHEN pol.role_id IS NOT NULL AND NOT (pol.role_id = ANY (COALESCE(v_roles, '{}')));
    -- A policy limited to a place applies only to decisions about that place or below (not to ones that name no place).
    CONTINUE WHEN pol.node_cd IS NOT NULL AND (p_node_cd IS NULL OR NOT master.proj_hier_is_in_subtree(pol.node_cd, p_node_cd));

    r := master.cond_eval(pol.condition, a);
    IF (pol.effect = 'DENY' AND r IS NOT FALSE) OR (pol.effect = 'REQUIRE' AND r IS NOT TRUE) THEN
      allowed := false; reason := 'POLICY'; policy_code := pol.policy_code; obligations := '{}'::jsonb;
      RETURN;
    END IF;
    -- The strictest of every policy that applies: hidden columns add up, the smallest row limit wins.
    obligations := obligations || pol.obligations
      || CASE WHEN obligations ? 'mask_columns' AND pol.obligations ? 'mask_columns'
              THEN jsonb_build_object('mask_columns', (SELECT jsonb_agg(DISTINCT c) FROM (
                     SELECT jsonb_array_elements(obligations -> 'mask_columns') UNION
                     SELECT jsonb_array_elements(pol.obligations -> 'mask_columns')) x(c)))
              ELSE '{}'::jsonb END
      || CASE WHEN obligations ? 'max_rows' AND pol.obligations ? 'max_rows'
              THEN jsonb_build_object('max_rows', least((obligations ->> 'max_rows')::numeric, (pol.obligations ->> 'max_rows')::numeric))
              ELSE '{}'::jsonb END;
  END LOOP;

  allowed := true; reason := 'OK';
END $$;

CREATE FUNCTION master.begin_request(p_session uuid, p_request uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE s auth.sessions; v_body text; v_exp bigint := extract(epoch FROM now())::bigint + 3600;
BEGIN
  SELECT se.* INTO s FROM auth.sessions se JOIN auth.users u ON u.user_id = se.user_id
   WHERE se.session_id = p_session AND se.revoked_at IS NULL
     AND now() < se.idle_expires_at AND now() < se.absolute_expires_at AND u.status = 'ACTIVE';
  IF NOT FOUND THEN RAISE EXCEPTION 'invalid session' USING ERRCODE = '28000'; END IF;
  IF s.last_seen_at < now() - interval '1 minute' THEN
    UPDATE auth.sessions SET last_seen_at = now(),
           idle_expires_at = greatest(idle_expires_at, least(now() + interval '15 minutes', absolute_expires_at))
     WHERE session_id = p_session;
  END IF;
  v_body := format('%s|%s|%s|%s', s.user_id, p_request, p_session, v_exp);
  PERFORM set_config('app.ctx', v_body || '|' ||
      encode(hmac(convert_to(v_body, 'UTF8'), (SELECT key FROM master.ctx_secret), 'sha256'), 'hex'), true);
END $$;

CREATE FUNCTION master.check_data_visibility(p_user_id bigint, p_resource_node_cd integer) RETURNS boolean
    LANGUAGE sql STABLE
    AS $$
    SELECT EXISTS (
        SELECT 1 FROM master.data_assignment da
         WHERE da.user_id = p_user_id AND da.status = 'ACTIVE'
           AND da.valid_from <= now() AND da.valid_upto > now()
           AND master.proj_hier_is_in_subtree(da.node_cd, p_resource_node_cd)
    );
$$;

CREATE FUNCTION master.check_data_visibility_ctx(p_resource_node_cd integer) RETURNS boolean
    LANGUAGE sql STABLE
    AS $$
    SELECT EXISTS (SELECT 1 FROM master.data_assignment da
                    WHERE da.user_id = master.current_user_id() AND da.status = 'ACTIVE'
                      AND da.valid_from <= now() AND da.valid_upto > now()
                      AND master.node_under(p_resource_node_cd, da.node_cd, da.node_level))
$$;

CREATE FUNCTION master.cond_eval(c jsonb, a jsonb) RETURNS boolean
    LANGUAGE plpgsql STABLE
    AS $$
DECLARE child jsonb; r boolean; acc boolean; l jsonb; v jsonb; lt text; vt text; ls text; vs text;
BEGIN
  IF c ? 'all' THEN
    acc := true;
    FOR child IN SELECT jsonb_array_elements(c -> 'all') LOOP
      r := master.cond_eval(child, a);
      IF r IS FALSE THEN RETURN false; END IF;
      IF r IS NULL THEN acc := NULL; END IF;
    END LOOP;
    RETURN acc;
  ELSIF c ? 'any' THEN
    acc := false;
    FOR child IN SELECT jsonb_array_elements(c -> 'any') LOOP
      r := master.cond_eval(child, a);
      IF r IS TRUE THEN RETURN true; END IF;
      IF r IS NULL THEN acc := NULL; END IF;
    END LOOP;
    RETURN acc;
  ELSIF c ? 'not' THEN
    RETURN NOT master.cond_eval(c -> 'not', a);
  END IF;

  l := a -> (c ->> 'attr');
  v := CASE WHEN c ? 'ref' THEN a -> (c ->> 'ref') ELSE c -> 'value' END;
  lt := jsonb_typeof(l); vt := jsonb_typeof(v);
  IF l IS NULL OR v IS NULL OR lt = 'null' OR vt = 'null' THEN RETURN NULL; END IF;
  ls := l #>> '{}'; vs := v #>> '{}';

  CASE c ->> 'op'
    WHEN 'eq'  THEN RETURN CASE WHEN lt = 'array' THEN l @> jsonb_build_array(v) ELSE l = v END;
    WHEN 'ne'  THEN RETURN NOT CASE WHEN lt = 'array' THEN l @> jsonb_build_array(v) ELSE l = v END;
    WHEN 'in'  THEN
      IF vt <> 'array' THEN RETURN NULL; END IF;
      RETURN CASE WHEN lt = 'array' THEN EXISTS (SELECT 1 FROM jsonb_array_elements(l) e WHERE v @> jsonb_build_array(e.value))
                  ELSE v @> jsonb_build_array(l) END;
    WHEN 'nin' THEN
      IF vt <> 'array' THEN RETURN NULL; END IF;
      RETURN NOT CASE WHEN lt = 'array' THEN EXISTS (SELECT 1 FROM jsonb_array_elements(l) e WHERE v @> jsonb_build_array(e.value))
                      ELSE v @> jsonb_build_array(l) END;
    WHEN 'contains' THEN
      RETURN CASE WHEN lt = 'array' THEN l @> jsonb_build_array(v)
                  WHEN lt = 'string' AND vt = 'string' THEN position(vs IN ls) > 0 END;
    WHEN 'within_scope' THEN
      IF lt <> 'number' OR vt <> 'number' THEN RETURN NULL; END IF;
      RETURN master.proj_hier_is_in_subtree(vs::integer, ls::integer);
    ELSE   -- gt, gte, lt, lte: numbers compare as numbers, strings as strings, anything else is unknown
      IF lt = 'number' AND vt = 'number' THEN
        RETURN CASE c ->> 'op' WHEN 'gt' THEN ls::numeric > vs::numeric WHEN 'gte' THEN ls::numeric >= vs::numeric
                               WHEN 'lt' THEN ls::numeric < vs::numeric WHEN 'lte' THEN ls::numeric <= vs::numeric END;
      ELSIF lt = 'string' AND vt = 'string' THEN
        RETURN CASE c ->> 'op' WHEN 'gt' THEN ls > vs WHEN 'gte' THEN ls >= vs WHEN 'lt' THEN ls < vs WHEN 'lte' THEN ls <= vs END;
      END IF;
      RETURN NULL;
  END CASE;
END $$;

CREATE FUNCTION master.condition_is_valid(c jsonb, depth integer DEFAULT 0) RETURNS boolean
    LANGUAGE plpgsql IMMUTABLE
    AS $_$
DECLARE k text; child jsonb;
BEGIN
  IF depth > 6 OR jsonb_typeof(c) IS DISTINCT FROM 'object' THEN RETURN false; END IF;
  IF c ? 'all' OR c ? 'any' THEN
    k := CASE WHEN c ? 'all' THEN 'all' ELSE 'any' END;
    IF (SELECT count(*) FROM jsonb_object_keys(c)) <> 1 OR jsonb_typeof(c -> k) <> 'array'
       OR jsonb_array_length(c -> k) NOT BETWEEN 1 AND 20 THEN RETURN false; END IF;
    FOR child IN SELECT jsonb_array_elements(c -> k) LOOP
      IF NOT master.condition_is_valid(child, depth + 1) THEN RETURN false; END IF;
    END LOOP;
    RETURN true;
  ELSIF c ? 'not' THEN
    RETURN (SELECT count(*) FROM jsonb_object_keys(c)) = 1 AND master.condition_is_valid(c -> 'not', depth + 1);
  END IF;
  RETURN (c ? 'attr') AND (c ? 'op') AND ((c ? 'value') <> (c ? 'ref'))
     AND (c ->> 'op') IN ('eq','ne','in','nin','gt','gte','lt','lte','contains','within_scope')
     AND (c ->> 'attr') ~ '^(subject|node|resource|env)\.[a-z][a-z0-9_]{0,48}$'
     AND (NOT (c ? 'ref') OR (c ->> 'ref') ~ '^(subject|node|resource|env)\.[a-z][a-z0-9_]{0,48}$')
     AND (SELECT count(*) FROM jsonb_object_keys(c) AS ok(kk) WHERE kk NOT IN ('attr','op','value','ref')) = 0;
END $_$;

CREATE FUNCTION master.ctx_field(p_idx integer) RETURNS text
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $_$
DECLARE v text := current_setting('app.ctx', true); v_sig text; v_body text;
BEGIN
  IF v IS NULL OR v = '' THEN RETURN NULL; END IF;
  v_sig  := substring(v FROM '[^|]*$');
  v_body := left(v, length(v) - length(v_sig) - 1);
  IF encode(hmac(convert_to(v_body, 'UTF8'), (SELECT key FROM master.ctx_secret), 'sha256'), 'hex') <> v_sig THEN RETURN NULL; END IF;
  IF split_part(v_body, '|', 4)::bigint < extract(epoch FROM now())::bigint THEN RETURN NULL; END IF;
  RETURN NULLIF(split_part(v_body, '|', p_idx), '');
END $_$;

CREATE FUNCTION master.current_session_id() RETURNS uuid
    LANGUAGE sql STABLE
    AS $$ SELECT master.ctx_field(3)::uuid $$;

CREATE FUNCTION master.current_user_id() RETURNS bigint
    LANGUAGE sql STABLE
    AS $$ SELECT master.ctx_field(1)::bigint $$;

CREATE FUNCTION master.fn_close_previous_data_assignment_version() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    UPDATE master.data_assignment
    SET effective_to = NEW.effective_from, is_current = FALSE
    WHERE assignment_bk = NEW.assignment_bk AND is_current = TRUE AND id <> NEW.id;
    RETURN NEW;
END;
$$;

CREATE FUNCTION master.fn_validate_data_assignment_node() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
    IF NEW.node_cd < 0 THEN
        IF NEW.status = 'ACTIVE' AND NOT EXISTS (SELECT 1 FROM gis.villages v WHERE v.place_cd = NEW.node_cd AND v.status = 'ACTIVE') THEN
            RAISE EXCEPTION 'node_cd % is not an active village', NEW.node_cd USING ERRCODE = '23503';
        END IF;
        NEW.node_level := 3;
        RETURN NEW;
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM master.proj_hier
         WHERE lvl1_cd = NEW.node_cd OR lvl2_cd = NEW.node_cd OR lvl3_cd = NEW.node_cd
            OR lvl4_cd = NEW.node_cd OR lvl5_cd = NEW.node_cd OR lvl6_cd = NEW.node_cd
            OR lvl7_cd = NEW.node_cd OR leaf_cd = NEW.node_cd
    ) THEN
        RAISE EXCEPTION 'node_cd % does not exist anywhere in proj_hier', NEW.node_cd;
    END IF;
    RETURN NEW;
END $$;

CREATE FUNCTION master.node_attrs(p_node_cd integer) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT jsonb_build_object('node.module_cd', h.module_cd, 'node.fin_year', h.fin_year, 'node.status', h.status,
           'node.node_type', CASE p_node_cd WHEN h.lvl1_cd THEN h.lvl1_node_type WHEN h.lvl2_cd THEN h.lvl2_node_type
                                            WHEN h.lvl3_cd THEN h.lvl3_node_type WHEN h.lvl4_cd THEN h.lvl4_node_type
                                            WHEN h.lvl5_cd THEN h.lvl5_node_type WHEN h.lvl6_cd THEN h.lvl6_node_type
                                            WHEN h.lvl7_cd THEN h.lvl7_node_type ELSE h.leaf_node_type END)
    FROM master.proj_hier h
   WHERE p_node_cd IN (h.lvl1_cd, h.lvl2_cd, h.lvl3_cd, h.lvl4_cd, h.lvl5_cd, h.lvl6_cd, h.lvl7_cd, h.leaf_cd)
   ORDER BY h.id LIMIT 1
$$;

CREATE FUNCTION master.node_under(p_node integer, p_anc_cd integer, p_anc_level smallint) RETURNS boolean
    LANGUAGE plpgsql STABLE
    SET plan_cache_mode TO 'force_custom_plan'
    AS $$
BEGIN
  IF p_node = p_anc_cd THEN RETURN TRUE; END IF;      -- the anchor itself
  IF p_node < 0 THEN                                  -- a village: only the authority is above it
    RETURN p_anc_level = 1 AND EXISTS (SELECT 1 FROM master.proj_hier h WHERE h.lvl1_cd = p_anc_cd);
  END IF;
  RETURN EXISTS (SELECT 1 FROM master.proj_hier h WHERE h.lvl1_cd = p_node AND p_anc_level <= 1 AND (CASE p_anc_level WHEN 1 THEN h.lvl1_cd WHEN 2 THEN h.lvl2_cd WHEN 3 THEN h.lvl3_cd WHEN 4 THEN h.lvl4_cd WHEN 5 THEN h.lvl5_cd WHEN 6 THEN h.lvl6_cd WHEN 7 THEN h.lvl7_cd WHEN 8 THEN h.leaf_cd END) = p_anc_cd)
      OR EXISTS (SELECT 1 FROM master.proj_hier h WHERE h.lvl2_cd = p_node AND p_anc_level <= 2 AND (CASE p_anc_level WHEN 1 THEN h.lvl1_cd WHEN 2 THEN h.lvl2_cd WHEN 3 THEN h.lvl3_cd WHEN 4 THEN h.lvl4_cd WHEN 5 THEN h.lvl5_cd WHEN 6 THEN h.lvl6_cd WHEN 7 THEN h.lvl7_cd WHEN 8 THEN h.leaf_cd END) = p_anc_cd)
      OR EXISTS (SELECT 1 FROM master.proj_hier h WHERE h.lvl3_cd = p_node AND p_anc_level <= 3 AND (CASE p_anc_level WHEN 1 THEN h.lvl1_cd WHEN 2 THEN h.lvl2_cd WHEN 3 THEN h.lvl3_cd WHEN 4 THEN h.lvl4_cd WHEN 5 THEN h.lvl5_cd WHEN 6 THEN h.lvl6_cd WHEN 7 THEN h.lvl7_cd WHEN 8 THEN h.leaf_cd END) = p_anc_cd)
      OR EXISTS (SELECT 1 FROM master.proj_hier h WHERE h.lvl4_cd = p_node AND p_anc_level <= 4 AND (CASE p_anc_level WHEN 1 THEN h.lvl1_cd WHEN 2 THEN h.lvl2_cd WHEN 3 THEN h.lvl3_cd WHEN 4 THEN h.lvl4_cd WHEN 5 THEN h.lvl5_cd WHEN 6 THEN h.lvl6_cd WHEN 7 THEN h.lvl7_cd WHEN 8 THEN h.leaf_cd END) = p_anc_cd)
      OR EXISTS (SELECT 1 FROM master.proj_hier h WHERE h.lvl5_cd = p_node AND p_anc_level <= 5 AND (CASE p_anc_level WHEN 1 THEN h.lvl1_cd WHEN 2 THEN h.lvl2_cd WHEN 3 THEN h.lvl3_cd WHEN 4 THEN h.lvl4_cd WHEN 5 THEN h.lvl5_cd WHEN 6 THEN h.lvl6_cd WHEN 7 THEN h.lvl7_cd WHEN 8 THEN h.leaf_cd END) = p_anc_cd)
      OR EXISTS (SELECT 1 FROM master.proj_hier h WHERE h.lvl6_cd = p_node AND p_anc_level <= 6 AND (CASE p_anc_level WHEN 1 THEN h.lvl1_cd WHEN 2 THEN h.lvl2_cd WHEN 3 THEN h.lvl3_cd WHEN 4 THEN h.lvl4_cd WHEN 5 THEN h.lvl5_cd WHEN 6 THEN h.lvl6_cd WHEN 7 THEN h.lvl7_cd WHEN 8 THEN h.leaf_cd END) = p_anc_cd)
      OR EXISTS (SELECT 1 FROM master.proj_hier h WHERE h.lvl7_cd = p_node AND p_anc_level <= 7 AND (CASE p_anc_level WHEN 1 THEN h.lvl1_cd WHEN 2 THEN h.lvl2_cd WHEN 3 THEN h.lvl3_cd WHEN 4 THEN h.lvl4_cd WHEN 5 THEN h.lvl5_cd WHEN 6 THEN h.lvl6_cd WHEN 7 THEN h.lvl7_cd WHEN 8 THEN h.leaf_cd END) = p_anc_cd)
      OR EXISTS (SELECT 1 FROM master.proj_hier h WHERE h.leaf_cd = p_node AND p_anc_level <= 8 AND (CASE p_anc_level WHEN 1 THEN h.lvl1_cd WHEN 2 THEN h.lvl2_cd WHEN 3 THEN h.lvl3_cd WHEN 4 THEN h.lvl4_cd WHEN 5 THEN h.lvl5_cd WHEN 6 THEN h.lvl6_cd WHEN 7 THEN h.lvl7_cd WHEN 8 THEN h.leaf_cd END) = p_anc_cd);
END $$;

CREATE FUNCTION master.notify_change() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  PERFORM pg_notify('authz_changed', TG_TABLE_SCHEMA || '.' || TG_TABLE_NAME);
  RETURN NULL;
END $$;

CREATE FUNCTION master.permission_anchors(p_mapping_code text) RETURNS TABLE(node_cd integer, node_level smallint, scope master.scope_kind)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT DISTINCT da.node_cd, da.node_level, 'SUBTREE'::master.scope_kind
    FROM auth.sessions se
    JOIN auth.users u ON u.user_id = se.user_id AND u.status = 'ACTIVE'
    JOIN master.role_assignments ra ON ra.assignment_id = se.assignment_id AND ra.user_id = se.user_id AND ra.valid_during @> now()
    JOIN master.roles r ON r.role_id = ra.role_id AND r.is_active
    JOIN master.resource_action_mapping m ON m.mapping_code = p_mapping_code AND m.is_active
    JOIN master.resources re ON re.resource_id = m.resource_id AND re.is_active
    JOIN master.actions ac ON ac.action_id = m.action_id AND ac.is_active
    JOIN master.role_resource_mapping rrm ON rrm.role_id = ra.role_id AND rrm.resource_action_mapping_id = m.resource_action_mapping_id
    CROSS JOIN master.session_places() da
   WHERE se.session_id = master.current_session_id() AND se.user_id = master.current_user_id()
     AND se.revoked_at IS NULL AND now() < se.idle_expires_at AND now() < se.absolute_expires_at
$$;

CREATE FUNCTION master.place_name(p_cd integer, p_level smallint DEFAULT 3) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT CASE WHEN p_cd < 0 THEN (SELECT v.name FROM gis.villages v WHERE v.place_cd = p_cd AND v.status = 'ACTIVE')
              ELSE (SELECT CASE p_level WHEN 1 THEN h.lvl1_value WHEN 2 THEN h.lvl2_value WHEN 3 THEN h.lvl3_value
                                        WHEN 4 THEN h.lvl4_value WHEN 5 THEN h.lvl5_value WHEN 6 THEN h.lvl6_value
                                        WHEN 7 THEN h.lvl7_value ELSE h.leaf_value END
                      FROM master.proj_hier h
                     WHERE h.status = 'ACTIVE'
                       AND p_cd = CASE p_level WHEN 1 THEN h.lvl1_cd WHEN 2 THEN h.lvl2_cd WHEN 3 THEN h.lvl3_cd
                                               WHEN 4 THEN h.lvl4_cd WHEN 5 THEN h.lvl5_cd WHEN 6 THEN h.lvl6_cd
                                               WHEN 7 THEN h.lvl7_cd ELSE h.leaf_cd END
                     LIMIT 1) END
$$;

CREATE FUNCTION master.places_in_force(p_user_id bigint) RETURNS TABLE(assignment_bk bigint, node_cd integer, node_level smallint)
    LANGUAGE sql STABLE
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT da.assignment_bk, da.node_cd, da.node_level FROM master.data_assignment da
   WHERE da.user_id = p_user_id AND da.status = 'ACTIVE'
     AND da.valid_from <= now() AND da.valid_upto > now()
$$;

CREATE FUNCTION master.policy_attr_allowed(p_attr text, p_resource_id bigint) RETURNS boolean
    LANGUAGE sql STABLE
    AS $$
  SELECT p_attr IN ('subject.user_id','subject.designation','subject.status','subject.role_code',
                    'node.module_cd','node.node_type','node.fin_year','node.status',
                    'env.hour_of_day','env.trusted_network')
      OR (split_part(p_attr, '.', 1) = 'resource' AND EXISTS
            (SELECT 1 FROM master.resources r WHERE r.resource_id = p_resource_id AND r.attr_columns ? split_part(p_attr, '.', 2)));
$$;

CREATE FUNCTION master.proj_hier_is_in_subtree(p_ancestor_cd integer, p_node_cd integer) RETURNS boolean
    LANGUAGE sql STABLE
    AS $$
  SELECT p_ancestor_cd = p_node_cd
      OR (EXISTS (SELECT 1 FROM master.proj_hier h WHERE h.lvl1_cd = p_ancestor_cd) AND master.node_under(p_node_cd, p_ancestor_cd, 1::smallint))
      OR (EXISTS (SELECT 1 FROM master.proj_hier h WHERE h.lvl2_cd = p_ancestor_cd) AND master.node_under(p_node_cd, p_ancestor_cd, 2::smallint))
      OR (EXISTS (SELECT 1 FROM master.proj_hier h WHERE h.lvl3_cd = p_ancestor_cd) AND master.node_under(p_node_cd, p_ancestor_cd, 3::smallint))
      OR (EXISTS (SELECT 1 FROM master.proj_hier h WHERE h.lvl4_cd = p_ancestor_cd) AND master.node_under(p_node_cd, p_ancestor_cd, 4::smallint))
      OR (EXISTS (SELECT 1 FROM master.proj_hier h WHERE h.lvl5_cd = p_ancestor_cd) AND master.node_under(p_node_cd, p_ancestor_cd, 5::smallint))
      OR (EXISTS (SELECT 1 FROM master.proj_hier h WHERE h.lvl6_cd = p_ancestor_cd) AND master.node_under(p_node_cd, p_ancestor_cd, 6::smallint))
      OR (EXISTS (SELECT 1 FROM master.proj_hier h WHERE h.lvl7_cd = p_ancestor_cd) AND master.node_under(p_node_cd, p_ancestor_cd, 7::smallint))
      OR (EXISTS (SELECT 1 FROM master.proj_hier h WHERE h.leaf_cd = p_ancestor_cd) AND master.node_under(p_node_cd, p_ancestor_cd, 8::smallint))
$$;

CREATE FUNCTION master.pv_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $_$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'policy versions are immutable history'; END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.content_hash := sha256(convert_to(NEW.condition::text || NEW.obligations::text, 'UTF8'));
    -- every attribute a policy mentions (attr / ref) must come from a known source (see policy_attr_allowed)
    IF EXISTS (SELECT 1 FROM (SELECT jsonb_path_query(NEW.condition, 'lax $.**.attr') #>> '{}' AS a
                              UNION SELECT jsonb_path_query(NEW.condition, 'lax $.**.ref') #>> '{}') x
                WHERE NOT master.policy_attr_allowed(x.a,
                      (SELECT m.resource_id FROM master.policies p JOIN master.resource_action_mapping m
                         ON m.resource_action_mapping_id = p.resource_action_mapping_id WHERE p.policy_id = NEW.policy_id))) THEN
      RAISE EXCEPTION 'policy uses an attribute with no known source (subject/node/env whitelist, or resource.<column> declared in resources.attr_columns)';
    END IF;
  ELSIF (NEW.condition, NEW.obligations, NEW.content_hash, NEW.authored_by, NEW.version_no)
        IS DISTINCT FROM (OLD.condition, OLD.obligations, OLD.content_hash, OLD.authored_by, OLD.version_no) THEN
    RAISE EXCEPTION 'policy version content is immutable: create a new version';
  END IF;
  RETURN NEW;
END $_$;

CREATE FUNCTION master.ra_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE v_status auth.user_status;
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'assignment history is never deleted; revoke instead'; END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (NEW.user_id, NEW.role_id, NEW.node_cd, NEW.node_level, NEW.scope, lower(NEW.valid_during), NEW.granted_by, NEW.grant_reason)
       IS DISTINCT FROM (OLD.user_id, OLD.role_id, OLD.node_cd, OLD.node_level, OLD.scope, lower(OLD.valid_during), OLD.granted_by, OLD.grant_reason) THEN
      RAISE EXCEPTION 'assignment core fields are immutable: revoke and re-grant';
    END IF;
    IF COALESCE(upper(NEW.valid_during),'infinity') > COALESCE(upper(OLD.valid_during),'infinity') THEN
      RAISE EXCEPTION 'validity can only be shortened (revoked), never extended: re-grant instead';
    END IF;
    RETURN NEW;
  END IF;
  -- INSERT
  IF NEW.node_cd IS NOT NULL AND NOT EXISTS (SELECT 1 FROM master.proj_hier h WHERE NEW.node_cd = CASE NEW.node_level
        WHEN 1 THEN h.lvl1_cd WHEN 2 THEN h.lvl2_cd WHEN 3 THEN h.lvl3_cd WHEN 4 THEN h.lvl4_cd
        WHEN 5 THEN h.lvl5_cd WHEN 6 THEN h.lvl6_cd WHEN 7 THEN h.lvl7_cd WHEN 8 THEN h.leaf_cd END) THEN
    RAISE EXCEPTION 'node_cd % not found in proj_hier at level %', NEW.node_cd, NEW.node_level; END IF;
  SELECT status INTO v_status FROM auth.users WHERE user_id = NEW.user_id;
  IF v_status NOT IN ('ACTIVE','PENDING') THEN RAISE EXCEPTION 'cannot assign roles to a % user', v_status; END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION master.rbac_allows(p_mapping_code text, p_target_node_cd integer) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT EXISTS (
    SELECT 1
      FROM auth.sessions se
      JOIN auth.users u ON u.user_id = se.user_id AND u.status = 'ACTIVE'
      JOIN master.role_assignments ra ON ra.assignment_id = se.assignment_id AND ra.user_id = se.user_id AND ra.valid_during @> now()
      JOIN master.roles r ON r.role_id = ra.role_id AND r.is_active
      JOIN master.resource_action_mapping m ON m.mapping_code = p_mapping_code AND m.is_active
      JOIN master.resources re ON re.resource_id = m.resource_id AND re.is_active
      JOIN master.actions ac ON ac.action_id = m.action_id AND ac.is_active
      JOIN master.role_resource_mapping rrm ON rrm.role_id = ra.role_id AND rrm.resource_action_mapping_id = m.resource_action_mapping_id
      CROSS JOIN master.session_places() da
     WHERE se.session_id = master.current_session_id() AND se.user_id = master.current_user_id()
       AND se.revoked_at IS NULL AND now() < se.idle_expires_at AND now() < se.absolute_expires_at
       AND (p_target_node_cd IS NULL OR master.node_under(p_target_node_cd, da.node_cd, da.node_level))
  );
$$;

CREATE FUNCTION master.revoke_assignment(p_id bigint, p_reason text) RETURNS void
    LANGUAGE sql
    AS $$
  UPDATE master.role_assignments
     SET valid_during = tstzrange(lower(valid_during), now(), '[)'),
         revoked_by = master.current_user_id(), revoke_reason = p_reason
   WHERE assignment_id = p_id AND valid_during @> now();
$$;

CREATE FUNCTION master.session_places() RETURNS TABLE(node_cd integer, node_level smallint)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT DISTINCT m.node_cd, m.node_level
    FROM auth.sessions se
   CROSS JOIN LATERAL master.places_in_force(se.user_id) m
   WHERE se.session_id = master.current_session_id() AND se.user_id = master.current_user_id()
     AND (se.place_bk IS NULL OR m.assignment_bk = se.place_bk)
$$;

CREATE FUNCTION master.tick_system_roles() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id)
  SELECT r.role_id, NEW.resource_action_mapping_id FROM master.roles r WHERE r.all_actions
  ON CONFLICT DO NOTHING;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION master.admin_covers_node(p_node_cd integer) FROM PUBLIC;
GRANT ALL ON FUNCTION master.admin_covers_node(p_node_cd integer) TO portal_app;
GRANT ALL ON FUNCTION master.admin_covers_node(p_node_cd integer) TO portal_auth_svc;

REVOKE ALL ON FUNCTION master.admin_covers_user(p_user_id bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION master.admin_covers_user(p_user_id bigint) TO portal_app;
GRANT ALL ON FUNCTION master.admin_covers_user(p_user_id bigint) TO portal_auth_svc;

REVOKE ALL ON FUNCTION master.admin_is_global() FROM PUBLIC;
GRANT ALL ON FUNCTION master.admin_is_global() TO portal_app;
GRANT ALL ON FUNCTION master.admin_is_global() TO portal_auth_svc;

REVOKE ALL ON FUNCTION master.authorize(p_mapping_code text, p_node_cd integer, p_resource jsonb, p_env jsonb, OUT allowed boolean, OUT reason text, OUT policy_code text, OUT obligations jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION master.authorize(p_mapping_code text, p_node_cd integer, p_resource jsonb, p_env jsonb, OUT allowed boolean, OUT reason text, OUT policy_code text, OUT obligations jsonb) TO portal_app;
GRANT ALL ON FUNCTION master.authorize(p_mapping_code text, p_node_cd integer, p_resource jsonb, p_env jsonb, OUT allowed boolean, OUT reason text, OUT policy_code text, OUT obligations jsonb) TO portal_auth_svc;

REVOKE ALL ON FUNCTION master.begin_request(p_session uuid, p_request uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION master.begin_request(p_session uuid, p_request uuid) TO portal_app;
GRANT ALL ON FUNCTION master.begin_request(p_session uuid, p_request uuid) TO portal_auth_svc;

REVOKE ALL ON FUNCTION master.check_data_visibility(p_user_id bigint, p_resource_node_cd integer) FROM PUBLIC;
GRANT ALL ON FUNCTION master.check_data_visibility(p_user_id bigint, p_resource_node_cd integer) TO portal_app;

REVOKE ALL ON FUNCTION master.check_data_visibility_ctx(p_resource_node_cd integer) FROM PUBLIC;
GRANT ALL ON FUNCTION master.check_data_visibility_ctx(p_resource_node_cd integer) TO portal_app;

REVOKE ALL ON FUNCTION master.cond_eval(c jsonb, a jsonb) FROM PUBLIC;

REVOKE ALL ON FUNCTION master.condition_is_valid(c jsonb, depth integer) FROM PUBLIC;
GRANT ALL ON FUNCTION master.condition_is_valid(c jsonb, depth integer) TO portal_auth_svc;

REVOKE ALL ON FUNCTION master.ctx_field(p_idx integer) FROM PUBLIC;
GRANT ALL ON FUNCTION master.ctx_field(p_idx integer) TO portal_app;

REVOKE ALL ON FUNCTION master.current_session_id() FROM PUBLIC;
GRANT ALL ON FUNCTION master.current_session_id() TO portal_app;

REVOKE ALL ON FUNCTION master.current_user_id() FROM PUBLIC;
GRANT ALL ON FUNCTION master.current_user_id() TO portal_app;

REVOKE ALL ON FUNCTION master.fn_close_previous_data_assignment_version() FROM PUBLIC;

REVOKE ALL ON FUNCTION master.fn_validate_data_assignment_node() FROM PUBLIC;

REVOKE ALL ON FUNCTION master.node_attrs(p_node_cd integer) FROM PUBLIC;

REVOKE ALL ON FUNCTION master.node_under(p_node integer, p_anc_cd integer, p_anc_level smallint) FROM PUBLIC;
GRANT ALL ON FUNCTION master.node_under(p_node integer, p_anc_cd integer, p_anc_level smallint) TO portal_auth_svc;
GRANT ALL ON FUNCTION master.node_under(p_node integer, p_anc_cd integer, p_anc_level smallint) TO portal_app;

REVOKE ALL ON FUNCTION master.notify_change() FROM PUBLIC;

REVOKE ALL ON FUNCTION master.permission_anchors(p_mapping_code text) FROM PUBLIC;
GRANT ALL ON FUNCTION master.permission_anchors(p_mapping_code text) TO portal_app;
GRANT ALL ON FUNCTION master.permission_anchors(p_mapping_code text) TO portal_auth_svc;

REVOKE ALL ON FUNCTION master.place_name(p_cd integer, p_level smallint) FROM PUBLIC;
GRANT ALL ON FUNCTION master.place_name(p_cd integer, p_level smallint) TO portal_app;
GRANT ALL ON FUNCTION master.place_name(p_cd integer, p_level smallint) TO portal_auth_svc;

REVOKE ALL ON FUNCTION master.places_in_force(p_user_id bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION master.places_in_force(p_user_id bigint) TO portal_app;
GRANT ALL ON FUNCTION master.places_in_force(p_user_id bigint) TO portal_auth_svc;

REVOKE ALL ON FUNCTION master.policy_attr_allowed(p_attr text, p_resource_id bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION master.policy_attr_allowed(p_attr text, p_resource_id bigint) TO portal_auth_svc;

REVOKE ALL ON FUNCTION master.proj_hier_is_in_subtree(p_ancestor_cd integer, p_node_cd integer) FROM PUBLIC;
GRANT ALL ON FUNCTION master.proj_hier_is_in_subtree(p_ancestor_cd integer, p_node_cd integer) TO portal_app;

REVOKE ALL ON FUNCTION master.pv_guard() FROM PUBLIC;

REVOKE ALL ON FUNCTION master.ra_guard() FROM PUBLIC;

REVOKE ALL ON FUNCTION master.rbac_allows(p_mapping_code text, p_target_node_cd integer) FROM PUBLIC;
GRANT ALL ON FUNCTION master.rbac_allows(p_mapping_code text, p_target_node_cd integer) TO portal_app;
GRANT ALL ON FUNCTION master.rbac_allows(p_mapping_code text, p_target_node_cd integer) TO portal_auth_svc;

REVOKE ALL ON FUNCTION master.revoke_assignment(p_id bigint, p_reason text) FROM PUBLIC;

REVOKE ALL ON FUNCTION master.session_places() FROM PUBLIC;
GRANT ALL ON FUNCTION master.session_places() TO portal_app;
GRANT ALL ON FUNCTION master.session_places() TO portal_auth_svc;

REVOKE ALL ON FUNCTION master.tick_system_roles() FROM PUBLIC;

COMMIT;
