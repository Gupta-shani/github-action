-- survey.log: the forever log of survey events (append only).
BEGIN;

CREATE TABLE survey.log (
    log_id bigint NOT NULL,
    occurred_at timestamp with time zone DEFAULT now() NOT NULL,
    event text NOT NULL,
    scheme_cd integer,
    layer_id bigint,
    feature_id bigint,
    submission_id bigint,
    form_id bigint,
    user_id bigint,
    role_id bigint,
    session_id uuid,
    request_id uuid,
    channel text,
    device_id text,
    ip_address inet,
    reason text,
    detail jsonb DEFAULT '{}'::jsonb NOT NULL,
    CONSTRAINT log_channel_check CHECK ((channel = ANY (ARRAY['WEB'::text, 'MOBILE'::text, 'SYSTEM'::text]))),
    CONSTRAINT log_detail_check CHECK ((jsonb_typeof(detail) = 'object'::text)),
    CONSTRAINT log_event_check CHECK ((event = ANY (ARRAY['SUBMITTED'::text, 'RESUBMITTED'::text, 'AUTO_APPROVED'::text, 'REVIEW_APPROVED'::text, 'REVIEW_RETURNED'::text, 'REVIEW_REJECTED'::text, 'REVIEW_MODE_ON'::text, 'REVIEW_MODE_OFF'::text, 'FORM_SAVED'::text, 'FORM_PUBLISHED'::text, 'FORM_DISCARDED'::text, 'PHOTO_UPLOADED'::text, 'SIGNED_IN'::text, 'SIGNED_OUT'::text, 'REFUSED'::text, 'CONFLICT'::text, 'FILE_REPLACED'::text, 'REVIEWER_ADDED'::text, 'REVIEWER_REMOVED'::text, 'REVIEWERS_ASSIGNED'::text]))),
    CONSTRAINT log_reason_check CHECK ((char_length(reason) <= 2000))
);

ALTER TABLE survey.log ALTER COLUMN log_id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME survey.log_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

ALTER TABLE ONLY survey.log
    ADD CONSTRAINT log_pkey PRIMARY KEY (log_id);

CREATE INDEX log_plot ON survey.log USING btree (layer_id, feature_id, log_id) WHERE (feature_id IS NOT NULL);

CREATE INDEX log_review_mode ON survey.log USING btree (scheme_cd, log_id DESC) WHERE (event = ANY (ARRAY['REVIEW_MODE_ON'::text, 'REVIEW_MODE_OFF'::text]));

CREATE INDEX log_scheme ON survey.log USING btree (scheme_cd, event, log_id DESC);

CREATE INDEX log_submission ON survey.log USING btree (submission_id) WHERE (submission_id IS NOT NULL);

CREATE INDEX log_time ON survey.log USING btree (occurred_at DESC);

CREATE INDEX log_user ON survey.log USING btree (user_id, occurred_at DESC);

GRANT SELECT,INSERT ON TABLE survey.log TO portal_app;

CREATE TRIGGER trg_append_only BEFORE DELETE OR UPDATE ON survey.log FOR EACH ROW EXECUTE FUNCTION survey.block_change();

CREATE TRIGGER trg_log_user BEFORE INSERT ON survey.log FOR EACH ROW EXECUTE FUNCTION survey.log_user();

CREATE TRIGGER trg_no_truncate BEFORE TRUNCATE ON survey.log FOR EACH STATEMENT EXECUTE FUNCTION survey.block_change();

COMMIT;
