-- master.ctx_secret: the key that signs the request context. Generated here, owner-only; rotate by UPDATE.
BEGIN;

CREATE TABLE master.ctx_secret (
    id smallint DEFAULT 1 NOT NULL,
    key bytea DEFAULT public.gen_random_bytes(32) NOT NULL,
    CONSTRAINT ctx_secret_id_check CHECK ((id = 1))
);

-- Rows every installation starts with.
INSERT INTO master.ctx_secret DEFAULT VALUES;   -- owner-only; rotate by UPDATE (in-flight ctx expire in 2 min)

ALTER TABLE ONLY master.ctx_secret
    ADD CONSTRAINT ctx_secret_pkey PRIMARY KEY (id);

COMMIT;
