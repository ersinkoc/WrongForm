# ADR 1136 — Separate browser receipts from emailed tracking access

Status: Accepted

## Context

Receipt and workflow status emails reuse the durable tracking token returned to the submitting browser. The link authorizes access to the response number, submission date, status, and workflow steps selected for public tracking. Email authorization falls within ASVS 5.0.0 V6.5.5.

## Decision

Keep the stored tracking digest and tenant routing. Treat its opaque token as a locator. The submitting browser receives a deterministic receipt proof. Email receives a separately authenticated proof that expires within ten minutes of issuance. Scope both proofs to their locator. Only the email template uses the expiring proof and only a successful submission or authenticated receipt replay provides the browser proof.

For responses with a recorded verified email, a legacy bare token can request a new email proof. The old browser and email URL was identical, so this applies to both copies. Keep bare browser bookmarks working for responses without recorded verified email because the old delivery path never mailed those tokens. New browsers get the receipt proof in both cases.

Renewal requires an explicit request and delivers only to the original verified recipient while publication, workspace, organization and notification rules still allow delivery. Return a generic response and limit requests by IP, response and verified recipient. Previews never enqueue delivery. Keep routing and the public data projection identical in shared and assigned databases.

## Consequences

Tracking remains available in the original browser and can be reopened through a verified mailbox. A legacy bookmark for a verified response requires email access after upgrade. Opening an expired email link leads to recovery while the response remains eligible.
