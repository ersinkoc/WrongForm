# ADR 1401 — Filter inbox payment status

Status: Accepted

## Context

Operators need to find paid, authorized and refunded responses without opening each response. A filtered page must remain scoped to the same payment status throughout navigation.

## Decision

Add a REST opt-in for payment status on inbox rows and a payment filter over recorded states, including no payment. Detail and list share the same state calculation. Apply the filter before pagination and bind it to the cursor. The browser requests the payment column only through the inbox list and shows it when a form has payment history.

Keep the payment filter separate from saved queries, exports and document-batch predicates. A selection of explicit response IDs can still be exported or used for a batch.

## Consequences

Callers that omit payment options keep the existing response shape and query. The database uses an index scoped to consumed payments for paid forms.
