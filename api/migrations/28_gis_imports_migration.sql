-- gis.imports: each upload of a GIS file: the stored original, progress, outcome and warnings.
BEGIN;

CREATE TABLE gis.imports (
    import_id bigint NOT NULL,
    dataset_id bigint NOT NULL,
    version integer NOT NULL,
    status text DEFAULT 'QUEUED'::text NOT NULL,
    stage text DEFAULT 'Waiting to start'::text NOT NULL,
    progress smallint DEFAULT 0 NOT NULL,
    source_format text NOT NULL,
    original_filename text NOT NULL,
    storage_key text NOT NULL,
    file_size bigint NOT NULL,
    file_sha256 bytea NOT NULL,
    source_crs text,
    feature_count bigint,
    skipped_count bigint,
    warnings jsonb DEFAULT '[]'::jsonb NOT NULL,
    source_entries jsonb DEFAULT '[]'::jsonb NOT NULL,
    error text,
    created_by bigint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    started_at timestamp with time zone,
    finished_at timestamp with time zone,
    CONSTRAINT imports_file_size_check CHECK ((file_size > 0)),
    CONSTRAINT imports_original_filename_check CHECK ((char_length(original_filename) <= 255)),
    CONSTRAINT imports_progress_check CHECK (((progress >= 0) AND (progress <= 100))),
    CONSTRAINT imports_source_format_check CHECK ((source_format = ANY (ARRAY['SHAPEFILE'::text, 'KML'::text, 'KMZ'::text, 'GEOJSON'::text]))),
    CONSTRAINT imports_status_check CHECK ((status = ANY (ARRAY['QUEUED'::text, 'RUNNING'::text, 'DONE'::text, 'FAILED'::text])))
);

ALTER TABLE gis.imports ALTER COLUMN import_id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME gis.imports_import_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

ALTER TABLE ONLY gis.imports
    ADD CONSTRAINT imports_dataset_id_version_key UNIQUE (dataset_id, version);

ALTER TABLE ONLY gis.imports
    ADD CONSTRAINT imports_pkey PRIMARY KEY (import_id);

CREATE UNIQUE INDEX uq_imports_open ON gis.imports USING btree (dataset_id) WHERE (status = ANY (ARRAY['QUEUED'::text, 'RUNNING'::text]));

GRANT SELECT,INSERT,UPDATE ON TABLE gis.imports TO portal_app;

ALTER TABLE ONLY gis.imports
    ADD CONSTRAINT imports_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(user_id);

ALTER TABLE ONLY gis.imports
    ADD CONSTRAINT imports_dataset_id_fkey FOREIGN KEY (dataset_id) REFERENCES gis.datasets(dataset_id);

CREATE TRIGGER trg_audit AFTER INSERT OR DELETE OR UPDATE ON gis.imports FOR EACH ROW EXECUTE FUNCTION audit.row_change('import_id', 'stage,progress');

COMMIT;
