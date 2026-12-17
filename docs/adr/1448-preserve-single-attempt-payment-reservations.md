# ADR 1448 — Preserve single-attempt payment reservations

Durum: Kabul edildi

## Bağlam

Existing payment providers use the WrongForm reservation reference as an upstream idempotency key. Some providers only correlate requests with that reference. A lost provider response can therefore make recovering an expired reservation repeat a successful mutation. See the [iyzico idempotency documentation](https://docs.iyzico.com/en/getting-started/preliminaries/idempotency).

## Karar

Checkout and refund contributions independently declare whether their create operation is idempotent. The default retains the existing upstream 24-hour guarantee. WrongForm stores the policy with each reservation and reclaims an expired create lease only when both the stored and current values permit it.

## Sonuçlar

An unfinished single-attempt operation stays reserved for reconciliation. The original refund reservation also prevents another refund key from issuing a second mutation. Completed checkout and refund results still support existing reads and replays.
