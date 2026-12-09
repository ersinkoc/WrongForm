# ADR 1078 — Ask about assigned form responses

Status: Accepted

## Context

The inbox uses a two-stage model interaction to plan and explain an aggregate. A form's publication and response rows may be on a dedicated database while provider policy remains on primary.

## Decision

Read the publication and compute the protected aggregate on the assigned database. Resolve the editor, workspace, enabled plugins, and model policy on primary. Revalidate the publication and placement before calculation and before returning the answer. Preserve the current replica policy for shared content.

## Consequences

The model receives the same approved field metadata and masked aggregate on both placements. A changed publication, workspace, or placement invalidates the response.
