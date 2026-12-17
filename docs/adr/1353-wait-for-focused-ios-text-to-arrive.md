# ADR 1353 — Wait for focused iOS text to arrive

Status: Accepted

## Context

In the [Intel iOS 16.0 run](https://github.com/ersinkoc/WrongForm/actions/runs/49961512584/job/153997672281), SafariDriver acknowledged entry of the province fixture, but the first read was empty. After the character-by-character retry, the focused field contained twice the expected number of characters. The immediate read could not distinguish delayed delivery from missing input.

## Decision

After a focused iPhone input sequence, allow a 1.5-second observation window while the control stays focused and connected. Compare the full value through the existing read-only WebDriver script. An exact match completes the attempt without another key sequence. Keep the two-attempt limit and the existing diagnostic fields.

## Consequences

The probe can observe an input update that arrives after the command response. It still verifies the actual native value and selects the address option with the keyboard.
