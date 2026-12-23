-- auth.password_history: earlier password hashes of a user, so a password is not reused.
BEGIN;

CREATE TABLE auth.password_history (
    user_id bigint NOT NULL,
    password_hash text NOT NULL,
    set_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY auth.password_history
    ADD CONSTRAINT password_history_pkey PRIMARY KEY (user_id, set_at);

GRANT SELECT,INSERT ON TABLE auth.password_history TO portal_auth_svc;

ALTER TABLE ONLY auth.password_history
    ADD CONSTRAINT password_history_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(user_id) ON DELETE CASCADE;

CREATE TRIGGER trg_audit AFTER INSERT OR DELETE OR UPDATE ON auth.password_history FOR EACH ROW EXECUTE FUNCTION audit.row_change('user_id,set_at', 'password_hash');

COMMIT;
