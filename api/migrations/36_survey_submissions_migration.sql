-- survey.submissions: every survey answer and plot change, with its review state.
BEGIN;

CREATE TABLE survey.submissions (
    submission_id bigint NOT NULL,
    client_uuid uuid NOT NULL,
    kind text NOT NULL,
    layer_id bigint NOT NULL,
    feature_id bigint,
    form_id bigint NOT NULL,
    base_version integer DEFAULT 0 NOT NULL,
    resubmits_id bigint,
    zone_cd integer,
    scheme_cd integer NOT NULL,
    village_id bigint,
    visit_no smallint DEFAULT 1 NOT NULL,
    remarks text,
    changes jsonb DEFAULT '{}'::jsonb NOT NULL,
    old_geometry public.geometry(Geometry,4326),
    new_geometry public.geometry(Geometry,4326),
    user_id bigint NOT NULL,
    role_id bigint,
    session_id uuid NOT NULL,
    request_id uuid,
    channel text NOT NULL,
    device_time timestamp with time zone NOT NULL,
    received_at timestamp with time zone DEFAULT now() NOT NULL,
    clock_skew_s integer GENERATED ALWAYS AS ((EXTRACT(epoch FROM (received_at - device_time)))::integer) STORED,
    map_location public.geometry(Point,4326) NOT NULL,
    location public.geometry(Point,4326),
    gps_accuracy_m real,
    gps_fix_time timestamp with time zone,
    is_mock_location boolean DEFAULT false NOT NULL,
    distance_m real,
    inside_feature boolean,
    device_id text,
    app_version text,
    network_type text,
    sent_offline boolean DEFAULT false NOT NULL,
    payload_sha256 text NOT NULL,
    flags text[] DEFAULT '{}'::text[] NOT NULL,
    status text DEFAULT 'SUBMITTED'::text NOT NULL,
    reviewed_by bigint,
    reviewed_at timestamp with time zone,
    review_note text,
    review_channel text,
    plot_no text,
    parts jsonb,
    joined jsonb,
    CONSTRAINT submissions_app_version_check CHECK ((char_length(app_version) <= 40)),
    CONSTRAINT submissions_base_version_check CHECK ((base_version >= 0)),
    CONSTRAINT submissions_changes_check CHECK ((jsonb_typeof(changes) = 'object'::text)),
    CONSTRAINT submissions_channel_check CHECK ((channel = ANY (ARRAY['WEB'::text, 'MOBILE'::text]))),
    CONSTRAINT submissions_check CHECK (((kind = 'NEW_PLOT'::text) = (feature_id IS NULL))),
    CONSTRAINT submissions_check1 CHECK (((kind = 'EDIT'::text) OR (new_geometry IS NOT NULL))),
    CONSTRAINT submissions_check2 CHECK (((old_geometry IS NULL) OR (new_geometry IS NOT NULL))),
    CONSTRAINT submissions_check3 CHECK ((((status = 'SUBMITTED'::text) = (reviewed_at IS NULL)) AND ((status = 'SUBMITTED'::text) = (review_channel IS NULL)))),
    CONSTRAINT submissions_check4 CHECK (((status = ANY (ARRAY['SUBMITTED'::text, 'APPROVED'::text])) OR ((review_note IS NOT NULL) AND (btrim(review_note) <> ''::text)))),
    CONSTRAINT submissions_check5 CHECK (((review_channel = 'SYSTEM'::text) = ((status <> 'SUBMITTED'::text) AND (reviewed_by IS NULL)))),
    CONSTRAINT submissions_check6 CHECK (((review_channel IS DISTINCT FROM 'SYSTEM'::text) OR (status = 'APPROVED'::text))),
    CONSTRAINT submissions_check7 CHECK ((reviewed_by IS DISTINCT FROM user_id)),
    CONSTRAINT submissions_flags_check CHECK ((flags <@ ARRAY['FAR_FROM_FEATURE'::text, 'MOCK_LOCATION'::text, 'POOR_ACCURACY'::text, 'CLOCK_SKEW'::text, 'TOO_FAST'::text, 'PHOTO_LOCATION_MISMATCH'::text, 'STALE_BASE'::text])),
    CONSTRAINT submissions_gps_accuracy_m_check CHECK ((gps_accuracy_m >= (0)::double precision)),
    CONSTRAINT submissions_joined_check CHECK ((((joined IS NOT NULL) = (kind = 'MERGE'::text)) AND (jsonb_typeof(joined) = 'array'::text) AND ((jsonb_array_length(joined) >= 2) AND (jsonb_array_length(joined) <= 10)))),
    CONSTRAINT submissions_kind_check CHECK ((kind = ANY (ARRAY['EDIT'::text, 'NEW_PLOT'::text, 'SPLIT'::text, 'MERGE'::text]))),
    CONSTRAINT submissions_location_check CHECK (((location IS NOT NULL) OR (channel = 'WEB'::text))),
    CONSTRAINT submissions_network_type_check CHECK ((network_type = ANY (ARRAY['WIFI'::text, '5G'::text, '4G'::text, '3G'::text, '2G'::text, 'OFFLINE'::text, 'UNKNOWN'::text]))),
    CONSTRAINT submissions_parts_check CHECK ((((parts IS NOT NULL) = (kind = 'SPLIT'::text)) AND (jsonb_typeof(parts) = 'array'::text) AND ((jsonb_array_length(parts) >= 1) AND (jsonb_array_length(parts) <= 9)))),
    CONSTRAINT submissions_payload_sha256_check CHECK ((payload_sha256 ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT submissions_plot_no_check CHECK ((((kind <> ALL (ARRAY['NEW_PLOT'::text, 'MERGE'::text])) OR (plot_no IS NOT NULL)) AND ((char_length(btrim(plot_no)) >= 1) AND (char_length(btrim(plot_no)) <= 40)))),
    CONSTRAINT submissions_remarks_check CHECK ((char_length(remarks) <= 2000)),
    CONSTRAINT submissions_review_channel_check CHECK ((review_channel = ANY (ARRAY['WEB'::text, 'MOBILE'::text, 'SYSTEM'::text]))),
    CONSTRAINT submissions_review_note_check CHECK ((char_length(review_note) <= 2000)),
    CONSTRAINT submissions_status_check CHECK ((status = ANY (ARRAY['SUBMITTED'::text, 'APPROVED'::text, 'RETURNED'::text, 'REJECTED'::text]))),
    CONSTRAINT submissions_visit_no_check CHECK ((visit_no >= 1))
);

ALTER TABLE survey.submissions ALTER COLUMN submission_id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME survey.submissions_submission_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

ALTER TABLE ONLY survey.submissions
    ADD CONSTRAINT submissions_client_uuid_key UNIQUE (client_uuid);

ALTER TABLE ONLY survey.submissions
    ADD CONSTRAINT submissions_pkey PRIMARY KEY (submission_id);

ALTER TABLE ONLY survey.submissions
    ADD CONSTRAINT submissions_resubmits_id_key UNIQUE (resubmits_id);

CREATE INDEX submissions_changes_trgm ON survey.submissions USING gin (((changes)::text) public.gin_trgm_ops);

CREATE INDEX submissions_flags ON survey.submissions USING gin (flags) WHERE (flags <> '{}'::text[]);

CREATE INDEX submissions_plot ON survey.submissions USING btree (layer_id, feature_id, received_at DESC);

CREATE INDEX submissions_received ON survey.submissions USING btree (received_at DESC, submission_id DESC);

CREATE INDEX submissions_remarks_trgm ON survey.submissions USING gin (remarks public.gin_trgm_ops);

CREATE INDEX submissions_scheme ON survey.submissions USING btree (scheme_cd, status, received_at DESC);

CREATE INDEX submissions_user ON survey.submissions USING btree (user_id, received_at DESC);

CREATE INDEX submissions_user_device_time ON survey.submissions USING btree (user_id, device_time);

CREATE INDEX submissions_waiting ON survey.submissions USING btree (scheme_cd, received_at) WHERE (status = 'SUBMITTED'::text);

GRANT SELECT,INSERT,UPDATE ON TABLE survey.submissions TO portal_app;

GRANT SELECT(scheme_cd) ON TABLE survey.submissions TO portal_auth_svc;

GRANT SELECT(status) ON TABLE survey.submissions TO portal_auth_svc;

ALTER TABLE ONLY survey.submissions
    ADD CONSTRAINT submissions_form_id_fkey FOREIGN KEY (form_id) REFERENCES survey.forms(form_id);

ALTER TABLE ONLY survey.submissions
    ADD CONSTRAINT submissions_layer_id_fkey FOREIGN KEY (layer_id) REFERENCES gis.layers(layer_id);

ALTER TABLE ONLY survey.submissions
    ADD CONSTRAINT submissions_resubmits_id_fkey FOREIGN KEY (resubmits_id) REFERENCES survey.submissions(submission_id);

ALTER TABLE ONLY survey.submissions
    ADD CONSTRAINT submissions_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES auth.users(user_id);

ALTER TABLE ONLY survey.submissions
    ADD CONSTRAINT submissions_role_id_fkey FOREIGN KEY (role_id) REFERENCES master.roles(role_id);

ALTER TABLE ONLY survey.submissions
    ADD CONSTRAINT submissions_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(user_id);

ALTER TABLE ONLY survey.submissions
    ADD CONSTRAINT submissions_village_id_fkey FOREIGN KEY (village_id) REFERENCES gis.villages(village_id);

CREATE TRIGGER trg_no_truncate BEFORE TRUNCATE ON survey.submissions FOR EACH STATEMENT EXECUTE FUNCTION survey.block_change();

CREATE TRIGGER trg_submissions_guard BEFORE DELETE OR UPDATE ON survey.submissions FOR EACH ROW EXECUTE FUNCTION survey.submissions_guard();

COMMIT;
