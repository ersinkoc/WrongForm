# ADR 0951 — Keep password policy local

Status: Accepted

## Context

Organizations set a minimum length for new local passwords. An earlier proposal called for distributing a password breach catalogue. The installation owner selected the local policy without a catalogue.

## Decision

Enforce the existing maximum of the minimum lengths set by active organizations when a member changes their local password. Preserve stored legacy breach requirements until a manager explicitly clears the setting with a current revision. Offer the action only where that setting exists.

## Consequences

The application needs no breach data or network request. Existing passwords and sessions remain valid. The organization records the policy update in its audit log.
