-- survey.forms: the survey form (versioned: one draft, one published).
BEGIN;

CREATE TABLE survey.forms (
    form_id bigint NOT NULL,
    version integer NOT NULL,
    status text DEFAULT 'DRAFT'::text NOT NULL,
    name text NOT NULL,
    name_hi text,
    fields jsonb DEFAULT '[]'::jsonb NOT NULL,
    fields_sha256 text,
    max_distance_m integer DEFAULT 100 NOT NULL,
    max_accuracy_m integer DEFAULT 30 NOT NULL,
    created_by bigint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by bigint,
    updated_at timestamp with time zone,
    published_by bigint,
    published_at timestamp with time zone,
    CONSTRAINT forms_check CHECK (((status = 'DRAFT'::text) OR ((fields_sha256 IS NOT NULL) AND (published_by IS NOT NULL) AND (published_at IS NOT NULL)))),
    CONSTRAINT forms_fields_check CHECK ((jsonb_typeof(fields) = 'array'::text)),
    CONSTRAINT forms_fields_sha256_check CHECK ((fields_sha256 ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT forms_max_accuracy_m_check CHECK (((max_accuracy_m >= 1) AND (max_accuracy_m <= 500))),
    CONSTRAINT forms_max_distance_m_check CHECK ((max_distance_m >= 5)),
    CONSTRAINT forms_name_check CHECK (((char_length(btrim(name)) >= 1) AND (char_length(btrim(name)) <= 200))),
    CONSTRAINT forms_name_hi_check CHECK ((char_length(name_hi) <= 200)),
    CONSTRAINT forms_status_check CHECK ((status = ANY (ARRAY['DRAFT'::text, 'PUBLISHED'::text, 'RETIRED'::text]))),
    CONSTRAINT forms_version_check CHECK ((version > 0))
);

ALTER TABLE survey.forms ALTER COLUMN form_id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME survey.forms_form_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

ALTER TABLE ONLY survey.forms
    ADD CONSTRAINT forms_pkey PRIMARY KEY (form_id);

ALTER TABLE ONLY survey.forms
    ADD CONSTRAINT forms_version_key UNIQUE (version);

CREATE UNIQUE INDEX forms_one_draft ON survey.forms USING btree (status) WHERE (status = 'DRAFT'::text);

CREATE UNIQUE INDEX forms_one_published ON survey.forms USING btree (status) WHERE (status = 'PUBLISHED'::text);

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE survey.forms TO portal_app;

ALTER TABLE ONLY survey.forms
    ADD CONSTRAINT forms_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(user_id);

ALTER TABLE ONLY survey.forms
    ADD CONSTRAINT forms_published_by_fkey FOREIGN KEY (published_by) REFERENCES auth.users(user_id);

ALTER TABLE ONLY survey.forms
    ADD CONSTRAINT forms_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES auth.users(user_id);

CREATE TRIGGER trg_forms_guard BEFORE DELETE OR UPDATE ON survey.forms FOR EACH ROW EXECUTE FUNCTION survey.forms_guard();

CREATE TRIGGER trg_no_truncate BEFORE TRUNCATE ON survey.forms FOR EACH STATEMENT EXECUTE FUNCTION survey.block_change();

COMMIT;
