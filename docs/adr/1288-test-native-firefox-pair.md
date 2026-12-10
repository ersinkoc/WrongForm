# ADR 1288 — Test the packaged product on the native Firefox pair

Status: Accepted

## Context

The Playwright Firefox build covers the Gecko engine but cannot establish support for the two current Mozilla desktop release milestones.

## Decision

Resolve the current Firefox release and the latest patch of the preceding milestone through Mozilla product details. Verify the Linux x86-64 archives against Mozilla's SHA-512 manifests. Drive the extracted executables with GeckoDriver on a private loopback port against the isolated HTTPS installation.

Run at most four browsers in each independent installation in the existing Playwright matrix. Six browsers across both placements exceeded the password and submission budgets of a single installation. Keep the production limits during these tests.

## Consequences

Exercise organization sign-in, a draft edit that survives reload, and the published Turkish application at desktop and 390-pixel viewport widths. Verify email, upload a PDF, resume the mobile draft, and confirm both responses in the assigned database for the fixture. The report records real browser versions and counts in both database placements.
