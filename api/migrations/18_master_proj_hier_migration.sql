-- master.proj_hier: the one hierarchy (authority, zone, scheme, ... leaf) the portal works from.
BEGIN;

CREATE TABLE master.proj_hier (
    id bigint NOT NULL,
    lvl1_cd integer,
    lvl1_value character varying(500),
    lvl1_node_type character varying(50),
    lvl1_user_cd character varying(100),
    lvl2_cd integer,
    lvl2_value character varying(500),
    lvl2_node_type character varying(50),
    lvl2_user_cd character varying(100),
    lvl3_cd integer,
    lvl3_value character varying(500),
    lvl3_node_type character varying(50),
    lvl3_user_cd character varying(100),
    lvl4_cd integer,
    lvl4_value character varying(500),
    lvl4_node_type character varying(50),
    lvl4_user_cd character varying(100),
    lvl5_cd integer,
    lvl5_value character varying(500),
    lvl5_node_type character varying(50),
    lvl5_user_cd character varying(100),
    lvl6_cd integer,
    lvl6_value character varying(500),
    lvl6_node_type character varying(50),
    lvl6_user_cd character varying(100),
    lvl7_cd integer,
    lvl7_value character varying(500),
    lvl7_node_type character varying(50),
    lvl7_user_cd character varying(100),
    leaf_cd integer,
    leaf_value character varying(500),
    module_cd character varying(50) NOT NULL,
    status character varying(20) NOT NULL,
    leaf_node_type character varying(50),
    leaf_user_cd character varying(100) NOT NULL,
    is_leaf smallint DEFAULT 0 NOT NULL,
    fin_year integer
);

CREATE SEQUENCE master.proj_hier_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE master.proj_hier_id_seq OWNED BY master.proj_hier.id;

ALTER TABLE ONLY master.proj_hier ALTER COLUMN id SET DEFAULT nextval('master.proj_hier_id_seq'::regclass);

ALTER TABLE ONLY master.proj_hier
    ADD CONSTRAINT proj_hier_pkey PRIMARY KEY (id);

CREATE INDEX idx_proj_hier_filter ON master.proj_hier USING btree (fin_year, module_cd, status);

CREATE INDEX idx_proj_hier_leaf ON master.proj_hier USING btree (leaf_cd);

CREATE INDEX idx_proj_hier_lvl1 ON master.proj_hier USING btree (lvl1_cd);

CREATE INDEX idx_proj_hier_lvl2 ON master.proj_hier USING btree (lvl2_cd);

CREATE INDEX idx_proj_hier_lvl3 ON master.proj_hier USING btree (lvl3_cd);

CREATE INDEX idx_proj_hier_lvl4 ON master.proj_hier USING btree (lvl4_cd);

CREATE INDEX idx_proj_hier_lvl5 ON master.proj_hier USING btree (lvl5_cd);

CREATE INDEX idx_proj_hier_lvl6 ON master.proj_hier USING btree (lvl6_cd);

CREATE INDEX idx_proj_hier_lvl7 ON master.proj_hier USING btree (lvl7_cd);

GRANT SELECT ON TABLE master.proj_hier TO portal_app;
GRANT SELECT,INSERT,UPDATE ON TABLE master.proj_hier TO portal_auth_svc;

GRANT USAGE ON SEQUENCE master.proj_hier_id_seq TO portal_auth_svc;

CREATE TRIGGER trg_audit AFTER INSERT OR DELETE OR UPDATE ON master.proj_hier FOR EACH ROW EXECUTE FUNCTION audit.row_change('id', '');

CREATE TRIGGER trg_notify_change AFTER INSERT OR DELETE OR UPDATE ON master.proj_hier FOR EACH STATEMENT EXECUTE FUNCTION master.notify_change();

COMMIT;
