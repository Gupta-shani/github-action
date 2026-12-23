-- master.resource_action_mapping: each permission = an action on a resource.
BEGIN;

CREATE TABLE master.resource_action_mapping (
    resource_action_mapping_id bigint NOT NULL,
    resource_id bigint NOT NULL,
    action_id smallint NOT NULL,
    mapping_code text NOT NULL,
    description text,
    is_active boolean DEFAULT true NOT NULL
);

ALTER TABLE master.resource_action_mapping ALTER COLUMN resource_action_mapping_id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME master.resource_action_mapping_resource_action_mapping_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

-- Rows every installation starts with.
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (1, 1, 1, 'user_admin.VIEW', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (2, 1, 2, 'user_admin.CREATE', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (3, 1, 3, 'user_admin.UPDATE', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (4, 2, 1, 'hierarchy_admin.VIEW', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (5, 2, 2, 'hierarchy_admin.CREATE', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (6, 2, 3, 'hierarchy_admin.UPDATE', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (7, 3, 5, 'gis_file.EXPORT', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (8, 3, 4, 'gis_file.DELETE', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (9, 3, 3, 'gis_file.UPDATE', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (10, 3, 2, 'gis_file.CREATE', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (11, 3, 1, 'gis_file.VIEW', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (12, 4, 3, 'gis_style.UPDATE', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (13, 5, 3, 'gis_basemap.UPDATE', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (18, 7, 4, 'role_admin.DELETE', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (19, 7, 3, 'role_admin.UPDATE', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (20, 7, 2, 'role_admin.CREATE', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (21, 7, 1, 'role_admin.VIEW', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (23, 8, 3, 'role_assignment.UPDATE', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (24, 8, 2, 'role_assignment.CREATE', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (25, 8, 1, 'role_assignment.VIEW', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (26, 10, 1, 'policy_admin.VIEW', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (28, 10, 2, 'policy_admin.CREATE', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (30, 10, 3, 'policy_admin.UPDATE', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (34, 11, 1, 'data_assignment.VIEW', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (35, 11, 2, 'data_assignment.CREATE', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (36, 11, 4, 'data_assignment.DELETE', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (37, 12, 4, 'field_admin.DELETE', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (38, 12, 3, 'field_admin.UPDATE', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (39, 12, 2, 'field_admin.CREATE', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (40, 12, 1, 'field_admin.VIEW', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (41, 13, 4, 'code_value_admin.DELETE', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (42, 13, 3, 'code_value_admin.UPDATE', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (43, 13, 2, 'code_value_admin.CREATE', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (44, 13, 1, 'code_value_admin.VIEW', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (45, 14, 4, 'action_admin.DELETE', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (46, 14, 3, 'action_admin.UPDATE', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (47, 14, 2, 'action_admin.CREATE', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (48, 14, 1, 'action_admin.VIEW', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (49, 15, 4, 'resource_admin.DELETE', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (50, 15, 3, 'resource_admin.UPDATE', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (51, 15, 2, 'resource_admin.CREATE', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (52, 15, 1, 'resource_admin.VIEW', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (53, 16, 4, 'resource_action_mapping_admin.DELETE', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (54, 16, 3, 'resource_action_mapping_admin.UPDATE', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (55, 16, 2, 'resource_action_mapping_admin.CREATE', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (56, 16, 1, 'resource_action_mapping_admin.VIEW', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (57, 17, 1, 'access_review.VIEW', 'See who holds which role and what each can do', true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (58, 18, 1, 'gis_village.VIEW', 'See villages and their boundaries', true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (59, 18, 2, 'gis_village.CREATE', 'Add villages', true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (60, 18, 3, 'gis_village.UPDATE', 'Change villages and replace their boundaries', true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (61, 18, 4, 'gis_village.DELETE', 'Delete villages', true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (62, 19, 6, 'survey.APPROVE', 'Approve, return or reject surveys', true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (63, 19, 5, 'survey.EXPORT', 'Download survey reports', true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (64, 19, 2, 'survey.CREATE', 'Submit surveys and upload survey photos', true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (65, 19, 1, 'survey.VIEW', 'See surveys, plot history and survey reports', true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (66, 20, 3, 'survey_form.UPDATE', 'Edit and publish the survey form', true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (67, 20, 1, 'survey_form.VIEW', 'See the survey form', true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (68, 21, 3, 'survey_review_mode.UPDATE', 'Switch reviewer mode on or off', true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (69, 21, 1, 'survey_review_mode.VIEW', 'See the reviewer mode of schemes', true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (70, 22, 1, 'survey_log.VIEW', 'See the survey log', true) ON CONFLICT DO NOTHING;
INSERT INTO master.resource_action_mapping (resource_action_mapping_id, resource_id, action_id, mapping_code, description, is_active) OVERRIDING SYSTEM VALUE VALUES (71, 23, 3, 'survey_plot.UPDATE', 'Change plots on the web map; saved without review', true) ON CONFLICT DO NOTHING;

SELECT pg_catalog.setval('master.resource_action_mapping_resource_action_mapping_id_seq', 71, true);

ALTER TABLE ONLY master.resource_action_mapping
    ADD CONSTRAINT resource_action_mapping_mapping_code_key UNIQUE (mapping_code);

ALTER TABLE ONLY master.resource_action_mapping
    ADD CONSTRAINT resource_action_mapping_pkey PRIMARY KEY (resource_action_mapping_id);

ALTER TABLE ONLY master.resource_action_mapping
    ADD CONSTRAINT resource_action_mapping_resource_id_action_id_key UNIQUE (resource_id, action_id);

GRANT SELECT ON TABLE master.resource_action_mapping TO portal_app;
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE master.resource_action_mapping TO portal_auth_svc;

ALTER TABLE ONLY master.resource_action_mapping
    ADD CONSTRAINT resource_action_mapping_action_id_fkey FOREIGN KEY (action_id) REFERENCES master.actions(action_id);

ALTER TABLE ONLY master.resource_action_mapping
    ADD CONSTRAINT resource_action_mapping_resource_id_fkey FOREIGN KEY (resource_id) REFERENCES master.resources(resource_id) ON DELETE CASCADE;

CREATE TRIGGER trg_audit AFTER INSERT OR DELETE OR UPDATE ON master.resource_action_mapping FOR EACH ROW EXECUTE FUNCTION audit.row_change('resource_action_mapping_id', '');

CREATE TRIGGER trg_notify_change AFTER INSERT OR DELETE OR UPDATE ON master.resource_action_mapping FOR EACH STATEMENT EXECUTE FUNCTION master.notify_change();

CREATE TRIGGER trg_tick_system_roles AFTER INSERT OR UPDATE OF is_active ON master.resource_action_mapping FOR EACH ROW WHEN (new.is_active) EXECUTE FUNCTION master.tick_system_roles();

COMMIT;
