# ADR 1472 — Check packaged localization through PDF

Status: Accepted

## Context

The release matrix requires English and Turkish administration and Arabic and Hebrew right-to-left form and PDF support. Unit tests cover locale rules and print markup. Release review needs evidence from the packaged application.

## Decision

Use the existing Compose application and PDF renderer rehearsal. In Chromium, change and reload the organization admin language, then switch a published form to Arabic and Hebrew while retaining the typed answers. Submit the forms through the browser and generate their automatic PDFs through the document job API. Verify translated field labels and right-to-left column coordinates in the extracted PDFs.

## Consequences

CI retains a report for the same application and renderer images used by the PDF latency rehearsal. The localization probe runs after the latency measurements in the same disposable installation.
