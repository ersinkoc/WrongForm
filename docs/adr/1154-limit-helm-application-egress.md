# ADR 1154 — Limit Helm application egress

Status: Accepted

## Context

The chart restricts renderer traffic and access to the metrics listener. API and worker egress depends on the surrounding Kubernetes policy. Installations use different databases, DNS services and external providers.

## Decision

Expose independently enabled egress allowlists for the API and worker. Select each workload by release and component labels. Require explicit ports and destination peers. Render an empty egress list when an enabled workload has no rules. Include the same release's renderer on TCP 3000 for an isolated worker when the renderer is enabled.

## Consequences

Operators supply rules for their DB, DNS and enabled integrations before selecting a policy. Existing values render no new egress policies. Network policy enforcement depends on the cluster networking plugin and the union of policies selecting a workload.
