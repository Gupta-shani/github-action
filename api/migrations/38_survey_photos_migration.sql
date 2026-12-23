-- survey.photos: photos of surveys, stored in the object store.
BEGIN;

CREATE TABLE survey.photos (
    photo_id bigint NOT NULL,
    upload_uuid uuid NOT NULL,
    layer_id bigint NOT NULL,
    feature_id bigint,
    scheme_cd integer NOT NULL,
    submission_id bigint,
    field_key text NOT NULL,
    storage_key text NOT NULL,
    mime_type text NOT NULL,
    size_bytes integer NOT NULL,
    sha256 text NOT NULL,
    width_px integer,
    height_px integer,
    taken_at timestamp with time zone,
    capture_location public.geometry(Point,4326),
    bearing_deg real,
    uploaded_by bigint NOT NULL,
    session_id uuid NOT NULL,
    device_id text,
    uploaded_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT photos_bearing_deg_check CHECK (((bearing_deg >= (0)::double precision) AND (bearing_deg < (360)::double precision))),
    CONSTRAINT photos_field_key_check CHECK ((field_key ~ '^[a-z][a-z0-9_]{0,62}$'::text)),
    CONSTRAINT photos_height_px_check CHECK ((height_px > 0)),
    CONSTRAINT photos_mime_type_check CHECK ((mime_type = ANY (ARRAY['image/jpeg'::text, 'image/png'::text, 'image/webp'::text]))),
    CONSTRAINT photos_sha256_check CHECK ((sha256 ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT photos_size_bytes_check CHECK (((size_bytes >= 1) AND (size_bytes <= 10485760))),
    CONSTRAINT photos_width_px_check CHECK ((width_px > 0))
);

ALTER TABLE survey.photos ALTER COLUMN photo_id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME survey.photos_photo_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

ALTER TABLE ONLY survey.photos
    ADD CONSTRAINT photos_pkey PRIMARY KEY (photo_id);

ALTER TABLE ONLY survey.photos
    ADD CONSTRAINT photos_storage_key_key UNIQUE (storage_key);

ALTER TABLE ONLY survey.photos
    ADD CONSTRAINT photos_upload_uuid_key UNIQUE (upload_uuid);

CREATE INDEX photos_plot ON survey.photos USING btree (layer_id, feature_id, uploaded_at DESC);

CREATE INDEX photos_submission ON survey.photos USING btree (submission_id);

CREATE INDEX photos_unlinked ON survey.photos USING btree (uploaded_at) WHERE (submission_id IS NULL);

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE survey.photos TO portal_app;

ALTER TABLE ONLY survey.photos
    ADD CONSTRAINT photos_layer_id_fkey FOREIGN KEY (layer_id) REFERENCES gis.layers(layer_id);

ALTER TABLE ONLY survey.photos
    ADD CONSTRAINT photos_submission_id_fkey FOREIGN KEY (submission_id) REFERENCES survey.submissions(submission_id);

ALTER TABLE ONLY survey.photos
    ADD CONSTRAINT photos_uploaded_by_fkey FOREIGN KEY (uploaded_by) REFERENCES auth.users(user_id);

CREATE TRIGGER trg_no_truncate BEFORE TRUNCATE ON survey.photos FOR EACH STATEMENT EXECUTE FUNCTION survey.block_change();

CREATE TRIGGER trg_photos_guard BEFORE DELETE OR UPDATE ON survey.photos FOR EACH ROW EXECUTE FUNCTION survey.photos_guard();

COMMIT;
