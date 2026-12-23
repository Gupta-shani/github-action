-- gis.basemaps: the background maps (XYZ tiles) people can choose, with the ones every install starts with.
BEGIN;

CREATE TABLE gis.basemaps (
    basemap_id bigint NOT NULL,
    code text NOT NULL,
    name text NOT NULL,
    kind text NOT NULL,
    url text NOT NULL,
    overlay_url text,
    attribution text NOT NULL,
    category text DEFAULT 'STREET'::text NOT NULL,
    tile_size smallint DEFAULT 256 NOT NULL,
    max_zoom smallint DEFAULT 19 NOT NULL,
    encoding text,
    is_default boolean DEFAULT false NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    CONSTRAINT basemaps_attribution_check CHECK ((char_length(attribution) <= 300)),
    CONSTRAINT basemaps_category_check CHECK ((category = ANY (ARRAY['STREET'::text, 'SATELLITE'::text, 'TERRAIN'::text, 'OTHER'::text]))),
    CONSTRAINT basemaps_code_check CHECK ((code ~ '^[a-z][a-z0-9_]{1,40}$'::text)),
    CONSTRAINT basemaps_encoding_check CHECK ((encoding = ANY (ARRAY['terrarium'::text, 'mapbox'::text]))),
    CONSTRAINT basemaps_kind_check CHECK ((kind = ANY (ARRAY['XYZ'::text, 'WMS'::text, 'TERRAIN'::text]))),
    CONSTRAINT basemaps_max_zoom_check CHECK (((max_zoom >= 1) AND (max_zoom <= 24))),
    CONSTRAINT basemaps_name_check CHECK (((char_length(name) >= 1) AND (char_length(name) <= 80))),
    CONSTRAINT basemaps_overlay_url_check CHECK (((overlay_url ~ '^https://[^\s]+$'::text) AND (char_length(overlay_url) <= 1000))),
    CONSTRAINT basemaps_tile_size_check CHECK ((tile_size = ANY (ARRAY[256, 512]))),
    CONSTRAINT basemaps_url_check CHECK (((url ~ '^https://[^\s]+$'::text) AND (char_length(url) <= 1000)))
);

ALTER TABLE gis.basemaps ALTER COLUMN basemap_id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME gis.basemaps_basemap_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

-- Rows every installation starts with.
INSERT INTO gis.basemaps (basemap_id, code, name, kind, url, overlay_url, attribution, category, tile_size, max_zoom, encoding, is_default, is_active, sort_order) OVERRIDING SYSTEM VALUE VALUES (1, 'osm_streets', 'Streets (OpenStreetMap)', 'XYZ', 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', NULL, '© OpenStreetMap contributors', 'STREET', 256, 19, NULL, true, true, 10) ON CONFLICT DO NOTHING;
INSERT INTO gis.basemaps (basemap_id, code, name, kind, url, overlay_url, attribution, category, tile_size, max_zoom, encoding, is_default, is_active, sort_order) OVERRIDING SYSTEM VALUE VALUES (2, 'esri_imagery', 'Satellite', 'XYZ', 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', NULL, 'Imagery © Esri, Maxar, Earthstar Geographics', 'SATELLITE', 256, 19, NULL, false, true, 20) ON CONFLICT DO NOTHING;
INSERT INTO gis.basemaps (basemap_id, code, name, kind, url, overlay_url, attribution, category, tile_size, max_zoom, encoding, is_default, is_active, sort_order) OVERRIDING SYSTEM VALUE VALUES (3, 'esri_hybrid', 'Satellite with labels', 'XYZ', 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', 'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', 'Imagery © Esri, Maxar, Earthstar Geographics', 'SATELLITE', 256, 19, NULL, false, true, 30) ON CONFLICT DO NOTHING;
INSERT INTO gis.basemaps (basemap_id, code, name, kind, url, overlay_url, attribution, category, tile_size, max_zoom, encoding, is_default, is_active, sort_order) OVERRIDING SYSTEM VALUE VALUES (4, 'esri_topo', 'Topographic', 'XYZ', 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}', NULL, '© Esri, HERE, Garmin, FAO, NOAA, USGS', 'TERRAIN', 256, 19, NULL, false, true, 40) ON CONFLICT DO NOTHING;
INSERT INTO gis.basemaps (basemap_id, code, name, kind, url, overlay_url, attribution, category, tile_size, max_zoom, encoding, is_default, is_active, sort_order) OVERRIDING SYSTEM VALUE VALUES (5, 'esri_light', 'Light grey', 'XYZ', 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}', 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}', '© Esri, HERE, Garmin, OpenStreetMap contributors', 'STREET', 256, 16, NULL, false, true, 50) ON CONFLICT DO NOTHING;
INSERT INTO gis.basemaps (basemap_id, code, name, kind, url, overlay_url, attribution, category, tile_size, max_zoom, encoding, is_default, is_active, sort_order) OVERRIDING SYSTEM VALUE VALUES (6, 'esri_dark', 'Dark grey', 'XYZ', 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}', 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}', '© Esri, HERE, Garmin, OpenStreetMap contributors', 'STREET', 256, 16, NULL, false, true, 60) ON CONFLICT DO NOTHING;
INSERT INTO gis.basemaps (basemap_id, code, name, kind, url, overlay_url, attribution, category, tile_size, max_zoom, encoding, is_default, is_active, sort_order) OVERRIDING SYSTEM VALUE VALUES (7, 'terrain_dem', 'Elevation (3D terrain)', 'TERRAIN', 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png', NULL, 'Elevation: Mapzen, AWS Terrain Tiles', 'TERRAIN', 256, 15, 'terrarium', false, true, 900) ON CONFLICT DO NOTHING;

SELECT pg_catalog.setval('gis.basemaps_basemap_id_seq', 7, true);

ALTER TABLE ONLY gis.basemaps
    ADD CONSTRAINT basemaps_code_key UNIQUE (code);

ALTER TABLE ONLY gis.basemaps
    ADD CONSTRAINT basemaps_pkey PRIMARY KEY (basemap_id);

CREATE UNIQUE INDEX uq_basemap_default ON gis.basemaps USING btree ((true)) WHERE (is_default AND is_active);

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE gis.basemaps TO portal_app;

CREATE TRIGGER trg_audit AFTER INSERT OR DELETE OR UPDATE ON gis.basemaps FOR EACH ROW EXECUTE FUNCTION audit.row_change('basemap_id', '');

COMMIT;
