# ADR 1347 — Bound the iOS simulator boot status command

Status: Accepted

## Context

Simulator startup in the [Intel iOS 16.0 run](https://github.com/ersinkoc/WrongForm/actions/runs/49935966263/job/153911398182) took over 20 minutes. The boot status command spent about 16 of those minutes reporting data migration and system app startup. The job was cancelled before it could launch Safari. An earlier Intel boot status check completed in just over two minutes.

## Decision

Allow `simctl bootstatus` up to eight minutes once the test device is booted. Stream its output to the job log. A deadline reports a startup error and lets the existing exit trap remove the test device. Keep the existing behavior for command errors and explicit migration failures.

## Consequences

The hosted job identifies blocked simulator startup before its overall deadline. An iOS form report still requires the complete native browser journey.
