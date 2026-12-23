-- master.policies: ABAC policies (conditions that narrow what a permission allows).
BEGIN;

CREATE TABLE master.policies (
    policy_id bigint NOT NULL,
    policy_code text NOT NULL,
    name text NOT NULL,
    description text,
    effect master.effect NOT NULL,
    resource_action_mapping_id bigint,
    role_id bigint,
    target_user_id bigint,
    node_cd integer,
    current_version_id bigint
);

ALTER TABLE master.policies ALTER COLUMN policy_id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME master.policies_policy_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

ALTER TABLE ONLY master.policies
    ADD CONSTRAINT policies_pkey PRIMARY KEY (policy_id);

ALTER TABLE ONLY master.policies
    ADD CONSTRAINT policies_policy_code_key UNIQUE (policy_code);

GRANT SELECT ON TABLE master.policies TO portal_app;
GRANT SELECT,INSERT,UPDATE ON TABLE master.policies TO portal_auth_svc;

ALTER TABLE ONLY master.policies
    ADD CONSTRAINT policies_resource_action_mapping_id_fkey FOREIGN KEY (resource_action_mapping_id) REFERENCES master.resource_action_mapping(resource_action_mapping_id) ON DELETE CASCADE;

ALTER TABLE ONLY master.policies
    ADD CONSTRAINT policies_role_id_fkey FOREIGN KEY (role_id) REFERENCES master.roles(role_id);

ALTER TABLE ONLY master.policies
    ADD CONSTRAINT policies_target_user_id_fkey FOREIGN KEY (target_user_id) REFERENCES auth.users(user_id);

CREATE TRIGGER trg_audit AFTER INSERT OR DELETE OR UPDATE ON master.policies FOR EACH ROW EXECUTE FUNCTION audit.row_change('policy_id', '');

CREATE TRIGGER trg_notify_change AFTER INSERT OR DELETE OR UPDATE ON master.policies FOR EACH STATEMENT EXECUTE FUNCTION master.notify_change();

COMMIT;
