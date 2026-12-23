-- Two survey forms instead of one: the SCHEME form (surveys of a scheme's files) and the VILLAGE form (surveys of a
-- village's own file), each with its own versions, one draft and one published version.
-- The village form starts as a copy of every published and retired version of today's form, with the same version
-- numbers, so an app that filled a village survey with today's form is still accepted.
-- Field keys are random and unique, so a key means the same question in both forms.
BEGIN;

ALTER TABLE survey.forms ADD COLUMN survey_type text NOT NULL DEFAULT 'SCHEME'
  CONSTRAINT forms_survey_type_check CHECK (survey_type IN ('SCHEME', 'VILLAGE'));
COMMENT ON COLUMN survey.forms.survey_type IS 'SCHEME: the form of scheme surveys. VILLAGE: the form of village surveys (survey.submissions.survey_type).';

ALTER TABLE survey.forms DROP CONSTRAINT forms_version_key;
ALTER TABLE survey.forms ADD CONSTRAINT forms_version_key UNIQUE (survey_type, version);
DROP INDEX survey.forms_one_draft;
DROP INDEX survey.forms_one_published;
CREATE UNIQUE INDEX forms_one_draft ON survey.forms USING btree (survey_type) WHERE (status = 'DRAFT'::text);
CREATE UNIQUE INDEX forms_one_published ON survey.forms USING btree (survey_type) WHERE (status = 'PUBLISHED'::text);

INSERT INTO survey.forms (survey_type, version, status, name, name_hi, fields, fields_sha256, max_distance_m, max_accuracy_m,
                          created_by, created_at, updated_by, updated_at, published_by, published_at)
SELECT 'VILLAGE', version, status, name, name_hi, fields, fields_sha256, max_distance_m, max_accuracy_m,
       created_by, created_at, updated_by, updated_at, published_by, published_at
  FROM survey.forms WHERE survey_type = 'SCHEME' AND status <> 'DRAFT' ORDER BY version;

-- Every new row names its type.
ALTER TABLE survey.forms ALTER COLUMN survey_type DROP DEFAULT;

COMMIT;
