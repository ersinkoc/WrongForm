# ADR 1558 — Reload the management document after organization selection

Status: Accepted

## Context

A protected editor link can keep its fragment through sign-in. When a user
confirms the linked organization, replacing that same URL with a fragment
can become a same-document navigation. The management shell then retains
the profile and plugin catalogue from before the organization switch.

## Decision

After the session endpoint accepts an organization selection, load a new
management document. If the destination has the same path and query as the
current document, preserve its fragment in the current history entry and
reload the document. Use document replacement for other destinations.

## Consequences

The shell reads the new organization profile and the editor loads the
appropriate plugin catalogue. The link's query and fragment survive the
switch.
