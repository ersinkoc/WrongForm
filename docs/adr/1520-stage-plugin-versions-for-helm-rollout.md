# ADR 1520 — Stage plugin versions for a Helm rollout

Status: Accepted

## Context

The immutable candidate image can contain a newer plugin version under
the same package and permissions. Reusing the baseline Secret for the
candidate stops both candidate workloads with a lock mismatch.

## Decision

Prepare a separate candidate configuration from the existing JSON and
the two image locks. Require the existing identity to match the old lock.
Update only already installed first-party versions with unchanged package,
trust, and permission sets. Reject incompatible installed entries. Keep
other configuration values and write the result to a new private file.

## Consequences

The rehearsal mounts a separate Secret for the candidate pods. Previous
pods and rollback retain the original one. New bundled plugins stay
uninstalled. The kernel still validates the normal lock and manifests.
