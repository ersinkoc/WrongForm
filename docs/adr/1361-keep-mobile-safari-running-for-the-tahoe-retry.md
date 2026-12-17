# ADR 1361 — Keep MobileSafari running for the Tahoe retry

Status: Accepted

## Context

The [macOS 26 ARM64 run](https://github.com/ersinkoc/WrongForm/actions/runs/49987331300/job/154082407619) started MobileSafari and installed the fixture certificate. SafariDriver timed out twice. The fallback relaunch also timed out and prevented the final driver request. The [diagnostic](https://github.com/ersinkoc/WrongForm/actions/runs/49987331300/artifacts/17087615374) shows Safari on its start page with the original process identifier and the web inspector service running.

## Decision

After two confirmed attachment timeouts on macOS 26, keep MobileSafari running. Ask the same simulator to open the existing loopback health URL once with a 60-second deadline. If the command fails, record the warm-up failure and make the final SafariDriver session request. Once attached, verify the health URL and response inside the session.

## Consequences

The manual trial can attempt attachment to the already-running browser without waiting for another app launch. The macOS 15 recovery and the limit on session requests retain their existing behavior.
