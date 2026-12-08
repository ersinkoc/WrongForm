# ADR 0986 — Copy tenant comments, views and templates

Status: Accepted

## Context

Form and response discussions can have nested replies. Saved inbox views can belong to a person or be shared across the organization. The templates table also holds installation-wide templates with no tenant ID.

## Decision

`copy-collaboration --offline` copies the selected tenant's comments, saved inbox views and organization templates together. Copy parents before replies and preserve comment resolution, authors, view owners and stored filters. Leave each database's installation-wide templates in place.

## Consequences

A conflict rolls back the target transaction. Repeating a copy against the same snapshot verifies the rows already in place. The command reports counts of tenant-owned rows only.
