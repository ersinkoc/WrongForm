# ADR 1289 — Verify native Safari on an isolated macOS runner

Status: Accepted

## Context

The Linux WebKit run does not exercise Apple Safari. GitHub lists Safari 27 on its macOS 26 ARM64 image and Safari 26 on its macOS 15 Intel image.

On the macOS 26 Intel runner, SafariDriver timed out before it could create an empty browser session. GitHub documents a working SafariDriver session on the macOS 15 Intel image in its [runner comparison](https://github.com/actions/runner-images/issues/15262).

## Decision

Run the built admin and respondent applications against a temporary local PostgreSQL installation on a macOS runner. Use the existing installation bootstrap and packaged plugin lock. Expose the test installation through loopback HTTPS and send test email only to a local Mailpit process. Use the system SafariDriver to open a disposable browser session.

Run the same journey on both architectures. Homebrew supplies the ARM64 test tools. On Intel, verify pinned release archive digests and unpack the PostgreSQL 19 command-line tools from Postgres.app, plus Caddy and Mailpit, into the job directory.

Poll each local service until it reports readiness. The proxy may return a 502 while the app starts, and the macOS curl invocation can exit immediately on that response.

Select the prefilled editor label before sending replacement keystrokes, then verify the exact label in the saved draft. In one Safari run the clear command left the controlled field label intact and the next keystrokes appended to it.

Put the generated PDF on a canonical system temporary path in its own searchable directory, with the read bits required by SafariDriver. Check a standalone file input first. If it reports `NotReadableError`, supply the same fixture bytes through the application's drop zone and record that input method in the report. A failure from the application attachment control still fails the test. Fixture credentials and TLS material retain their private file modes.
The portable Linux preflight checks the standalone file input and then exercises the drop-zone path.
When the attachment does not appear, record file selection events, whether the generated PDF bytes can be read, and upload method, byte length, status and error code from the disposable fixture.
Check the recipient displayed by the verification dialog and confirm that the code input appears before polling Mailpit. A failed transition records the dialog error and verification request status.
Allow up to one minute to start the browser session. Report the failed WebDriver command and retain the journey error if session cleanup also fails.
Send authentication and postcode fixture values one character at a time and verify the input values. Wait for the attachment and the enabled navigation control, and report validation messages if the address step does not advance.

## Consequences

Automate organization sign-in, a saved editor change after reload, and a Turkish application that verifies its email and attaches a PDF before submission. Record the browser version, macOS version, architecture and persisted response. Compare the two reports to confirm consecutive Safari major versions. Verify iOS Safari 16+ separately.
