# iyzico checkout acceptance

The PostgreSQL rehearsal publishes a form with mapped buyer fields, uses the packaged iyzico plugin, and exercises the respondent and refund HTTP routes. It checks checkout reuse, a rejected unpaid response, a rejected changed price, one stored response, and two refunds.

## Run with recorded responses

```sh
docker compose -f docker-compose.dev.yml up -d --wait postgres
pnpm test:db:prepare
WRONGFORM_DATABASE_TESTS=1 pnpm exec vitest run --project node --maxWorkers=1 \
  packages/postgres/src/payment-iyzico.integration.test.ts
```

The recorded cases also verify signed notifications, a lost refund response and read-only reconciliation.

## Run against an iyzico sandbox

Set `WRONGFORM_IYZICO_SANDBOX_API_KEY` and `WRONGFORM_IYZICO_SANDBOX_SECRET_KEY` from your sandbox merchant account. The account needs Checkout Form, the Transaction Details report and Refund V2. Set `WRONGFORM_IYZICO_SANDBOX_ORIGIN` to an HTTPS WrongForm installation origin with a valid certificate and the standard checkout return page. The form and database under test stay local. The origin supplies the browser's return URL. [iyzico sandbox](https://docs.iyzico.com/en/getting-started/preliminaries/sandbox) · [Checkout Form initialization](https://docs.iyzico.com/en/payment-methods/checkoutform/cf-implementation/cf-initialize)

```sh
WRONGFORM_DATABASE_TESTS=1 WRONGFORM_IYZICO_SANDBOX=1 \
  WRONGFORM_PAYMENT_SANDBOX_REPORT=/tmp/wrongform-iyzico-sandbox.json \
  pnpm exec vitest run --project node --maxWorkers=1 \
  packages/postgres/src/payment-iyzico.integration.test.ts -t 'accepts a real iyzico'
```

Open the checkout URL from the temporary file named by the test. Complete payment within three minutes using a published iyzico test card. The test removes the file when polling ends. After verifying capture, the rehearsal records a single response and refunds 1.25 TRY and the remaining 4.00 TRY. The fixed browser POST return and signed notification handling are exercised in the recorded cases. [iyzico test cards](https://docs.iyzico.com/en/add-ons/test-cards)

Run the sandbox rehearsal from a clean checkout of the candidate. When the
rehearsal and its cleanup succeed, the configured report path receives a new
private JSON file with the commit, date, charge and refund checks. Choose an
unused report path outside the checkout. The report excludes credentials,
checkout URLs and provider identifiers. [Release checklist](../release/1.0-checklist.md#verify-the-payment-sandbox-reports)
