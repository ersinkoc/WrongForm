# ADR 1343 — Bound iOS Safari restart commands separately

Status: Accepted

## Context

The [iOS 16.0 job](https://github.com/ersinkoc/WrongForm/actions/runs/49908634095/job/153815337637) spent about 50 seconds launching MobileSafari after boot. Later, the recovery ran with 20 seconds per command and could not open the health page. Its diagnostics showed a new MobileSafari process and a blank screen. [Simulator diagnostics](https://github.com/ersinkoc/WrongForm/actions/runs/49908634095/artifacts/17050619753)

## Decision

Allow up to one minute each to relaunch the same simulator app and open the same validated loopback health page. Log the start of each operation. A failed operation stops recovery and preserves the original attachment error.

## Consequences

The existing final WebDriver request still requires both simulator commands to succeed. The command deadline and workflow deadline both remain bounded.
