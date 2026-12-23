-- survey.scheme_reviewers: who reviews surveys at a scheme or village.
BEGIN;

CREATE TABLE survey.scheme_reviewers (
    scheme_cd integer NOT NULL,
    user_id bigint NOT NULL,
    added_by bigint NOT NULL,
    added_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY survey.scheme_reviewers
    ADD CONSTRAINT scheme_reviewers_pkey PRIMARY KEY (scheme_cd, user_id);

CREATE INDEX scheme_reviewers_user ON survey.scheme_reviewers USING btree (user_id);

GRANT SELECT,INSERT,DELETE ON TABLE survey.scheme_reviewers TO portal_app;

ALTER TABLE ONLY survey.scheme_reviewers
    ADD CONSTRAINT scheme_reviewers_added_by_fkey FOREIGN KEY (added_by) REFERENCES auth.users(user_id);

ALTER TABLE ONLY survey.scheme_reviewers
    ADD CONSTRAINT scheme_reviewers_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(user_id);

CREATE TRIGGER trg_no_truncate BEFORE TRUNCATE ON survey.scheme_reviewers FOR EACH STATEMENT EXECUTE FUNCTION survey.block_change();

CREATE TRIGGER trg_scheme_check BEFORE INSERT OR UPDATE OF scheme_cd ON survey.scheme_reviewers FOR EACH ROW EXECUTE FUNCTION survey.scheme_reviewers_check();

COMMIT;
