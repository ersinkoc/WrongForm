# ADR 1464 — Deliver form responses through the Google Sheets worker

Status: Accepted

## Context

An enabled mapping must deliver response changes in both database placements. The provider can accept a write and lose its reply, and an older queued event can run after a newer one.

## Decision

Queue tenant, response and event references only. The subscription and worker verify the mapping revision, publication, connection and activation time. Ignore events from before activation. Follow the owning database for the current response and retain the metadata reservation in the installation authority, keyed by tenant, form, spreadsheet, tab and response. Commit the reservation before writing to Google.

Serialize deliveries for a response through its database row. Read its latest stored public values and resolve mapped field IDs against the current and original publications. Write scalars directly and encode structured public answers as literal JSON text. An unavailable value clears the corresponding mapped cell. The worker leaves cells outside the current mapping alone.

Retry temporary failures through the existing queue with the same reserved ID. Record permanent provider failures in the local audit log. Store rotated credentials encrypted and send no answer values in jobs or logs.

## Consequences

An acknowledged or ambiguous write can be replayed against the same row. A pause, publication change or connection replacement invalidates pending delivery for that mapping revision. This worker performs forward delivery; existing rows stay in Google Sheets when a mapping is paused or a response is removed.
