-- auth.session_clients: the browser or device and network of each session.
BEGIN;

CREATE TABLE auth.session_clients (
    session_id uuid NOT NULL,
    device_id text,
    device_type text,
    device_vendor text,
    device_model text,
    os_name text,
    os_version text,
    browser_name text,
    browser_version text,
    user_agent text,
    ip_address inet,
    forwarded_for text,
    via text,
    proxy_suspected boolean NOT NULL,
    timezone text,
    language text,
    screen_width integer,
    screen_height integer,
    viewport_width integer,
    viewport_height integer,
    orientation text,
    pixel_ratio real,
    cpu_cores integer,
    device_memory_gb real,
    connection_type text,
    downlink_mbps real,
    rtt_ms integer,
    webgl boolean
);

ALTER TABLE ONLY auth.session_clients
    ADD CONSTRAINT session_clients_pkey PRIMARY KEY (session_id);

CREATE INDEX ix_session_clients_device ON auth.session_clients USING btree (device_id);

GRANT SELECT,INSERT ON TABLE auth.session_clients TO portal_auth_svc;

ALTER TABLE ONLY auth.session_clients
    ADD CONSTRAINT session_clients_session_id_fkey FOREIGN KEY (session_id) REFERENCES auth.sessions(session_id) ON DELETE CASCADE;

CREATE TRIGGER trg_audit AFTER INSERT OR DELETE OR UPDATE ON auth.session_clients FOR EACH ROW EXECUTE FUNCTION audit.row_change('session_id', '');

COMMIT;
