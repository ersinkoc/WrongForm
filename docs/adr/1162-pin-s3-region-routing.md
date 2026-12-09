# ADR 1162 — Keep S3 requests in the configured region

Status: Accepted

## Context

WrongForm configures an S3 bucket and region in each installation. The AWS SDK offers optional [region following](https://docs.aws.amazon.com/sdk-for-javascript/v3/developer-guide/migrate-s3.html#amazon-s3-region-redirects), which resends a request with a corrected region after a permanent redirect.

## Decision

Explicitly disable SDK region following. Treat redirection as a storage error and keep normal HTTP retries at the configured destination. Use the same policy with AWS and custom S3 endpoints.

## Consequences

The operator configures the bucket's actual region and service endpoint. A local HTTP test verifies ordinary signed reads, a 301 carrying the bucket's region, and a 307 with a replacement URL.
