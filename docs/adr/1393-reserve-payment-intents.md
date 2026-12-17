# ADR 1393 — Reserve payment intents before provider creation

Status: Accepted

## Context

A provider may create an intent even when the response is lost. Concurrent checkout attempts and repeated submission requests must remain bound to the same payment.

## Decision

Reserve a local intent ID in the respondent's assigned database under the current payment quote. Bind it to tenant, session, publication, field instance, provider, amount, currency, and mode. Commit the reservation before any provider I/O. Use the local ID as the stable provider idempotency reference.

Release the database transaction during provider I/O. Persist the provider identifier and encrypted client instructions only after revalidating placement and the reservation. Concurrent calls for the same quote replay the same reservation. A quote change requires a distinct reservation. After the provider's idempotency window, failed or uncertain creation attempts require verified reconciliation before another provider call. [Stripe idempotent requests](https://docs.stripe.com/api/idempotent_requests)

Allow a 60-second claim and a 15-minute retry window from reservation creation. A retry keeps the original local ID and replaces only the expired claim. Completion requires the active claim and an unexpired provider intent. Claims and completed intents move with the tenant's response content.

Bind a reservation to the provider account and its configuration generation. If that binding changes, the original quote remains reserved until reconciliation. Reusing an idempotency reference against a different provider account could otherwise create a second intent.

Return the local ID to the runtime. On submission, verify the provider's current payable status and funds against the server's recomputed quote. Lock and consume the local reservation when saving the response and response receipt.

## Consequences

Provider credentials and checkout client secrets stay out of public events and logs. A lost provider response cannot silently create a second intent for the same local reservation.
