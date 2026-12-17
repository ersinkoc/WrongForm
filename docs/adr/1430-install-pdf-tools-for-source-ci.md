# ADR 1430 — Install PDF inspection tools for source CI

Status: Accepted

## Context

The source verification job renders and inspects a dashboard report. It [failed to start `pdftotext`](https://github.com/ersinkoc/WrongForm/actions/runs/50129840601/job/154573872277) because the hosted runner did not provide Poppler. The database shards already install Poppler and PDF test fonts.

## Decision

Use one setup action for PDF inspection tools in source verification and in both general PostgreSQL shards. Install the existing Poppler and Noto packages from the runner's signed Ubuntu archive, before the tests start.

## Consequences

The source job can exercise PDF text extraction and check masking. The editor-only shards keep their existing setup.
