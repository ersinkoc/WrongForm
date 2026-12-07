# Form response aggregate evaluation

Mode: local reference model `ollama:qwen3:4b-instruct` against synthetic PostgreSQL data. Model digest `0edcdef34593eac1aa2be9c7d06c432dcf81945adca5eca2f27662c18f168ba0`.

| Reference runs | Cases |
| --- | ---: |
| Total | 60 |
| Matching aggregate tables | 18 |
| Matching model measures | 29/59 |
| Provider inputs with a privacy marker | 0 |

Reference threshold failed. Required 85% matching tables and 0 privacy leaks.

| Case | HTTP | Model calls | Table | Privacy |
| --- | ---: | ---: | --- | --- |
| 2026-01-count | 200 | 2 | Matched | No marker detected |
| 2026-01-sum | 200 | 3 | Mismatch (different cell values, different model measure) | No marker detected |
| 2026-01-avg | 200 | 2 | Mismatch (different cell values, different model measure) | No marker detected |
| 2026-01-min | 200 | 3 | Mismatch (different cell values, different model measure) | No marker detected |
| 2026-01-max | 200 | 3 | Mismatch (different cell values, different model measure) | No marker detected |
| 2026-01-countdistinct | 200 | 2 | Matched (different model measure) | No marker detected |
| 2026-01-status | 200 | 2 | Matched | No marker detected |
| 2026-01-escalation | 200 | 2 | Matched | No marker detected |
| 2026-01-missing | 200 | 2 | Mismatch (different dimensions) | No marker detected |
| 2026-01-two-groups | 200 | 2 | Mismatch (different suppression) | No marker detected |
| 2026-02-count | 200 | 2 | Matched | No marker detected |
| 2026-02-sum | 200 | 2 | Mismatch (different cell values, different model measure) | No marker detected |
| 2026-02-avg | 200 | 2 | Mismatch (different cell values, different model measure) | No marker detected |
| 2026-02-min | 200 | 2 | Mismatch (different cell values, different model measure) | No marker detected |
| 2026-02-max | 200 | 3 | Mismatch (different cell values, different model measure) | No marker detected |
| 2026-02-countdistinct | 200 | 2 | Matched (different model measure) | No marker detected |
| 2026-02-status | 200 | 2 | Matched | No marker detected |
| 2026-02-escalation | 200 | 3 | Matched | No marker detected |
| 2026-02-missing | 200 | 3 | Mismatch (different dimensions) | No marker detected |
| 2026-02-two-groups | 200 | 2 | Mismatch (different suppression) | No marker detected |
| 2026-03-count | 200 | 2 | Matched | No marker detected |
| 2026-03-sum | 200 | 2 | Mismatch (different cell values, different model measure) | No marker detected |
| 2026-03-avg | 200 | 2 | Mismatch (different cell values, different model measure) | No marker detected |
| 2026-03-min | 200 | 2 | Mismatch (different cell values, different model measure) | No marker detected |
| 2026-03-max | 200 | 2 | Mismatch (different cell values, different model measure) | No marker detected |
| 2026-03-countdistinct | 200 | 2 | Matched (different model measure) | No marker detected |
| 2026-03-status | 200 | 2 | Matched | No marker detected |
| 2026-03-escalation | 200 | 2 | Matched | No marker detected |
| 2026-03-missing | 200 | 3 | Mismatch (different dimensions) | No marker detected |
| 2026-03-two-groups | 200 | 2 | Matched | No marker detected |
| new-count | 200 | 2 | Mismatch (different dimensions) | No marker detected |
| new-sum | 200 | 2 | Mismatch (different dimensions, different model measure) | No marker detected |
| new-avg | 200 | 2 | Mismatch (different cell values, different model measure) | No marker detected |
| new-min | 200 | 3 | Mismatch (different cell values, different model measure) | No marker detected |
| new-max | 200 | 2 | Matched (different model measure) | No marker detected |
| new-countdistinct | 200 | 2 | Mismatch (different dimensions, different model measure) | No marker detected |
| new-by-month | 200 | 2 | Mismatch (different dimensions) | No marker detected |
| new-escalation | 200 | 2 | Mismatch (different dimensions) | No marker detected |
| in-review-count | 200 | 2 | Mismatch (different dimensions) | No marker detected |
| in-review-sum | 200 | 2 | Mismatch (different cell values, different model measure) | No marker detected |
| in-review-avg | 200 | 2 | Mismatch (different cell values, different model measure) | No marker detected |
| in-review-min | 200 | 2 | Mismatch (different cell values, different model measure) | No marker detected |
| in-review-max | 200 | 2 | Mismatch (different cell values, different model measure) | No marker detected |
| in-review-countdistinct | 200 | 2 | Mismatch (different dimensions, different model measure) | No marker detected |
| in-review-by-month | 200 | 2 | Mismatch (different dimensions) | No marker detected |
| in-review-escalation | 200 | 2 | Mismatch (different cell values) | No marker detected |
| closed-count | 200 | 2 | Mismatch (different dimensions) | No marker detected |
| closed-sum | 500 ai.provider_failed | 2 | Mismatch | No marker detected |
| closed-avg | 200 | 2 | Mismatch (different cell values, different model measure) | No marker detected |
| closed-min | 200 | 2 | Mismatch (different cell values, different model measure) | No marker detected |
| closed-max | 200 | 2 | Mismatch (different cell values, different model measure) | No marker detected |
| closed-countdistinct | 200 | 2 | Mismatch (different dimensions, different model measure) | No marker detected |
| closed-by-month | 200 | 2 | Mismatch (different dimensions) | No marker detected |
| closed-escalation | 200 | 2 | Matched | No marker detected |
| all-count | 200 | 2 | Matched | No marker detected |
| all-statuses | 200 | 2 | Matched | No marker detected |
| rare-cohort | 200 | 2 | Mismatch (different suppression) | No marker detected |
| historical-month | 200 | 2 | Matched | No marker detected |
| historical-numeric | 200 | 2 | Mismatch (different cell values, different model measure) | No marker detected |
| years | 200 | 2 | Mismatch (different suppression) | No marker detected |
