-- changed_labels (migration 44) is a generated column like survey_type: NULL in NEW during a BEFORE trigger, so the guard
-- must leave it out too, or reviewing a survey that changed a field is refused.
BEGIN;

CREATE OR REPLACE FUNCTION survey.submissions_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
-- clock_skew_s, survey_type and changed_labels are generated after BEFORE triggers run (NULL in NEW), so they are left out of the comparison.
DECLARE review text[] := ARRAY['status', 'reviewed_by', 'reviewed_at', 'review_note', 'review_channel', 'clock_skew_s', 'survey_type', 'changed_labels'];
BEGIN
  IF TG_OP = 'DELETE' OR OLD.status <> 'SUBMITTED' OR NEW.status = 'SUBMITTED'
     OR (to_jsonb(NEW) - review) IS DISTINCT FROM (to_jsonb(OLD) - review) THEN
    RAISE EXCEPTION 'a submission is fixed once sent; only its review is filled in, once' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;

COMMIT;
