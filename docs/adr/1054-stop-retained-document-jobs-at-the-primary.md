# ADR 1054 — Stop retained document jobs at the primary database

Status: Accepted

## Context

A planned or rendering PDF job can remain in the primary database when an organization is assigned elsewhere. A published document affects private storage, workflow progress, and email delivery.

## Decision

The primary job checks shared placement before preparing a render, publishing its result, or recording a terminal failure. The tenant row lock protects publication and any follow-up events. Rendering can finish outside the database transaction while the subsequent publication checks the current placement again.

## Consequences

An old primary job leaves private files and workflow state untouched after placement changes. The existing permission and response revision checks still apply to shared jobs.
