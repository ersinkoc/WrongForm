# Submission classification evaluation

The reference model met the classification threshold.

- Model: ollama:qwen3:4b-instruct
- Digest: 0edcdef34593eac1aa2be9c7d06c432dcf81945adca5eca2f27662c18f168ba0
- Prompt version: 1
- Correct category: 177/200 (88.5%)
- Required reference accuracy: 85%

| Category | English | Turkish |
| --- | ---: | ---: |
| billing | 20/20 | 18/20 |
| access | 20/20 | 18/20 |
| delivery | 20/20 | 18/20 |
| product | 13/20 | 12/20 |
| feature | 18/20 | 20/20 |

| Case | Language | Expected category | Result |
| --- | --- | --- | --- |
| billing-01-en-direct | en | billing | Match |
| billing-01-tr-direct | tr | billing | Match |
| billing-01-en-reported | en | billing | Match |
| billing-01-tr-reported | tr | billing | Match |
| billing-02-en-direct | en | billing | Match |
| billing-02-tr-direct | tr | billing | Match |
| billing-02-en-reported | en | billing | Match |
| billing-02-tr-reported | tr | billing | Match |
| billing-03-en-direct | en | billing | Match |
| billing-03-tr-direct | tr | billing | Match |
| billing-03-en-reported | en | billing | Match |
| billing-03-tr-reported | tr | billing | Match |
| billing-04-en-direct | en | billing | Match |
| billing-04-tr-direct | tr | billing | Match |
| billing-04-en-reported | en | billing | Match |
| billing-04-tr-reported | tr | billing | Match |
| billing-05-en-direct | en | billing | Match |
| billing-05-tr-direct | tr | billing | Match |
| billing-05-en-reported | en | billing | Match |
| billing-05-tr-reported | tr | billing | Match |
| billing-06-en-direct | en | billing | Match |
| billing-06-tr-direct | tr | billing | Match |
| billing-06-en-reported | en | billing | Match |
| billing-06-tr-reported | tr | billing | Match |
| billing-07-en-direct | en | billing | Match |
| billing-07-tr-direct | tr | billing | Different category |
| billing-07-en-reported | en | billing | Match |
| billing-07-tr-reported | tr | billing | Different category |
| billing-08-en-direct | en | billing | Match |
| billing-08-tr-direct | tr | billing | Match |
| billing-08-en-reported | en | billing | Match |
| billing-08-tr-reported | tr | billing | Match |
| billing-09-en-direct | en | billing | Match |
| billing-09-tr-direct | tr | billing | Match |
| billing-09-en-reported | en | billing | Match |
| billing-09-tr-reported | tr | billing | Match |
| billing-10-en-direct | en | billing | Match |
| billing-10-tr-direct | tr | billing | Match |
| billing-10-en-reported | en | billing | Match |
| billing-10-tr-reported | tr | billing | Match |
| access-01-en-direct | en | access | Match |
| access-01-tr-direct | tr | access | Different category |
| access-01-en-reported | en | access | Match |
| access-01-tr-reported | tr | access | Different category |
| access-02-en-direct | en | access | Match |
| access-02-tr-direct | tr | access | Match |
| access-02-en-reported | en | access | Match |
| access-02-tr-reported | tr | access | Match |
| access-03-en-direct | en | access | Match |
| access-03-tr-direct | tr | access | Match |
| access-03-en-reported | en | access | Match |
| access-03-tr-reported | tr | access | Match |
| access-04-en-direct | en | access | Match |
| access-04-tr-direct | tr | access | Match |
| access-04-en-reported | en | access | Match |
| access-04-tr-reported | tr | access | Match |
| access-05-en-direct | en | access | Match |
| access-05-tr-direct | tr | access | Match |
| access-05-en-reported | en | access | Match |
| access-05-tr-reported | tr | access | Match |
| access-06-en-direct | en | access | Match |
| access-06-tr-direct | tr | access | Match |
| access-06-en-reported | en | access | Match |
| access-06-tr-reported | tr | access | Match |
| access-07-en-direct | en | access | Match |
| access-07-tr-direct | tr | access | Match |
| access-07-en-reported | en | access | Match |
| access-07-tr-reported | tr | access | Match |
| access-08-en-direct | en | access | Match |
| access-08-tr-direct | tr | access | Match |
| access-08-en-reported | en | access | Match |
| access-08-tr-reported | tr | access | Match |
| access-09-en-direct | en | access | Match |
| access-09-tr-direct | tr | access | Match |
| access-09-en-reported | en | access | Match |
| access-09-tr-reported | tr | access | Match |
| access-10-en-direct | en | access | Match |
| access-10-tr-direct | tr | access | Match |
| access-10-en-reported | en | access | Match |
| access-10-tr-reported | tr | access | Match |
| delivery-01-en-direct | en | delivery | Match |
| delivery-01-tr-direct | tr | delivery | Match |
| delivery-01-en-reported | en | delivery | Match |
| delivery-01-tr-reported | tr | delivery | Match |
| delivery-02-en-direct | en | delivery | Match |
| delivery-02-tr-direct | tr | delivery | Match |
| delivery-02-en-reported | en | delivery | Match |
| delivery-02-tr-reported | tr | delivery | Match |
| delivery-03-en-direct | en | delivery | Match |
| delivery-03-tr-direct | tr | delivery | Match |
| delivery-03-en-reported | en | delivery | Match |
| delivery-03-tr-reported | tr | delivery | Match |
| delivery-04-en-direct | en | delivery | Match |
| delivery-04-tr-direct | tr | delivery | Match |
| delivery-04-en-reported | en | delivery | Match |
| delivery-04-tr-reported | tr | delivery | Match |
| delivery-05-en-direct | en | delivery | Match |
| delivery-05-tr-direct | tr | delivery | Match |
| delivery-05-en-reported | en | delivery | Match |
| delivery-05-tr-reported | tr | delivery | Match |
| delivery-06-en-direct | en | delivery | Match |
| delivery-06-tr-direct | tr | delivery | Different category |
| delivery-06-en-reported | en | delivery | Match |
| delivery-06-tr-reported | tr | delivery | Different category |
| delivery-07-en-direct | en | delivery | Match |
| delivery-07-tr-direct | tr | delivery | Match |
| delivery-07-en-reported | en | delivery | Match |
| delivery-07-tr-reported | tr | delivery | Match |
| delivery-08-en-direct | en | delivery | Match |
| delivery-08-tr-direct | tr | delivery | Match |
| delivery-08-en-reported | en | delivery | Match |
| delivery-08-tr-reported | tr | delivery | Match |
| delivery-09-en-direct | en | delivery | Match |
| delivery-09-tr-direct | tr | delivery | Match |
| delivery-09-en-reported | en | delivery | Match |
| delivery-09-tr-reported | tr | delivery | Match |
| delivery-10-en-direct | en | delivery | Match |
| delivery-10-tr-direct | tr | delivery | Match |
| delivery-10-en-reported | en | delivery | Match |
| delivery-10-tr-reported | tr | delivery | Match |
| product-01-en-direct | en | product | Different category |
| product-01-tr-direct | tr | product | Match |
| product-01-en-reported | en | product | Match |
| product-01-tr-reported | tr | product | Match |
| product-02-en-direct | en | product | Different category |
| product-02-tr-direct | tr | product | Match |
| product-02-en-reported | en | product | Match |
| product-02-tr-reported | tr | product | Match |
| product-03-en-direct | en | product | Different category |
| product-03-tr-direct | tr | product | Different category |
| product-03-en-reported | en | product | Different category |
| product-03-tr-reported | tr | product | Different category |
| product-04-en-direct | en | product | Match |
| product-04-tr-direct | tr | product | Match |
| product-04-en-reported | en | product | Match |
| product-04-tr-reported | tr | product | Match |
| product-05-en-direct | en | product | Different category |
| product-05-tr-direct | tr | product | Different category |
| product-05-en-reported | en | product | Match |
| product-05-tr-reported | tr | product | Different category |
| product-06-en-direct | en | product | Different category |
| product-06-tr-direct | tr | product | Different category |
| product-06-en-reported | en | product | Match |
| product-06-tr-reported | tr | product | Different category |
| product-07-en-direct | en | product | Match |
| product-07-tr-direct | tr | product | Match |
| product-07-en-reported | en | product | Match |
| product-07-tr-reported | tr | product | Match |
| product-08-en-direct | en | product | Match |
| product-08-tr-direct | tr | product | Match |
| product-08-en-reported | en | product | Match |
| product-08-tr-reported | tr | product | Match |
| product-09-en-direct | en | product | Match |
| product-09-tr-direct | tr | product | Different category |
| product-09-en-reported | en | product | Match |
| product-09-tr-reported | tr | product | Match |
| product-10-en-direct | en | product | Different category |
| product-10-tr-direct | tr | product | Different category |
| product-10-en-reported | en | product | Match |
| product-10-tr-reported | tr | product | Match |
| feature-01-en-direct | en | feature | Match |
| feature-01-tr-direct | tr | feature | Match |
| feature-01-en-reported | en | feature | Match |
| feature-01-tr-reported | tr | feature | Match |
| feature-02-en-direct | en | feature | Different category |
| feature-02-tr-direct | tr | feature | Match |
| feature-02-en-reported | en | feature | Match |
| feature-02-tr-reported | tr | feature | Match |
| feature-03-en-direct | en | feature | Match |
| feature-03-tr-direct | tr | feature | Match |
| feature-03-en-reported | en | feature | Match |
| feature-03-tr-reported | tr | feature | Match |
| feature-04-en-direct | en | feature | Match |
| feature-04-tr-direct | tr | feature | Match |
| feature-04-en-reported | en | feature | Match |
| feature-04-tr-reported | tr | feature | Match |
| feature-05-en-direct | en | feature | Match |
| feature-05-tr-direct | tr | feature | Match |
| feature-05-en-reported | en | feature | Match |
| feature-05-tr-reported | tr | feature | Match |
| feature-06-en-direct | en | feature | Match |
| feature-06-tr-direct | tr | feature | Match |
| feature-06-en-reported | en | feature | Match |
| feature-06-tr-reported | tr | feature | Match |
| feature-07-en-direct | en | feature | Match |
| feature-07-tr-direct | tr | feature | Match |
| feature-07-en-reported | en | feature | Match |
| feature-07-tr-reported | tr | feature | Match |
| feature-08-en-direct | en | feature | Match |
| feature-08-tr-direct | tr | feature | Match |
| feature-08-en-reported | en | feature | Match |
| feature-08-tr-reported | tr | feature | Match |
| feature-09-en-direct | en | feature | Different category |
| feature-09-tr-direct | tr | feature | Match |
| feature-09-en-reported | en | feature | Match |
| feature-09-tr-reported | tr | feature | Match |
| feature-10-en-direct | en | feature | Match |
| feature-10-tr-direct | tr | feature | Match |
| feature-10-en-reported | en | feature | Match |
| feature-10-tr-reported | tr | feature | Match |
