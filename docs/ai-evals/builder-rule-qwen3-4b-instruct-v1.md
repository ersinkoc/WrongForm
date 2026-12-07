# Builder rule evaluation

The reference model missed the rule behavior threshold.

- Model: ollama:qwen3:4b-instruct
- Digest: 0edcdef34593eac1aa2be9c7d06c432dcf81945adca5eca2f27662c18f168ba0
- Prompt version: 1
- Behavior match: 58/80 (72.5%)
- Required behavior match: 90%

Measured at `3d4f6448` with production rule validation. The behavior table counts all errors and differing expressions as misses.

| Case | Language | Attempts | Result |
| --- | --- | ---: | --- |
| country-match-en | en | 1 | Match |
| country-match-tr | tr | 1 | Match |
| country-exclude-en | en | 1 | Match |
| country-exclude-tr | tr | 1 | Match |
| plan-match-en | en | 2 | Match |
| plan-match-tr | tr | 1 | Match |
| status-match-en | en | 2 | Match |
| status-match-tr | tr | 3 | Match |
| delivery-pickup-en | en | 1 | Match |
| delivery-pickup-tr | tr | 2 | Match |
| language-member-en | en | 1 | Match |
| language-member-tr | tr | 3 | Match |
| countries-member-en | en | 3 | ai.proposal_invalid |
| countries-member-tr | tr | 1 | Match |
| plan-outside-en | en | 2 | Match |
| plan-outside-tr | tr | 3 | ai.proposal_invalid |
| status-member-en | en | 3 | Match |
| status-member-tr | tr | 1 | Match |
| delivery-exclude-en | en | 2 | Match |
| delivery-exclude-tr | tr | 1 | Match |
| adult-en | en | 1 | Match |
| adult-tr | tr | 1 | Match |
| quantity-maximum-en | en | 1 | Match |
| quantity-maximum-tr | tr | 1 | Match |
| budget-over-en | en | 1 | Match |
| budget-over-tr | tr | 1 | Match |
| age-under-en | en | 1 | Match |
| age-under-tr | tr | 1 | Match |
| quantity-exactly-en | en | 3 | ai.proposal_invalid |
| quantity-exactly-tr | tr | 1 | Different behavior |
| budget-range-en | en | 1 | Match |
| budget-range-tr | tr | 1 | Match |
| age-range-en | en | 1 | Match |
| age-range-tr | tr | 1 | Match |
| quantity-outside-en | en | 1 | Different behavior |
| quantity-outside-tr | tr | 3 | Different behavior |
| budget-zero-en | en | 1 | Match |
| budget-zero-tr | tr | 1 | Match |
| signed-quantity-en | en | 1 | Match |
| signed-quantity-tr | tr | 1 | Different behavior |
| verified-en | en | 1 | Match |
| verified-tr | tr | 3 | Match |
| terms-false-en | en | 2 | Match |
| terms-false-tr | tr | 3 | ai.proposal_invalid |
| email-empty-en | en | 3 | ai.proposal_invalid |
| email-empty-tr | tr | 3 | Match |
| phone-filled-en | en | 3 | Match |
| phone-filled-tr | tr | 2 | Match |
| company-empty-en | en | 2 | Match |
| company-empty-tr | tr | 2 | Match |
| notes-filled-en | en | 3 | ai.proposal_invalid |
| notes-filled-tr | tr | 3 | ai.proposal_invalid |
| email-phone-en | en | 2 | Match |
| email-phone-tr | tr | 2 | Match |
| contact-missing-en | en | 3 | ai.proposal_invalid |
| contact-missing-tr | tr | 2 | Match |
| notes-or-company-en | en | 3 | ai.proposal_invalid |
| notes-or-company-tr | tr | 3 | ai.proposal_invalid |
| both-checks-en | en | 2 | Match |
| both-checks-tr | tr | 3 | ai.proposal_invalid |
| country-and-plan-en | en | 1 | Match |
| country-and-plan-tr | tr | 1 | Match |
| verified-threshold-en | en | 3 | ai.proposal_invalid |
| verified-threshold-tr | tr | 3 | Match |
| high-budget-required-en | en | 1 | Match |
| high-budget-required-tr | tr | 1 | Match |
| approved-or-verified-en | en | 2 | Match |
| approved-or-verified-tr | tr | 3 | ai.proposal_invalid |
| delivery-contact-en | en | 3 | Match |
| delivery-contact-tr | tr | 3 | ai.proposal_invalid |
| premium-budget-en | en | 1 | Match |
| premium-budget-tr | tr | 1 | Match |
| notes-before-terms-en | en | 3 | ai.proposal_invalid |
| notes-before-terms-tr | tr | 3 | ai.proposal_invalid |
| terms-with-contact-en | en | 1 | Match |
| terms-with-contact-tr | tr | 3 | Different behavior |
| mixed-groups-en | en | 2 | Match |
| mixed-groups-tr | tr | 3 | Match |
| exclude-combination-en | en | 1 | Match |
| exclude-combination-tr | tr | 1 | Different behavior |
