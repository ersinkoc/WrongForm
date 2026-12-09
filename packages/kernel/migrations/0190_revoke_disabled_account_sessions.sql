SET LOCAL ROLE wrongform_platform;

CREATE FUNCTION core.revoke_disabled_account_sessions() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  -- Conflict with the account key-share lock used by session issuance.
  PERFORM id FROM core.users WHERE id = NEW.id FOR UPDATE;
  UPDATE core.sessions SET revoked_at = clock_timestamp()
    WHERE user_id = NEW.id AND revoked_at IS NULL;
  RETURN NULL;
END;
$$;

CREATE TRIGGER users_revoke_disabled_account_sessions AFTER UPDATE OF status ON core.users
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.status <> 'active')
  EXECUTE FUNCTION core.revoke_disabled_account_sessions();

UPDATE core.sessions AS session SET revoked_at = statement_timestamp()
FROM core.users AS account
WHERE session.user_id = account.id AND account.status <> 'active' AND session.revoked_at IS NULL;

RESET ROLE;
