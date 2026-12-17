# ADR 1450 — Bind checkout data to published form fields

Durum: Kabul edildi

## Bağlam

The [iyzico Checkout Form](https://docs.iyzico.com/en/payment-methods/checkoutform/cf-implementation/cf-initialize) requires buyer and billing attributes. The existing provider API receives the amount but cannot identify which submitted fields the author selected for checkout.

## Karar

A provider may declare the names of the text values it needs. Each published payment field explicitly maps those names to sensitive, non-repeat field IDs. Checkout and submit project only active, visible and enabled answers from the same server-side validation path. Checkout sends the projected values to the provider create method. Public price and checkout responses contain the existing public quote.

Keep the reservation key based on the original session and price. An authenticated, tenant- and reservation-bound encrypted digest records the selected values. Checkout replay and payable lookup require the same digest. This also preserves existing idempotency and single-attempt rules when a response is lost.

## Sonuçlar

Changing the buyer at the same price conflicts with an existing checkout and makes its proof ineligible for the changed response. An unchanged payment can be resumed. Providers without mapped data retain the existing checkout and submission behavior.
