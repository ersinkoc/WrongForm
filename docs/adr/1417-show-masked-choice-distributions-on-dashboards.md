# ADR 1417 — Show masked choice distributions on dashboards

Status: Accepted

## Context

Dashboard owners need an option breakdown from a published form. Sharing a dashboard does not grant access to submission analytics.

## Decision

Save a form ID, published version, choice field ID and chart style in the widget. Reuse the form response distribution reader under the dashboard viewer's current workspace permissions. Require both analytics and submission read access. Return only declared choice labels and the reader's masked counts.

## Consequences

Publishing a new form version leaves the saved widget bound to its original cohort. Bars omit masked counts. Pie charts show visible choices with an explicit scope label and retain the masked options in the text legend.
