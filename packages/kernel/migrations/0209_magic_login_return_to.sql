SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.magic_login_tokens
  ADD COLUMN return_to text,
  ADD CONSTRAINT magic_login_tokens_return_to_length CHECK (char_length(return_to) BETWEEN 1 AND 2048);

RESET ROLE;
