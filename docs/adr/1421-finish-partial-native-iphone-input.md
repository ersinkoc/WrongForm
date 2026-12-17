# ADR 1421 — Complete partial native iPhone input

Status: Accepted

## Context

The [iOS 16.0 startup report](https://github.com/ersinkoc/WrongForm/actions/runs/50105862031/artifacts/17144420856) shows that the compatibility runtime opened the form and that the journey reached the experience page. The company control remained focused with the first word of the expected text after both input attempts.

## Decision

After the second focused iPhone input attempt, allow one completion of a nonempty exact prefix. Verify the control and its cursor at the end of the prefix. Send at most 32 missing characters with native WebDriver key commands, using the native Space key for spaces. Compare the entire value again before advancing.

## Consequences

The probe can complete partial input without resetting confirmed characters. It retains the full value assertion and the existing diagnostics limited to lengths, focus and command counts.
