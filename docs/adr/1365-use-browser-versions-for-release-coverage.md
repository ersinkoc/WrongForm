# ADR 1365 — Use browser versions for release coverage

Status: Accepted

## Context

The browser contract in `00 §6` covers the last two desktop versions of Chrome, Edge, Firefox and Safari, and iOS Safari 16 or newer. The [Intel iOS 16.0 runs](https://github.com/ersinkoc/WrongForm/actions/runs/49995647055/artifacts/17090241174) completed the published form, uploaded its PDF, and verified a stored response. Additional simulator host experiments exercise CI infrastructure.

## Decision

Use the native iOS 16.0 respondent journey as the mobile baseline. Evaluate desktop coverage by browser version using the existing release checks. Treat manual iOS runner and simulator recovery experiments as optional infrastructure maintenance.

## Consequences

The release review uses the published browser matrix and the existing security checks. The current desktop gap is a native Safari 26 run of the packaged application.
