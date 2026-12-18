# ADR 1504 — Retry confirmed desktop Safari attachment timeouts

Status: Accepted

## Context

The Intel [native journey](https://github.com/ersinkoc/WrongForm/actions/runs/50241890021/job/154956202508)
stopped before opening the application. SafariDriver returned `session not
created` while waiting for the local Safari process's `RWIApplication`.

## Decision

Apply the existing initial Safari attachment retry to desktop sessions.
Retry the identical request once when the WebDriver response confirms that
no session was created and names the attachment timeout. The iPhone-specific
reopen step continues to apply only to the iPhone fixture.

## Consequences

The desktop journey still needs a real session, successful application
navigation and a stored response. A transport failure or failure within the
journey ends the run.
