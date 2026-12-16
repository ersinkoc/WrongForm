# ADR 1341 — Retry a desktop Safari invalid-character response

Status: Accepted

## Context

The [Intel Safari 27.2 journey](https://github.com/ersinkoc/WrongForm/actions/runs/49903059881/job/153795227346) opened a desktop session but stopped when SafariDriver rejected a native email character with `unknown error` and `Invalid character: '\0'`. The fixture inputs contain no null characters.

## Decision

When desktop Safari explicitly returns that error on the first attempt at character-by-character input, locate and clear the control once more and send the entire value using the native element value command. Verify the complete field value. Preserve the existing outcomes for other command errors, Firefox, iPhone and failures on the last attempt.

## Consequences

The bounded fallback applies to a known SafariDriver text-entry response. The form journey still requires the actual organization login, editor persistence, public submission and stored response.
