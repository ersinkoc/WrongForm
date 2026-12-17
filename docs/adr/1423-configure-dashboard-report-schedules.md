# ADR 1423 — Configure dashboard report schedules

Status: Accepted

## Context

Dashboard owners need to choose when to receive reports and which organization members should receive them.

## Decision

Keep the schedule on the dashboard row with a separate schedule revision and indexed next occurrence. The owner manages it through a private endpoint. The revision tag also covers concurrent changes to the dashboard. Pausing retains the settings and clears the next occurrence.

Use the existing cron clock with an explicit time zone. Accept PDF or a dashboard link and up to twenty distinct named members or roles. Resolve roles to individual active members within the dashboard visibility scope. Require current analytics management permission and validate recipient scope on save. Recheck source permissions during delivery.

Owners can save paused settings while a delivery worker is unavailable. An active schedule requires the delivery capability, and its next occurrence is calculated on the server.

## Consequences

Dashboard sharing omits scheduling details. Tenant transfers copy the schedule with the dashboard row. Report generation and delivery have their own acceptance tasks.
