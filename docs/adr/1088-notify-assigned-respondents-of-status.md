# ADR 1088 — Notify assigned respondents of status changes

Status: Accepted

## Context

An assigned database receives workflow status events and stores the original verification proof. Contact encryption keys, mail settings and the public URL are on the primary.

## Decision

Consume the status event on the assigned queue. Require the current response revision, published tracking settings and active workspace. Verify the original recipient with primary keys and reserve the tracking locator before sending with primary mail settings.

## Consequences

The original status mail and link formats stay the same. A stale event, disabled publication setting or archived workspace sends nothing. Recipient data and the link remain outside the event payload.
