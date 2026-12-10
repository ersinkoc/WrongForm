# ADR 1175 — Measure and limit organization file storage

Status: Accepted

## Context

Organization plans define `storageBytes`. File producers have per-operation bounds but share no organization allowance. Scanning every retained file for each new allocation would make admission depend on the organization's history.

## Decision

Maintain a derived total of original bytes for clean and quarantined files in the active content database. Preserve existing file retention. Empty totals have no row. Backfill existing files and update totals in the same transaction as changes to file size or status. Offline copying rebuilds the total from the inserted file rows and verifies it against the source.

Unexpired unfinished uploads reserve their declared length separately. Serialize allocations and upload completion per organization in the active content database. Enforce the primary plan's limit against retained bytes and active reservations before accepting new allocations. Finalizing an unexpired upload converts its reservation to the canonical size, including after a plan reduction. A missing or null limit is unlimited. At capacity, reject new allocations with `quota.storage`. Replays keep their existing results. Report retained usage and active reservations separately so the organization can understand available capacity.

## Consequences

Quota accounting measures logical file bytes. Temporary staging copies, encryption overhead and rejected content are outside the allowance. Expired reservations stop consuming capacity without changing existing cleanup rules.

Generated outputs use the same lock at publication. Bulk documents and response exports may transfer a private candidate before checking the live source. A refused candidate follows the existing unpublished-output cleanup. Previously published files remain available. Exact usage is reported as decimal strings alongside the safe-integer compatibility count.
