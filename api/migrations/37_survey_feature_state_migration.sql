-- survey.feature_state: the current state of each plot a survey touched.
BEGIN;

CREATE TABLE survey.feature_state (
    layer_id bigint NOT NULL,
    feature_id bigint NOT NULL,
    scheme_cd integer NOT NULL,
    status text NOT NULL,
    current_values jsonb,
    current_geometry public.geometry(Geometry,4326),
    current_geom_3857 public.geometry(Geometry,3857),
    version integer DEFAULT 0 NOT NULL,
    last_submission_id bigint NOT NULL,
    last_approved_id bigint,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    origin_submission_id bigint,
    parent_feature_id bigint,
    gone_submission_id bigint,
    last_surveyed_id bigint,
    CONSTRAINT feature_state_current_values_check CHECK (((current_values IS NULL) OR (jsonb_typeof(current_values) = 'object'::text))),
    CONSTRAINT feature_state_status_check CHECK ((status = ANY (ARRAY['SUBMITTED'::text, 'APPROVED'::text, 'RETURNED'::text, 'REJECTED'::text]))),
    CONSTRAINT feature_state_version_check CHECK ((version >= 0))
);

ALTER TABLE ONLY survey.feature_state
    ADD CONSTRAINT feature_state_pkey PRIMARY KEY (layer_id, feature_id);

CREATE INDEX feature_state_geom ON survey.feature_state USING gist (current_geom_3857) WHERE (current_geom_3857 IS NOT NULL);

CREATE INDEX feature_state_origin ON survey.feature_state USING btree (origin_submission_id) WHERE (origin_submission_id IS NOT NULL);

CREATE INDEX feature_state_parent ON survey.feature_state USING btree (layer_id, parent_feature_id) WHERE (parent_feature_id IS NOT NULL);

CREATE INDEX feature_state_progress ON survey.feature_state USING btree (scheme_cd, status);

GRANT SELECT,INSERT,UPDATE ON TABLE survey.feature_state TO portal_app;

ALTER TABLE ONLY survey.feature_state
    ADD CONSTRAINT feature_state_gone_submission_id_fkey FOREIGN KEY (gone_submission_id) REFERENCES survey.submissions(submission_id);

ALTER TABLE ONLY survey.feature_state
    ADD CONSTRAINT feature_state_last_approved_id_fkey FOREIGN KEY (last_approved_id) REFERENCES survey.submissions(submission_id);

ALTER TABLE ONLY survey.feature_state
    ADD CONSTRAINT feature_state_last_submission_id_fkey FOREIGN KEY (last_submission_id) REFERENCES survey.submissions(submission_id);

ALTER TABLE ONLY survey.feature_state
    ADD CONSTRAINT feature_state_last_surveyed_id_fkey FOREIGN KEY (last_surveyed_id) REFERENCES survey.submissions(submission_id);

ALTER TABLE ONLY survey.feature_state
    ADD CONSTRAINT feature_state_layer_id_fkey FOREIGN KEY (layer_id) REFERENCES gis.layers(layer_id);

ALTER TABLE ONLY survey.feature_state
    ADD CONSTRAINT feature_state_origin_submission_id_fkey FOREIGN KEY (origin_submission_id) REFERENCES survey.submissions(submission_id);

CREATE TRIGGER trg_feature_state_no_delete BEFORE DELETE ON survey.feature_state FOR EACH ROW EXECUTE FUNCTION survey.block_change();

CREATE TRIGGER trg_feature_state_prepare BEFORE INSERT OR UPDATE ON survey.feature_state FOR EACH ROW EXECUTE FUNCTION survey.feature_state_prepare();

CREATE TRIGGER trg_feature_state_touch_layer AFTER INSERT OR UPDATE ON survey.feature_state FOR EACH ROW WHEN (((new.current_values IS NOT NULL) OR (new.current_geometry IS NOT NULL))) EXECUTE FUNCTION survey.feature_state_touch_layer();

CREATE TRIGGER trg_no_truncate BEFORE TRUNCATE ON survey.feature_state FOR EACH STATEMENT EXECUTE FUNCTION survey.block_change();

COMMIT;
