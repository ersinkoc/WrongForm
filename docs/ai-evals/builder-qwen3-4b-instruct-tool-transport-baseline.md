# Local builder tool transport baseline

- Model: `ollama:qwen3:4b-instruct`
- Model digest: `0edcdef34593eac1aa2be9c7d06c432dcf81945adca5eca2f27662c18f168ba0`
- Candidate: `55be649e`
- Calls: 60, all rejected with HTTP 400 before inference

Ollama selected the `items` keyword over `prefixItems` in a fixed operation-path tuple and rejected the `false` subschema. The zero result measures transport compatibility. The reference quality gate remains open for the corrected adapter.

| Case | Feature | Result |
| --- | --- | --- |
| 01-contact | builder.generate | unavailable |
| 02-visit-feedback | builder.generate | unavailable |
| 03-turkish-support | builder.generate | unavailable |
| 04-spouse-name | builder.generate | unavailable |
| 05-employer | builder.generate | unavailable |
| 06-manager-approval | builder.generate | unavailable |
| 07-incident-severity | builder.generate | unavailable |
| 08-remote-work | builder.generate | unavailable |
| 09-event-registration | builder.generate | unavailable |
| 10-equipment-check | builder.generate | unavailable |
| 11-training-request | builder.generate | unavailable |
| 12-inventory-slot | builder.generate | unavailable |
| 13-contact-group | builder.generate | unavailable |
| 14-expense-pages | builder.generate | unavailable |
| 15-bilingual-name | builder.generate | unavailable |
| 16-bilingual-notes | builder.generate | unavailable |
| 17-consent | builder.generate | unavailable |
| 18-meeting | builder.generate | unavailable |
| 19-support-channel | builder.generate | unavailable |
| 20-budget-notes | builder.generate | unavailable |
| 21-nonprofit | builder.generate | unavailable |
| 22-printed-receipt | builder.generate | unavailable |
| 23-damage-report | builder.generate | unavailable |
| 24-new-hire | builder.generate | unavailable |
| 25-delivery | builder.generate | unavailable |
| 26-application-layout | builder.generate | unavailable |
| 27-customer-sentiment | builder.generate | unavailable |
| 28-research-intake | builder.generate | unavailable |
| 29-space-booking | builder.generate | unavailable |
| 30-material-return | builder.generate | unavailable |
| edit-delivery-label | builder.edit | unavailable |
| edit-delivery-required | builder.edit | unavailable |
| edit-delivery-column | builder.edit | unavailable |
| edit-delivery-visibility | builder.edit | unavailable |
| edit-delivery-page-title | builder.edit | unavailable |
| edit-delivery-print-qr | builder.edit | unavailable |
| edit-training-label | builder.edit | unavailable |
| edit-training-required | builder.edit | unavailable |
| edit-training-column | builder.edit | unavailable |
| edit-training-visibility | builder.edit | unavailable |
| edit-training-page-title | builder.edit | unavailable |
| edit-training-print-qr | builder.edit | unavailable |
| edit-maintenance-label | builder.edit | unavailable |
| edit-maintenance-required | builder.edit | unavailable |
| edit-maintenance-column | builder.edit | unavailable |
| edit-maintenance-visibility | builder.edit | unavailable |
| edit-maintenance-page-title | builder.edit | unavailable |
| edit-maintenance-print-qr | builder.edit | unavailable |
| edit-expense-label | builder.edit | unavailable |
| edit-expense-required | builder.edit | unavailable |
| edit-expense-column | builder.edit | unavailable |
| edit-expense-visibility | builder.edit | unavailable |
| edit-expense-page-title | builder.edit | unavailable |
| edit-expense-print-qr | builder.edit | unavailable |
| edit-support-label | builder.edit | unavailable |
| edit-support-required | builder.edit | unavailable |
| edit-support-column | builder.edit | unavailable |
| edit-support-visibility | builder.edit | unavailable |
| edit-support-page-title | builder.edit | unavailable |
| edit-support-print-qr | builder.edit | unavailable |
