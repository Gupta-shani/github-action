-- master.role_assignments: a user's role at a place, with validity.
BEGIN;

CREATE TABLE master.role_assignments (
    assignment_id bigint NOT NULL,
    user_id bigint NOT NULL,
    role_id bigint NOT NULL,
    node_cd integer,
    node_level smallint,
    scope master.scope_kind,
    designation text,
    valid_during tstzrange DEFAULT tstzrange(now(), NULL::timestamp with time zone, '[)'::text) NOT NULL,
    granted_by bigint NOT NULL,
    grant_reason text NOT NULL,
    revoked_by bigint,
    revoke_reason text,
    CONSTRAINT role_assignments_node_level_check CHECK (((node_level >= 1) AND (node_level <= 8))),
    CONSTRAINT role_assignments_valid_during_check CHECK ((NOT isempty(valid_during)))
);

ALTER TABLE master.role_assignments ALTER COLUMN assignment_id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME master.role_assignments_assignment_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

ALTER TABLE ONLY master.role_assignments
    ADD CONSTRAINT role_assignments_one_live_role EXCLUDE USING gist (user_id WITH =, role_id WITH =, valid_during WITH &&) WHERE ((node_cd IS NULL));

ALTER TABLE ONLY master.role_assignments
    ADD CONSTRAINT role_assignments_pkey PRIMARY KEY (assignment_id);

ALTER TABLE ONLY master.role_assignments
    ADD CONSTRAINT role_assignments_user_id_role_id_node_cd_valid_during_excl EXCLUDE USING gist (user_id WITH =, role_id WITH =, node_cd WITH =, valid_during WITH &&);

CREATE INDEX ix_ra_node ON master.role_assignments USING btree (node_cd);

CREATE INDEX ix_ra_user ON master.role_assignments USING btree (user_id);

GRANT SELECT ON TABLE master.role_assignments TO portal_app;
GRANT SELECT,INSERT,UPDATE ON TABLE master.role_assignments TO portal_auth_svc;

ALTER TABLE ONLY master.role_assignments
    ADD CONSTRAINT role_assignments_granted_by_fkey FOREIGN KEY (granted_by) REFERENCES auth.users(user_id);

ALTER TABLE ONLY master.role_assignments
    ADD CONSTRAINT role_assignments_revoked_by_fkey FOREIGN KEY (revoked_by) REFERENCES auth.users(user_id);

ALTER TABLE ONLY master.role_assignments
    ADD CONSTRAINT role_assignments_role_id_fkey FOREIGN KEY (role_id) REFERENCES master.roles(role_id);

ALTER TABLE ONLY master.role_assignments
    ADD CONSTRAINT role_assignments_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(user_id);

CREATE TRIGGER trg_audit AFTER INSERT OR DELETE OR UPDATE ON master.role_assignments FOR EACH ROW EXECUTE FUNCTION audit.row_change('assignment_id', '');

CREATE TRIGGER trg_notify_change AFTER INSERT OR DELETE OR UPDATE ON master.role_assignments FOR EACH STATEMENT EXECUTE FUNCTION master.notify_change();

CREATE TRIGGER trg_ra_guard BEFORE INSERT OR DELETE OR UPDATE ON master.role_assignments FOR EACH ROW EXECUTE FUNCTION master.ra_guard();

COMMIT;
