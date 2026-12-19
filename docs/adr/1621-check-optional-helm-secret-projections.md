# ADR 1621 — Check optional Helm Secret projections

Status: Accepted

## Context

The Helm rehearsal inspects Secret mounts on the running upgrade pods.
The stock upgrade fixture does not enable browser setup, private
metrics, and PostgreSQL TLS together.

## Decision

Before the upgrade rehearsal, render those options alongside verified
renderer HTTPS. Send the rendered deployments through Kubernetes API
dry-run admission and check the returned pod templates. Verify the
assignment and modes of the projected files and the flags that use
them. Keep the existing checks on the live upgrade pods.

## Consequences

The check creates no workload and reads no Secret values. It provides
evidence for the supplied chart settings. Operator-supplied admission
mutations and external secret stores remain installation-specific.
[Kubernetes API dry-run](https://kubernetes.io/docs/reference/using-api/api-concepts/#dry-run)
