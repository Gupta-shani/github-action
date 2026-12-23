-- Portal branding (Master data -> Portal branding): the logo, the portal's name, the authority's full name (top bar) and
-- the sign-in page background, set by someone with portal_branding.UPDATE instead of being written into the code.
-- One row (id = 1). Empty values mean the built-in defaults (today's logo, "GIS Portal", no authority name, the drawn
-- sign-in scene). The pictures are in the file store; the row keeps where, their type and size. Every change is in the
-- change log (audit trigger) and audited as an event by the API.
BEGIN;

CREATE TABLE master.portal_branding (
    id smallint PRIMARY KEY DEFAULT 1 CONSTRAINT portal_branding_one_row CHECK (id = 1),
    portal_name text CONSTRAINT portal_branding_portal_name_check CHECK (char_length(btrim(portal_name)) BETWEEN 1 AND 60),
    portal_name_hi text CONSTRAINT portal_branding_portal_name_hi_check CHECK (char_length(btrim(portal_name_hi)) BETWEEN 1 AND 60),
    authority_name text CONSTRAINT portal_branding_authority_name_check CHECK (char_length(btrim(authority_name)) BETWEEN 1 AND 150),
    authority_name_hi text CONSTRAINT portal_branding_authority_name_hi_check CHECK (char_length(btrim(authority_name_hi)) BETWEEN 1 AND 150),
    logo_key text,
    logo_mime text,
    logo_size integer,
    background_key text,
    background_mime text,
    background_size integer,
    updated_by bigint REFERENCES auth.users(user_id),
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT portal_branding_logo_check CHECK (
        (logo_key IS NULL AND logo_mime IS NULL AND logo_size IS NULL)
        OR (logo_key ~ '^branding/logo-[0-9a-f-]{36}\.(jpg|png|webp)$' AND logo_mime IN ('image/jpeg', 'image/png', 'image/webp')
            AND logo_size BETWEEN 1 AND 1048576)),
    CONSTRAINT portal_branding_background_check CHECK (
        (background_key IS NULL AND background_mime IS NULL AND background_size IS NULL)
        OR (background_key ~ '^branding/background-[0-9a-f-]{36}\.(jpg|webp)$' AND background_mime IN ('image/jpeg', 'image/webp')
            AND background_size BETWEEN 1 AND 3145728))
);
COMMENT ON TABLE master.portal_branding IS 'The portal''s logo, names and sign-in background (one row; NULL = the built-in default).';

INSERT INTO master.portal_branding (id) VALUES (1);

GRANT SELECT ON master.portal_branding TO portal_auth_svc, portal_app;
GRANT UPDATE ON master.portal_branding TO portal_auth_svc;

CREATE TRIGGER trg_audit AFTER INSERT OR DELETE OR UPDATE ON master.portal_branding
    FOR EACH ROW EXECUTE FUNCTION audit.row_change('id', '');

-- The permission, given on the Roles screen (a role with every action has it already).
INSERT INTO master.resources (resource_code, data_table, node_column, attr_columns, metadata, is_active, resource_name, description, is_system)
VALUES ('portal_branding', NULL, NULL, '{}', NULL, true, 'Portal branding', 'The portal''s logo, names and sign-in background', true);
INSERT INTO master.resource_action_mapping (resource_id, action_id, mapping_code, description, is_active)
SELECT r.resource_id, a.action_id, 'portal_branding.UPDATE', 'Change the portal''s logo, names and sign-in background', true
  FROM master.resources r, master.actions a
 WHERE r.resource_code = 'portal_branding' AND a.action_code = 'UPDATE';

COMMIT;
