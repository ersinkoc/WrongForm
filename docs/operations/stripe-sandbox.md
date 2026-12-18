# Stripe checkout acceptance

The PostgreSQL fixture runs the real WrongForm Stripe adapter and HTTP routes against recorded Stripe responses. It checks the quoted price, checkout reuse, a rejected unpaid response, a rejected changed price, one stored response and two refunds.

## Run with recorded Stripe responses

Start the development PostgreSQL service and prepare the workspace, then run the fixture.

```sh
docker compose -f docker-compose.dev.yml up -d --wait postgres
pnpm test:db:prepare
WRONGFORM_DATABASE_TESTS=1 pnpm exec vitest run --project node --maxWorkers=1 \
  packages/postgres/src/payment-stripe.integration.test.ts
```

## Run against a Stripe sandbox

Use your own Stripe sandbox and provide its test-mode key in `WRONGFORM_STRIPE_TEST_KEY` through your shell or secret store. The key must be able to create and read Checkout Sessions, read the associated payment and charge, and create and read refunds.

```sh
WRONGFORM_DATABASE_TESTS=1 WRONGFORM_STRIPE_SANDBOX=1 \
  WRONGFORM_PAYMENT_SANDBOX_REPORT=/tmp/wrongform-stripe-sandbox.json \
  pnpm exec vitest run --project node --maxWorkers=1 \
  packages/postgres/src/payment-stripe.integration.test.ts -t 'accepts a real Stripe'
```

Open the URL from the temporary file printed by the test and complete Checkout with Stripe's test card details and a synthetic email address. The harness has three minutes to see the captured payment. It checks the return handler separately because its installation URL is a fixture address. Once payment is captured, the test verifies the response and returns the test payment with two refunds. [Stripe test cards](https://docs.stripe.com/testing#cards)

Run the sandbox rehearsal from a clean checkout of the candidate. When the
rehearsal and its cleanup succeed, the configured report path receives a new
private JSON file with the commit, date, charge and refund checks. Choose an
unused report path outside the checkout. The report excludes credentials,
checkout URLs and provider identifiers. [Release checklist](../release/1.0-checklist.md#verify-the-payment-sandbox-reports)
