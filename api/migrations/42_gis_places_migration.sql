-- gis.places: every place a file can belong to: the schemes and the villages.
BEGIN;

CREATE VIEW gis.places AS
 SELECT h.lvl3_cd AS place_cd,
    min((h.lvl3_value)::text) AS name,
    'SCHEME'::text AS kind,
    h.lvl2_cd AS zone_cd,
    min((h.lvl2_value)::text) AS zone_name
   FROM master.proj_hier h
  WHERE (((h.status)::text = 'ACTIVE'::text) AND (h.lvl3_cd IS NOT NULL))
  GROUP BY h.lvl3_cd, h.lvl2_cd
UNION ALL
 SELECT v.place_cd,
    v.name,
    'VILLAGE'::text AS kind,
    NULL::integer AS zone_cd,
    NULL::text AS zone_name
   FROM gis.villages v
  WHERE (v.status = 'ACTIVE'::text);

GRANT SELECT ON TABLE gis.places TO portal_app;

COMMIT;
