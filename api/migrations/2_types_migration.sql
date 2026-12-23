-- Baseline: the enumerated types the tables use.
BEGIN;

CREATE TYPE auth.user_status AS ENUM (
    'PENDING',
    'ACTIVE',
    'LOCKED',
    'SUSPENDED',
    'DISABLED'
);

CREATE TYPE master.effect AS ENUM (
    'DENY',
    'REQUIRE'
);

CREATE TYPE master.scope_kind AS ENUM (
    'SELF',
    'SUBTREE'
);

COMMIT;
