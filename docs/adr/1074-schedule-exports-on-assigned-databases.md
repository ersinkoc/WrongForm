# ADR 1074 — Schedule exports on the assigned database

Status: Accepted

## Context

An export schedule belongs to its form. Each due occurrence creates a separate export for each currently eligible recipient.

## Decision

Store and edit the schedule on the form's assigned database. Look up the owner, active workspace, and eligible recipients on primary. Run the existing schedule worker on the assigned queue. Lock the active placement and schedule during dispatch. Queue each recipient's export and advance the schedule in the same content transaction.

## Consequences

The shared worker skips retained schedules after a tenant move. A late or repeated tick advances the current schedule once. Recipients retain the same owner-specific export history and download rules.
