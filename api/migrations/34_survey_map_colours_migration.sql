-- survey.map_colours: the colours surveyed plots are drawn in (one row).
BEGIN;

CREATE TABLE survey.map_colours (
    only_row boolean DEFAULT true NOT NULL,
    approved_colour text NOT NULL,
    waiting_colour text NOT NULL,
    updated_by bigint,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT map_colours_approved_colour_check CHECK ((approved_colour ~ '^#[0-9a-f]{6}$'::text)),
    CONSTRAINT map_colours_only_row_check CHECK (only_row),
    CONSTRAINT map_colours_waiting_colour_check CHECK ((waiting_colour ~ '^#[0-9a-f]{6}$'::text))
);

-- Rows every installation starts with.
INSERT INTO survey.map_colours (approved_colour, waiting_colour) VALUES ('#16a34a', '#f59e0b') ON CONFLICT DO NOTHING;

ALTER TABLE ONLY survey.map_colours
    ADD CONSTRAINT map_colours_pkey PRIMARY KEY (only_row);

GRANT SELECT,UPDATE ON TABLE survey.map_colours TO portal_app;

ALTER TABLE ONLY survey.map_colours
    ADD CONSTRAINT map_colours_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES auth.users(user_id);

CREATE TRIGGER trg_audit AFTER INSERT OR DELETE OR UPDATE ON survey.map_colours FOR EACH ROW EXECUTE FUNCTION audit.row_change('only_row', '');

COMMIT;
