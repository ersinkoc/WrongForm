# ADR 1233 — Verify default inbox and export schedule permissions

Status: Accepted

## Context

Personal inbox views, shared views and export schedules apply different
ownership and permission rules. Individual route tests use selected grants.

## Decision

Exercise the normal routes with every default role in two organizations.
All five can maintain their own views and read shared views. Owners, admins
and reviewers can maintain shared views and list eligible assignees. Among
default roles, only owners and admins can maintain their own export schedules.
Keep schedules paused and check recipient eligibility and owner isolation.

## Consequences

The report records the covered routes. Applying a personal view requires its
owner. Eligible recipients cannot read or change the schedule owner's record.
