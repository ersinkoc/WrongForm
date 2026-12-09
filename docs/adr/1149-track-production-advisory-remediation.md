# ADR 1149 — Track production advisory remediation

Status: Accepted

## Context

The production dependency check runs when code changes. A new advisory can also affect the existing lockfile between pushes. The release needs published time limits for assessing and updating affected packages.

## Decision

Check the default branch's production lockfile daily using the existing registry and pinned pnpm. Keep the push and PR gate at moderate severity. Make the daily and manual checks report low or higher severity as failures and retain the JSON report for each run. Publish remediation deadlines and a monthly dependency review in the maintenance policy.

## Consequences

Maintainers can see advisories on a revision with no recent commits. Published application versions and operating-system dependencies still need their own assessment.
