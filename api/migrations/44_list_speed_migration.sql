-- Lists answer in under half a second at 10,000 schemes, 5,000 villages, 200,000 surveys and 300,000 log rows
-- (measured 2026-11-27 on a copy of the live database filled to that size).
--
--   1. survey.allowed_schemes: a person placed at the authority holds every village. That is now asked once, before the
--      villages are read; it was asked of every village through master.node_under (plpgsql, one call per village: 1.2 s
--      at 5,000 villages, twice per Reviewers page). Someone placed lower still has each village checked, as before.
--      The answer is the same: node_under(village, authority, 1) is true exactly when that authority is in the tree.
--   2. Trigram indexes for the words of the search boxes on the two large survey tables: the survey log's event and reason,
--      and a survey's plot number. Without them every search read the whole table.
--   3. survey.submissions.changed_labels: the labels of the fields a survey changed, as one text kept with the row, with a
--      trigram index. The change report looks for the words of its search box in those labels; without it every survey's
--      changes were opened (6 s).

BEGIN;

CREATE OR REPLACE FUNCTION survey.allowed_schemes(p_mapping_code text, p_env jsonb) RETURNS TABLE(scheme_cd integer)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE v_map bigint; v_policies boolean; v_top boolean;
BEGIN
  IF master.current_user_id() IS NULL OR master.current_session_id() IS NULL OR NOT master.rbac_allows(p_mapping_code, NULL) THEN RETURN; END IF;
  SELECT m.resource_action_mapping_id INTO v_map FROM master.resource_action_mapping m WHERE m.mapping_code = p_mapping_code;
  SELECT EXISTS (SELECT 1 FROM master.policies p JOIN master.policy_versions pv ON pv.version_id = p.current_version_id AND pv.status = 'ACTIVE'
                  WHERE (p.resource_action_mapping_id IS NULL OR p.resource_action_mapping_id = v_map)
                    AND (p.target_user_id IS NULL OR p.target_user_id = master.current_user_id())) INTO v_policies;
  -- Placed at an authority that is in the tree: every village is below it (as master.node_under says for level 1).
  SELECT EXISTS (SELECT 1 FROM master.session_places() sp
                  WHERE sp.node_level = 1 AND EXISTS (SELECT 1 FROM master.proj_hier h WHERE h.lvl1_cd = sp.node_cd)) INTO v_top;
  RETURN QUERY
  SELECT s.cd FROM (SELECT DISTINCT h.lvl3_cd AS cd
                      FROM master.proj_hier h
                      JOIN master.session_places() sp ON sp.node_level <= 3
                       AND sp.node_cd = CASE sp.node_level WHEN 1 THEN h.lvl1_cd WHEN 2 THEN h.lvl2_cd ELSE h.lvl3_cd END
                     WHERE h.status = 'ACTIVE' AND h.lvl3_cd IS NOT NULL
                    UNION
                    SELECT v.place_cd FROM gis.villages v
                     WHERE v.status = 'ACTIVE'
                       AND (v_top OR EXISTS (SELECT 1 FROM master.session_places() sp WHERE master.node_under(v.place_cd, sp.node_cd, sp.node_level)))) s
   WHERE NOT v_policies OR (master.authorize(p_mapping_code, s.cd, '{}'::jsonb, p_env)).allowed;
END $$;

REVOKE ALL ON FUNCTION survey.allowed_schemes(p_mapping_code text, p_env jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION survey.allowed_schemes(p_mapping_code text, p_env jsonb) TO portal_app;

CREATE INDEX IF NOT EXISTS log_event_trgm ON survey.log USING gin (event gin_trgm_ops);
CREATE INDEX IF NOT EXISTS log_reason_trgm ON survey.log USING gin (reason gin_trgm_ops);
-- Only built-in functions, named in full: no search_path to set, which would be saved and restored on every call.
CREATE OR REPLACE FUNCTION survey.changed_labels(p_changes jsonb) RETURNS text
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    AS $$ SELECT pg_catalog.string_agg(e.value OPERATOR(pg_catalog.->>) 'label', ' ' ORDER BY e.key)
            FROM pg_catalog.jsonb_each(p_changes) e WHERE pg_catalog.jsonb_typeof(e.value OPERATOR(pg_catalog.->) 'changed') = 'boolean' AND (e.value OPERATOR(pg_catalog.->>) 'changed') = 'true' $$;

GRANT EXECUTE ON FUNCTION survey.changed_labels(jsonb) TO portal_app;

-- Kept with the row (worked out once, when the survey is written): reading the labels of every survey for a search that
-- many surveys match cost 1 s at 200,000 surveys when they were worked out on each read.
-- Rewrites survey.submissions under a lock (instant at 25 rows, not at 200,000): run it in a maintenance window.
ALTER TABLE survey.submissions ADD COLUMN IF NOT EXISTS changed_labels text GENERATED ALWAYS AS (survey.changed_labels(changes)) STORED;
CREATE INDEX IF NOT EXISTS submissions_changed_labels_trgm ON survey.submissions USING gin (changed_labels gin_trgm_ops);
-- The surveys with a new shape (their Shape row is what a search for "shape" finds).
CREATE INDEX IF NOT EXISTS submissions_new_shape ON survey.submissions (submission_id) WHERE new_geometry IS NOT NULL;
CREATE INDEX IF NOT EXISTS submissions_plot_no_trgm ON survey.submissions USING gin (plot_no gin_trgm_ops);

COMMIT;
