SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.respondent_sessions ADD COLUMN link_context jsonb NOT NULL DEFAULT '{"prefill":{},"url":{}}';

UPDATE core.respondent_sessions
SET link_context = jsonb_build_object('prefill', initial_values, 'url', '{}'::jsonb)
WHERE initial_values <> '{}'::jsonb;

ALTER TABLE core.respondent_sessions ADD CONSTRAINT respondent_sessions_link_context_check
  CHECK (jsonb_typeof(link_context) = 'object'
    AND jsonb_typeof(link_context->'prefill') IS NOT DISTINCT FROM 'object'
    AND jsonb_typeof(link_context->'url') IS NOT DISTINCT FROM 'object');

RESET ROLE;
