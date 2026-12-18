# ADR 1573 — Preserve complete local password input

Status: Accepted

## Context

The API measures local password length in Unicode code points. HTML password
length attributes measure UTF-16 code units and can truncate a pasted value.

## Decision

Keep the complete password and confirmation in browser inputs. Validate new
password length in Unicode code points on setup, recovery and account password
change. The browser applies the eight-code-point floor or the known account
minimum and the 1,024-code-point ceiling. Recovery leaves the current account
policy check to the authenticated server operation.

## Consequences

Valid passwords reach the server unchanged. Overlong passwords show an error
before submission. The server continues to enforce policy and proof checks.
