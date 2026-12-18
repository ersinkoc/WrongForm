# ADR 1560 — Validate the PDF signing identity before storage

Status: Accepted

## Context

The local PDF signer opens the configured PKCS#12 identity when a document
job runs. A wrong password or unreadable archive currently replaces a
working identity before the operator sees an error.

## Decision

Allow a plugin with approved secret access to register a validator for
its own declared tenant secret during setup. The tenant write endpoint
checks authorization and the installed revision before validation, then
rechecks them before storing the value. Run validation outside the
write transaction. Invalid input returns a generic validation error.
The local signer validates the PKCS#12 archive and password using the
same reader as the document worker.

## Consequences

An invalid replacement leaves the stored identity and audit events
unchanged. Valid values still use the tenant vault and existing
transactional update event.
