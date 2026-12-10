# ADR 1289 — Verify native Safari on an isolated macOS runner

Status: Accepted

## Context

The Linux WebKit run does not exercise Apple Safari. The macOS 15 and 26 hosted images currently advertise the same Safari release, so using both images cannot establish two-release coverage.

## Decision

Run the built admin and respondent applications against a temporary local PostgreSQL installation on a macOS runner. Use the existing installation bootstrap and packaged plugin lock. Expose the test installation through loopback HTTPS and send test email only to a local Mailpit process. Use the system SafariDriver to open a disposable browser session.

Poll each local service until it reports readiness. The proxy may return a 502 while the app starts, and the macOS curl invocation can exit immediately on that response.

Select prefilled text in the browser before sending replacement keystrokes and verify the input value before saving. In one Safari run the clear command left the controlled field label intact and the next keystrokes appended to it.

Give the generated PDF fixture the file read bits required by SafariDriver. Fixture credentials and TLS material retain their private file modes.
When the attachment does not appear, record the browser file events and upload response statuses from the disposable fixture.

## Consequences

Automate organization sign-in, a saved editor change after reload, and a Turkish application that verifies its email and attaches a PDF before submission. Record the browser and macOS versions and the persisted response. Keep independent evidence for the preceding Safari release and iOS Safari 16+ on the release checklist.
