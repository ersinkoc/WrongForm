# ADR 1164 — Disable signal-activated Node debugging in release images

Status: Accepted

## Context

The production application and PDF renderer run on Node. Node can open an inspector in response to `SIGUSR1` even when it started without `--inspect`. [Node CLI](https://nodejs.org/api/cli.html#--disable-sigusr1)

## Decision

Set `--disable-sigusr1` for Node processes in both production images. The release package check verifies production mode and the debugger settings, then signals its own disposable Node process and checks the inspector state.

## Consequences

Production image processes discard the debugger activation signal. The checks cover the supplied images, including the application image used for workers. Operators control runtime overrides and the settings of separately deployed components.
