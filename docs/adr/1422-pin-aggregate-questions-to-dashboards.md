# ADR 1422 — Pin aggregate questions to dashboards

Status: Accepted

## Context

An authorized inbox user can ask about aggregate responses. A dashboard should show the current masked results of the approved question without requesting a new model response on each visit.

## Decision

After a successful inbox question, offer eligible dashboard owners a sealed question and validated plan for that form publication. Bind it to the organization, form, workspace, publication and requesting member. Store the sealed configuration in the widget. Require the original member and current source permissions when attaching it.

For each dashboard read, check the viewer's current AI, analytics and response permissions, plus the dashboard workspace and the same form publication. Rebuild the safe field catalog and run the existing aggregate compiler and disclosure rules. Render the current table and chart. The provider-generated explanation remains in the original inbox answer.

## Consequences

Dashboard views consume no model tokens. The dashboard definition carries ciphertext instead of the question or filter values. A new publication requires a new question. Cards use the installation key ring and depend on access to their sealing key version.
