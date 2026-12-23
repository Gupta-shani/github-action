-- Village files are kept exactly as uploaded and go with their schemes (decided 2026-11-25, after the village places of the old migration 96).
--
--   1. No village is given on Access management. Whoever holds a scheme (or a zone, or the authority, above it) holds the
--      villages its files lie in (gis.dataset_villages): master.node_under() says so, and the data assignment check again
--      takes hierarchy places only.
--   2. Nothing is worked out from a village's file: the stored outline (gis.villages.boundary) goes. The village's file is
--      its own GIS file, shown as it was uploaded.
--   3. A GIS file is stored as it is: every feature (one without a shape as a row without geometry, in the first layer of
--      its source), every attribute, and each shape as it was read (heights, unrepaired) in geom_source wherever the map's
--      drawing copy (geom: flat, repaired, inside the map's range) differs from it.
--   4. Nine functions made before migration 95 lose EXECUTE for everyone (95 only covered new ones).
-- Run as the owner:
--   MIGRATION_DATABASE_URL=postgres://<owner>:<password>@localhost:5432/gis-portal npm run db:migrate
BEGIN;

-- 1. A village lies under the authority and under every place holding a scheme whose files lie in it -----------------
CREATE OR REPLACE FUNCTION master.node_under(p_node INTEGER, p_anc_cd INTEGER, p_anc_level SMALLINT) RETURNS BOOLEAN
LANGUAGE plpgsql STABLE SET plan_cache_mode = force_custom_plan AS $$
BEGIN
  IF p_node = p_anc_cd THEN RETURN TRUE; END IF;      -- the anchor itself
  IF p_node < 0 THEN                                  -- a village
    IF p_anc_cd < 0 THEN RETURN FALSE; END IF;        -- another village
    RETURN (p_anc_level = 1 AND EXISTS (SELECT 1 FROM master.proj_hier h WHERE h.lvl1_cd = p_anc_cd))
        OR EXISTS (SELECT 1 FROM gis.dataset_villages dv
                     JOIN gis.datasets d ON d.dataset_id = dv.dataset_id AND d.status <> 'DELETED' AND d.scheme_cd > 0
                    WHERE dv.village_id = -p_node AND master.node_under(d.scheme_cd, p_anc_cd, p_anc_level));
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

-- Every connection that decides access reads which files lie in which villages (no file contents).
GRANT SELECT (dataset_id, scheme_cd, status) ON gis.datasets TO portal_auth_svc;
GRANT SELECT ON gis.dataset_villages TO portal_auth_svc;

-- Places given on Access management are hierarchy nodes only (as before 96_village_places).
CREATE OR REPLACE FUNCTION master.fn_validate_data_assignment_node() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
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
-- A village given before this migration holds nothing more than its schemes give: such a grant ends now.
UPDATE master.data_assignment SET status = 'INACTIVE', valid_upto = now(), changed_at = now(),
       change_reason = 'Villages are no longer given on Access management (migration 43)'
 WHERE node_cd < 0 AND status = 'ACTIVE';
REVOKE SELECT (village_id, place_cd, name, tehsil_code, status) ON gis.villages FROM portal_auth_svc;
REVOKE SELECT (node_cd, status, valid_upto) ON master.data_assignment FROM portal_app;

-- 2. No outline is kept for a village -------------------------------------------------------------------------------
DROP INDEX IF EXISTS gis.villages_boundary;
ALTER TABLE gis.villages DROP COLUMN IF EXISTS boundary;

-- 3. GIS files as they are: every feature, every shape as read ------------------------------------------------------
-- p_with_unshaped: the layer also takes its source's features that have no shape (staged as family 0, geojson 'null').
DROP FUNCTION IF EXISTS gis.layer_table_fill(bigint, bigint, integer, integer);
CREATE FUNCTION gis.layer_table_fill(p_layer BIGINT, p_import BIGINT, p_source INTEGER, p_family INTEGER, p_with_unshaped BOOLEAN)
RETURNS BIGINT
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
SET statement_timeout = 0 SET max_parallel_workers_per_gather = 4 SET parallel_setup_cost = 0 SET parallel_tuple_cost = 0
SET min_parallel_table_scan_size = 0 SET work_mem = '256MB' AS $$
DECLARE t text := 'f_' || p_layer; n bigint; v_stage text[] := ARRAY['r' || p_import, 'z' || p_import];
BEGIN
  IF NOT EXISTS (SELECT 1 FROM gis.layers WHERE layer_id = p_layer AND import_id = p_import) THEN
    RAISE EXCEPTION 'layer % does not belong to import %', p_layer, p_import;
  END IF;
  IF (SELECT count(*) FROM pg_class c JOIN pg_namespace ns ON ns.oid = c.relnamespace
       WHERE ns.nspname = 'gis_stage' AND c.relname = ANY (v_stage)
         AND c.relkind = 'r' AND NOT c.relhasrules AND NOT c.relhastriggers AND NOT c.relrowsecurity AND NOT c.relhassubclass) <> 2
     OR EXISTS (SELECT 1 FROM pg_attribute at
                  JOIN pg_class c ON c.oid = at.attrelid JOIN pg_namespace ns ON ns.oid = c.relnamespace
                  JOIN pg_type ty ON ty.oid = at.atttypid
                 WHERE ns.nspname = 'gis_stage' AND c.relname = ANY (v_stage) AND at.attnum > 0 AND NOT at.attisdropped
                   AND ty.typnamespace <> 'pg_catalog'::regnamespace) THEN
    RAISE EXCEPTION 'staging tables of import % are not plain tables', p_import;
  END IF;
  -- geom: the map's copy (flat, valid, inside the map's range); geom_source: the shape as read, where it differs.
  EXECUTE format($q$
    CREATE TABLE gis.%I AS
    SELECT r.fid AS feature_id, p.g AS geom, p.g3857 AS geom_3857,
           CASE WHEN src.g IS NULL THEN NULL
                WHEN p.g IS NULL OR ST_NDims(src.g) > 2 THEN src.g
                WHEN ST_AsEWKB(src.g) = ST_AsEWKB(p.g) THEN NULL
                ELSE src.g END AS geom_source,
           least(COALESCE(z.zoom, 14),
                 CASE WHEN r.size <= 0 THEN 14
                      ELSE least(14, greatest(0, ceil(log(2.0, (40075016.68557849 / 128.0 / r.size)::numeric))::int)) END)::smallint AS min_zoom,
           r.properties
      FROM gis_stage.%I r
      CROSS JOIN LATERAL (SELECT CASE WHEN r.family <> 0 THEN r.geojson END AS geojson) shape  -- NULL: no shape
      LEFT JOIN LATERAL (SELECT ST_SetSRID(ST_GeomFromGeoJSON(shape.geojson), 4326) AS g) src ON TRUE
      LEFT JOIN LATERAL gis.import_geometry(shape.geojson, r.family::int) p ON TRUE
      LEFT JOIN gis_stage.%I z ON z.fid = r.fid
     WHERE r.source_no = %L AND (r.family = %L OR (%L AND r.family = 0))$q$,
    t, v_stage[1], v_stage[2], p_source, p_family, p_with_unshaped);
  GET DIAGNOSTICS n = ROW_COUNT;
  EXECUTE format('REVOKE ALL ON gis.%I FROM PUBLIC', t);
  EXECUTE format('GRANT SELECT ON gis.%I TO portal_app', t);
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION gis.layer_table_fill(bigint, bigint, integer, integer, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION gis.layer_table_fill(bigint, bigint, integer, integer, boolean) TO portal_app;

-- 4. Functions made before migration 95's default rights still had EXECUTE for everyone ------------------------------
-- The trigger functions are checked when their trigger is made, not when it fires; review_on has its own grant.
REVOKE EXECUTE ON FUNCTION auth.session_assignment_guard(), survey.block_change(), survey.copy_sign_in(),
  survey.feature_state_prepare(), survey.feature_state_touch_layer(), survey.forms_guard(), survey.photos_guard(),
  survey.submissions_guard(), survey.review_on(integer) FROM PUBLIC;

COMMIT;
