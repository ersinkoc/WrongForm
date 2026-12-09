# ADR 1023 — Route the form template gallery

Status: Accepted

## Context

Form creation resolves organization templates on the assigned database and system templates on the primary. The gallery needs to show the same records before a user creates a form.

## Decision

Read organization templates from their assigned database. Read system templates and check workspace permissions on the primary. Page through the combined list in template identifier order and keep the system language preference.

## Consequences

The gallery and form creation select the same template version of the organization data. A retained primary copy of a template cannot appear in the gallery after the organization moves.
