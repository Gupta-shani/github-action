-- gis.layers: the layers of a file, each with its own feature table, style and attributes.
BEGIN;

CREATE TABLE gis.layers (
    layer_id bigint NOT NULL,
    dataset_id bigint NOT NULL,
    import_id bigint,
    name text NOT NULL,
    source_layer text NOT NULL,
    geometry_type text NOT NULL,
    feature_count bigint DEFAULT 0 NOT NULL,
    bbox public.geometry(Polygon,4326),
    attributes jsonb DEFAULT '[]'::jsonb NOT NULL,
    style jsonb DEFAULT '{}'::jsonb NOT NULL,
    style_version integer DEFAULT 1 NOT NULL,
    style_updated_by bigint,
    style_updated_at timestamp with time zone,
    z_order integer DEFAULT 0 NOT NULL,
    is_live boolean DEFAULT true NOT NULL,
    attribute_values jsonb DEFAULT '{}'::jsonb NOT NULL,
    survey_version integer DEFAULT 0 NOT NULL,
    CONSTRAINT layers_attributes_check CHECK ((jsonb_typeof(attributes) = 'array'::text)),
    CONSTRAINT layers_geometry_type_check CHECK ((geometry_type = ANY (ARRAY['POINT'::text, 'LINE'::text, 'POLYGON'::text]))),
    CONSTRAINT layers_import_check CHECK (((import_id IS NOT NULL) OR (source_layer = 'survey'::text))),
    CONSTRAINT layers_name_check CHECK (((char_length(name) >= 1) AND (char_length(name) <= 200))),
    CONSTRAINT layers_style_check CHECK ((jsonb_typeof(style) = 'object'::text))
);

ALTER TABLE gis.layers ALTER COLUMN layer_id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME gis.layers_layer_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

ALTER TABLE ONLY gis.layers
    ADD CONSTRAINT layers_pkey PRIMARY KEY (layer_id);

CREATE INDEX ix_layers_dataset ON gis.layers USING btree (dataset_id) WHERE is_live;

GRANT SELECT,INSERT,UPDATE ON TABLE gis.layers TO portal_app;

ALTER TABLE ONLY gis.layers
    ADD CONSTRAINT layers_dataset_id_fkey FOREIGN KEY (dataset_id) REFERENCES gis.datasets(dataset_id);

ALTER TABLE ONLY gis.layers
    ADD CONSTRAINT layers_import_id_fkey FOREIGN KEY (import_id) REFERENCES gis.imports(import_id);

ALTER TABLE ONLY gis.layers
    ADD CONSTRAINT layers_style_updated_by_fkey FOREIGN KEY (style_updated_by) REFERENCES auth.users(user_id);

CREATE TRIGGER trg_audit AFTER INSERT OR DELETE OR UPDATE ON gis.layers FOR EACH ROW EXECUTE FUNCTION audit.row_change('layer_id', 'attributes,attribute_values');

COMMIT;
