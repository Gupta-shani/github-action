-- A survey is of a scheme's file or of a village's own file, never both (the app surveys one at a time).
--   SCHEME:  zone_cd + scheme_cd (the scheme); no village.
--   VILLAGE: scheme_cd is the village as a place (minus village_id, as everywhere access, reviewers and the log key on it),
--            village_id the village, parent_scheme_cd + zone_cd the scheme the surveyor had open (a village can lie in
--            more than one scheme; null when not known).
-- survey_type says which, worked out from the place so it can never disagree with it.
BEGIN;

ALTER TABLE survey.submissions
  ADD COLUMN survey_type text GENERATED ALWAYS AS (CASE WHEN scheme_cd < 0 THEN 'VILLAGE' ELSE 'SCHEME' END) STORED,
  ADD COLUMN parent_scheme_cd integer;

COMMENT ON COLUMN survey.submissions.survey_type IS 'SCHEME: a survey of a scheme''s file. VILLAGE: of a village''s own file (scheme_cd < 0).';
COMMENT ON COLUMN survey.submissions.parent_scheme_cd IS 'A village survey: the scheme the surveyor had open (zone_cd is its zone). Null for a scheme survey.';
COMMENT ON COLUMN survey.submissions.village_id IS 'A village survey: its village. Null for a scheme survey.';

-- The guard compares a review's row with the stored one; a generated column is not yet filled in a BEFORE trigger.
CREATE OR REPLACE FUNCTION survey.submissions_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
-- clock_skew_s and survey_type are generated after BEFORE triggers run (NULL in NEW), so they are left out of the comparison.
DECLARE review text[] := ARRAY['status', 'reviewed_by', 'reviewed_at', 'review_note', 'review_channel', 'clock_skew_s', 'survey_type'];
BEGIN
  IF TG_OP = 'DELETE' OR OLD.status <> 'SUBMITTED' OR NEW.status = 'SUBMITTED'
     OR (to_jsonb(NEW) - review) IS DISTINCT FROM (to_jsonb(OLD) - review) THEN
    RAISE EXCEPTION 'a submission is fixed once sent; only its review is filled in, once' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;

-- The surveys already sent: a scheme survey loses the village found from its location; a village survey gets its scheme
-- and zone when the village lies in one scheme only.
ALTER TABLE survey.submissions DISABLE TRIGGER trg_submissions_guard;
UPDATE survey.submissions SET village_id = NULL WHERE scheme_cd > 0 AND village_id IS NOT NULL;
UPDATE survey.submissions s
   SET village_id = -s.scheme_cd, parent_scheme_cd = one.scheme_cd,
       zone_cd = (SELECT h.lvl2_cd FROM master.proj_hier h WHERE h.lvl3_cd = one.scheme_cd LIMIT 1)
  FROM (SELECT dv.village_id, min(d.scheme_cd) AS scheme_cd
          FROM gis.dataset_villages dv
          JOIN gis.datasets d ON d.dataset_id = dv.dataset_id AND d.status <> 'DELETED' AND d.scheme_cd > 0
         GROUP BY dv.village_id HAVING count(DISTINCT d.scheme_cd) = 1) one
 WHERE s.scheme_cd < 0 AND one.village_id = -s.scheme_cd;
UPDATE survey.submissions SET village_id = -scheme_cd WHERE scheme_cd < 0 AND village_id IS DISTINCT FROM -scheme_cd;
ALTER TABLE survey.submissions ENABLE TRIGGER trg_submissions_guard;

ALTER TABLE survey.submissions ADD CONSTRAINT submissions_place_check CHECK (
  CASE WHEN scheme_cd > 0 THEN village_id IS NULL AND parent_scheme_cd IS NULL
       ELSE village_id = -scheme_cd AND (parent_scheme_cd IS NULL OR parent_scheme_cd > 0) END);

COMMIT;
