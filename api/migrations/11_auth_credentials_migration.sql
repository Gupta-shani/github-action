-- auth.credentials: password hash and lock state of a user, apart from the profile so most roles never see it.
BEGIN;

CREATE TABLE auth.credentials (
    user_id bigint NOT NULL,
    password_hash text,
    password_set_at timestamp with time zone,
    must_reset boolean DEFAULT true NOT NULL,
    failed_attempts integer DEFAULT 0 NOT NULL,
    locked_until timestamp with time zone,
    last_login_at timestamp with time zone
);

COMMENT ON COLUMN auth.credentials.password_hash IS 'scrypt: scrypt$<N>$<r>$<p>$<salt base64>$<key base64> (older rows: <salt hex>:<key hex>, Node defaults); NULL if IdP-only';

ALTER TABLE ONLY auth.credentials
    ADD CONSTRAINT credentials_pkey PRIMARY KEY (user_id);

GRANT SELECT,INSERT,UPDATE ON TABLE auth.credentials TO portal_auth_svc;

ALTER TABLE ONLY auth.credentials
    ADD CONSTRAINT credentials_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(user_id) ON DELETE CASCADE;

CREATE TRIGGER trg_audit AFTER INSERT OR DELETE OR UPDATE ON auth.credentials FOR EACH ROW EXECUTE FUNCTION audit.row_change('user_id', 'password_hash,failed_attempts,last_login_at');

COMMIT;
