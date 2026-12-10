# ADR 1242 — Verify default tenant configuration permissions

Status: Accepted

## Context

Script authoring and response key management use organization owner permissions.
Tenant SMTP settings use plugin management permissions.

## Decision

Exercise the normal configured server with all five roles in two organizations.
Use a harmless script, a local response key and a test SMTP relay configuration.
Check script isolation, the selected organization's key state, and SMTP revisions
and redaction. The fixture does not send mail.

## Consequences

The OpenAPI report records default-role evidence for the twelve settings operations.
