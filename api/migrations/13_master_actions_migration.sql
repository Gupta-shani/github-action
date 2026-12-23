-- master.actions: what can be done (view, create, update, ...), with the ones every install starts with.
BEGIN;

CREATE TABLE master.actions (
    action_id smallint NOT NULL,
    action_code character varying(30) NOT NULL,
    action_name character varying(100) NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    is_system boolean DEFAULT false NOT NULL
);

CREATE SEQUENCE master.actions_action_id_seq
    AS smallint
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE master.actions_action_id_seq OWNED BY master.actions.action_id;

ALTER TABLE ONLY master.actions ALTER COLUMN action_id SET DEFAULT nextval('master.actions_action_id_seq'::regclass);

-- Rows every installation starts with.
INSERT INTO master.actions (action_id, action_code, action_name, is_active, is_system) VALUES (1, 'VIEW', 'View', true, true) ON CONFLICT DO NOTHING;
INSERT INTO master.actions (action_id, action_code, action_name, is_active, is_system) VALUES (2, 'CREATE', 'Create', true, true) ON CONFLICT DO NOTHING;
INSERT INTO master.actions (action_id, action_code, action_name, is_active, is_system) VALUES (3, 'UPDATE', 'Update', true, true) ON CONFLICT DO NOTHING;
INSERT INTO master.actions (action_id, action_code, action_name, is_active, is_system) VALUES (4, 'DELETE', 'Delete', true, true) ON CONFLICT DO NOTHING;
INSERT INTO master.actions (action_id, action_code, action_name, is_active, is_system) VALUES (5, 'EXPORT', 'Export / download', true, true) ON CONFLICT DO NOTHING;
INSERT INTO master.actions (action_id, action_code, action_name, is_active, is_system) VALUES (6, 'APPROVE', 'Approve', true, true) ON CONFLICT DO NOTHING;

SELECT pg_catalog.setval('master.actions_action_id_seq', 6, true);

ALTER TABLE ONLY master.actions
    ADD CONSTRAINT actions_action_code_key UNIQUE (action_code);

ALTER TABLE ONLY master.actions
    ADD CONSTRAINT actions_pkey PRIMARY KEY (action_id);

GRANT SELECT ON TABLE master.actions TO portal_app;
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE master.actions TO portal_auth_svc;

GRANT USAGE ON SEQUENCE master.actions_action_id_seq TO portal_auth_svc;

CREATE TRIGGER trg_audit AFTER INSERT OR DELETE OR UPDATE ON master.actions FOR EACH ROW EXECUTE FUNCTION audit.row_change('action_id', '');

COMMIT;
