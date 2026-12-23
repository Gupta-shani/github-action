-- master.field_info: the master-data lists themselves.
BEGIN;

CREATE TABLE master.field_info (
    field_id bigint NOT NULL,
    field_code character varying(50) NOT NULL,
    field_business_name character varying(500) NOT NULL,
    field_technical_name character varying(50) NOT NULL,
    domain_code character varying(50) DEFAULT NULL::character varying,
    status character varying(50) NOT NULL
);

CREATE SEQUENCE master.field_info_field_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE master.field_info_field_id_seq OWNED BY master.field_info.field_id;

ALTER TABLE ONLY master.field_info ALTER COLUMN field_id SET DEFAULT nextval('master.field_info_field_id_seq'::regclass);

-- Rows every installation starts with.
INSERT INTO master.field_info (field_id, field_code, field_business_name, field_technical_name, domain_code, status) VALUES (1, 'GIS001', 'Node type', 'node_type', NULL, 'ACTIVE') ON CONFLICT DO NOTHING;
INSERT INTO master.field_info (field_id, field_code, field_business_name, field_technical_name, domain_code, status) VALUES (2, 'GIS002', 'Tehsil', 'Tehsil', NULL, 'ACTIVE') ON CONFLICT DO NOTHING;

SELECT pg_catalog.setval('master.field_info_field_id_seq', 2, true);

ALTER TABLE ONLY master.field_info
    ADD CONSTRAINT field_info_pkey PRIMARY KEY (field_code);

CREATE INDEX field_info_field_id_idx ON master.field_info USING btree (field_id);

GRANT SELECT,INSERT,UPDATE ON TABLE master.field_info TO portal_auth_svc;
GRANT SELECT ON TABLE master.field_info TO portal_app;

GRANT USAGE ON SEQUENCE master.field_info_field_id_seq TO portal_auth_svc;

CREATE TRIGGER trg_audit AFTER INSERT OR DELETE OR UPDATE ON master.field_info FOR EACH ROW EXECUTE FUNCTION audit.row_change('field_code', '');

COMMIT;
