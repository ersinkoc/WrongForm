# Reference form generation and editing

Model ollama:qwen3:4b-instruct (sha256:0edcdef34593eac1aa2be9c7d06c432dcf81945adca5eca2f27662c18f168ba0).

Valid within three attempts: 52/60 (target 57). Expected behavior: 41/60 (target 51).

| Case | Feature | Attempts | Result |
| --- | --- | ---: | --- |
| 01-contact | builder.generate | 1 | Matched |
| 02-visit-feedback | builder.generate | 1 | Matched |
| 03-turkish-support | builder.generate | 1 | Matched |
| 04-spouse-name | builder.generate | 1 | Matched |
| 05-employer | builder.generate | 1 | Matched |
| 06-manager-approval | builder.generate | 1 | Matched |
| 07-incident-severity | builder.generate | 1 | Matched |
| 08-remote-work | builder.generate | 1 | Matched |
| 09-event-registration | builder.generate | 1 | Matched |
| 10-equipment-check | builder.generate | 1 | Missed expectation |
| 11-training-request | builder.generate | 1 | Matched |
| 12-inventory-slot | builder.generate | 1 | Missed expectation |
| 13-contact-group | builder.generate | 1 | Missed expectation |
| 14-expense-pages | builder.generate | 1 | Missed expectation |
| 15-bilingual-name | builder.generate | 3 | Invalid proposal |
| 16-bilingual-notes | builder.generate | 3 | Missed expectation |
| 17-consent | builder.generate | 1 | Matched |
| 18-meeting | builder.generate | 1 | Matched |
| 19-support-channel | builder.generate | 1 | Matched |
| 20-budget-notes | builder.generate | 1 | Missed expectation |
| 21-nonprofit | builder.generate | 1 | Matched |
| 22-printed-receipt | builder.generate | 3 | Invalid proposal |
| 23-damage-report | builder.generate | 2 | Missed expectation |
| 24-new-hire | builder.generate | 3 | Invalid proposal |
| 25-delivery | builder.generate | 1 | Matched |
| 26-application-layout | builder.generate | 1 | Missed expectation |
| 27-customer-sentiment | builder.generate | 1 | Missed expectation |
| 28-research-intake | builder.generate | 1 | Matched |
| 29-space-booking | builder.generate | 1 | Missed expectation |
| 30-material-return | builder.generate | 1 | Missed expectation |
| edit-delivery-label | builder.edit | 1 | Matched |
| edit-delivery-required | builder.edit | 1 | Matched |
| edit-delivery-column | builder.edit | 1 | Matched |
| edit-delivery-visibility | builder.edit | 1 | Matched |
| edit-delivery-page-title | builder.edit | 1 | Matched |
| edit-delivery-print-qr | builder.edit | 3 | Invalid proposal |
| edit-training-label | builder.edit | 1 | Matched |
| edit-training-required | builder.edit | 1 | Matched |
| edit-training-column | builder.edit | 1 | Matched |
| edit-training-visibility | builder.edit | 1 | Matched |
| edit-training-page-title | builder.edit | 1 | Matched |
| edit-training-print-qr | builder.edit | 3 | Invalid proposal |
| edit-maintenance-label | builder.edit | 1 | Matched |
| edit-maintenance-required | builder.edit | 1 | Matched |
| edit-maintenance-column | builder.edit | 1 | Matched |
| edit-maintenance-visibility | builder.edit | 1 | Matched |
| edit-maintenance-page-title | builder.edit | 1 | Matched |
| edit-maintenance-print-qr | builder.edit | 3 | Invalid proposal |
| edit-expense-label | builder.edit | 1 | Matched |
| edit-expense-required | builder.edit | 1 | Matched |
| edit-expense-column | builder.edit | 1 | Matched |
| edit-expense-visibility | builder.edit | 1 | Matched |
| edit-expense-page-title | builder.edit | 1 | Matched |
| edit-expense-print-qr | builder.edit | 3 | Invalid proposal |
| edit-support-label | builder.edit | 1 | Matched |
| edit-support-required | builder.edit | 1 | Matched |
| edit-support-column | builder.edit | 1 | Matched |
| edit-support-visibility | builder.edit | 1 | Matched |
| edit-support-page-title | builder.edit | 1 | Matched |
| edit-support-print-qr | builder.edit | 3 | Invalid proposal |
