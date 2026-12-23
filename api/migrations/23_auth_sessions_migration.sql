-- auth.sessions: web and app sign-ins (cookie session or rotating refresh token), with the role and place in force.
BEGIN;

CREATE TABLE auth.sessions (
    session_id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id bigint NOT NULL,
    refresh_hash bytea NOT NULL,
    prev_refresh_hash bytea,
    ip_address inet,
    user_agent_hash bytea,
    device_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_seen_at timestamp with time zone DEFAULT now() NOT NULL,
    idle_expires_at timestamp with time zone NOT NULL,
    absolute_expires_at timestamp with time zone NOT NULL,
    revoked_at timestamp with time zone,
    revoked_reason text,
    rotated_at timestamp with time zone,
    channel text DEFAULT 'WEB'::text NOT NULL,
    assignment_id bigint NOT NULL,
    place_bk bigint,
    CONSTRAINT ck_sessions_channel CHECK (((channel = ANY (ARRAY['WEB'::text, 'MOBILE'::text])) AND ((channel = 'WEB'::text) OR (device_id IS NOT NULL))))
);

ALTER TABLE ONLY auth.sessions
    ADD CONSTRAINT sessions_pkey PRIMARY KEY (session_id);

ALTER TABLE ONLY auth.sessions
    ADD CONSTRAINT sessions_refresh_hash_key UNIQUE (refresh_hash);

CREATE INDEX ix_sessions_assignment ON auth.sessions USING btree (assignment_id);

CREATE INDEX ix_sessions_prev_refresh ON auth.sessions USING btree (prev_refresh_hash) WHERE (prev_refresh_hash IS NOT NULL);

CREATE INDEX ix_sessions_user_live ON auth.sessions USING btree (user_id) WHERE (revoked_at IS NULL);

GRANT SELECT,INSERT,UPDATE ON TABLE auth.sessions TO portal_auth_svc;

ALTER TABLE ONLY auth.sessions
    ADD CONSTRAINT sessions_assignment_id_fkey FOREIGN KEY (assignment_id) REFERENCES master.role_assignments(assignment_id);

ALTER TABLE ONLY auth.sessions
    ADD CONSTRAINT sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(user_id);

CREATE TRIGGER trg_audit AFTER INSERT OR DELETE OR UPDATE ON auth.sessions FOR EACH ROW EXECUTE FUNCTION audit.row_change('session_id', 'refresh_hash,prev_refresh_hash,last_seen_at,idle_expires_at');

CREATE TRIGGER trg_session_assignment_guard BEFORE INSERT OR UPDATE OF assignment_id, user_id ON auth.sessions FOR EACH ROW EXECUTE FUNCTION auth.session_assignment_guard();

COMMIT;
