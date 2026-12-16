# ADR 1335 — Use native input for the remaining form buttons

Status: Accepted

## Context

[An iOS 16.0 run](https://github.com/ersinkoc/WrongForm/actions/runs/49874040420/job/153691661222) verified email and reached the expected experience page through native keyboard activation. WebDriver then refused to click Continue on that page with `element not interactable`.

## Decision

Use the established native activation path for the remaining Continue buttons, the consent control and the submit button. Verify the address heading after the experience step and verify that consent is checked before submit. Desktop Firefox and Safari continue to use their element click commands.

## Consequences

The form proof still requires the live upload, confirmation and persisted response. It exercises the wizard controls through the same browser-level input path used for the verified first transition.
