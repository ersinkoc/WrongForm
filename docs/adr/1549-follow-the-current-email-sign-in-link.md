# ADR 1549 — Follow the current email sign-in link

Status: Accepted

## Context

Two email sign-in links opened in the same tab can differ only in their fragment. The existing confirmation document reads its proof once, so it can continue displaying a confirmation for the previous address.

## Decision

Reset the confirmation when the fragment changes, including during preparation. Send preparation requests sequentially because they share one browser cookie. Display a result only when its proof belongs to the current address. Check the address again when the user explicitly submits the form.

## Consequences

The visible action follows the current email link and a late response from an earlier link cannot replace it. The document still requires explicit confirmation and uses the existing bound cookie, proof lifetime and redemption policy.
