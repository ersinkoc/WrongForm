# ADR 1153 — Document deployment network boundaries

Status: Accepted

## Context

Operators need to distinguish public listeners and internal dependencies from optional connections. Some installation or organization settings choose destinations, and application controls differ by transport.

## Decision

Record the packaged Compose and Helm listeners, backend connections, optional outbound services, and settings that select destinations. Show the transport and authorization for each. Check the documented plugin host grants against the deployment lockfile in the regular test suite.

## Consequences

Operators can review each feature before permitting traffic. The inventory describes application controls and the supplied network policies. Deployment-specific firewall rules and additional plugin destinations remain the operator's responsibility.
