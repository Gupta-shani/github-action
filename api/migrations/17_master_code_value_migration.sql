-- master.code_value: the values of master-data lists (tehsils and others).
BEGIN;

CREATE TABLE master.code_value (
    id integer NOT NULL,
    field_code character varying(50) NOT NULL,
    code character varying(50) NOT NULL,
    value character varying(255) NOT NULL,
    status character varying(50) NOT NULL
);

CREATE SEQUENCE master.code_value_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE master.code_value_id_seq OWNED BY master.code_value.id;

ALTER TABLE ONLY master.code_value ALTER COLUMN id SET DEFAULT nextval('master.code_value_id_seq'::regclass);

-- Rows every installation starts with.
INSERT INTO master.code_value (id, field_code, code, value, status) VALUES (1, 'GIS001', 'Zone', 'Zone', 'ACTIVE') ON CONFLICT DO NOTHING;
INSERT INTO master.code_value (id, field_code, code, value, status) VALUES (2, 'GIS001', 'Project', 'Project', 'ACTIVE') ON CONFLICT DO NOTHING;

SELECT pg_catalog.setval('master.code_value_id_seq', 2, true);

ALTER TABLE ONLY master.code_value
    ADD CONSTRAINT code_value_pkey PRIMARY KEY (id);

CREATE UNIQUE INDEX code_value_active_code_uq ON master.code_value USING btree (field_code, code) WHERE ((status)::text = 'ACTIVE'::text);

CREATE INDEX fk_code_value_field_info_idx ON master.code_value USING btree (field_code);

GRANT SELECT,INSERT,UPDATE ON TABLE master.code_value TO portal_auth_svc;
GRANT SELECT ON TABLE master.code_value TO portal_app;

GRANT USAGE ON SEQUENCE master.code_value_id_seq TO portal_auth_svc;

ALTER TABLE ONLY master.code_value
    ADD CONSTRAINT fk_code_value_field_info FOREIGN KEY (field_code) REFERENCES master.field_info(field_code);

CREATE TRIGGER trg_audit AFTER INSERT OR DELETE OR UPDATE ON master.code_value FOR EACH ROW EXECUTE FUNCTION audit.row_change('id', '');

COMMIT;
