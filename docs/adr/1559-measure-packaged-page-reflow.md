# ADR 1559 — Measure packaged page reflow

Status: Accepted

## Context

The packaged accessibility rehearsal checks automated rules at 390 and
1,440 CSS pixels. It does not record page-level horizontal overflow at the
320 CSS pixel width covered by WCAG 2.2 criterion 1.4.10.

## Decision

Measure the root document's client and scroll widths at 320 CSS pixels for
the six existing accessibility stages in both database placements. Record
all twelve measurements in the current accessibility report. The packaged
check fails if a sampled page requires horizontal scrolling at the root.
The release verifier requires these measurements for a candidate that
includes the completed reflow task. It validates them whenever supplied.

## Consequences

Historical reports still describe their original axe and keyboard coverage.
The new measurements cover the sampled root layouts. Component behavior
and other reflow conditions need separate evidence.

[WCAG 2.2 Understanding Reflow](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html)
