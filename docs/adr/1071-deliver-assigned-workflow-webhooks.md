# ADR 1071 — Deliver workflow webhooks on the assigned database

Status: Accepted

## Context

A workflow webhook uses a registered endpoint alongside the workflow, pinned response revision, and delivery result. The publisher's permissions and endpoint signing secret remain on primary.

## Decision

Consume workflow webhook requests on the assigned event queue. Read the endpoint, workflow, and selected response fields from that database. Resolve the publisher, active workspace, and signing secret on primary. Record the workflow result with the event claim on the content database.

## Consequences

The existing transport and field selection rules apply on both placements. Replaying a consumed request leaves one result. A changed endpoint, revoked publisher, archived workspace, or stale response cannot send protected data.
