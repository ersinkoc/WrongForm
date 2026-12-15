# ADR 1312 — Stop the iOS Safari run after failed simulator migration

Status: Accepted

## Context

The December 14 native iOS 16.0 jobs printed `Data Migration Failed` from CoreSimulator. The runner continued into MobileSafari and reached the job timeout before SafariDriver opened a session. [Second run](https://github.com/ersinkoc/WrongForm/actions/runs/49252869299)

## Decision

Keep the boot status output in the job log and check for the terminal migration failure before starting MobileSafari. Treat a failed command or terminal migration status as a simulator startup failure. The runner removes its own simulator and temporary log through its exit trap.

## Consequences

The failed startup surfaces immediately when CoreSimulator reports its terminal status. Real iOS 16.0 browser acceptance still requires the successful product journey and persisted response.
