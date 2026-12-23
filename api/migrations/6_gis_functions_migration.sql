-- Baseline: the functions of schema gis (every function sits here, before the tables that use them).
BEGIN;

SET check_function_bodies = false;

CREATE FUNCTION gis.dataset_guard() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  IF NEW.scheme_cd < 0 THEN
    NEW.zone_cd := NULL;
    IF NEW.status <> 'DELETED' AND NOT EXISTS (SELECT 1 FROM gis.villages v WHERE v.place_cd = NEW.scheme_cd AND v.status = 'ACTIVE') THEN
      RAISE EXCEPTION 'scheme_cd % is not an active village', NEW.scheme_cd USING ERRCODE = '23503';
    END IF;
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM master.proj_hier h WHERE NEW.scheme_cd IN (h.lvl1_cd, h.lvl2_cd)) THEN
    NEW.zone_cd := NULL;
  ELSE
    SELECT h.lvl2_cd INTO NEW.zone_cd FROM master.proj_hier h
     WHERE NEW.scheme_cd IN (h.lvl3_cd, h.lvl4_cd, h.lvl5_cd, h.lvl6_cd, h.lvl7_cd, h.leaf_cd) AND h.lvl2_cd IS NOT NULL
     LIMIT 1;
  END IF;
  IF NEW.zone_cd IS NULL AND NEW.status <> 'DELETED' THEN
    RAISE EXCEPTION 'scheme_cd % is not a scheme (or a place below one) in proj_hier', NEW.scheme_cd USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION gis.import_geometry(p_geojson text, p_family integer, OUT g public.geometry, OUT g3857 public.geometry, OUT cx double precision, OUT cy double precision, OUT size double precision) RETURNS SETOF record
    LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE v_box CONSTANT geometry := ST_MakeEnvelope(-180, -85.051129, 180, 85.051129, 4326);
BEGIN
  g := ST_Force2D(ST_SetSRID(ST_GeomFromGeoJSON(p_geojson), 4326));
  IF NOT (g @ v_box) THEN g := ST_Intersection(ST_MakeValid(g), v_box); END IF;
  IF NOT ST_IsValid(g) THEN g := ST_MakeValid(g); END IF;
  g := ST_CollectionExtract(g, p_family);
  IF g IS NULL OR ST_IsEmpty(g) THEN RETURN; END IF;
  g3857 := ST_Transform(g, 3857);
  cx := (ST_XMin(g3857) + ST_XMax(g3857)) / 2;
  cy := (ST_YMin(g3857) + ST_YMax(g3857)) / 2;
  size := greatest(ST_XMax(g3857) - ST_XMin(g3857), ST_YMax(g3857) - ST_YMin(g3857));
  RETURN NEXT;
  -- No exception handler here on purpose: one would open a subtransaction per feature, which parallel workers may not do.
END $$;

CREATE FUNCTION gis.layer_mvt(z integer, x integer, y integer, query_params json DEFAULT '{}'::json) RETURNS bytea
    LANGUAGE plpgsql STABLE SECURITY DEFINER PARALLEL RESTRICTED
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $_$
DECLARE v_layer bigint := (query_params ->> 'layer')::bigint;
        v_props text[] := CASE WHEN NULLIF(query_params ->> 'props', '') IS NULL THEN NULL
                               ELSE ARRAY(SELECT jsonb_array_elements_text((query_params ->> 'props')::jsonb)) END;
        v_env geometry := ST_TileEnvelope(z, x, y);
        v_box geometry := ST_Expand(v_env, (ST_XMax(v_env) - ST_XMin(v_env)) * 64 / 4096);
        v_tile bytea;
BEGIN
  IF v_layer IS NULL OR z NOT BETWEEN 0 AND 22 THEN RETURN NULL; END IF;
  IF v_props IS NOT NULL AND cardinality(v_props) = 0 THEN v_props := NULL; END IF;
  EXECUTE format($q$
    SELECT ST_AsMVT(t, %L, 4096, 'geom', 'fid')
      FROM (SELECT p.fid, ST_AsMVTGeom(p.g, $1, 4096, 64, true) AS geom,
                   CASE WHEN $4 IS NULL THEN NULL
                        ELSE (SELECT jsonb_object_agg(k, p.v -> k) FROM unnest($4) k WHERE p.v ? k) END AS props
              FROM (SELECT f.feature_id AS fid, COALESCE(s.current_geom_3857, f.geom_3857) AS g,
                           COALESCE(s.current_values, f.properties) AS v
                      FROM gis.%I f
                      LEFT JOIN survey.feature_state s ON s.layer_id = %s AND s.feature_id = f.feature_id
                     WHERE f.min_zoom <= $2 AND f.geom_3857 && $3 AND s.gone_submission_id IS NULL
                    UNION ALL
                    SELECT s.feature_id, s.current_geom_3857, COALESCE(s.current_values, f.properties)
                      FROM survey.feature_state s
                      LEFT JOIN gis.%I f ON f.feature_id = s.feature_id
                     WHERE s.layer_id = %s AND s.current_geom_3857 && $3 AND s.gone_submission_id IS NULL
                       AND (f.feature_id IS NULL OR (f.min_zoom <= $2 AND NOT f.geom_3857 && $3))) p) t
     WHERE t.geom IS NOT NULL$q$, 'l' || v_layer, 'f_' || v_layer, v_layer, 'f_' || v_layer, v_layer)
    INTO v_tile USING v_env, z, v_box, v_props;
  RETURN v_tile;
EXCEPTION WHEN undefined_table THEN
  RETURN NULL;
END $_$;

CREATE FUNCTION gis.layer_table_create(p_layer bigint) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM gis.layers WHERE layer_id = p_layer) THEN
    RAISE EXCEPTION 'layer % does not exist', p_layer;
  END IF;
  EXECUTE format('CREATE TABLE gis.%I (
      feature_id BIGINT NOT NULL,
      geom       geometry(Geometry, 4326) NOT NULL,
      geom_3857  geometry(Geometry, 3857) NOT NULL,
      min_zoom   SMALLINT NOT NULL DEFAULT 0,
      properties JSONB NOT NULL DEFAULT ''{}'')', 'f_' || p_layer);
  EXECUTE format('REVOKE ALL ON gis.%I FROM PUBLIC', 'f_' || p_layer);
  EXECUTE format('GRANT SELECT, INSERT ON gis.%I TO portal_app', 'f_' || p_layer);
END $$;

CREATE FUNCTION gis.layer_table_drop(p_layer bigint) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM gis.layers WHERE layer_id = p_layer AND is_live) THEN
    RAISE EXCEPTION 'layer % is live', p_layer;
  END IF;
  EXECUTE format('DROP TABLE IF EXISTS gis.%I', 'f_' || p_layer);
END $$;

CREATE FUNCTION gis.layer_table_fill(p_layer bigint, p_import bigint, p_source integer, p_family integer) RETURNS bigint
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    SET statement_timeout TO '0'
    SET max_parallel_workers_per_gather TO '4'
    SET parallel_setup_cost TO '0'
    SET parallel_tuple_cost TO '0'
    SET min_parallel_table_scan_size TO '0'
    SET work_mem TO '256MB'
    AS $_$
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
  EXECUTE format($q$
    CREATE TABLE gis.%I AS
    SELECT r.fid AS feature_id, p.g AS geom, p.g3857 AS geom_3857,
           least(COALESCE(z.zoom, 14),
                 CASE WHEN r.size <= 0 THEN 14
                      ELSE least(14, greatest(0, ceil(log(2.0, (40075016.68557849 / 128.0 / r.size)::numeric))::int)) END)::smallint AS min_zoom,
           r.properties
      FROM gis_stage.%I r
      JOIN LATERAL gis.import_geometry(r.geojson, r.family::int) p ON TRUE
      LEFT JOIN gis_stage.%I z ON z.fid = r.fid
     WHERE r.source_no = %L AND r.family = %L$q$, t, v_stage[1], v_stage[2], p_source, p_family);
  GET DIAGNOSTICS n = ROW_COUNT;
  EXECUTE format('REVOKE ALL ON gis.%I FROM PUBLIC', t);
  EXECUTE format('GRANT SELECT ON gis.%I TO portal_app', t);
  RETURN n;
END $_$;

CREATE FUNCTION gis.layer_table_index(p_layer bigint, p_part text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    SET maintenance_work_mem TO '512MB'
    SET statement_timeout TO '0'
    AS $$
DECLARE t text := 'f_' || p_layer; k text;
BEGIN
  IF to_regclass('gis.' || t) IS NULL THEN RAISE EXCEPTION 'layer % has no feature table', p_layer; END IF;
  IF p_part = 'map' THEN
    EXECUTE format('ALTER TABLE gis.%I ADD PRIMARY KEY (feature_id)', t);
    EXECUTE format('CREATE INDEX %I ON gis.%I USING gist (min_zoom, geom_3857)', t || '_tile', t);
    EXECUTE format('ANALYZE gis.%I', t);
  ELSIF p_part = 'props' THEN
    EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON gis.%I USING gin (properties jsonb_path_ops)', t || '_props', t);
  ELSIF p_part = 'search' THEN
    EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON gis.%I USING gin ((properties::text) gin_trgm_ops)', t || '_search', t);
  ELSIF p_part = 'plotno' THEN
    SELECT COALESCE((SELECT a ->> 'name' FROM jsonb_array_elements(l.attributes) a
                      WHERE lower(a ->> 'name') IN ('plot_no', 'plotno', 'plot no') LIMIT 1), 'Plot_No')
      INTO k FROM gis.layers l WHERE l.layer_id = p_layer;
    EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON gis.%I (lower(btrim(properties ->> %L::text)))', t || '_plotno', t, COALESCE(k, 'Plot_No'));
  ELSE
    RAISE EXCEPTION 'unknown index part %', p_part;
  END IF;
END $$;

CREATE FUNCTION gis.stage_create(p_import bigint) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE r text := 'r' || p_import; z text := 'z' || p_import;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM gis.imports WHERE import_id = p_import AND status IN ('QUEUED', 'RUNNING')) THEN
    RAISE EXCEPTION 'import % is not waiting or running', p_import;
  END IF;
  EXECUTE format('DROP TABLE IF EXISTS gis_stage.%I, gis_stage.%I', r, z);
  EXECUTE format('CREATE UNLOGGED TABLE gis_stage.%I (fid bigint NOT NULL, source_no int NOT NULL, family smallint NOT NULL,
                  cx float8 NOT NULL, cy float8 NOT NULL, size float8 NOT NULL, geojson text NOT NULL, properties jsonb NOT NULL)', r);
  EXECUTE format('CREATE UNLOGGED TABLE gis_stage.%I (fid bigint NOT NULL, zoom smallint NOT NULL)', z);
  EXECUTE format('GRANT SELECT, INSERT ON gis_stage.%I TO portal_app', r);
  EXECUTE format('GRANT SELECT, INSERT, TRUNCATE ON gis_stage.%I TO portal_app', z);
END $$;

CREATE FUNCTION gis.stage_drop(p_import bigint) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM gis.imports WHERE import_id = p_import AND status = 'RUNNING') THEN RETURN false; END IF;
  EXECUTE format('DROP TABLE IF EXISTS gis_stage.%I, gis_stage.%I', 'r' || p_import, 'z' || p_import);
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION gis.dataset_guard() FROM PUBLIC;

REVOKE ALL ON FUNCTION gis.import_geometry(p_geojson text, p_family integer, OUT g public.geometry, OUT g3857 public.geometry, OUT cx double precision, OUT cy double precision, OUT size double precision) FROM PUBLIC;
GRANT ALL ON FUNCTION gis.import_geometry(p_geojson text, p_family integer, OUT g public.geometry, OUT g3857 public.geometry, OUT cx double precision, OUT cy double precision, OUT size double precision) TO portal_app;

REVOKE ALL ON FUNCTION gis.layer_mvt(z integer, x integer, y integer, query_params json) FROM PUBLIC;
GRANT ALL ON FUNCTION gis.layer_mvt(z integer, x integer, y integer, query_params json) TO portal_tiles;
GRANT ALL ON FUNCTION gis.layer_mvt(z integer, x integer, y integer, query_params json) TO portal_app;

REVOKE ALL ON FUNCTION gis.layer_table_create(p_layer bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION gis.layer_table_create(p_layer bigint) TO portal_app;

REVOKE ALL ON FUNCTION gis.layer_table_drop(p_layer bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION gis.layer_table_drop(p_layer bigint) TO portal_app;

REVOKE ALL ON FUNCTION gis.layer_table_fill(p_layer bigint, p_import bigint, p_source integer, p_family integer) FROM PUBLIC;
GRANT ALL ON FUNCTION gis.layer_table_fill(p_layer bigint, p_import bigint, p_source integer, p_family integer) TO portal_app;

REVOKE ALL ON FUNCTION gis.layer_table_index(p_layer bigint, p_part text) FROM PUBLIC;
GRANT ALL ON FUNCTION gis.layer_table_index(p_layer bigint, p_part text) TO portal_app;

REVOKE ALL ON FUNCTION gis.stage_create(p_import bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION gis.stage_create(p_import bigint) TO portal_app;

REVOKE ALL ON FUNCTION gis.stage_drop(p_import bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION gis.stage_drop(p_import bigint) TO portal_app;

COMMIT;
