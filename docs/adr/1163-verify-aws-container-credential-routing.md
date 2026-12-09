# ADR 1163 — Verify AWS credential routing for containers and IMDSv2

Status: Accepted

## Context

The S3 request policy and the AWS SDK credential chain use separate HTTP paths. The SDK can use a container credential address or the EC2 Instance Metadata Service. [AWS container provider](https://docs.aws.amazon.com/sdkref/latest/guide/feature-container-credentials.html) · [AWS IMDS provider](https://docs.aws.amazon.com/sdkref/latest/guide/feature-imds-credentials.html)

## Decision

Exercise the registered S3 driver with the pinned SDK and synthetic local credential services. For container credentials, return a redirect before a successful retry at the configured address. For IMDSv2 with v1 fallback disabled, check that a redirected token request fails and that an ordinary token and role flow succeeds. In both paths, verify a signed S3 read uses the resulting session credentials.

## Consequences

The tests supply evidence for HTTP container credentials and IMDSv2 with v1 fallback disabled. Other AWS credential providers and independent clients require their own evidence.
