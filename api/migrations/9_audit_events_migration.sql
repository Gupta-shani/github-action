-- audit.events: one row per thing that happened (sign-in, request, action), kept for a year, never edited.
BEGIN;

CREATE TABLE audit.events (
    event_id bigint NOT NULL,
    occurred_at timestamp with time zone DEFAULT now() NOT NULL,
    request_id uuid,
    session_id uuid,
    user_id bigint,
    category text NOT NULL,
    event_type text NOT NULL,
    outcome text NOT NULL,
    resource_id bigint,
    resource_action_mapping_id bigint,
    ip_address inet,
    user_agent text,
    forwarded_for text,
    detail jsonb DEFAULT '{}'::jsonb NOT NULL,
    screen_name text,
    CONSTRAINT events_single_category_check CHECK ((category = ANY (ARRAY['AUTH'::text, 'DECISION'::text, 'DATA'::text, 'EXPORT'::text, 'ADMIN'::text, 'SYSTEM'::text]))),
    CONSTRAINT events_single_outcome_check CHECK ((outcome = ANY (ARRAY['SUCCESS'::text, 'DENIED'::text, 'FAILURE'::text])))
);

ALTER TABLE audit.events ALTER COLUMN event_id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME audit.events_single_event_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

ALTER TABLE ONLY audit.events
    ADD CONSTRAINT events_pkey PRIMARY KEY (event_id);

CREATE INDEX ix_ev_ip ON audit.events USING btree (ip_address, occurred_at DESC);

CREATE INDEX ix_ev_occurred ON audit.events USING btree (occurred_at);

CREATE INDEX ix_ev_request ON audit.events USING btree (request_id) WHERE (request_id IS NOT NULL);

CREATE INDEX ix_ev_session ON audit.events USING btree (session_id) WHERE (session_id IS NOT NULL);

CREATE INDEX ix_ev_type ON audit.events USING btree (category, event_type, occurred_at DESC);

CREATE INDEX ix_ev_user ON audit.events USING btree (user_id, occurred_at DESC);

CREATE TRIGGER trg_ev_immutable BEFORE DELETE OR UPDATE ON audit.events FOR EACH ROW EXECUTE FUNCTION audit.block_mutation();

CREATE TRIGGER trg_ev_notrunc BEFORE TRUNCATE ON audit.events FOR EACH STATEMENT EXECUTE FUNCTION audit.block_mutation();

CREATE TRIGGER trg_survey_sign_in AFTER INSERT ON audit.events FOR EACH ROW WHEN ((new.event_type = ANY (ARRAY['LOGIN_SUCCESS'::text, 'LOGOUT'::text, 'SESSION_ENDED'::text]))) EXECUTE FUNCTION survey.copy_sign_in();

COMMIT;
