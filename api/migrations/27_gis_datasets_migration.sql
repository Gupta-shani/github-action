-- gis.datasets: a GIS file placed at a scheme (or a village), with its status, extent and feature count.
BEGIN;

CREATE TABLE gis.datasets (
    dataset_id bigint NOT NULL,
    name text NOT NULL,
    description text,
    scheme_cd integer NOT NULL,
    status text DEFAULT 'PROCESSING'::text NOT NULL,
    version integer DEFAULT 0 NOT NULL,
    source_format text,
    original_filename text,
    file_size bigint,
    feature_count bigint DEFAULT 0 NOT NULL,
    bbox public.geometry(Polygon,4326),
    created_by bigint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by bigint,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_by bigint,
    deleted_at timestamp with time zone,
    zone_cd integer,
    CONSTRAINT ck_datasets_name CHECK (((status = 'DELETED'::text) OR (btrim(name) <> ''::text))),
    CONSTRAINT ck_datasets_zone CHECK (((status = 'DELETED'::text) OR (zone_cd IS NOT NULL) OR (scheme_cd < 0))),
    CONSTRAINT datasets_description_check CHECK ((char_length(description) <= 2000)),
    CONSTRAINT datasets_name_check CHECK (((char_length(name) >= 1) AND (char_length(name) <= 200))),
    CONSTRAINT datasets_status_check CHECK ((status = ANY (ARRAY['PROCESSING'::text, 'READY'::text, 'FAILED'::text, 'DELETED'::text])))
);

ALTER TABLE gis.datasets ALTER COLUMN dataset_id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME gis.datasets_dataset_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

ALTER TABLE ONLY gis.datasets
    ADD CONSTRAINT datasets_pkey PRIMARY KEY (dataset_id);

CREATE UNIQUE INDEX datasets_village_file ON gis.datasets USING btree (scheme_cd) WHERE ((scheme_cd < 0) AND (status <> 'DELETED'::text) AND (source_format IS DISTINCT FROM 'SURVEY'::text));

CREATE INDEX ix_datasets_scheme ON gis.datasets USING btree (scheme_cd) WHERE (status <> 'DELETED'::text);

CREATE INDEX ix_datasets_zone ON gis.datasets USING btree (zone_cd) WHERE (status <> 'DELETED'::text);

CREATE UNIQUE INDEX uq_datasets_name ON gis.datasets USING btree (scheme_cd, lower(name)) WHERE (status <> 'DELETED'::text);

GRANT SELECT,INSERT,UPDATE ON TABLE gis.datasets TO portal_app;

GRANT SELECT(scheme_cd) ON TABLE gis.datasets TO portal_auth_svc;

GRANT SELECT(status) ON TABLE gis.datasets TO portal_auth_svc;

ALTER TABLE ONLY gis.datasets
    ADD CONSTRAINT datasets_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(user_id);

ALTER TABLE ONLY gis.datasets
    ADD CONSTRAINT datasets_deleted_by_fkey FOREIGN KEY (deleted_by) REFERENCES auth.users(user_id);

ALTER TABLE ONLY gis.datasets
    ADD CONSTRAINT datasets_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES auth.users(user_id);

CREATE TRIGGER trg_audit AFTER INSERT OR DELETE OR UPDATE ON gis.datasets FOR EACH ROW EXECUTE FUNCTION audit.row_change('dataset_id', '');

CREATE TRIGGER trg_dataset_guard BEFORE INSERT OR UPDATE OF scheme_cd, zone_cd ON gis.datasets FOR EACH ROW EXECUTE FUNCTION gis.dataset_guard();

CREATE TRIGGER trg_notify_change AFTER INSERT OR DELETE OR UPDATE ON gis.datasets FOR EACH STATEMENT EXECUTE FUNCTION master.notify_change();

COMMIT;
