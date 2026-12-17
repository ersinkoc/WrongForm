# ADR 1357 — Recover an unconfirmed iOS Simulator boot

Status: Accepted

## Context

Two Intel runners exhausted the initial three-minute device-state window after opening Simulator. The most recent run stopped before Safari could open, so it did not exercise the contact entry changes. Direct `simctl bootstatus -b` has completed startup on the macOS 26 trial. [First Intel failure](https://github.com/ersinkoc/WrongForm/actions/runs/49956134697/job/153979654764) · [Latest Intel failure](https://github.com/ersinkoc/WrongForm/actions/runs/49977652567/job/154050905087) · [Direct boot](https://github.com/ersinkoc/WrongForm/actions/runs/49961528529/job/153997730847)

## Decision

If the Simulator window starts the first device but the launcher cannot confirm `Booted`, remove that test device before creating the single replacement. Start the replacement through the existing bounded `simctl bootstatus -b` path and open its Simulator window after startup. Retain the host's existing Safari and health navigation sequence.

## Consequences

The two boot requests address different test devices. An unsuccessful removal or replacement leaves the journey failed. Safari still requires a successful simulator startup and the report still requires a stored response.
