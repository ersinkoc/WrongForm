# ADR 1009 — Create editor forms on the assigned database

Status: Accepted

## Context

An organization needs to create and duplicate editable drafts on the same assigned database that serves them to the editor.

## Decision

Check workspace membership and effective plugins on the primary. Keep new forms, tenant templates, duplicate source drafts, digitization records, and creation receipts on the assigned database. Resolve installation templates on the primary. Create a form and its initial draft, replay receipt, and outbox event in one assigned transaction.

## Consequences

A successful request opens directly in the editor. Retrying preserves the form identity and the original source draft. Existing shared workflows retain their contract.
