# ADR 1334 — Verify the native contact-page transition

Status: Accepted

## Context

[An iOS 16.0 run](https://github.com/ersinkoc/WrongForm/actions/runs/49869422682/job/153675306780) used the keyboard path and reached the email confirmation badge. The proof timed out waiting for the expected experience page after the plain WebDriver click on Continue.

## Decision

Activate the first Continue button through the existing native input path, which selects touch or keyboard on iOS and element click on desktop. Wait for the expected heading based on the fixture's experience answer. If the iPhone transition fails, capture the page stage, rendered page indicators, radio state count and invalid control count with the existing diagnostics. Preserve the original failure.

## Consequences

The wizard must advance to its intended branch before the proof can continue. Transition diagnostics contain no respondent field values.
