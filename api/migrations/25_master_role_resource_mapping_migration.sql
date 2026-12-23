-- master.role_resource_mapping: the permissions each role has.
BEGIN;

CREATE TABLE master.role_resource_mapping (
    role_id bigint NOT NULL,
    resource_action_mapping_id bigint NOT NULL
);

-- Rows every installation starts with.
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 1) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 2) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 3) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 4) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 5) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 6) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (6, 7) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (6, 8) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (6, 9) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (6, 10) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (6, 11) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (6, 12) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (6, 13) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 7) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 8) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 9) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 10) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 11) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 12) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 13) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 18) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 19) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 20) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 21) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 23) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (2, 23) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 24) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (2, 24) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 25) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (2, 25) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (4, 25) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 26) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (3, 26) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (4, 26) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 28) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (3, 28) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 30) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (4, 30) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 34) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 35) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 36) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 37) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 38) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 39) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 40) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 41) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 42) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 43) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 44) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 45) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 46) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 47) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 48) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 49) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 50) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 51) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 52) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 53) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 54) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 55) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 56) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 57) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 58) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 59) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 60) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 61) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (6, 58) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (6, 59) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (6, 60) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (6, 61) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 62) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 63) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 64) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 65) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 66) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 67) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 68) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 69) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 70) ON CONFLICT DO NOTHING;
INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id) VALUES (1, 71) ON CONFLICT DO NOTHING;

ALTER TABLE ONLY master.role_resource_mapping
    ADD CONSTRAINT role_resource_mapping_pkey PRIMARY KEY (role_id, resource_action_mapping_id);

CREATE INDEX ix_rrm_mapping ON master.role_resource_mapping USING btree (resource_action_mapping_id);

GRANT SELECT ON TABLE master.role_resource_mapping TO portal_app;
GRANT SELECT,INSERT,DELETE ON TABLE master.role_resource_mapping TO portal_auth_svc;

ALTER TABLE ONLY master.role_resource_mapping
    ADD CONSTRAINT role_resource_mapping_resource_action_mapping_id_fkey FOREIGN KEY (resource_action_mapping_id) REFERENCES master.resource_action_mapping(resource_action_mapping_id) ON DELETE CASCADE;

ALTER TABLE ONLY master.role_resource_mapping
    ADD CONSTRAINT role_resource_mapping_role_id_fkey FOREIGN KEY (role_id) REFERENCES master.roles(role_id) ON DELETE CASCADE;

CREATE TRIGGER trg_audit AFTER INSERT OR DELETE OR UPDATE ON master.role_resource_mapping FOR EACH ROW EXECUTE FUNCTION audit.row_change('role_id,resource_action_mapping_id', '');

CREATE TRIGGER trg_notify_change AFTER INSERT OR DELETE OR UPDATE ON master.role_resource_mapping FOR EACH STATEMENT EXECUTE FUNCTION master.notify_change();

COMMIT;
