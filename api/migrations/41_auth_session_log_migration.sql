-- auth.session_log: a view of each session with its client, for the audit screens.
BEGIN;

CREATE VIEW auth.session_log AS
 SELECT s.session_id,
    s.user_id,
    u.username,
    s.created_at AS login_at,
        CASE
            WHEN (s.revoked_reason = 'LOGOUT'::text) THEN s.revoked_at
            ELSE NULL::timestamp with time zone
        END AS logout_at,
        CASE
            WHEN (s.revoked_reason = 'LOGOUT'::text) THEN NULL::timestamp with time zone
            ELSE LEAST(s.revoked_at,
            CASE
                WHEN (LEAST(s.idle_expires_at, s.absolute_expires_at) <= now()) THEN LEAST(s.idle_expires_at, s.absolute_expires_at)
                ELSE NULL::timestamp with time zone
            END)
        END AS ended_at,
        CASE
            WHEN (s.revoked_at IS NOT NULL) THEN s.revoked_reason
            WHEN (LEAST(s.idle_expires_at, s.absolute_expires_at) <= now()) THEN 'EXPIRED'::text
            ELSE NULL::text
        END AS end_reason,
    s.last_seen_at,
    c.device_id,
    c.device_type,
    c.device_vendor,
    c.device_model,
    c.os_name,
    c.os_version,
    c.browser_name,
    c.browser_version,
    c.user_agent,
    c.ip_address,
    c.forwarded_for,
    c.via,
    c.proxy_suspected,
    c.timezone,
    c.language,
    c.screen_width,
    c.screen_height,
    c.viewport_width,
    c.viewport_height,
    c.orientation,
    c.pixel_ratio,
    c.cpu_cores,
    c.device_memory_gb,
    c.connection_type,
    c.downlink_mbps,
    c.rtt_ms,
    c.webgl
   FROM ((auth.sessions s
     JOIN auth.users u ON ((u.user_id = s.user_id)))
     LEFT JOIN auth.session_clients c ON ((c.session_id = s.session_id)));

GRANT SELECT ON TABLE auth.session_log TO portal_auth_svc;

COMMIT;
