-- master.roles: roles, with the system roles every install starts with.
BEGIN;

CREATE TABLE master.roles (
    role_id bigint NOT NULL,
    role_code text NOT NULL,
    role_name text NOT NULL,
    description text,
    is_system boolean DEFAULT false NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    all_actions boolean DEFAULT false NOT NULL
);

ALTER TABLE master.roles ALTER COLUMN role_id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME master.roles_role_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

-- Rows every installation starts with.
INSERT INTO master.roles (role_id, role_code, role_name, description, is_system, is_active, all_actions) OVERRIDING SYSTEM VALUE VALUES (2, 'ACCESS_GRANTOR', 'Grants role assignments', NULL, true, true, false) ON CONFLICT DO NOTHING;
INSERT INTO master.roles (role_id, role_code, role_name, description, is_system, is_active, all_actions) OVERRIDING SYSTEM VALUE VALUES (3, 'POLICY_AUTHOR', 'Drafts ABAC policies', NULL, true, true, false) ON CONFLICT DO NOTHING;
INSERT INTO master.roles (role_id, role_code, role_name, description, is_system, is_active, all_actions) OVERRIDING SYSTEM VALUE VALUES (4, 'POLICY_APPROVER', 'Approves ABAC policies', NULL, true, true, false) ON CONFLICT DO NOTHING;
INSERT INTO master.roles (role_id, role_code, role_name, description, is_system, is_active, all_actions) OVERRIDING SYSTEM VALUE VALUES (5, 'AUDITOR', 'Read-only audit', NULL, true, true, false) ON CONFLICT DO NOTHING;
INSERT INTO master.roles (role_id, role_code, role_name, description, is_system, is_active, all_actions) OVERRIDING SYSTEM VALUE VALUES (6, 'GIS_ADMIN', 'GIS administrator', 'Uploads, replaces, deletes, styles and exports GIS files', true, true, false) ON CONFLICT DO NOTHING;
INSERT INTO master.roles (role_id, role_code, role_name, description, is_system, is_active, all_actions) OVERRIDING SYSTEM VALUE VALUES (1, 'SECURITY_ADMIN', 'Security administrator', NULL, true, true, true) ON CONFLICT DO NOTHING;

SELECT pg_catalog.setval('master.roles_role_id_seq', 6, true);

ALTER TABLE ONLY master.roles
    ADD CONSTRAINT roles_pkey PRIMARY KEY (role_id);

ALTER TABLE ONLY master.roles
    ADD CONSTRAINT roles_role_code_key UNIQUE (role_code);

GRANT SELECT ON TABLE master.roles TO portal_app;
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE master.roles TO portal_auth_svc;

CREATE TRIGGER trg_audit AFTER INSERT OR DELETE OR UPDATE ON master.roles FOR EACH ROW EXECUTE FUNCTION audit.row_change('role_id', '');

CREATE TRIGGER trg_notify_change AFTER INSERT OR DELETE OR UPDATE ON master.roles FOR EACH STATEMENT EXECUTE FUNCTION master.notify_change();

COMMIT;
