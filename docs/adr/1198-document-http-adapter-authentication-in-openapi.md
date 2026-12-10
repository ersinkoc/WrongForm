# ADR 1198 — Document HTTP adapter authentication in OpenAPI

Status: Accepted

## Context

The HTTP adapter and OpenAPI generator consume the same route definitions. The generated document currently omits whether the adapter requires a management or platform identity. An authorization coverage review cannot classify otherwise identical operations from the contract.

## Decision

Emit `x-wrongform-authentication` for each documented operation. Its value is `required` for the management adapter gate, `platform` for the platform administrator gate, `optional` for management identity lookup without an identity requirement, or `none` when the shared adapter does not authenticate. Setup, pending sessions, SCIM, federated callbacks and respondent handlers can enforce their own proofs. The extension describes only the shared gate.

The packaged deployment test reads the document and checks that platform operations declare the platform gate and management operation defaults require a management identity. Explicit named exceptions identify handler-owned management protocols for review. In-process fixtures verify agreement between the document and the two adapter authenticators.

## Consequences

Coverage tooling can classify each documented operation without duplicating route metadata. Tenant isolation and authorization inside handlers still require independent evidence.
