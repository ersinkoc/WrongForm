# ADR 1516 — Recover native iPhone address entry

Status: Accepted

## Context

The iOS 16.0 journey reached the address step after verifying email.
SafariDriver left five characters in the street field after its clear
command. The character retry continued with a nonempty field.

## Decision

Complete an exact, focused prefix on either attempt through native keys.
When the retry's clear leaves selected text, issue one native Backspace
and check that the focused control is still connected and empty before
typing again. Require the exact final value before advancing.

## Consequences

The probe keeps the Turkish street value and real text input. It stops
if the retry cannot confirm an empty field and records lengths and
control state without recording the address.
