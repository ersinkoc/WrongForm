# ADR 1344 — Retry the iOS health page after a simulator timeout

Status: Accepted

## Context

The [ARM64 run](https://github.com/ersinkoc/WrongForm/actions/runs/49917787479/job/153848049388) relaunched MobileSafari, but the health page command failed before the final SafariDriver request. Diagnostics show both MobileSafari and Web Inspector processes. The initial launch already tolerates one explicit simulator navigation timeout under ADR 1324.

## Decision

Use the same bounded policy after relaunch. Retry opening the identical loopback health page only when the command exits with the explicit `NSPOSIXErrorDomain` code 60 response. Record that code. A command with no exit status, another error, or a failed retry stops recovery. Leave the initial SafariDriver error as the test result.

## Consequences

The simulator launch still runs once. The existing final SafariDriver request requires a successful health page command, and the published form still has to meet every acceptance check.
