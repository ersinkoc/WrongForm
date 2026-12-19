# ADR 1651 — Resume pending checkout preparation

Status: Accepted

## Context

An existing checkout preparation can be in progress when a respondent
submits a form requiring payment. The runtime treats that conflict as a
submission failure and repeats the submission endpoint on every retry.

## Decision

Show a checkout retry action after the preparation endpoint reports that
the reservation is pending. An explicit retry with the same session proof
and submission data calls checkout preparation directly. Changes to the
answers or proof require the regular submission validation path. Show
reconciliation separately when the checkout endpoint reports it.

## Consequences

The form preserves the answers and keeps the existing reservation rules.
Only a separate submission action can verify and consume the payment.
