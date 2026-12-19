# ADR 1619 — Bind accessibility to the CI image archive

Status: Accepted

## Context

Accessibility and PDF now run in separate jobs. Two Docker runners can
report a configuration digest and an OCI descriptor digest for the same
verified application archive. Comparing the local image IDs alone can
reject valid evidence.

## Decision

Record the verified application archive in the accessibility report.
For candidates containing this change, require accessibility and PDF
to match the candidate, run, archive digest and prepared image ID.
Each report must identify the local image it measured.

## Consequences

Different local IDs can represent the same verified archive. Older
accessibility reports that did not record an archive still require an
identical local image ID. PDF and localization still share both images
within their dedicated job.
