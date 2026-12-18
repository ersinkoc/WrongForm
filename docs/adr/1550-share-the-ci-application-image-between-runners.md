# ADR 1550 — Share the CI application image between runners

Status: Accepted. Updates the runner placement in ADR 1538.

## Context

The Compose job runs both browser suites after installation, delivery, documentation and accessibility checks. Its duration determines when the default-branch CI can finish.

## Decision

Build the application once in the same CI run. Publish a short-lived internal artifact and verify its archive digest, image ID, platform, component label and source revision when loading it. Run the Linux browser matrix and native Firefox sequentially on a separate runner. Keep their artifacts and require both suites in the final CI check.

## Consequences

The browser runner and Compose runner work in parallel on the same application image. The browser runner retains the network lifecycle ordering from ADR 1538. PDF and archive checks continue to use the exact images measured on the Compose runner.
