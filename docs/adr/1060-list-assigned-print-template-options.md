# ADR 1060 — List assigned print template options

Status: Accepted

## Context

The form editor can be connected to an assigned database whose form and template state has changed since the move.

## Decision

Load the current draft and selectable templates from the content database. Apply primary workspace permissions and resolve PDF designer and overlay availability from primary plugin state.

## Consequences

The editor selects templates supported by the current organization and available to the current form.
