# ADR 1346 — Report incomplete iOS text entry without field values

Status: Accepted

## Context

The [Intel iOS 16.0 retry](https://github.com/ersinkoc/WrongForm/actions/runs/49925606554/job/153895448841) reached the experience page and failed both attempts to enter the company fixture. Its screenshot shows a focused, empty field. The failure report does not show whether an earlier attempt inserted any text or whether focus moved during typing.

## Decision

For focused iPhone text entry, record text length after clearing and after typing, the control's final focus and connection state, and the number of native key commands for each attempt. Print these observations only when neither attempt produces the exact expected value. Never print the fixture or the actual text.

## Consequences

The next native failure can distinguish empty input, partial input, and a disconnected or unfocused control. The typing order, retries, and equality check stay the same.
