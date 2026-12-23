-- master.resources: what can be acted on (screens and data), with the ones every install starts with.
BEGIN;

CREATE TABLE master.resources (
    resource_id bigint NOT NULL,
    resource_code text NOT NULL,
    data_table text,
    node_column text,
    attr_columns jsonb DEFAULT '{}'::jsonb NOT NULL,
    metadata jsonb,
    is_active boolean DEFAULT true NOT NULL,
    resource_name text NOT NULL,
    description text,
    is_system boolean DEFAULT false NOT NULL,
    CONSTRAINT resources_attr_columns_check CHECK ((jsonb_typeof(attr_columns) = 'object'::text)),
    CONSTRAINT resources_data_table_check CHECK ((data_table ~ '^[a-z_][a-z0-9_]*(\.[a-z_][a-z0-9_]*)?$'::text)),
    CONSTRAINT resources_node_column_check CHECK ((node_column ~ '^[a-z_][a-z0-9_]*$'::text))
);

ALTER TABLE master.resources ALTER COLUMN resource_id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME master.resources_resource_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

-- Rows every installation starts with.
INSERT INTO master.resources (resource_id, resource_code, data_table, node_column, attr_columns, metadata, is_active, resource_name, description, is_system) OVERRIDING SYSTEM VALUE VALUES (10, 'policy_admin', NULL, NULL, '{}', NULL, true, 'Policies', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resources (resource_id, resource_code, data_table, node_column, attr_columns, metadata, is_active, resource_name, description, is_system) OVERRIDING SYSTEM VALUE VALUES (1, 'user_admin', NULL, NULL, '{}', NULL, true, 'Users', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resources (resource_id, resource_code, data_table, node_column, attr_columns, metadata, is_active, resource_name, description, is_system) OVERRIDING SYSTEM VALUE VALUES (2, 'hierarchy_admin', NULL, NULL, '{}', NULL, true, 'Projects and zones', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resources (resource_id, resource_code, data_table, node_column, attr_columns, metadata, is_active, resource_name, description, is_system) OVERRIDING SYSTEM VALUE VALUES (5, 'gis_basemap', NULL, NULL, '{}', NULL, true, 'Basemaps', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resources (resource_id, resource_code, data_table, node_column, attr_columns, metadata, is_active, resource_name, description, is_system) OVERRIDING SYSTEM VALUE VALUES (7, 'role_admin', NULL, NULL, '{}', NULL, true, 'Roles', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resources (resource_id, resource_code, data_table, node_column, attr_columns, metadata, is_active, resource_name, description, is_system) OVERRIDING SYSTEM VALUE VALUES (8, 'role_assignment', NULL, NULL, '{}', NULL, true, 'Role assignment', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resources (resource_id, resource_code, data_table, node_column, attr_columns, metadata, is_active, resource_name, description, is_system) OVERRIDING SYSTEM VALUE VALUES (11, 'data_assignment', NULL, NULL, '{}', NULL, true, 'Access management', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resources (resource_id, resource_code, data_table, node_column, attr_columns, metadata, is_active, resource_name, description, is_system) OVERRIDING SYSTEM VALUE VALUES (12, 'field_admin', NULL, NULL, '{}', NULL, true, 'Fields', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resources (resource_id, resource_code, data_table, node_column, attr_columns, metadata, is_active, resource_name, description, is_system) OVERRIDING SYSTEM VALUE VALUES (13, 'code_value_admin', NULL, NULL, '{}', NULL, true, 'Code values', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resources (resource_id, resource_code, data_table, node_column, attr_columns, metadata, is_active, resource_name, description, is_system) OVERRIDING SYSTEM VALUE VALUES (14, 'action_admin', NULL, NULL, '{}', NULL, true, 'Actions', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resources (resource_id, resource_code, data_table, node_column, attr_columns, metadata, is_active, resource_name, description, is_system) OVERRIDING SYSTEM VALUE VALUES (15, 'resource_admin', NULL, NULL, '{}', NULL, true, 'Resources', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resources (resource_id, resource_code, data_table, node_column, attr_columns, metadata, is_active, resource_name, description, is_system) OVERRIDING SYSTEM VALUE VALUES (16, 'resource_action_mapping_admin', NULL, NULL, '{}', NULL, true, 'Resource Action Mapping', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resources (resource_id, resource_code, data_table, node_column, attr_columns, metadata, is_active, resource_name, description, is_system) OVERRIDING SYSTEM VALUE VALUES (17, 'access_review', NULL, NULL, '{}', NULL, true, 'Access review', 'Who holds which role, where they work and when they last signed in', true) ON CONFLICT DO NOTHING;
INSERT INTO master.resources (resource_id, resource_code, data_table, node_column, attr_columns, metadata, is_active, resource_name, description, is_system) OVERRIDING SYSTEM VALUE VALUES (3, 'gis_file', 'gis.datasets', 'node_cd', '{"status": "status", "created_by": "created_by", "source_format": "source_format"}', NULL, true, 'GIS files', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resources (resource_id, resource_code, data_table, node_column, attr_columns, metadata, is_active, resource_name, description, is_system) OVERRIDING SYSTEM VALUE VALUES (4, 'gis_style', 'gis.datasets', 'node_cd', '{"status": "status", "created_by": "created_by", "source_format": "source_format"}', NULL, true, 'Layer styles', NULL, true) ON CONFLICT DO NOTHING;
INSERT INTO master.resources (resource_id, resource_code, data_table, node_column, attr_columns, metadata, is_active, resource_name, description, is_system) OVERRIDING SYSTEM VALUE VALUES (18, 'gis_village', NULL, NULL, '{}', NULL, true, 'Villages', 'Villages and their boundaries, chosen for every GIS file', true) ON CONFLICT DO NOTHING;
INSERT INTO master.resources (resource_id, resource_code, data_table, node_column, attr_columns, metadata, is_active, resource_name, description, is_system) OVERRIDING SYSTEM VALUE VALUES (19, 'survey', NULL, NULL, '{}', NULL, true, 'Surveys', 'Survey submissions, review, reports and photos', true) ON CONFLICT DO NOTHING;
INSERT INTO master.resources (resource_id, resource_code, data_table, node_column, attr_columns, metadata, is_active, resource_name, description, is_system) OVERRIDING SYSTEM VALUE VALUES (20, 'survey_form', NULL, NULL, '{}', NULL, true, 'Survey form', 'The one survey form used by every scheme', true) ON CONFLICT DO NOTHING;
INSERT INTO master.resources (resource_id, resource_code, data_table, node_column, attr_columns, metadata, is_active, resource_name, description, is_system) OVERRIDING SYSTEM VALUE VALUES (21, 'survey_review_mode', NULL, NULL, '{}', NULL, true, 'Reviewer mode', 'Whether a scheme''s surveys need a checker', true) ON CONFLICT DO NOTHING;
INSERT INTO master.resources (resource_id, resource_code, data_table, node_column, attr_columns, metadata, is_active, resource_name, description, is_system) OVERRIDING SYSTEM VALUE VALUES (22, 'survey_log', NULL, NULL, '{}', NULL, true, 'Survey log', 'Every survey event, kept forever', true) ON CONFLICT DO NOTHING;
INSERT INTO master.resources (resource_id, resource_code, data_table, node_column, attr_columns, metadata, is_active, resource_name, description, is_system) OVERRIDING SYSTEM VALUE VALUES (23, 'survey_plot', NULL, NULL, '{}', NULL, true, 'Plots on the map', 'Draw, divide, join and reshape plots on the web map', true) ON CONFLICT DO NOTHING;

SELECT pg_catalog.setval('master.resources_resource_id_seq', 23, true);

ALTER TABLE ONLY master.resources
    ADD CONSTRAINT resources_pkey PRIMARY KEY (resource_id);

ALTER TABLE ONLY master.resources
    ADD CONSTRAINT resources_resource_code_key UNIQUE (resource_code);

GRANT SELECT ON TABLE master.resources TO portal_app;
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE master.resources TO portal_auth_svc;

CREATE TRIGGER trg_audit AFTER INSERT OR DELETE OR UPDATE ON master.resources FOR EACH ROW EXECUTE FUNCTION audit.row_change('resource_id', '');

CREATE TRIGGER trg_notify_change AFTER INSERT OR DELETE OR UPDATE ON master.resources FOR EACH STATEMENT EXECUTE FUNCTION master.notify_change();

COMMIT;
