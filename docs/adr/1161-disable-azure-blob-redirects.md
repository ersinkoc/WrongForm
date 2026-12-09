# ADR 1161 — Disable Azure Blob redirects

Status: Accepted

## Context

The Azure Blob driver uses its own SDK transport. The SDK's Node HTTP pipeline normally follows same-origin redirects. WrongForm connects to the endpoint configured by the installation operator.

## Decision

Pass the [Node pipeline's redirect limit](https://learn.microsoft.com/en-us/javascript/api/%40azure/core-rest-pipeline/redirectpolicyoptions) of zero to the pinned Azure Blob SDK. Keep the existing retry budget for transient failures. The same client configuration applies to account key and SAS connection strings.

## Consequences

The Azure driver returns the initial redirect as a storage error. Installations use the final endpoint in their connection string. A local HTTP test exercises the actual registered driver for both connection string types.
