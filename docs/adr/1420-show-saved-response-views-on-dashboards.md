# ADR 1420 — Show saved response views on dashboards

Status: Accepted

## Context

A dashboard can summarize a form's activity while the inbox holds its saved response filters, sort and columns.

## Decision

The widget stores a form ID and saved view ID. The analytics plugin returns these references. The dashboard server resolves them using the inbox query compiler and preview limits, with the viewer's current analytics and response permissions in the form workspace. Apply the dashboard workspace scope and the saved view's existing personal or shared visibility.

Display up to ten matching rows with the saved columns and provide a link to the filtered inbox. Resolve the saved view on every read so changes to its query are reflected. A missing or unreadable source has the same 404 as other dashboard widgets.

## Consequences

Saved view definitions and response values stay in the application. Dashboard configuration contains source IDs. Built-in and third-party dashboard queries receive no response preview capability.
