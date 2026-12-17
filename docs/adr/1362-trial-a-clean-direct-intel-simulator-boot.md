# ADR 1362 — Trial a clean direct Intel simulator boot

Status: Accepted

## Context

The [Intel run](https://github.com/ersinkoc/WrongForm/actions/runs/49991756251/job/154096841381) could not confirm boot after opening Simulator. Shutdown and deletion timed out, so the existing cleanup rule prevented a replacement boot. The macOS 26 trial has reached a ready simulator with `simctl bootstatus -b` as its sole initial boot request.

## Decision

Add a manual Intel option that starts the first new simulator with the existing bounded `simctl bootstatus -b` path. Open the Simulator window after startup and retain macOS 15's explicit MobileSafari launch and health URL preparation. Keep the existing default boot and cleanup policy.

## Consequences

The trial can compare direct and window-initiated Intel boot without first depending on cleanup of a stalled simulator. Only a native form report with one stored response satisfies the browser acceptance criteria.
