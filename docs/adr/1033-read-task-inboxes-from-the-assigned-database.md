# ADR 1033 — Read task inboxes from the assigned database

Status: Accepted

## Context

Workflow tasks and their responses move with organization content. The primary database continues to hold current membership, role, and workspace information.

## Decision

Read open and completed tasks from the assigned database. Resolve the active account and organization membership, role, and readable workspace scope from the primary database. Use the existing eligibility, deadline, and response rules in the task query.

## Consequences

Members see the tasks for their current role without copying membership records into the assigned database. Workspace archives remove affected tasks from both the list and the form filter.
