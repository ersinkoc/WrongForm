# ADR 1349 — Bound iOS simulator cleanup and replacement commands

Status: Accepted

## Context

In the [Intel iOS run](https://github.com/ersinkoc/WrongForm/actions/runs/49947804329/job/153951805854), almost five minutes elapsed between a terminal migration failure and the replacement announcement. About six more minutes elapsed before the replacement's boot status command started. GitHub cancelled the job during the second migration.

## Decision

Limit the shutdown and deletion of the owned simulator to 30 seconds each. Attempt deletion even when shutdown fails. Require successful deletion before creating a replacement. Allow up to 60 seconds for the replacement boot command. Allow up to 10 seconds per device status query within a three-minute polling limit. Keep the existing eight-minute boot status deadline and report which command timed out.

## Consequences

Cleanup and replacement commands can no longer consume the workflow deadline silently. The job still requires one completed Safari form journey on the requested iOS runtime.
