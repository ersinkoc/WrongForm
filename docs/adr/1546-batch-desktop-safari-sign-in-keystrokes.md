# ADR 1546 — Batch desktop Safari sign-in keystrokes

Status: Accepted

## Context

In the [Intel Safari journey](https://github.com/ersinkoc/WrongForm/actions/runs/50302924751/job/155162140491), the driver stopped answering native key commands while entering the organization sign-in email, before the editor opened.

## Decision

Send each synthetic sign-in field as one native Element Send Keys command on the first desktop Safari attempt. Keep the existing empty-field decision and exact value check. If a completed command leaves an incomplete value, clear it and use the existing character-by-character attempt. An unanswered command fails the journey.

## Consequences

The happy path uses two native typing commands for sign-in. The test still submits the ordinary login form, opens the organization, and verifies that the editor persists a change.
