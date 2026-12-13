# ADR 1306 — Retain applied form library filters in the history entry

Status: Accepted

## Context

Opening a form and using the browser's Back action loses the filters used to find it. Creating a draft in a different workspace can leave the new form outside the active list filter.

## Decision

Save only applied filters to the current browser history entry, scoped to the current account and organization. Restore them on Back and reload, using the existing paginated results API starting at the first page. Keep search text out of the address. When a draft is created outside the filtered workspace, clear that workspace constraint along with the text and status filters.

## Consequences

The list restores its search controls and results together. A fresh entry starts with default filters. The server still authorizes each list request and applies the current readable workspace scope.
