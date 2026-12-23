-- gis.villages: a village with its tehsil and the file it was uploaded with.
BEGIN;

CREATE TABLE gis.villages (
    village_id bigint NOT NULL,
    name text NOT NULL,
    description text,
    status text DEFAULT 'ACTIVE'::text NOT NULL,
    boundary public.geometry(MultiPolygon,4326) NOT NULL,
    source_format text NOT NULL,
    original_filename text NOT NULL,
    file_size bigint NOT NULL,
    file_sha256 bytea NOT NULL,
    created_by bigint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by bigint,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_by bigint,
    deleted_at timestamp with time zone,
    tehsil_code text,
    place_cd integer GENERATED ALWAYS AS ((- (village_id)::integer)) STORED,
    CONSTRAINT villages_boundary_check CHECK ((NOT public.st_isempty(boundary))),
    CONSTRAINT villages_description_check CHECK ((char_length(description) <= 2000)),
    CONSTRAINT villages_file_size_check CHECK ((file_size > 0)),
    CONSTRAINT villages_name_check CHECK (((char_length(btrim(name)) >= 1) AND (char_length(btrim(name)) <= 200))),
    CONSTRAINT villages_original_filename_check CHECK ((char_length(original_filename) <= 255)),
    CONSTRAINT villages_source_format_check CHECK ((source_format = ANY (ARRAY['SHAPEFILE'::text, 'KML'::text, 'KMZ'::text, 'GEOJSON'::text]))),
    CONSTRAINT villages_status_check CHECK ((status = ANY (ARRAY['ACTIVE'::text, 'DELETED'::text]))),
    CONSTRAINT villages_tehsil_code_check CHECK ((char_length(tehsil_code) <= 50))
);

ALTER TABLE gis.villages ALTER COLUMN village_id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME gis.villages_village_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

COMMENT ON COLUMN gis.villages.place_cd IS 'The village as a place: minus village_id. Used wherever a scheme code is (files, surveys, reviewers, access).';

ALTER TABLE ONLY gis.villages
    ADD CONSTRAINT villages_pkey PRIMARY KEY (village_id);

CREATE INDEX villages_boundary ON gis.villages USING gist (boundary) WHERE (status <> 'DELETED'::text);

CREATE UNIQUE INDEX villages_place_cd ON gis.villages USING btree (place_cd);

GRANT SELECT,INSERT,UPDATE ON TABLE gis.villages TO portal_app;

GRANT SELECT(village_id) ON TABLE gis.villages TO portal_auth_svc;

GRANT SELECT(name) ON TABLE gis.villages TO portal_auth_svc;

GRANT SELECT(status) ON TABLE gis.villages TO portal_auth_svc;
GRANT SELECT(status) ON TABLE gis.villages TO portal_app;

GRANT SELECT(tehsil_code) ON TABLE gis.villages TO portal_auth_svc;

GRANT SELECT(place_cd) ON TABLE gis.villages TO portal_auth_svc;
GRANT SELECT(place_cd) ON TABLE gis.villages TO portal_app;

ALTER TABLE ONLY gis.villages
    ADD CONSTRAINT villages_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(user_id);

ALTER TABLE ONLY gis.villages
    ADD CONSTRAINT villages_deleted_by_fkey FOREIGN KEY (deleted_by) REFERENCES auth.users(user_id);

ALTER TABLE ONLY gis.villages
    ADD CONSTRAINT villages_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES auth.users(user_id);

CREATE TRIGGER trg_audit AFTER INSERT OR DELETE OR UPDATE ON gis.villages FOR EACH ROW EXECUTE FUNCTION audit.row_change('village_id', 'boundary');

COMMIT;
