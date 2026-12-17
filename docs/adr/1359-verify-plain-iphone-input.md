# ADR 1359 — Verify plain iPhone input before moving on

Status: Accepted

## Context

The [Intel iOS 16.0 run](https://github.com/ersinkoc/WrongForm/actions/runs/49984019116/job/154071688012) verified email, then the contact page stayed open because SafariDriver entered only one digit of the test identity number. The plain fill command acknowledged the request without checking the field's value. The address fixtures use the same command. [Form diagnostic](https://github.com/ersinkoc/WrongForm/actions/runs/49984019116/artifacts/17083954816)

## Decision

Use the existing focused, exact-value-checked entry for plain iPhone form controls. Try the whole value first, allow the bounded observation and use the existing character retry when necessary. Keep native input and the existing desktop plain-fill behavior.

## Consequences

The journey detects incomplete identity and address input at the control where it occurs. Production validation and the required form response are unaffected.
