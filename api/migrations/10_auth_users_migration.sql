-- auth.users: the people who can sign in.
BEGIN;

CREATE TABLE auth.users (
    user_id bigint NOT NULL,
    employee_code public.citext,
    username public.citext NOT NULL,
    email public.citext,
    mobile character varying(15),
    full_name text NOT NULL,
    designation text,
    status auth.user_status DEFAULT 'PENDING'::auth.user_status NOT NULL,
    external_subject text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    deactivated_at timestamp with time zone,
    CONSTRAINT users_username_check CHECK ((char_length((username)::text) <= 20))
);

ALTER TABLE auth.users ALTER COLUMN user_id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME auth.users_user_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

ALTER TABLE ONLY auth.users
    ADD CONSTRAINT users_email_key UNIQUE (email);

ALTER TABLE ONLY auth.users
    ADD CONSTRAINT users_employee_code_key UNIQUE (employee_code);

ALTER TABLE ONLY auth.users
    ADD CONSTRAINT users_external_subject_key UNIQUE (external_subject);

ALTER TABLE ONLY auth.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY auth.users
    ADD CONSTRAINT users_username_key UNIQUE (username);

CREATE UNIQUE INDEX uq_users_active_mobile ON auth.users USING btree (mobile) WHERE ((status = 'ACTIVE'::auth.user_status) AND (mobile IS NOT NULL));

GRANT SELECT,INSERT,UPDATE ON TABLE auth.users TO portal_auth_svc;

GRANT SELECT(user_id) ON TABLE auth.users TO portal_app;

GRANT SELECT(username) ON TABLE auth.users TO portal_app;

GRANT SELECT(full_name) ON TABLE auth.users TO portal_app;

GRANT SELECT(designation) ON TABLE auth.users TO portal_app;

GRANT SELECT(status) ON TABLE auth.users TO portal_app;

CREATE TRIGGER trg_audit AFTER INSERT OR DELETE OR UPDATE ON auth.users FOR EACH ROW EXECUTE FUNCTION audit.row_change('user_id', '');

CREATE TRIGGER trg_user_status AFTER UPDATE OF status ON auth.users FOR EACH ROW WHEN (((old.status = 'ACTIVE'::auth.user_status) AND (new.status <> 'ACTIVE'::auth.user_status))) EXECUTE FUNCTION auth.on_user_status();

COMMIT;
