# ADR 1373 — Mask choice response distributions

Status: Accepted

## Context

Choice fields support reporting from stored submissions. A distribution must preserve workspace permissions and avoid singling out individual respondents.

## Decision

Require both analytics and submission read permission in the form workspace. Read one published version from its primary content database and use the whole eligible cohort without per-response filters. Use only declared options from available static choice fields in opted-in forms. Exclude protected, sensitive, plugin-PII and analytics-excluded fields, along with deleted and anonymized submissions.

Count each stored response once per option across multiple selections and repeated rows. Return labels from the published option catalog and mask counts under three, including zero. If exactly one option is masked, mask the smallest visible count as well. Omit totals and raw values.

## Consequences

The responses tab filters by publication and field. Dynamic options and free-text answers remain outside the distributions. Saved edits and erasures are reflected by the next primary read.
