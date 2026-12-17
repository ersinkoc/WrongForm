# ADR 1451 — Accept browser checkout POST returns

Durum: Kabul edildi

## Bağlam

[iyzico Checkout Form](https://docs.iyzico.com/en/payment-methods/checkoutform/cf-implementation/cf-retrieve) returns the browser by POST. The existing installation return page serves GET requests.

## Karar

A POST to the installation's fixed checkout return path responds with 303 to the same path without query parameters. The response is non-cacheable and omits the referrer. The handler ignores the request body and query and uses the existing neutral page for the subsequent GET.

## Sonuçlar

Both return methods point the visitor back to the original form tab. The authenticated submission flow continues to verify the payment with the provider using the stored payment reservation.
