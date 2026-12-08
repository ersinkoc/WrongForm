# ADR 0998 — Set page branch focus on commit

Status: Accepted

## Context

Adding or moving a page flow branch schedules focus after the branch renders. A pending animation-frame callback can take focus from the destination selector and close it during rapid keyboard interaction.

## Decision

Apply the requested focus as part of the React layout effect for the branch list update. Focus the edited branch's condition, or the add button when the list is empty. Apply each focus request once.

## Consequences

The branch condition is ready for keyboard input when the update finishes. The destination selector can then keep focus until the user makes a choice.
