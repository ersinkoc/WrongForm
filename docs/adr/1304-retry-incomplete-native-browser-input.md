# ADR 1304 — Retry incomplete native browser text entry once

Status: Accepted

## Context

The ARM64 Safari fixture reached the respondent form. WebDriver completed the email field commands, but reading the field back did not return the expected value. [GitHub job](https://github.com/ersinkoc/WrongForm/actions/runs/48908124743/job/150416235051)

## Decision

On a value mismatch, locate and clear the control again and repeat native character entry once. Compare the complete result before proceeding. A WebDriver command error or a second mismatch fails the fixture. The mismatch message identifies the control without recording the entered value.

## Consequences

The browser journey can recover from a single incomplete input while retaining value and persisted-response assertions.
