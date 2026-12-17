# ADR 1452 — Bundle the iyzico checkout provider

Durum: Kabul edildi

## Bağlam

The hosted checkout transport and the published field mapping are available independently. Each organization must use its own iyzico credentials and must keep sandbox and live checkout separate.

## Karar

Bundle an opt-in organization plugin with distinct API key and signing secret settings for each mode. Select only the configured mode's credentials and bind a reservation to that configuration. The payment field supports immediate capture. Validate mapped buyer data before reserving checkout. Reuse the mapped address for registration and billing for the single virtual item. Open the hosted payment page, validate the result from the stored reference and token, and require an approved fraud assessment.

## Sonuçlar

Invalid checkout data can be corrected before provider contact. Valid checkout uses a single creation attempt and the existing signed lookup on form submission. Form authoring controls, refund reconciliation, provider notifications and remote sandbox acceptance remain separate parts of the iyzico integration.
