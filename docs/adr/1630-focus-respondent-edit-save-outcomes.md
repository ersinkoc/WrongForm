# ADR 1630 — Focus respondent edit save outcomes

Status: Accepted

## Context

Saving disables the editor controls. On a request failure or successful
correction, keyboard focus can fall back to the document as controls
are disabled or removed.

## Decision

Focus the correction receipt heading on success and preserve the editor
language and direction. Keep first-invalid-field focus for validation
errors. Focus the alert for other failures so Tab reaches the available
save or reload action. Keep the entered answers and existing revision
until a save succeeds or the respondent explicitly reloads.
