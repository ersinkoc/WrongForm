# ADR 1442 — Skip redundant Safari sign-in field clears

Status: Accepted

## Context

The [Intel Safari 27.2 run](https://github.com/ersinkoc/WrongForm/actions/runs/50155589488/job/154664493767) timed out on the native Element Clear command for the organization sign-in email field, before the editor opened. The fresh sign-in form has empty inputs unless the browser supplied a value.

## Decision

Opt the organization sign-in fields into a desktop Safari check that reads whether a field is empty before the first input attempt. Skip Element Clear only when the browser confirms an empty field. Keep native input and its exact value verification, and clear populated fields and any retry through the existing command.

## Consequences

The journey avoids redundant interaction on an empty field. An unanswered driver command still fails the test. The browser coverage contract, authentication flow and editor assertions retain their existing acceptance criteria.

[WebDriver Element Clear](https://www.w3.org/TR/webdriver2/#element-clear)
