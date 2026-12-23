-- master.data_assignment: the places a user is given on Access management.
BEGIN;

CREATE TABLE master.data_assignment (
    id bigint NOT NULL,
    assignment_bk bigint NOT NULL,
    node_cd integer NOT NULL,
    node_level smallint NOT NULL,
    user_id bigint NOT NULL,
    status character varying(50) DEFAULT 'ACTIVE'::character varying NOT NULL,
    valid_from timestamp with time zone DEFAULT now() NOT NULL,
    valid_upto timestamp with time zone DEFAULT '9999-12-31 00:00:00+00'::timestamp with time zone NOT NULL,
    effective_from timestamp with time zone DEFAULT now() NOT NULL,
    effective_to timestamp with time zone DEFAULT '9999-12-31 00:00:00+00'::timestamp with time zone NOT NULL,
    is_current boolean DEFAULT true NOT NULL,
    changed_by bigint,
    changed_at timestamp with time zone DEFAULT now(),
    change_reason character varying(255)
);

CREATE SEQUENCE master.data_assignment_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE master.data_assignment_id_seq OWNED BY master.data_assignment.id;

ALTER TABLE ONLY master.data_assignment ALTER COLUMN id SET DEFAULT nextval('master.data_assignment_id_seq'::regclass);

ALTER TABLE ONLY master.data_assignment
    ADD CONSTRAINT data_assignment_pkey PRIMARY KEY (id);

CREATE INDEX data_assignment_node_active ON master.data_assignment USING btree (node_cd) WHERE ((status)::text = 'ACTIVE'::text);

CREATE UNIQUE INDEX data_assignment_one_active ON master.data_assignment USING btree (user_id, node_cd) WHERE (((status)::text = 'ACTIVE'::text) AND is_current);

CREATE INDEX data_assignment_user_active ON master.data_assignment USING btree (user_id) WHERE ((status)::text = 'ACTIVE'::text);

CREATE INDEX idx_data_assignment_bk ON master.data_assignment USING btree (assignment_bk);

CREATE INDEX idx_data_assignment_node ON master.data_assignment USING btree (node_cd) WHERE (is_current = true);

CREATE INDEX idx_data_assignment_user ON master.data_assignment USING btree (user_id) WHERE (is_current = true);

CREATE UNIQUE INDEX uq_data_assignment_current ON master.data_assignment USING btree (assignment_bk) WHERE (is_current = true);

GRANT SELECT ON TABLE master.data_assignment TO portal_app;
GRANT SELECT,INSERT,UPDATE ON TABLE master.data_assignment TO portal_auth_svc;

GRANT SELECT(node_cd) ON TABLE master.data_assignment TO portal_app;

GRANT SELECT(status) ON TABLE master.data_assignment TO portal_app;

GRANT SELECT(valid_upto) ON TABLE master.data_assignment TO portal_app;

GRANT USAGE ON SEQUENCE master.data_assignment_id_seq TO portal_auth_svc;

ALTER TABLE ONLY master.data_assignment
    ADD CONSTRAINT data_assignment_changed_by_fkey FOREIGN KEY (changed_by) REFERENCES auth.users(user_id);

ALTER TABLE ONLY master.data_assignment
    ADD CONSTRAINT data_assignment_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(user_id) ON DELETE CASCADE;

CREATE TRIGGER trg_audit AFTER INSERT OR DELETE OR UPDATE ON master.data_assignment FOR EACH ROW EXECUTE FUNCTION audit.row_change('id', '');

CREATE TRIGGER trg_close_previous_data_assignment_version BEFORE INSERT ON master.data_assignment FOR EACH ROW WHEN ((new.is_current = true)) EXECUTE FUNCTION master.fn_close_previous_data_assignment_version();

CREATE TRIGGER trg_notify_change AFTER INSERT OR DELETE OR UPDATE ON master.data_assignment FOR EACH STATEMENT EXECUTE FUNCTION master.notify_change();

CREATE TRIGGER trg_validate_data_assignment_node BEFORE INSERT OR UPDATE ON master.data_assignment FOR EACH ROW EXECUTE FUNCTION master.fn_validate_data_assignment_node();

COMMIT;
