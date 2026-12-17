# ADR 1449 — Verify iyzico hosted Checkout Form responses

Durum: Kabul edildi

## Bağlam

iyzico Checkout Form exposes separate initialize and retrieve endpoints. The API signs specific response fields and its risk decision may remain pending after the customer pays. See the [request authentication](https://docs.iyzico.com/en/getting-started/preliminaries/authentication/hmacsha256-auth), [response signatures](https://docs.iyzico.com/en/advanced/response-signature-validation) and [retrieval](https://docs.iyzico.com/en/payment-methods/checkoutform/cf-implementation/cf-retrieve) contracts.

## Karar

Build a server-only transport over the plugin network facade. Sign the serialized request once for the configured environment. Initialize a single virtual item from the confirmed amount and explicit buyer and billing inputs. Accept only the matching signed token and the same environment’s hosted payment URL. Show the provider-hosted page in place of its embeddable script.

For retrieval, verify the signature, both amount fields, currency, basket reference, request reference and token. Handle numeric or quoted decimal values exactly in minor units. Only a successful payment with an approved fraud assessment confirms capture.

The [amount-based refund endpoint](https://docs.iyzico.com/en/advanced/refund-and-cancel#refund-v2) applies to the single-item basket. Require its signed payment identifier, reference, currency and amount to match the request. An ambiguous refund stays unresolved under ADR 1448.

## Sonuçlar

An incomplete or unapproved result cannot authorize a WrongForm submission. Local tests exercise the transport against response fixtures derived from the provider contract. Tenant configuration, buyer-field mapping, callbacks, refund reconciliation and sandbox acceptance belong to the plugin integration.
