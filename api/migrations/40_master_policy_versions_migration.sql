-- master.policy_versions: the versions of a policy; one is current.
BEGIN;

CREATE TABLE master.policy_versions (
    version_id bigint NOT NULL,
    policy_id bigint NOT NULL,
    version_no integer NOT NULL,
    condition jsonb NOT NULL,
    obligations jsonb DEFAULT '{}'::jsonb NOT NULL,
    content_hash bytea NOT NULL,
    status text DEFAULT 'ACTIVE'::text NOT NULL,
    authored_by bigint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    activated_at timestamp with time zone,
    retired_at timestamp with time zone,
    change_reason text NOT NULL,
    CONSTRAINT policy_versions_condition_check CHECK (master.condition_is_valid(condition)),
    CONSTRAINT policy_versions_status_check CHECK ((status = ANY (ARRAY['ACTIVE'::text, 'RETIRED'::text])))
);

ALTER TABLE master.policy_versions ALTER COLUMN version_id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME master.policy_versions_version_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

ALTER TABLE ONLY master.policy_versions
    ADD CONSTRAINT policy_versions_pkey PRIMARY KEY (version_id);

ALTER TABLE ONLY master.policy_versions
    ADD CONSTRAINT policy_versions_policy_id_version_no_key UNIQUE (policy_id, version_no);

CREATE UNIQUE INDEX uq_one_active_version ON master.policy_versions USING btree (policy_id) WHERE (status = 'ACTIVE'::text);

GRANT SELECT ON TABLE master.policy_versions TO portal_app;
GRANT SELECT,INSERT,UPDATE ON TABLE master.policy_versions TO portal_auth_svc;

ALTER TABLE ONLY master.policy_versions
    ADD CONSTRAINT policy_versions_authored_by_fkey FOREIGN KEY (authored_by) REFERENCES auth.users(user_id);

ALTER TABLE ONLY master.policy_versions
    ADD CONSTRAINT policy_versions_policy_id_fkey FOREIGN KEY (policy_id) REFERENCES master.policies(policy_id) ON DELETE CASCADE;

ALTER TABLE ONLY master.policies
    ADD CONSTRAINT policies_current_version_id_fkey FOREIGN KEY (current_version_id) REFERENCES master.policy_versions(version_id);

CREATE TRIGGER trg_audit AFTER INSERT OR DELETE OR UPDATE ON master.policy_versions FOR EACH ROW EXECUTE FUNCTION audit.row_change('version_id', '');

CREATE TRIGGER trg_notify_change AFTER INSERT OR DELETE OR UPDATE ON master.policy_versions FOR EACH STATEMENT EXECUTE FUNCTION master.notify_change();

CREATE TRIGGER trg_pv_guard BEFORE INSERT OR DELETE OR UPDATE ON master.policy_versions FOR EACH ROW EXECUTE FUNCTION master.pv_guard();

COMMIT;
