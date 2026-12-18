# ADR 1553 — Alternate native desktop Safari input on retry

Status: Accepted

## Context

The [Intel Safari journey](https://github.com/ersinkoc/WrongForm/actions/runs/50315147892/job/155213766159) opened the editor and reached the public form. Two character-by-character attempts left the email control with an unexpected value after completed native keyboard commands.

## Decision

When a completed character-by-character attempt on desktop Safari leaves an unexpected value, locate and clear the control, then retry with a single native Element Send Keys command. Compare the actual value with the complete expected input before continuing. Preserve the opposite retry order for fields that start with a single command and the existing handling of an unanswered command.

## Consequences

The retry exercises ordinary native keyboard input and remains bounded. The iPhone and Firefox paths keep their existing command sequences.
