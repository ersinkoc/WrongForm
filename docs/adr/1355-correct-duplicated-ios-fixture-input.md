# ADR 1355 — Correct duplicated iPhone fixture input

Status: Accepted. ADR 1570 extends the verified trailing selection.

## Context

On iOS 16.0, SafariDriver left two adjacent copies of the expected company input after delayed text entry and a character-by-character retry. The screenshot confirms the exact duplicate. [Intel form diagnostic](https://github.com/ersinkoc/WrongForm/actions/runs/49966340394/artifacts/17077561130)

## Decision

After the second entry attempt, select only the trailing copy if the focused, connected control contains exactly two copies of the expected value. Verify the selection range, send one native Backspace through SafariDriver and check the full value again using the existing observation window. [WebDriver keyboard actions](https://www.w3.org/TR/webdriver2/#keyboard-actions)

## Consequences

Other values of the same length and unverified selection ranges follow the existing failure path. The diagnostics retain only counts and control state. This correction applies only to focused iPhone test input.
