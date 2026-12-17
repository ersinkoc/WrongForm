# ADR 1424 — Render dashboard reports for the recipient

Status: Accepted

## Context

Dashboard schedules can target members whose access to individual widgets differs from the dashboard owner's access.

## Decision

Resolve the recipient's current account, dashboard visibility and source permissions. Use the same widget queries and masking rules as the dashboard page. Render an unavailable card as a generic placeholder with no source name or values.

Print the widget results in grid order on A4 through the existing private PDF renderer. Use escaped local content, static print styles and no additional asset requests. Render wide result tables in readable column groups. The PDF carries the dashboard title and report date.

## Consequences

The report path accepts a recipient and dashboard ID. It sends the renderer only the authorized print content. The delivery worker checks current access again before sending a report.
