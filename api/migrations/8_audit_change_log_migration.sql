-- audit.change_log: one row per changed row of an audited table (old and new values), kept for a year, never edited.
BEGIN;

CREATE TABLE audit.change_log (
    id bigint NOT NULL,
    occurred_at timestamp with time zone DEFAULT now() NOT NULL,
    txid bigint DEFAULT txid_current() NOT NULL,
    request_id uuid,
    user_id bigint,
    session_id uuid,
    source text NOT NULL,
    schema_name text NOT NULL,
    table_name text NOT NULL,
    pk_value text NOT NULL,
    operation character(1) NOT NULL,
    changed_columns text[],
    old_data jsonb,
    new_data jsonb,
    db_user text DEFAULT SESSION_USER NOT NULL,
    screen_name text,
    CONSTRAINT change_log_single_operation_check CHECK ((operation = ANY (ARRAY['I'::bpchar, 'U'::bpchar, 'D'::bpchar]))),
    CONSTRAINT change_log_single_source_check CHECK ((source = ANY (ARRAY['APP'::text, 'AUTH_SVC'::text, 'JOB'::text, 'DB'::text])))
);

ALTER TABLE audit.change_log ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME audit.change_log_single_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

ALTER TABLE ONLY audit.change_log
    ADD CONSTRAINT change_log_pkey PRIMARY KEY (id);

CREATE INDEX ix_cl_occurred ON audit.change_log USING btree (occurred_at);

CREATE INDEX ix_cl_request ON audit.change_log USING btree (request_id) WHERE (request_id IS NOT NULL);

CREATE INDEX ix_cl_row ON audit.change_log USING btree (schema_name, table_name, pk_value, occurred_at DESC);

CREATE INDEX ix_cl_user ON audit.change_log USING btree (user_id, occurred_at DESC);

CREATE TRIGGER trg_cl_immutable BEFORE DELETE OR UPDATE ON audit.change_log FOR EACH ROW EXECUTE FUNCTION audit.block_mutation();

CREATE TRIGGER trg_cl_notrunc BEFORE TRUNCATE ON audit.change_log FOR EACH STATEMENT EXECUTE FUNCTION audit.block_mutation();

COMMIT;
