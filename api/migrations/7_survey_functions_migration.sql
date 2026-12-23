-- Baseline: the functions of schema survey (every function sits here, before the tables that use them).
BEGIN;

SET check_function_bodies = false;

CREATE FUNCTION survey.allowed_schemes(p_mapping_code text, p_env jsonb) RETURNS TABLE(scheme_cd integer)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE v_map bigint; v_policies boolean;
BEGIN
  IF master.current_user_id() IS NULL OR master.current_session_id() IS NULL OR NOT master.rbac_allows(p_mapping_code, NULL) THEN RETURN; END IF;
  SELECT m.resource_action_mapping_id INTO v_map FROM master.resource_action_mapping m WHERE m.mapping_code = p_mapping_code;
  SELECT EXISTS (SELECT 1 FROM master.policies p JOIN master.policy_versions pv ON pv.version_id = p.current_version_id AND pv.status = 'ACTIVE'
                  WHERE (p.resource_action_mapping_id IS NULL OR p.resource_action_mapping_id = v_map)
                    AND (p.target_user_id IS NULL OR p.target_user_id = master.current_user_id())) INTO v_policies;
  RETURN QUERY
  SELECT s.cd FROM (SELECT DISTINCT h.lvl3_cd AS cd
                      FROM master.proj_hier h
                      JOIN master.session_places() sp ON sp.node_level <= 3
                       AND sp.node_cd = CASE sp.node_level WHEN 1 THEN h.lvl1_cd WHEN 2 THEN h.lvl2_cd ELSE h.lvl3_cd END
                     WHERE h.status = 'ACTIVE' AND h.lvl3_cd IS NOT NULL
                    UNION
                    SELECT v.place_cd FROM gis.villages v
                     WHERE v.status = 'ACTIVE'
                       AND EXISTS (SELECT 1 FROM master.session_places() sp WHERE master.node_under(v.place_cd, sp.node_cd, sp.node_level))) s
   WHERE NOT v_policies OR (master.authorize(p_mapping_code, s.cd, '{}'::jsonb, p_env)).allowed;
END $$;

CREATE FUNCTION survey.block_change() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'survey history cannot be changed (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
END $$;

CREATE FUNCTION survey.can_review_at(p_user_id bigint, p_scheme_cd integer) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT EXISTS (SELECT 1 FROM auth.users u WHERE u.user_id = p_user_id AND u.status = 'ACTIVE')
     AND EXISTS (SELECT 1
                   FROM master.role_assignments ra
                   JOIN master.roles r ON r.role_id = ra.role_id AND r.is_active
                   JOIN master.role_resource_mapping rrm ON rrm.role_id = ra.role_id
                   JOIN master.resource_action_mapping m ON m.resource_action_mapping_id = rrm.resource_action_mapping_id
                        AND m.mapping_code = 'survey.APPROVE' AND m.is_active
                  WHERE ra.user_id = p_user_id AND ra.valid_during @> now())
     AND EXISTS (SELECT 1 FROM master.places_in_force(p_user_id) p WHERE master.node_under(p_scheme_cd, p.node_cd, p.node_level))
$$;

CREATE FUNCTION survey.can_review_schemes(p_user bigint, p_schemes integer[]) RETURNS TABLE(scheme_cd integer)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  WITH places AS MATERIALIZED (
    SELECT p.node_cd, p.node_level FROM master.places_in_force(p_user) p
     WHERE EXISTS (SELECT 1 FROM auth.users u WHERE u.user_id = p_user AND u.status = 'ACTIVE')
       AND EXISTS (SELECT 1
                     FROM master.role_assignments ra
                     JOIN master.roles r ON r.role_id = ra.role_id AND r.is_active
                     JOIN master.role_resource_mapping rrm ON rrm.role_id = ra.role_id
                     JOIN master.resource_action_mapping m ON m.resource_action_mapping_id = rrm.resource_action_mapping_id
                          AND m.mapping_code = 'survey.APPROVE' AND m.is_active
                    WHERE ra.user_id = p_user AND ra.valid_during @> now()))
  SELECT s.cd FROM (SELECT DISTINCT x.cd FROM unnest(p_schemes) x(cd)) s
   WHERE EXISTS (SELECT 1 FROM places p WHERE master.node_under(s.cd, p.node_cd, p.node_level))
$$;

CREATE FUNCTION survey.copy_sign_in() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  IF NEW.user_id IS NULL OR NOT EXISTS (
       SELECT 1 FROM master.role_assignments ra
         JOIN master.role_resource_mapping rrm ON rrm.role_id = ra.role_id
         JOIN master.resource_action_mapping m ON m.resource_action_mapping_id = rrm.resource_action_mapping_id
        WHERE ra.user_id = NEW.user_id AND ra.valid_during @> now() AND m.mapping_code LIKE 'survey%') THEN
    RETURN NULL;
  END IF;
  INSERT INTO survey.log (occurred_at, event, user_id, session_id, request_id, channel, device_id, ip_address, detail)
  SELECT NEW.occurred_at, CASE WHEN NEW.event_type = 'LOGIN_SUCCESS' THEN 'SIGNED_IN' ELSE 'SIGNED_OUT' END,
         NEW.user_id, NEW.session_id, NEW.request_id, COALESCE(se.channel, 'WEB'), se.device_id, NEW.ip_address,
         jsonb_build_object('event', NEW.event_type) || COALESCE(NEW.detail, '{}')
    FROM (SELECT 1) one LEFT JOIN auth.sessions se ON se.session_id = NEW.session_id;
  RETURN NULL;
END $$;

CREATE FUNCTION survey.feature_state_prepare() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.current_geom_3857 := ST_Transform(NEW.current_geometry, 3857);
  NEW.updated_at := now();
  RETURN NEW;
END $$;

CREATE FUNCTION survey.feature_state_touch_layer() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.version <> OLD.version THEN
    UPDATE gis.layers SET survey_version = survey_version + 1 WHERE layer_id = NEW.layer_id;
  END IF;
  RETURN NULL;
END $$;

CREATE FUNCTION survey.forms_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'DRAFT' THEN
      RAISE EXCEPTION 'a published form version cannot be removed' USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status = 'PUBLISHED' AND NEW.status = 'RETIRED'
     AND (to_jsonb(NEW) - 'status') = (to_jsonb(OLD) - 'status') THEN
    RETURN NEW;
  END IF;
  IF OLD.status <> 'DRAFT' OR NEW.version <> OLD.version THEN
    RAISE EXCEPTION 'a published form version cannot be changed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION survey.log_user() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE v_me bigint;
BEGIN
  IF NEW.event NOT IN ('SIGNED_IN', 'SIGNED_OUT') THEN
    v_me := master.current_user_id();
    IF v_me IS NOT NULL AND NEW.user_id IS DISTINCT FROM v_me THEN NEW.user_id := v_me; END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION survey.people_in_session_places() RETURNS TABLE(user_id bigint)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  WITH sp AS MATERIALIZED (SELECT s.node_cd, s.node_level FROM master.session_places() s)
  SELECT DISTINCT da.user_id
    FROM master.data_assignment da
    JOIN sp ON master.node_under(da.node_cd, sp.node_cd, sp.node_level) OR master.node_under(sp.node_cd, da.node_cd, da.node_level)
   WHERE da.status = 'ACTIVE' AND da.valid_from <= now() AND da.valid_upto > now()
$$;

CREATE FUNCTION survey.photos_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.submission_id IS NOT NULL THEN
      RAISE EXCEPTION 'a submitted photo cannot be removed' USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN OLD;                                                        -- an upload never submitted may be swept
  END IF;
  IF OLD.submission_id IS NOT NULL OR NEW.submission_id IS NULL
     OR (to_jsonb(NEW) - 'submission_id') IS DISTINCT FROM (to_jsonb(OLD) - 'submission_id') THEN
    RAISE EXCEPTION 'a photo is joined to its submission once and never changes' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION survey.review_on(p_scheme_cd integer) RETURNS boolean
    LANGUAGE sql STABLE
    AS $$
  SELECT COALESCE((SELECT l.event = 'REVIEW_MODE_ON' FROM survey.log l
                    WHERE l.scheme_cd = p_scheme_cd AND l.event IN ('REVIEW_MODE_ON', 'REVIEW_MODE_OFF')
                    ORDER BY l.log_id DESC LIMIT 1), TRUE);
$$;

CREATE FUNCTION survey.reviewer_candidates(p_scheme_cd integer, p_q text, p_limit integer) RETURNS TABLE(user_id bigint, full_name text, designation text)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT u.user_id, u.full_name, u.designation
    FROM auth.users u
   WHERE u.status = 'ACTIVE'
     AND (COALESCE(p_q, '') = '' OR u.full_name ILIKE '%' || p_q || '%' OR u.username::text ILIKE '%' || p_q || '%')
     AND NOT EXISTS (SELECT 1 FROM survey.scheme_reviewers sr WHERE sr.scheme_cd = p_scheme_cd AND sr.user_id = u.user_id)
     AND survey.can_review_at(u.user_id, p_scheme_cd)
   ORDER BY u.full_name
   LIMIT LEAST(GREATEST(p_limit, 1), 50)
$$;

CREATE FUNCTION survey.reviewer_people(p_q text, p_limit integer) RETURNS TABLE(user_id bigint, full_name text, designation text)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT u.user_id, u.full_name, u.designation
    FROM auth.users u
   WHERE u.status = 'ACTIVE'
     AND (COALESCE(p_q, '') = '' OR u.full_name ILIKE '%' || p_q || '%' OR u.username::text ILIKE '%' || p_q || '%')
     AND EXISTS (SELECT 1 FROM master.role_assignments ra
                   JOIN master.roles r ON r.role_id = ra.role_id AND r.is_active
                   JOIN master.role_resource_mapping rrm ON rrm.role_id = ra.role_id
                   JOIN master.resource_action_mapping m ON m.resource_action_mapping_id = rrm.resource_action_mapping_id
                        AND m.mapping_code = 'survey.APPROVE' AND m.is_active
                  WHERE ra.user_id = u.user_id AND ra.valid_during @> now())
     AND u.user_id IN (SELECT p.user_id FROM survey.people_in_session_places() p)
   ORDER BY u.full_name
   LIMIT LEAST(GREATEST(p_limit, 1), 50)
$$;

CREATE FUNCTION survey.scheme_plots_layer(p_scheme integer, p_user bigint) RETURNS bigint
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE v_layer bigint; v_dataset bigint; v_zone integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('survey-scheme-plots'), p_scheme);
  SELECT l.layer_id INTO v_layer
    FROM gis.datasets d JOIN gis.layers l ON l.dataset_id = d.dataset_id
   WHERE d.scheme_cd = p_scheme AND d.source_format = 'SURVEY' AND d.status <> 'DELETED'
   ORDER BY l.layer_id LIMIT 1;
  IF v_layer IS NOT NULL THEN RETURN v_layer; END IF;
  SELECT h.lvl2_cd INTO v_zone FROM master.proj_hier h WHERE h.lvl3_cd = p_scheme AND h.lvl2_cd IS NOT NULL LIMIT 1;
  INSERT INTO gis.datasets (name, description, scheme_cd, zone_cd, status, version, source_format, created_by)
  VALUES ('Surveyor-added plots', 'Plots drawn by surveyors where no uploaded file covers the ground.', p_scheme, v_zone,
          'READY', 1, 'SURVEY', p_user)
  RETURNING dataset_id INTO v_dataset;
  INSERT INTO gis.layers (dataset_id, name, source_layer, geometry_type)
  VALUES (v_dataset, 'Surveyor-added plots', 'survey', 'POLYGON')
  RETURNING layer_id INTO v_layer;
  PERFORM gis.layer_table_create(v_layer);
  RETURN v_layer;
END $$;

CREATE FUNCTION survey.scheme_reviewers_check() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  IF NEW.scheme_cd < 0 THEN
    IF NOT EXISTS (SELECT 1 FROM gis.villages v WHERE v.village_id = -NEW.scheme_cd::bigint AND v.status = 'ACTIVE') THEN
      RAISE EXCEPTION 'scheme_cd % is not an active village', NEW.scheme_cd USING ERRCODE = '23503';
    END IF;
  ELSIF NOT EXISTS (SELECT 1 FROM master.proj_hier h WHERE h.lvl3_cd = NEW.scheme_cd AND h.status = 'ACTIVE') THEN
    RAISE EXCEPTION 'scheme_cd % is not an active scheme', NEW.scheme_cd USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION survey.session_device(p_session_id uuid) RETURNS TABLE(device text, ip_address inet, signed_in_at timestamp with time zone)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT NULLIF(concat_ws(' · ', NULLIF(btrim(concat_ws(' ', sc.device_vendor, sc.device_model)), ''),
                          NULLIF(btrim(concat_ws(' ', sc.os_name, sc.os_version)), ''),
                          NULLIF(btrim(concat_ws(' ', sc.browser_name, sc.browser_version)), '')), ''),
         se.ip_address, se.created_at
    FROM auth.sessions se
    LEFT JOIN auth.session_clients sc ON sc.session_id = se.session_id
   WHERE se.session_id = p_session_id
     AND (EXISTS (SELECT 1 FROM survey.submissions s WHERE s.session_id = p_session_id)
          OR EXISTS (SELECT 1 FROM survey.log l WHERE l.session_id = p_session_id));
$$;

CREATE FUNCTION survey.session_info() RETURNS TABLE(channel text, device_id text, role_id bigint)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT se.channel, COALESCE(se.device_id, sc.device_id), ra.role_id
    FROM auth.sessions se
    JOIN master.role_assignments ra ON ra.assignment_id = se.assignment_id
    LEFT JOIN auth.session_clients sc ON sc.session_id = se.session_id
   WHERE se.session_id = master.current_session_id() AND se.user_id = master.current_user_id();
$$;

CREATE FUNCTION survey.submissions_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
-- clock_skew_s is generated after BEFORE triggers run (NULL in NEW), so it is left out of the comparison.
DECLARE review text[] := ARRAY['status', 'reviewed_by', 'reviewed_at', 'review_note', 'review_channel', 'clock_skew_s'];
BEGIN
  IF TG_OP = 'DELETE' OR OLD.status <> 'SUBMITTED' OR NEW.status = 'SUBMITTED'
     OR (to_jsonb(NEW) - review) IS DISTINCT FROM (to_jsonb(OLD) - review) THEN
    RAISE EXCEPTION 'a submission is fixed once sent; only its review is filled in, once' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;


SET default_tablespace = '';

SET default_table_access_method = heap;
REVOKE ALL ON FUNCTION survey.allowed_schemes(p_mapping_code text, p_env jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION survey.allowed_schemes(p_mapping_code text, p_env jsonb) TO portal_app;

REVOKE ALL ON FUNCTION survey.can_review_at(p_user_id bigint, p_scheme_cd integer) FROM PUBLIC;
GRANT ALL ON FUNCTION survey.can_review_at(p_user_id bigint, p_scheme_cd integer) TO portal_app;

REVOKE ALL ON FUNCTION survey.can_review_schemes(p_user bigint, p_schemes integer[]) FROM PUBLIC;
GRANT ALL ON FUNCTION survey.can_review_schemes(p_user bigint, p_schemes integer[]) TO portal_app;

REVOKE ALL ON FUNCTION survey.log_user() FROM PUBLIC;

REVOKE ALL ON FUNCTION survey.people_in_session_places() FROM PUBLIC;
GRANT ALL ON FUNCTION survey.people_in_session_places() TO portal_app;

GRANT ALL ON FUNCTION survey.review_on(p_scheme_cd integer) TO portal_app;

REVOKE ALL ON FUNCTION survey.reviewer_candidates(p_scheme_cd integer, p_q text, p_limit integer) FROM PUBLIC;
GRANT ALL ON FUNCTION survey.reviewer_candidates(p_scheme_cd integer, p_q text, p_limit integer) TO portal_app;

REVOKE ALL ON FUNCTION survey.reviewer_people(p_q text, p_limit integer) FROM PUBLIC;
GRANT ALL ON FUNCTION survey.reviewer_people(p_q text, p_limit integer) TO portal_app;

REVOKE ALL ON FUNCTION survey.scheme_plots_layer(p_scheme integer, p_user bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION survey.scheme_plots_layer(p_scheme integer, p_user bigint) TO portal_app;

REVOKE ALL ON FUNCTION survey.scheme_reviewers_check() FROM PUBLIC;

REVOKE ALL ON FUNCTION survey.session_device(p_session_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION survey.session_device(p_session_id uuid) TO portal_app;

REVOKE ALL ON FUNCTION survey.session_info() FROM PUBLIC;
GRANT ALL ON FUNCTION survey.session_info() TO portal_app;

COMMIT;
