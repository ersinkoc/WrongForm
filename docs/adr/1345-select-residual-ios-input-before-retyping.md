# ADR 1345 — Select residual iOS input before retyping

Status: Accepted

## Context

In the [Intel iOS 16.0 run](https://github.com/ersinkoc/WrongForm/actions/runs/49915752224/job/153840830650) SafariDriver completed its clear and type commands, but the company field contained the fixture value twice. The exact-value assertion stopped the run. [Form diagnostics](https://github.com/ersinkoc/WrongForm/actions/runs/49915752224/artifacts/17056841718)

## Decision

For focused iPhone text entry, check the control after clearing it. If text remains, select it and verify the full selection range before sending native keystrokes. Fail before typing if the selection cannot be established. Keep the existing two attempts and complete value comparison.

## Consequences

The probe can replace text restored by a controlled field after a clear command. The form value still changes through the native input event path.
